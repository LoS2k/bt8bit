// Живі дані: відвідування, рейтинг, новини, версія гри
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, increment, collection, query, orderBy, limit, getDocs } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';
const db = getFirestore(initializeApp({ apiKey: 'AIzaSyC3VbYFS0AfyY9TquptvezYu66w-djUkiw', authDomain: 'tanksbattles3d.firebaseapp.com', projectId: 'tanksbattles3d', storageBucket: 'tanksbattles3d.firebasestorage.app', messagingSenderId: '626439210789', appId: '1:626439210789:web:3445ea49a9196e08e27ccc' }));
const $ = id => document.getElementById(id), T = (u, e) => tbLang() === 'en' ? e : u, num = n => Math.round(n || 0).toLocaleString(T('uk-UA', 'en'));
const el = (tag, text, cls) => { const x = document.createElement(tag); if (text != null) x.textContent = text; if (cls) x.className = cls; return x; };

async function visits() {
  const day = new Date().toISOString().slice(0, 10), first = k => { try { if (localStorage.getItem(k)) return false; localStorage.setItem(k, '1'); return true; } catch { return false; } };
  const ever = first('bt8bit_ever_visited'), today = first('bt8bit_visited_' + day);
  await Promise.all([
    setDoc(doc(db, 'siteStats', 'main'), { totalVisits: increment(1), ...(ever && { uniqueVisitors: increment(1) }) }, { merge: true }),
    setDoc(doc(db, 'siteStats', 'daily_' + day), { date: day, visits: increment(1), ...(today && { uniqueToday: increment(1) }) }, { merge: true })
  ]);
}

let players = null, news = null, app = null;
async function loadTop() { players = (await getDocs(query(collection(db, 'players'), orderBy('rating', 'desc'), limit(10)))).docs.map(d => d.data()).filter(p => !p.banned && p.battles > 0); }
async function loadNews() { news = (await getDocs(query(collection(db, 'news'), orderBy('createdAt', 'desc'), limit(3)))).docs.map(d => d.data()); }

function show() {
  if (players) {
    const wait = t => { const r = el('tr'), c = el('td', t, 'wait'); c.colSpan = 6; r.append(c); return r; };
    $('lb').replaceChildren(...(players.length ? players.map((p, i) => {
      const r = el('tr');
      for (const v of [i + 1, p.nickname || '?', num(p.rating), num(p.battles), Math.round(100 * (p.wins || 0) / p.battles) + '%', num((p.totalDamage || 0) / p.battles)]) r.append(el('td', v));
      return r;
    }) : [wait(players.failed ? T('Рейтинг зараз не відкрився. Онови сторінку за хвилину.', 'The leaderboard did not load. Refresh in a minute.') : T('Тут ще нікого немає. Зіграй бій і стань першим.', 'Nobody is here yet. Play a battle and be the first.'))]));
  }
  if (news) $('news-box').replaceChildren(...(news.length ? news.map(n => {
    const a = el('article'), d = n.createdAt?.toDate?.(), text = String(n.text || n.body || '');
    if (d) a.append(el('time', d.toLocaleDateString(T('uk-UA', 'en-GB'), { day: 'numeric', month: 'long', year: 'numeric' })));
    a.append(el('h3', n.title || ''), el('p', text.length > 320 ? text.slice(0, 300).trimEnd() + '…' : text));
    return a;
  }) : [el('p', T('Новини зʼявляться тут. Поки що дивись канал у Telegram.', 'News will appear here. For now, follow the Telegram channel.'))]));
  if (app) {
    document.querySelectorAll('.js-ver').forEach(e => { e.hidden = false; e.textContent = T(`Версія ${app.version} для Android.`, `Version ${app.version} for Android.`); });
    document.querySelectorAll('.js-apk').forEach(a => a.href = app.url);
    $('changelog').textContent = app.changelog;
  }
}

async function loadApp() {
  const d = (await getDoc(doc(db, 'config', 'version'))).data();
  const url = String(d?.apkUrl || '');
  if (url.startsWith('https://')) app = { version: d.latest || d.version || '', url, changelog: String(d.changelog || '') };
}
document.querySelectorAll('.js-apk').forEach(a => a.addEventListener('click', () => { if (app) updateDoc(doc(db, 'config', 'version'), { downloads: increment(1) }).catch(() => {}); }));

const failed = Object.assign([], { failed: true });
loadTop().catch(() => players = failed).then(show);
loadNews().catch(() => news = []).then(show);
loadApp().catch(() => {}).then(show);
visits().catch(() => {});
addEventListener('tb-lang', show);
