// 在代理运行时注入，保存 agent_chat_generation 的原始请求体
// 用法: 在 proxy.js 的 handleHttpsRequest 中添加:
// if (reqPath.includes('agent_chat_generation')) { fs.writeFileSync('raw_body.bin', body); }

// 先看看日志中保存的文本能否解码
const fs = require('fs');

// 日志中记录的是文本化的请求体，字符范围 33-122
// 这可能是某种自定义编码，比如把每个字节映射到一个可打印字符
// 看看 Qoder 的 cosy-bodyhash 和 cosy-bodylength 头
// cosy-bodylength: 11552 (原始请求体大小)
// 日志记录的是 readBody 后的 Buffer.toString() 结果
// 如果 Buffer 是 zstd 压缩数据，toString() 会产生乱码
// 但我们看到的字符看起来有规律，不像是随机二进制

// 尝试：把文本的每个字符的 charCode 当作字节值
const text = fs.readFileSync('D:\\code\\demo\\qoder-cn-catch\\encoded_body.txt', 'utf8');
console.log('Text length:', text.length);

// 方法1: 直接把 charCode 当字节
const buf1 = Buffer.alloc(text.length);
for (let i = 0; i < text.length; i++) {
  buf1[i] = text.charCodeAt(i);
}
console.log('First 20 bytes:', Array.from(buf1.slice(0, 20)));

// 尝试 zstd 解码
try {
  const { ZSTDDecoder } = require('zstd-codec');
  const decoder = new ZSTDDecoder();
  decoder.init();
  const result = decoder.decode(buf1);
  console.log('ZSTD decoded length:', result.length);
  const str = Buffer.from(result).toString('utf8');
  console.log('Decoded (first 500):', str.slice(0, 500));
} catch (e) {
  console.log('ZSTD decode failed:', e.message);
}

// 尝试 gzip
try {
  const zlib = require('zlib');
  const result = zlib.gunzipSync(buf1);
  console.log('GZIP decoded:', result.toString('utf8').slice(0, 500));
} catch (e) {
  console.log('GZIP failed:', e.message);
}

// 尝试 deflate
try {
  const zlib = require('zlib');
  const result = zlib.inflateSync(buf1);
  console.log('Deflate decoded:', result.toString('utf8').slice(0, 500));
} catch (e) {
  console.log('Deflate failed:', e.message);
}

// 尝试 brotli
try {
  const zlib = require('zlib');
  const result = zlib.brotliDecompressSync(buf1);
  console.log('Brotli decoded:', result.toString('utf8').slice(0, 500));
} catch (e) {
  console.log('Brotli failed:', e.message);
}