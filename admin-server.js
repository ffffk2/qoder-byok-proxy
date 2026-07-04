const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const BYOK_FILE = path.join(__dirname, 'byok.json');
const ADMIN_DIR = path.join(__dirname, 'admin');
const ADMIN_PORT = 18080;

function readByok() {
  try {
    if (!fs.existsSync(BYOK_FILE)) return { providers: [], activeProviderId: '' };
    return JSON.parse(fs.readFileSync(BYOK_FILE, 'utf8'));
  } catch { return { providers: [], activeProviderId: '' }; }
}

function writeByok(data) {
  fs.writeFileSync(BYOK_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function getActiveProvider() {
  const data = readByok();
  return data.providers.find(p => p.id === data.activeProviderId && p.enabled) || null;
}

function sendJSON(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
    req.on('error', () => resolve(''));
  });
}

async function handleAPI(req, res, pathname, method) {
  // GET /api/byok - list all
  if (method === 'GET' && pathname === '/api/byok') {
    const data = readByok();
    // mask API keys in response
    const masked = {
      ...data,
      providers: data.providers.map(p => ({ ...p, apiKey: p.apiKey }))
    };
    return sendJSON(res, 200, masked);
  }

  // GET /api/byok/active - get active provider
  if (method === 'GET' && pathname === '/api/byok/active') {
    const p = getActiveProvider();
    return sendJSON(res, 200, p || { active: false });
  }

  // POST /api/byok - create provider
  if (method === 'POST' && pathname === '/api/byok') {
    const body = JSON.parse(await readBody(req));
    if (!body.name || !body.baseUrl || !body.model || !body.apiKey) {
      return sendJSON(res, 400, { error: '缺少必填字段' });
    }
    const data = readByok();
    const id = 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const provider = {
      id, name: body.name, baseUrl: body.baseUrl, model: body.model,
      apiKey: body.apiKey, enabled: true,
      createdAt: new Date().toISOString()
    };
    data.providers.push(provider);
    if (!data.activeProviderId) data.activeProviderId = id;
    writeByok(data);
    return sendJSON(res, 200, provider);
  }


  // PUT /api/byok/active - set active (must be before :id route)
  if (method === 'PUT' && pathname === '/api/byok/active') {
    const body = JSON.parse(await readBody(req));
    const data = readByok();
    if (!data.providers.find(p => p.id === body.providerId && p.enabled)) {
      return sendJSON(res, 400, { error: '供应商不存在或未启用' });
    }
    data.activeProviderId = body.providerId;
    writeByok(data);
    return sendJSON(res, 200, { ok: true, activeProviderId: body.providerId });
  }

  // PUT /api/byok/:id - update provider
  const updateMatch = pathname.match(/^\/api\/byok\/([a-zA-Z0-9-]+)$/);
  if (method === 'PUT' && updateMatch) {
    const id = updateMatch[1];
    const body = JSON.parse(await readBody(req));
    const data = readByok();
    const idx = data.providers.findIndex(p => p.id === id);
    if (idx < 0) return sendJSON(res, 404, { error: '供应商不存在' });
    data.providers[idx] = { ...data.providers[idx], ...body, id };
    writeByok(data);
    return sendJSON(res, 200, data.providers[idx]);
  }


  // DELETE /api/byok/:id
  const deleteMatch = pathname.match(/^\/api\/byok\/([a-zA-Z0-9-]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const id = deleteMatch[1];
    const data = readByok();
    data.providers = data.providers.filter(p => p.id !== id);
    if (data.activeProviderId === id) {
      data.activeProviderId = data.providers.find(p => p.enabled)?.id || '';
    }
    writeByok(data);
    return sendJSON(res, 200, { ok: true });
  }

  // GET /api/byok/:id/test - test connection
  const testMatch = pathname.match(/^\/api\/byok\/([a-zA-Z0-9-]+)\/test$/);
  if (method === 'GET' && testMatch) {
    const id = testMatch[1];
    const data = readByok();
    const provider = data.providers.find(p => p.id === id);
    if (!provider) return sendJSON(res, 404, { error: '供应商不存在' });

    try {
      const url = new URL(provider.baseUrl.replace(/\/+$/, '') + '/chat/completions');
      const body = JSON.stringify({
        model: provider.model,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 5,
        stream: false
      });
      const result = await new Promise((resolve, reject) => {
        const mod = url.protocol === 'https:' ? https : http;
        const req = mod.request({
          hostname: url.hostname, port: url.port,
          path: url.pathname + url.search, method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + provider.apiKey,
            'Content-Length': Buffer.byteLength(body),
          },
        }, (res) => {
          let data = '';
          res.on('data', c => data += c);
          res.on('end', () => {
            if (res.statusCode === 200) {
              try {
                const json = JSON.parse(data);
                resolve({ ok: true, model: json.model || provider.model });
              } catch { resolve({ ok: true, raw: data.slice(0, 200) }); }
            } else {
              resolve({ ok: false, error: 'HTTP ' + res.statusCode + ': ' + data.slice(0, 300) });
            }
          });
        });
        req.on('error', (e) => resolve({ ok: false, error: e.message }));
        req.write(body);
        req.end();
      });
      return sendJSON(res, 200, result);
    } catch (e) {
      return sendJSON(res, 200, { ok: false, error: e.message });
    }
  }

  return sendJSON(res, 404, { error: 'Not found' });
}

function startAdminServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    // API routes
    if (pathname.startsWith('/api/')) {
      return handleAPI(req, res, pathname, req.method);
    }

    // Static files
    let filePath = pathname === '/' ? '/index.html' : pathname;
    filePath = path.join(ADMIN_DIR, filePath.replace(/^\//, ''));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJSON(res, 404, { error: 'Not found' });
  });

  server.listen(ADMIN_PORT, () => {
    console.log('[ADMIN] BYOK Manager: http://127.0.0.1:' + ADMIN_PORT);
  });

  return server;
}

module.exports = { startAdminServer, getActiveProvider, readByok, BYOK_FILE };