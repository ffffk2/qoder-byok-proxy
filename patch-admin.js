const fs = require('fs');
const code = fs.readFileSync('D:/code/demo/qoder-cn-catch/admin-server.js', 'utf8');

// Move PUT /api/byok/active BEFORE PUT /api/byok/:id
// Extract the active block
const activeBlock = `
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

`;

// Remove the old active block
let patched = code.replace(
  /  \/\/ PUT \/api\/byok\/active - set active\n  if \(method === 'PUT' && pathname === '\/api\/byok\/active'\) \{[\s\S]*?return sendJSON\(res, 200, \{ ok: true, activeProviderId: body\.providerId \}\);\n  \}\n/,
  ''
);

// Insert before PUT /api/byok/:id
patched = patched.replace(
  "  // PUT /api/byok/:id - update provider",
  activeBlock + "  // PUT /api/byok/:id - update provider"
);

fs.writeFileSync('D:/code/demo/qoder-cn-catch/admin-server.js', patched, 'utf8');
console.log('Patched admin-server.js');