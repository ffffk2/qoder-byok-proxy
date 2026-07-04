const fs = require('fs');
const path = require('path');

const code = `const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TARGET_BASE_URL = 'maas-coding-api.cn-huabei-1.xf-yun.com';
const TARGET_PATH = '/v2/chat/completions';
const TARGET_MODEL = 'xopglm51';
const TARGET_API_KEY = '8c9cb6129e43287d465cbdef65d895f1:ZDUwZTI5MDQ3YWEwNDQ4YjA0MWZiOTBm';

const QODER_DATA_DIR = path.join(process.env.USERPROFILE || 'C:\\\\Users\\\\ffffk', '.qoder');

const PROJECT_MAP = {
  'crm19-456ad6d2': 'D:\\\\code\\\\php\\\\oppein-crm',
  'qoder-cn-catch-38a29c56': 'D:\\\\code\\\\demo\\\\qoder-cn-catch',
  'qoderzhuabao-197a29e6': 'D:\\\\code\\\\demo\\\\qoderzhuabao',
};

// Track last known line count of each history file
let lastHistoryLineCount = {};

function findLatestConversation() {
  const cacheDir = path.join(QODER_DATA_DIR, 'cache', 'projects');
  if (!fs.existsSync(cacheDir)) return null;
  const projects = fs.readdirSync(cacheDir);
  let latestFile = null, latestTime = 0, latestProjHash = '';
  for (const proj of projects) {
    const historyDir = path.join(cacheDir, proj, 'conversation-history');
    if (!fs.existsSync(historyDir)) continue;
    const sessions = fs.readdirSync(historyDir);
    for (const session of sessions) {
      const jsonlPath = path.join(historyDir, session, session + '.jsonl');
      if (!fs.existsSync(jsonlPath)) continue;
      const stat = fs.statSync(jsonlPath);
      if (stat.mtimeMs > latestTime) { latestTime = stat.mtimeMs; latestFile = jsonlPath; latestProjHash = proj; }
    }
  }
  return latestFile ? { file: latestFile, projectHash: latestProjHash } : null;
}

function getWorkspaceDir(projectHash) { return PROJECT_MAP[projectHash] || null; }

function getProjectStructure(workspaceDir) {
  try {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) return '';
    let count = 0;
    const lines = [];
    function walk(dir, depth, prefix) {
      if (depth > 2 || count >= 200) return;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const sorted = entries.sort((a, b) => {
          if (a.isDirectory() && !b.isDirectory()) return -1;
          if (!a.isDirectory() && b.isDirectory()) return 1;
          return a.name.localeCompare(b.name);
        });
        for (const entry of sorted) {
          if (count >= 200) break;
          if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'vendor' || entry.name === '.git') continue;
          lines.push(prefix + entry.name + (entry.isDirectory() ? '/' : ''));
          count++;
          if (entry.isDirectory()) walk(path.join(dir, entry.name), depth + 1, prefix + '  ');
        }
      } catch {}
    }
    walk(workspaceDir, 0, '');
    return lines.join('\\n');
  } catch { return ''; }
}

function getKeyFileContents(workspaceDir) {
  try {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) return '';
    const keyFileNames = ['README.md', 'readme.md', 'package.json', 'composer.json', 'AGENTS.md'];
    const contents = [];
    for (const name of keyFileNames) {
      const filePath = path.join(workspaceDir, name);
      if (fs.existsSync(filePath)) {
        try {
          const stat = fs.statSync(filePath);
          if (stat.size > 50000) continue;
          const content = fs.readFileSync(filePath, 'utf8').slice(0, 10000);
          contents.push('=== ' + name + ' ===\\n' + content);
        } catch {}
      }
    }
    return contents.join('\\n\\n');
  } catch { return ''; }
}

function getProjectMemories(projectHash) {
  try {
    const memoriesBase = path.join(QODER_DATA_DIR, 'memories');
    if (!fs.existsSync(memoriesBase)) return '';
    const userDirs = fs.readdirSync(memoriesBase).filter(d => fs.existsSync(path.join(memoriesBase, d, 'projects')));
    if (userDirs.length === 0) return '';
    const workspaceDir = PROJECT_MAP[projectHash];
    if (!workspaceDir) return '';
    const projName = workspaceDir.replace(/:\\\\/g, '-').replace(/\\\\/g, '-').toLowerCase();
    for (const userDir of userDirs) {
      const projMemDir = path.join(memoriesBase, userDir, 'projects', projName);
      if (!fs.existsSync(projMemDir)) continue;
      const contents = [];
      const walkDir = (dir) => {
        try {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) walkDir(fullPath);
            else if (entry.name.endsWith('.md')) {
              try { contents.push(fs.readFileSync(fullPath, 'utf8').slice(0, 3000)); } catch {}
            }
          }
        } catch {}
      };
      walkDir(projMemDir);
      return contents.join('\\n\\n---\\n\\n').slice(0, 15000);
    }
    return '';
  } catch { return ''; }
}

function getCurrentOpenFile(userText) {
  const match = userText.match(/<current_open_file>\\s*current open file is:\\s*([^\\n]+)\\s*<\\/current_open_file>/);
  if (!match) return null;
  let filePath = match[1].trim();
  if (!filePath || filePath === 'nul' || filePath.toLowerCase() === 'null') return null;
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (stat.size > 100000) return null;
    const content = fs.readFileSync(filePath, 'utf8').slice(0, 50000);
    return { path: filePath, content: content };
  } catch { return null; }
}

/**
 * Wait for conversation-history file to update (new user message written)
 * Returns the updated file content and new user message
 */
function waitForHistoryUpdate(historyFile, currentLineCount, maxWaitMs, log) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const checkInterval = 100; // check every 100ms
    
    function check() {
      try {
        const content = fs.readFileSync(historyFile, 'utf8');
        const lines = content.trim().split('\\n');
        if (lines.length > currentLineCount) {
          // New line(s) appeared - check if it's a user message
          for (let i = lines.length - 1; i >= currentLineCount; i--) {
            try {
              const entry = JSON.parse(lines[i]);
              if (entry.role === 'user') {
                resolve({ content, lines, newLineCount: lines.length, newEntry: entry });
                return;
              }
            } catch {}
          }
          // New lines exist but no user message yet - keep waiting
        }
        
        if (Date.now() - startTime > maxWaitMs) {
          // Timeout - return current state
          resolve({ content, lines, newLineCount: lines.length, newEntry: null });
          return;
        }
        
        setTimeout(check, checkInterval);
      } catch (e) {
        if (Date.now() - startTime > maxWaitMs) {
          resolve({ content: null, lines: [], newLineCount: currentLineCount, newEntry: null });
          return;
        }
        setTimeout(check, checkInterval);
      }
    }
    
    check();
  });
}

function getConversationContext(lines, maxMessages) {
  const messages = [];
  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (entry.role === 'user') {
        const content = entry.message?.content;
        if (Array.isArray(content)) {
          for (const item of content) {
            if (item.type === 'text') {
              const match = item.text.match(/<user_query>\\s*([\\s\\S]*?)\\s*<\\/user_query>/);
              const text = match ? match[1].trim() : item.text.replace(/<[^>]+>[\\s\\S]*?<\\/[^>]+>/g, '').trim();
              if (text) messages.push({ role: 'user', content: text });
            }
          }
        } else if (typeof content === 'string' && content.trim()) {
          messages.push({ role: 'user', content: content.trim() });
        }
      } else if (entry.role === 'assistant') {
        const content = entry.message?.content;
        if (Array.isArray(content)) {
          for (const item of content) {
            if (item.type === 'text' && item.text.trim()) messages.push({ role: 'assistant', content: item.text.trim() });
          }
        } else if (typeof content === 'string' && content.trim()) {
          messages.push({ role: 'assistant', content: content.trim() });
        }
      }
    } catch {}
  }
  return messages.slice(-maxMessages);
}

function buildSystemPrompt(workspaceDir, projectHash, currentOpenFile) {
  let sp = 'You are a helpful coding assistant. You must respond in Chinese.';
  if (workspaceDir) {
    const structure = getProjectStructure(workspaceDir);
    if (structure) sp += '\\n\\n## Project Directory Structure\\n' + structure;
    const keyFiles = getKeyFileContents(workspaceDir);
    if (keyFiles) sp += '\\n\\n## Key Project Files\\n' + keyFiles;
  }
  if (projectHash) {
    const memories = getProjectMemories(projectHash);
    if (memories) sp += '\\n\\n## Project Knowledge\\n' + memories;
  }
  if (currentOpenFile) {
    sp += '\\n\\n## Currently Open File: ' + currentOpenFile.path + '\\n' + currentOpenFile.content.slice(0, 30000);
  }
  return sp;
}

async function handleXunfeiRedirect(req, body, reqHeaders, res, log) {
  log('[XUNFEI] Intercepted agent_chat_generation');

  const info = findLatestConversation();
  if (!info) {
    log('[XUNFEI] No conversation history found, falling back');
    fallbackToQoder(req, body, reqHeaders, res, log);
    return;
  }

  const projectHash = info.projectHash;
  const workspaceDir = getWorkspaceDir(projectHash);

  // Read current line count of the history file
  let currentContent = fs.readFileSync(info.file, 'utf8');
  let currentLines = currentContent.trim().split('\\n');
  let currentLineCount = currentLines.length;

  log('[XUNFEI] Current history lines: ' + currentLineCount);

  // Wait for the history file to update with the new user message
  // The user message is written AFTER the API request is sent, so we need to wait
  const updated = await waitForHistoryUpdate(info.file, currentLineCount, 3000, log);

  if (!updated.newEntry) {
    log('[XUNFEI] No new user message appeared in history after 3s wait, falling back');
    fallbackToQoder(req, body, reqHeaders, res, log);
    return;
  }

  // Extract the user query from the new entry
  const newEntry = updated.newEntry;
  let fullUserText = '';
  let userQuery = '';
  const content = newEntry.message?.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      if (item.type === 'text') {
        fullUserText = item.text;
        const match = item.text.match(/<user_query>\\s*([\\s\\S]*?)\\s*<\\/user_query>/);
        userQuery = match ? match[1].trim() : item.text.replace(/<[^>]+>[\\s\\S]*?<\\/[^>]+>/g, '').trim();
        break;
      }
    }
  } else if (typeof content === 'string') {
    fullUserText = content;
    userQuery = content.trim();
  }

  if (!userQuery) {
    log('[XUNFEI] Could not extract user query, falling back');
    fallbackToQoder(req, body, reqHeaders, res, log);
    return;
  }

  log('[XUNFEI] User query: ' + userQuery.slice(0, 200));
  log('[XUNFEI] Project: ' + (workspaceDir || 'unknown') + ' (hash=' + projectHash + ')');

  const currentOpenFile = getCurrentOpenFile(fullUserText);
  if (currentOpenFile) log('[XUNFEI] Open file: ' + currentOpenFile.path + ' (' + currentOpenFile.content.length + ' chars)');

  const systemPrompt = buildSystemPrompt(workspaceDir, projectHash, currentOpenFile);
  log('[XUNFEI] System prompt: ' + systemPrompt.length + ' chars');

  // Get conversation context from BEFORE the new message (previous turns)
  const contextLines = updated.lines.slice(0, updated.newLineCount - 1);
  const context = getConversationContext(contextLines, 20);

  const openaiMessages = [{ role: 'system', content: systemPrompt }, ...context, { role: 'user', content: userQuery }];
  const openaiBody = JSON.stringify({ model: TARGET_MODEL, messages: openaiMessages, stream: true });

  const options = {
    hostname: TARGET_BASE_URL,
    path: TARGET_PATH,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + TARGET_API_KEY,
      'Content-Length': Buffer.byteLength(openaiBody),
    },
  };

  log('[XUNFEI] Calling API (body=' + openaiBody.length + ' bytes)');

  const proxyReq = https.request(options, (proxyRes) => {
    if (proxyRes.statusCode !== 200) {
      let errBody = '';
      proxyRes.on('data', chunk => errBody += chunk);
      proxyRes.on('end', () => {
        log('[XUNFEI] API error: ' + proxyRes.statusCode + ' ' + errBody.slice(0, 500));
        fallbackToQoder(req, body, reqHeaders, res, log);
      });
      return;
    }

    log('[XUNFEI] API connected, streaming...');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream;charset=UTF-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    let buffer = '';
    const chatId = 'chatcmpl-' + Date.now().toString(16) + '-' + Math.random().toString(36).slice(2, 10);
    const created = Math.floor(Date.now() / 1000);

    proxyRes.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\\n');
      buffer = lines.pop();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data')) continue;
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx < 0) continue;
        const data = trimmed.slice(colonIdx + 1).trim();

        if (data === '[DONE]') {
          res.write(formatQoderSSE('', chatId, created, true));
          continue;
        }

        try {
          const openaiChunk = JSON.parse(data);
          const content = openaiChunk.choices?.[0]?.delta?.content || '';
          if (content) res.write(formatQoderSSE(content, chatId, created, false));
          if (openaiChunk.choices?.[0]?.finish_reason === 'stop') res.write(formatQoderSSE('', chatId, created, true));
        } catch {}
      }
    });

    proxyRes.on('end', () => {
      if (buffer.trim()) {
        const trimmed = buffer.trim();
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx >= 0) {
          const data = trimmed.slice(colonIdx + 1).trim();
          if (data !== '[DONE]') {
            try {
              const openaiChunk = JSON.parse(data);
              const content = openaiChunk.choices?.[0]?.delta?.content || '';
              if (content) res.write(formatQoderSSE(content, chatId, created, false));
              if (openaiChunk.choices?.[0]?.finish_reason === 'stop') res.write(formatQoderSSE('', chatId, created, true));
            } catch {}
          }
        }
      }
      res.write(formatQoderSSE('', chatId, created, true));
      res.end();
      log('[XUNFEI] Stream complete');
    });
  });

  proxyReq.on('error', (err) => {
    log('[XUNFEI] Connection error: ' + err.message);
    fallbackToQoder(req, body, reqHeaders, res, log);
  });

  proxyReq.write(openaiBody);
  proxyReq.end();
}

function formatQoderSSE(content, chatId, created, isDone) {
  const openaiChunk = {
    choices: [{
      delta: isDone ? {} : { content: content },
      index: 0,
      ...(isDone ? { finish_reason: 'stop' } : {}),
    }],
    created: created,
    id: chatId,
    model: TARGET_MODEL,
    object: 'chat.completion.chunk',
  };
  const qoderWrapper = {
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify(openaiChunk),
    statusCodeValue: 200,
    statusCode: 'OK',
  };
  return 'data:' + JSON.stringify(qoderWrapper) + '\\n\\n';
}

function fallbackToQoder(req, body, reqHeaders, res, log) {
  log('[XUNFEI] Falling back to Qoder server...');
  const options = {
    hostname: 'api3.qoder.sh',
    port: 443,
    path: req.url,
    method: req.method || 'POST',
    headers: { ...reqHeaders },
  };
  delete options.headers['proxy-connection'];
  delete options.headers['Proxy-Authorization'];
  const proxyReq = https.request(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxyReq.on('error', (err) => {
    log('[XUNFEI] Fallback error: ' + err.message);
    if (!res.headersSent) { res.writeHead(502); res.end('Fallback error'); }
  });
  if (body.length > 0) proxyReq.write(body);
  proxyReq.end();
}

module.exports = { handleXunfeiRedirect };
`;

const target = path.join(__dirname, 'xunfei-redirect.js');
fs.writeFileSync(target, code, 'utf8');
console.log('Written ' + code.length + ' bytes');