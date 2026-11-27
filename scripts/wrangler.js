// 调用本项目里安装的 wrangler（Cloudflare 命令行）
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

function wrangler(args, { quiet = false, inherit = false, input } = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: ROOT,
    input,
    stdio: inherit ? 'inherit' : 'pipe',
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', FORCE_COLOR: '0' },
  });
  const out = (r.stdout || '') + (r.stderr || '');
  if (!quiet && !inherit) process.stdout.write(out);
  return { code: r.status, out };
}

function putSecret(name, value) {
  const r = wrangler(['secret', 'put', name], { quiet: true, input: value });
  if (r.code !== 0) throw new Error(`保存 ${name} 失败：\n${r.out}`);
}

module.exports = { wrangler, putSecret, ROOT };
