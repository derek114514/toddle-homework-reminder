<p align="center"><img src="docs/icon.png" width="96" alt="icon"></p>

<h1 align="center">Toddle 作业提醒</h1>

<p align="center">
<a href="README.en.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
老师在 <a href="https://www.toddleapp.com/">Toddle</a> 发了新作业、作业快截止、作业逾期了，<b>自动推送到你的手机</b>。<br>
支持 iPhone（Bark）、安卓 / iPhone（ntfy）、微信（Server酱 / PushPlus）。<br>
部署在<b>免费的 Cloudflare Workers</b> 上：不用租服务器，电脑关机也照样提醒。
</p>

---

## 功能

| 时机 | 推送 |
|---|---|
| 老师发布新作业 | 📥 新作业 |
| 截止前 24 小时、3 小时还没交 | ⏰ 快截止 |
| 作业刚变成逾期 | ⚠️ 刚逾期 |
| 每天早上 7 点 | 📚 作业清单：已逾期 / 24 小时内 / 7 天内 / 之后 / 无截止日期 / 没交 |
| 23:00–7:00 | 免打扰，早上补发 |
| Toddle 登录失效 | 🔑 提醒你更新登录 |

- 每 10 分钟检查一次，数据和 Toddle 首页的 **Assignments and deadlines** 一致（Upcoming / Overdue / No due date / Not submitted）。
- 同一次检查的多条提醒会**合成一条**发，不会刷屏。
- 自带一个**作业清单网页**，手机打开就能看；iPhone 可以「添加到主屏幕」，像 App 一样用。点开通知也会跳到这个网页。
- 课程、学年、学校都是从你的账号**自动获取**的，不用手动配置。
- 支持中文和英文界面（`LANG = "zh"` 或 `"en"`）。

## 工作原理

```
┌──────────────┐  每 10 分钟   ┌──────────────────────┐   Bark / ntfy / Server酱 / PushPlus   ┌────────┐
│ Cloudflare   │ ───────────▶ │ Toddle API（用你的   │ ─────────────────────────────────────▶ │ 你的手机│
│ Workers 定时 │ ◀─────────── │ 登录令牌读取作业）   │                                        └────────┘
└──────────────┘    作业数据   └──────────────────────┘
```

Toddle 没有公开 API。本项目在你电脑上打开一个**专用浏览器窗口**让你登录一次 Toddle，取出网页版使用的登录令牌（学生账号的令牌有效期约一年），把它作为**加密变量**存到你自己的 Cloudflare 账号里，由云端定时读取作业。

## 准备

- 电脑上装好 [Node.js](https://nodejs.org/)（18 或更高）和 Chrome（或 Edge）
- 一个 [Cloudflare](https://dash.cloudflare.com/sign-up) 免费账号（用邮箱注册即可）
- 手机上装一个推送 App（见下方「推送渠道」）

## 安装

```bash
git clone https://github.com/derek114514/toddle-homework-reminder.git
cd toddle-homework-reminder
npm install
npm run setup
```

`npm run setup` 会一步步带你完成：

0. 选择语言（`zh` / `en`）
1. 登录 Cloudflare（浏览器里点一下授权）
2. 打开一个专用浏览器窗口，登录 Toddle（**学生账号**），登录后窗口自动关闭
3. 填推送渠道的 key（可以填多个）
4. 自动部署到 Cloudflare 并发送测试通知

完成后会显示你的**作业清单网址**，并保存到 `我的作业清单网址.txt`。

## 推送渠道

配置了哪个就推哪个，可以同时配置多个。

| 渠道 | 适合 | 获取方式 | 备注 |
|---|---|---|---|
| **Bark** | iPhone | App Store 安装 [Bark](https://apps.apple.com/app/id1403753865)，打开后首页示例网址 `https://api.day.app/XXXXXX/...` 里的 `XXXXXX` 就是 key | 免费、不限条数；提醒类通知为「时效性通知」，专注模式下也能弹出 |
| **ntfy** | 安卓 / iPhone | 安装 [ntfy](https://ntfy.sh/)（[Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy) / [App Store](https://apps.apple.com/app/ntfy/id1625396347) / F-Droid），setup 里输入 `new` 自动生成订阅名，在 App 里订阅它 | 免费、不用注册；订阅名相当于密码 |
| **Server酱** | 微信 | [sct.ftqq.com](https://sct.ftqq.com/) 微信扫码登录 → SendKey | 免费版每天 5 条 |
| **PushPlus** | 微信 | [pushplus.plus](https://www.pushplus.plus/) 微信扫码登录 → token | 需要实名认证 |

> 安卓用户：请在系统设置里把 ntfy 的「电池优化」关掉 / 允许后台运行，否则通知可能延迟。

想改渠道，重新运行 `npm run setup` 即可（回车保留原值，输入 `-` 删除）。

## iPhone：添加到主屏幕

用 **Safari** 打开你的作业清单网址 → 点底部「分享」→「添加到主屏幕」。之后就能像 App 一样从主屏幕打开，全屏显示，支持深色模式。

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run setup` | 安装 / 修改配置（语言、推送渠道、时区） |
| `npm run update-token` | Toddle 登录过期后，重新登录并更新云端令牌 |
| `npm run test-push` | 发一条测试通知 |
| `npm run logs` | 查看云端实时日志 |
| `npm run deploy` | 改了代码或 `wrangler.toml` 后重新部署 |

## 修改设置

`npm run setup` 生成的 `wrangler.toml` 里可以改：

```toml
LANG = "zh"                       # 语言："zh" 或 "en"
TZ = "Asia/Shanghai"              # 时区
DIGEST_HOURS = "7"                # 每天几点发作业清单，多个用逗号，如 "7,19"
REMIND_BEFORE_HOURS = "24,3"      # 截止前多少小时提醒
QUIET_START = "23"                # 免打扰开始
QUIET_END = "7"                   # 免打扰结束
UPCOMING_DAYS = "60"              # 关注未来多少天内截止的作业
```

改完运行 `npm run deploy`。

## 作业清单网页的接口

网址格式是 `https://<你的worker>.workers.dev/<VIEW_KEY>`，后面可以加：

| 路径 | 作用 |
|---|---|
| （空） | 作业清单网页 |
| `/test` | 发测试通知 |
| `/run?force` | 立刻检查一次（`force` 表示忽略免打扰） |
| `/status` | 查看已配置的渠道、令牌到期时间、上次运行时间 |

## 隐私与安全

- 你的 Toddle 令牌、推送 key 只保存在**你自己的** Cloudflare 账号里（加密变量），以及你电脑上被 `.gitignore` 忽略的 `.local.json` / `.chrome-profile/`。**不要把这两个提交或发给别人。**
- 作业清单网址里带一段随机口令，相当于密码，不要公开分享。
- 不要在 Toddle 里点「退出所有设备」，否则令牌会提前失效（失效后运行 `npm run update-token` 即可）。
- 停用：在 Cloudflare 后台 **Workers & Pages** 里删除 `toddle-reminder`。

## 常见问题

**收到「🔑 Toddle 登录过期了」？**
在电脑上运行 `npm run update-token`，在弹出的窗口里重新登录。

**Cloudflare 免费额度够吗？**
够。每天约 144 次定时运行，免费额度是每天 10 万次请求。

**学校的 Toddle 不在欧洲区？**
没关系，服务器区域是从令牌里自动读取的。

**家长账号能用吗？**
目前只测试过学生账号。

## 免责声明

本项目是个人开发的非官方工具，与 Toddle 无关。它只用你自己的账号读取你自己的作业，请遵守学校和 Toddle 的使用规定。Toddle 网页版改版可能导致失效，欢迎提 Issue。

## License

[MIT](LICENSE)
