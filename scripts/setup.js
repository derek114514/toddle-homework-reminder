#!/usr/bin/env node
// 一键安装 / 重新配置：登录 Toddle → 选推送渠道 → 部署到你自己的 Cloudflare（免费）
// One-step setup: log in to Toddle → choose notification channels → deploy to your own (free) Cloudflare account
//
//   npm run setup
//   npm run setup -- --yes [--lang en|zh] [--bark KEY] [--ntfy TOPIC|new] [--serverchan KEY] [--pushplus TOKEN] [--tz Zone] [--name worker]
//
// 本地配置保存在 .local.json（已被 .gitignore 忽略）/ Local settings live in .local.json (git-ignored)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { L } = require('./lang');
const { getToken, loginInteractive } = require('./browser');
const { wrangler, putSecret, ROOT } = require('./wrangler');

const LOCAL = path.join(ROOT, '.local.json');
const TOML = path.join(ROOT, 'wrangler.toml');
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : undefined; };
const YES = !!flag('yes');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q, def = '') => YES ? Promise.resolve(def) : new Promise((r) => rl.question(def ? `${q} [${def}]: ` : `${q}: `, (a) => r(a.trim() || def)));
const step = (s) => console.log(`\n\x1b[1;36m▶ ${s}\x1b[0m`);

const CHANNELS = () => [
  ['BARK_KEY', 'bark', L('iPhone · Bark 的 key（App Store 装 Bark，打开后网址里 api.day.app/ 后面那串）',
    'iPhone · Bark key (install Bark from the App Store; it is the part after api.day.app/ in the URL shown in the app)')],
  ['NTFY_TOPIC', 'ntfy', L('安卓/iPhone · ntfy 订阅名（输入 new 自动生成）', 'Android/iPhone · ntfy topic (type "new" to generate one)')],
  ['SERVERCHAN_KEY', 'serverchan', L('微信 · Server酱 SendKey（sct.ftqq.com，免费版每天 5 条）', 'WeChat · ServerChan SendKey (sct.ftqq.com, free plan: 5/day)')],
  ['PUSHPLUS_TOKEN', 'pushplus', L('微信 · PushPlus token（pushplus.plus，需实名认证）', 'WeChat · PushPlus token (pushplus.plus, requires ID verification)')],
];

(async () => {
  const local = fs.existsSync(LOCAL) ? JSON.parse(fs.readFileSync(LOCAL, 'utf8')) : {};
  local.channels = local.channels || {};

  // 0) 语言 / Language
  local.lang = flag('lang') || await ask('Language / 语言 (en / zh)', local.lang || L.get());
  local.lang = /^en/i.test(local.lang) ? 'en' : 'zh';
  L.set(local.lang);

  // 1) Cloudflare
  step(L('1/5 检查 Cloudflare 登录', '1/5 Checking Cloudflare login'));
  let who = wrangler(['whoami'], { quiet: true });
  if (!/logged in/i.test(who.out) || /not authenticated/i.test(who.out)) {
    console.log(L('需要登录 Cloudflare（没有账号的话在打开的网页里免费注册一个）', 'Please log in to Cloudflare in the browser window that opens (sign up for free if you have no account).'));
    wrangler(['login'], { inherit: true });
    who = wrangler(['whoami'], { quiet: true });
  }
  const email = (/email (\S+?)\.?\s/.exec(who.out) || [])[1];
  console.log(L('已登录 Cloudflare', 'Logged in to Cloudflare') + (email ? `: ${email}` : ''));

  // 2) Toddle
  step(L('2/5 获取 Toddle 登录令牌', '2/5 Getting your Toddle login token'));
  let token = await getToken().catch(() => null);
  if (!token) {
    if (YES) throw new Error(L('还没登录 Toddle，请先运行 npm run login', 'Not logged in to Toddle yet. Run npm run login first.'));
    console.log(L('即将打开一个专用浏览器窗口，请在里面登录 Toddle（学生账号）。登录成功后窗口会自动关闭。',
      'A dedicated browser window will open. Log in to Toddle with your student account; the window closes automatically afterwards.'));
    token = await loginInteractive();
    if (!token) throw new Error(L('没有检测到 Toddle 登录，请重试', 'No Toddle login detected, please try again.'));
  }
  const payload = JSON.parse(Buffer.from(token.replace(/^Bearer\s+/i, '').split('.')[1], 'base64url').toString());
  const exp = payload.exp ? new Date(payload.exp * 1000).toLocaleDateString(local.lang === 'en' ? 'en-US' : 'zh-CN') : '?';
  console.log(L(`已获取令牌（${payload.ut || 'user'}，有效期到 ${exp}）`, `Got token (${payload.ut || 'user'}, valid until ${exp})`));

  // 3) 推送渠道 / Channels
  step(L('3/5 推送渠道（可以配多个，直接回车跳过 / 保留原值，输入 - 删除）',
    '3/5 Notification channels (you can set several; press Enter to skip / keep, type - to remove)'));
  for (const [key, name, desc] of CHANNELS()) {
    let v = flag(name);
    if (v === undefined) v = await ask(desc, local.channels[key] || '');
    if (v === '-' || v === true) v = '';
    if (key === 'NTFY_TOPIC' && v === 'new') v = 'toddle-' + crypto.randomBytes(8).toString('hex');
    local.channels[key] = v;
  }
  if (!Object.values(local.channels).some(Boolean)) throw new Error(L('至少要配置一个推送渠道', 'Configure at least one notification channel.'));
  if (local.channels.NTFY_TOPIC) console.log(L(`ntfy：在 App 里订阅「${local.channels.NTFY_TOPIC}」`, `ntfy: subscribe to "${local.channels.NTFY_TOPIC}" in the app`));

  const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  local.tz = flag('tz') || await ask(L('时区', 'Time zone'), local.tz || sysTz);
  local.name = flag('name') || local.name || 'toddle-reminder';
  local.viewKey = local.viewKey || crypto.randomBytes(12).toString('hex');

  // 4) 部署 / Deploy
  step(L('4/5 部署到 Cloudflare', '4/5 Deploying to Cloudflare'));
  if (!local.kvId) {
    const r = wrangler(['kv', 'namespace', 'create', `${local.name}-state`], { quiet: true });
    local.kvId = (/id\s*=\s*"([0-9a-f]{32})"/.exec(r.out) || /"id":\s*"([0-9a-f]{32})"/.exec(r.out) || [])[1];
    if (!local.kvId) throw new Error(L('创建 KV 失败：\n', 'Failed to create KV namespace:\n') + r.out);
  }
  fs.writeFileSync(LOCAL, JSON.stringify(local, null, 2));
  const tpl = fs.readFileSync(path.join(ROOT, 'wrangler.example.toml'), 'utf8');
  fs.writeFileSync(TOML, tpl
    .replace(/^name = .*$/m, `name = "${local.name}"`)
    .replace(/^LANG = "[^"]*"/m, `LANG = "${local.lang}"`)
    .replace(/^TZ = "[^"]*"/m, `TZ = "${local.tz}"`)
    .replace(/REPLACE_WITH_KV_ID/, local.kvId));

  const dep = wrangler(['deploy'], { quiet: true });
  const url = (/(https:\/\/[^\s]+\.workers\.dev)/.exec(dep.out) || [])[1];
  if (dep.code !== 0 || !url) throw new Error(L('部署失败：\n', 'Deploy failed:\n') + dep.out);
  local.url = url;
  fs.writeFileSync(LOCAL, JSON.stringify(local, null, 2));
  console.log(L('已部署：', 'Deployed: ') + url);

  putSecret('TODDLE_TOKEN', token);
  putSecret('VIEW_KEY', local.viewKey);
  for (const [key] of CHANNELS()) {
    if (local.channels[key]) putSecret(key, local.channels[key]);
    else wrangler(['secret', 'delete', key], { quiet: true, input: 'y\n' });
  }
  console.log(L('令牌和推送密钥已保存为加密变量', 'Token and keys saved as encrypted secrets'));

  // 5) 测试 / Test
  step(L('5/5 发送测试通知', '5/5 Sending a test notification'));
  const view = `${url}/${local.viewKey}`;
  await new Promise((r) => setTimeout(r, 3000));
  console.log(await fetch(`${view}/test`).then((r) => r.text()).catch((e) => 'Error: ' + e.message));
  console.log(await fetch(`${view}/run?force`).then((r) => r.text()).catch((e) => 'Error: ' + e.message));

  const linkFile = L('我的作业清单网址.txt', 'my-homework-link.txt');
  fs.writeFileSync(path.join(ROOT, linkFile), L(
    `手机上打开并收藏（iPhone：Safari 打开 → 分享 → 添加到主屏幕）：\n${view}\n\n这个网址相当于密码，别发给别人。\n`,
    `Open this on your phone and bookmark it (iPhone: open in Safari → Share → Add to Home Screen):\n${view}\n\nTreat this link like a password. Don't share it.\n`));

  console.log('\n\x1b[1;32m✅ ' + L('完成！', 'Done!') + '\x1b[0m ' + L('每 10 分钟自动检查一次，电脑关机也会提醒。', 'Checks every 10 minutes, even when your computer is off.'));
  console.log(L(`📱 作业清单网页（已保存到「${linkFile}」）：`, `📱 Your homework page (saved to "${linkFile}"):`) + `\n   ${view}`);
  rl.close();
})().catch((e) => { console.error('\n\x1b[31m✗ ' + e.message + '\x1b[0m'); rl.close(); process.exit(1); });
