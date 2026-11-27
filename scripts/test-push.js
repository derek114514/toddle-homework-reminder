#!/usr/bin/env node
// 让云端发一条测试通知
const fs = require('fs');
const path = require('path');
const local = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.local.json'), 'utf8'));
fetch(`${local.url}/${local.viewKey}/test`).then((r) => r.text()).then(console.log, (e) => console.error(e.message));
