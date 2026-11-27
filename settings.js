(async function () {
  const opt = (pairs) => pairs.map(([v, l]) => ({ v, l }));
  const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // One spring for all UI motion (same physics as the lyrics).
  const sp = WLRenderer.spring(300, 19, 1);
  document.documentElement.style.setProperty('--spring', sp.easing);
  document.documentElement.style.setProperty('--spring-d', sp.duration + 'ms');
  const pop = (el, scale) => { if (!reduce() && el.animate) el.animate([{ transform: `scale(${scale || 1.22})` }, { transform: 'scale(1)' }], { duration: sp.duration, easing: sp.easing }); };

  const TABS = [
    { id: 'look', label: 'Appearance', cards: [
      { title: 'Background', items: [
        { k: 'bg', t: 'bgs', wide: true, o: [['black', 'Pure Black', '#000000'], ['white', 'White', '#ffffff'], ['gray', 'Light Gray', '#d3d3d3'], ['cover', 'Cover Art', 'conic-gradient(from 210deg at 50% 50%,#ff7a59,#ff4f9a,#5b3df5,#39d0ff,#ff7a59)']] }
      ] },
      { title: 'Effects', items: [
        { k: 'blurGlass', label: 'Frosted glass', hint: 'A soft glass panel that blurs lyrics as they scroll through it', t: 'check' }
      ] },
      { title: 'Typography', items: [
        { k: 'font', label: 'Font', hint: 'Devanagari lyrics automatically use Kohinoor Devanagari', t: 'font' },
        { k: 'bubbleSize', label: 'Message size', t: 'range', min: 2, max: 6, step: 0.1, fmt: (v) => v.toFixed(1) }
      ] }
    ] },
    { id: 'chat', label: 'Messages', cards: [
      { title: 'Chat', items: [
        { k: 'keepLines', label: 'Previous lines visible', hint: 'How many earlier lyric messages stay on screen', t: 'range', min: 0, max: 8, step: 1, fmt: (v) => v },
        { k: 'showBack', label: 'Background vocals', hint: 'Shown as blue sent messages', t: 'check' }
      ] },
      { title: 'Interface', items: [
        { k: 'showHeader', label: 'Song header', t: 'check' },
        { k: 'showProgress', label: 'Progress bar', t: 'check' },
        { k: 'showHint', label: 'Close hint', t: 'check' }
      ] }
    ] },
    { id: 'lyrics', label: 'Lyrics', cards: [
      { title: 'Timing', items: [
        { k: 'nudge', label: 'Global timing offset', hint: 'For one song, press Ctrl+Alt+← / → while it plays', t: 'range', min: -2000, max: 2000, step: 50, fmt: (v) => (v > 0 ? '+' : '') + v + ' ms' }
      ] },
      { title: 'Source', items: [
        { k: 'lyricsServer', label: 'Extra lyrics server', hint: 'Optional. Any LRCLIB-compatible address, tried before LRCLIB.', t: 'text', ph: 'https://…/api/' },
        { k: 'notifications', label: 'Lyrics notifications', hint: 'Warn when lyrics or word sync are missing', t: 'check' }
      ] },
      { title: 'App', items: [
        { k: 'displays', label: 'Show on', t: 'seg', o: opt([['primary', 'Main display'], ['all', 'All displays']]) },
        { k: 'startAtLogin', label: 'Start with Windows', t: 'check' }
      ] }
    ] }
  ];

  let S = await window.wl.getSettings();
  const preview = WLRenderer.create(document.getElementById('preview'), { idleText: '' });
  const demo = WLRenderer.buildDemo();
  preview.setSettings(S); preview.setTrack(demo); preview.setArt(WLRenderer.buildDemoArt(document));
  let started = performance.now();
  const loopLen = demo.dur + 2500;
  setInterval(() => preview.setTime((performance.now() - started) % loopLen, true), 100);
  document.getElementById('restart').onclick = () => { started = performance.now(); };
  document.getElementById('full').onclick = () => window.wl.showOverlay(true);
  document.getElementById('reset').onclick = () => { if (confirm('Reset appearance settings to defaults?')) window.wl.resetSettings(); };

  const push = (patch) => { Object.assign(S, patch); preview.setSettings(patch); window.wl.setSettings(patch); refresh(); };

  /* ---------- controls ---------- */
  const refs = [];
  function control(it) {
    const wrap = document.createElement('div'); wrap.className = 'c';
    const val = document.createElement('span'); val.className = 'val';
    let set;
    if (it.t === 'bgs') {
      const grid = document.createElement('div'); grid.className = 'bgs';
      const btns = it.o.map(([v, name, css]) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'bgo';
        const sw = document.createElement('i'); sw.style.background = css; const lab = document.createElement('span'); lab.textContent = name;
        b.append(sw, lab); b.onclick = () => { push({ [it.k]: v }); pop(sw, 1.08); }; grid.appendChild(b); return [v, b];
      });
      wrap.appendChild(grid); set = (v) => btns.forEach(([ov, b]) => b.setAttribute('aria-pressed', String(ov === v)));
    } else if (it.t === 'font') {
      const sel = document.createElement('select');
      const add = document.createElement('button'); add.type = 'button'; add.className = 'mini'; add.textContent = 'Add your own…';
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'mini'; rm.textContent = 'Remove';
      sel.onchange = () => push({ [it.k]: sel.value });
      add.onclick = async () => { await window.wl.pickFont(); };
      rm.onclick = () => window.wl.clearFont();
      wrap.append(sel, add, rm);
      set = (v) => {
        const base = [['sf', 'SF UI'], ['system', 'Segoe UI']];
        if (S.customFontName) base.push(['custom', 'Yours: ' + S.customFontName]);
        sel.textContent = '';
        base.forEach(([ov, l]) => { const op = document.createElement('option'); op.value = ov; op.textContent = l; sel.appendChild(op); });
        sel.value = v; rm.style.display = S.customFontName ? '' : 'none';
      };
    } else if (it.t === 'seg') {
      const seg = document.createElement('div'); seg.className = 'seg';
      const btns = it.o.map((o) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = o.l; b.onclick = () => push({ [it.k]: o.v }); seg.appendChild(b); return [o.v, b]; });
      wrap.appendChild(seg); set = (v) => btns.forEach(([ov, b]) => b.setAttribute('aria-pressed', String(ov === v)));
    } else if (it.t === 'check') {
      const lab = document.createElement('label'); lab.className = 'sw';
      const inp = document.createElement('input'); inp.type = 'checkbox'; const s = document.createElement('span');
      inp.onchange = () => push({ [it.k]: inp.checked }); lab.append(inp, s); wrap.appendChild(lab); set = (v) => { inp.checked = !!v; };
    } else if (it.t === 'range') {
      const inp = document.createElement('input'); inp.type = 'range'; inp.min = it.min; inp.max = it.max; inp.step = it.step;
      const pct = () => inp.style.setProperty('--pct', ((inp.value - it.min) / (it.max - it.min) * 100) + '%');
      inp.oninput = () => { pct(); push({ [it.k]: Number(inp.value) }); pop(val, 1.18); };
      wrap.append(inp, val); set = (v) => { inp.value = v; pct(); val.textContent = it.fmt ? it.fmt(Number(v)) : v; };
    } else if (it.t === 'text') {
      const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = it.ph || ''; inp.spellcheck = false;
      inp.onchange = () => push({ [it.k]: inp.value.trim() }); wrap.appendChild(inp); set = (v) => { if (document.activeElement !== inp) inp.value = v; };
    }
    return { wrap, set };
  }

  function buildRow(it) {
    const row = document.createElement('div'); row.className = 'row';
    if (it.wide) row.classList.add('wide');
    const c = control(it);
    if (it.label) {
      const l = document.createElement('div'); l.className = 'l';
      const b = document.createElement('b'); b.textContent = it.label; l.appendChild(b);
      if (it.hint) { const sm = document.createElement('small'); sm.textContent = it.hint; l.appendChild(sm); }
      row.append(l, c.wrap);
    } else row.append(c.wrap);
    refs.push({ it, row, set: c.set });
    return row;
  }

  const content = document.getElementById('content'), tabsEl = document.getElementById('tabs'), ind = document.getElementById('ind');
  const tabRefs = [];
  let activeTab = 'look', indBox = null;

  TABS.forEach((tab) => {
    const btn = document.createElement('button'); btn.className = 'tab'; btn.setAttribute('role', 'tab'); btn.textContent = tab.label;
    btn.onclick = () => { if (activeTab !== tab.id) { activeTab = tab.id; show(); } };
    tabsEl.appendChild(btn);
    const pane = document.createElement('div'); pane.className = 'pane';
    tab.cards.forEach((card, i) => {
      const c = document.createElement('div'); c.className = 'card'; c.style.setProperty('--i', i);
      if (card.title) { const h = document.createElement('h3'); h.textContent = card.title; c.appendChild(h); }
      card.items.forEach((it) => c.appendChild(buildRow(it)));
      pane.appendChild(c);
    });
    content.appendChild(pane);
    tabRefs.push({ tab, btn, pane });
  });

  function moveIndicator(btn, animate) {
    const to = { x: btn.offsetLeft, w: btn.offsetWidth };
    if (animate && indBox && ind.animate && !reduce()) {
      const x0 = indBox.x, w0 = indBox.w;
      ind.animate([{ transform: `translateX(${x0}px)`, width: w0 + 'px' }, { transform: `translateX(${to.x}px)`, width: to.w + 'px' }], { duration: sp.duration, easing: sp.easing });
    }
    ind.style.transform = `translateX(${to.x}px)`; ind.style.width = to.w + 'px'; indBox = to;
  }

  function show() {
    tabRefs.forEach(({ tab, btn, pane }) => {
      const on = tab.id === activeTab;
      btn.setAttribute('aria-selected', String(on));
      if (on) { pane.hidden = false; pane.classList.remove('enter'); void pane.offsetWidth; pane.classList.add('enter'); moveIndicator(btn, true); }
      else pane.hidden = true;
    });
    content.scrollTop = 0;
  }

  function refresh() {
    refs.forEach(({ it, row, set }) => { set(S[it.k]); row.hidden = !!(it.showIf && !it.showIf(S)); });
  }

  window.wl.onFont((f) => preview.setCustomFont(f.b64));
  window.wl.onSettings((s) => { S = Object.assign({}, s); preview.setSettings(S); refresh(); });
  refresh();
  show();
  moveIndicator(tabRefs[0].btn, false);
})();
