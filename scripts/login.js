#!/usr/bin/env node
// 打开专用浏览器窗口登录 Toddle（登录成功后自动关闭）
const { loginInteractive } = require('./browser');
(async () => {
  console.log('正在打开 Toddle 登录窗口，请登录学生账号。登录成功后窗口会自动关闭……');
  const t = await loginInteractive();
  console.log(t ? '✅ 已登录 Toddle' : '✗ 没有检测到登录');
  process.exit(t ? 0 : 1);
})();
