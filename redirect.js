// Qoder agent_chat_generation → OpenAI chat/completions 转换层
// 拦截 Qoder 的对话请求，转发到 OpenAI 兼容 API，转换 SSE 响应格式

const https = require('https');
const http = require('http');
const url = require('url');

const TARGET_BASE = 'https://maas-coding-api.cn-huabei-1.xf-yun.com/v2';
const TARGET_MODEL = 'xopglm51';
const TARGET_API_KEY = '8c9cb6129e43287d465cbdef65d895f1:ZDUwZTI5MDQ3YWEwNDQ4YjA0MWZiOTBm';

/**
 * 拦截 agent_chat_generation 请求
 * 请求体是 Qoder 编码的，无法直接解析用户消息
 * 但 Qoder 国际版的 BYOK 模式下，请求会包含 byok 相关字段
 * 
 * 策略：直接把请求原样发给 Qoder 服务器获取真实响应，
 * 或者用简化的 prompt 调用 OpenAI API
 * 
 * 这里我们用 redirect 模式：解码请求 → 调用 OpenAI → 转换响应
 */
async function handleAgentChat(req, body, reqHeaders, res) {
  const targetParsed = url.parse(TARGET_BASE + '/chat/completions');
  
  // Qoder 的请求体是编码的，我们需要构造自己的 OpenAI 请求
  // 从请求体中尝试提取信息，如果失败则用默认 prompt
  let userMessage = 'Hello';
  try {
    // 尝试解析编码后的请求体
    const bodyStr = body.toString();
    // Qoder 编码格式：看起来是某种压缩编码，暂时无法直接解码
    // 我们用一个简单的策略：从请求的 x-request-id 或其他字段获取信息
    // 实际上对于 BYOK 模式，Qoder 可能会发送明文请求
    const jsonBody = JSON.parse(bodyStr);
    if (jsonBody.messages) {
      userMessage = jsonBody.messages;
    } else if (jsonBody.prompt) {
      userMessage = jsonBody.prompt;
    }
  } catch {
    // 编码请求体，无法解析
    // 我们需要先转发到 Qoder 服务器获取解码后的请求
    console.log('[REDIRECT] Body is encoded, using fallback');
  }

  // 构造 OpenAI 请求
  const openaiBody = {
    model: TARGET_MODEL,
    messages: Array.isArray(userMessage) ? userMessage : [
      { role: 'user', content: typeof userMessage === 'string' ? userMessage : 'Hello' }
    ],
    stream: true,
  };

  const openaiBodyStr = JSON.stringify(openaiBody);

  const options = {
    hostname: targetParsed.hostname,
    port: 443,
    path: targetParsed.path,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + TARGET_API_KEY,
      'Content-Length': Buffer.byteLength(openaiBodyStr),
      'Accept': 'text/event-stream',
    },
  };

  console.log('[REDIRECT] Calling OpenAI API:', TARGET_BASE + '/chat/completions');

  const proxyReq = https.request(options, (proxyRes) => {
    if (proxyRes.statusCode !== 200) {
      let errBody = '';
      proxyRes.on('data', chunk => errBody += chunk);
      proxyRes.on('end', () => {
        console.log('[REDIRECT-ERROR] OpenAI API returned:', proxyRes.statusCode, errBody);
        // 如果 OpenAI API 失败，回退到 Qoder 原始请求
        fallbackToQoder(req, body, reqHeaders, res);
      });
      return;
    }

    // 成功：转换 SSE 格式并流式返回
    console.log('[REDIRECT] OpenAI API connected, streaming...');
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
      const lines = buffer.split('\n');
      buffer = lines.pop(); // 保留不完整的行

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') {
          // 发送 Qoder 格式的结束标记
          const endChunk = formatQoderSSE('', chatId, created, true);
          res.write(endChunk);
          continue;
        }

        try {
          const openaiChunk = JSON.parse(data);
          const content = openaiChunk.choices?.[0]?.delta?.content || '';
          if (content) {
            const qoderChunk = formatQoderSSE(content, chatId, created, false);
            res.write(qoderChunk);
          }
        } catch {}
      }
    });

    proxyRes.on('end', () => {
      // 处理 buffer 中剩余的数据
      if (buffer.startsWith('data: ')) {
        const data = buffer.slice(6).trim();
        if (data !== '[DONE]') {
          try {
            const openaiChunk = JSON.parse(data);
            const content = openaiChunk.choices?.[0]?.delta?.content || '';
            if (content) {
              res.write(formatQoderSSE(content, chatId, created, false));
            }
          } catch {}
        }
      }
      res.end();
      console.log('[REDIRECT] Stream complete');
    });
  });

  proxyReq.on('error', (err) => {
    console.log('[REDIRECT-ERROR] Connection failed:', err.message);
    fallbackToQoder(req, body, reqHeaders, res);
  });

  proxyReq.write(openaiBodyStr);
  proxyReq.end();
}

// 格式化为 Qoder 的 SSE 格式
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

  return 'data:' + JSON.stringify(qoderWrapper) + '\n\n';
}

// 回退到 Qoder 原始请求
function fallbackToQoder(req, body, reqHeaders, res) {
  console.log('[FALLBACK] Redirecting to Qoder original server...');
  const options = {
    hostname: 'api3.qoder.sh',
    port: 443,
    path: req.url,
    method: 'POST',
    headers: { ...reqHeaders },
  };
  delete options.headers['proxy-connection'];
  delete options.headers['Proxy-Authorization'];

  const proxyReq = https.request(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxyReq.on('error', (err) => {
    if (!res.headersSent) { res.writeHead(502); res.end('Fallback error'); }
  });
  if (body.length > 0) proxyReq.write(body);
  proxyReq.end();
}

module.exports = { handleAgentChat };