const fs = require('fs');
const code = fs.readFileSync('D:/code/demo/qoder-cn-catch/proxy.js', 'utf8');

let patched = code;
patched = patched.replace(
  "const { handleXunfeiRedirect } = require('./xunfei-redirect');",
  "const { handleXunfeiRedirect } = require('./xunfei-redirect');\nconst { startAdminServer } = require('./admin-server');"
);

patched = patched.replace(
  "  log('========================================');\n  log('Qoder Intercept Proxy');\n  log('Proxy: http://127.0.0.1:' + PROXY_PORT);\n  log('========================================');",
  "  log('========================================');\n  log('Qoder Intercept Proxy');\n  log('Proxy: http://127.0.0.1:' + PROXY_PORT);\n  log('========================================');\n  startAdminServer();"
);

fs.writeFileSync('D:/code/demo/qoder-cn-catch/proxy.js', patched, 'utf8');
console.log('Patched proxy.js');