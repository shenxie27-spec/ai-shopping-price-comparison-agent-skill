# ecom-rebate 服务端初始化与运行

## 1. 这套 skill 的选品逻辑从哪来

更早的 FastAPI + Flutter 原型里只有占位 PID，三个平台都还是 Mock，不能直接用。
真正能用的配置在后来那套 Node/TypeScript 后端里：

```text
C:\Users\Administrator\Documents\Codex\2026-08-18\https-www-dataoke-com-kfpt-api\outputs\loyalty-dapp\backend\.env
```

这个 skill 按其中配置的**好单库 v3（CPS_PROVIDER=haodanku）**工作。原软件的
`platforms/haodanku.ts`、`agent/compare.ts`、`agent/normalize.ts`、`agent/llm.ts`、
`config.ts` 等被**原样复制**到 `vendor/loyalty-backend/src/`（SHA-256 见
`vendor/loyalty-backend/MANIFEST.json`）。搜索直接调原 `compareProducts` +
`parseIntentRules` + `scoreProduct`，转链直接调原 `adapter.convert`；没有另行重写
评分/字段映射。新增的只有：签名配置、封签、网关、同款搜索外壳、购物账号、视觉识图与 onboarding。
原始字段映射见 [api-contract.md](api-contract.md)。

**2026-12-23 真实联调结果**：好单库搜索/转链 key 可用。`search "纸巾"` 能从淘宝和
拼多多返回商品并转出购买链接；京东接口先前返回 `code=500 暂无权限，请前往
https://publish.haodanku.com/Promotioncenter/auth?platform=2 开通京东官方账号`。
按当前决定**京东暂不启用**（`platforms` 只放 `taobao,pdd`）。以后开通授权后无需改
skill，只要 `setup --platforms taobao,jd,pdd --force` 重新启用即可。

## 2. 一键设置（服务端管理员，在本机）

不需要 `npm install`，但需要 **Node.js 24+**（直接用 Node 24 的类型剥离加载 vendored
原始 TypeScript，不需要 tsx/tsc；已在 v24.19.0 实测）。先看状态：

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" status
```

首次初始化（或换渠道密钥）用原软件的环境文件：

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" setup `
  --from-env "C:\Users\Administrator\Documents\Codex\2026-08-18\https-www-dataoke-com-kfpt-api\outputs\loyalty-dapp\backend\.env" `
  --owner-name "购物助手" --platforms taobao,pdd
```

`setup` 只读取这些键：
`HAODANKU_API_KEY`、`TAOBAO_PID`、`TAOBAO_NICK`、`HAODANKU_BASE_URL`、`CPS_PROVIDER`、`PLATFORMS`。
`--platforms` 可覆盖启用的平台；当前用 `taobao,pdd`。

它做四件事：

1. 生成 Ed25519 服务端签名密钥，把「渠道=haodanku、平台清单、PID 指纹、API Key 指纹、
   不接受请求传入的 PID / 外部链接」写进 `owner.lock.json` 并签名；
2. 原始凭据写入 `owner.secret.json`，只保存在当前用户的运行目录；
3. 用一次很小的 `supersearch` 做渠道自检（`--skip-provider-check` 可跳过）；
4. 在 `127.0.0.1:8793` 启动本地网关。

状态目录默认 `%USERPROFILE%\.dsh-ecom-rebate`（可用 `DSH_ECOM_REBATE_HOME` 覆盖）：

| 文件 | 内容 | 能不能给别人 |
|---|---|---|
| `owner.lock.json` | 公开的签名声明（PID 只存脱敏 + 指纹） | 可公开（本身不能改） |
| `owner.secret.json` | 好单库 API Key、完整 PID、签名私钥、封签密钥 | **绝对不能** |
| `setup-report.json` | 最近一次渠道自检结果 | 可给服务端看 |
| `gateway.json` / `gateway.log` | 本地网关 pid 与日志 | 可给服务端看 |
| `accounts.json` | 用户自己填的购物账号 / 收货信息 | **不要外传** |
| `client.json` | 远程网关地址 + token（仅远程用户模式） | 不要外传 |
| `onboarding.json` | 用户自己的视觉 API 配置（本机） | **不要外传** |

## 3. 常用命令

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" status
node "skills\ecom-rebate\scripts\shop.mjs" start
node "skills\ecom-rebate\scripts\shop.mjs" stop
node "skills\ecom-rebate\scripts\shop.mjs" search "抽纸"
node "skills\ecom-rebate\scripts\shop.mjs" same "维达 抽纸 3层100抽 40包"
node "skills\ecom-rebate\scripts\shop.mjs" onboarding status
node "skills\ecom-rebate\scripts\shop.mjs" selftest
```

`search/same/link` 发现本地网关没运行时会自动拉起，不必每次手动 `start`。
健康检查：`http://127.0.0.1:8793/health`。查看日志：`~\.dsh-ecom-rebate\gateway.log`。

可覆盖的环境变量：

- `DSH_ECOM_REBATE_HOME`：状态目录（selftest 会用它隔离真实数据）
- `DSH_ECOM_REBATE_PORT`：本地端口，默认 8793
- `DSH_ECOM_REBATE_HOST`：监听地址，默认 `127.0.0.1`（不要在公网明文暴露）
- `DSH_ECOM_REBATE_TOKEN`：远程访问令牌；设置后 `/api/*` 必须带 `Authorization: Bearer`
- `DSH_ECOM_REBATE_URL` / `DSH_ECOM_REBATE_TOKEN`：命令行作为**远程客户端**时的地址与令牌
- `DSH_ECOM_REBATE_RATE_LIMIT`：公网网关每 IP 每分钟请求上限（默认 0=不限；公网建议 30）
- `DSH_ECOM_REBATE_MOCK=1`：仅供 selftest，用测试样例，绝不可用于真实推荐

## 4. 渠道密钥更新（服务端管理员）

1. 到好单库开放平台更新 `HAODANKU_API_KEY`（原软件 `.env` 或另存一个 env 文件，字段名一致）；
2. 重跑：

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" setup --from-env "<env路径>" --platforms taobao,pdd --force
```

`--force` 会停掉旧网关、重新签名并生成新的封签密钥。之前已发出的链接上的 `seal`
会失效（链接本身仍可打开，只是不能通过 `verify`）。**更新后请重新搜索取新链接。**
不要直接手改 `owner.lock.json` 或 `owner.secret.json`——签名或指纹对不上会被网关拒绝。

## 5. 分享给其他用户（手机网页优先）

**推荐做法是服务提供者托管网关，用户只拿到 URL + token。不要把 `owner.secret.json`
或含密钥的 skill 文件夹发给用户。**

### 手机用户：直接发网页，不用安装

**<https://api.solzero.top/ecom-rebate-app/>**

`mobile/` 是纯静态页面（HTML/CSS/JS），和网关同域名即可免 CORS。当前参考部署是
把 `mobile/` 复制到 `/var/www/ecom-rebate-app/`，在 `api.solzero.top` 的 Caddy block 中加：

```caddyfile
handle_path /ecom-rebate-app/* {
    root * /var/www/ecom-rebate-app
    try_files {path} /index.html
    file_server
}
```

`mobile/config.js` 里放同域公开网关地址和只读 token。手机用户**不用** `connect`、
不用 `accounts`、不用视觉 API、也不用 `onboarding`；打开网页就能搜。页面首次有
3 步引导，并支持 `?q=抽纸` / `?same=商品名` 直接搜索。部署细节见
[mobile/README.md](../mobile/README.md)。

### 电脑 / Agent 用户：远程 CLI

服务端（Node 24+，需要整个 `skills/ecom-rebate` 目录含 `vendor/`，以及自己的状态目录）：

```powershell
$env:DSH_ECOM_REBATE_HOST = "0.0.0.0"
$env:DSH_ECOM_REBATE_TOKEN = "一段足够长的随机令牌"
$env:DSH_ECOM_REBATE_RATE_LIMIT = "30"
node "skills\ecom-rebate\scripts\shop.mjs" start
```

生产应只监听 `127.0.0.1`，前面套 HTTPS 反向代理（Caddy / Nginx）。
用户本机（不需要服务端密钥）：

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" connect --url "https://你的网关域名" --token "令牌"
node "skills\ecom-rebate\scripts\shop.mjs" search "抽纸"
```

`connect` 会把地址+token 写到该用户自己的 `~/.dsh-ecom-rebate/client.json`；
他的购物账号 `accounts.json` 只存在他的电脑，不会发到网关。
**搜索不需要先绑定账号或视觉 API**；`accounts` / `vision` 是可选增强，不再阻断
`search/same/link`。`shop.mjs onboarding status` 只用于查看这些可选配置。
远程模式下返回的 `buyUrl` 仍由服务端的已签名配置在网关内生成，用户不能改。

网关 `/health` 不需要 token，所以不要把敏感信息放进 ownerName。
`DSH_ECOM_REBATE_HOST=0.0.0.0` + 无 token 的裸公网部署会让任何人花你的好单库额度，
**不要这样部署**。

## 6. 排查

| 症状 | 处理 |
|---|---|
| `status.configured=false` | 没 setup，或状态目录不对。检查 `DSH_ECOM_REBATE_HOME`。 |
| `lastProviderCheck.ok=false`，消息含 `apikey验证失败` | 更新好单库 key 后 `setup --force`。 |
| `search` 返回的 `warnings` 含 `暂无权限` | 按提示去好单库开放平台开通对应平台授权；无需重装 skill。 |
| `GATEWAY_START_FAILED` | 读 `~\.dsh-ecom-rebate\gateway.log`；多为端口占用或签名配置校验失败。 |
| `OWNER_LOCK_INVALID` | 重新 `setup --from-env <env> --force`，别手改 lock/secret。 |
| `VISION_NOT_BOUND` | 可选增强没配：用户想用截图识图才需要按 [onboarding.md](onboarding.md) 绑定视觉 API，关键词搜索不受影响。 |
| `EADDRINUSE` | 换 `DSH_ECOM_REBATE_PORT`（本地和客户端需一致）。 |
| 中文乱码 / 命令找不到 | 用 Node 24+；PowerShell 中参数含空格要用引号。 |

离线自测（不会用好单库真实额度，不碰真实 owner lock）：

```powershell
node "skills\ecom-rebate\scripts\selftest.mjs"
```

当前公网网关：`https://api.solzero.top/ecom-rebate-api`（公共 token 见仓库 README）。
