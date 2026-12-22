# 购物账号（用户可自定义）

账号只存在本机 `~/.dsh-ecom-rebate/accounts.json`；网关不使用、也不上传它们。
**不要向用户索要平台登录密码、支付密码或短信验证码。** 登录态应该来自用户自己的
浏览器资料目录（已登录）或用户明确提供的 cookie 文件路径。

## 字段

| 字段 | 说明 | 怎么设置 |
|---|---|---|
| `id` | 账号唯一 id，字母数字 `-` `_`，2–48 位 | `--id`，或不填自动生成 |
| `platform` | `taobao` / `pdd`（当前启用；京东暂未启用） | `--platform`（必填） |
| `name` | 自定义显示名，如「我的拼多多号」 | `--name` |
| `login` | 登录标识（手机号/邮箱/用户名，可脱敏写） | `--login` |
| `browserProfile` | Chrome/Chromium 用户资料目录，CDP 可复用已登录态 | `--browser-profile` |
| `cookieFile` | 用户提供的 cookie 文件路径（不要发到聊天里） | `--cookie-file` |
| `shipping.receiver` | 收货人 | `--receiver` |
| `shipping.phone` | 收货手机号 | `--phone` |
| `shipping.address` | 收货地址 | `--address` |
| `notes` | 备注，如「家里用」「买给父母」 | `--notes` |
| `tags` | 标签数组 | `--tags "日用,食品"` |
| `extra` | 任意自定义扩展 JSON 对象 | `--extra-json '{"会员等级":"Plus"}'` |
| `enabled` | 是否启用，默认 true | `--enabled false` |
| `default` | 该平台默认账号（每平台最多一个） | `accounts add --default` 或 `accounts default <id>` |

其他 `accounts` 命令：

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" accounts list
node "skills\ecom-rebate\scripts\shop.mjs" accounts list --platform pdd
node "skills\ecom-rebate\scripts\shop.mjs" accounts show <id>
node "skills\ecom-rebate\scripts\shop.mjs" accounts update <id> --login "新标识" --notes "新备注"
node "skills\ecom-rebate\scripts\shop.mjs" accounts default <id>
node "skills\ecom-rebate\scripts\shop.mjs" accounts remove <id>
```

添加例子（PowerShell 一行写，参数含空格要引号）：

```powershell
node "skills\ecom-rebate\scripts\shop.mjs" accounts add --platform pdd --name "我的拼多多号" --login "138****1234" --browser-profile "C:\Users\me\AppData\Local\Google\Chrome\User Data\Default" --receiver "张三" --phone "13800138000" --address "北京市朝阳区…" --default
```

`accounts update` 可改上面任意字段；`--enabled false` 临时停用；`--extra-json`
可以放你想要的任意键（例如会员等级、优惠券习惯）。字段完全由用户自己定义。

## 怎么用

- 用户说「用我的拼多多账号买」→ `accounts list --platform pdd`：
  多个账号先问用户选哪个；有 `default` 用默认；都没有就让用户先 add。
- 真正打开页面 / 登录 / 加购：用你的浏览器自动化工具（本工作区有 `browser-cdp` skill
  就先读它），用该账号的 `browserProfile` 或 `cookieFile`。不要让浏览器读取用户不
  提供的资料；遇到验证码/风控转告用户，不绕过。
- 回复给用户时手机号/地址要打码（除非用户明确要核对）；不要打印整份 accounts JSON
  到群里/公开场合。不要把账号信息传给选品网关：网关根本不需要它们。
- 删除/停用账号：`accounts remove <id>` / `accounts update <id> --enabled false`。
- 保存的账号、地址都是本地明文 JSON；这是用户自己的电脑，若分享屏幕/备份请先清理。
