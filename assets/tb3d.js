// Спільна шапка й підвал. Підключається першим рядком у <body>.
(() => {
  const page = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index';
  const links = [
    ['tanks', 'Танки', 'Tanks'], ['index.html#modes', 'Режими', 'Modes'], ['index.html#rating', 'Рейтинг', 'Leaderboard'], ['front', 'Мапа кланів', 'Clan map'],
    ['forum', 'Форум', 'Forum'], ['market', 'Ринок', 'Market'], ['gallery', 'Галерея', 'Gallery'], ['workshop', 'Майстерня', 'Workshop'], ['support', 'Підтримка', 'Support']
  ];
  const href = p => p.includes('.html') ? p : p + '.html';
  const t = (uk, en) => `<span data-uk="${uk}" data-en="${en}">${uk}</span>`;
  const head = document.createElement('header');
  head.className = 'top';
  head.innerHTML = `<a class="brand" href="index.html">Tanks Battles 3D</a>
    <div class="links" id="top-links">${links.map(([p, uk, en]) => `<a href="${href(p)}"${p === page ? ' aria-current="page"' : ''}>${t(uk, en)}</a>`).join('')}</div>
    <div class="lang" role="group" aria-label="Мова"><button type="button" data-l="uk">УКР</button><button type="button" data-l="en">ENG</button></div>
    <a class="me" href="profile.html">${t('Кабінет', 'Account')}</a>
    <button class="open" type="button" aria-label="Меню" aria-controls="top-links" aria-expanded="false"><i></i><i></i><i></i></button>`;
  document.currentScript.before(head);
  const open = head.querySelector('.open');
  const menu = on => { head.classList.toggle('on', on); open.setAttribute('aria-expanded', on); document.body.style.overflow = on ? 'hidden' : ''; };
  open.onclick = () => menu(!head.classList.contains('on'));
  head.querySelector('.links').onclick = e => { if (e.target.closest('a')) menu(false); };
  addEventListener('keydown', e => { if (e.key === 'Escape') menu(false); });

  const read = () => { try { return localStorage.getItem('bt8bit_lang') || 'uk'; } catch { return 'uk'; } };
  const show = l => {
    document.documentElement.lang = l;
    document.querySelectorAll('[data-uk]').forEach(e => { e.textContent = e.dataset[l] ?? e.dataset.uk; });
    head.querySelectorAll('[data-l]').forEach(b => b.setAttribute('aria-pressed', b.dataset.l === l));
  };
  window.tbLang = read;
  window.tbShow = () => show(read());
  head.querySelector('.lang').onclick = e => {
    const l = e.target.dataset.l;
    if (!l) return;
    try { localStorage.setItem('bt8bit_lang', l); } catch {}
    show(l);
    for (const f of ['setLang', 'setGalleryLang', 'setProfileLang']) if (typeof window[f] === 'function') window[f](l);
    dispatchEvent(new CustomEvent('tb-lang', { detail: l }));
  };

  // лічильник відвідувань: сторінка лише каже серверу, чи людина тут уперше взагалі й уперше сьогодні
  try {
    const day = new Date().toISOString().slice(0, 10), last = localStorage.getItem('tb_seen');
    if (last !== day) {
      localStorage.setItem('tb_seen', day);
      fetch('/api/pulse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ever: !last, today: true }), keepalive: true }).catch(() => {});
    } else if (!sessionStorage.getItem('tb_open')) fetch('/api/pulse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {});
    sessionStorage.setItem('tb_open', '1');
  } catch {}

  addEventListener('DOMContentLoaded', () => {
    document.querySelector('body > footer')?.remove();
    const end = document.createElement('footer');
    end.className = 'end';
    const list = a => `<ul>${a.map(([h, uk, en]) => `<li><a href="${h}"${h.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${t(uk, en)}</a></li>`).join('')}</ul>`;
    end.innerHTML = `<div><div class="brand">Tanks Battles 3D</div><p>${t('Танкові бої для Android. Гру робить незалежний розробник в Україні.', 'Tank battles for Android, made by an independent developer in Ukraine.')}</p></div>
      <div><h2>${t('Гра', 'Game')}</h2>${list([['index.html#download', 'Стан розробки', 'Development status'], ['tanks.html', 'Усі танки', 'All tanks'], ['index.html#modes', 'Режими', 'Modes'], ['index.html#rating', 'Рейтинг', 'Leaderboard']])}</div>
      <div><h2>${t('Спільнота', 'Community')}</h2>${list([['https://t.me/tanks_battles_3d', 'Telegram', 'Telegram'], ['https://discord.gg/Rezw5FSMUC', 'Discord', 'Discord'], ['https://www.youtube.com/@Los_2k', 'YouTube', 'YouTube'], ['forum.html', 'Форум', 'Forum']])}</div>
      <div><h2>${t('Допомога', 'Help')}</h2>${list([['support.html', 'Написати в підтримку', 'Contact support'], ['mailto:tanksbattles3d@gmail.com', 'Пошта', 'Email'], ['delete-account.html', 'Видалення акаунта', 'Delete account'], ['terms.html', 'Угода користувача', 'Terms of use'], ['privacy.html', 'Приватність', 'Privacy']])}</div>
      <p class="last">© ${new Date().getFullYear()} Tanks Battles 3D</p>`;
    document.body.append(end);
    window.tbShow();
  });
})();
