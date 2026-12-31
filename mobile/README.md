# 手机网页版：AI 找低价

**打开：<https://api.solzero.top/ecom-rebate-app/>**

面向手机用户的轻量网页：不用安装、不用登录，输入想买的东西，得到淘宝/天猫、拼多多的
推荐和购买链接，点击后唤起手机里的淘宝/拼多多 App 下单。

## 手机上的流程

1. 浏览器打开网页（可「添加到主屏幕」）。首次出现 3 步引导。
2. 默认首屏是 **实时热榜**：先选一级分类（数码电子、手机配件、家用电器、女装、男装、鞋靴、
   食品饮料、调味料、酒类、软装，一级分类不展示商品），再选二级细分品类；
   每个二级品类 5 件精选；调味料、软装各分 10 个常用二级品类（软装只收大件家具：沙发、床、
   床垫、衣柜、梳妆台、餐桌、餐椅、茶几、电视柜、书桌/电脑桌）。
   综合淘宝/天猫与拼多多的价格与销量，显示商品图、券后价、月销、
   购买按钮，以及相对同类中位价的「较同类均价低 X%」。服务器每 30 分钟自动重新生成榜单，显示更新时间；
   打开着的页面每 30 分钟自动重新拉取一次索引（从后台切回且已超时也会刷新），
   并保留当前选中的一级分类与二级品类。
3. 想搜具体商品：切到「搜商品」，输入「抽纸」「牛奶 整箱」等，看推荐卡片与「查看更多候选」。
4. 想找同款：切到「同款比价」，粘贴商品链接或输入商品名/型号；链接解析不到标题时，
   展开并补充商品标题再搜即可。
5. 点「去淘宝下单 / 去拼多多下单」→ 进官方 App；没自动打开就点「复制链接」去 App 粘贴。
6. 榜单顶部有「搜品类」输入框：输入「羽绒」「黄酒」「空调」等直接跳到对应一级/二级分类。
7. 页面会**记住上次浏览的一级分类与二级品类**，下次打开回到同一位置（localStorage）。
8. 支持 **PWA 离线缓存**：断网时重新打开页面，仍可查看上次缓存过的榜单（顶部会提示
   「当前无网络，显示的是上次缓存的榜单（更新时间）」）；搜索/同款接口必须在线，离线时给出错误提示，
   网络恢复后自动刷新并隐藏提示。

首次打开后，常用平台会保存在浏览器 localStorage。**网页不要求绑定淘宝/拼多多账号，
也不收集账号密码、支付密码、验证码或登录态**；下单使用手机 App 自己的登录态。

## 文件

| 文件 | 作用 |
|---|---|
| `index.html` | 单页结构（无框架、无 CDN、无构建步骤） |
| `styles.css` | 手机优先样式；输入框 16px 防 iOS 放大，按钮 ≥ 50px |
| `app.js` | 搜索/同款调用、加载状态、错误文案、卡片渲染、复制链接、同款标题回退 |
| `sw.js` | Service Worker：缓存页面外壳与榜单索引/分片，离线可看已缓存的榜单；API 永远走网络 |
| `config.js` | 网关地址 `apiBase` 与公开只读 token |
| `manifest.json` / `icon.svg` | 添加到主屏幕的 PWA 元数据 |
| `rankings-index.json` | 轻量索引（约 13 KB）：一级分类、二级品类元数据、生成时间与各分类分片文件名 |
| `rankings-<group>.json` | 每个一级分类一个分片，手机端点哪个分类才加载哪个，单文件约 43–75 KB |
| `rankings.json` | 完整的 10 个一级分类 / 85 个二级品类 / 425 件商品榜单，保留给旧客户端与调试 |

## 调用哪些接口

全部走已有的公共网关：

- `POST {apiBase}/api/search`，body `{query, platforms, limit}`
- `POST {apiBase}/api/same`，body `{ref, title?, platforms, limit}`
- `POST {apiBase}/api/link`，body `{platform, goodsId, title}`（查看更多候选取链接）

带 `Authorization: Bearer <config.token>`，只渲染返回里的 `buyUrl`；没有就提示暂无链接，
不自己拼链接。实时热榜先加载 `rankings-index.json`，再按需加载当前一级分类的分片文件；
打开页面不搜索、不消耗网关额度。
搜索结果支持按平台和预算筛选，搜索等待时可点「取消」；`rankings.json` 写入前会做
商品数 / 平台数量 / 告警阈值校验，不合格时不覆盖上一份可用榜单。
手机网页不经过 CLI，所以不依赖 Node、本地网关、`accounts.json`、`onboarding.json`。

## 离线缓存（Service Worker）

`sw.js` 策略：

- 页面外壳（HTML/CSS/JS/图标/manifest）：先联网取最新，失败回退缓存，保证离线也能打开。
- 榜单数据（`rankings-index.json`、`rankings-*.json`）：先联网，成功后写入缓存；离线时读缓存。
  缓存键按路径保存（忽略 `?t=` / `?v=` 查询串），所以带缓存刷新参数的请求离线时仍能命中。
- `/api/*` 搜索接口永不缓存，避免展示过期价格。
- 首次访问后由 `app.js` 在 `load` 时注册 Service Worker；必须 HTTPS 或 localhost。

## 定时榜单

服务器 crontab 每 30 分钟运行一次：

```bash
DSH_ECOM_REBATE_HOME=/opt/ecom-rebate/state /usr/bin/node /opt/ecom-rebate/app/scripts/rankings.mjs \
  >> /var/log/ecom-rebate-rankings.log 2>&1 && \
  cp -f /opt/ecom-rebate/app/mobile/rankings*.json /var/www/ecom-rebate-app/
```

`scripts/rankings.mjs` 直接复用原 vendored 好单库适配器搜索各二级品类关键词，
按「价格 45% + 销量 55%（均按对数归一化）」排序，普通二级品类取 5 件、
单平台最多 3 件；每个二级品类带 `stats.medianPrice`（同类候选池中位价），
商品带 `belowMedianPct`（较同类均价低多少）；只为去重后的最终入选商品转链并加盖封签，
通过 `validation.ok` 校验（商品数、拼多多/淘宝数量、告警阈值）后原子写入 `rankings.json`。
校验失败或二级品类中位价单次涨跌超过 30% 时会写入告警（`history/alerts.jsonl`）；
配置 `DSH_ECOM_REBATE_ALERT_WEBHOOK`（通用 webhook，POST `{text}`）或
`DSH_ECOM_REBATE_ALERT_BARK`（Bark URL 前缀）后还会推送。
每次生成会把各二级品类的中位价/最低价追加到 `history/trend.jsonl`（保留最近 48 份快照），
可用于观察价格趋势。
同名商品会被去重，同一商品也不会再跨二级品类重复出现；对明显错类/引流价的品类设置了
`minPrice` / `minSales`（如笔记本电脑 ≥ ¥500、至少 50 件销量），候选不足时才逐级放宽并在
`relaxLevel` 里标注；「热水壶」排除清洁剂与零配件，「防窥膜」只保留手机屏幕类防窥膜并排除窗贴，
鞋靴排除童鞋。每个二级品类带 `onlyTaobao` 标记，手机页会提示「本类暂无拼多多结果」。
一级分类只做导航，不展示商品。
手机端会按一级分类分别请求 `rankings-<id>.json`，无需额外接口，也不消耗搜索网关额度。
文件里只包含脱敏 `owner` 信息，不含密钥。

## 部署

`mobile/` 是纯静态站点。推荐与网关同域名，避免跨域并复用同一个 HTTPS：

```bash
install -d -m 755 /var/www/ecom-rebate-app
cp -r /opt/ecom-rebate/app/mobile/* /var/www/ecom-rebate-app/
```

在 `api.solzero.top` 的 Caddy block 里（与 `/ecom-rebate-api/*` 并列）：

```caddyfile
handle_path /ecom-rebate-app/* {
    root * /var/www/ecom-rebate-app
    try_files {path} /index.html
    header Cache-Control "no-store, max-age=0"
    header Pragma "no-cache"
    file_server
}
```

`index.html` 里的 `styles.css` / `app.js` / `config.js` 带 `?v=20261231-11` 版本号；
改完样式或脚本后请同步更新这个版本号，配合 `no-store` 响应头可避免手机缓存旧页面。

```bash
caddy validate --config /etc/caddy/Caddyfile
caddy reload --config /etc/caddy/Caddyfile
curl -I https://api.solzero.top/ecom-rebate-app/
```

`config.js` 默认写的是公共网关。自己部署时修改 `apiBase` 和 `token`。
如果页面放在别的域名，需要网关加 CORS/预检；当前只在同域名部署验证过。

## 快捷入口

- `https://api.solzero.top/ecom-rebate-app/?q=抽纸` → 打开即搜关键词
- `https://api.solzero.top/ecom-rebate-app/?same=维达%20抽纸%203层100抽%2040包` → 打开即做同款比价
- 带 `?q=` / `?same=` 时跳过首次引导，适合分享给用户点开直接用。

## 没做的部分

- 不自动下单、不代付；支付和地址确认全部在淘宝/拼多多 App 内完成。
- 手机网页暂不支持截图识图（仍可用电脑端 `shop.mjs vision --image ...`）。
- 无法在电脑开发环境验证手机「唤起 App」的每一步；上线后需要真机点一次：
  如果没自动唤起 App，就点「复制链接」粘贴到 App 打开。链接本身是平台官方转链。
- 依赖浏览器 localStorage / 剪贴板；无痕模式或权限受限时会退回提示文案。
