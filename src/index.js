// Toddle 作业提醒 —— Cloudflare Worker
// 每 10 分钟由 Cloudflare 定时触发：读取 Toddle 作业 → 新作业 / 快截止 / 刚逾期 / 每日清单 → 推送到手机。
//
// Secrets：TODDLE_TOKEN、VIEW_KEY，以及至少一个推送渠道（见 push.js）
// KV：STATE

import { TASKS_QUERY, COURSES_QUERY } from './queries.js';
import { push, channels } from './push.js';
import { ICON_PNG_BASE64 } from './icon.js';

const HOUR = 3600e3;
const TODDLE_WEB = 'https://web.toddleapp.com/';

// ============================== 配置 ==============================
function conf(env) {
  const list = (v, d) => String(v ?? d).split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  return {
    tz: env.TZ || 'Asia/Shanghai',
    digestHours: list(env.DIGEST_HOURS, '7'),
    remindBeforeHours: list(env.REMIND_BEFORE_HOURS, '24,3'),
    quietStart: Number(env.QUIET_START ?? 23),
    quietEnd: Number(env.QUIET_END ?? 7),
    upcomingDays: Number(env.UPCOMING_DAYS || 60),
  };
}

// ============================== Toddle ==============================
class LoginExpired extends Error { constructor(why = '') { super('Toddle 登录已失效' + (why ? '：' + why : '')); } }

function tokenInfo(env) {
  const raw = String(env.TODDLE_TOKEN || '').replace(/^Bearer\s+/i, '').trim();
  if (!raw) throw new LoginExpired('没有配置 TODDLE_TOKEN');
  let payload;
  try { payload = JSON.parse(atob(raw.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { throw new LoginExpired('TODDLE_TOKEN 格式不对'); }
  if (payload.exp && payload.exp * 1000 < Date.now()) throw new LoginExpired('令牌已过期');
  return {
    auth: 'Bearer ' + raw,
    userId: payload.id,
    userType: String(payload.ut || 'student').toUpperCase(),
    api: `https://${payload.region || 'eu-west-1'}-production-apis.toddleapp.com/graphql`,
    exp: payload.exp ? new Date(payload.exp * 1000) : null,
  };
}

async function gql(tk, query, variables) {
  const res = await fetch(tk.api, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: '*/*', authorization: tk.auth, 'x-tod-source': 'WEB', 'x-tod-lang': 'en' },
    body: JSON.stringify([{ ...query, variables }]),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new LoginExpired();
  if (!res.ok) throw new Error(`Toddle 返回 ${res.status}: ${text.slice(0, 200)}`);
  const j = [].concat(JSON.parse(text))[0];
  if (j.errors) {
    if (/unauth|forbidden|token|session expired/i.test(JSON.stringify(j.errors))) throw new LoginExpired();
    throw new Error('Toddle 报错: ' + JSON.stringify(j.errors).slice(0, 300));
  }
  return j.data;
}

async function fetchToddle(env, c) {
  const tk = tokenInfo(env);

  // 1) 当前课程（排除已退课 / 已归档 / 非本学年）
  const cd = await gql(tk, COURSES_QUERY, {
    id: tk.userId, type: tk.userType, isCurriculumProgramFree: false,
    filters: { archivalState: 'ALL', includeRemovedCoursesForStudent: true },
  });
  const all = (cd.node && cd.node.courses) || [];
  const courses = all.filter((x) => !x.isRemovedCourseForLoggedInUser && !x.isArchived &&
    (x.academicYears || []).some((y) => y.isCurrentAcademicYear));
  if (!courses.length) return { UPCOMING: [], OVERDUE: [], NODUE: [], NOT_SUBMITTED: [], courses: 0 };
  const year = courses.flatMap((x) => x.academicYears).find((y) => y.isCurrentAcademicYear);

  // 2) 四个作业列表（和 Toddle 首页 Assignments and deadlines 一样）
  const now = new Date();
  const base = {
    completionStatus: 'TODO',
    academicYearId: year.id,
    courseIds: courses.map((x) => x.id),
    curriculumProgramIds: [...new Set(courses.map((x) => x.curriculumProgram && x.curriculumProgram.id).filter(Boolean))],
    entityTypes: ['STUDENT_ASSIGNMENT'],
    excludedAssessmentTypes: ['dp_pa', 'dp_ep'],
    projectGroupIds: [],
    searchText: '',
  };
  const variants = {
    UPCOMING: { ...base, status: 'UPCOMING', startDate: now.toISOString(), endDate: new Date(+now + c.upcomingDays * 24 * HOUR).toISOString() },
    OVERDUE: { ...base, status: 'OVERDUE', startDate: year.startDate, endDate: year.endDate },
    NODUE: { ...base, status: 'NODUE' },
    NOT_SUBMITTED: { ...base, status: 'NOT_SUBMITTED' },
  };

  const result = { courses: courses.length };
  await Promise.all(Object.entries(variants).map(async ([status, filters]) => {
    result[status] = [];
    let after = null;
    for (let p = 0; p < 10; p++) {
      const d = await gql(tk, TASKS_QUERY, { userId: tk.userId, type: tk.userType, filters, first: 50, after, orderByDirection: 'ASC' });
      const tasks = d.node && d.node.tasks;
      if (!tasks) throw new Error('Toddle 返回数据异常');
      tasks.edges.forEach((e) => { const it = normalize(e, status); if (it) result[status].push(it); });
      if (!tasks.pageInfo.hasNextPage) break;
      after = tasks.pageInfo.endCursor;
    }
  }));
  return result;
}

function normalize(edge, list) {
  const it = edge.item || {};
  if (it.assignment) {
    const a = it.assignment, ct = a.content || {};
    return {
      id: it.id, list,
      title: (ct.title && ct.title.value) || ct.label || a.label || '(无标题)',
      course: (a.course && a.course.title) || '',
      due: a.deadline || null,
      published: (a.state && a.state.publishedAt) || null,
    };
  }
  if (it.deadline) {
    const pg = (it.project && it.project.projectGroup) || {};
    return { id: it.id, list, title: it.deadline.title || '(项目截止)', course: pg.name || '', due: it.deadline.deadlineDate || null, published: null };
  }
  if (it.task) return { id: it.id, list, title: it.task.title || '(任务)', course: '', due: it.task.dueOn || null, published: null };
  return null;
}

function allItems(lists, keys = ['OVERDUE', 'UPCOMING', 'NODUE', 'NOT_SUBMITTED']) {
  const map = new Map();
  for (const k of keys) (lists[k] || []).forEach((it) => { if (!map.has(it.id)) map.set(it.id, it); });
  return [...map.values()];
}

// ============================== 时间（按配置的时区） ==============================
function local(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return {
    y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: p.minute,
    dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday),
    dayKey: `${p.year}-${p.month}-${p.day}`,
  };
}
const dayNo = (L) => Date.UTC(L.y, L.m - 1, L.d) / (24 * HOUR);

function fmtDue(dueStr, now, tz) {
  const due = new Date(dueStr), L = local(due, tz), N = local(now, tz);
  const hm = `${String(L.h).padStart(2, '0')}:${L.min}`;
  const dd = dayNo(L) - dayNo(N);
  const when = dd === 0 ? `今天 ${hm}` : dd === 1 ? `明天 ${hm}` : dd === -1 ? `昨天 ${hm}` : `${L.m}/${L.d} 周${'日一二三四五六'[L.dow]} ${hm}`;
  const h = (due - now) / HOUR;
  if (h < 0) return `截止 ${when}（逾期 ${-h < 24 ? Math.ceil(-h) + ' 小时' : Math.floor(-h / 24) + ' 天'}）`;
  if (h < 24) return `截止 ${when}（还剩 ${h < 1 ? Math.max(1, Math.round(h * 60)) + ' 分钟' : Math.floor(h) + ' 小时'}）`;
  return `截止 ${when}`;
}

const byDue = (a, b) => (!a.due && !b.due ? 0 : !a.due ? 1 : !b.due ? -1 : new Date(a.due) - new Date(b.due));
const shortCourse = (s) => (s || '').replace(/\s+\d+(\/\d+)?$/, '');
const line = (it, now, tz) => `• [${shortCourse(it.course)}] ${it.title} — ${it.due ? fmtDue(it.due, now, tz) : '无截止日期'}`;

// ============================== 主逻辑 ==============================
const emptyState = () => ({ seen: {}, reminded: {}, overdue: {}, digests: {} });

async function pageUrl(env) {
  const origin = await env.STATE.get('origin');
  return origin && env.VIEW_KEY ? `${origin}/${env.VIEW_KEY}` : TODDLE_WEB;
}

async function check(env, { force = false } = {}) {
  const c = conf(env);
  const now = new Date();
  const L = local(now, c.tz);
  const quiet = c.quietStart === c.quietEnd ? false
    : c.quietStart < c.quietEnd ? L.h >= c.quietStart && L.h < c.quietEnd : L.h >= c.quietStart || L.h < c.quietEnd;
  if (quiet && !force) return '免打扰时段，跳过';

  const url = await pageUrl(env);
  let state = await env.STATE.get('state', 'json');
  let lists;
  try {
    lists = await fetchToddle(env, c);
  } catch (e) {
    if (e instanceof LoginExpired) {
      state = state || emptyState();
      if (!state.loginAlertAt || now - state.loginAlertAt > 24 * HOUR) {
        await push(env, { title: '🔑 Toddle 登录过期了', body: e.message + '\n请在电脑上运行 npm run update-token 重新登录并更新令牌。', urgent: true });
        state.loginAlertAt = +now;
        await env.STATE.put('state', JSON.stringify(state));
      }
      return e.message;
    }
    throw e;
  }

  const items = allItems(lists);
  const first = !state;
  state = state || emptyState();
  delete state.loginAlertAt;
  const events = [];

  // 1) 新作业（只算最近 14 天发布的，老作业不刷屏）
  const fresh = items.filter((it) => !state.seen[it.id]);
  fresh.forEach((it) => { state.seen[it.id] = +now; });
  const freshNotify = fresh.filter((it) => it.list !== 'NOT_SUBMITTED' && (!it.published || now - new Date(it.published) < 14 * 24 * HOUR));
  if (!first && freshNotify.length) events.push({ tag: '📥 新作业', items: freshNotify.sort(byDue) });

  // 2) 快截止
  const th = [...c.remindBeforeHours].sort((a, b) => a - b);
  const soon = [];
  lists.UPCOMING.forEach((it) => {
    if (!it.due) return;
    const left = (new Date(it.due) - now) / HOUR;
    if (left <= 0) return;
    const hit = th.filter((h) => left <= h);
    if (!hit.length || state.reminded[it.id + ':' + hit[0]]) return;
    hit.forEach((h) => { state.reminded[it.id + ':' + h] = +now; });
    if (!first) soon.push(it);
  });
  if (soon.length) events.push({ tag: '⏰ 快截止', items: soon.sort(byDue) });

  // 3) 刚逾期
  const newOver = lists.OVERDUE.filter((it) => !state.overdue[it.id]);
  newOver.forEach((it) => { state.overdue[it.id] = +now; });
  if (!first && newOver.length) events.push({ tag: '⚠️ 刚逾期', items: newOver.sort(byDue) });

  // 同一次检查的提醒合成一条发（省推送条数）
  const sent = [];
  if (events.length) {
    const total = events.reduce((n, e) => n + e.items.length, 0);
    const title = total === 1 ? `${events[0].tag}：${events[0].items[0].title}` : events.map((e) => `${e.tag} ${e.items.length} 项`).join(' · ');
    const body = events.map((e) => e.tag + '\n' + e.items.map((it) => line(it, now, c.tz)).join('\n')).join('\n\n');
    await push(env, { title, body, url, urgent: true });
    sent.push(title);
  }

  // 4) 每日清单
  const dueDigest = c.digestHours.find((h) => L.h >= h && L.h < h + 3 && state.digests[h] !== L.dayKey);
  if (first || dueDigest !== undefined) {
    const d = digest(lists, now, c.tz);
    await push(env, { title: d.title, body: (first ? '✅ 作业提醒已开启（电脑关机也会提醒）\n\n' : '') + d.body, url, urgent: d.g.over.length + d.g.d1.length > 0 });
    c.digestHours.forEach((h) => { if (L.h >= h) state.digests[h] = L.dayKey; });
    sent.push(d.title);
  }

  const old = +now - 120 * 24 * HOUR;
  for (const k of ['seen', 'reminded', 'overdue']) for (const [id, t] of Object.entries(state[k])) if (t < old) delete state[k][id];
  state.lastRun = +now;
  state.lastCounts = { UPCOMING: lists.UPCOMING.length, OVERDUE: lists.OVERDUE.length, NODUE: lists.NODUE.length, NOT_SUBMITTED: lists.NOT_SUBMITTED.length };
  await env.STATE.put('state', JSON.stringify(state));
  return `读取成功（${lists.courses} 门课）${JSON.stringify(state.lastCounts)}；推送：${sent.join(' / ') || '无'}`;
}

function digest(lists, now, tz) {
  const todo = allItems(lists, ['OVERDUE', 'UPCOMING', 'NODUE']).sort(byDue);
  const g = { over: [], d1: [], d7: [], later: [], nodue: [] };
  todo.forEach((it) => {
    if (!it.due) return g.nodue.push(it);
    const h = (new Date(it.due) - now) / HOUR;
    (h < 0 ? g.over : h <= 24 ? g.d1 : h <= 168 ? g.d7 : g.later).push(it);
  });
  const notSub = lists.NOT_SUBMITTED.filter((it) => !todo.some((t) => t.id === it.id)).sort(byDue);
  const f = (it) => line(it, now, tz);
  const parts = [];
  if (g.over.length) parts.push('⚠️ 已逾期\n' + g.over.map(f).join('\n'));
  if (g.d1.length) parts.push('🔥 24 小时内\n' + g.d1.map(f).join('\n'));
  if (g.d7.length) parts.push('📅 7 天内\n' + g.d7.map(f).join('\n'));
  if (g.later.length) parts.push('🗓 之后\n' + g.later.map(f).join('\n'));
  if (g.nodue.length) parts.push('📝 无截止日期\n' + g.nodue.map(f).join('\n'));
  if (notSub.length) parts.push('📭 没交但已过期（Not submitted）\n' + notSub.map(f).join('\n'));
  const title = !todo.length && !notSub.length ? '🎉 作业全部完成'
    : `📚 待完成作业 ${todo.length} 项` + (g.over.length ? `（${g.over.length} 项逾期）` : '');
  return { title, body: parts.join('\n\n') || '目前没有要做的作业，继续保持！', g, notSub, todo };
}

// ============================== 网页（适配 iPhone / 安卓，可添加到主屏幕） ==============================
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));

async function page(env, base) {
  const c = conf(env);
  const now = new Date();
  let body;
  try {
    const lists = await fetchToddle(env, c);
    const d = digest(lists, now, c.tz);
    const sec = (name, arr, cls) => !arr.length ? '' : `<section><h2>${name}<span>${arr.length}</span></h2>` + arr.map((it) => `
      <div class="card ${cls}"><div class="t">${esc(it.title)}</div>
      <div class="m"><span class="course">${esc(shortCourse(it.course))}</span><span>${esc(it.due ? fmtDue(it.due, now, c.tz) : '无截止日期')}</span></div></div>`).join('') + '</section>';
    const L = local(now, c.tz);
    body = `<header><h1>${esc(d.title)}</h1>
      <div class="sub">更新于 ${L.m}/${L.d} ${String(L.h).padStart(2, '0')}:${L.min} <a href="" class="btn">刷新</a> <a href="${TODDLE_WEB}" class="btn">打开 Toddle</a></div></header>
      ${d.todo.length + d.notSub.length ? '' : '<p class="empty">🎉 全部完成！</p>'}
      ${sec('⚠️ 已逾期', d.g.over, 'over')}${sec('🔥 24 小时内', d.g.d1, 'soon')}${sec('📅 7 天内', d.g.d7, 'week')}
      ${sec('🗓 之后', d.g.later, '')}${sec('📝 无截止日期', d.g.nodue, '')}${sec('📭 没交但已过期', d.notSub, 'muted')}`;
  } catch (e) {
    body = `<header><h1>${e instanceof LoginExpired ? '🔑 Toddle 登录过期了' : '读取失败'}</h1></header><p class="empty">${esc(e.message)}</p>`;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>作业清单</title>
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="作业">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#f5f5f4" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1c1917" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" href="/icon.png"><link rel="icon" href="/icon.png"><link rel="manifest" href="${base}/manifest.webmanifest">
<style>
:root{--bg:#f5f5f4;--card:#fff;--fg:#1c1917;--mut:#78716c;--line:#d6d3d1;color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{--bg:#1c1917;--card:#292524;--fg:#f5f5f4;--mut:#a8a29e;--line:#57534e}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;
 padding:calc(env(safe-area-inset-top) + 16px) calc(env(safe-area-inset-right) + 16px) calc(env(safe-area-inset-bottom) + 24px) calc(env(safe-area-inset-left) + 16px);max-width:680px;margin-inline:auto}
h1{font-size:22px;margin:0 0 6px}.sub{color:var(--mut);font-size:13px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.btn{color:inherit;text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:2px 10px}
h2{font-size:14px;color:var(--mut);margin:22px 0 8px;font-weight:600}h2 span{margin-left:6px;opacity:.7}
.card{background:var(--card);border-radius:12px;padding:12px 14px;margin-bottom:8px;border-left:4px solid var(--line)}
.over{border-left-color:#dc2626}.soon{border-left-color:#f59e0b}.week{border-left-color:#3b82f6}.muted{opacity:.75}
.t{font-weight:600;word-break:break-word}.m{font-size:13px;color:var(--mut);margin-top:4px;display:flex;flex-wrap:wrap;gap:4px 10px}
.empty{color:var(--mut)}
</style></head><body>${body}
<script>document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-${Date.now()}>300000)location.reload()})</script>
</body></html>`;
}

function manifest(base) {
  return JSON.stringify({
    name: 'Toddle 作业清单', short_name: '作业', start_url: base, scope: base, display: 'standalone',
    background_color: '#f5f5f4', theme_color: '#4f46e5',
    icons: [{ src: '/icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' }],
  });
}

// ============================== 入口 ==============================
export default {
  async scheduled(event, env, ctx) {
    console.log(await check(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/icon.png') {
      const bin = Uint8Array.from(atob(ICON_PNG_BASE64), (ch) => ch.charCodeAt(0));
      return new Response(bin, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=604800' } });
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (!env.VIEW_KEY || parts[0] !== env.VIEW_KEY) return new Response('Not found', { status: 404 });

    // 记住自己的网址，推送里的链接会用到
    if ((await env.STATE.get('origin')) !== url.origin) await env.STATE.put('origin', url.origin);
    const base = `/${env.VIEW_KEY}`;
    const text = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    try {
      switch (parts[1]) {
        case undefined: return new Response(await page(env, base), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
        case 'manifest.webmanifest': return new Response(manifest(base), { headers: { 'content-type': 'application/manifest+json' } });
        case 'run': return text(await check(env, { force: url.searchParams.has('force') }));
        case 'test': {
          const ok = await push(env, { title: '🔔 测试通知', body: '能看到这条，说明推送配置成功！点开可以查看作业清单。', url: url.origin + base });
          return text('已发送到：' + ok.join(', '));
        }
        case 'status': {
          const s = (await env.STATE.get('state', 'json')) || {};
          let exp = null; try { exp = tokenInfo(env).exp; } catch {}
          return new Response(JSON.stringify({ channels: channels(env), tokenExpires: exp, lastRun: s.lastRun ? new Date(s.lastRun) : null, lastCounts: s.lastCounts || null }, null, 1), { headers: { 'content-type': 'application/json' } });
        }
        default: return text('Not found', 404);
      }
    } catch (e) {
      return text('出错：' + e.message, 500);
    }
  },
};
