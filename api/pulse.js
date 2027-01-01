// Лічильник відвідувань і сторож реєстрацій.
// Раніше лічильник писав у базу прямо з браузера, тож база мала бути відкрита для всіх. Тепер пише лише сервер.
// Змінні середовища Vercel: FIREBASE_SERVICE_ACCOUNT (той самий, що для erase-accounts), TG_BOT_TOKEN і TG_CHAT_ID (ті самі, що для підтримки)
// Необов'язкова: ALERT_ACCOUNTS - скільки нових акаунтів за годину вважати підозрілим (без неї 20)

const crypto = require('crypto');

const PROJECT = 'tanksbattles3d';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = 'https://firestore.googleapis.com/v1/';
const HOUR = 3600000, EVERY = 10 * 60000, QUIET = 3 * HOUR;
const PER_IP = 30;                              // більше відвідувань з однієї адреси за годину не рахуємо

const b64 = v => Buffer.from(v).toString('base64url');
let pass = { token: '', until: 0 };
async function signIn() {
  if (pass.until > Date.now() + 60000) return pass.token;
  const account = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT), now = Math.floor(Date.now() / 1000);
  const body = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sign = crypto.createSign('RSA-SHA256').update(body).sign(account.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + body + '.' + sign });
  if (!r.ok) throw new Error('SIGN_IN ' + r.status);
  pass = { token: (await r.json()).access_token, until: Date.now() + 3500000 };
  return pass.token;
}
async function call(url, method = 'GET', body, fine = []) {
  const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + await signIn(), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  if (r.ok) return r.json();
  if (fine.includes(r.status)) return null;
  throw new Error(`${method} ${r.status}`);
}

// ---------- відвідування ----------
// Пам'ять живе, поки сервер «теплий»: цього досить, щоб накрутка з однієї адреси не забивала базу
let seen = new Map(), seenAt = 0;
function allowed(ip, now) {
  if (now - seenAt > HOUR || seen.size > 20000) { seen = new Map(); seenAt = now; }
  const n = (seen.get(ip) || 0) + 1;
  seen.set(ip, n);
  return n <= PER_IP;
}
function visit(ever, today, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  const plus = names => names.map(n => ({ fieldPath: n, increment: { integerValue: '1' } }));
  return call(API + ROOT + ':commit', 'POST', { writes: [
    { transform: { document: ROOT + '/siteStats/main', fieldTransforms: plus(['totalVisits', ...(ever ? ['uniqueVisitors'] : [])]) } },
    { update: { name: `${ROOT}/siteStats/daily_${day}`, fields: { date: { stringValue: day } } }, updateMask: { fieldPaths: ['date'] }, updateTransforms: plus(['visits', ...(today ? ['uniqueToday'] : [])]) }
  ] });
}

// ---------- сторож ----------
// Найбільше акаунтів, що з'явилися впродовж однієї години
function burst(times) {
  const t = [...times].sort((a, b) => a - b);
  let best = { count: 0, from: 0, to: 0 };
  for (let i = 0, j = 0; j < t.length; j++) {
    while (t[j] - t[i] >= HOUR) i++;
    if (j - i + 1 > best.count) best = { count: j - i + 1, from: t[i], to: t[j] };
  }
  return best;
}
let checked = 0;
async function watch(now) {
  if (now - checked < EVERY) return;
  checked = now;
  const path = API + ROOT + '/watch/accounts', doc = await call(path, 'GET', null, [404]);
  const num = k => Number(doc && doc.fields && doc.fields[k] && doc.fields[k].integerValue || 0);
  if (now - num('checked') < EVERY) return;
  const since = Math.max(num('reported'), now - 24 * HOUR);           // дивимось і назад: вночі сайт могли не відкривати
  const list = await call(`https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`, 'POST', { returnUserInfo: true, limit: '500', sortBy: 'CREATED_AT', order: 'DESC' });
  const b = burst((list.userInfo || []).map(u => Number(u.createdAt)).filter(t => t > since));
  const limit = Number(process.env.ALERT_ACCOUNTS) || 20;
  const alarm = b.count >= limit && now - num('alerted') > QUIET;
  // спершу запис, потім лист: два сервери водночас не надішлють двічі
  const fields = { checked: now, alerted: alarm ? now : num('alerted'), reported: alarm ? b.to : num('reported') };
  const saved = await call(path + (doc ? '?currentDocument.updateTime=' + encodeURIComponent(doc.updateTime) : '?currentDocument.exists=false'), 'PATCH',
    { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { integerValue: String(v) }])) }, [400, 409, 412]);
  if (!alarm || !saved) return;
  const time = t => new Date(t).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const text = `⚠️ Незвично багато реєстрацій: ${b.count}${b.count >= 500 ? ' або більше' : ''} за годину (${time(b.from)} - ${time(b.to)}).\n\nЯкщо це не реклама й не стрім, переглянь Firebase → Authentication → Users. Під час атаки на сайт: Vercel → Firewall → Attack Mode.`;
  const bot = process.env.TG_BOT_TOKEN, chat = process.env.TG_CHAT_ID;
  if (!bot || !chat) { console.error('Не задано TG_BOT_TOKEN або TG_CHAT_ID.', b.count, 'реєстрацій за годину'); return; }
  const r = await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text }) });
  if (!r.ok) console.error('Telegram', r.status);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD' });
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return res.status(503).json({ error: 'NOT_CONFIGURED' });
  const now = Date.now(), ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (!allowed(ip, now)) return res.status(429).json({ error: 'WAIT' });
  const b = (typeof req.body === 'object' && req.body) || {};
  const done = await Promise.allSettled([visit(b.ever === true, b.today === true, now), watch(now)]);
  for (const d of done) if (d.status === 'rejected') console.error('pulse:', String(d.reason && d.reason.message).slice(0, 80));
  return res.status(200).json({ ok: done[0].status === 'fulfilled' });
};
module.exports.config = { maxDuration: 20 };
module.exports.burst = burst;
