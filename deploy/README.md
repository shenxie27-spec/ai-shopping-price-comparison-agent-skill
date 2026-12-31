# 自部署网关（服务端）

当前参考部署：`https://api.solzero.top/ecom-rebate-api` → 本机 `127.0.0.1:8793`，
由 `ecom-rebate.service`（systemd）常驻。下面的变量/路径可按你的服务器调整。

## 1. 文件布局

```text
/opt/ecom-rebate/
  app/                 # 本仓库的 scripts/、vendor/、SKILL.md 等
  state/               # chmod 700；owner.lock.json + owner.secret.json（chmod 600）
  gateway.env          # chmod 600；见 gateway.env.example
```

`state/owner.lock.json`、`state/owner.secret.json` 从你本机的
`~/.dsh-ecom-rebate/` 上传（**不要提交到 git**）。若服务器重装或换密钥，
本机 `shop.mjs setup --from-env <原软件 .env> --platforms taobao,pdd --force` 后再上传这两个文件，
然后 `systemctl restart ecom-rebate`。

## 2. 启动服务

```bash
install -d -m 700 /opt/ecom-rebate /opt/ecom-rebate/app /opt/ecom-rebate/state
# 解压/复制仓库内容到 /opt/ecom-rebate/app，再复制 env/unit：
cp deploy/gateway.env.example /opt/ecom-rebate/gateway.env   # 改 TOKEN，并 chmod 600
cp deploy/ecom-rebate.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now ecom-rebate
systemctl status ecom-rebate --no-pager
```

健康检查（本机）：`curl http://127.0.0.1:8793/health`。

## 3. HTTPS 反代（Caddy）

在现有 HTTPS site block 里加（示例）：

```caddyfile
	handle_path /ecom-rebate-api/* {
		reverse_proxy 127.0.0.1:8793
	}
```

然后 `caddy validate --config /etc/caddy/Caddyfile && caddy reload --config /etc/caddy/Caddyfile`。
公网验证：`https://api.example.com/ecom-rebate-api/health`。
`/health` 不需要 token，其余 `/api/*` 需要 `Authorization: Bearer <令牌>`。

## 3.5 手机网页

手机页是 `mobile/` 下的纯静态文件，部署到同域名的 `/var/www/ecom-rebate-app/`：

```bash
install -d -m 755 /var/www/ecom-rebate-app
cp -r /opt/ecom-rebate/app/mobile/* /var/www/ecom-rebate-app/
```

Caddy 在同一个 `api.example.com` site block 里新增：

```caddyfile
handle_path /ecom-rebate-app/* {
    root * /var/www/ecom-rebate-app
    try_files {path} /index.html
    header Cache-Control "no-store, max-age=0"
    header Pragma "no-cache"
    file_server
}
```

然后 `caddy validate` + `caddy reload`。手机打开
`https://api.example.com/ecom-rebate-app/`。`mobile/config.js` 默认指向
`https://api.solzero.top/ecom-rebate-api`，自部署时把 `apiBase` / `token` 改成你的。
手机页不依赖 `accounts`、视觉 API 或本地 Node。

## 4. 令牌与限流

- `gateway.env` 里 `DSH_ECOM_REBATE_TOKEN` 是用户侧 token；**不是**好单库 API Key。
- 公共分享 token 时，把 `DSH_ECOM_REBATE_RATE_LIMIT=30` 设上（每 IP 每分钟请求数，
  默认 0=不限）；被滥用就换 token 并更新 README。
- 不要把 `owner.secret.json`、`gateway.env` 放进仓库/群聊；不要把网关直接开公网无 TLS。

> 注意：`deploy/` 是模板，不包含任何真实密钥。
