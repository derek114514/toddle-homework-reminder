#!/usr/bin/env node
// Toddle 令牌过期后：重新登录并把新令牌上传到 Cloudflare
const { getToken, loginInteractive } = require('./browser');
const { putSecret } = require('./wrangler');
(async () => {
  let t = await getToken().catch(() => null);
  if (!t) {
    console.log('需要重新登录 Toddle，正在打开登录窗口……');
    t = await loginInteractive();
  }
  if (!t) { console.error('✗ 没有检测到 Toddle 登录'); process.exit(1); }
  putSecret('TODDLE_TOKEN', t);
  console.log('✅ 已更新云端的 Toddle 令牌');
  process.exit(0);
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
