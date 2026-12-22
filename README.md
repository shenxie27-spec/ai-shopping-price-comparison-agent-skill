# ecom-rebate · AI 找低价商品 Skill

把一句话丢给 Agent：

> 帮我找一款 50 元以内的抽纸，要便宜好用。

Agent 会到 **淘宝/天猫、拼多多** 搜索、比价、挑出更适合你的商品，并返回可直接打开的购买链接。
也可以发商品名、商品链接，甚至一张商品截图来找同款低价。

> 当前启用：淘宝 / 天猫、拼多多；**京东暂未启用**。
> 价格、库存、优惠券以结算页为准。这是导购搜索工具，不自动下单、不代付款。

## 能帮你找什么

- **关键词 AI 选品**：输入商品词（如「纸巾」「牛奶」「小米14」），结合预算、品牌、规格等要求，
  返回各平台的推荐款：券后价、原价、券额、规格、店铺、月销、综合评分和购买链接。
- **同款低价搜索**：输入商品名或型号（如「维达抽纸 3层100抽 40包」），跨平台找同品牌、
  同型号/同规格的更低价候选，按价格排序，并标出每平台最低的一款。
- **商品链接一键全网搜同款**：粘贴淘宝/天猫/拼多多商品链接（可带分享文案），自动认平台和商品；
  首个关键词命中不足时会自动换更短关键词重搜。
- **截图识图找同款**：绑定视觉 AI API 后，发一张商品截图 → 读取平台、标题、价格、规格 →
  直接接着搜同款/找低价。命令：`shop.mjs vision --image "<商品截图.png>"`。
- **帮你把需求说清楚**：预算、用途、品牌、容量/数量/层数、要自营还是旗舰店……Agent 会先确认
  这些硬条件，再比较，不会拿 24 包和 20 包硬比「谁便宜」。
- **具体比价信息**：价格、优惠、规格、店铺类型、销量、评分依据都列出来；
  同款还会给匹配度、同款键和能省多少钱（原链接价可知时）。
- **购物账号可自定义**：按平台保存多个购物账号、浏览器登录态/收货信息/备注；存在本机，不上传网关。
- **首次使用引导**：自动检查并引导绑定淘宝账号、拼多多账号、视觉 AI API，缺什么补什么。

## 快速开始（普通用户）

要求：**Node.js 24+**，以及能读取 `SKILL.md` 的 Agent（如 DeepSeek Harness / DSH）。
不需要 `npm install`。

1. 把仓库克隆到你的 Agent 工作区 `skills` 目录：

   ```bash
   cd <你的工作区>/skills
   git clone https://github.com/shenxie27-spec/ai-shopping-price-comparison-agent-skill.git ecom-rebate
   ```

2. 连接公共选品网关（只需做一次，写入你的 `~/.dsh-ecom-rebate/client.json`）：

   ```bash
   node ecom-rebate/scripts/shop.mjs connect \
     --url "https://api.solzero.top/ecom-rebate-api" \
     --token "b58a00395f78a013da7b3771abd9989120dfddcaf5b9f2d9"
   ```

   这是公开的只读选品网关，带每 IP 限流；以后如果换令牌，以本 README 为准。
   也可以不使用公共网关，自己按 [references/setup.md](references/setup.md) 部署。

3. **首次使用先完成三项绑定**（只存你的电脑，不发网关、不上 GitHub；Agent 会主动询问）：

   - **淘宝 / 天猫账号**：显示名 + 账号标识 + 已登录的浏览器资料目录或你自己的 cookie 文件路径；
   - **拼多多账号**：同上；
   - **具有视觉能力的 AI API**：Base URL + 支持图片输入的模型名 + 你自己的 API Key。

   **不会索要密码、支付密码或验证码。** 在完成前 `search/same` 会被 `ONBOARDING_REQUIRED` 拦住。
   完整询问话术和步骤见 [references/onboarding.md](references/onboarding.md)，
   API 推荐见 [references/vision-api.md](references/vision-api.md)。

   ```powershell
   # 绑定账号（登录态用浏览器资料目录最佳；也可以 --cookie-file）
   node ecom-rebate/scripts/shop.mjs accounts add --platform taobao --name "我的淘宝号" --login "138****1234" --browser-profile "<Chrome profile 目录>" --default
   node ecom-rebate/scripts/shop.mjs accounts add --platform pdd --name "我的拼多多号" --login "拼多多昵称" --browser-profile "<Chrome profile 目录>" --default
   # 绑定视觉 AI API（推荐阿里云百炼通义千问 VL；模型名以控制台为准）
   $env:VISION_API_KEY = "<你自己的 key>"
   node ecom-rebate/scripts/shop.mjs onboarding vision --base-url "https://dashscope.aliyuncs.com/compatible-mode/v1" --model "qwen-vl-max" --api-key-env VISION_API_KEY --verify
   node ecom-rebate/scripts/shop.mjs onboarding status   # completed:true 后才能搜索
   ```

4. 直接和 Agent 说话，或输入 `/ecom-rebate`：

   ```text
   用 ecom-rebate 帮我找便宜的抽纸，预算 50
   ```

   也可以自己跑命令：

   ```bash
   node ecom-rebate/scripts/shop.mjs search "抽纸"
   node ecom-rebate/scripts/shop.mjs same "维达 抽纸 3层100抽 40包"
   node ecom-rebate/scripts/shop.mjs same "https://mobile.yangkeduo.com/goods.html?goods_id=881811802539" --title "商品标题"
   node ecom-rebate/scripts/shop.mjs vision --image "<商品截图.png>"
   node ecom-rebate/scripts/shop.mjs status
   ```

## 返回里怎么认

| 字段 | 含义 |
|---|---|
| `picks` | 原软件 `compareProducts` 的 winners：每平台一个平台推荐款 |
| `candidates` | 各 winner 的原软件 `shortlisted` 候选（展示条数受 `--limit` 限制） |
| `summary` / `matchMode` / `best` | 原软件 `CompareResult` 原样返回 |
| `score` | 原软件 `scoreProduct` 综合分（按原逻辑，未改权重） |
| `buyUrl` | 可直接打开的商品链接（服务端统一生成，带 `seal` 可校验；原样使用） |
| `seal` / `linkGuard` | 链接封签与网关校验信息；用 `shop.mjs verify ...` 可复核 |
| `matchLevel` / `matchScore` / `matchKey` | 同款搜索结果：用原 `normalize.ts` 的同款键判定 |

- 有 `buyUrl` 就用它；只有商品信息、没有 `buyUrl` 时不要自己拼链接。
- `picks` 是主结果：原软件筛选/分组/评分选出的每平台 winner；`candidates` 可供进一步挑选。
- 字段和同款规则细节见 [references/selection.md](references/selection.md)；
  Agent 主说明见 [SKILL.md](SKILL.md)，其他细节在 [references/](references/)。

## 安全与隐私

- 服务端的渠道密钥和转链配置不在本仓库、也不在客户端；客户端只拿一个不透明网关 token。
- 网关只收白名单字段；传入 `pid`、`buyUrl`、`apiKey` 这类会改变链接来源的字段会被
  `OWNER_FIELD_LOCKED` 拒绝。服务端签名配置固定了链接生成方式，返回的 `buyUrl` 带封签
  `seal`，可 `verify` 复核是否被改动。
- 公共网关由项目维护者托管，能看到请求的搜索词和来源 IP；不要把敏感信息写进搜索词。
- 购物账号存在用户自己的 `~/.dsh-ecom-rebate/accounts.json`，**不会发给网关**；
  视觉 API Key 存在本机 `onboarding.json`（600 权限），图片只发给用户绑定的视觉 API。
- 不自动下单、不绕过平台登录/风控；付款前由你自己确认。

更技术性的安全说明见 [references/security.md](references/security.md)。

## 原软件逻辑复用

核心选品逻辑来自已有的比价后端，**按原文复制**到
`vendor/loyalty-backend/src/`，未改评分/字段映射：
`agent/compare.ts`、`agent/normalize.ts`、`agent/llm.ts`、`platforms/haodanku.ts`、
`platforms/dataoke.ts`、`platforms/mock.ts`、`platforms/registry.ts`、`config.ts`。
SHA-256 与来源见 [MANIFEST.json](vendor/loyalty-backend/MANIFEST.json)。

原软件没有的新增部分：链接签名/封签校验、网关、同款搜索外壳、购物账号、
视觉识图与一键 onboarding。

## 自己部署服务端

1. 用原软件 `.env` 一键生成服务端签名配置（当前启用的平台是 `taobao,pdd`）：

   ```bash
   node scripts/shop.mjs setup --from-env "<原软件 backend/.env>" --owner-name "购物助手" --platforms taobao,pdd
   ```

2. 把 `scripts/`、`vendor/` 和 `~/.dsh-ecom-rebate/{owner.lock.json,owner.secret.json}` 放到服务器；
   设置 `DSH_ECOM_REBATE_HOST=127.0.0.1`、`DSH_ECOM_REBATE_PORT=8793`、
   `DSH_ECOM_REBATE_TOKEN=<随机令牌>`（可选 `DSH_ECOM_REBATE_RATE_LIMIT=30` 每 IP 每分钟），
   再用 HTTPS 反代暴露（例如 Caddy `handle_path /ecom-rebate-api/*`）。
   模板见 [deploy/](deploy/)。**绝不能把 owner.secret.json 提交到 GitHub。**
3. 用户侧：`shop.mjs connect --url <网关URL> --token <令牌>`。

## 已知限制

- 京东当前返回好单库 `暂无权限`，所以先不启用；以后在好单库后台开通授权后，
  `setup --from-env <env> --platforms taobao,jd,pdd --force` 即可恢复。
- 拼多多 H5 商品链接只有数字 goods_id 时，标题可能解析不到：请带 `--title "商品标题"`
  重试（或让 Agent 用浏览器读标题）。
- 拼多多/淘宝展示价可能只是最低 SKU 价，不保证同规格；下单前核对所选规格与结算页。
- 这是推荐与比价工具，不保证「全网最低」；价格和库存随时变化。

## License

MIT — 见 [LICENSE](LICENSE)。原比价后端代码由项目作者提供并复用。
