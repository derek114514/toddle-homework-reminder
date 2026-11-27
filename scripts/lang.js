// 命令行脚本的语言：.local.json 里的 lang → 环境变量 TODDLE_LANG → 系统语言
const fs = require('fs');
const path = require('path');

function detect() {
  try {
    const l = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.local.json'), 'utf8')).lang;
    if (l) return l;
  } catch {}
  if (process.env.TODDLE_LANG) return process.env.TODDLE_LANG;
  return /^zh/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'zh' : 'en';
}

let lang = detect();
const L = (zh, en) => (lang === 'en' ? en : zh);
L.set = (l) => { lang = l === 'en' ? 'en' : 'zh'; };
L.get = () => lang;
module.exports = { L };
