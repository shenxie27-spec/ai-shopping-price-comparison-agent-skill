# 首次使用：绑定淘宝/拼多多账号 + 视觉 AI API

适用对象：**通过公共网关使用本 skill 的普通用户**（远程模式）。
本地自用模式（自己电脑自己用）不需要这套门槛。

> 这三个绑定是本 skill 的首次使用前置条件。绑定信息只存在用户自己电脑的
> `~/.dsh-ecom-rebate/`，**不会发给网关**，更不会上传 GitHub。
> 在 `shop.mjs onboarding status` 显示 `completed: true` 前，远程 `search/same/link`
> 会返回 `ONBOARDING_REQUIRED`。

## 第 0 步：先看状态

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" onboarding status
```

返回 `completed:false` 时看 `missing`，缺什么就补什么。`accounts.taobao.bound` /
`accounts.pdd.bound` / `vision.bound` 会告诉 Agent 用户已经绑定哪一项，不要重复问。

## 第 1 步：绑定淘宝 / 天猫账号（必做）

先问用户（有 `ask_user_question` 就用它，否则在正文里问）：

1. 这个账号的显示名（如「我的淘宝号」）；
2. 账号标识：手机号、淘宝昵称或邮箱（可以只给脱敏形式，如 `138****1234`）；
3. 登录态从哪里来（二选一，推荐第一个）：
   - **浏览器资料目录**：用户自己先登录淘宝，把 Chrome/Edge 的 profile 目录给 Agent。
     例如 Windows 的 `C:\Users\me\AppData\Local\Google\Chrome\User Data\Default`；
     也可以用工作区 `browser-cdp` skill 打开一个专用 profile 让用户扫码登录。
   - 用户自己导出的 **cookie 文件路径**（不要让用户把 cookie 正文复制到聊天里）。
4. 可选：收货人/电话/地址/备注（用户愿给再收，只存本地）。

**绝对不要问密码、支付密码、短信验证码。** 登录由用户自己在浏览器完成。

把信息存成账号：

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" accounts add --platform taobao --name "我的淘宝号" --login "138****1234" --browser-profile "C:\Users\me\AppData\Local\Google\Chrome\User Data\Default" --default
```

若用户给的是 cookie 文件：把 `--browser-profile ...` 换成 `--cookie-file "<文件路径>"`。
有多账号再加一条；用 `accounts list` 查看。**`--login` 或浏览器 profile / cookie 至少要有
一个**，只有空名字不算绑定。

## 第 2 步：绑定拼多多账号（必做）

同样询问显示名、账号标识、登录态来源（浏览器资料目录 / cookie 文件）、可选收货信息：

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" accounts add --platform pdd --name "我的拼多多号" --login "昵称或 138****1234" --browser-profile "C:\Users\me\AppData\Local\Google\Chrome\User Data\Default" --default
```

拼多多和淘宝可以共用同一个 Chrome 用户资料目录，也可以各自用不同目录。
**不要**索要密码或短信验证码。

## 第 3 步：绑定“具有视觉能力的 AI API”（必做）

先向用户展示 [vision-api.md](vision-api.md) 的推荐，问用户用哪家、模型、API Key。
推荐优先：**阿里云百炼 通义千问 VL**（国内、OpenAI 兼容）；其次
**火山方舟 豆包视觉** / **智谱 GLM-4V**；有国际支付/网络再考虑 OpenAI、Gemini。
原软件 `.env` 里已有 `LLM_MODEL=deepseek-v4-flash-vision-exp` 的话，也可以用自己的
DeepSeek key 绑定 `https://api.deepseek.com/v1` + 该模型（以账号实际可用为准）。

要收集的三项：**Base URL**、**模型名（必须支持图片输入）**、**用户自己的 API Key**。
API Key 不要让用户发到公开群；拿到后只写进本机 `onboarding.json`（chmod 600），
回复/日志里只能出现脱敏值。推荐用环境变量或文件传 key，避免留在命令行历史里：

```powershell
$env:VISION_API_KEY = "<用户自己的 key>"
node "<SKILL_DIR>\scripts\shop.mjs" onboarding vision --provider "阿里云百炼" --base-url "https://dashscope.aliyuncs.com/compatible-mode/v1" --model "qwen-vl-max" --api-key-env VISION_API_KEY --verify
Remove-Item Env:VISION_API_KEY
```

`--verify` 会用该 API 发一句很短的文字请求验证 URL/key/model 是否可调用（不验证图片能力）。
也可以 `--api-key-file <文件>` 或直接 `--api-key <key>`。
之后可 `shop.mjs onboarding verify-vision` 重新验证，或
`shop.mjs onboarding vision --clear` 清除。

**真正的视觉验证**：`shop.mjs vision --image "<一张商品截图.png>"`，让模型提取标题/规格。
返回内容可用于下一步 `search` / `same`。图片会直接发给你绑定的那个 API 服务商，
不经过选品网关；不要把含隐私的截图发给不信任的第三方。

## 第 4 步：确认完成

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" onboarding status
```

`completed: true` 之后才能正常 `search` / `same`。若返回 `ONBOARDING_REQUIRED`，
`details.onboarding.missing` 会列出还缺哪一项——把缺的告诉用户，继续用上面的命令补。
不要在未完成时伪造绑定或绕过。

## 给 Agent 的询问顺序（抄给用户看）

```text
使用前需要先绑定三样（都只保存在你电脑上，不发到网关）：
1. 淘宝/天猫账号：想用哪个账号？给一个显示名和账号标识即可，不要发密码；
   最好用已经登录的浏览器资料目录，或者你导出的 cookie 文件路径。
2. 拼多多账号：同上（可以和淘宝用同一个浏览器资料目录）。
3. 视觉 AI API：推荐阿里云百炼通义千问 VL / 火山方舟豆包视觉 / 智谱 GLM-4V；
   需要你提供一个支持看图的模型名、Base URL 和该服务商自己的 API Key。
```

绑定账号的字段、修改/删除、隐私说明见 [accounts.md](accounts.md)。
