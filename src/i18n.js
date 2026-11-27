// 界面语言 / UI language：wrangler.toml 里 LANG = "zh" 或 "en"

const zh = {
  htmlLang: 'zh-CN',
  // 时间
  today: '今天', tomorrow: '明天', yesterday: '昨天',
  date: (m, d, dow) => `${m}/${d} 周${'日一二三四五六'[dow]}`,
  due: (when) => `截止 ${when}`,
  overdueHours: (n) => `逾期 ${n} 小时`, overdueDays: (n) => `逾期 ${n} 天`,
  leftMinutes: (n) => `还剩 ${n} 分钟`, leftHours: (n) => `还剩 ${n} 小时`,
  paren: (s) => `（${s}）`,
  noDue: '无截止日期',
  untitled: '(无标题)', projectDeadline: '(项目截止)', task: '(任务)',
  // 推送
  tagNew: '📥 新作业', tagSoon: '⏰ 快截止', tagOverdue: '⚠️ 刚逾期',
  oneEvent: (tag, title) => `${tag}：${title}`,
  countEvent: (tag, n) => `${tag} ${n} 项`,
  secOverdue: '⚠️ 已逾期', sec24h: '🔥 24 小时内', sec7d: '📅 7 天内', secLater: '🗓 之后',
  secNoDue: '📝 无截止日期', secNotSubmitted: '📭 没交但已过期（Not submitted）', secNotSubmittedShort: '📭 没交但已过期',
  allDone: '🎉 作业全部完成', allDoneBody: '目前没有要做的作业，继续保持！',
  digestTitle: (n, over) => `📚 待完成作业 ${n} 项` + (over ? `（${over} 项逾期）` : ''),
  firstRun: '✅ 作业提醒已开启（电脑关机也会提醒）',
  loginExpiredTitle: '🔑 Toddle 登录过期了',
  loginExpiredBody: (why) => `${why}\n请在电脑上运行 npm run update-token 重新登录并更新令牌。`,
  loginExpired: 'Toddle 登录已失效', noToken: '没有配置 TODDLE_TOKEN', badToken: 'TODDLE_TOKEN 格式不对', tokenExpired: '令牌已过期',
  testTitle: '🔔 测试通知', testBody: '能看到这条，说明推送配置成功！点开可以查看作业清单。', testSent: '已发送到：',
  viewAll: '查看全部作业', barkGroup: 'Toddle 作业',
  // 网页
  pageTitle: '作业清单', appName: 'Toddle 作业清单', appShort: '作业',
  updated: (s) => `更新于 ${s}`, refresh: '刷新', openToddle: '打开 Toddle', allDoneShort: '🎉 全部完成！', loadFailed: '读取失败',
  quiet: '免打扰时段，跳过',
  runResult: (courses, counts, sent) => `读取成功（${courses} 门课）${counts}；推送：${sent || '无'}`,
};

const en = {
  htmlLang: 'en',
  today: 'today', tomorrow: 'tomorrow', yesterday: 'yesterday',
  date: (m, d, dow) => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow]} ${m}/${d}`,
  due: (when) => `Due ${when}`,
  overdueHours: (n) => `${n}h overdue`, overdueDays: (n) => `${n} day${n === 1 ? '' : 's'} overdue`,
  leftMinutes: (n) => `${n} min left`, leftHours: (n) => `${n}h left`,
  paren: (s) => ` (${s})`,
  noDue: 'No due date',
  untitled: '(Untitled)', projectDeadline: '(Project deadline)', task: '(Task)',
  tagNew: '📥 New', tagSoon: '⏰ Due soon', tagOverdue: '⚠️ Now overdue',
  oneEvent: (tag, title) => `${tag}: ${title}`,
  countEvent: (tag, n) => `${tag} ${n}`,
  secOverdue: '⚠️ Overdue', sec24h: '🔥 Next 24 hours', sec7d: '📅 Next 7 days', secLater: '🗓 Later',
  secNoDue: '📝 No due date', secNotSubmitted: '📭 Not submitted (past due)', secNotSubmittedShort: '📭 Not submitted',
  allDone: '🎉 All caught up', allDoneBody: 'Nothing left to do. Keep it up!',
  digestTitle: (n, over) => `📚 ${n} assignment${n === 1 ? '' : 's'} to do` + (over ? ` (${over} overdue)` : ''),
  firstRun: '✅ Homework reminders are on (works even when your computer is off)',
  loginExpiredTitle: '🔑 Toddle login expired',
  loginExpiredBody: (why) => `${why}\nRun npm run update-token on your computer to log in again.`,
  loginExpired: 'Toddle login expired', noToken: 'TODDLE_TOKEN is not set', badToken: 'TODDLE_TOKEN is malformed', tokenExpired: 'token expired',
  testTitle: '🔔 Test notification', testBody: 'If you can see this, notifications are working! Tap to open your homework list.', testSent: 'Sent via: ',
  viewAll: 'View all assignments', barkGroup: 'Toddle Homework',
  pageTitle: 'Homework', appName: 'Toddle Homework', appShort: 'Homework',
  updated: (s) => `Updated ${s}`, refresh: 'Refresh', openToddle: 'Open Toddle', allDoneShort: '🎉 All caught up!', loadFailed: 'Could not load',
  quiet: 'Quiet hours, skipped',
  runResult: (courses, counts, sent) => `OK (${courses} courses) ${counts}; sent: ${sent || 'nothing'}`,
};

export function t(env) {
  return String(env.LANG || 'zh').toLowerCase().startsWith('en') ? en : zh;
}
