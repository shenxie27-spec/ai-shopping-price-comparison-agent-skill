# 链接签名与配置保护

## 目标

1. 用户拿到的购买链接始终由服务端统一生成，来源不能被请求参数改变；
2. 用户不能通过对话、请求参数或改本地文件把 `buyUrl` 换成别的链接 / 自己的 PID；
3. 没有可用链接时，只给商品信息，不编造链接。

## 机制

### 1. 服务端签名配置 `owner.lock.json`

`setup` 生成 Ed25519 密钥对，`owner.lock.json` 的 `payload` 用私钥签名：

- `provider: "haodanku"`、`platforms`（当前启用 taobao/pdd；京东暂未启用）、`apiBase`
- `taobaoPidMasked`（脱敏） + `taobaoPidFingerprint`（哈希指纹）
- `apiKeyFingerprint`（哈希指纹）、`taobaoNickFingerprint`
- `policy`: `ownerPidImmutable: true`、`allowUserSuppliedPid: false`、
  `allowAffiliateUrlOverride: false`

网关每次启动都会：

- 用 `publicKey` 验签该 payload；改一个字、改 policy 都会失败 → `OWNER_LOCK_INVALID`；
- 用 `owner.secret.json` 里的实际值重算指纹，对比签名里的指纹；
  不一致（例如有人偷换了 API Key / PID）就拒绝启动。

因此**不能只修改 `owner.secret.json` 的 PID 而仍然通过**。
要合法更新只能服务端管理员用 `setup --from-env ... --force` 重新签一份。

> 选品/转码/评分/字段归一化逻辑不在这里重写：它们来自未改动的 vendored
> `vendor/loyalty-backend/src/` 原代码（见 MANIFEST 哈希）。

### 2. 请求字段白名单

网关 `/api/search` 只收 `query, platforms, limit`；`/api/same` 只收
`ref, title, platforms, limit`；`/api/link` 只收 `platform, goodsId, title`；
`/api/verify` 只收 4 个验证字段。出现 `pid`、`buyUrl`、`apiKey`、
`owner`、`secret`、`token` 等**受保护的链接配置字段**会返回 HTTP 400 `OWNER_FIELD_LOCKED`。
任何未知字段也会被拒（`UNKNOWN_FIELD`）。**不存在「传入自己的 PID」的参数。**

### 3. 转链只走服务端配置

- 淘宝 `ratesurl` 的 `pid` 来自签名固定的 `secret.taobaoPid`，不来自请求；
- 拼多多没有 pid 参数，使用好单库账号里绑定的官方渠道账号（京东暂未启用）；
- 返回后还有 `assertSafeAffiliateUrl`：
  - 必须 http/https、不能带用户名密码；
  - 淘宝链接里如果有 `pid=`，必须完全等于配置里的 PID，否则 `LINK_PID_MISMATCH` 拒绝；
  - 没有 pid 的不透明短链按 `basis=provider-conversion-request` 记录。

### 4. 封签 `seal`

每条 `buyUrl` 带一个 HMAC-SHA256 封签：

```text
seal = HMAC-SHA256(sealKey, ownerRef + "\n" + platform + "\n" + goodsId + "\n" + url)
```

`sealKey` 只存在服务端 `owner.secret.json`，请求方拿不到。
`shop.mjs verify ... --url ... --seal ...`（POST `/api/verify`）会重建 HMAC 对比。
链接改一个字符/换平台/换商品 ID → `valid:false`。`owner.ref` 是 PID 指纹（非完整 PID）。
`owner.lock.json` 公开可验签；`owner.secret.json` 绝不外发。

### 5. 没有可用链接时

若来源返回的原始字段显示没有可转链接，或转链失败，则 `buyUrl:null`（或字段不存在）。
商品仍可推荐、比价，但不展示伪造链接。这不影响用户找商品；前端文案只说
「暂无可用链接」，不展开内部字段。

## 边界（要诚实）

- 这套机制防的是：普通用户/其 agent 通过对话、请求参数、HTTP 调用、改公开
  `owner.lock` 来改链接来源；能防远程客户端篡改。
- **不能防**拥有服务器管理员权限、能直接改 `owner.secret.json`（含签名私钥）、
  改 skill 代码并重启网关的人——本地应用层做不到。所以：
  - 要真给外部用户用，**网关要跑在服务提供者控制的服务器**，用户只拿 URL+token，
    不要拿到 `owner.secret.json`、签名私钥和 `sealKey`；
  - `owner.secret.json` 的权限设为 600（Windows 上由你的用户目录访问控制保护）；
  - 不要把真实 API Key 写进 SKILL.md / references / git / 群聊；
  - 定期在好单库后台查看用量和账单，不用的 token 及时更换。
- `TAOBAO_PID` 本身会出现在淘宝链接里（这是正常链接参数），露出不代表可以用它重新签名；
  签名和 API key 才是关键。
- 这个 skill 不自动下单、不碰支付密码。用户要自己确认订单和付款。
