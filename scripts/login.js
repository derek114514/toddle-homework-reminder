#!/usr/bin/env node
// 打开专用浏览器窗口登录 Toddle（登录成功后自动关闭）/ Open a dedicated browser window to log in to Toddle
const { L } = require('./lang');
const { loginInteractive } = require('./browser');
(async () => {
  console.log(L('正在打开 Toddle 登录窗口，请登录学生账号。登录成功后窗口会自动关闭……',
    'Opening the Toddle login window. Log in with your student account; it closes automatically when done...'));
  const t = await loginInteractive();
  console.log(t ? L('✅ 已登录 Toddle', '✅ Logged in to Toddle') : L('✗ 没有检测到登录', '✗ No login detected'));
  process.exit(t ? 0 : 1);
})();
