// Остаточне видалення акаунтів, яким минуло 30 днів від запиту (players/{uid}.pendingDelete + deleteScheduledAt).
// Щодня запускає Vercel Cron (розклад у vercel.json). Бібліотек не потребує.
// Змінні середовища Vercel, у код і в браузер вони не потрапляють:
//   FIREBASE_SERVICE_ACCOUNT - увесь вміст JSON-файлу сервісного акаунта Firebase
//   CRON_SECRET              - довгий випадковий рядок; Vercel сам надсилає його разом із запуском
// Перевірка без видалення: та сама адреса з ?dry=1

const crypto = require('crypto');

const PROJECT = 'tanksbattles3d';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = 'https://firestore.googleapis.com/v1/';
const DAY = 86400000, BUDGET = 45000;           // не встигли за один раз - решта наступного дня

// ---------- доступ ----------
const b64 = v => Buffer.from(v).toString('base64url');

async function signIn(account) {
  const now = Math.floor(Date.now() / 1000);
  const body = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  }));
  const sign = crypto.createSign('RSA-SHA256').update(body).sign(account.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + body + '.' + sign
  });
  if (!r.ok) throw new Error('SIGN_IN ' + r.status);
  return (await r.json()).access_token;
}

// ---------- база ----------
class Base {
  constructor(token) { this.token = token; this.removed = 0; }

  async call(url, method = 'GET', body, fine = []) {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      if (r.ok) { const t = await r.text(); return t ? JSON.parse(t) : {}; }
      if (fine.includes(r.status)) return null;
      if (attempt < 3 && (r.status === 429 || r.status >= 500)) { await new Promise(f => setTimeout(f, 300 * 2 ** attempt)); continue; }
      throw new Error(`${method} ${r.status} ${url.replace(API, '').slice(0, 120)}`);
    }
  }

  // усі документи, де поле дорівнює значенню
  async find(parent, collection, field, value) {
    const list = [];
    for (let offset = 0; ; offset += 300) {
      const rows = await this.call(`${API}${parent}:runQuery`, 'POST', {
        structuredQuery: {
          from: [{ collectionId: collection }], limit: 300, offset,
          where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value } }
        }
      });
      const docs = rows.filter(x => x.document).map(x => x.document);
      list.push(...docs);
      if (docs.length < 300) return list;
    }
  }

  async list(path, names = true) {
    const docs = [];
    let page = '';
    do {
      const r = await this.call(`${API}${path}?pageSize=300&showMissing=true${names ? '&mask.fieldPaths=__name__' : ''}${page && '&pageToken=' + encodeURIComponent(page)}`, 'GET', null, [404]);
      if (!r) break;
      docs.push(...(r.documents || []));
      page = r.nextPageToken || '';
    } while (page);
    return docs;
  }

  async collections(path) {
    const ids = [];
    let page = '';
    do {
      const r = await this.call(`${API}${path}:listCollectionIds`, 'POST', { pageSize: 300, ...(page && { pageToken: page }) });
      ids.push(...(r.collectionIds || []));
      page = r.nextPageToken || '';
    } while (page);
    return ids;
  }

  async remove(name) { await this.call(API + name, 'DELETE', null, [404]); this.removed++; }

  // документ з усім, що в ньому вкладено
  async removeTree(name) {
    for (const c of await this.collections(name))
      await each(await this.list(`${name}/${c}`), d => this.removeTree(d.name));
    await this.remove(name);
  }

  async edit(name, fields, updateTime) {
    const mask = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k).join('&');
    const guard = updateTime ? '&currentDocument.updateTime=' + encodeURIComponent(updateTime) : '&currentDocument.exists=true';
    return this.call(`${API}${name}?${mask}${guard}`, 'PATCH', { fields }, [404]);
  }
}

async function each(list, work, width = 10) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, async () => { while (i < list.length) await work(list[i++]); }));
}

const str = v => ({ stringValue: v });
const id = doc => doc.name.split('/').pop();
const text = (doc, f) => (doc.fields && doc.fields[f] && doc.fields[f].stringValue) || '';
const GONE = 'Видалений гравець';

// ---------- один акаунт ----------
// Записи, які зникають повністю
const OWN = [
  ['friend_requests', 'fromUid'], ['friend_requests', 'toUid'], ['squad_invites', 'from'], ['squad_invites', 'to'], ['clan_requests', 'uid'],
  ['bug_reports', 'uid'], ['support_tickets', 'reporterUid'], ['streamer_applications', 'uid'], ['streamer_codes', 'uid'], ['streamer_days', 'uid'],
  ['community_camos', 'authorUid'], ['gallery', 'authorUid'], ['marketplace', 'sellerId'], ['online_sessions', 'uid']
];

// Картинки гравця у сховищі: шлях беремо з адреси у записі
async function removePictures(db, doc) {
  const urls = JSON.stringify(doc.fields || {}).match(/https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^"\\]+/g) || [];
  for (const u of new Set(urls)) {
    const m = u.match(/\/b\/([^/]+)\/o\/([^?]+)/);
    if (m && m[1].startsWith(PROJECT + '.')) await db.call(`https://storage.googleapis.com/storage/v1/b/${m[1]}/o/${m[2]}`, 'DELETE', null, [404]);
  }
}

// Із клану виходить; якщо був головним - передає старшому, останній учасник забирає клан із собою
async function leaveClans(db, uid, player) {
  const clans = new Map((await db.find(ROOT, 'clans', 'leaderId', str(uid))).map(c => [c.name, c]));
  const mine = text(player, 'clanId');
  if (/^[\w-]+$/.test(mine)) {
    const c = await db.call(`${API}${ROOT}/clans/${mine}`, 'GET', null, [404]);
    if (c) clans.set(c.name, c);
  }
  for (const c of clans.values()) {
    const all = (c.fields.members && c.fields.members.arrayValue.values) || [];
    const field = (m, f) => (m.mapValue && m.mapValue.fields && m.mapValue.fields[f]) || {};
    const left = all.filter(m => field(m, 'uid').stringValue !== uid);
    if (left.length === 0) { await db.removeTree(c.name); continue; }
    const officers = ((c.fields.officers && c.fields.officers.arrayValue.values) || []).filter(o => o.stringValue !== uid);
    const change = { members: { arrayValue: { values: left } }, officers: { arrayValue: { values: officers } } };
    if (text(c, 'leaderId') === uid) {
      const level = m => Number(field(m, 'role').integerValue || field(m, 'role').doubleValue || 0);
      const next = left.reduce((a, b) => (level(b) > level(a) ? b : a));
      next.mapValue.fields.role = { integerValue: '3' };
      change.leaderId = str(field(next, 'uid').stringValue);
    }
    await db.edit(c.name, change, c.updateTime);
  }
}

async function erase(db, player, shared) {
  const uid = id(player), me = str(uid), at = p => `${ROOT}/${p}`;
  await leaveClans(db, uid, player);

  // друзі: прибираємо себе й з їхніх списків
  await each(await db.list(at(`players/${uid}/friends`)), f => db.remove(at(`players/${id(f)}/friends/${uid}`)));
  await each(OWN, async ([c, f]) => each(await db.find(ROOT, c, f, me), async d => { await removePictures(db, d); await db.removeTree(d.name); }), 4);

  // чати: усі повідомлення гравця в усіх кімнатах
  await each(shared.chats, async room => each(await db.find(ROOT, room, 'userId', me), d => db.remove(d.name)), 6);

  // форум і коментарі: розмова інших людей лишається, автор стає безіменним
  const blank = { authorUid: str('deleted'), authorNick: str(GONE) };
  await each(await db.find(ROOT, 'forum_posts', 'authorUid', me), d => db.edit(d.name, { ...blank, title: str('[видалено]'), body: str('[видалено]') }));
  await each(shared.posts, async p => each(await db.find(p.name, 'replies', 'authorUid', me), d => db.edit(d.name, { ...blank, text: str('[видалено]') })));
  await each(shared.news, async n => each(await db.find(n.name, 'comments', 'authorUid', me), d => db.remove(d.name)));

  // рядки в таблицях, турнірах і чужих розіграшах
  await each(shared.boards, b => db.remove(`${b.name}/players/${uid}`));
  await each(shared.seasons, s => db.remove(`${s.name}/records/${uid}`));
  await each(shared.tournaments, t => db.remove(`${t.name}/participants/${uid}`));
  await each(shared.codes, c => db.remove(`${c.name}/users/${uid}`));
  await each(await db.find(ROOT, 'press_codes', 'usedBy', me), d => db.edit(d.name, { usedNick: str('') }));

  for (const c of ['inventory', 'mail', 'achievements', 'squads', 'online_sessions', 'ledgers', 'chat_rate']) await db.removeTree(at(`${c}/${uid}`));

  // вхід, а профіль останнім: якщо щось обірветься раніше, завтра почнемо з того ж акаунта
  await db.call(`https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:delete`, 'POST', { localId: uid }, [404])
    .catch(e => { if (!/ 400 /.test(e.message)) throw e; });          // 400: входу вже немає
  await db.removeTree(player.name);
}

// Коли видаляти: лише за чинною заявкою, якій справді минув строк
function due(player) {
  const f = player.fields || {}, time = k => Date.parse((f[k] && f[k].timestampValue) || '');
  if (!f.pendingDelete || f.pendingDelete.booleanValue !== true) return NaN;
  const planned = time('deleteScheduledAt'), asked = time('deleteRequestedAt');
  return isNaN(planned) ? asked + 30 * DAY : planned;
}

async function run(db, dry) {
  const started = Date.now();
  const waiting = await db.find(ROOT, 'players', 'pendingDelete', { booleanValue: true });
  // команду гри автоматично не чіпаємо: спершу адмін має зняти роль
  const ready = waiting.filter(p => due(p) <= Date.now() && !['admin', 'moderator'].includes(text(p, 'role')));
  const report = { waiting: waiting.length, ready: ready.length, erased: 0, failed: 0 };
  if (dry || ready.length === 0) return report;

  const names = c => db.list(`${ROOT}/${c}`);
  const shared = {
    chats: (await db.collections(ROOT)).filter(c => c.startsWith('chat_') && c !== 'chat_dm'),
    boards: await names('boards'), seasons: await names('seasons'), tournaments: await names('tournaments'),
    codes: await names('streamer_codes'), posts: await names('forum_posts'), news: await names('news')
  };
  for (const p of ready) {
    if (Date.now() - started > BUDGET) break;
    try {
      // гравець міг передумати просто зараз
      const now = await db.call(API + p.name, 'GET', null, [404]);
      if (!now || !(due(now) <= Date.now())) continue;
      await erase(db, now, shared);
      report.erased++;
    } catch (e) { report.failed++; console.error('Акаунт не видалено до кінця, повторимо завтра:', e.message); }
  }
  report.left = ready.length - report.erased;
  return report;
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !process.env.FIREBASE_SERVICE_ACCOUNT) { console.error('Не задано CRON_SECRET або FIREBASE_SERVICE_ACCOUNT'); return res.status(503).json({ error: 'NOT_CONFIGURED' }); }
  const got = Buffer.from(String(req.headers.authorization || '')), want = Buffer.from('Bearer ' + secret);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return res.status(401).json({ error: 'UNAUTHORIZED' });
  try {
    const report = await run(new Base(await signIn(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))), req.query && req.query.dry === '1');
    console.log('Видалення акаунтів:', JSON.stringify(report));
    return res.status(report.failed ? 500 : 200).json(report);
  } catch (e) {
    console.error('Видалення акаунтів:', e.message);
    return res.status(500).json({ error: 'FAILED' });
  }
};
module.exports.config = { maxDuration: 60 };
