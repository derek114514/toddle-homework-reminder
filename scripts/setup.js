#!/usr/bin/env node
// 一键安装 / 重新配置：登录 Toddle → 选推送渠道 → 部署到你自己的 Cloudflare（免费）
//
//   npm run setup                      交互式
//   npm run setup -- --bark KEY --yes  非交互（可用参数：--bark --ntfy --serverchan --pushplus --tz --name --yes）
//
// 本地配置保存在 .local.json（已被 .gitignore 忽略，不会上传 GitHub）

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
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

const CHANNELS = [
  ['BARK_KEY', 'bark', 'iPhone · Bark 的 key（App Store 装 Bark，打开后网址里 api.day.app/ 后面那串）'],
  ['NTFY_TOPIC', 'ntfy', '安卓/iPhone · ntfy 订阅名（输入 new 自动生成）'],
  ['SERVERCHAN_KEY', 'serverchan', '微信 · Server酱 SendKey（sct.ftqq.com，免费版每天 5 条）'],
  ['PUSHPLUS_TOKEN', 'pushplus', '微信 · PushPlus token（pushplus.plus，需实名认证）'],
];

(async () => {
  const local = fs.existsSync(LOCAL) ? JSON.parse(fs.readFileSync(LOCAL, 'utf8')) : {};
  local.channels = local.channels || {};

  // 1) Cloudflare 登录
  step('1/5 检查 Cloudflare 登录');
  let who = wrangler(['whoami'], { quiet: true });
  if (!/logged in/i.test(who.out) || /not authenticated/i.test(who.out)) {
    console.log('需要登录 Cloudflare（没有账号的话在打开的网页里免费注册一个）');
    wrangler(['login'], { inherit: true });
    who = wrangler(['whoami'], { quiet: true });
  }
  const email = (/email (\S+?)\.?\s/.exec(who.out) || [])[1];
  console.log('已登录 Cloudflare' + (email ? `：${email}` : ''));

  // 2) Toddle 登录令牌
  step('2/5 获取 Toddle 登录令牌');
  let token = await getToken().catch(() => null);
  if (!token) {
    if (YES) throw new Error('还没登录 Toddle，请先运行 npm run login');
    console.log('即将打开一个专用浏览器窗口，请在里面登录 Toddle（学生账号）。登录成功后窗口会自动关闭。');
    token = await loginInteractive();
    if (!token) throw new Error('没有检测到 Toddle 登录，请重试');
  }
  const payload = JSON.parse(Buffer.from(token.replace(/^Bearer\s+/i, '').split('.')[1], 'base64url').toString());
  console.log(`已获取令牌（${payload.ut || 'user'}，有效期到 ${payload.exp ? new Date(payload.exp * 1000).toLocaleDateString() : '未知'}）`);

  // 3) 推送渠道
  step('3/5 推送渠道（可以配多个，直接回车跳过 / 保留原值，输入 - 删除）');
  for (const [key, name, desc] of CHANNELS) {
    let v = flag(name);
    if (v === undefined) v = await ask(`${desc}`, local.channels[key] || '');
    if (v === '-') v = '';
    if (key === 'NTFY_TOPIC' && v === 'new') v = 'toddle-' + crypto.randomBytes(8).toString('hex');
    if (v === true) v = '';
    local.channels[key] = v;
  }
  if (!Object.values(local.channels).some(Boolean)) throw new Error('至少要配置一个推送渠道');
  if (local.channels.NTFY_TOPIC) console.log(`ntfy：在 App 里订阅「${local.channels.NTFY_TOPIC}」`);

  const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  local.tz = flag('tz') || await ask('时区', local.tz || sysTz);
  local.name = flag('name') || local.name || 'toddle-reminder';
  local.viewKey = local.viewKey || crypto.randomBytes(12).toString('hex');

  // 4) 部署
  step('4/5 部署到 Cloudflare');
  if (!local.kvId) {
    const r = wrangler(['kv', 'namespace', 'create', `${local.name}-state`], { quiet: true });
    local.kvId = (/id\s*=\s*"([0-9a-f]{32})"/.exec(r.out) || /"id":\s*"([0-9a-f]{32})"/.exec(r.out) || [])[1];
    if (!local.kvId) throw new Error('创建 KV 失败：\n' + r.out);
  }
  fs.writeFileSync(LOCAL, JSON.stringify(local, null, 2));
  const tpl = fs.readFileSync(path.join(ROOT, 'wrangler.example.toml'), 'utf8');
  fs.writeFileSync(TOML, tpl
    .replace(/^name = .*$/m, `name = "${local.name}"`)
    .replace(/^TZ = .*$/m, `TZ = "${local.tz}"`)
    .replace(/REPLACE_WITH_KV_ID/, local.kvId));

  const dep = wrangler(['deploy'], { quiet: true });
  const url = (/(https:\/\/[^\s]+\.workers\.dev)/.exec(dep.out) || [])[1];
  if (dep.code !== 0 || !url) throw new Error('部署失败：\n' + dep.out);
  local.url = url;
  fs.writeFileSync(LOCAL, JSON.stringify(local, null, 2));
  console.log('已部署：' + url);

  putSecret('TODDLE_TOKEN', token);
  putSecret('VIEW_KEY', local.viewKey);
  for (const [key] of CHANNELS) {
    if (local.channels[key]) putSecret(key, local.channels[key]);
    else wrangler(['secret', 'delete', key], { quiet: true, input: 'y\n' });
  }
  console.log('令牌和推送密钥已保存为加密变量');

  // 5) 测试
  step('5/5 发送测试通知');
  const view = `${url}/${local.viewKey}`;
  await new Promise((r) => setTimeout(r, 3000));
  const t = await fetch(`${view}/test`).then((r) => r.text()).catch((e) => '失败：' + e.message);
  console.log(t);
  const run = await fetch(`${view}/run?force`).then((r) => r.text()).catch((e) => '失败：' + e.message);
  console.log(run);
  fs.writeFileSync(path.join(ROOT, '我的作业清单网址.txt'), `手机上打开并收藏（iPhone：Safari 打开 → 分享 → 添加到主屏幕）：\n${view}\n\n这个网址相当于密码，别发给别人。\n`);

  console.log(`\n\x1b[1;32m✅ 完成！\x1b[0m 每 10 分钟自动检查一次，电脑关机也会提醒。`);
  console.log(`📱 作业清单网页（已保存到「我的作业清单网址.txt」）：\n   ${view}`);
  rl.close();
})().catch((e) => { console.error('\n\x1b[31m✗ ' + e.message + '\x1b[0m'); rl.close(); process.exit(1); });
