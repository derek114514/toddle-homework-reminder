<p align="center"><img src="docs/icon.png" width="96" alt="icon"></p>

<h1 align="center">Toddle Homework Reminder</h1>

<p align="center">
<b>English</b> · <a href="README.md">简体中文</a>
</p>

<p align="center">
Get a <b>push notification on your phone</b> when a teacher posts a new assignment on <a href="https://www.toddleapp.com/">Toddle</a>, when something is due soon, or when it becomes overdue.<br>
Works with iPhone (Bark), Android / iPhone (ntfy) and WeChat (ServerChan / PushPlus).<br>
Runs on <b>free Cloudflare Workers</b>: no server to rent, and it keeps working while your computer is off.
</p>

---

## Features

| When | Notification |
|---|---|
| A teacher posts a new assignment | 📥 New |
| 24 h and 3 h before the deadline (if not submitted) | ⏰ Due soon |
| An assignment just became overdue | ⚠️ Now overdue |
| Every morning at 7:00 | 📚 Daily summary: overdue / next 24 h / next 7 days / later / no due date / not submitted |
| 23:00–7:00 | Quiet hours; anything pending is sent in the morning |
| Toddle login expired | 🔑 Reminder to refresh your login |

- Checks every 10 minutes. The data matches the **Assignments and deadlines** panel on your Toddle home page (Upcoming / Overdue / No due date / Not submitted).
- Several alerts from the same check are **merged into one notification**, so you won't get spammed.
- Comes with a **homework web page** you can open on your phone. On iPhone you can "Add to Home Screen" and use it like an app. Tapping a notification also opens it.
- Your courses, school year and school are **detected automatically** from your account. Nothing to configure by hand.
- English and Chinese interface (`LANG = "en"` or `"zh"`).

## How it works

```
┌──────────────┐ every 10 min ┌───────────────────────┐   Bark / ntfy / ServerChan / PushPlus   ┌───────────┐
│ Cloudflare   │ ───────────▶ │ Toddle API (read with │ ─────────────────────────────────────▶  │ Your phone│
│ Workers cron │ ◀─────────── │ your login token)     │                                         └───────────┘
└──────────────┘  assignments └───────────────────────┘
```

Toddle has no public API. This project opens a **dedicated browser window** on your computer so you can log in to Toddle once. It then reads the login token the Toddle web app uses (a student token is valid for about a year) and stores it as an **encrypted secret** in your own Cloudflare account. The cloud worker uses that token to check your assignments on a schedule.

## Requirements

- [Node.js](https://nodejs.org/) 18 or newer and Chrome (or Edge) on your computer
- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account (email sign-up is enough)
- A notification app on your phone (see "Notification channels" below)

## Install

```bash
git clone https://github.com/derek114514/toddle-homework-reminder.git
cd toddle-homework-reminder
npm install
npm run setup
```

`npm run setup` walks you through everything:

0. Choose a language (`en` / `zh`)
1. Log in to Cloudflare (one click in the browser)
2. Log in to Toddle with your **student account** in a dedicated browser window. The window closes automatically afterwards.
3. Enter your notification keys (you can enter more than one)
4. Deploy to Cloudflare and send a test notification

When it finishes, it prints your **homework page link** and saves it to `my-homework-link.txt`.

## Notification channels

Every channel you configure gets the notifications, and you can set up several at once.

| Channel | Best for | How to get it | Notes |
|---|---|---|---|
| **Bark** | iPhone | Install [Bark](https://apps.apple.com/app/id1403753865) from the App Store. The app shows a URL like `https://api.day.app/XXXXXX/...`; `XXXXXX` is your key | Free, unlimited. Alerts are sent as Time Sensitive notifications, so they show up even in Focus mode |
| **ntfy** | Android / iPhone | Install [ntfy](https://ntfy.sh/) ([Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy) / [App Store](https://apps.apple.com/app/ntfy/id1625396347) / F-Droid). Type `new` during setup to generate a topic, then subscribe to it in the app | Free, no account. Keep the topic name secret, because anyone who knows it can read your notifications |
| **ServerChan** | WeChat | Scan the QR code at [sct.ftqq.com](https://sct.ftqq.com/) with WeChat → SendKey | Free plan: 5 messages/day |
| **PushPlus** | WeChat | Scan the QR code at [pushplus.plus](https://www.pushplus.plus/) with WeChat → token | Requires ID verification |

> Android: turn off battery optimization for ntfy (allow background activity), otherwise notifications may be delayed.

To change channels, run `npm run setup` again. Press Enter to keep the current value, or type `-` to remove it.

## iPhone: Add to Home Screen

Open your homework page link in **Safari** → tap **Share** → **Add to Home Screen**. It then opens full-screen from your home screen like an app, with dark mode support.

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Install, or change settings (language, channels, time zone) |
| `npm run update-token` | After your Toddle login expires: log in again and update the token in the cloud |
| `npm run test-push` | Send a test notification |
| `npm run logs` | Stream live logs from the cloud worker |
| `npm run deploy` | Redeploy after editing the code or `wrangler.toml` |

## Settings

You can edit these in the `wrangler.toml` that `npm run setup` generates:

```toml
LANG = "en"                       # "en" or "zh"
TZ = "America/New_York"           # your time zone
DIGEST_HOURS = "7"                # daily summary hour(s), e.g. "7,19"
REMIND_BEFORE_HOURS = "24,3"      # remind N hours before the deadline
QUIET_START = "23"                # quiet hours start
QUIET_END = "7"                   # quiet hours end
UPCOMING_DAYS = "60"              # look-ahead window in days
```

Then run `npm run deploy`.

## Homework page endpoints

The link looks like `https://<your-worker>.workers.dev/<VIEW_KEY>`. You can append:

| Path | What it does |
|---|---|
| (none) | Homework web page |
| `/test` | Send a test notification |
| `/run?force` | Run a check now (`force` ignores quiet hours) |
| `/status` | Configured channels, token expiry, last run |

## Privacy & security

- Your Toddle token and notification keys are stored only in **your own** Cloudflare account (as encrypted secrets) and on your computer in the git-ignored `.local.json` and `.chrome-profile/`. **Never commit or share these.**
- Your homework page link contains a random key, so treat it like a password.
- Don't use "log out of all devices" in Toddle, or the token will stop working early. If it does, run `npm run update-token`.
- To stop the reminders, delete the `toddle-reminder` worker in the Cloudflare dashboard under **Workers & Pages**.

## FAQ

**I got "🔑 Toddle login expired". What now?**
Run `npm run update-token` on your computer and log in again in the window that opens.

**Is the Cloudflare free plan enough?**
Yes. It runs about 144 times a day, and the free plan allows 100,000 requests per day.

**My school's Toddle isn't in the EU region.**
That's fine. The region is read from your token automatically.

**Does it work with parent accounts?**
Only student accounts have been tested so far.

## Disclaimer

This is an unofficial personal project and is not affiliated with Toddle. It only uses your own account to read your own assignments, so please follow your school's and Toddle's rules. Changes to the Toddle web app may break it. Issues are welcome.

## License

[MIT](LICENSE)
