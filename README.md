# Qoder BYOK Proxy - Qoder 代理拦截服务

拦截 Qoder 的 API 请求，将对话请求转发到自定义的 OpenAI 兼容 API 供应商，实现 BYOK（Bring Your Own Key）功能。

Qoder 的 BYOK 功能不支持自定义端点，只支持预设供应商。本工具通过 MITM 代理拦截 Qoder 的对话请求，转发到任意 OpenAI 兼容 API，让你可以使用讯飞、DeepSeek、本地模型等任何兼容服务。

## 功能特性

- **BYOK 管理** — 浏览器页面管理供应商配置，支持添加、编辑、删除、切换
- **OpenAI 兼容** — 支持任何 OpenAI `chat/completions` 格式的 API
- **流式响应** — 支持 SSE 流式输出，实时显示模型回复
- **项目上下文** — 自动读取项目目录结构、关键文件、Qoder 生成的项目知识，注入到对话上下文
- **智能回退** — API 调用失败时自动回退到 Qoder 原始服务器
- **实时重载** — 修改配置后自动生效，无需重启
- **Mock 支持** — 可 Mock 任意 API 端点返回自定义响应

## 架构

```
Qoder IDE → HTTP Proxy (8080) → MITM 解密 → 拦截规则匹配
                                               ├─ agent_chat_generation → BYOK 供应商
                                               └─ 其他请求 → 转发到 Qoder 服务器

Browser → Admin Server (18080) → 管理 byok.json
```

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 生成 CA 证书（首次）

```bash
node gen-cert.js
```

### 3. 安装 CA 证书到系统

1. 双击 `certs/ca-cert.pem`
2. 安装证书 → 本地计算机
3. 选择"受信任的根证书颁发机构"
4. 完成

### 4. 配置 Qoder 忽略证书错误

编辑 `C:\Users\<用户名>\.qoder\argv.json`，添加：

```json
"ignore-certificate-errors": true
```

### 5. 启动代理

```bash
npm start
# 或
node proxy.js
```

启动后会看到：

```
========================================
Qoder Intercept Proxy
Proxy: http://127.0.0.1:8080
========================================
[ADMIN] BYOK Manager: http://127.0.0.1:18080
```

### 6. 配置 Qoder 代理

在 Qoder 设置中添加：

```json
"http.proxy": "http://127.0.0.1:8080"
```

### 7. 重启 Qoder

### 8. 打开管理页面

浏览器访问 http://127.0.0.1:18080 ，添加供应商并设为使用。

## BYOK 管理页面

访问 http://127.0.0.1:18080 ，可以：

- **添加供应商** — 填写名称、Base URL、模型 ID、API Key
- **设为使用** — 切换当前活跃的供应商
- **启用/禁用** — 暂停或恢复某个供应商
- **测试连接** — 向供应商发送测试请求验证可用性
- **编辑/删除** — 修改或移除供应商

### 支持的 API 格式

任何兼容 OpenAI `chat/completions` 格式的 API：

| 供应商 | Base URL 示例 | 模型示例 |
|--------|--------------|---------|
| 讯飞 | `https://maas-coding-api.cn-huabei-1.xf-yun.com/v2` | `xopglm51` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o` |
| 本地 Ollama | `http://127.0.0.1:11434/v1` | `llama3` |
| 任何 OpenAI 兼容 | `https://your-api.com/v1` | `your-model` |

### 数据存储

供应商配置存储在 `byok.json` 文件中，修改后代理实时读取，立即生效。

## 配置说明

### config.json — 代理规则

```json
{
  "mitmDomains": ["api3.qoder.sh", "repo2.qoder.sh"],
  "intercepts": {
    "/algo/api/v2/service/pro/sse/agent_chat_generation": {
      "action": "xunfei-redirect"
    }
  },
  "defaultAction": "forward"
}
```

- **mitmDomains** — 需要 MITM 解密的域名列表
- **intercepts** — 拦截规则，key 是 URL 路径前缀
  - `"xunfei-redirect"` — 转发到 BYOK 管理页面中配置的活跃供应商
  - `"mock"` — 返回 `mocks/` 目录下的文件内容
  - `"block"` — 拒绝请求
- **defaultAction** — 未匹配规则的请求处理方式：`forward`（转发）或 `block`

### byok.json — 供应商配置

```json
{
  "providers": [
    {
      "id": "my-provider",
      "name": "显示名称",
      "baseUrl": "https://api.example.com/v1",
      "model": "model-id",
      "apiKey": "sk-xxx",
      "enabled": true,
      "createdAt": "2026-07-04T00:00:00.000Z"
    }
  ],
  "activeProviderId": "my-provider"
}
```

> ⚠️ `byok.json` 包含 API Key，已加入 `.gitignore`，不会被提交到版本库。

## 项目上下文注入

代理会自动为 BYOK 供应商的请求注入项目上下文，让模型了解你的项目：

1. **项目目录结构** — 读取工作区的目录树（2 层深度）
2. **关键文件内容** — 读取 README.md、package.json、composer.json 等文件
3. **项目知识** — 读取 Qoder 生成的 memories（项目摘要、技术栈等）
4. **当前打开的文件** — 从对话上下文中提取并读取当前打开的文件内容

项目路径映射在 `xunfei-redirect.js` 中的 `PROJECT_MAP` 配置：

```javascript
const PROJECT_MAP = {
  'crm19-456ad6d2': 'D:\\code\\php\\oppein-crm',
  'qoder-cn-catch-38a29c56': 'D:\\code\\demo\\qoder-cn-catch',
};
```

如果你有新的 Qoder 项目，需要在此添加映射。

## 文件结构

```
├── proxy.js            # 主代理服务器（MITM + 请求转发）
├── admin-server.js     # BYOK 管理页面 API + 静态文件服务
├── xunfei-redirect.js  # BYOK 转发逻辑（读取上下文 + 调用 API + 格式转换）
├── gen-cert.js         # CA 证书生成器
├── config.json         # 代理拦截规则
├── byok.json           # BYOK 供应商配置（含 API Key）
├── admin/
│   └── index.html      # BYOK 管理页面
├── certs/              # CA 证书
│   ├── ca-cert.pem
│   └── ca-key.pem
├── mocks/              # Mock 响应文件
└── logs/               # 请求日志（按天分割）
```

## Qoder 已知 API 端点

| 路径 | 方法 | 说明 |
|------|------|------|
| /algo/api/v2/service/pro/sse/agent_chat_generation | POST | 对话（SSE）|
| /algo/api/v2/service/business/finish | POST | 对话完成通知 |
| /algo/api/v2/service/codebase/sync/* | POST | 代码库同步 |
| /algo/api/v2/service/codebase/embedding_k2 | POST | 代码库嵌入 |
| /algo/api/v2/model/list | GET | 获取模型列表 |
| /algo/api/v1/service/next_edit_predict | POST | 代码补全 |

## 常见问题

### Qoder 提示上不了网

- 确认代理正在运行：`node proxy.js`
- 确认 Qoder 设置了 `"http.proxy": "http://127.0.0.1:8080"`
- 确认 CA 证书已安装到"受信任的根证书颁发机构"
- 确认 `argv.json` 添加了 `"ignore-certificate-errors": true`
- 重启 Qoder

### 对话回复"问非所答"

- 确认 BYOK 管理页面中已设置活跃供应商
- 检查 `xunfei-redirect.js` 中的 `PROJECT_MAP` 是否包含你的项目路径
- 查看日志：`logs/proxy-YYYY-MM-DD.log`，搜索 `[BYOK]` 查看详情

### API 返回错误

- 在管理页面点击"测试"按钮验证供应商可用性
- 检查 Base URL 是否以 `/v1` 或 `/v2` 结尾（不带 `/chat/completions`）
- 检查 API Key 是否正确

## 端口说明

| 端口 | 服务 | 说明 |
|------|------|------|
| 8080 | HTTP Proxy | Qoder 的代理端口 |
| 18080 | Admin Server | BYOK 管理页面 |