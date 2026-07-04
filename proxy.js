const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');
const net = require('net');
const forge = require('node-forge');
const { handleXunfeiRedirect } = require('./xunfei-redirect');
const { startAdminServer } = require('./admin-server');

const PROXY_PORT = 8080;
const LOG_DIR = path.join(__dirname, 'logs');
const CERTS_DIR = path.join(__dirname, 'certs');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const MOCKS_DIR = path.join(__dirname, 'mocks');

if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
if (!fs.existsSync(MOCKS_DIR)) fs.mkdirSync(MOCKS_DIR, { recursive: true });

let config = {
  mitmDomains: ["lingma-api.tongyi.aliyun.com"],
  intercepts: {},
  defaultAction: "forward"
};

function reloadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch (e) { console.log('[CONFIG] Error:', e.message); }
}
reloadConfig();

let caKey, caCert;
if (fs.existsSync(path.join(CERTS_DIR, 'ca-key.pem')) && fs.existsSync(path.join(CERTS_DIR, 'ca-cert.pem'))) {
  caKey = forge.pki.privateKeyFromPem(fs.readFileSync(path.join(CERTS_DIR, 'ca-key.pem'), 'utf8'));
  caCert = forge.pki.certificateFromPem(fs.readFileSync(path.join(CERTS_DIR, 'ca-cert.pem'), 'utf8'));
} else {
  console.log('[CA] Not found! Run: node gen-cert.js'); process.exit(1);
}

const certCache = new Map();
function getCertForHost(hostname) {
  if (certCache.has(hostname)) return certCache.get(hostname);
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = String(Date.now()) + String(Math.floor(Math.random() * 1000));
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);
  cert.setSubject([{ name: 'commonName', value: hostname }]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'subjectAltName', altNames: [{ type: 2, value: hostname }] },
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  const result = { key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) };
  certCache.set(hostname, result);
  return result;
}

function needsMitm(hostname) {
  for (const d of (config.mitmDomains || [])) {
    if (hostname === d || hostname.endsWith('.' + d)) return true;
  }
  return false;
}

function getLogFile() { return path.join(LOG_DIR, 'proxy-' + new Date().toISOString().slice(0, 10) + '.log'); }
function log(msg) {
  const ts = new Date().toISOString();
  const line = '[' + ts + '] ' + msg + '\n';
  console.log(line.trimEnd());
  fs.appendFile(getLogFile(), line, () => {});
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function matchIntercept(reqPath) {
  const intercepts = config.intercepts || {};
  for (const [pattern, rule] of Object.entries(intercepts)) {
    if (reqPath === pattern || reqPath.startsWith(pattern)) return rule;
  }
  return null;
}

function loadMock(filename) {
  const mockPath = path.join(MOCKS_DIR, filename);
  if (!fs.existsSync(mockPath)) return null;
  return fs.readFileSync(mockPath, 'utf8');
}

// ============ HTTPS Request Handler ============
async function handleHttpsRequest(req, res) {
  const targetUrl = 'https://' + req.headers.host + req.url;
  const parsed = url.parse(targetUrl);
  const reqPath = parsed.path || '/';
  const hostname = parsed.hostname;

  log('[HTTPS] ' + req.method + ' ' + targetUrl);

  try {
    const body = await readBody(req);
    // Save raw body for agent_chat_generation
    if (reqPath.includes('agent_chat_generation')) {
      const rawPath = path.join(LOG_DIR, 'raw_agent_chat.bin');
      fs.writeFileSync(rawPath, body);
      console.log('[RAW-BODY] Saved to ' + rawPath + ' (' + body.length + ' bytes)');
      console.log('[RAW-BODY] First 20 bytes:', Array.from(body.slice(0, 20)));
    }
    // Always log request details for MITM'd requests
    log('[REQ-HEADERS] ' + JSON.stringify(req.headers, null, 2));
    if (body.length > 0) {
      try { log('[REQ-BODY] ' + JSON.stringify(JSON.parse(body.toString()), null, 2)); }
      catch { log('[REQ-BODY] (non-JSON, ' + body.length + ' bytes) ' + body.toString().slice(0, 2000)); }
    }

    // Check intercept rules
    const rule = matchIntercept(reqPath);
    if (rule) {
      log('[INTERCEPT] ' + reqPath + ' -> ' + rule.action);
      if (rule.action === 'mock') {
        const mockData = loadMock(rule.file);
        if (mockData !== null) {
          const status = rule.status || 200;
          const contentType = rule.contentType || 'application/json';
          log('[MOCK] Returning ' + rule.file + ' (status ' + status + ')');
          res.writeHead(status, { 'Content-Type': contentType });
          res.end(mockData);
          return;
        }
        log('[MOCK] File not found: ' + rule.file + ', forwarding');
      } else if (rule.action === 'redirect') {
        const targetBase = rule.target;
        const targetUrl2 = targetBase + reqPath;
        const targetParsed = url.parse(targetUrl2);
        log('[REDIRECT] ' + targetUrl + ' -> ' + targetUrl2);

        const fwdHeaders = { ...req.headers, host: targetParsed.hostname };
        if (rule.authHeader) fwdHeaders['authorization'] = rule.authHeader;
        delete fwdHeaders['proxy-connection'];
        delete fwdHeaders['Proxy-Authorization'];

        const options = {
          hostname: targetParsed.hostname,
          port: targetParsed.port || 443,
          path: targetParsed.path,
          method: req.method,
          headers: fwdHeaders,
        };

        const proxyReq = https.request(options, (proxyRes) => {
          log('[REDIRECT-RESP] ' + proxyRes.statusCode);
          const respChunks = [];
          const isSSE = (proxyRes.headers['content-type'] || '').includes('text/event-stream');
          if (isSSE) {
            log('[REDIRECT-SSE] Streaming');
            res.writeHead(proxyRes.statusCode, proxyRes.headers);
            proxyRes.on('data', (chunk) => { res.write(chunk); respChunks.push(chunk.toString()); });
            proxyRes.on('end', () => { res.end(); log('[REDIRECT-SSE-DATA] ' + respChunks.join('').slice(0, 3000)); });
          } else {
            proxyRes.on('data', chunk => respChunks.push(chunk));
            proxyRes.on('end', () => {
              const respBody = Buffer.concat(respChunks);
              log('[REDIRECT-RESP-BODY] ' + respBody.toString().slice(0, 2000));
              res.writeHead(proxyRes.statusCode, proxyRes.headers);
              res.end(respBody);
            });
          }
        });
        proxyReq.on('error', (err) => { log('[REDIRECT-ERROR] ' + err.message); if (!res.headersSent) { res.writeHead(502); res.end('Proxy Error'); } });
        if (body.length > 0) proxyReq.write(body);
        proxyReq.end();
        return;
      } else if (rule.action === 'xunfei-redirect') {
        await handleXunfeiRedirect(req, body, req.headers, res, log);
        return;
      } else if (rule.action === 'block') {
        log('[BLOCK] ' + reqPath);
        res.writeHead(rule.status || 503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'blocked' }));
        return;
      }
    }

    // Default: forward with original headers EXACTLY as received
    if (config.defaultAction === 'block') {
      log('[BLOCK] ' + reqPath);
      res.writeHead(503); res.end('blocked'); return;
    }

    log('[FORWARD] ' + targetUrl);
    const fwdHeaders = { ...req.headers };
    delete fwdHeaders['proxy-connection'];
    delete fwdHeaders['Proxy-Authorization'];

    const options = {
      hostname: hostname,
      port: parsed.port || 443,
      path: parsed.path,
      method: req.method,
      headers: fwdHeaders,
    };

    const proxyReq = https.request(options, (proxyRes) => {
      log('[RESP] ' + proxyRes.statusCode + ' ' + targetUrl);
      const respChunks = [];
      const isSSE = (proxyRes.headers['content-type'] || '').includes('text/event-stream');
      if (isSSE) {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.on('data', (chunk) => { res.write(chunk); respChunks.push(chunk.toString()); });
        proxyRes.on('end', () => { res.end(); log('[SSE-DATA] ' + respChunks.join('').slice(0, 3000)); });
      } else {
        proxyRes.on('data', chunk => respChunks.push(chunk));
        proxyRes.on('end', () => {
          const respBody = Buffer.concat(respChunks);
          log('[RESP-BODY] (' + respBody.length + ' bytes) ' + respBody.toString().slice(0, 2000));
          res.writeHead(proxyRes.statusCode, proxyRes.headers);
          res.end(respBody);
        });
      }
    });
    proxyReq.on('error', (err) => { log('[FORWARD-ERROR] ' + err.message); if (!res.headersSent) { res.writeHead(502); res.end('Proxy Error'); } });
    if (body.length > 0) proxyReq.write(body);
    proxyReq.end();
  } catch (err) {
    log('[ERROR] ' + err.message);
    if (!res.headersSent) { res.writeHead(500); res.end('Error'); }
  }
}

// ============ HTTP Handler ============
async function handleHttpRequest(req, res) {
  const targetUrl = req.url.startsWith('http') ? req.url : 'http://' + req.headers.host + req.url;
  log('[HTTP] ' + req.method + ' ' + targetUrl);
  try {
    const body = await readBody(req);
    // Save raw body for agent_chat_generation
    if (reqPath.includes('agent_chat_generation')) {
      const rawPath = path.join(LOG_DIR, 'raw_agent_chat.bin');
      fs.writeFileSync(rawPath, body);
      console.log('[RAW-BODY] Saved to ' + rawPath + ' (' + body.length + ' bytes)');
      console.log('[RAW-BODY] First 20 bytes:', Array.from(body.slice(0, 20)));
    }
    const parsed = url.parse(targetUrl);
    const options = { hostname: parsed.hostname, port: parsed.port || 80, path: parsed.path, method: req.method, headers: { ...req.headers } };
    delete options.headers['proxy-connection']; delete options.headers['Proxy-Authorization'];
    const proxyReq = http.request(options, (proxyRes) => {
      const respChunks = [];
      proxyRes.on('data', chunk => respChunks.push(chunk));
      proxyRes.on('end', () => { const respBody = Buffer.concat(respChunks); res.writeHead(proxyRes.statusCode, proxyRes.headers); res.end(respBody); });
    });
    proxyReq.on('error', (err) => { if (!res.headersSent) { res.writeHead(502); res.end('Proxy Error'); } });
    if (body.length > 0) proxyReq.write(body);
    proxyReq.end();
  } catch (err) { if (!res.headersSent) { res.writeHead(500); res.end('Error'); } }
}

// ============ Proxy Server ============
const server = http.createServer(async (req, res) => { await handleHttpRequest(req, res); });

server.on('connect', (req, clientSocket, head) => {
  const [hostname, portStr] = req.url.split(':');
  const port = parseInt(portStr) || 443;
  log('[CONNECT] ' + req.url);

  if (needsMitm(hostname)) {
    const certData = getCertForHost(hostname);
    if (!certData) { doTunnel(hostname, port, clientSocket, head); return; }

    const mitmServer = https.createServer({ key: certData.key, cert: certData.cert }, async (req, res) => { await handleHttpsRequest(req, res); });
    mitmServer.on('tlsClientError', (err) => { log('[TLS-ERROR] ' + hostname + ': ' + err.message.slice(0, 150)); });

    mitmServer.listen(0, () => {
      const mitmPort = mitmServer.address().port;
      const mitmSocket = net.connect(mitmPort, '127.0.0.1', () => {
        log('[MITM] Intercepted: ' + hostname + ':' + port);
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) mitmSocket.write(head);
        clientSocket.pipe(mitmSocket);
        mitmSocket.pipe(clientSocket);
      });
      const cleanup = () => { try { mitmSocket.end(); } catch {} try { clientSocket.end(); } catch {} mitmServer.close(); };
      mitmSocket.on('error', (err) => { log('[MITM-ERROR] ' + hostname + ': ' + err.message); cleanup(); });
      clientSocket.on('error', (err) => { log('[CLIENT-ERROR] ' + hostname + ': ' + err.message); cleanup(); });
      clientSocket.on('close', () => { cleanup(); });
    });
  } else {
    doTunnel(hostname, port, clientSocket, head);
  }
});

function doTunnel(hostname, port, clientSocket, head) {
  const serverSocket = net.connect(port, hostname, () => {
    log('[TUNNEL] Connected: ' + hostname + ':' + port);
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) serverSocket.write(head);
    clientSocket.pipe(serverSocket);
    serverSocket.pipe(clientSocket);
  });
  serverSocket.on('error', (err) => {
    log('[TUNNEL-ERROR] ' + hostname + ':' + port + ' - ' + err.message);
    if (!clientSocket.destroyed) { clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n'); clientSocket.end(); }
  });
  clientSocket.on('error', (err) => { if (!serverSocket.destroyed) serverSocket.end(); });
}

try { fs.watch(CONFIG_FILE, (e) => { if (e === 'change') { reloadConfig(); log('[CONFIG] Reloaded'); } }); } catch {}

server.listen(PROXY_PORT, () => {
  log('========================================');
  log('Qoder Intercept Proxy');
  log('Proxy: http://127.0.0.1:' + PROXY_PORT);
  log('========================================');
  startAdminServer();
  log('MITM domains: ' + JSON.stringify(config.mitmDomains));
  log('Intercepts: ' + JSON.stringify(Object.keys(config.intercepts || {})));
  log('Default: ' + config.defaultAction);
  log('');
});
