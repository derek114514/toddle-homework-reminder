#!/usr/bin/env node
// Toddle 令牌过期后：重新登录并把新令牌上传到 Cloudflare / Re-login and upload a fresh Toddle token
const { L } = require('./lang');
const { getToken, loginInteractive } = require('./browser');
const { putSecret } = require('./wrangler');
(async () => {
  let t = await getToken().catch(() => null);
  if (!t) {
    console.log(L('需要重新登录 Toddle，正在打开登录窗口……', 'You need to log in to Toddle again, opening the login window...'));
    t = await loginInteractive();
  }
  if (!t) { console.error(L('✗ 没有检测到 Toddle 登录', '✗ No Toddle login detected')); process.exit(1); }
  putSecret('TODDLE_TOKEN', t);
  console.log(L('✅ 已更新云端的 Toddle 令牌', '✅ Toddle token updated in the cloud'));
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
