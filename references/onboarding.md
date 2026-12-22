# 可选增强设置：购物账号 + 视觉 AI API

**这不是首次使用的门槛，也不是手机端必需项。**

手机用户只需要打开 <https://api.solzero.top/ecom-rebate-app/>：
不用安装、不用登录、不用输入淘宝/拼多多账号密码、不用 API Key，
就能搜索、同款比价，并点击链接进入淘宝/拼多多 App 下单。

下面这些只供**电脑 / Agent 端**按需使用：

- **购物账号**：只有在电脑端用浏览器自动化打开商品时才需要记一下账号 / 登录态。
- **视觉 AI API**：只有用电脑端 `shop.mjs vision --image ...` 截图识图时才需要。

`shop.mjs search` / `same` / `link` **不需要**完成这些绑定，也不会返回 `ONBOARDING_REQUIRED`。
设置信息只存在用户自己电脑的 `~/.dsh-ecom-rebate/`，**不会发给网关**，更不会上传 GitHub。

## 先看状态（可选）

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" onboarding status
```

返回里的 `required` 是 `false`、`optional` 是 `true`。`completed:false` 只表示这些可选配置还没全填，
**不影响搜索**。`accounts.taobao.bound` / `accounts.pdd.bound` / `vision.bound` 会告诉 Agent
用户已经设置过哪一项，不要重复问。

## 可选步骤一：购物账号（用于电脑端浏览器自动化）

问用户是否要在电脑浏览器自动化时使用某个账号（有 `ask_user_question` 就用它，否则在正文里问）：

1. 显示名（如「我的淘宝号」）；
2. 账号标识：手机号、淘宝昵称或邮箱（可以只给脱敏形式，如 `138****1234`）；
3. 登录态从哪里来（二选一，推荐第一个）：
   - 已登录的浏览器资料目录，例如 Windows 的
     `C:\Users\me\AppData\Local\Google\Chrome\User Data\Default`；
   - 用户自己导出的 cookie 文件路径（**不要**让用户把 cookie 正文复制到聊天里）。
4. 可选：收货人/电话/地址/备注（用户愿给再收，只存本地）。

**绝对不要问密码、支付密码、短信验证码。** 登录由用户自己在浏览器完成。

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" accounts add --platform taobao --name "我的淘宝号" --login "138****1234" --browser-profile "C:\Users\me\AppData\Local\Google\Chrome\User Data\Default" --default
node "<SKILL_DIR>\scripts\shop.mjs" accounts add --platform pdd --name "我的拼多多号" --login "昵称或 138****1234" --browser-profile "C:\Users\me\AppData\Local\Google\Chrome\User Data\Default" --default
```

- `--login` 或浏览器 profile / cookie 至少有一个，只有空名字不算绑定。
- 若用户给的是 cookie 文件：把 `--browser-profile ...` 换成 `--cookie-file "<文件路径>"`。
- 两个平台可以共用同一个 Chrome 用户资料目录。用 `accounts list` 查看。
- 详细字段/删除/隐私见 [accounts.md](accounts.md)。

**手机用户不要做这一步**：手机 App 的登录态不出现在网页里；手机网页也不需要它。

## 可选步骤二：视觉 AI API（用于电脑端截图识图）

只有用户想「发截图找同款」时再配置。先展示 [vision-api.md](vision-api.md) 的推荐，
问用户选哪家、模型、API Key。推荐优先：**阿里云百炼通义千问 VL**（国内、OpenAI 兼容）；
其次 **火山方舟豆包视觉** / **智谱 GLM-V**；有国际支付/网络再考虑 OpenAI、Gemini。
原 `.env` 里已有 `LLM_MODEL=deepseek-v4-flash-vision-exp` 的话，也可以用自己的 DeepSeek key
绑定 `https://api.deepseek.com/v1` + 该模型（以账号实际可用为准）。

收集：**Base URL**、**支持图片输入的模型名**、**用户自己的 API Key**。
API Key 不要发到公开群；只写进本机 `onboarding.json`（chmod 600），日志/回复里只能出现脱敏值。
建议用环境变量或文件传 key，避免留在命令行历史里：

```powershell
$env:VISION_API_KEY = "<用户自己的 key>"
node "<SKILL_DIR>\scripts\shop.mjs" onboarding vision --provider "阿里云百炼" --base-url "https://dashscope.aliyuncs.com/compatible-mode/v1" --model "qwen-vl-max" --api-key-env VISION_API_KEY --verify
Remove-Item Env:VISION_API_KEY
```

`--verify` 会发一句很短的文字请求验证 URL/key/model 可调用（不验证图片能力）。
也可以用 `--api-key-file <文件>` 或 `--api-key <key>`。
之后可 `shop.mjs onboarding verify-vision` 重新验证，或
`shop.mjs onboarding vision --clear` 清除。

**真正的视觉验证**：

```powershell
node "<SKILL_DIR>\scripts\shop.mjs" vision --image "<一张商品截图.png>" --prompt "读取商品标题、价格、规格；返回适合搜索同款的中文关键词"
```

返回文本可用于下一步 `search` / `same`。图片会直接发给用户绑定的 API 服务商，不经过选品网关；
不要把含隐私的截图发给不信任的第三方。未绑定时 `vision` 会返回 `VISION_NOT_BOUND`，
不要因此阻止用户正常的关键词搜索。

## 给 Agent 的提示（仅在用户主动想用上述增强时）

```text
搜索本身不需要绑定任何账号或 API。以下都是可选的：
1. 如果以后要用电脑浏览器自动化，可以保存一个购物账号：显示名 + 账号标识 +
   浏览器资料目录 / cookie 文件路径（不要发密码、支付密码或验证码）。
2. 如果想用截图找同款（目前仅电脑端），需要你选一个支持图片输入的 AI：
   推荐阿里云百炼通义千问 VL / 火山方舟豆包视觉 / 智谱 GLM-V，并提供自己的 API Key。
```

最后再运行一次 `shop.mjs onboarding status` 只是查看可选配置状态，`completed` 不再是搜索条件。
