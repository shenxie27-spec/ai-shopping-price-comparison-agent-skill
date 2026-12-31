# 已配置的渠道 API（好单库 v3）与字段

来源：原比价后端 `backend/src/platforms/haodanku.ts`、
`backend/src/config.ts`、`backend/.env`（只记录结构，不复制真实密钥）。
**`vendor/loyalty-backend/src/` 是这些原文件的未改动副本；下面只是阅读索引。**

## 鉴权与响应壳

- Base URL：`https://v3.api.haodanku.com`（可用 `HAODANKU_BASE_URL` 覆盖）
- 鉴权参数：`apikey = HAODANKU_API_KEY`
  - GET：query `?apikey=...&...`
  - POST：`application/x-www-form-urlencoded`，表单内 `apikey=...&...`
- 成功：JSON `code` 为 `1` 或 `200`，取 `data`
- 原 `HaodankuBase.unwrap`：`code` 为 1/200 取 `data`；**`code===0` 返回 null**
  （原代码把部分无数据/错误都当空结果）；其他 code 抛
  `好单库 <path>: [code] <msg>`。原代码未读 `sub_msg`，这是原样行为。
- 原适配器 `fetch` 超时 15 秒，没有自己重试。重试由原 `compareProducts` 做一次；
  `same` 外壳也做一次。

## 搜索

| 平台 | 路径 | 参数 | 返回商品 ID |
|---|---|---|---|
| 淘宝 / 天猫 | `GET /supersearch` | `keyword`，`back` 只能取 1/2/5/10/20/50/100 | `itemid` |
| 京东（暂未启用） | `GET /unify_jdgoods_search` | `keyword`，`back` 只能取 1/2/5/10/20/30/50，`sort=2` | `itemid` / `item_id` |
| 拼多多 | `GET /unify_pdd_goods_search` | `keyword`，`limit`，`sort=2` | `goods_sign` / `goods_sign_id`（**不是**普通数字 goods_id） |

原 `compareProducts` 给 search 传 `pageSize: 50`（这是合法的 back/limit）；
原适配器直接把 `req.pageSize ?? 50` 透传，不做取值校正。`same` 外壳用 50，
`resolveReference` 的按 id 回退用 5（都合法）。

原代码的字段归一化（**逐字来自原 `Haodanku*Adapter.toProduct`，照搬未改**）：

- `price = itemendprice`（券后/到手价；为 0 时回落 `itemprice`）
- `trusted`：淘宝店名含 旗舰/官方/品牌 → flagship，`shoptype=B` → tmall（trusted 两者取或）；
  京东店名含自营/旗舰/官方/品牌 → self-run/flagship（trusted 两者取或）；
  **拼多多原代码写的是 `trusted: true`**（原样保留）。
  所以拼多多候选不是「官方认证」，输出 `shop` 常为空、`shopType` 可能 `pdd-c`；
  不要对用户说它是旗舰。
- 评价数：好单库搜索没有评价数，原 `toProduct` 直接把 `itemsale` 同时填进
  `reviewCount` 和 `salesCount`；因此原 `scoreProduct` 的 review 项实际也是销量。
  本 skill 不编造「好评率/评价数」。
- 原适配器还带回渠道内部使用的原始数值字段；原评分逻辑会使用它们。
  这些字段不对外展示，公开候选只输出价格、券、规格、店铺、销量等购物信息。

## 转链

| 平台 | 方法 + 路径 | 必填 | 返回链接字段 |
|---|---|---|---|
| 淘宝 | `POST /ratesurl` | `itemid`，`pid=TAOBAO_PID`，`get_taoword=1`，`title`，`tb_name`（若配置了 TAOBAO_NICK） | `item_url` / `itemUrl` / `url`，`coupon_click_url`，`taoword` |
| 京东（代码保留但未启用） | `POST /unify_jditems_link` | `material_id = 商品 id` | `shortURL` / `clickURL` / `url` |
| 拼多多 | `POST /unify_pdditems_link` | `itemid = goods_sign` | `mobile_short_url` / `short_url` / `url`，`mobile_url` |

要点：

- 淘宝转链请求**必须带服务端配置的 `TAOBAO_PID`**；没配 PID 直接报错。`TAOBAO_NICK` 可空，
  有则作为 `tb_name` 传给好单库（好单库后台对该淘宝账号的授权）。
- 京东、拼多多没有 `pid` 参数可传入，使用好单库账号里绑定的官方渠道账号（京东暂未启用）。
  它们的 `linkGuard.ownerPidMatched` 会是 `null`，`basis=provider-conversion-request`。
- 淘宝链接若带 `pid=`，网关会检查必须等于配置的 PID，否则拒绝返回（`LINK_PID_MISMATCH`）。
  若返回的是不含 `pid` 的短链（如 s.click 不透明链），`ownerPidMatched=null`，
  `basis=provider-conversion-request`，因为转链请求本身就是带该 PID 发出的。
- 转链可能返回 `taoword`（淘口令）、`coupon_click_url` 等；`buyUrl` 是主链接，
  其它字段是原样附带，别自行拼装。
- 好单库不返回可下单的原始订单，也不替用户登录淘宝/京东/拼多多账号；「购物账号」
  只是本机浏览器登录态的配置，不参与转链。

## 原软件的 LLM 配置

`.env` 里还配置了 DeepSeek 的 `LLM_BASE_URL/LLM_API_KEY/LLM_MODEL`（用于原后端做意图解析）。
**这个 skill 不依赖也不复制这个 LLM key**：用原代码里的规则引擎 `parseIntentRules`
（同在 vendored `agent/llm.ts`），不调用外部 LLM；选品直接调原 `compareProducts`。
若以后要加 LLM 意图解析，先让服务端管理员明确同意，并且不要写进公开文件。

## 实测记录（2026-12-23，使用原 `.env`）

- `supersearch`（淘宝）成功，`code=1`，返回 20 条；`ratesurl` 带配置里的 `pid`
  成功返回 `s.click.taobao.com` 链接 + `taoword`（淘口令）。
- `unify_pdd_goods_search` 成功，`code=200`，返回 20 条；`unify_pdditems_link`
  用 `goods_sign` 成功返回 `p.pinduoduo.com` 链接。
- `unify_jdgoods_search` 返回 `code=500`、`msg=暂无权限, 请前往
  https://publish.haodanku.com/Promotioncenter/auth?platform=2 开通京东官方账号`。
  按当前决定**京东暂不启用**：`owner.lock` 的 platforms 只有 `taobao,pdd`，
  网关不会请求京东。以后想恢复：`setup --from-env <env> --platforms taobao,jd,pdd --force`。
- 好单库当前 `supersearch` 返回的淘宝 `itemid` 是加长字符串（如 `DDrp4Gw…`），
  不是旧文档里的纯数字；转链时直接把它当 `itemid` 用。普通淘宝商品链接里的数字
  id 仍先通过商品页标题 / `--title` 回退再搜索。
- `unify_pdd_goods_search` 的 `shopname` 经常为空；原 `toProduct` 不做品牌回退，
  所以 `shop` 可能为空、`shopType` 通常 pdd-c、`trusted` 仍为 true（原逻辑）。
- 改用 vendored 原 `haodanku.ts` 且启用 `taobao,pdd` 后，真实 `search "纸巾"`
  返回 2 个 pick：拼多多 ¥34.70（shopType pdd-c）和淘宝 ¥59.90（旗舰），
  `warnings` 为空；`same`/转链也直接走原 adapter。
- `unify_pdd_goods_search` 的 `keyword` 不支持数字 `goods_id`（返回
  `不支持数字商品id 搜索`）；转链用返回的 `goods_sign`。若用户给的是普通拼多多
  H5 链接（只有 goods_id），H5 页是 JS 壳拿不到标题：可用浏览器打开读标题后带
  `--title` 重试，或直接让用户给商品名。
- 长的修饰词标题可能让 `supersearch` 返回 `code=0 msg=数据已获取完毕或获取数据失败!`；
  skill 会把它当「无结果」处理，并用简化关键词（品牌+品类+规格）回退重搜。

## 拼多多搜索回退（2026-12-30）

- 实测 `/unify_pdd_goods_search` 返回 `{"code":0,"msg":"当前账号未开启官方授权","data":[]}`。
  原 `HaodankuBase.unwrap` 把 `code===0` 当作空结果，所以不会报错，拼多多商品会静默消失。
- `scripts/lib/loyalty.mjs` 的运行时包装在拼多多主搜索返回空时，改调旧接口
  `GET /pdd_goods_search?keyword=...&limit=50&sort=2`，并用原适配器的 `toProduct` 映射。
  拼多多转链 `/unify_pdditems_link` 仍正常可用。
- 旧接口并非所有关键词都有货：恢复数码电子等分类后，「电视」「空调」「冰箱」「洗衣机」
  「洗烘一体机」「吹风机」「白酒」等二级品类暂时只有淘宝商品；`笔记本电脑` 虽有少量结果
  但综合排序后未进入前 5，也会显示纯淘宝。恢复官方 `/unify_pdd_goods_search` 授权后
  会自动优先走主接口。
