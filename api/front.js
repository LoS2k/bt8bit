// Глобальна мапа кланів: сезони, ігрові дні, очки, власник країни, дохід у казну клану й роздача гравцям.
// Рахує лише сервер. Гра й сайт тільки читають стан, а результати боїв надсилає сервер гри.
// Змінні середовища Vercel (у код і в браузер вони не потрапляють):
//   FIREBASE_SERVICE_ACCOUNT - той самий, що й для erase-accounts
//   CRON_SECRET              - той самий
//   WAR_KEY                  - довгий випадковий рядок; такий самий лежить у файлі WAR_KEY.txt поруч із сервером гри
// GET  /api/front             стан мапи для всіх
// GET  /api/front?do=daily    щоденний підсумок (Vercel Cron)
// POST /api/front {do:'battle'} результат бою від сервера гри, заголовок x-war-key
// POST /api/front {do:'cup'|'join'} недільний турнір 1×1: чи записаний гравець, запис; заголовок Authorization
// POST /api/front {do:'vault'|'give'} казна клану, заголовок Authorization: Bearer <вхід гравця>

const crypto = require('crypto');

const PROJECT = 'tanksbattles3d', ZONE = 'Europe/Kyiv';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = 'https://firestore.googleapis.com/v1/';
const OPEN = 19, CLOSE = 21, GRACE = 15 * 60000;          // ігрове вікно за Києвом; бій, що почався у вікні, ще зарахуємо
const CUP = { from: 18, to: 20, end: 22 };                 // турнір 1×1 щонеділі: запис, початок і кінець боїв
const WIN = 3, DRAW = 1, LOSS = 1, BOT_WIN = 1, BOT_CAP = 5, PAIR_CAP = 6;
const LIMIT = { coins: 20000, gold: 100, metal: 600, oil: 5 };      // найбільше одному гравцю на тиждень
const KINDS = Object.keys(LIMIT);
const DUEL_PRIZE = [{ coins: 6000, gold: 50 }, { coins: 4000, gold: 30 }, { coins: 2500, gold: 15 }];

// Країни в порядку сезонів. at: стовпчик і ряд на шестикутній мапі. Дохід - за добу
const COUNTRIES = [
  { id: 'ua', uk: 'Україна', en: 'Ukraine', at: [5, 2], income: { coins: 6000, metal: 250, oil: 2 } },
  { id: 'pl', uk: 'Польща', en: 'Poland', at: [4, 2], income: { coins: 9000, metal: 200 } },
  { id: 'cz', uk: 'Чехія', en: 'Czechia', at: [3, 3], income: { coins: 4000, metal: 450 } },
  { id: 'ro', uk: 'Румунія', en: 'Romania', at: [5, 3], income: { coins: 3000, oil: 4 } },
  { id: 'de', uk: 'Німеччина', en: 'Germany', at: [3, 2], income: { coins: 7000, metal: 350 } },
  { id: 'sk', uk: 'Словаччина', en: 'Slovakia', at: [4, 3], income: { coins: 5000, metal: 350 } },
  { id: 'lv', uk: 'Латвія', en: 'Latvia', at: [5, 1], income: { coins: 8000, gold: 20 } },
  { id: 'fr', uk: 'Франція', en: 'France', at: [2, 3], income: { coins: 6000, gold: 50 } },
  { id: 'gb', uk: 'Велика Британія', en: 'United Kingdom', at: [1, 1], income: { coins: 5000, gold: 30, oil: 2 } },
  { id: 'se', uk: 'Швеція', en: 'Sweden', at: [4, 0], income: { coins: 4000, metal: 500 } },
  { id: 'it', uk: 'Італія', en: 'Italy', at: [3, 4], income: { coins: 8000, gold: 25 } },
  { id: 'es', uk: 'Іспанія', en: 'Spain', at: [1, 4], income: { coins: 9000, gold: 15 } },
  { id: 'no', uk: 'Норвегія', en: 'Norway', at: [3, 0], income: { coins: 3000, oil: 4 } },
  { id: 'fi', uk: 'Фінляндія', en: 'Finland', at: [5, 0], income: { coins: 6000, metal: 300 } },
  { id: 'bg', uk: 'Болгарія', en: 'Bulgaria', at: [5, 4], income: { coins: 7000, metal: 200 } },
  { id: 'nl', uk: 'Нідерланди', en: 'Netherlands', at: [2, 2], income: { coins: 6000, gold: 40 } },
  { id: 'dk', uk: 'Данія', en: 'Denmark', at: [3, 1], income: { coins: 5000, oil: 3 } },
  { id: 'hr', uk: 'Хорватія', en: 'Croatia', at: [4, 4], income: { coins: 8000, metal: 150 } }
];

// ---------- час за Києвом ----------
const clock = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function kyiv(ms) {
  const p = Object.fromEntries(clock.formatToParts(ms).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second, key: p.year + p.month + p.day };
}
// мить, коли в Києві рівно стільки годин цього дня (з літнім часом)
function moment(key, hour) {
  const want = Date.UTC(+key.slice(0, 4), +key.slice(4, 6) - 1, +key.slice(6, 8), hour);
  let t = want;
  for (let i = 0; i < 3; i++) { const k = kyiv(t); t += want - Date.UTC(k.y, k.m - 1, k.d, k.h, k.min, k.s); }
  return t;
}
const nextKey = (key, n = 1) => new Date(Date.UTC(+key.slice(0, 4), +key.slice(4, 6) - 1, +key.slice(6, 8) + n)).toISOString().slice(0, 10).replace(/-/g, '');
const weekday = key => new Date(Date.UTC(+key.slice(0, 4), +key.slice(4, 6) - 1, +key.slice(6, 8))).getUTCDay();
const week = key => nextKey(key, -((weekday(key) + 6) % 7));            // понеділок цього тижня

// Сезон: два місяці. Останні три дні - турнір на виліт
function season(key) {
  const y = +key.slice(0, 4), half = Math.floor((+key.slice(4, 6) - 1) / 2);
  const n = (y - 2027) * 6 + half, first = `${y}${String(half * 2 + 1).padStart(2, '0')}01`;
  const last = nextKey(half === 5 ? `${y + 1}0101` : `${y}${String(half * 2 + 3).padStart(2, '0')}01`, -1);
  return { id: `${y}_${half + 1}`, n: n + 1, country: COUNTRIES[((n % COUNTRIES.length) + COUNTRIES.length) % COUNTRIES.length].id, first, last };
}
// Що грають клани цього дня: clan - битви 5×5, final0..2 - чверть, пів і фінал
function kind(key) {
  const s = season(key);
  for (let i = 0; i < 3; i++) if (key === nextKey(s.last, i - 2)) return 'final' + i;
  const d = weekday(key);
  return d === 1 || d === 3 || d === 5 ? 'clan' : '';
}
const sunday = key => nextKey(key, (7 - weekday(key)) % 7);             // ця неділя або найближча
function upcoming(now, count = 4) {
  const list = [];
  for (let key = kyiv(now).key, i = 0; i < 30 && list.length < count; i++, key = nextKey(key)) {
    const k = kind(key), end = k && moment(key, CLOSE);
    if (k && end > now) list.push({ day: key, kind: k, start: moment(key, OPEN), end });
  }
  return list;
}

// ---------- правила ----------
const freshSeason = key => { const s = season(key); return { id: s.id, n: s.n, country: s.country, first: s.first, last: s.last, clans: {}, days: {}, cups: {}, bracket: null, champion: null }; };
const top = (map, n = 1) => Object.entries(map).filter(([, v]) => v.points > 0)
  .sort(([ka, a], [kb, b]) => b.points - a.points || b.wins - a.wins || a.battles - b.battles || (ka < kb ? -1 : 1)).slice(0, n).map(([id, v]) => ({ id, ...v }));
const card = c => c && { id: c.id, tag: c.tag, name: c.name };

// Посів: сильніші зустрічаються якнайпізніше. Без суперника клан проходить далі сам
function seed(s) {
  const t = top(s.clans, 8), at = i => card(t[i]) || null;
  const pair = (a, b) => ({ a: at(a), b: at(b), wa: 0, wb: 0, winner: null });
  return [[pair(0, 7), pair(3, 4), pair(1, 6), pair(2, 5)], [], []];
}

// Закриває все, що закінчилося до цієї миті: дні, сезон, добовий дохід. Повертає нагороди гравцям і дохід кланам
function settle(world, s, now) {
  const today = kyiv(now).key, pay = [], income = [];
  let current = s;
  const closeDay = key => {
    const day = current.days[key] || (current.days[key] = { kind: kind(key), clans: {} });
    if (day.closed) return;
    day.closed = true;
    if (day.kind === 'clan') {
      const w = top(day.clans)[0];
      day.winner = card(w) || null;
      if (w) own(current.country, w, key, 'day');
    } else if (day.kind.startsWith('final')) {
      const r = +day.kind[5];
      current.bracket = current.bracket || seed(current);
      const round = current.bracket[r];
      // хто більше виграв, той далі; порівну - той, хто вище в таблиці сезону
      for (const p of round) p.winner = p.winner || (!p.b || p.a && p.wa >= p.wb ? p.a : p.b);
      if (r < 2) current.bracket[r + 1] = Array.from({ length: round.length / 2 }, (_, i) => {
        let a = round[i * 2].winner, b = round[i * 2 + 1].winner;
        if (!a) [a, b] = [b, a];
        if (a && b && rank(b) < rank(a)) [a, b] = [b, a];
        return { a, b, wa: 0, wb: 0, winner: null };
      });
      else if (round[0] && round[0].winner) { current.champion = round[0].winner; own(current.country, round[0].winner, key, 'season'); }
    }
  };
  const closeCup = key => {
    const cup = current.cups[key];
    if (!cup || cup.winners) return;
    cup.winners = top(cup.players, 3).map(p => ({ id: p.id, nick: p.nick, points: p.points, wins: p.wins, battles: p.battles }));
    cup.winners.forEach((p, i) => pay.push({ uid: p.id, give: DUEL_PRIZE[i] }));
    cup.count = Object.keys(cup.reg).length; cup.reg = {}; cup.pairs = {}; cup.seen = [];
    if (cup.winners.length) world.cup = { day: key, winners: cup.winners };
  };
  const order = () => top(current.clans, 999).map(c => c.id), rank = c => { const i = order().indexOf(c.id); return i < 0 ? 999 : i; };
  const own = (country, c, key, by) => {
    world.countries[country] = { owner: card(c), since: key, by };
    world.log = [{ day: key, country, tag: c.tag, name: c.name, by }, ...(world.log || [])].slice(0, 40);
  };
  // дохід за добу отримує той, хто володів країною, коли доба почалася
  const earn = key => { for (const [c, v] of Object.entries(world.countries)) if (v.owner) income.push({ clan: v.owner.id, country: c, day: key }); };

  if (!world.at) world.at = today;
  let guard = 0;
  while (world.at < today && guard++ < 120) {
    if (season(world.at).id !== current.id) current = freshSeason(world.at);
    if (kind(world.at)) closeDay(world.at);
    closeCup(world.at);
    world.at = nextKey(world.at);
    earn(world.at);
  }
  if (season(today).id !== current.id) { world.past = [{ id: current.id, country: current.country, champion: current.champion }, ...(world.past || [])].slice(0, 20); current = freshSeason(today); }
  const k = kind(today);
  if (k && now >= moment(today, CLOSE) + GRACE) closeDay(today);
  if (now >= moment(today, CUP.end) + GRACE) closeCup(today);
  if (k.startsWith('final') && !current.bracket) current.bracket = seed(current);
  return { season: current, pay, income };
}

const res = (b, side) => b.winner < 0 ? 0 : b.winner === side ? 1 : -1;
const price = r => r > 0 ? WIN : r === 0 ? DRAW : LOSS;
const add = (map, id, info, points, r) => {
  const v = map[id] || (map[id] = { points: 0, wins: 0, battles: 0 });
  Object.assign(v, info); v.points += points; v.battles++; if (r > 0) v.wins++;
};
const cupOf = (s, key) => s.cups[key] || (s.cups[key] = { reg: {}, players: {}, pairs: {}, seen: [] });

// Запис на турнір: лише в неділю з 18:00 до 20:00. Повертає помилку або ''
function enter(s, uid, nick, now) {
  const today = kyiv(now).key;
  if (weekday(today) !== 0 || now < moment(today, CUP.from) || now >= moment(today, CUP.to)) return 'REG_CLOSED';
  cupOf(s, today).reg[uid] = nick;
  return '';
}
// Дуель зараховуємо лише між двома записаними гравцями
function countDuel(s, b, now) {
  const today = kyiv(now).key, cup = s.cups[today];
  if (!cup || cup.winners || now < moment(today, CUP.to) || now >= moment(today, CUP.end) + GRACE) return 'CLOSED';
  if (!b.a || !b.b || b.a.id === b.b.id) return 'KIND';
  if (!Object.hasOwn(cup.reg, b.a.id) || !Object.hasOwn(cup.reg, b.b.id)) return 'NOT_IN';
  if (cup.seen.includes(b.room)) return 'SEEN';
  cup.seen.push(b.room);
  const key = [b.a.id, b.b.id].sort().join(' ');
  if ((cup.pairs[key] = (cup.pairs[key] || 0) + 1) > 2) return 'PAIR';          // з тим самим суперником двічі на вечір
  [b.a, b.b].forEach((p, i) => add(cup.players, p.id, { nick: p.nick }, price(res(b, i)), res(b, i)));
  return '';
}

// Бій від сервера гри. Повертає, чому не зараховано, або ''
function count(s, b, now) {
  if (b.kind === 'duel') return countDuel(s, b, now);
  const today = kyiv(now).key, k = kind(today);
  if (!k || now < moment(today, OPEN) || now >= moment(today, CLOSE) + GRACE) return 'CLOSED';
  const day = s.days[today] || (s.days[today] = { kind: k, clans: {} });
  if (day.closed) return 'CLOSED';
  if ((day.seen = day.seen || []).includes(b.room)) return 'SEEN';
  day.seen.push(b.room);
  if (b.kind !== 'clan' || !b.a) return 'KIND';
  if (k.startsWith('final')) {
    if (!b.b || b.winner < 0) return 'KIND';
    s.bracket = s.bracket || seed(s);
    for (const p of s.bracket[+k[5]]) {
      if (p.winner || !p.a || !p.b) continue;
      const same = p.a.id === b.a.id && p.b.id === b.b.id, flip = p.a.id === b.b.id && p.b.id === b.a.id;
      if (!same && !flip) continue;
      if ((b.winner === 0) === same) p.wa++; else p.wb++;
      if (p.wa === 2) p.winner = p.a; if (p.wb === 2) p.winner = p.b;          // до двох перемог
      return '';
    }
    return 'PAIR';
  }
  if (!b.b) {                                             // суперника не знайшлося: бій проти ботів дає мало й не більше п'яти разів
    day.bots = day.bots || {};
    if (res(b, 0) <= 0 || (day.bots[b.a.id] = (day.bots[b.a.id] || 0) + 1) > BOT_CAP) return 'BOTS';
    for (const m of [day.clans, s.clans]) add(m, b.a.id, { tag: b.a.tag, name: b.a.name }, BOT_WIN, 1);
    return '';
  }
  if (b.a.id === b.b.id) return 'KIND';
  day.pairs = day.pairs || {};
  const key = [b.a.id, b.b.id].sort().join(' ');
  if ((day.pairs[key] = (day.pairs[key] || 0) + 1) > PAIR_CAP) return 'PAIR';
  [b.a, b.b].forEach((c, i) => { for (const m of [day.clans, s.clans]) add(m, c.id, { tag: c.tag, name: c.name }, price(res(b, i)), res(b, i)); });
  return '';
}

// Що видно всім
function shown(world, s, now) {
  const today = kyiv(now).key, day = s.days[today], key = sunday(today), cup = s.cups[key] || { reg: {}, players: {} }, last = Object.keys(s.days).filter(k => s.days[k].closed).sort().pop();
  const row = c => ({ id: c.id, tag: c.tag, name: c.name, nick: c.nick, points: c.points, wins: c.wins, battles: c.battles });
  return {
    now, limit: LIMIT, next: upcoming(now), countries: COUNTRIES.map(c => ({ ...c, ...(world.countries[c.id] || {}) })),
    season: { id: s.id, n: s.n, country: s.country, first: s.first, last: s.last, champion: s.champion, clans: top(s.clans, 30).map(row), bracket: s.bracket },
    today: day ? { kind: day.kind, closed: !!day.closed, clans: top(day.clans || {}, 20).map(row), winner: day.winner || null } : null,
    last: last ? { day: last, kind: s.days[last].kind, winner: s.days[last].winner || null } : null,
    cup: { day: key, from: moment(key, CUP.from), to: moment(key, CUP.to), end: moment(key, CUP.end), count: cup.count || Object.keys(cup.reg).length,
      people: Object.values(cup.reg).slice(-40).reverse(), players: top(cup.players, 20).map(row), winners: cup.winners || null, last: world.cup || null },
    log: (world.log || []).slice(0, 12), past: world.past || []
  };
}

// ---------- база ----------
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
  const e = new Error(`${method} ${r.status}`); e.status = r.status; throw e;
}
const read = path => call(API + ROOT + '/' + path, 'GET', null, [404]);
// Стан лежить одним рядком JSON: так його видно цілком і не треба описувати кожне поле
async function load(path, empty) {
  const d = await read(path);
  return { path, was: d && d.updateTime, data: d && d.fields && d.fields.json ? JSON.parse(d.fields.json.stringValue) : empty };
}
const save = x => ({ update: { name: ROOT + '/' + x.path, fields: { json: { stringValue: JSON.stringify(x.data) } } }, currentDocument: x.was ? { updateTime: x.was } : { exists: false } });
const reward = (uid, give) => ({ transform: { document: `${ROOT}/players/${uid}`, fieldTransforms: Object.entries(give).map(([k, n]) => ({ fieldPath: k, increment: { integerValue: String(n) } })) }, currentDocument: { exists: true } });
const commit = writes => call(API + ROOT + ':commit', 'POST', { writes });
const ID = /^[\w-]{1,128}$/;

// Бере стан, закриває минуле, виконує дію й записує все разом. Хтось устиг раніше - повторює
async function update(now, work) {
  for (let attempt = 0; ; attempt++) {
    const world = await load('front/world', { countries: {} }), s = await load('front/season', freshSeason(kyiv(now).key));
    const before = JSON.stringify([world.data, s.data]);
    const done = settle(world.data, s.data, now);
    s.data = done.season;
    const extra = work ? await work(s.data, world.data) : { writes: [] };
    const vaults = {};
    for (const i of done.income) {
      if (!vaults[i.clan]) vaults[i.clan] = await load('vaults/' + i.clan, { stock: {} });
      const gain = COUNTRIES.find(c => c.id === i.country).income, v = vaults[i.clan].data;
      for (const k in gain) v.stock[k] = (v.stock[k] || 0) + gain[k];
      v.log = [{ day: i.day, country: i.country, gain }, ...(v.log || [])].slice(0, 30);
    }
    const writes = [...(JSON.stringify([world.data, s.data]) !== before || !world.was ? [save(world), save(s)] : []), ...Object.values(vaults).map(save), ...extra.writes];
    try { if (writes.length) await commit(writes); }
    catch (e) {
      if (attempt < 4 && (e.status === 409 || e.status === 400 || e.status === 412)) { await new Promise(r => setTimeout(r, 60 + Math.random() * 200)); continue; }
      throw e;
    }
    // нагороди гравцям окремо: видалений акаунт не повинен зупинити всю мапу
    for (const p of done.pay) await commit([reward(p.uid, p.give)]).catch(e => console.error('Нагороду не видано', p.uid, e.message));
    return { season: s.data, world: world.data, extra };
  }
}

// ---------- вхід гравця ----------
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
const text = (d, f) => (d && d.fields && d.fields[f] && d.fields[f].stringValue) || '';
const items = (d, f) => (d && d.fields && d.fields[f] && d.fields[f].arrayValue && d.fields[f].arrayValue.values) || [];
const member = (clan, uid) => items(clan, 'members').map(m => m.mapValue && m.mapValue.fields || {}).find(m => m.uid && m.uid.stringValue === uid);
const boss = (clan, uid) => text(clan, 'leaderId') === uid || items(clan, 'officers').some(o => o.stringValue === uid);

async function clanOf(uid) {
  const clanId = text(await read('players/' + uid), 'clanId');
  const clan = ID.test(clanId) ? await read('clans/' + clanId) : null;
  return clan && member(clan, uid) ? { id: clanId, clan } : null;
}
const used = (v, key, uid) => (v.given && v.given.week === week(key) && v.given.to[uid]) || {};

async function vault(uid, now) {
  await update(now);
  const c = await clanOf(uid);
  if (!c) return { error: 'NO_CLAN' };
  const v = (await load('vaults/' + c.id, { stock: {} })).data, key = kyiv(now).key;
  return { clan: c.id, boss: boss(c.clan, uid), stock: v.stock, log: (v.log || []).slice(0, 15), limit: LIMIT, given: (v.given && v.given.week === week(key) && v.given.to) || {} };
}

async function give(uid, to, what, amount, now) {
  if (!ID.test(to || '') || !KINDS.includes(what) || !Number.isInteger(amount) || amount <= 0) return { error: 'BAD' };
  const c = await clanOf(uid);
  if (!c) return { error: 'NO_CLAN' };
  if (!boss(c.clan, uid)) return { error: 'NOT_BOSS' };
  if (!member(c.clan, to)) return { error: 'NOT_MEMBER' };
  for (let attempt = 0; ; attempt++) {
    const v = await load('vaults/' + c.id, { stock: {} }), key = kyiv(now).key, d = v.data;
    if ((d.stock[what] || 0) < amount) return { error: 'EMPTY' };
    const mine = used(d, key, to);
    if ((mine[what] || 0) + amount > LIMIT[what]) return { error: 'LIMIT', left: LIMIT[what] - (mine[what] || 0) };
    if (!d.given || d.given.week !== week(key)) d.given = { week: week(key), to: {} };
    d.given.to[to] = { ...mine, [what]: (mine[what] || 0) + amount };
    d.stock[what] -= amount;
    d.log = [{ day: key, by: uid, to, nick: (member(c.clan, to).nickname || {}).stringValue || '', gain: { [what]: -amount } }, ...(d.log || [])].slice(0, 30);
    try { await commit([save(v), reward(to, { [what]: amount })]); return { ok: true }; }
    catch (e) { if (attempt < 4 && (e.status === 409 || e.status === 400)) continue; throw e; }
  }
}

// ---------- турнір 1×1 ----------
const standing = (s, uid, now) => {
  const cup = s.cups[kyiv(now).key];
  return { joined: !!cup && (Object.hasOwn(cup.reg, uid) || Object.hasOwn(cup.players, uid)), me: cup && cup.players[uid] || null };
};
async function cup(uid, join, now) {
  if (!join) return standing((await update(now)).season, uid, now);
  const p = await read('players/' + uid);
  if (!p) return { error: 'BAD' };
  let why = '';
  const u = await update(now, s => { why = enter(s, uid, (text(p, 'nickname') || 'Гравець').slice(0, 24), now); return { writes: [] }; });
  return why ? { error: why } : standing(u.season, uid, now);
}

// ---------- бій ----------
async function battle(b, now) {
  const side = async x => {
    if (!x || !ID.test(x.id || '')) return null;
    if (b.kind === 'duel') {
      const p = await read('players/' + x.id);
      return p && { id: x.id, nick: (text(p, 'nickname') || 'Гравець').slice(0, 24), tag: '' };
    }
    const c = await read('clans/' + x.id);
    return c && { id: x.id, tag: text(c, 'tag').slice(0, 6), name: text(c, 'name').slice(0, 32) };
  };
  if (!['clan', 'duel'].includes(b.kind) || !ID.test(b.room || '') || ![-1, 0, 1].includes(b.winner)) return { error: 'BAD' };
  const full = { kind: b.kind, room: b.room, winner: b.winner, a: await side(b.a), b: await side(b.b) };
  if (!full.a) return { error: 'NO_CLAN' };
  let why = '';
  await update(now, async s => {
    why = count(s, full, now);
    // рядок «Останні кланові бої» у профілі на сайті
    const row = (me, foe, i) => ({ update: { name: `${ROOT}/clans/${me.id}/wars/${b.room}`, fields: {
      date: { timestampValue: new Date(now).toISOString() }, enemy: { stringValue: foe ? `[${foe.tag}] ${foe.name}` : 'Боти' },
      result: { stringValue: full.winner < 0 ? 'draw' : full.winner === i ? 'win' : 'loss' }, score: { stringValue: why === '' ? 'мапа' : '' } } } });
    return { writes: b.kind === 'clan' && why !== 'SEEN' ? [row(full.a, full.b, 0), ...(full.b ? [row(full.b, full.a, 1)] : [])] : [] };
  });
  return { ok: true, counted: why === '', why };
}

const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return y.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return res.status(503).json({ error: 'NOT_CONFIGURED' });
  const now = Date.now();
  try {
    if (req.method === 'GET') {
      if (req.query && req.query.do === 'daily') {
        if (!same(req.headers.authorization, process.env.CRON_SECRET && 'Bearer ' + process.env.CRON_SECRET)) return res.status(401).json({ error: 'UNAUTHORIZED' });
        await update(now);
        return res.status(200).json({ ok: true });
      }
      const u = await update(now);
      res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=40');
      return res.status(200).json(shown(u.world, u.season, now));
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    if (b.do === 'battle') {
      if (!same(req.headers['x-war-key'], process.env.WAR_KEY)) return res.status(401).json({ error: 'UNAUTHORIZED' });
      return res.status(200).json(await battle(b, now));
    }
    const uid = await who(req);
    if (!uid) return res.status(401).json({ error: 'SIGN_IN' });
    if (b.do === 'cup' || b.do === 'join') return res.status(200).json(await cup(uid, b.do === 'join', now));
    if (b.do === 'vault') return res.status(200).json(await vault(uid, now));
    if (b.do === 'give') return res.status(200).json(await give(uid, b.to, b.what, b.amount, now));
    return res.status(400).json({ error: 'BAD' });
  } catch (e) {
    console.error('Глобальна мапа:', e.message);
    return res.status(500).json({ error: 'FAILED' });
  }
};
module.exports.config = { maxDuration: 30 };
module.exports.rules = { COUNTRIES, kyiv, moment, season, kind, upcoming, settle, count, enter, freshSeason, shown, nextKey, week };
