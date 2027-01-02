// Гаманець гравця: кредити, золото, метал, нафта, паливо, досвід акаунта, «Командир+».
// Гра надсилає, що сталося (бій, завдання, покупка), а цей файл перевіряє, чи таке взагалі можливо, і скільки за це належить.
// Змінні середовища Vercel ті самі, що й у front.js: FIREBASE_SERVICE_ACCOUNT і WAR_KEY.
// POST /api/wallet, заголовок Authorization: Bearer <вхід гравця>
//   {do:'sync', id, rows}        журнал подій із гри; повертає гаманець
//   {do:'buy', what, i|oil}      покупки за нафту: premium, anon, gold, xp
//   {do:'trial'}                 пробний «Командир+»
//   {do:'fuel', room} {do:'nick'} {do:'mail', id} {do:'promo', code} {do:'code', code} {do:'refer', by}
// POST {do:'stats'}              лічильник економіки для панелі на ПК, заголовок x-war-key

const crypto = require('crypto');

const PROJECT = 'tanksbattles3d';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = 'https://firestore.googleapis.com/v1/';
const DAY = 86400;

// ---------- ціни й нагороди: ті самі, що в грі ----------
const PREMIUM = [[7, 100], [30, 350], [90, 900]];             // днів, нафти
const ANON = [[7, 60], [30, 200]];
const GOLD = [[50, 100], [200, 450], [500, 1250]];            // нафти, золота
const XP_OIL = [10, 100], XP_PER_OIL = 50, XP_PER_GOLD = 5;
const SWAP = { 50: 5000, 200: 22000, 500: 60000 };            // золота -> кредитів
const NICK = 200, START = 25000, TRIAL_DAYS = 3, TRIAL_BATTLES = 10, FRIEND = 300, INVITER = 500, FRIENDS_MAX = 50, FRIEND_XP = 3000;
const DAILY = [[200, 2, 50], [300, 3, 75], [400, 5, 100], [500, 7, 150], [600, 10, 200], [800, 15, 250], [1500, 30, 400]];      // з понеділка: кредити, золото, метал
const ACH = { first_battle: [500, 50], battles_10: [2000, 200], battles_100: [15000, 1500], first_win: [1000, 100], wins_10: [5000, 500], kills_1: [500, 50], kills_50: [7000, 700], kills_100: [15000, 1500] };
const QUEST = { play3: [200, 3], play5: [350, 5], play8: [500, 8], kill5: [250, 4], kill10: [400, 7], dmg5000: [300, 5], dmg12000: [500, 8], win2: [300, 5], win5: [550, 9], live2: [350, 6], live4: [600, 10], one2000: [350, 6], one4000: [600, 10], frag3: [450, 8], row2: [500, 9], row3: [800, 14] };
const OPERATION = { 0: [2000, 0], 2: [3000, 0], 4: [0, 150], 5: [5000, 0], 7: [0, 100], 9: [30000, 500] };                     // сектор: кредити, золото
// шість великих операцій (гра v82): нагороди секторів в усіх однакові, кожну можна забрати один раз
const OPERATIONS2 = ['berlin', 'odesa', 'dnipro', 'desert', 'ardennes', 'normandy'];
const OPERATION2 = { 0: [10000, 0], 2: [15000, 0], 4: [0, 300], 5: [25000, 0], 7: [0, 200], 9: [60000, 500] };
const CHEST = [[2000, 10], [4000, 20], [8000, 40], [15000, 70], [30000, 120]];
const SHOP_WEEK = { c: 35000, g: 1150, m: 2500 };             // усе, що можна купити за жетони клану за тиждень
// Стеля на день. Чесний гравець сюди не дістає, а накрутка впирається
const DAY_MAX = { battles: 250, c: 500000, m: 40000, x: 500000, crates: 90, raids: 60, decor: 60, sell: 300000, refund: 300000 };
const DAMAGE = 60000, KILLS = 60, SPAN = 20;                  // найбільше за бій; бої не частіше, ніж раз на 20 секунд

const need = l => 250 * (l - 1) * (l + 2);                     // досвіду до рівня акаунта, як Rank.Need у грі
const levelOf = xp => { let l = 1; while (l < 60 && xp >= need(l + 1)) l++; return l; };
const clip = (v, max) => Math.max(0, Math.min(Math.floor(v), Math.floor(max)));
const date = s => /^\d{4}-\d\d-\d\d$/.test(s) ? Date.parse(s + 'T00:00:00Z') / 1000 : NaN;
const weekday = s => (new Date(s * 1000).getUTCDay() + 6) % 7;

const fresh = now => ({ since: now, last: 0, n: 0, ids: [], once: {}, battles: [], gains: [], day: {}, week: {} });

// Перевіряє журнал і рахує, що зарахувати. L - пам'ять про гравця, p - що зараз в акаунті
function audit(L, p, rows, now, hero) {
  const sum = { c: 0, g: 0, m: 0, x: 0 }, by = {}, today = Math.floor(now / DAY), week = Math.floor((today + 3) / 7);
  // хто давно не заходив, той має право на більший пакет, але не більш як за три дні
  if (L.day.d !== today) L.day = { d: today, k: Math.max(1, Math.min(3, L.last ? today - Math.floor(L.last / DAY) : 3)) };
  if (L.week.w !== week) L.week = { w: week };
  const room = (bag, key, max, want) => { const v = clip(want, max - (bag[key] || 0)); bag[key] = (bag[key] || 0) + v; return v; };
  const day = (key, want) => room(L.day, key, DAY_MAX[key] * L.day.k, want);
  const once = key => key in L.once ? false : (L.once[key] = now, true);
  const fresh60 = t => t > now - 60 * DAY && t < now + 2 * 3600;
  // дата нагороди за місцевим часом: сьогодні або вчора. Старіші не приймаємо, інакше переведений годинник дає їх за місяці наперед і назад
  const recent = t => t > now - 2.6 * DAY && t < now + .6 * DAY;
  // бій із таким початком ще не рахували і він не накладається на інший
  const unique = (list, at) => { if (!fresh60(at) || list.some(x => Math.abs(x - at) < SPAN)) return false; list.push(at); if (list.length > 900) list.splice(0, list.length - 900); return true; };

  for (const raw of rows) {
    const r = {}, k = String(raw.k || ''), id = String(raw.id || '').slice(0, 60);
    for (const f of ['at', 'c', 'g', 'm', 'x', 'mode', 'r', 'dmg', 'kills', 'tier']) r[f] = Number.isSafeInteger(raw[f]) ? raw[f] : 0;
    let c = 0, g = 0, m = 0, x = 0;
    const won = r.r > 0, tier = Math.max(1, Math.min(10, r.tier)), dmg = clip(r.dmg, DAMAGE), kills = clip(r.kills, KILLS);
    if (k[0] === '-') { c = Math.min(0, r.c); g = Math.min(0, r.g); m = Math.min(0, r.m); }
    else if (k === 'battle') {
      // 1500 за перемогу, пів урону, хвилі чи трофеї, рівень танка, перша перемога дня й усі бонуси разом
      if (unique(L.battles, r.at) && day('battles', 1)) { L.n++; c = day('c', clip(r.c, Math.min(80000, ((won ? 1500 : 750) + dmg / 2 + 9000) * (1 + .06 * (tier - 1)) * (won ? 4.2 : 3.2)))); }
    }
    else if (k === 'gain') {
      if (unique(L.gains, r.at)) {
        m = day('m', clip(r.m, (12 + dmg / 80 + kills * 8 + (won ? 20 : 0)) * 1.5 + 1));
        x = day('x', clip(r.x, (150 + dmg / 8 + kills * 60 + (won ? 150 : 0)) * 1.5 * (won ? 2 : 1) + 1));
      }
    }
    else if (k === 'lesson') { if (once('lesson')) c = clip(r.c, 1500); }
    else if (k === 'start') { if (!p.starter && !p.gameXp && once('start')) c = clip(r.c, START); }
    else if (k === 'daily') {
      const t = date(id);
      if (recent(t) && once('daily:' + id)) { const d = DAILY[weekday(t)].map(v => v * (hero ? 2 : 1)); c = clip(r.c, d[0]); g = clip(r.g, d[1]); m = clip(r.m, d[2]); }
    }
    else if (k === 'ach') { if (Object.hasOwn(ACH, id) && once('ach:' + id)) { c = clip(r.c, ACH[id][0]); m = clip(r.m, ACH[id][1]); } }
    else if (k === 'quest') {
      const [d, q] = id.split(':');
      if (recent(date(d)) && Object.hasOwn(QUEST, q) && Object.keys(L.once).filter(o => o.startsWith('quest:' + d)).length < 5 && once('quest:' + id)) { c = clip(r.c, QUEST[q][0]); g = clip(r.g, QUEST[q][1]); m = clip(r.m, QUEST[q][0] / 5); }
    }
    else if (k === 'op') {
      const [s, sector] = id.split(':'), table = OPERATIONS2.includes(s) ? OPERATION2 : /^\d{4}-\d\d$/.test(s) ? OPERATION : {}, o = Object.hasOwn(table, sector) && table[sector];
      if (o && room(L.day, 'op', 10, 1) && once('op:' + id)) { c = clip(r.c, o[0]); g = clip(r.g, o[1]); }
    }
    else if (k === 'clanchest') {
      const i = +id.split(':').pop();
      if (p.clanId && CHEST[i] && room(L.week, 'chest' + i, 1, 1) && once('chest:' + id)) { c = clip(r.c, CHEST[i][0]); g = clip(r.g, CHEST[i][1]); }
    }
    else if (k === 'clanshop') { if (p.clanId) { c = room(L.week, 'sc', SHOP_WEEK.c, r.c); g = room(L.week, 'sg', SHOP_WEEK.g, r.g); m = room(L.week, 'sm', SHOP_WEEK.m, r.m); } }
    else if (k === 'crate') { if (day('crates', 1)) { c = clip(r.c, 12000); g = clip(r.g, 100); m = clip(r.m, 500); x = clip(r.x, 2500); } }
    else if (k === 'raid') { if (day('raids', 1)) m = clip(r.m, 2500); }
    else if (k === 'decor') { if (day('decor', 1)) m = clip(r.m, 1200); }
    else if (k === 'sell') c = day('sell', r.c);
    else if (k === 'refund') c = day('refund', r.c);
    else if (k === 'swap') { const s = Object.hasOwn(SWAP, -r.g) && SWAP[-r.g]; if (s && p.gold + sum.g >= -r.g) { g = r.g; c = s; } }
    else if (k === 'xpshop') { if (r.g < 0 && p.gold + sum.g >= -r.g) { g = r.g; x = clip(r.x, -r.g * XP_PER_GOLD); } }
    else if (k === 'old') {                                  // накопичене до появи журналу: кілька разів і в розумних межах
      if (room(L.day, 'old', 2, 1) && (L.once.old = (L.once.old || 0) + 1) <= 6) { c = Math.min(r.c, 400000); g = Math.min(r.g, 3000); m = Math.min(r.m, 40000); x = clip(r.x, 200000); }
    }
    const give = { c, g, m, x };
    for (const f in give) {
      const v = Math.trunc(give[f]) || 0;
      sum[f] += v;
      const name = (k[0] === '-' ? 'out_' : 'in_') + k.replace(/[^a-z]/g, '').slice(0, 12) + '_' + f;
      if (v) by[name] = (by[name] || 0) + v;
    }
    for (const f of ['c', 'g', 'm', 'x']) if (r[f] > give[f] + 2) L.cut = (L.cut || 0) + 1;         // скільки разів довелося зрізати: видно, хто накручує
  }
  for (const o in L.once) if (/^(daily|quest|chest|op:\d)/.test(o) && L.once[o] < now - 120 * DAY) delete L.once[o];
  return { sum, by };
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
const val = v => !v ? null : 'integerValue' in v ? +v.integerValue : 'doubleValue' in v ? v.doubleValue : 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue
  : 'timestampValue' in v ? Date.parse(v.timestampValue) / 1000 : v.mapValue ? plain(v.mapValue.fields) : v.arrayValue ? (v.arrayValue.values || []).map(val) : null;
const plain = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, val(v)]));
const raw = v => typeof v === 'number' ? { integerValue: String(Math.trunc(v)) } : typeof v === 'boolean' ? { booleanValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } : Array.isArray(v) ? { arrayValue: { values: v.map(raw) } } : { stringValue: String(v) };
const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, raw(v)]));
async function get(path) { const d = await call(API + ROOT + '/' + path.split('/').map(encodeURIComponent).join('/'), 'GET', null, [404]); return d && { ...plain(d.fields), path, was: d.updateTime, id: path.split('/').pop() }; }
const edit = (path, data, was) => ({ update: { name: ROOT + '/' + path, fields: fields(data) }, updateMask: { fieldPaths: Object.keys(data) }, currentDocument: was ? { updateTime: was } : { exists: true } });
const make = (path, data) => ({ update: { name: ROOT + '/' + path, fields: fields(data) }, currentDocument: { exists: false } });
const increase = (path, by) => ({ transform: { document: ROOT + '/' + path, fieldTransforms: Object.entries(by).map(([k, n]) => ({ fieldPath: k, increment: { integerValue: String(n) } })) } });
const commit = writes => call(API + ROOT + ':commit', 'POST', { writes });
const ID = /^[\w-]{1,128}$/;
const num = v => typeof v === 'number' && isFinite(v) ? v : 0;
const dayKey = now => new Date(now * 1000).toISOString().slice(0, 10).replace(/-/g, '');
const counter = (now, by) => Object.keys(by).length ? [increase('economy/' + dayKey(now), by)] : [];

// Одна операція з акаунтом: прочитати, порахувати, записати разом. Хтось устиг раніше - ще раз
async function change(uid, now, work) {
  for (let attempt = 0; ; attempt++) {
    const p = await get('players/' + uid);
    if (!p) return { error: 'NO_ACCOUNT' };
    for (const k of ['coins', 'gold', 'metal', 'oil', 'fuel', 'premiumUntil', 'anonUntil']) p[k] = num(p[k]);
    p.gameXp = num(p.gameXp);
    const r = await work(p);
    if (r.error) return { error: r.error };
    const writes = [...(r.data ? [edit(p.path, r.data, p.was)] : []), ...(r.writes || []), ...counter(now, r.by || {})];
    try { if (writes.length) await commit(writes); return r.reply || {}; }
    catch (e) {
      if (attempt < 5 && [400, 409, 412].includes(e.status)) { await new Promise(f => setTimeout(f, 60 + Math.random() * 200)); continue; }
      throw e;
    }
  }
}
const wallet = (p, d = {}) => { const a = { ...p, ...d }; return { coins: a.coins, gold: a.gold, metal: a.metal, oil: a.oil, fuel: a.fuel, gameXp: a.gameXp, level: levelOf(a.gameXp), premiumUntil: a.premiumUntil }; };
const xpOf = p => p.gameXp > 0 ? p.gameXp : need(Math.max(1, num(p.level)));

async function sync(uid, b, now) {
  if (!ID.test(b.id || '') || !Array.isArray(b.rows) || b.rows.length > 400) return { error: 'BAD' };
  return change(uid, now, async p => {
    const doc = await get('ledgers/' + uid), L = doc && doc.json ? JSON.parse(doc.json) : fresh(now);
    p.gameXp = xpOf(p);
    if (L.ids.includes(b.id) || p.gameSync === b.id) return { reply: wallet(p) };          // цей пакет уже зараховано
    const perks = b.rows.some(r => r.k === 'daily') ? await get(`players/${uid}/private/perks`) : null;
    const { sum, by } = audit(L, p, b.rows.filter(r => r && typeof r === 'object'), now, !!(perks && perks.hero));
    L.ids = [...L.ids, b.id].slice(-12); L.last = now;
    const data = { coins: Math.max(0, p.coins + sum.c), gold: Math.max(0, p.gold + sum.g), metal: Math.max(0, p.metal + sum.m), gameXp: p.gameXp + sum.x, starter: true, gameSync: b.id };
    data.level = levelOf(data.gameXp);
    const writes = [doc ? edit(doc.path, { json: JSON.stringify(L) }, doc.was) : make('ledgers/' + uid, { json: JSON.stringify(L) })];
    // друг, якого запросили, справді грає: нагорода тому, хто запросив
    if (p.referredBy && p.refPaid === false && data.gameXp >= FRIEND_XP && ID.test(p.referredBy)) {
      data.refPaid = true;
      const host = await get('players/' + p.referredBy);
      if (host && num(host.refCount) < FRIENDS_MAX) { writes.push(increase(host.path, { gold: INVITER, refCount: 1 })); by.in_friend_g = INVITER; }
    }
    return { data, writes, by, reply: wallet(p, data) };
  });
}

const later = (now, until, days) => Math.max(now, num(until)) + days * DAY;
function buy(uid, b, now) {
  return change(uid, now, p => {
    let oil = 0, data = {}, by = {};
    const pick = list => Number.isInteger(b.i) && list[b.i];
    if (b.what === 'premium' && pick(PREMIUM)) { const [d, o] = pick(PREMIUM); oil = o; data.premiumUntil = later(now, p.premiumUntil, d); }
    else if (b.what === 'anon' && pick(ANON)) { const [d, o] = pick(ANON); oil = o; data.anonUntil = later(now, p.anonUntil, d); }
    else if (b.what === 'gold' && pick(GOLD)) { const [o, g] = pick(GOLD); oil = o; data.gold = p.gold + g; by.in_oil_g = g; }
    else if (b.what === 'xp' && XP_OIL.includes(b.oil)) { oil = b.oil; data.gameXp = xpOf(p) + oil * XP_PER_OIL; data.level = levelOf(data.gameXp); by.in_oil_x = oil * XP_PER_OIL; }
    else return { error: 'BAD' };
    if (p.oil < oil) return { error: 'NO_OIL' };
    data.oil = p.oil - oil; by[`out_${b.what}_o`] = -oil;
    return { data, by, reply: wallet(p, data) };
  });
}
function trial(uid, now) {
  return change(uid, now, async p => {
    if (p.trialAt) return { error: 'USED' };
    const doc = await get('ledgers/' + uid), n = doc && doc.json ? JSON.parse(doc.json).n : 0;
    if (n < TRIAL_BATTLES && p.gameXp < TRIAL_BATTLES * 200) return { error: 'EARLY' };
    const data = { trialAt: now, premiumUntil: later(now, p.premiumUntil, TRIAL_DAYS) };
    return { data, by: { in_trial_n: 1 }, reply: wallet(p, data) };
  });
}
const fuel = (uid, b, now) => change(uid, now, p => {
  const taken = clip(Number.isInteger(b.room) ? b.room : 0, Math.min(p.fuel, 200));
  return taken <= 0 ? { error: 'NO_FUEL' } : { data: { fuel: p.fuel - taken }, reply: { taken } };
});
const nick = (uid, now) => change(uid, now, p => p.gold < NICK ? { error: 'NO_GOLD' } : {
  data: { gold: p.gold - NICK }, by: { out_nick_g: -NICK },
  writes: [make(`inventory/${uid}/items/${crypto.randomUUID().replace(/-/g, '')}`, { itemType: 'nickname_change', itemName: 'Зміна нікнейму', itemRarity: 'rare', isListed: false, isRented: false, source: 'shop', createdAt: new Date(now * 1000) })]
});
function mail(uid, b, now) {
  if (!ID.test(b.id || '')) return { error: 'BAD' };
  return change(uid, now, async p => {
    const m = await get(`mail/${uid}/messages/${b.id}`);
    if (!m) return { error: 'NOT_FOUND' };
    if (m.isClaimed === true) return { error: 'CLAIMED' };
    if (num(m.expiresAt) > 0 && m.expiresAt < now) return { error: 'EXPIRED' };
    const c = num(m.coinsReward), g = num(m.goldReward), t = num(m.metalReward), x = num(m.xpReward), by = {};
    if (c < 0 || g < 0 || t < 0 || x < 0 || c + g + t + x <= 0) return { error: 'CLAIMED' };
    const data = { coins: p.coins + c, gold: p.gold + g, metal: p.metal + t, gameXp: xpOf(p) + x };
    data.level = levelOf(data.gameXp);
    for (const [k, v] of [['c', c], ['g', g], ['m', t], ['x', x]]) if (v) by['in_mail_' + k] = v;
    return { data, by, writes: [edit(m.path, { isRead: true, isClaimed: true }, m.was)], reply: wallet(p, data) };
  });
}
// Складає нагороду з коду: лише додатні цілі й відомі ресурси
function bonus(p, from, kind) {
  const data = {}, reward = {}, by = {};
  for (const k of ['coins', 'gold', 'metal', 'fuel']) { const v = Math.floor(num(from[k])); if (v > 0) { data[k] = p[k] + v; reward[k] = v; if (k !== 'fuel') by[`in_${kind}_${k[0]}`] = v; } }
  return { data, reward, by };
}
function promo(uid, b, now) {
  const code = String(b.code || '').trim().toUpperCase();
  if (!/^[\p{L}\p{N}_-]{1,32}$/u.test(code)) return { error: 'BAD_CODE' };
  return change(uid, now, async p => {
    const d = await get('promocodes/' + code);
    if (!d || d.active === false) return { error: 'BAD_CODE' };
    if ((d.usedBy || []).includes(uid)) return { error: 'USED' };
    if (num(d.expiresAt) > 0 && d.expiresAt < now) return { error: 'EXPIRED' };
    const r = bonus(p, d.reward || {}, 'promo');
    if (!Object.keys(r.reward).length) return { error: 'BAD_CODE' };
    return { data: r.data, by: r.by, writes: [edit(d.path, { usedBy: [...(d.usedBy || []), uid] }, d.was)], reply: { reward: r.reward } };
  });
}
// Код стрімера: або нагорода одразу, або місце в розіграші, або приз переможцю
function code(uid, b, now) {
  const name = String(b.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_]{4,16}$/.test(name)) return { error: 'BAD_CODE' };
  return change(uid, now, async p => {
    const d = await get('streamer_codes/' + name);
    if (!d) return { error: 'BAD_CODE' };
    if (d.uid === uid) return { error: 'OWN_CODE' };
    const raffle = d.kind === 'raffle', r = bonus(p, d, 'streamer');
    if (raffle && d.winner === uid) {
      if (d.claimed) return { error: 'USED' };
      if (num(d.days) > 0) { r.data.premiumUntil = later(now, p.premiumUntil, d.days); r.reward.days = d.days; }
      return { data: Object.keys(r.data).length ? r.data : null, by: r.by, writes: [edit(d.path, { claimed: true }, d.was)], reply: { reward: r.reward } };
    }
    if (raffle && d.winner) return { error: 'RAFFLE_OVER' };
    if (num(d.expiresAt) < now) return { error: 'EXPIRED' };
    const seat = `${d.path}/users/${uid}`;
    if (await get(seat)) return raffle ? { reply: { joined: name } } : { error: 'USED' };
    if (num(d.used) >= num(d.max)) return { error: 'CODE_EMPTY' };
    const writes = [make(seat, { nick: String(p.nickname || 'Гравець').slice(0, 30), at: now }), edit(d.path, { used: num(d.used) + 1 }, d.was)];
    return raffle ? { writes, reply: { joined: name } } : { data: r.data, by: r.by, writes, reply: { reward: r.reward } };
  });
}
// Запрошення друга: новачку золото одразу, тому, хто запросив, - коли друг зіграє кілька боїв
function refer(uid, b, now) {
  if (!ID.test(b.by || '') || b.by === uid) return { error: 'BAD' };
  return change(uid, now, async p => {
    if (p.referredBy) return { error: 'USED' };
    if (p.gameXp > 0 || num(p.createdAt) < now - 7 * DAY) return { error: 'NOT_NEW' };
    if (!await get('players/' + b.by)) return { error: 'BAD' };
    return { data: { referredBy: b.by, referredAt: new Date(now * 1000), refPaid: false, gold: p.gold + FRIEND }, by: { in_friend_g: FRIEND }, reply: { gold: FRIEND } };
  });
}

// Для панелі: рух валюти за 30 днів і найбагатші
async function stats(now) {
  const names = Array.from({ length: 30 }, (_, i) => dayKey(now - i * DAY));
  const got = await call(API + ROOT + ':batchGet', 'POST', { documents: names.map(n => `${ROOT}/economy/${n}`) });
  const days = {};
  for (const r of got) if (r.found) days[r.found.name.split('/').pop()] = plain(r.found.fields);
  const top = async f => (await call(API + ROOT + ':runQuery', 'POST', { structuredQuery: { from: [{ collectionId: 'players' }], select: { fields: ['nickname', 'coins', 'gold', 'gameXp'].map(fieldPath => ({ fieldPath })) }, orderBy: [{ field: { fieldPath: f }, direction: 'DESCENDING' }], limit: 20 } }))
    .filter(r => r.document).map(r => { const d = plain(r.document.fields); return { nick: d.nickname || '', coins: num(d.coins), gold: num(d.gold), level: levelOf(num(d.gameXp)) }; });
  return { days, coins: await top('coins'), gold: await top('gold') };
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
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return y.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };

module.exports = async (req, res) => {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return res.status(503).json({ error: 'NOT_CONFIGURED' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD' });
  res.setHeader('Cache-Control', 'no-store');
  const now = Math.floor(Date.now() / 1000);
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    if (b.do === 'stats') return same(req.headers['x-war-key'], process.env.WAR_KEY) ? res.status(200).json(await stats(now)) : res.status(401).json({ error: 'UNAUTHORIZED' });
    const uid = await who(req);
    if (!uid) return res.status(401).json({ error: 'SIGN_IN' });
    const ways = { sync: () => sync(uid, b, now), buy: () => buy(uid, b, now), trial: () => trial(uid, now), fuel: () => fuel(uid, b, now), nick: () => nick(uid, now),
      mail: () => mail(uid, b, now), promo: () => promo(uid, b, now), code: () => code(uid, b, now), refer: () => refer(uid, b, now) };
    if (!Object.hasOwn(ways, b.do)) return res.status(400).json({ error: 'BAD' });
    return res.status(200).json(await ways[b.do]());
  } catch (e) {
    console.error('Гаманець:', e.message);
    return res.status(500).json({ error: 'FAILED' });
  }
};
module.exports.config = { maxDuration: 30 };
module.exports.rules = { audit, fresh, levelOf, need };
