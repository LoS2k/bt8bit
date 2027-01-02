// Дві речі для гри: посвідчення гравця для онлайн-бою та збір збоїв із телефонів.
// Змінні середовища Vercel ті самі: FIREBASE_SERVICE_ACCOUNT, WAR_KEY; для сповіщень про збої TG_BOT_TOKEN і TG_CHAT_ID.
// POST {do:'pass', mask}       гравець просить посвідчення на 15 хвилин, заголовок Authorization: Bearer <вхід гравця>
// POST {do:'check', ticket}    сервер гри перевіряє посвідчення, заголовок x-war-key. Порожнє посвідчення - перевірка, чи працює сайт
// POST {do:'result', rows}    сервер гри записує справжні підсумки онлайн-бою: players/{uid}.online, заголовок x-war-key
// POST {do:'crash', ...}       телефон надсилає збій; однакові збої складаються в один запис
// Нік, клан, пріоритет і бан беруться з бази, а не з телефона.

const crypto = require('crypto');

const PROJECT = 'tanksbattles3d';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = 'https://firestore.googleapis.com/v1/';
const LIFE = 15 * 60000, ID = /^[\w-]{1,128}$/;
const CRASH_IP = 20, CRASH_ALL = 600;           // збоїв за годину: з однієї адреси й загалом на один «теплий» сервер

const b64 = v => Buffer.from(v).toString('base64url');
let pass = { token: '', until: 0 };
async function signIn() {
  if (pass.until > Date.now() + 60000) return pass.token;
  const account = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT), now = Math.floor(Date.now() / 1000);
  const body = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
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
const read = path => call(API + ROOT + '/' + path, 'GET', null, [404]);

let certs = { list: {}, until: 0 };
async function who(req) {
  const [h, p, sign] = String(req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!sign) return null;
  if (certs.until < Date.now()) certs = { list: await (await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com')).json(), until: Date.now() + 3600000 };
  try {
    const head = JSON.parse(Buffer.from(h, 'base64url')), c = JSON.parse(Buffer.from(p, 'base64url')), now = Date.now() / 1000;
    if (head.alg !== 'RS256' || !certs.list[head.kid]) return null;
    if (!crypto.createVerify('RSA-SHA256').update(h + '.' + p).verify(certs.list[head.kid], sign, 'base64url')) return null;
    return c.aud === PROJECT && c.iss === 'https://securetoken.google.com/' + PROJECT && c.exp > now && c.sub ? c.sub : null;
  } catch { return null; }
}
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return y.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };
const str = (d, f) => (d && d.fields && d.fields[f] && d.fields[f].stringValue) || '';
const yes = (d, f) => !!(d && d.fields && d.fields[f] && d.fields[f].booleanValue);
function when(d, f) {                                           // мілісекунди: у базі буває і мітка часу, і число
  const v = d && d.fields && d.fields[f];
  if (!v) return 0;
  if (v.timestampValue) return Date.parse(v.timestampValue);
  const n = Number(v.integerValue || v.doubleValue || 0);
  return n > 0 && n < 1e11 ? n * 1000 : n;
}

// ---------- посвідчення ----------
// Нічого не пишемо в базу: посвідчення підписане ключем сервера. uid.час.маска.підпис
const mac = text => crypto.createHmac('sha256', String(process.env.WAR_KEY)).update('pass:' + text).digest('base64url').slice(0, 12);
function issue(uid, mask, now) {
  const text = `${uid}.${Math.floor((now + LIFE) / 1000).toString(36)}.${mask ? 1 : 0}`;
  return text + '.' + mac(text);
}
function open(ticket, now) {
  const p = String(ticket || '').split('.');
  if (p.length !== 4 || !ID.test(p[0]) || !same(p[3], mac(p.slice(0, 3).join('.')))) return null;
  return parseInt(p[1], 36) * 1000 > now ? { uid: p[0], mask: p[2] === '1' } : null;
}
async function person(t, now) {
  const p = await read('players/' + t.uid);
  if (!p) return { error: 'NO_PLAYER' };
  const until = when(p, 'banUntil');
  if (yes(p, 'banned') && (!until || until > now)) return { error: 'BANNED' };
  const clanId = str(p, 'clanId'), clan = ID.test(clanId) ? await read('clans/' + clanId) : null;
  const members = (clan && clan.fields.members && clan.fields.members.arrayValue && clan.fields.members.arrayValue.values) || [];
  const mine = members.some(m => (m.stringValue || (m.mapValue && m.mapValue.fields && m.mapValue.fields.uid && m.mapValue.fields.uid.stringValue)) === t.uid);
  return { uid: t.uid, nick: str(p, 'nickname').slice(0, 24), mask: t.mask, hero: yes(p, 'hero'), clan: mine ? clanId : '', tag: mine ? str(clan, 'tag').slice(0, 6) : '' };
}

// ---------- підсумки бою від сервера ----------
// Ці числа телефон підробити не може. Рядок: uid, win, dmg, kills
async function result(rows, now) {
  const good = (Array.isArray(rows) ? rows : []).filter(r => r && ID.test(r.uid || '') && Number.isInteger(r.dmg) && Number.isInteger(r.kills) && r.dmg >= 0 && r.kills >= 0).slice(0, 30);
  const int = n => ({ integerValue: String(n) });
  let saved = 0;
  for (const r of good) {                                   // окремо: видалений акаунт не повинен зіпсувати запис решті
    const add = { battles: 1, wins: r.win === true ? 1 : 0, damage: Math.min(r.dmg, 50000), kills: Math.min(r.kills, 30) };
    await call(API + ROOT + ':commit', 'POST', { writes: [{ transform: { document: `${ROOT}/players/${r.uid}`, fieldTransforms: Object.entries(add).map(([k, v]) => ({ fieldPath: 'online.' + k, increment: int(v) })) }, currentDocument: { exists: true } }] })
      .then(() => saved++, e => console.error('Підсумок не записано', r.uid, e.message));
  }
  return { ok: true, saved };
}

// ---------- збої ----------
let ips = new Map(), total = 0, hour = 0;
function allowed(ip, now) {
  if (now - hour > 3600000) { ips = new Map(); total = 0; hour = now; }
  const n = (ips.get(ip) || 0) + 1;
  ips.set(ip, n);
  return n <= CRASH_IP && ++total <= CRASH_ALL;
}
const cut = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').slice(0, n);
async function crash(b, now) {
  const text = cut(b.text, 300), stack = cut(b.stack, 1500);
  if (!text) return { error: 'BAD' };
  const version = cut(b.version, 20);
  const id = crypto.createHash('sha1').update(version + '|' + text.replace(/\d+/g, '#') + '|' + stack.split('\n').slice(0, 3).join('|').replace(/\d+/g, '#')).digest('hex').slice(0, 20);
  const name = `${ROOT}/crashes/${id}`, known = await read('crashes/' + id);
  const fields = { text, stack, version, scene: cut(b.scene, 60), phone: cut(b.phone, 80), system: cut(b.system, 80) };
  await call(API + ROOT + ':commit', 'POST', { writes: [
    { update: { name, fields: { ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])), last: { timestampValue: new Date(now).toISOString() } } },
      updateMask: { fieldPaths: [...Object.keys(fields), 'last'] },
      updateTransforms: [{ fieldPath: 'count', increment: { integerValue: '1' } }] }] });
  if (!known && process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID)
    await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: process.env.TG_CHAT_ID, text: `Новий збій у грі ${version}\n${text}\n${stack.split('\n').slice(0, 4).join('\n')}\n${fields.phone}, ${fields.system}, сцена ${fields.scene}`.slice(0, 1500) }) }).catch(() => {});
  return { ok: true };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD' });
  if (!process.env.FIREBASE_SERVICE_ACCOUNT || !process.env.WAR_KEY) return res.status(503).json({ error: 'NOT_CONFIGURED' });
  const now = Date.now();
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    if (b.do === 'check' || b.do === 'result') {
      if (!same(req.headers['x-war-key'], process.env.WAR_KEY)) return res.status(401).json({ error: 'UNAUTHORIZED' });
      if (b.do === 'result') return res.status(200).json(await result(b.rows, now));
      if (!b.ticket) return res.status(200).json({ ok: true });
      const t = open(b.ticket, now);
      return res.status(200).json(t ? await person(t, now) : { error: 'BAD_TICKET' });
    }
    if (b.do === 'crash') {
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      return allowed(ip, now) ? res.status(200).json(await crash(b, now)) : res.status(429).json({ error: 'LATER' });
    }
    if (b.do === 'pass') {
      const uid = await who(req);
      return uid ? res.status(200).json({ ticket: issue(uid, b.mask === true, now), life: LIFE / 1000 }) : res.status(401).json({ error: 'SIGN_IN' });
    }
    return res.status(400).json({ error: 'BAD' });
  } catch (e) {
    console.error('Гра:', e.message);
    return res.status(500).json({ error: 'FAILED' });
  }
};
module.exports.config = { maxDuration: 15 };
