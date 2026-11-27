#!/usr/bin/env node
// 让云端发一条测试通知 / Ask the cloud worker to send a test notification
const fs = require('fs');
const path = require('path');
const { L } = require('./lang');
let local;
try { local = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.local.json'), 'utf8')); }
catch { console.error(L('还没安装，请先运行 npm run setup', 'Not set up yet. Run npm run setup first.')); process.exit(1); }
fetch(`${local.url}/${local.viewKey}/test`).then((r) => r.text()).then(console.log, (e) => console.error(e.message));
