// Toddle 作业提醒 —— Cloudflare Worker
// 每 10 分钟由 Cloudflare 定时触发：读取 Toddle 作业 → 新作业 / 快截止 / 刚逾期 / 每日清单 → 推送到手机。
//
// Secrets：TODDLE_TOKEN、VIEW_KEY，以及至少一个推送渠道（见 push.js）
// KV：STATE

import { TASKS_QUERY, COURSES_QUERY } from './queries.js';
import { push, channels } from './push.js';
import { ICON_PNG_BASE64 } from './icon.js';
import { t } from './i18n.js';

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
class LoginExpired extends Error { constructor(T, why = '') { super(T.loginExpired + (why ? ': ' + why : '')); } }

function tokenInfo(env) {
  const T = t(env);
  const raw = String(env.TODDLE_TOKEN || '').replace(/^Bearer\s+/i, '').trim();
  if (!raw) throw new LoginExpired(T, T.noToken);
  let payload;
  try { payload = JSON.parse(atob(raw.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { throw new LoginExpired(T, T.badToken); }
  if (payload.exp && payload.exp * 1000 < Date.now()) throw new LoginExpired(T, T.tokenExpired);
  return {
    auth: 'Bearer ' + raw,
    userId: payload.id,
    userType: String(payload.ut || 'student').toUpperCase(),
    api: `https://${payload.region || 'eu-west-1'}-production-apis.toddleapp.com/graphql`,
    exp: payload.exp ? new Date(payload.exp * 1000) : null,
    T,
  };
}

async function gql(tk, query, variables) {
  const res = await fetch(tk.api, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: '*/*', authorization: tk.auth, 'x-tod-source': 'WEB', 'x-tod-lang': 'en' },
    body: JSON.stringify([{ ...query, variables }]),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new LoginExpired(tk.T);
  if (!res.ok) throw new Error(`Toddle API ${res.status}: ${text.slice(0, 200)}`);
  const j = [].concat(JSON.parse(text))[0];
  if (j.errors) {
    if (/unauth|forbidden|token|session expired/i.test(JSON.stringify(j.errors))) throw new LoginExpired(tk.T);
    throw new Error('Toddle API error: ' + JSON.stringify(j.errors).slice(0, 300));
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
      if (!tasks) throw new Error('Unexpected Toddle API response');
      tasks.edges.forEach((e) => { const it = normalize(e, status, tk.T); if (it) result[status].push(it); });
      if (!tasks.pageInfo.hasNextPage) break;
      after = tasks.pageInfo.endCursor;
    }
  }));
  return result;
}

function normalize(edge, list, T) {
  const it = edge.item || {};
  if (it.assignment) {
    const a = it.assignment, ct = a.content || {};
    return {
      id: it.id, list,
      title: (ct.title && ct.title.value) || ct.label || a.label || T.untitled,
      course: (a.course && a.course.title) || '',
      due: a.deadline || null,
      published: (a.state && a.state.publishedAt) || null,
    };
  }
  if (it.deadline) {
    const pg = (it.project && it.project.projectGroup) || {};
    return { id: it.id, list, title: it.deadline.title || T.projectDeadline, course: pg.name || '', due: it.deadline.deadlineDate || null, published: null };
  }
  if (it.task) return { id: it.id, list, title: it.task.title || T.task, course: '', due: it.task.dueOn || null, published: null };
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

function fmtDue(dueStr, now, tz, T) {
  const due = new Date(dueStr), L = local(due, tz), N = local(now, tz);
  const hm = `${String(L.h).padStart(2, '0')}:${L.min}`;
  const dd = dayNo(L) - dayNo(N);
  const when = (dd === 0 ? T.today : dd === 1 ? T.tomorrow : dd === -1 ? T.yesterday : T.date(L.m, L.d, L.dow)) + ' ' + hm;
  const h = (due - now) / HOUR;
  if (h < 0) return T.due(when) + T.paren(-h < 24 ? T.overdueHours(Math.ceil(-h)) : T.overdueDays(Math.floor(-h / 24)));
  if (h < 24) return T.due(when) + T.paren(h < 1 ? T.leftMinutes(Math.max(1, Math.round(h * 60))) : T.leftHours(Math.floor(h)));
  return T.due(when);
}

const byDue = (a, b) => (!a.due && !b.due ? 0 : !a.due ? 1 : !b.due ? -1 : new Date(a.due) - new Date(b.due));
const shortCourse = (s) => (s || '').replace(/\s+\d+(\/\d+)?$/, '');
const line = (it, now, tz, T) => `• [${shortCourse(it.course)}] ${it.title} — ${it.due ? fmtDue(it.due, now, tz, T) : T.noDue}`;

// ============================== 主逻辑 ==============================
const emptyState = () => ({ seen: {}, reminded: {}, overdue: {}, digests: {} });

async function pageUrl(env) {
  const origin = await env.STATE.get('origin');
  return origin && env.VIEW_KEY ? `${origin}/${env.VIEW_KEY}` : TODDLE_WEB;
}

async function check(env, { force = false } = {}) {
  const c = conf(env);
  const T = t(env);
  const now = new Date();
  const L = local(now, c.tz);
  const quiet = c.quietStart === c.quietEnd ? false
    : c.quietStart < c.quietEnd ? L.h >= c.quietStart && L.h < c.quietEnd : L.h >= c.quietStart || L.h < c.quietEnd;
  if (quiet && !force) return T.quiet;

  const url = await pageUrl(env);
  let state = await env.STATE.get('state', 'json');
  let lists;
  try {
    lists = await fetchToddle(env, c);
  } catch (e) {
    if (e instanceof LoginExpired) {
      state = state || emptyState();
      if (!state.loginAlertAt || now - state.loginAlertAt > 24 * HOUR) {
        await push(env, { title: T.loginExpiredTitle, body: T.loginExpiredBody(e.message), urgent: true });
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
  if (!first && freshNotify.length) events.push({ tag: T.tagNew, items: freshNotify.sort(byDue) });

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
  if (soon.length) events.push({ tag: T.tagSoon, items: soon.sort(byDue) });

  // 3) 刚逾期
  const newOver = lists.OVERDUE.filter((it) => !state.overdue[it.id]);
  newOver.forEach((it) => { state.overdue[it.id] = +now; });
  if (!first && newOver.length) events.push({ tag: T.tagOverdue, items: newOver.sort(byDue) });

  // 同一次检查的提醒合成一条发（省推送条数）
  const sent = [];
  if (events.length) {
    const total = events.reduce((n, e) => n + e.items.length, 0);
    const title = total === 1 ? T.oneEvent(events[0].tag, events[0].items[0].title) : events.map((e) => T.countEvent(e.tag, e.items.length)).join(' · ');
    const body = events.map((e) => e.tag + '\n' + e.items.map((it) => line(it, now, c.tz, T)).join('\n')).join('\n\n');
    await push(env, { title, body, url, urgent: true });
    sent.push(title);
  }

  // 4) 每日清单
  const dueDigest = c.digestHours.find((h) => L.h >= h && L.h < h + 3 && state.digests[h] !== L.dayKey);
  if (first || dueDigest !== undefined) {
    const d = digest(lists, now, c.tz, T);
    await push(env, { title: d.title, body: (first ? T.firstRun + '\n\n' : '') + d.body, url, urgent: d.g.over.length + d.g.d1.length > 0 });
    c.digestHours.forEach((h) => { if (L.h >= h) state.digests[h] = L.dayKey; });
    sent.push(d.title);
  }

  const old = +now - 120 * 24 * HOUR;
  for (const k of ['seen', 'reminded', 'overdue']) for (const [id, t] of Object.entries(state[k])) if (t < old) delete state[k][id];
  state.lastRun = +now;
  state.lastCounts = { UPCOMING: lists.UPCOMING.length, OVERDUE: lists.OVERDUE.length, NODUE: lists.NODUE.length, NOT_SUBMITTED: lists.NOT_SUBMITTED.length };
  await env.STATE.put('state', JSON.stringify(state));
  return T.runResult(lists.courses, JSON.stringify(state.lastCounts), sent.join(' / '));
}

function digest(lists, now, tz, T) {
  const todo = allItems(lists, ['OVERDUE', 'UPCOMING', 'NODUE']).sort(byDue);
  const g = { over: [], d1: [], d7: [], later: [], nodue: [] };
  todo.forEach((it) => {
    if (!it.due) return g.nodue.push(it);
    const h = (new Date(it.due) - now) / HOUR;
    (h < 0 ? g.over : h <= 24 ? g.d1 : h <= 168 ? g.d7 : g.later).push(it);
  });
  const notSub = lists.NOT_SUBMITTED.filter((it) => !todo.some((t) => t.id === it.id)).sort(byDue);
  const f = (it) => line(it, now, tz, T);
  const parts = [];
  if (g.over.length) parts.push(T.secOverdue + '\n' + g.over.map(f).join('\n'));
  if (g.d1.length) parts.push(T.sec24h + '\n' + g.d1.map(f).join('\n'));
  if (g.d7.length) parts.push(T.sec7d + '\n' + g.d7.map(f).join('\n'));
  if (g.later.length) parts.push(T.secLater + '\n' + g.later.map(f).join('\n'));
  if (g.nodue.length) parts.push(T.secNoDue + '\n' + g.nodue.map(f).join('\n'));
  if (notSub.length) parts.push(T.secNotSubmitted + '\n' + notSub.map(f).join('\n'));
  const title = !todo.length && !notSub.length ? T.allDone : T.digestTitle(todo.length, g.over.length);
  return { title, body: parts.join('\n\n') || T.allDoneBody, g, notSub, todo };
}

// ============================== 网页（适配 iPhone / 安卓，可添加到主屏幕） ==============================
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));

async function page(env, base) {
  const c = conf(env);
  const T = t(env);
  const now = new Date();
  let body;
  try {
    const lists = await fetchToddle(env, c);
    const d = digest(lists, now, c.tz, T);
    const sec = (name, arr, cls) => !arr.length ? '' : `<section><h2>${name}<span>${arr.length}</span></h2>` + arr.map((it) => `
      <div class="card ${cls}"><div class="t">${esc(it.title)}</div>
      <div class="m"><span class="course">${esc(shortCourse(it.course))}</span><span>${esc(it.due ? fmtDue(it.due, now, c.tz, T) : T.noDue)}</span></div></div>`).join('') + '</section>';
    const L = local(now, c.tz);
    body = `<header><h1>${esc(d.title)}</h1>
      <div class="sub">${T.updated(`${L.m}/${L.d} ${String(L.h).padStart(2, '0')}:${L.min}`)} <a href="" class="btn">${T.refresh}</a> <a href="${TODDLE_WEB}" class="btn">${T.openToddle}</a></div></header>
      ${d.todo.length + d.notSub.length ? '' : `<p class="empty">${T.allDoneShort}</p>`}
      ${sec(T.secOverdue, d.g.over, 'over')}${sec(T.sec24h, d.g.d1, 'soon')}${sec(T.sec7d, d.g.d7, 'week')}
      ${sec(T.secLater, d.g.later, '')}${sec(T.secNoDue, d.g.nodue, '')}${sec(T.secNotSubmittedShort, d.notSub, 'muted')}`;
  } catch (e) {
    body = `<header><h1>${e instanceof LoginExpired ? T.loginExpiredTitle : T.loadFailed}</h1></header><p class="empty">${esc(e.message)}</p>`;
  }
  return `<!doctype html><html lang="${T.htmlLang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${T.pageTitle}</title>
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${T.appShort}">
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

function manifest(base, T) {
  return JSON.stringify({
    name: T.appName, short_name: T.appShort, start_url: base, scope: base, display: 'standalone',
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
        case 'manifest.webmanifest': return new Response(manifest(base, t(env)), { headers: { 'content-type': 'application/manifest+json' } });
        case 'run': return text(await check(env, { force: url.searchParams.has('force') }));
        case 'test': {
          const T = t(env);
          const ok = await push(env, { title: T.testTitle, body: T.testBody, url: url.origin + base });
          return text(T.testSent + ok.join(', '));
        }
        case 'status': {
          const s = (await env.STATE.get('state', 'json')) || {};
          let exp = null; try { exp = tokenInfo(env).exp; } catch {}
          return new Response(JSON.stringify({ channels: channels(env), tokenExpires: exp, lastRun: s.lastRun ? new Date(s.lastRun) : null, lastCounts: s.lastCounts || null }, null, 1), { headers: { 'content-type': 'application/json' } });
        }
        default: return text('Not found', 404);
      }
    } catch (e) {
      return text('Error: ' + e.message, 500);
    }
  },
};

// 测试用 / for tests
export const _test = { fmtDue, digest };
