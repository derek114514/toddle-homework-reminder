import { t } from './i18n.js';

// 推送渠道：配置了哪个就发哪个，可以同时配置多个
//   BARK_KEY        iPhone · Bark
//   NTFY_TOPIC      安卓 / iPhone · ntfy
//   SERVERCHAN_KEY  微信 · Server酱（免费版每天 5 条）
//   PUSHPLUS_TOKEN  微信 · PushPlus（需实名认证）

export function channels(env) {
  return [
    env.BARK_KEY && 'bark',
    env.NTFY_TOPIC && 'ntfy',
    env.SERVERCHAN_KEY && 'serverchan',
    env.PUSHPLUS_TOKEN && 'pushplus',
  ].filter(Boolean);
}

/**
 * @param {object} msg { title, body, url?, urgent? }
 * 任一渠道成功就算成功；全部失败才抛错（下次检查会重试）。
 */
export async function push(env, msg) {
  const list = channels(env);
  if (!list.length) throw new Error('没有配置任何推送渠道');
  if (env.DRY) { console.log(`----- 推送(DRY → ${list.join(',')}) -----\n${msg.title}\n${msg.body}`); return list; }

  const results = await Promise.allSettled(list.map((ch) => SENDERS[ch](env, msg)));
  const ok = [], errors = [];
  results.forEach((r, i) => (r.status === 'fulfilled' ? ok : errors).push(r.status === 'fulfilled' ? list[i] : `${list[i]}: ${r.reason.message}`));
  if (errors.length) console.warn('部分推送失败：' + errors.join(' | '));
  if (!ok.length) throw new Error('推送全部失败：' + errors.join(' | '));
  console.log(`已推送(${ok.join(',')})：${msg.title}`);
  return ok;
}

async function post(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { res, text, json };
}

const SENDERS = {
  async bark(env, m) {
    const server = (env.BARK_SERVER || 'https://api.day.app').replace(/\/$/, '');
    const { res, text, json } = await post(`${server}/push`, {
      device_key: env.BARK_KEY,
      title: m.title,
      body: m.body,
      group: t(env).barkGroup,
      url: m.url,
      level: m.urgent ? 'timeSensitive' : 'active',
      sound: m.urgent ? 'multiwayinvitation' : undefined,
      isArchive: 1,
    });
    if (!res.ok || (json && json.code !== 200)) throw new Error(`${res.status} ${text.slice(0, 150)}`);
  },

  async ntfy(env, m) {
    const server = (env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/$/, '');
    const { res, text } = await post(server, {
      topic: env.NTFY_TOPIC,
      title: m.title,
      message: m.body,
      click: m.url,
      priority: m.urgent ? 4 : 3,
      tags: ['books'],
    });
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 150)}`);
  },

  async serverchan(env, m) {
    const key = env.SERVERCHAN_KEY;
    const sct3 = /^sctp(\d+)t/i.exec(key);
    const url = sct3 ? `https://${sct3[1]}.push.ft07.com/send/${key}.send` : `https://sctapi.ftqq.com/${key}.send`;
    const desp = m.body.replace(/\n/g, '\n\n') + (m.url ? `\n\n[${t(env).viewAll}](${m.url})` : '');
    const { res, text, json } = await post(url, { title: m.title.slice(0, 32), desp });
    if (!res.ok || !json || json.code !== 0) throw new Error(`${res.status} ${text.slice(0, 150)}`);
  },

  async pushplus(env, m) {
    const content = m.body.replace(/\n/g, '\n\n') + (m.url ? `\n\n[${t(env).viewAll}](${m.url})` : '');
    const { res, text, json } = await post('https://www.pushplus.plus/send', {
      token: env.PUSHPLUS_TOKEN, title: m.title, content, template: 'markdown',
    });
    if (!res.ok || !json || json.code !== 200) throw new Error(`${res.status} ${text.slice(0, 150)}`);
  },
};
