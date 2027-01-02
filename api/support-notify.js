// Сповіщення в Telegram про нову заявку підтримки.
// Токен бота живе лише тут, у змінних середовища Vercel: TG_BOT_TOKEN і TG_CHAT_ID. У браузер він не потрапляє.
// Браузер надсилає тільки номер документа заявки й свій вхід Firebase. Текст беремо з бази,
// тому через цю адресу не можна розсилати довільні повідомлення від імені бота.

const PROJECT = 'tanksbattles3d';
const MAX_AGE = 10 * 60 * 1000;                 // сповіщаємо лише про щойно створені заявки
const PER_USER = 60 * 1000;                     // і не частіше, ніж раз на хвилину від одного гравця

const TYPES = {
  bug: '🐛 Баг/Помилка', report: '🚨 Скарга на гравця', idea: '💡 Пропозиція',
  payment: '💳 Проблема з платежем', account: '👤 Акаунт', other: '📝 Інше'
};
const PRIORITIES = { low: '🟢 Низький', medium: '🟡 Середній', high: '🔴 Високий' };

// Пам'ять живе, поки сервер «теплий»: цього досить, щоб зупинити повтори
const sent = new Set();
const lastBy = new Map();

const esc = (v, max) => String(v ?? '').slice(0, max).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function plain(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = v.stringValue ?? v.timestampValue ?? null;
  return out;
}

function message(t) {
  const lines = [
    `🎫 <b>Нова заявка ${esc(t.ticketId, 40)}</b>`, '',
    TYPES[t.type] || TYPES.other,
    `Пріоритет: <b>${PRIORITIES[t.priority] || PRIORITIES.medium}</b>`, '',
    `👤 Гравець: <b>${esc(t.reporterNick, 40)}</b>`
  ];
  if (t.reporterEmail) lines.push(`📧 Email: ${esc(t.reporterEmail, 80)}`);
  if (t.reportedNick) lines.push(`🚨 На кого: <b>${esc(t.reportedNick, 40)}</b>`);
  lines.push('', `📌 <b>${esc(t.subject, 120)}</b>`, '', `<i>${esc(t.description, 450)}</i>`);
  return lines.join('\n');
}

const ownImage = url => typeof url === 'string'
  && url.startsWith('https://firebasestorage.googleapis.com/v0/b/' + PROJECT + '.');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD' });
  const bot = process.env.TG_BOT_TOKEN, chat = process.env.TG_CHAT_ID;
  if (!bot || !chat) { console.error('Не задано TG_BOT_TOKEN або TG_CHAT_ID'); return res.status(503).json({ error: 'NOT_CONFIGURED' }); }

  const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
  const id = req.body && req.body.id;
  if (!token || typeof id !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(id)) return res.status(400).json({ error: 'BAD_REQUEST' });
  if (sent.has(id)) return res.status(200).json({ ok: true });

  try {
    // базу читаємо від імені самого гравця: правила віддадуть лише його власну заявку
    const doc = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/support_tickets/${id}`,
      { headers: { Authorization: 'Bearer ' + token } });
    if (!doc.ok) return res.status(doc.status === 404 ? 404 : 403).json({ error: 'NO_TICKET' });
    const data = await doc.json(), t = plain(data.fields);
    if (!(Date.now() - Date.parse(data.createTime) < MAX_AGE)) return res.status(409).json({ error: 'OLD' });
    const who = t.reporterUid || '';
    if (Date.now() - (lastBy.get(who) || 0) < PER_USER) return res.status(429).json({ error: 'WAIT' });
    if (sent.size > 5000) sent.clear();
    if (lastBy.size > 5000) lastBy.clear();
    sent.add(id); lastBy.set(who, Date.now());

    const text = message(t);
    const call = (method, body) => fetch(`https://api.telegram.org/bot${bot}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, parse_mode: 'HTML', ...body })
    });
    let r = ownImage(t.screenshotUrl) ? await call('sendPhoto', { photo: t.screenshotUrl, caption: text }) : null;
    if (!r || !r.ok) r = await call('sendMessage', { text, disable_web_page_preview: true });      // картинка не пройшла - хоча б текст
    if (!r.ok) { sent.delete(id); lastBy.delete(who); console.error('Telegram', r.status); return res.status(502).json({ error: 'TELEGRAM' }); }
    return res.status(200).json({ ok: true });
  } catch (e) {
    sent.delete(id);
    console.error('support-notify:', e.name);             // без тексту помилки: у ньому може бути адреса з токеном
    return res.status(502).json({ error: 'NETWORK' });
  }
};
