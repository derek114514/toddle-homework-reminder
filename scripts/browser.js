// 启动 / 连接一个「专用」Chrome（独立的用户资料目录 .chrome-profile，不影响你平时用的浏览器）
// 只用来登录 Toddle 并取出登录令牌。
const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { L } = require('./lang');

const PORT = 9333;
const PROFILE_DIR = path.join(__dirname, '..', '.chrome-profile');
const TODDLE_WEB = 'https://web.toddleapp.com/';

function findChrome() {
  const env = process.env.CHROME_PATH;
  const candidates = env ? [env] : {
    win32: [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  }[process.platform] || [];
  const exe = candidates.find((p) => p && fs.existsSync(p));
  if (!exe) throw new Error(L('找不到 Chrome / Edge。请安装 Chrome，或用环境变量 CHROME_PATH 指定浏览器路径。', 'Chrome / Edge not found. Install Chrome, or set CHROME_PATH to your browser executable.'));
  return exe;
}

function portOpen() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/json/version`, (res) => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function launchChrome({ headless = false, url } = {}) {
  const args = [
    `--user-data-dir=${PROFILE_DIR}`,
    `--remote-debugging-port=${PORT}`,
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (headless) args.push('--headless=new', '--window-size=1400,1000');
  if (url) args.push(url);
  spawn(findChrome(), args, { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 40; i++) {
    if (await portOpen()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(L('浏览器启动超时', 'Browser did not start in time'));
}

async function connect({ headless = false, url } = {}) {
  let launched = false;
  if (!(await portOpen())) { await launchChrome({ headless, url }); launched = true; }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  return { browser, context: browser.contexts()[0], launched };
}

async function closeBrowser(browser) {
  const s = await browser.newBrowserCDPSession().catch(() => null);
  if (s) await s.send('Browser.close').catch(() => {});
}

/** 打开 Toddle，截获网页发出的请求里的登录令牌。没登录返回 null。 */
async function getToken({ headless = true } = {}) {
  const { browser, context, launched } = await connect({ headless });
  const page = await context.newPage();
  let auth = null;
  page.on('request', (r) => {
    const h = r.headers();
    if (!auth && r.url().includes('/graphql') && /^Bearer\s/i.test(h.authorization || '')) auth = h.authorization;
  });
  try {
    await page.goto(TODDLE_WEB, { waitUntil: 'domcontentloaded', timeout: 60000 });
    for (let i = 0; i < 60 && !auth; i++) await page.waitForTimeout(500);
  } finally {
    await page.close().catch(() => {});
    if (launched) await closeBrowser(browser);
    else await browser.close().catch(() => {});
  }
  return auth;
}

/** 打开可见的登录窗口，等用户登录完成（检测到令牌）后返回令牌。 */
async function loginInteractive({ timeoutMin = 10 } = {}) {
  if (await portOpen()) { // 已有后台实例，先关掉，换成可见窗口
    const b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    await closeBrowser(b);
    await new Promise((r) => setTimeout(r, 1500));
  }
  await launchChrome({ url: TODDLE_WEB });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const context = browser.contexts()[0];
  let auth = null;
  const hook = (p) => p.on('request', (r) => {
    const h = r.headers();
    if (!auth && r.url().includes('/graphql') && /^Bearer\s/i.test(h.authorization || '')) auth = h.authorization;
  });
  context.pages().forEach(hook);
  context.on('page', hook);
  const deadline = Date.now() + timeoutMin * 60e3;
  while (!auth && Date.now() < deadline && browser.isConnected()) await new Promise((r) => setTimeout(r, 1000));
  await new Promise((r) => setTimeout(r, 2000));
  await closeBrowser(browser);
  return auth;
}

module.exports = { connect, launchChrome, getToken, loginInteractive, PROFILE_DIR };
