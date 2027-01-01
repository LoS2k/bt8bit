// Підтвердження пошти перед публікацією. Те саме перевіряють правила бази: ця сторінка лише пояснює й надсилає лист.
import { sendEmailVerification, reload } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';

const T = (uk, en) => (window.tbLang && window.tbLang() === 'en' ? en : uk);
const back = () => ({ url: location.origin + '/profile.html' });

async function ready(user) {
  if ((await user.getIdTokenResult()).claims.email_verified) return true;
  await reload(user);
  if (!user.emailVerified) return false;
  await user.getIdToken(true);                  // новий вхід уже з позначкою «пошту підтверджено»
  return true;
}

// Лист одразу після реєстрації
export async function welcome(user, auth) {
  auth.languageCode = T('uk', 'en');
  try { await sendEmailVerification(user, back()); } catch { await sendEmailVerification(user); }
}

// true - можна публікувати. Інакше показує віконце й чекає, поки гравець підтвердить або закриє
export async function confirmed(user, auth) {
  if (!user) return false;
  try { if (await ready(user)) return true; } catch { /* немає мережі: далі скаже саме віконце */ }
  return new Promise(done => {
    const d = document.createElement('dialog');
    d.style.cssText = 'margin:auto;max-width:440px;width:calc(100% - 32px);padding:26px;border:1px solid var(--line);background:var(--deck);color:var(--snow);font:400 17px/1.5 var(--sans)';
    d.innerHTML = `<h2 style="margin:0 0 10px;font:800 30px/1.1 var(--cond);color:var(--gold)">${T('Підтверди пошту', 'Confirm your email')}</h2>
      <p style="margin:0 0 8px">${T('Публікувати можуть лише гравці з підтвердженою поштою. Так ми не пускаємо ботів. Це потрібно зробити один раз.', 'Only players with a confirmed email can post. This keeps bots out. You do it once.')}</p>
      <p style="margin:0 0 16px;overflow-wrap:anywhere"><b data-mail></b></p>
      <p data-note role="status" style="margin:0 0 16px;color:var(--gold);min-height:1.5em"></p>
      <div style="display:flex;flex-wrap:wrap;gap:10px"></div>`;
    d.querySelector('[data-mail]').textContent = user.email || '';
    const note = d.querySelector('[data-note]'), row = d.lastElementChild;
    const button = (text, back, color, act) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = text; b.onclick = () => act(b);
      b.style.cssText = `flex:1 1 150px;min-height:46px;padding:8px 14px;border:0;cursor:pointer;background:${back};color:${color};font:700 17px/1.2 var(--sans)`;
      row.append(b);
    };
    const end = ok => { d.close(); d.remove(); done(ok); };
    button(T('Надіслати лист', 'Send the email'), 'var(--gold)', 'var(--navy)', async b => {
      b.disabled = true;
      try { await welcome(user, auth); note.textContent = T('Лист надіслано. Перевір також «Спам»', 'Sent. Check the spam folder too'); }
      catch (e) { note.textContent = e.code === 'auth/too-many-requests' ? T('Лист уже надсилали. Зачекай кілька хвилин', 'Already sent. Wait a few minutes') : T('Не вдалося надіслати. Спробуй пізніше', 'Could not send. Try later'); }
      setTimeout(() => { b.disabled = false; }, 30000);
    });
    button(T('Я підтвердив', 'I confirmed'), 'var(--plate)', 'var(--snow)', async () => {
      try { if (await ready(user)) return end(true); note.textContent = T('Поки не підтверджено. Натисни посилання в листі', 'Not confirmed yet. Open the link in the email'); }
      catch { note.textContent = T('Немає зв\'язку. Спробуй ще раз', 'No connection. Try again'); }
    });
    button(T('Пізніше', 'Later'), 'transparent', 'var(--steel)', () => end(false));
    d.addEventListener('cancel', e => { e.preventDefault(); end(false); });
    document.body.append(d);
    d.showModal();
  });
}
