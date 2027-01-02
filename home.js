// Головна: танк, що крутиться, і перевірка броні
(() => {
  const en = () => tbLang() === 'en', $ = id => document.getElementById(id), T = (u, e) => en() ? e : u;
  const name = t => en() && t.en || t.name, byId = id => TB_TANKS.find(t => t.id === id);

  /* ---------- обертання: 24 кадри по 15° ---------- */
  const SPIN = ['HT_Oplot', 'HT_Tiger_I', 'TD_Jagdpanther', 'MT_Merkava_4'], N = 24;
  const box = $('turn'), ctx = box.querySelector('canvas').getContext('2d'), sets = {};
  let cur = SPIN[0], angle = 0;
  const load = id => sets[id] ??= Array.from({ length: N }, (_, i) => { const m = new Image(); m.onload = draw; m.src = `assets/spin/${id}_${String(i).padStart(2, '0')}.webp`; return m; });
  function draw() {
    const i = ((Math.round(angle) % N) + N) % N, m = sets[cur]?.[i];
    if (!m?.complete || !m.naturalWidth) return;
    ctx.clearRect(0, 0, 960, 520); ctx.drawImage(m, 0, 0, 960, 520);
    box.setAttribute('aria-valuenow', i * 15);
  }
  const STAT = [['Міцність', 'Health', v => v.toLocaleString('uk-UA')], ['Броня', 'Armour', v => v + T(' мм', ' mm')], ['Урон', 'Damage', v => v], ['Пробиття', 'Penetration', v => v + T(' мм', ' mm')], ['Перезарядка', 'Reload', v => v.toLocaleString(en() ? 'en' : 'uk-UA') + T(' с', ' s')], ['Швидкість', 'Speed', v => Math.round(v * 3.6) + T(' км/год', ' km/h')]];
  function card() {
    const t = byId(cur), c = TB_CLASS[tbClass(t)];
    $('t-name').textContent = name(t);
    $('t-class').textContent = `${T(...c)}, ${T('рівень', 'tier')} ${t.tier}`;
    $('t-nums').innerHTML = STAT.map(([u, e, f], i) => `<div><dt>${T(u, e)}</dt><dd>${f(t.v[i])}</dd></div>`).join('');
    $('pick').innerHTML = SPIN.map(id => `<button type="button" data-id="${id}" aria-pressed="${id === cur}">${name(byId(id))}</button>`).join('');
  }
  $('pick').onclick = e => { const id = e.target.dataset.id; if (!id) return; cur = id; load(id); card(); draw(); $('pick').querySelector(`[data-id="${id}"]`).focus(); };
  let from = null;
  box.onpointerdown = e => { from = [e.clientX, angle]; box.setPointerCapture(e.pointerId); };
  box.onpointermove = e => { if (!from) return; angle = from[1] + (e.clientX - from[0]) / box.clientWidth * N; draw(); };
  box.onpointerup = box.onpointercancel = () => from = null;
  box.onkeydown = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { angle += d; draw(); e.preventDefault(); } };
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { load(cur); draw(); o.disconnect(); } }, { rootMargin: '600px' }).observe(box);

  /* ---------- броня: ефективна = товщина / cos(кут), понад 68° рикошет, пробиття ±20% ---------- */
  const gun = $('a-gun'), target = $('a-target'), range = $('a-angle');
  function lists() {
    for (const [s, d] of [[gun, 'MT_T34_85'], [target, 'HT_Tiger_I']]) { const was = s.value || d; s.innerHTML = TB_TANKS.map(t => `<option value="${t.id}">${name(t)}</option>`).join(''); s.value = was; }
  }
  function shot() {
    const pen = byId(gun.value).v[3], arm = byId(target.value).v[1], a = +range.value, eff = Math.round(arm / Math.cos(a * Math.PI / 180));
    const ric = a > 68, p = ric ? 0 : Math.max(0, Math.min(1, (pen * 1.2 - eff) / (pen * .4))), pc = Math.round(p * 100);
    const w = 24 + arm * .28, rad = a * Math.PI / 180;
    const r = $('slab-r'); r.setAttribute('width', w); $('slab').setAttribute('transform', `rotate(${a} 300 210)`); r.setAttribute('fill', p > .5 ? '#6f8ba6' : '#9dbbd6');
    const h = $('hole'); h.setAttribute('x2', 300 + w / Math.cos(Math.min(rad, 1.2)) * p); h.style.opacity = p > 0 ? 1 : 0;
    const out = Math.PI + 2 * rad, L = 190;   // відбиття від повернутого листа
    $('bounce').setAttribute('d', ric ? `M300 210L${300 + Math.cos(out) * L} ${210 + Math.sin(out) * L}` : '');
    $('deg').textContent = a + '°';
    const say = $('a-say');
    say.textContent = ric ? T('Рикошет', 'Ricochet') : pc === 100 ? T('Пробив', 'Penetrated') : pc === 0 ? T('Не пробив', 'Bounced off the armour') : T(`Пробиття: ${pc}%`, `${pc}% to penetrate`);
    say.style.color = ric || pc === 0 ? '#9dbbd6' : pc === 100 ? '#ff7d68' : '#e8bc38';
    $('a-why').textContent = ric ? T('Кут більший за 68°, тож снаряд зісковзує незалежно від гармати.', 'Past 68° the shell glances off whatever the gun.')
      : T(`Лист ${arm} мм під кутом працює як ${eff} мм. Снаряд пробиває від ${Math.round(pen * .8)} до ${Math.round(pen * 1.2)} мм.`, `At this angle the ${arm} mm plate acts like ${eff} mm. The shell goes through ${Math.round(pen * .8)} to ${Math.round(pen * 1.2)} mm.`);
  }
  gun.onchange = target.onchange = range.oninput = shot;
  const all = () => { card(); lists(); shot(); };
  addEventListener('tb-lang', all); all();
})();

// Кадри з гри: перегляд на весь екран, стрілки й свайп
(() => {
  const box = document.getElementById('big'), all = [...document.querySelectorAll('.wall a')];
  if (!box?.showModal) return;
  const img = box.querySelector('img'), note = box.querySelector('p');
  let at = 0, x = null;
  const show = i => { at = (i + all.length) % all.length; const a = all[at], text = tbLang() === 'en' ? a.dataset.enT : a.dataset.ukT; img.src = a.href; img.alt = text; note.textContent = text; };
  all.forEach((a, i) => a.onclick = e => { e.preventDefault(); show(i); box.showModal(); });
  box.onclick = e => { const b = e.target.closest('button'); if (b?.dataset.d) show(at + +b.dataset.d); else if (b || e.target === box) box.close(); };
  box.onkeydown = e => { if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); };
  box.onpointerdown = e => x = e.clientX;
  box.onpointerup = e => { if (x !== null && Math.abs(e.clientX - x) > 60) show(at + (e.clientX < x ? 1 : -1)); x = null; };
})();
