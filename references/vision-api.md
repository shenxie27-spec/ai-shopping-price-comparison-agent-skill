# 视觉 AI API 推荐与绑定

这个 skill 需要用户自己的**支持图片输入的 AI API**。接口按 OpenAI-compatible 的
`POST {baseUrl}/chat/completions` 调用：图片以 `image_url` 的 data URL 发送，
一般还需要 `Authorization: Bearer <你的 Key>`。

> 以各服务商控制台当前可用的模型名为准。下面只是选择建议。

## 推荐优先级（中文商品图 / 国内网络）

### 1. 阿里云百炼 · 通义千问 VL（最推荐给国内用户）

- Base URL：`https://dashscope.aliyuncs.com/compatible-mode/v1`
- 视觉模型示例：`qwen-vl-max`、`qwen-vl-plus` 或控制台当前的 `qwen3-vl-*` 系列
- 优点：国内直连、中文 OCR / 商品标题识别好、OpenAI 兼容格式简单
- 控制台：<https://bailian.console.aliyun.com/>

### 2. 火山方舟 · 豆包视觉理解

- Base URL：`https://ark.cn-beijing.volces.com/api/v3`
- 模型：控制台「视觉理解」里创建的模型/接入点 ID（例如 `doubao-...-vision-...`），
  不要照抄一个过期名字，直接复制控制台的 Model ID。
- 优点：国内直连、中文能力强
- 控制台：<https://console.volcengine.com/ark>

### 3. 智谱 BigModel · GLM-V 系列

- Base URL：`https://open.bigmodel.cn/api/paas/v4`
- 模型示例：`glm-4v-plus` / `glm-4.5v`（以控制台为准的视觉模型）
- 控制台：<https://bigmodel.cn/>

### 4. 如果你已经在用 DeepSeek 的视觉模型

原软件 `.env` 里是 `LLM_BASE_URL=https://api.deepseek.com/v1`、`LLM_MODEL=deepseek-v4-flash-vision-exp`。
如果你的账号目前还能用这个视觉模型，直接绑同一套（**使用用户自己的 Key**）：

```text
Base URL: https://api.deepseek.com/v1
Model:    deepseek-v4-flash-vision-exp
```

模型是否可用/是否支持图片以你账号当前控制台为准；原 `.env` 里的 key 不要交给其他用户。

### 5. 其他可选

- **OpenAI**：`https://api.openai.com/v1`，如 `gpt-4o-mini` / 更新的多模态型号。
  需要国际网络与外币支付，通常比国内模型贵。
- **Google Gemini（OpenAI 兼容端点）**：`https://generativelanguage.googleapis.com/v1beta/openai`，
  例如 `gemini-2.5-flash`（要支持图片）。
- **本地 Ollama**：`http://127.0.0.1:11434/v1`，装支持视觉的模型（如 `llava` 等）；
  适合不想把截图发给第三方的人。需要本机一直运行 Ollama。

## 怎么选

| 你更在意 | 建议 |
|---|---|
| 便宜/国内直连/中文商品图 | 先试 **阿里云百炼 qwen-vl / qwen3-vl** |
| 已有火山引擎账号 | 火山方舟豆包视觉 |
| 已有智谱账号 | GLM-V |
| 已有 DeepSeek key 且该视觉模型可用 | 直接绑 DeepSeek 原配置 |
| 隐私不想外发到云 | 本地 Ollama 视觉模型（自己承担硬件/效果） |
| 已有 OpenAI/Gemini key | 用对应的多模态模型 |

只要模型支持 OpenAI 的 `image_url` 多模态消息，并且地址以 `/v1` 或兼容根路径
结尾（本 skill 会自动拼 `/chat/completions`）即可。

## 绑定命令

```powershell
$env:VISION_API_KEY = "<用户自己的视觉 API Key>"
node "<SKILL_DIR>\scripts\shop.mjs" onboarding vision `
  --provider "阿里云百炼" `
  --base-url "https://dashscope.aliyuncs.com/compatible-mode/v1" `
  --model "qwen-vl-max" `
  --api-key-env VISION_API_KEY `
  --verify
Remove-Item Env:VISION_API_KEY
```

也可以 `--api-key-file <路径>`；不建议直接 `--api-key`，以免在命令行历史里留下 key。
`--verify` 发很小的一段文字请求测试；要真实验证视觉能力，执行
`shop.mjs vision --image "<商品截图>"`。

## 费用与提示词

- 视觉模型按图片 token 计费，长图或高分辨率更贵；一次发一张图，`max-tokens` 默认 900。
- 提示词可以让模型输出结构化商品信息，例如：

  ```text
  读取图片里的商品信息，只输出 JSON：
  {"platform":"","title":"","price":"","spec":""}；
  看不清的字段写 null，不要编造。并补充 1 个适合搜索同款的中文关键词。
  ```

- 视觉 API 只用于识别商品图片/截图；**不要上传身份证、支付密码、验证码、聊天记录等隐私**。
- `askVision` 会把图片直接发给该 API 服务商，不经过选品网关。不要把 key 写进 GitHub。
