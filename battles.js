// Календар активності та стрічка боїв. ККД рахує гра (Scripts/Skill.cs), тут лише показ.
(() => {
  const T = (u, e) => tbLang() === 'en' ? e : u, lang = () => T('uk-UA', 'en-GB'), num = n => Math.round(n || 0).toLocaleString(lang());
  const pad = n => String(n).padStart(2, '0'), key = d => `d${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const plural = (n, a, b, c) => { const t = n % 10, h = n % 100; return t === 1 && h !== 11 ? a : t > 1 && t < 5 && (h < 12 || h > 14) ? b : c; };
  const fights = n => T(`${n} ${plural(n, 'бій', 'бої', 'боїв')}`, `${n} ${n === 1 ? 'battle' : 'battles'}`);
  const SCALE = [[2500, '#b266ff', 'винятково', 'exceptional'], [1900, '#5b9bff', 'відмінно', 'excellent'], [1400, '#26bebe', 'дуже добре', 'very good'], [1000, '#4fb56c', 'добре', 'good'], [700, '#e8bc38', 'звичайно', 'average'], [400, '#ec8232', 'слабко', 'weak'], [0, '#e0523c', 'погано', 'poor']];
  const grade = s => SCALE.find(x => s >= x[0]) || SCALE[6];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  const ago = at => {
    const s = Math.max(0, Date.now() / 1000 - at), f = new Intl.RelativeTimeFormat(lang(), { numeric: 'auto' });
    return s < 3600 ? f.format(-Math.max(1, Math.round(s / 60)), 'minute') : s < 86400 ? f.format(-Math.round(s / 3600), 'hour') : s < 86400 * 14 ? f.format(-Math.round(s / 86400), 'day') : new Date(at * 1000).toLocaleDateString(lang(), { day: 'numeric', month: 'short', year: 'numeric' });
  };

  // days: {d20270101: 14}. Рік тижнями зліва направо, понеділок угорі
  function heat(box, days) {
    const now = new Date(); now.setHours(12, 0, 0, 0);
    const start = new Date(now); start.setDate(start.getDate() - 364); start.setDate(start.getDate() - (start.getDay() + 6) % 7);
    const all = []; for (const d = new Date(start); d <= now; d.setDate(d.getDate() + 1)) all.push([new Date(d), days?.[key(d)] || 0]);
    const played = all.filter(d => d[1]), sum = played.reduce((a, d) => a + d[1], 0), top = Math.max(4, ...played.map(d => d[1])) ;
    const level = n => n ? Math.min(4, 1 + Math.floor((n - 1) / top * 4)) : 0;
    let best = 0, run = 0, cur = 0; all.forEach(d => { run = d[1] ? run + 1 : 0; best = Math.max(best, run); }); cur = run;
    if (!cur && all.length > 1) for (let i = all.length - 2; i >= 0 && all[i][1]; i--) cur++;      // сьогодні ще не грав
    const months = []; let last = -1;
    all.forEach(([d], i) => { if (i % 7 === 0 && d.getMonth() !== last) { last = d.getMonth(); months.push(`<span style="grid-column:${i / 7 + 1}">${d.toLocaleDateString(lang(), { month: 'short' })}</span>`); } });
    if (months.length > 12) months.shift();
    const wd = T(['Пн', 'Ср', 'Пт'], ['Mon', 'Wed', 'Fri']);
    box.innerHTML = `<p class="heat-say">${sum ? `${T('За рік', 'This year')}: ${fights(sum)}. ${T('У середньому', 'On average')} ${(sum / played.length).toLocaleString(lang(), { maximumFractionDigits: 1 })} ${T('за ігровий день.', 'per day played.')}` : T('Зіграй перший бій, і тут зʼявиться твоя активність.', 'Play your first battle and your activity will appear here.')}</p>
      <div class="heat-in" tabindex="0" role="img" aria-label="${T('Активність за рік', 'Activity this year')}: ${fights(sum)}"><div class="heat-m">${months.join('')}</div><div class="heat-w"><span>${wd[0]}</span><span>${wd[1]}</span><span>${wd[2]}</span></div>
      <div class="heat-g">${all.map(([d, n]) => `<i data-l="${level(n)}" data-s="${n ? fights(n) : T('Без боїв', 'No battles')}, ${d.toLocaleDateString(lang(), { day: 'numeric', month: 'long', year: 'numeric' })}"></i>`).join('')}</div></div>
      <div class="heat-b"><span class="heat-t" aria-live="polite"></span><span class="heat-k">${T('менше', 'less')} <i data-l="0"></i><i data-l="1"></i><i data-l="2"></i><i data-l="3"></i><i data-l="4"></i> ${T('більше', 'more')}</span></div>
      <dl class="heat-n"><div><dt>${T('Поточна серія', 'Current streak')}</dt><dd>${cur} ${T(plural(cur, 'день', 'дні', 'днів'), cur === 1 ? 'day' : 'days')}</dd></div><div><dt>${T('Найдовша серія', 'Longest streak')}</dt><dd>${best} ${T(plural(best, 'день', 'дні', 'днів'), best === 1 ? 'day' : 'days')}</dd></div><div><dt>${T('Ігрових днів', 'Days played')}</dt><dd>${played.length}</dd></div></dl>`;
    const tip = box.querySelector('.heat-t'), g = box.querySelector('.heat-g');
    g.onpointerover = g.onclick = e => { if (!e.target.dataset.s) return; g.querySelector('.on')?.classList.remove('on'); e.target.classList.add('on'); tip.textContent = e.target.dataset.s; };
    const inner = box.querySelector('.heat-in'); inner.scrollLeft = inner.scrollWidth;
  }

  const MODE = ['5×5', '10×10', T('Одеса', 'Odesa'), T('Хвилі', 'Waves'), T('Взвод', 'Platoon'), T('Конвой', 'Convoy')];
  const cell = (v, u, e, cls = '') => `<div class="${cls}"><dd>${v}</dd><dt>${T(u, e)}</dt></div>`;
  function feed(box, list) {
    if (!list?.length) { box.innerHTML = `<p class="heat-say">${T('Тут зʼявляться твої бої. Потрібна нова версія гри: вона записує кожен бій окремо.', 'Your battles will appear here. You need the new game version, which records every battle.')}</p>`; return; }
    box.innerHTML = list.map(b => {
      const t = (window.TB_TANKS || []).find(x => x.id === b.tank), win = b.result > 0, lost = b.result < 0, s = +b.skill, g = grade(s);
      const pic = t ? `<img loading="lazy" src="assets/tanks/${t.id}.webp" alt="">` : '<span></span>';
      const min = `${Math.floor((b.sec || 0) / 60)}:${pad((b.sec || 0) % 60)}`;
      return `<article class="fight ${win ? 'win' : lost ? 'lost' : ''}">
        <div class="f-map"><b>${esc(b.map || T('Бій', 'Battle'))}</b><span>${MODE[b.mode] || ''}${b.clan ? T(', кланова', ', clan') : ''}</span><span>${ago(b.at)}</span></div>
        <div class="f-res"><b>${win ? T('Перемога', 'Win') : lost ? T('Поразка', 'Loss') : T('Нічия', 'Draw')}</b><span>${min}</span><span>${b.survived ? T('вижив', 'survived') : T('знищений', 'destroyed')}</span></div>
        <div class="f-tank">${pic}<div><b>${esc(t ? T(t.name, t.en || t.name) : b.tank)}</b><span>${t ? T('рівень ', 'tier ') + t.tier : ''}</span></div></div>
        <dl class="f-num">${cell(num(b.damage), 'урон', 'damage', 'big')}${cell(num(b.kills), 'фраги', 'kills')}${cell(num(b.blocked), 'заблоковано', 'blocked')}${cell(num(b.assist), 'допомога', 'assist')}${cell(num(b.spotted), 'засвітив', 'spotted')}${cell(`${b.shots | 0}/${b.hits | 0}/${b.pens | 0}`, 'постріли/влучання/пробиття', 'shots/hits/pens', 'wide')}${cell(num(b.xp), 'досвід', 'XP')}</dl>
        ${s >= 0 && b.skill != null ? `<div class="f-kkd" style="background:${g[1]}" title="${T('ККД бою', 'Battle score')}: ${T(g[2], g[3])}"><b>${s}</b><span>${T('ККД', 'score')}</span></div>` : '<div></div>'}
      </article>`;
    }).join('');
  }

  function skill(box, p) {
    const n = p.skillBattles || 0, s = n ? Math.round(p.skillSum / n) : 0, g = grade(s);
    box.innerHTML = `${n ? `<div class="kkd" style="background:${g[1]}"><b>${s}</b><span>${T('середній ККД', 'average score')}</span></div>` : ''}
      <div class="kkd-t"><p>${n ? T(`Порахували за ${fights(n)}. ${g[2][0].toUpperCase() + g[2].slice(1)}.`, `Based on ${fights(n)}: ${g[3]}.`) : T('ККД зʼявиться після першого бою в новій версії гри.', 'Your score appears after the first battle in the new game version.')} ${T('1000 означає звичайний бій на цьому танку. Найбільше важить урон, далі фраги, перемога й чи вижив.', '1000 is a typical battle in that tank. Damage counts most, then kills, winning and surviving.')}</p>
      <div class="kkd-s">${[...SCALE].reverse().map(x => `<span style="--c:${x[1]}">${x[0]}+ ${T(x[2], x[3])}</span>`).join('')}</div></div>`;
  }
  window.TB = { heat, feed, skill, esc, grade, dayKey: key };
})();
