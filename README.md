# Qoder CN Catch - QoderCN 代理拦截服务

拦截 QoderCN (通义灵码) 的 API 请求，支持 Mock 返回、请求转发、SSE 流式响应透传。

## 快速开始

### 1. 生成 CA 证书（首次）

```
node gen-cert.js
```

### 2. 安装 CA 证书到系统

1. 双击 `certs/ca-cert.pem`
2. 安装证书 → 本地计算机
3. 选择"受信任的根证书颁发机构"
4. 完成

### 3. 配置 QoderCN 忽略证书错误

编辑 `C:\Users\<用户名>\.qoder-cn\argv.json`，添加：

```json
"ignore-certificate-errors": true
```

### 4. 启动代理

```
node proxy.js
```

### 5. 配置 QoderCN 代理

在 QoderCN 设置中添加：

```json
"http.proxy": "http://127.0.0.1:8080"
```

### 6. 重启 QoderCN

## 配置说明 - config.json

```json
{
  "mitmDomains": ["lingma-api.tongyi.aliyun.com"],
  "intercepts": {
    "/algo/api/v2/model/list": {
      "action": "mock",
      "file": "model-list.json",
      "status": 200
    }
  },
  "defaultAction": "forward"
}
```

### mitmDomains

需要 MITM 解密的域名列表。只有在此列表中的域名，代理才会解密 HTTPS 请求内容。

### intercepts

拦截规则，key 是 URL 路径前缀，value 是处理规则：

- **mock**: 返回 `mocks/` 目录下的文件内容
  ```json
  { "action": "mock", "file": "model-list.json", "status": 200 }
  ```

- **redirect**: 转发到另一个 API 供应商
  ```json
  {
    "action": "redirect",
    "target": "https://api.your-provider.com",
    "authHeader": "Bearer sk-xxx"
  }
  ```

- **block**: 直接拒绝请求
  ```json
  { "action": "block", "status": 503 }
  ```

### defaultAction

对未匹配拦截规则的 MITM 域名请求的默认处理：
- `forward`: 正常转发到真实服务器（默认）
- `block`: 返回 503

## Mock 文件

放在 `mocks/` 目录下，JSON 格式。修改 mock 文件后无需重启代理。

## 实时重载

修改 `config.json` 后代理会自动重新加载配置，无需重启。

## 查看日志

```
node view-logs.js
```

日志文件在 `logs/` 目录，按天分割。

## QoderCN 已知 API 端点

| 路径 | 方法 | 说明 |
|------|------|------|
| /algo/api/v2/model/list | GET | 获取模型列表 |
| /algo/api/v2/service/pro/sse/agent_chat_generation | POST | 对话（SSE） |
| /algo/api/v1/service/next_edit_predict | POST | 代码补全（SSE） |
| /algo/api/v2/user/plan | GET | 用户计划 |
| /algo/api/v2/quota/usage | GET | 配额使用 |
| /algo/api/v2/byok/config | GET | BYOK 配置 |
| /algo/api/v2/remoteAgent/qoder/tasks/:id | GET | Agent 任务 |
| /algo/api/v2/user/status | GET | 用户状态 |
| /algo/api/v1/tracking | POST | 埋点上报 |
| /algo/api/v2/service/codebase/embedding | POST | 代码库嵌入 |