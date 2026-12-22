# AI 选品 / 同款判定 / 商品链接口径

> 核心选品逻辑已经写在原比价后端里。本 skill **原样复用** vendored
> `agent/compare.ts`、`agent/normalize.ts`、`agent/llm.ts`、`platforms/haodanku.ts`、
> `platforms/registry.ts`，没有再写一套评分。这里只是使用说明。

## 1. 字段（`picks` / `candidates`）

| 字段 | 含义 |
|---|---|
| `platform` | `taobao` / `pdd`（当前启用） |
| `platformName` | 显示名：淘宝 / 天猫、拼多多 |
| `goodsId` | 转链/同款要用的 `externalId`（拼多多是 `goods_sign`；淘宝当前是加长 itemid） |
| `title` | 商品标题 |
| `brand` / `model` / `category` / `spec` | 原 `normalize.ts` 填充/抽取的字段 |
| `price` | 券后价/到手价（元）；`originalPrice` 原价；`coupon` 券额 |
| `shop` / `shopType` | 店名；`self-run` 自营、`flagship` 品牌旗舰、`tmall` 天猫、`pdd-c` 等 |
| `trusted` | 原 Compare 的 `trusted` 过滤结果。淘宝/京东为天猫/自营/旗舰等；**拼多多原码恒为 true**，看到 `pdd-c` 不要自称旗舰 |
| `sales` / `reviewCount` | 好单库 `itemsale`；原 toProduct 把销量同时填进这两个字段，不是真的评价数 |
| `score` | 原 `scoreProduct` 的分数（仅 pick 上带）；**主排序依据，照搬不改** |
| `buyUrl` | 服务端统一生成、带 `seal` 的购买链接；没有可用链接时为 `null` |
| `seal` / `linkGuard` | 链接封签与校验信息；`shop.mjs verify ...` 可复核 |
| `why` | 展示用简短标签：店铺类型/月销/规格 |
| `matchScore` / `matchKey` / `candidateKey` / `matchBrand` | 仅 `same`：标题 bigram 相似度、参考同款键、候选同款键、品牌判定 |

`picks` = 原 `compareProducts` 的 `winners`（每个平台 1 个，已按原逻辑选出
并尝试取 `buyUrl`）；`candidates` = 各 winner 的原 `shortlisted`（按原 reviewCount 前 5
进入评分的那批，再按 CLI `--limit` 截断展示条数）。`best` = 原 `CompareResult.best`
（各平台 winner 里价格最低者）。`summary`/`matchMode`/`category` 也都是原样返回。
**`picks` 是主结果，不需要再另写一套选品评分。**

## 2. 原 `scoreProduct`（不改权重）

原软件先在每平台 `shortlisted` 里按销量取前 5，再用原 `scoreProduct` 评分取最高者。
具体权重与公式以 `vendor/loyalty-backend/src/agent/compare.ts` 为准——**照搬，不改**。
`--limit` 只截断输出候选条数，不改变选品流程。

## 3. 「低价好用」怎么回答

1. 先用原软件返回的 `picks` / `score` / `summary`，不要自行造另一个分数。
2. **硬条件过滤**：用户要的品牌、型号、容量、预算、是否要自营/旗舰不满足就不推。
   规格不同（24 包 vs 20 包、256GB vs 512GB）不要直接说「更便宜」，先说明差异。
   可用 `spec`+标题判断，可以算单价但要说清估算口径。
3. `trusted` 是原软件筛选结果——淘宝看 tmall/flagship，拼多多原码恒为 true，
   需要自己看 `shopType`/标题/销量，不能称其「官方认证」。
4. `sales`、`reviewCount` 都是销量，不是评价数；没有好评率就说没有。
5. 说「本次检索中最低/综合推荐」，不说「全网最低」「历史最低」。
6. 返回里的 `score` 就照原软件解释为「综合评分」；不要把内部原始渠道字段展示给用户。
7. 若想换 `candidates` 里非 pick 的候选：用 `shop.mjs link` 取 `buyUrl`；
   没有 `buyUrl` 就只给商品信息。

## 4. 没有 `buyUrl` 怎么处理（硬规则）

- `buyUrl: null` 或字段不存在 → 这个商品暂时没有可用的购买链接。
  可以照常推荐/比价，只给标题、平台、价格、店铺等；**不要编链接**。
- 转链失败会带 `linkError`（`code`、`message`），可如实说「暂时没拿到链接」。
- 有 `buyUrl` 时原样给出，并附「价格以结算页为准；该链接由本工具统一生成」。
- 用户的约束是“找低价商品链接”，不是让你说明后台链接生成规则；
  不主动提任何后台渠道字段。
- 不自动下单；付款前让用户确认。

## 5. 同款搜索（新增外壳，判定用原 normalize 逻辑）

1. 从用户文本抽 URL，解析平台 + goodsId；标题优先级：`--title` > 商品页
   `og:title`/`<title>` > 用 id 走原 adapter.search > 纯文本商品名。
   拿不到标题就 `REFERENCE_UNRESOLVED`，请用户补 `--title` 或让 agent 用浏览器读标题。
2. 关键词先完整标题；同款不足 3 个时自动退到「品牌+品类+规格」「品牌+品类」，
   合并去重后重新判定。`searchKeyword` 是最后实际用的关键词。
3. 同款键由 vendored 原 `normalize.ts` 生成：
   - `extractBrand(title)`、`extractModel(title, brand)`；有品牌+型号 → `m:<brand>|<model>`；
   - 否则 `detectCategory(title)` + `parseSpec(title, category)` → `c:<category>|<spec group>`。
   - `matchKey` 是参考商品的键；`candidateKey` 是候选的键。
   - `matchLevel:"same"` 要求两端 key 相同且品牌不冲突；`matchScore<0.3` 和 key 不同
     的只作 `similar`/丢弃。通用 `raw:default` 无明确规格时要求相似度≥0.56 才 same。
4. **品牌限制只用于同款**：原 `compareProducts` 对「纸巾/牛奶」等泛商品是同品类同规格
   跨品牌比；而同款搜索对已知品牌不一致（如维达 vs 清风）只标 similar，不进 same。
5. 有 `same` 时 `results` 只出 `same` 并按价格升序；无 `same` 才出 `similar` 并说明。
   `bestPerPlatform` 是每平台最低展示价。
6. 机械判定仍有局限：原 `extractModel` 只覆盖它定义的品牌/型号（小米、华为、苹果等），
   `parseSpec` 只覆盖纸巾/食品/饮品/数码等规则。对未识别品类不要声称「同款」，要说
   「标题/规格相近，需核对」。
7. **SKU 低价陷阱**：拼多多/淘宝展示价可能只是最低 SKU 价。下单前提醒用户打开链接
   核对所选规格、包装数量、结算价。
8. 原软件 `compare.ts` 的 link 模式只做单链接解析；本 skill 的 `same` 是新增的
   「一键全网同款」外壳，复用其 normalize 同款键，不属于原软件已有流程。

## 6. 回答结构

1. 一句结论（用原 `picks` 的 winner；若选别的 shortlist 候选说明原因）。
2. 表格：平台 | 商品 | 规格 | 券后价 | 店铺/类型 | 月销 | 购买链接。
3. 链接只放 `buyUrl`；没有链接的写「暂无可用链接」或给出商品名让用户搜。
4. 本次检索时间（`searchedAt`）+「以结算页为准」。
5. 透明说明：该链接由本工具统一生成，价格以结算页为准。
6. `warnings` / `summary` 里「部分平台暂不可用」要如实说，不要假称所有启用平台都搜了。

## 7. 识图找同款

用户发商品截图 → 确认绑定视觉 API → `shop.mjs vision --image <path>` →
从返回文本拿标题/规格 → `same` 或 `search`。不要把截图内容当作已核实的成交价；
仍需提醒以结算页为准。
