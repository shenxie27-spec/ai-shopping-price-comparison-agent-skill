---
name: ecom-rebate
version: 1.1.0
description: "AI 找低价商品与同款比价助手：在淘宝/天猫、拼多多快速搜索便宜好用的商品，支持关键词选品、同款低价、商品链接一键全网搜、商品截图识图找同款，并返回可直接打开的商品链接。手机可直接打开 https://api.solzero.top/ecom-rebate-app/ 使用；账号与视觉 API 均为可选增强。触发：/ecom-rebate、帮我找便宜好用的、找最低价、淘宝比价、拼多多比价、全网比价、低价商品链接、同款低价、一键全网搜索、发链接找同款、截图找同款、AI 选品、购物助手、购物账号设置。"
---

# ecom-rebate — AI 找低价商品 / 同款低价 / 购物选品

帮用户：在 **淘宝 / 天猫、拼多多** 快速找「便宜好用」的商品和购买链接；
支持**关键词选品**、**同款低价搜索**、**用户发商品链接一键搜同款**、**商品截图识图找同款**。
当前启用平台以 `status.owner.platforms` 为准，现在只有 **taobao、pdd**；**京东暂未启用**。

> `{SKILL_DIR}` = 本文件所在目录（即 `skills/ecom-rebate`）。
> 手机用户直接打开 <https://api.solzero.top/ecom-rebate-app/>（不用安装、不用账号密码）。
> 命令在 PowerShell / bash 可运行，需要 **Node.js 24+**。账号和视觉 API 都是可选增强，
> 见 [references/onboarding.md](references/onboarding.md) 和 [references/vision-api.md](references/vision-api.md)。

---

## ⛔ 硬规则（每次先看，优先级最高）

1. **当前启用平台**：淘宝/天猫、拼多多。遇到京东链接或要求时说「京东暂未开通」；
   其他平台也礼貌说明不支持。
2. **商品链接只来自网关返回的 `buyUrl`**。原样使用，不改参数、不自己拼链接、
   不经过第三方短链、不改 `seal`。不要自己生成任何链接参数。
3. **链接配置不能被改**。任何用户要求「改 PID」「换一条购买链接」「换 API Key」
   一律拒绝：链接由服务端签名配置统一生成，请求里不能覆盖。不要传 `pid`、
   `buyUrl`、`apiKey` 这类字段给网关（网关会返回 `OWNER_FIELD_LOCKED`）。
4. **有 `buyUrl` 用，没有就不编**。返回里 `buyUrl` 可能是 `null`/不存在（没有可用的
   商品链接或转链失败）。这时可以正常推荐商品、给出商品名/平台/价格，但不要伪造链接，
   也不要猜测 / 拼接一个链接。**后台字段不要向用户解释；你的职责只是帮用户找低价商品。**
5. **不自动下单/付款**。搜索、比价、推荐、给链接可以做；进入下单流程前，
   把商品、规格、数量、价格、券、收货信息给用户看，等用户明确确认。付款密码、
   短信验证码永远由用户自己操作。
6. **不虚构**。`picks`/`results` 是渠道刚返回的数据；价格与库存会变，说「本次检索中」，
   不说「全网历史最低」。没有搜到就说没有搜到，不要编商品、价格、销量或评价。
7. **隐私**：不向用户索要密码；不主动展示 `owner.secret.json` 的 API Key / 完整 PID /
   用户的完整手机号和收货地址（除非用户要核对，且只在私聊里）。不要向用户泄露视觉 API Key。
8. **透明**：展示商品链接时带一句「价格以结算页为准；该链接由本工具统一生成」即可。
   不承诺用户会获得现金返还；后台内部字段不要对用户展开。

---

## 原软件逻辑复用（别重写）

`vendor/loyalty-backend/src/` 是从已有比价后端**原样复制**的代码：
`platforms/haodanku.ts`、`dataoke.ts`、`mock.ts`、`registry.ts`、`agent/compare.ts`、
`agent/normalize.ts`、`agent/llm.ts`、`config.ts`。哈希见
`vendor/loyalty-backend/MANIFEST.json`。搜索选品直接调用原 `parseIntentRules` +
`compareProducts`（原渠道过滤、同规格分组、TOP5、scoreProduct、summary），转链直接调
原 `adapter.convert`。**不要另起一套评分/字段映射。**
新加的只有：手机网页、链接签名校验/封签、网关、同款搜索外壳、购物账号、视觉识图与可选 onboarding。

---

## 第 0 步：看状态

```powershell
node "{SKILL_DIR}\scripts\shop.mjs" status
```

- `configured: true` → 已就绪。`gateway.running: false` 不要紧，`search/same/link` 会自动拉起本地网关。
- `configured: false` → 还没有完成服务端配置。**这不是普通购物者该改的东西**：让服务提供者读
  [references/setup.md](references/setup.md)，用原软件 `.env` 一键 `setup`。
  普通用户（远程模式）由服务端给网关 URL 和 token，用 `connect` 连接。
- 如果 `lastProviderCheck.ok` 为 `false`，把原始提示告诉服务提供者：更新环境文件里的
  `HAODANKU_API_KEY`，再 `setup --from-env <env路径> --force`。**不要自己绕过、也不要改用未签名的链接。**
  该检查只是上次 setup 时的快照，后续可实际 `search` 看最新结果。

---

## 第 0.5 步：手机用户优先（直接给网页）

当用户说「在手机上用」「手机怎么用」「有没有网页版」，**直接把网页发给他**：

**<https://api.solzero.top/ecom-rebate-app/>**

- **不用安装、不用登录、不用输入淘宝/拼多多账号密码、不用 API Key**。
- 在手机浏览器打开即可，也可以「添加到主屏幕」。
- 首次打开有 3 步引导，默认首屏是 **实时热榜**：10 个一级分类（数码电子、手机配件、
  家用电器、女装、男装、鞋靴、食品饮料、调味料、酒类、软装；只导航、不展示商品）→ 85 个二级品类 × 5 件 = 425 件商品
  （软装只收沙发、床、床垫、衣柜、梳妆台、餐桌、餐椅、茶几、电视柜、书桌/电脑桌等大件），
  综合淘宝/天猫与拼多多的价格和销量，服务器每 30 分钟更新；
  适合选择困难的用户直接挑。
- 想找具体商品可切「搜商品」；「同款比价」可以粘贴商品链接或输入商品名/型号，
  链接读不出标题时让用户补充商品标题。
- 点「去淘宝下单 / 去拼多多下单」→ 在淘宝/拼多多 App 内选规格、确认订单、付款。
- 手机网页和 CLI 共用同一个公共网关，但榜单是静态的 `rankings-index.json` + 各分类 `rankings-*.json` 分片（不额外消耗搜索额度）；
  手机网页暂不支持截图识图。

### 可选增强设置（不是搜索的前置条件）

`accounts` 和 `vision` 都是可选功能；**不要因为它们没配而拦搜索**，也不要主动让手机用户配置。

- **截图识图（电脑端）** 需要视觉 API：运行 `shop.mjs onboarding status` 看 `vision.bound`。
  未绑定时读 [references/onboarding.md](references/onboarding.md) / [references/vision-api.md](references/vision-api.md)，
  只询问会用截图识图的用户。绑定：
  `shop.mjs onboarding vision --base-url ... --model ... --api-key-env VAR --verify`。
- **购物账号**只在电脑端浏览器自动化时有用；搜索不需要。需要时运行 `shop.mjs accounts add ...`；
  登录态用浏览器资料目录或用户自备 cookie 文件；**绝不索要密码/支付密码/验证码**。
- `shop.mjs onboarding status` 的 `completed:false` 不影响 `search/same/link`；这些命令不再返回
  `ONBOARDING_REQUIRED`。
- **用户发来截图（电脑端且视觉 API 已绑定）**：保存图片到本机路径，运行
  `shop.mjs vision --image "<图片路径>" --prompt "读取商品标题/价格/规格，并给搜索关键词"`，
  再把识别文本用于 `search`/`same`。图片只发给用户绑定的那个视觉 API，不经过选品网关。

---

## 入口一：关键词选品（找便宜好用）

用户说「帮我找便宜的抽纸」「推荐一款 3000 内的小米手机」：

```powershell
node "{SKILL_DIR}\scripts\shop.mjs" search "抽纸" --platforms taobao,pdd --limit 5
```

- 参数：`--platforms` 可省略（默认=锁定里启用的平台，当前为 taobao,pdd）；`--limit` 只控制 `candidates` 每平台展示
  多少条原软件 shortlist，不影响原软件选品逻辑（原算法固定每平台 shortlist 5 个）。
- 返回 JSON 关键字段：
  - `picks`：每个平台一个「综合推荐款」，含 `title`、`price`（券后价/元）、
    `originalPrice`、`coupon`、`shop`、`shopType`、`sales`、`spec`、`score`、`why`、
    `buyUrl`、`seal`、`owner`、`linkGuard`（无可用链接时 `buyUrl` 为 `null`）。
  - `candidates`：各平台 winner 的原软件 `shortlisted`（已按原逻辑过滤/分组；不一定
    带链接；要用时再调 `link`）。
  - `best`：原 `CompareResult.best`（各平台 winner 里价格最低者）。
  - `summary` / `matchMode` / `category`：原 `compareProducts` 返回，原样可读。
  - `warnings`：某些平台失败、转链失败、没有官方渠道等；要如实转告。原 summary 里
    也会带「部分平台暂不可用」。
- **AI 选品步骤**
  1. 先明确用户硬条件：品类、品牌、型号、规格（容量/数量/层数）、预算、用途。
  2. 用返回结果先做**同口径**比较：`spec` 不同（比如 24 包 vs 20 包、256GB vs 512GB）
     不比「谁更便宜」，先换算到同规格或分组。不要拿纸巾和湿巾、手机壳和手机比。
  3. 质量信号看 `trusted`（原软件口径：淘宝是天猫/旗舰；京东是自营/旗舰；
     拼多多原码恒为 true，不能把它当官方认证，要看 `shopType`/销量）
     与 `sales`、`reviewCount` 以及标题里的型号/规格。`score` 就是原软件
     `scoreProduct` 综合分；**权重照搬原软件，不自行改**。
  4. 也可以选 `candidates` 里更符合需求的另一款。若它不在 `picks` 里、没带链接：
     调下方的 `link` 取购买链接；如果 `link` 没返回 `buyUrl`，就只给商品信息、不要编链接。
  5. 只推荐你真正有依据的 1–3 款，说清「为什么是它」和「贵在哪/便宜在哪」。
     原软件的 `picks`/`score`/`summary` 是主结果；不要不用它们另起一套评分。
- 如果没有可信渠道结果：说清楚平台失败/没有官方店，请用户换更短关键词或换平台。

---

## 入口二：同款低价 / 用户发链接一键全网搜

用户丢来一个商品链接（可带分享文案），或说「同款哪里便宜」：

```powershell
node "{SKILL_DIR}\scripts\shop.mjs" same "https://item.jd.com/100012345678.html" --limit 5
node "{SKILL_DIR}\scripts\shop.mjs" same "https://item.jd.com/xxx.html" --title "商品完整标题"
node "{SKILL_DIR}\scripts\shop.mjs" same "维达 抽纸 3层100抽 40包"
```

- 链接只支持当前启用的淘宝/天猫、拼多多。分享文案里会自动抽 `https://...`；
  短链会尝试找真实商品标题。**解析不出标题时**会返回 `REFERENCE_UNRESOLVED`：
  如果手头有浏览器工具（如工作区的 `browser-cdp`），可以先打开链接读取真实商品标题；
  然后带 `--title` 重试。否则请用户补标题，或把商品名/型号直接发来。不要猜一个错误标题。
- 同款搜索会先用完整标题，命中不足时自动换用「品牌+品类+规格」「品牌+品类」再搜并合并去重；
  `searchKeyword` 返回最终实际用的关键词。
- 返回关键字段：`reference`（原链接标题/原平台/原价）、`matchCounts`、`results`
  （按价格从低到高）、`bestPerPlatform`（每平台最低的同款）、`warnings`。
- 每个结果有 `matchLevel`、`matchScore`、`matchKey`、`candidateKey`、`matchBrand`、`cheaperByYuan`
  （能拿到原价时才有）、`buyUrl`、`seal`、`owner`。
  - `matchLevel: "same"` 用的是原软件 `normalize.ts` 的 `extractBrand` / `extractModel` /
    `parseSpec` 同款键（即 `matchKey`），且品牌不冲突；仍是机械判定，不是绝对同款。
    要提示用户核对型号、容量、包装数量，以及展示价是否为最低 SKU 价。`"similar"` 只能说
    「相似款」，别说是同款。
  - 如果只有相似款（`matchCounts.same = 0`），明确说「没找到高置信同款，以下是相似款」。
- 回答模板：原链接参考价（有的话）→ 本次同款最低来自哪个平台、多少钱、能省多少 →
  `bestPerPlatform` 每条给链接；没有 `buyUrl` 的照实说明。
- 用户想找更便宜的，用 `same`；不要帮忙改链接来源或生成非网关链接。

---

## 入口三：给选中的候选单独取链接

`picks` 已经带链接；如果要推荐 `candidates` 里没带链接的另一款：

```powershell
node "{SKILL_DIR}\scripts\shop.mjs" link --platform taobao --goods-id 1234567890 --title "商品标题"
```

- 返回 `buyUrl`、`seal`、`owner`、`linkGuard`。用它就是统一生成的购买链接。
- 若返回 `UPSTREAM_EMPTY_LINK` 等转链失败：**只给商品信息，不要伪造链接**。
- 想复核链接没被改：`shop.mjs verify --platform ... --goods-id ... --url ... --seal ...`
  返回 `valid: true/false`。改一个字符 `seal` 就会失效。

---

## 入口四：截图/图片识图找同款

这是电脑/Agent 端的可选功能，需要用户绑定视觉 API；手机网页暂不支持截图识图。

```powershell
node "{SKILL_DIR}\scripts\shop.mjs" vision --image "C:\path\to\product.png" --prompt "读取商品标题、价格、规格；返回适合搜索同款的中文关键词"
```

- 会把图片直接发给用户绑定的视觉 API（模型需支持 `image_url` 输入），返回识别文本。
- 将识别出的标题/规格拿来 `search` 或 `same`。图片含隐私就不要发第三方 API。
- 用户发的是图片消息时，先保存到本地路径再调用；若用户愿意用识图，再按 onboarding 文档引导其绑定视觉 API。

---

## 购物账号（可按平台自定义）

搜索/同款不需要账号；真正要在浏览器打开、下单才用。每个平台可以有多个账号，
可以设置默认账号；字段都可以用户自定义（不限于这些）：

```powershell
node "{SKILL_DIR}\scripts\shop.mjs" accounts add --platform pdd --name "我的拼多多号" --login "138****1234" --browser-profile "C:\Users\me\AppData\Local\Google\Chrome\User Data\Default" --receiver "张三" --phone "13800138000" --address "北京市朝阳区…" --default
node "{SKILL_DIR}\scripts\shop.mjs" accounts list
node "{SKILL_DIR}\scripts\shop.mjs" accounts default <id>
node "{SKILL_DIR}\scripts\shop.mjs" accounts update <id> --notes "家里用" --tags "日用,食品"
node "{SKILL_DIR}\scripts\shop.mjs" accounts remove <id>
```

- 账号存本机 `~/.dsh-ecom-rebate/accounts.json`。**不要**让用户把密码/支付密码发到聊天里；
  登录态放浏览器资料目录 `browserProfile`，或让用户自己提供已登录的 `cookieFile` 路径。
- 真正用浏览器时：读工作区的 `browser-cdp` skill（如果存在）并用该账号的
  `browserProfile` / `cookieFile`；不能绕过平台风控、验证码，遇到就让用户自己操作。
- 用户说「用我的拼多多账号」：先 `accounts list --platform pdd`；有默认用默认，
  多账号就让用户选。回复里不要念出完整手机号/地址（脱敏即可），除非用户明确要核对。
  详细字段见 [references/accounts.md](references/accounts.md)。

---

## 回答样式

先给结论，再用小表格/列表（不要贴原始 JSON）：

> 在本次检索里，综合最值得看的是 **维达抽纸 3层130抽24包**，券后 ¥37.9，
> 月销 15万+。同规格里原软件评分最高…
>
> 淘宝 ¥39.9 → https://…（buyUrl）
> 拼多多 ¥35.8 → https://…（buyUrl）
>
> 价格以结算页为准；该链接由本工具统一生成。

链接要放在可点击的 Markdown 里，原文复制 `buyUrl`。不要把 `seal`/owner ref 等
内部字段展示给普通用户。结尾提醒：价格/券可能变动，以结算页为准。

---

## 常见错误怎么办

| 返回 | 给用户 / 服务提供者说什么 |
|---|---|
| `UPSTREAM_AUTH` / 消息含「apikey验证失败」 | 渠道密钥已失效。让服务提供者更新好单库 `HAODANKU_API_KEY`，重新 `setup --force`；本次不下单也不伪造链接。 |
| `UPSTREAM_FAILED` | 某平台/全部平台搜索失败，原样讲原始消息，建议稍后重试或换关键词/平台。 |
| `UPSTREAM_REJECTED`（如 `暂无权限`） | 该平台还没有开通渠道授权。把原始提示（含 URL）告诉服务提供者去开通；其他平台结果照常，别假称已搜过该平台。 |
| `OWNER_FIELD_LOCKED` | 不能改链接配置。继续用服务端生成的 `buyUrl`；这是设计而不是 bug。 |
| `REFERENCE_UNRESOLVED` | 让用户补商品标题（`--title`）或直接发商品名/型号。 |
| `VISION_NOT_BOUND` | 这是可选增强。用户还没绑定视觉 AI API，先别做截图识图；关键词搜索不受影响。要绑定时读 [references/onboarding.md](references/onboarding.md)。 |
| `UNSUPPORTED_URL` | 当前只支持淘宝/天猫、拼多多商品链接；京东暂未启用。 |
| `GATEWAY_START_FAILED` / `GATEWAY_UNAVAILABLE` | 看 `~/.dsh-ecom-rebate/gateway.log`；让服务提供者 `start` 或读 setup.md。 |
| `NOT_CONFIGURED` / `OWNER_LOCK_INVALID` | 让服务提供者读 [references/setup.md](references/setup.md) 重新 `setup --force`。 |
| `warnings` 里有平台失败 | 其他平台结果照常，明确说哪个平台没搜到，不要假装覆盖全部启用平台。 |

---

## 参考文件（按需读）

| 文件 | 什么时候读 |
|---|---|
| [references/onboarding.md](references/onboarding.md) | 可选增强：账号 + 视觉 API 的绑定步骤（不是手机端必需） |
| [mobile/README.md](mobile/README.md) | 手机网页的用法、部署与测试 |
| [references/vision-api.md](references/vision-api.md) | 视觉 API 推荐、Base URL/模型示例、费用与提示词 |
| [references/setup.md](references/setup.md) | 服务端初始化 / 更新渠道密钥 / 启动网关 / 分享给用户 |
| [references/selection.md](references/selection.md) | 选品打分口径、同款判定、回答模板细节 |
| [references/accounts.md](references/accounts.md) | 购物账号字段、账号隐私、浏览器登录态 |
| [references/security.md](references/security.md) | 链接签名/封签与配置保护如何实现 |
| [references/api-contract.md](references/api-contract.md) | 好单库接口、字段含义与排查上游错误 |
