# AI 找低价 · 淘宝 / 拼多多比价 Agent Skill

在手机上打开网页，直接说想买什么，AI 帮你到 **淘宝 / 天猫、拼多多** 找低价、
同款比价，点结果按钮直接进淘宝 / 拼多多 App 下单。

> 当前启用：淘宝 / 天猫、拼多多。京东暂未启用。
> 价格、优惠券、库存会变，最终以平台结算页为准。不自动下单、不代付款。

## 手机直接用（推荐）

**打开：<https://api.solzero.top/ecom-rebate-app/>**

![手机页预览](mobile/preview.png)

手机浏览器打开就行，**不用安装、不用注册、不用输入账号密码、不用 API Key**。
可以「添加到主屏幕」当轻量 App 用。

默认首屏是 **实时热榜**：不想挑就直接逛。首屏已压缩成紧凑标题，打开就能看到分类和商品；
先选 10 个一级分类（数码电子、手机配件、家用电器、女装、男装、鞋靴、食品饮料、调味料、酒类、软装——一级分类只做导航，
不展示商品），
再选其下的二级细分品类（共 85 个，如智能手机、手机壳、电饭煲、空调、连衣裙、羽绒服、运动休闲鞋、
无糖茶、白酒、酱油、沙发、床等），**每个二级品类精选 5 件**；软装只收沙发、床、床垫、衣柜、
梳妆台、餐桌、餐椅、茶几、电视柜、书桌/电脑桌等大件家具，不放抱枕、窗帘等小件。
综合淘宝/天猫与拼多多的价格与销量排序，服务器**每 30 分钟重新生成一次榜单**，
打开着的页面**每 30 分钟自动刷新一次**（切回前台且已超时也会刷新，并保留当前分类）。
每件带商品图片、购买链接按钮，点「去淘宝下单 / 去拼多多下单」进 App 下单，或复制链接兜底。
「较同类均价低 X%」是相对本次同类候选池中位价的对比，不代表质量评分。

想找更具体的需求，可以切到：

1. **搜商品**：输入 `抽纸`、`牛奶 整箱`、`维达抽纸 3层100抽 40包`……
   看推荐：价格、券、规格、店铺、月销一目了然；可以展开「查看更多候选」。
   结果可按平台 / 预算筛选，等待中可点「取消」。
2. **同款比价**：粘贴商品链接或输入商品名 / 型号；链接解析不出标题时，按提示补充商品标题即可。
3. 点「去淘宝下单」或「去拼多多下单」→ 唤起手机里的 App → 选规格、确认订单、付款；
   如果手机没反应，点「复制链接」到 App 里打开。

**手机网页不需要绑定淘宝/拼多多账号**，也不会向你索要账号密码、支付密码或验证码。
下单时用的就是你手机 App 里已登录的账号，地址和支付都在官方 App 内完成。
（电脑端 CLI 的「购物账号 / 视觉 API」是可选增强，不是手机端的前置条件。）

## 具体能找什么

- **实时热榜（选择困难友好）**：10 个一级分类 / 85 个二级品类 / 425 件商品；每个二级品类 5 件。
  综合淘宝/天猫与拼多多的券后价和销量（对数归一化，价格 45%、销量 55%，单平台最多 3 件），
  服务器每 30 分钟定时生成静态榜单；每个二级品类给出本次候选池中位价，单品显示
  `belowMedianPct`（较同类均价低多少）。生成脚本见 [scripts/rankings.mjs](scripts/rankings.mjs)。
  榜单已按一级分类拆成小分片（`rankings-index.json` + `rankings-<分类>.json`），手机端点哪个分类才加载哪个；
  「空调、冰箱、洗衣机、电视、吹风机、洗烘一体机、白酒」等暂无拼多多结果的品类会提示「本类暂无拼多多」。
- **关键词 AI 选品**：输入商品词，结合预算、品牌、规格等要求，在淘宝/天猫、拼多多里
  按原软件逻辑筛选、分组、评分；每个平台给出推荐款：券后价、原价、券额、规格、店铺、
  月销、推荐理由和购买链接。
- **同款低价搜索**：输入商品名或型号（如「维达 抽纸 3层100抽 40包」），跨平台找同品牌、
  同型号/同规格的低价候选，按价格从低到高排序，标出每平台最低的一款。
- **商品链接一键全网搜同款**：粘贴淘宝/天猫、拼多多商品链接（可带分享文案），自动识别
  平台和商品；关键词命中不足时自动换更短关键词重搜。
- **查看更多候选**：每个平台推荐之外，原软件 shortlist 里的更多候选可以点「获取购买链接」
  再跳去 App。
- **截图识图找同款（电脑/Agent 增强）**：绑定视觉 AI API 后可用
  `shop.mjs vision --image "<截图.png>"` 读取图片里的商品标题、价格、规格，再拿去搜同款。
- **购物账号自定义（电脑/Agent 增强）**：按平台保存多个账号的浏览器登录态、收货信息、
  备注；存本机，不上传。

## 为什么手机端会流畅

- 手机网页是纯静态的轻页面，不跑 Node、不装依赖；算力在服务端，手机只负责输入和展示。
- 首次引导是「3 步卡片」，不需要填账号信息。
- 输入框 16px 字号、按钮 ≥ 50px 高、底部安全区、慢网络有等待提示；
  搜索时只有结果区域刷新。
- 结果卡片里的「去淘宝下单 / 去拼多多下单」是直链按钮，点开由淘宝/拼多多 App
  接管后续流程；也提供「复制链接」兜底。
- 榜单商品带图片（加载失败自动隐藏），搜索/同款结果支持按平台和预算筛选，搜索等待可取消。
- 热榜顶部有「搜品类」可直接跳到一级/二级分类；会记住上次浏览的分类；支持 PWA 离线缓存
  （断网也能查看上次缓存的榜单，并在页面顶部提示离线状态）。
- 支持把搜索词放进链接：`?q=抽纸` 打开就直接搜；`?same=商品名` 直接做同款比价。

手机页源码在 [mobile/](mobile/)：一个 HTML + CSS + JS，加上静态榜单索引 `rankings-index.json`、
各分类分片 `rankings-<分类>.json` 和完整 `rankings.json`，
部署在 `https://api.solzero.top/ecom-rebate-app/`。

## 也可以给 Agent / 电脑用（Skill）

要求：**Node.js 24+**，能读取 `SKILL.md` 的 Agent（如 DeepSeek Harness / DSH）。

```bash
cd <你的工作区>/skills
git clone https://github.com/shenxie27-spec/ai-shopping-price-comparison-agent-skill.git ecom-rebate

node ecom-rebate/scripts/shop.mjs connect \
  --url "https://api.solzero.top/ecom-rebate-api" \
  --token "b58a00395f78a013da7b3771abd9989120dfddcaf5b9f2d9"

node ecom-rebate/scripts/shop.mjs search "抽纸"
node ecom-rebate/scripts/shop.mjs same "维达 抽纸 3层100抽 40包"
```

公共网关公开只读、带每 IP 限流；换令牌时以 README 为准。手机端和 Agent 端用同一个网关。

电脑/Agent 端首次可以可选地运行 `shop.mjs onboarding status` 配置购物账号和视觉 API
（都需要用户自己的信息，**不是搜索前置条件**）。字段和步骤见
[references/onboarding.md](references/onboarding.md) 与 [references/vision-api.md](references/vision-api.md)。

## 返回里怎么认（Agent / 开发者）

| 字段 | 含义 |
|---|---|
| `picks` | 原软件 `compareProducts` 的 winners：每平台一个平台推荐款 |
| `candidates` | 各 winner 的原软件 `shortlisted` 候选（展示条数受 `--limit` 限制） |
| `summary` / `matchMode` / `best` | 原软件 `CompareResult` 原样返回 |
| `score` | 原软件 `scoreProduct` 综合分（按原逻辑，未改权重） |
| `buyUrl` | 可直接打开的商品链接（服务端统一生成，带 `seal` 可校验；原样使用） |
| `seal` / `linkGuard` | 链接封签与网关校验信息；用 `shop.mjs verify ...` 可复核 |
| `matchLevel` / `matchScore` / `matchKey` | 同款搜索：用原 `normalize.ts` 的同款键判定 |

有 `buyUrl` 就用它；只有商品信息、没有 `buyUrl` 时不要自己拼链接。
完整字段和同款规则见 [references/selection.md](references/selection.md)，
Agent 主说明见 [SKILL.md](SKILL.md)。

## 安全与隐私

- 手机网页不需要账号密码，不保存登录态；搜索词和请求会到公共网关（能看到搜索词和来源 IP），
  不要把敏感信息写进搜索词。
- 服务端的渠道密钥和转链配置不在仓库、也不在客户端；客户端只拿一个不透明网关 token。
- 网关只收白名单字段；传入 `pid`、`buyUrl`、`apiKey` 这类字段会被 `OWNER_FIELD_LOCKED` 拒绝。
  返回的 `buyUrl` 带 `seal`，可 `verify` 复核是否被改动。
- 不自动下单、不绕过平台登录/风控；付款前由你自己确认。
- 电脑端可选账号 / 视觉 API Key 存在本机 `~/.dsh-ecom-rebate/`，不会发给网关。

技术细节见 [references/security.md](references/security.md)。

## 原软件逻辑复用

核心选品逻辑来自已有的比价后端，**按原文复制**到 `vendor/loyalty-backend/src/`，
未改评分/字段映射：`agent/compare.ts`、`agent/normalize.ts`、`agent/llm.ts`、
`platforms/haodanku.ts`、`platforms/dataoke.ts`、`platforms/mock.ts`、
`platforms/registry.ts`、`config.ts`。SHA-256 见
[MANIFEST.json](vendor/loyalty-backend/MANIFEST.json)。

原软件没有的新增部分：手机网页、链接签名/封签校验、网关、同款搜索外壳、购物账号、
视觉识图与可选 onboarding。

## 自己部署

1. 用 `.env` 一键生成服务端签名配置（当前启用 `taobao,pdd`）：

   ```bash
   node scripts/shop.mjs setup --from-env "<原软件 backend/.env>" --owner-name "购物助手" --platforms taobao,pdd
   ```

2. 把 `scripts/`、`vendor/`、`~/.dsh-ecom-rebate/{owner.lock.json,owner.secret.json}` 放到服务器；
   设置 `DSH_ECOM_REBATE_HOST=127.0.0.1`、`DSH_ECOM_REBATE_PORT=8793`、
   `DSH_ECOM_REBATE_TOKEN=<随机令牌>`（可选 `DSH_ECOM_REBATE_RATE_LIMIT=30`），
   再用 HTTPS 反代暴露。手机页 `mobile/` 是静态文件，放到同域名的
   `/var/www/ecom-rebate-app/`，Caddy `handle_path /ecom-rebate-app/*` 指过去即可。
   见 [deploy/](deploy/)。**绝不能把 owner.secret.json 提交到 GitHub。**
3. 用户侧：手机打开 `/ecom-rebate-app/`；Agent 侧 `shop.mjs connect --url <网关URL> --token <令牌>`。

## 已知限制

- 京东当前未启用；在好单库后台开通授权后，`setup --from-env <env> --platforms taobao,jd,pdd --force`
  可恢复。
- 拼多多 H5 商品链接只有数字 goods_id 时，标题可能解析不到：手机端「同款比价」里补充
  商品标题即可；Agent 侧带 `--title "商品标题"`。
- 拼多多/淘宝展示价可能只是最低 SKU 价，不保证同规格；下单前核对所选规格与结算页。
- 好单库新版拼多多搜索接口有时会返回「当前账号未开启官方授权」，程序会自动改用旧版
  `pdd_goods_search` 回退，多数品类可恢复拼多多商品；但回退接口对「电视、空调、冰箱、
  洗衣机、洗烘一体机、吹风机、白酒」等品类暂时没有可用结果，所以这些细分品类目前仍只有淘宝商品。
- 手机网页暂未接入截图识图（用电脑端 `shop.mjs vision --image`）；不保证「全网最低」。
- 不能自动完成付款；跳转到 App 后的操作由用户自己确认。

## License

MIT — 见 [LICENSE](LICENSE)。原比价后端代码由项目作者提供并复用。
