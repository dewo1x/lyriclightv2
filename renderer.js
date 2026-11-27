/* Wordlight renderer: iMessage-style lyrics. Shared by the fullscreen overlay and the live preview in Settings. */
(function (root) {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const h32 = (str) => { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const DEVA = /[\u0900-\u097F]/;
  const GAP_MS = 15000, LEAVE_LEAD_MS = 2000;

  const FONTS = {
    sf: '"WLSans","WLDeva","Segoe UI","Nirmala UI",system-ui,sans-serif',
    system: '"Segoe UI Variable Text","Segoe UI","WLDeva","Nirmala UI",system-ui,sans-serif',
    custom: '"WLCustom","WLDeva","Segoe UI","Nirmala UI",system-ui,sans-serif'
  };
  const WEIGHTS = { sf: 800, system: 500, custom: 500 };

  const DEFAULT_SETTINGS = {
    bg: 'cover', blurGlass: false, font: 'sf', bubbleSize: 3.4, keepLines: 3,
    showBack: true, showHeader: true, showProgress: true, showHint: true, notifications: true, nudge: 0
  };

  /* ---------- motion helpers ---------- */
  const mq = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let REDUCED = !!(mq && mq.matches);
  if (mq && mq.addEventListener) mq.addEventListener('change', (e) => { REDUCED = e.matches; });

  // A real damped spring, sampled into a CSS linear() easing so it runs on the compositor.
  const springCache = {};
  function spring(k, c, m) {
    m = m || 1;
    const key = k + '/' + c + '/' + m;
    if (springCache[key]) return springCache[key];
    const w0 = Math.sqrt(k / m), z = c / (2 * Math.sqrt(k * m));
    const dur = clamp(4.6 / (z * w0), 0.35, 1.5), N = 44, pts = [];
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * dur;
      let x;
      if (z < 1) { const wd = w0 * Math.sqrt(1 - z * z); x = 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t)); }
      else x = 1 - Math.exp(-w0 * t) * (1 + w0 * t);
      pts.push(i === N ? '1' : x.toFixed(4));
    }
    return (springCache[key] = { easing: `linear(${pts.join(',')})`, duration: Math.round(dur * 1000) });
  }
  const SPR = { pop: [230, 17, 1], push: [170, 22, 1], soft: [150, 20, 1], note: [210, 17, 1], nudge: [260, 18, 1] };
  const spr = (n) => spring.apply(null, SPR[n]);

  /* ---------- colour helpers ---------- */
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    let h = 0, s = 0;
    if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360; }
    return [h, s, l];
  }
  const hslStr = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
  const vivid = (c) => { const [h, s, l] = rgb2hsl(c[0], c[1], c[2]); return [h, Math.max(s, 0.5), clamp(l, 0.4, 0.56)]; };

  function dominantColors(img, doc) {
    try {
      const c = doc.createElement('canvas'); c.width = c.height = 40;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, 40, 40);
      const d = x.getImageData(0, 0, 40, 40).data, bins = new Map();
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const l = (mx + mn) / 510, sat = mx ? (mx - mn) / mx : 0;
        if (l < 0.1 || l > 0.93) continue;
        const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5), w = 0.35 + sat * 1.3;
        let e = bins.get(key); if (!e) { e = { w: 0, r: 0, g: 0, b: 0 }; bins.set(key, e); }
        e.w += w; e.r += r * w; e.g += g * w; e.b += b * w;
      }
      const arr = [...bins.values()].map((e) => ({ w: e.w, c: [e.r / e.w, e.g / e.w, e.b / e.w] })).sort((a, b) => b.w - a.w);
      const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      const picked = [];
      for (const e of arr) { if (picked.every((p) => dist(p, e.c) > 70)) picked.push(e.c); if (picked.length === 3) break; }
      if (!picked.length) return null;
      const cols = picked.map(vivid);
      while (cols.length < 3) { const b = cols[cols.length - 1]; cols.push([(b[0] + 42) % 360, b[1], b[2]]); }
      return cols.map((c) => hslStr(c[0], c[1], c[2]));
    } catch (e) { return null; }
  }
  const songColors = (h) => [hslStr(h, 0.7, 0.45), hslStr(h + 42, 0.7, 0.5), hslStr(h + 318, 0.65, 0.4)];

  /* ---------- demo content (original lyrics) ---------- */
  function buildDemo() {
    const src = [
      [['we', 240], ['let', 260], ['the', 200], ['lanterns', 640], ['drift', 900], ['away', 1500], ['ooh', 500, 1], ['ooh', 700, 1]],
      [['every', 420], ['flame', 760], ['a', 160], ['promise', 640], ['we', 220], ['never', 520], ['said', 1500]],
      [['so', 300], ['hold', 640], ['on', 320], ['a', 180], ['little', 460], ['longer', 1600]],
      [['stay', 700], ['until', 520], ['the', 240], ['morning', 900], ['comes', 1700]]
    ];
    let c = 800; const lines = [];
    src.forEach((ln, i) => {
      if (i === 3) c += 16000;   // an instrumental break longer than 15 s
      const s = c, w = [];
      ln.forEach(([text, d, back]) => { const it = [text, c, c + d]; if (back) it.push(1); w.push(it); c += d + 20; });
      lines.push({ s, w }); c += 650;
    });
    return { key: 'demo|wordlight', title: 'Paper Lanterns', artist: 'Wordlight Demo', state: 'ready', wordSync: true, lines, dur: c + 200 };
  }
  function buildDemoArt(doc) {
    try {
      const c = doc.createElement('canvas'); c.width = c.height = 240;
      const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 240, 240); g.addColorStop(0, '#ff7a59'); g.addColorStop(1, '#5b3df5');
      x.fillStyle = g; x.fillRect(0, 0, 240, 240);
      [[70, 80, 70, '#ffd36e'], [170, 160, 80, '#ff4f9a'], [150, 50, 45, '#39d0ff']].forEach(([px, py, r, col]) => {
        const rg = x.createRadialGradient(px, py, 0, px, py, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
        x.fillStyle = rg; x.fillRect(0, 0, 240, 240);
      });
      return c.toDataURL('image/jpeg', 0.8);
    } catch (e) { return null; }
  }

  /* ---------- renderer ---------- */
  function create(stage, opts) {
    opts = opts || {};
    const doc = root.document;
    const NS = 'http://www.w3.org/2000/svg';
    stage.classList.add('wl-stage');
    const mk = (cls, parent, tag) => { const e = doc.createElement(tag || 'div'); e.className = cls; (parent || stage).appendChild(e); return e; };

    const bgc = mk('wl-bgc'), cover = mk('wl-cover');
    const layers = [0, 1].map(() => {
      const L = mk('wl-clayer', cover);
      return { el: L, img: mk('wl-cimg', L), blobs: ['k1', 'k2', 'k3'].map((k) => mk('wl-cblob ' + k, L)) };
    });
    const head = mk('wl-head'), av = mk('wl-av', head), hmeta = mk('wl-hmeta', head);
    const bubs = mk('wl-bubs'), glass = mk('wl-glass'), msg = mk('wl-msg'), hint = mk('wl-hint'), toastEl = mk('wl-toast'), prog = mk('wl-progress');
    const notif = mk('wl-notif'); mk('wl-notif-glow', notif); mk('wl-notif-ring', notif); const notifIn = mk('wl-notif-in', notif);
    const bar = doc.createElement('i'); prog.appendChild(bar);
    hint.textContent = opts.hint || '';

    let S = Object.assign({}, DEFAULT_SETTINGS);
    let track = null, flat = [], ranges = [], backs = [], gaps = [], hue = 0, durMs = 0, trackOffset = 0;
    let base = 0, stamp = root.performance.now(), playing = false, alive = true, active = true, looping = false;
    let items = [], curLine = -1, backIdx = -1, ended = false, receipt = null, activeLayer = -1, artUrl = null;
    let driftAnim = null, nTimer = null, toastTimer = null, hintTimer = null, hdrKey = '';
    const notified = new Set();

    const nowMs = () => (playing ? base + (root.performance.now() - stamp) : base);
    const offset = () => S.nudge + trackOffset;

    /* ---------- animation wrapper (reduced motion aware) ---------- */
    function anim(el, frames, o) {
      if (!el || !el.animate) return null;
      if (REDUCED) {
        const f = frames.map((fr) => (fr.opacity !== undefined ? { opacity: fr.opacity } : {}));
        return el.animate(f.some((x) => x.opacity !== undefined) ? f : [{}], { duration: 140, easing: 'ease-out', fill: o.fill, delay: Math.min(o.delay || 0, 120) });
      }
      return el.animate(frames, o);
    }
    function springAnim(el, frames, name, extra) {
      const sp = spr(name);
      return anim(el, frames, Object.assign({ duration: sp.duration, easing: sp.easing, fill: 'backwards' }, extra || {}));
    }

    /* ---------- settings ---------- */
    function applySettings() {
      const st = stage.style;
      st.setProperty('--font', FONTS[S.font] || FONTS.sf);
      st.setProperty('--weight', WEIGHTS[S.font] || 500);
      st.setProperty('--bub-size', S.bubbleSize + 'cqw');
      stage.dataset.bg = S.bg;
      head.style.display = S.showHeader ? '' : 'none';
      hint.style.display = (S.showHint && opts.hint) ? '' : 'none';
      prog.style.display = S.showProgress ? '' : 'none';
      glass.classList.toggle('on', !!S.blurGlass);
      updateDrift();
      trim();
      maybeNotify();
    }
    function setSettings(next) { S = Object.assign({}, S, next || {}); applySettings(); }
    function setTrackOffset(ms) { trackOffset = Number(ms) || 0; }

    function setCustomFont(b64) {
      if (!b64 || !root.FontFace || !root.atob) return;
      try {
        const bin = root.atob(b64), u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        new root.FontFace('WLCustom', u.buffer).load().then((ff) => doc.fonts.add(ff)).catch(() => {});
      } catch (e) { /* unreadable font: the fallback stack is used */ }
    }

    /* ---------- cover art + header ---------- */
    function applyCover(url, cols) {
      const next = activeLayer === 0 ? 1 : 0, L = layers[next];
      L.img.style.backgroundImage = url ? `url("${url}")` : 'none';
      L.img.style.display = url ? '' : 'none';
      ['--k1', '--k2', '--k3'].forEach((v, i) => L.el.style.setProperty(v, cols[i]));
      L.el.classList.remove('idle'); L.el.classList.add('on');
      if (activeLayer >= 0) {
        const old = layers[activeLayer].el; old.classList.remove('on');
        setTimeout(() => { if (!old.classList.contains('on')) old.classList.add('idle'); }, 1500);
      }
      activeLayer = next;
    }
    function setAvatar(url) {
      const i = doc.createElement('i');
      if (url) i.style.backgroundImage = `url("${url}")`;
      av.appendChild(i);
      springAnim(i, [{ opacity: 0, transform: 'scale(.4) rotate(-12deg)' }, { opacity: 1, transform: 'none' }], 'pop');
      const olds = Array.from(av.children).slice(0, -1);
      olds.forEach((o) => { anim(o, [{ opacity: 0, transform: 'scale(1.25)' }], { duration: 380, easing: 'ease-in', fill: 'forwards' }); setTimeout(() => o.remove && o.remove(), 420); });
    }
    function setArt(url) {
      url = url || null;
      if (url === artUrl && activeLayer >= 0) return;
      artUrl = url;
      if (!url) { applyCover(null, songColors(hue)); setAvatar(null); return; }
      const img = new root.Image();
      img.onload = () => { applyCover(url, dominantColors(img, doc) || songColors(hue)); setAvatar(url); };
      img.onerror = () => { applyCover(null, songColors(hue)); setAvatar(null); };
      img.src = url;
    }
    function setHeader(title, artist) {
      const key = title + '|' + artist;
      if (key === hdrKey) return;
      hdrKey = key;
      const olds = Array.from(hmeta.children);
      const m = doc.createElement('div'); m.className = 'wl-hm';
      const b = doc.createElement('b'); b.textContent = title || '';
      const s = doc.createElement('span'); s.textContent = artist || '';
      m.appendChild(b); m.appendChild(s); hmeta.appendChild(m);
      springAnim(m, [{ opacity: 0, transform: 'translateY(-30%) translateY(1.4cqh)' }, { opacity: 1, transform: 'translateY(-50%)' }], 'soft');
      olds.forEach((o) => { anim(o, [{ opacity: 0, transform: 'translateY(-50%) translateY(-1.2cqh)' }], { duration: 320, easing: 'ease-in', fill: 'forwards' }); setTimeout(() => o.remove && o.remove(), 360); });
    }

    /* ---------- message stack ---------- */
    function currentTy(el) {
      if (!root.getComputedStyle) return 0;
      const t = root.getComputedStyle(el).transform;
      const m = t && /matrix\(([^)]+)\)/.exec(t);
      return m ? parseFloat(m[1].split(',')[5]) || 0 : 0;
    }
    function pushStack(h) {
      if (REDUCED || !h || !bubs.animate) return;
      const from = currentTy(bubs) + h;
      if (bubs.getAnimations) bubs.getAnimations().forEach((a) => a.cancel());
      const sp = spr('push');
      bubs.animate([{ transform: `translateY(${from}px)` }, { transform: 'translateY(0px)' }], { duration: sp.duration, easing: sp.easing });
    }
    const relayoutAges = () => items.forEach((it, i) => { it.el.dataset.age = String(Math.min(9, items.length - 1 - i)); });

    function removeItem(it, delay) {
      if (it.gone) return; it.gone = true;
      const a = anim(it.el, [{ opacity: 0, transform: 'translateY(-1.8cqh) scale(.95)', filter: 'blur(3px)' }], { duration: 440, delay: delay || 0, easing: 'cubic-bezier(.4,0,.8,.4)', fill: 'forwards' });
      if (a) a.onfinish = () => it.el.remove(); else it.el.remove();
    }
    function trim() {
      const maxL = Math.max(0, S.keepLines) + 1;
      const lyr = () => items.filter((i) => i.kind === 'line' || i.kind === 'back').length;
      while (lyr() > maxL) {
        const idx = items.findIndex((i) => i.kind === 'line' || i.kind === 'back');
        const [gone] = items.splice(idx, 1); removeItem(gone);
        if (items[idx] && items[idx].kind === 'rcpt') removeItem(items.splice(idx, 1)[0]);
      }
      while (items.length && items[0].kind === 'sys') removeItem(items.shift());
      while (items.length > maxL + 3) removeItem(items.shift());
      relayoutAges();
    }
    function nudgeGlass() {
      if (!S.blurGlass || REDUCED || !glass.animate) return;
      const sp = spr('nudge');
      glass.animate([{ transform: 'translateY(-1.5cqh)' }, { transform: 'translateY(0)' }], { duration: sp.duration, easing: sp.easing, composite: 'add' });
    }
    function pushItem(it, afterIdx, quiet) {
      it.el.dataset.kind = it.kind;
      const at = afterIdx == null ? items.length : afterIdx + 1;
      if (at >= items.length) bubs.appendChild(it.el); else bubs.insertBefore(it.el, items[at].el);
      items.splice(at, 0, it);
      relayoutAges();
      if (quiet) { trim(); return; }
      const cs = root.getComputedStyle ? root.getComputedStyle(it.el) : null;
      const mt = cs ? parseFloat(cs.marginTop) || 0 : 0;
      pushStack((it.el.offsetHeight || 0) + mt);
      if (it.kind === 'line' || it.kind === 'back') {
        springAnim(it.el, [{ transform: 'scale(.52) translateY(2.4cqh)' }, { transform: 'scale(1) translateY(0)' }], 'pop');
        anim(it.el, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out', fill: 'backwards' });
      } else {
        springAnim(it.el, [{ transform: 'scale(.86) translateY(1.4cqh)' }, { transform: 'none' }], 'soft');
        anim(it.el, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out', fill: 'backwards' });
      }
      nudgeGlass();
      trim();
    }

    function makeBubble(wordsIn, kind, quiet) {
      const el = doc.createElement('div'); el.className = 'wl-bub';
      el.dataset.side = kind === 'back' ? 'right' : 'left';
      const words = []; let text = '';
      wordsIn.forEach((w) => {
        const sp = doc.createElement('span'); sp.className = 'wl-bw'; sp.textContent = w.text;
        el.appendChild(sp); el.appendChild(doc.createTextNode(' ')); words.push({ el: sp, t0: w.t0, on: !!quiet }); text += w.text;
        if (quiet) sp.classList.add('on');
      });
      if (DEVA.test(text)) el.classList.add('deva');
      pushItem({ el, kind, words }, undefined, quiet);
    }
    function addLine(li, quiet) {
      if (!ranges[li] || ranges[li][1] < ranges[li][0]) return;
      const ws = [];
      for (let k = ranges[li][0]; k <= ranges[li][1]; k++) ws.push({ text: flat[k].text, t0: flat[k].t0 });
      makeBubble(ws, 'line', quiet);
    }
    function addSys(text) {
      const el = doc.createElement('div'); el.className = 'wl-sys'; el.textContent = text;
      pushItem({ el, kind: 'sys', words: [] });
    }

    /* ---------- completion receipt ---------- */
    function clearReceipt() {
      if (!receipt) return;
      const i = items.indexOf(receipt); if (i >= 0) items.splice(i, 1);
      removeItem(receipt); receipt = null; relayoutAges();
    }
    function showReceipt() {
      const lastMain = flat.length ? flat[flat.length - 1].t1 : -1, lastBack = backs.length ? backs[backs.length - 1].t1 : -1;
      const endsBack = S.showBack && lastBack > lastMain;
      const kind = endsBack ? 'back' : 'line';
      let idx = -1;
      for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === kind) { idx = i; break; }
      if (idx < 0) return;
      const el = doc.createElement('div'); el.className = 'wl-rcpt'; el.dataset.side = endsBack ? 'right' : 'left';
      const label = doc.createElement('span');
      label.textContent = `${endsBack ? 'Delivered' : 'Sent'} · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      const svg = doc.createElementNS ? doc.createElementNS(NS, 'svg') : doc.createElement('svg');
      svg.setAttribute('class', 'wl-ticks'); svg.setAttribute('viewBox', '0 0 20 13');
      ['M1.5 7.2l3.6 3.6L12 2.2', 'M8.6 10.6l.8.8L17.4 2.2'].forEach((d) => {
        const p = doc.createElementNS ? doc.createElementNS(NS, 'path') : doc.createElement('path');
        p.setAttribute('d', d); p.setAttribute('pathLength', '1'); svg.appendChild(p);
      });
      el.appendChild(label); el.appendChild(svg);
      receipt = { el, kind: 'rcpt', words: [] };
      pushItem(receipt, idx);
    }

    /* ---------- notifications ---------- */
    function showNotif(kind, text) {
      clearTimeout(nTimer);
      notif.dataset.k = kind; notifIn.textContent = text;
      if (notif.getAnimations) notif.getAnimations().forEach((a) => a.cancel());
      springAnim(notif, [{ transform: 'translate(-50%,-190%) scale(.88)', opacity: 0 }, { transform: 'translate(-50%,0) scale(1)', opacity: 1 }], 'note', { fill: 'forwards' });
      nTimer = setTimeout(hideNotif, 4800);
    }
    function hideNotif() {
      anim(notif, [{ transform: 'translate(-50%,-80%) scale(.95)', opacity: 0 }], { duration: 440, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' });
    }
    function maybeNotify() {
      if (!active || !S.notifications || !track || !track.key || track.key.indexOf('demo|') === 0) return;
      let kind = null, text = '';
      if (track.state === 'none') { kind = 'err'; text = 'Lyrics not found'; }
      else if (track.state === 'ready' && track.wordSync === false) { kind = 'warn'; text = 'Word-synced lyrics not found'; }
      if (!kind) return;
      const key = track.key + ':' + kind;
      if (notified.has(key)) return;
      if (notified.size > 200) notified.clear();
      notified.add(key); showNotif(kind, text);
    }

    /* ---------- track ---------- */
    function computeGaps() {
      gaps = [];
      const st = [];
      flat.forEach((w) => st.push([w.t0, w.t1]));
      backs.forEach((b) => b.words.forEach((w) => st.push([w.t0, w.t1])));
      st.sort((a, b) => a[0] - b[0]);
      let maxEnd = 0;
      st.forEach((s) => {
        if (s[0] - maxEnd > GAP_MS) gaps.push({ s: maxEnd, e: s[0], entered: false, left: false });
        maxEnd = Math.max(maxEnd, s[1]);
      });
    }

    function setTrack(t) {
      const changed = !track || !t || track.key !== t.key;
      track = t || null; flat = []; ranges = []; backs = []; gaps = []; hue = 0; durMs = 0;
      if (changed) {
        items.slice().reverse().forEach((it, i) => removeItem(it, i * 48));   // staggered upward exit
        items = []; receipt = null; curLine = -1; backIdx = -1; ended = false;
      }
      if (!t || !t.key) { msg.textContent = opts.idleText != null ? opts.idleText : 'Play a song in Spotify'; msg.style.opacity = '1'; setHeader('', ''); return; }
      hue = h32(t.artist + t.title) % 360;
      durMs = t.dur || 0;
      setHeader(t.title, t.artist);
      if (activeLayer < 0 || (!artUrl && changed)) { applyCover(null, songColors(hue)); setAvatar(null); }
      if (t.state === 'ready') {
        msg.style.opacity = '0'; msg.textContent = '';
        t.lines.forEach((l) => {
          const start = flat.length; let ph = null;
          l.w.forEach((w) => {
            if (w[3]) { if (!ph) { ph = { t0: w[1], t1: w[2], words: [] }; backs.push(ph); } ph.words.push({ text: w[0], t0: w[1], t1: w[2] }); ph.t1 = w[2]; }
            else { ph = null; flat.push({ text: w[0], t0: w[1], t1: w[2], li: ranges.length }); }
          });
          ranges.push([start, flat.length - 1]);
        });
        computeGaps();
      } else {
        const txt = { loading: 'Finding lyrics…', none: S.notifications ? '' : 'No synced lyrics for this song', instrumental: '♪' }[t.state] || '';
        msg.textContent = txt; msg.style.opacity = txt ? '1' : '0';
      }
      maybeNotify();
    }

    function setTime(pos, pl) {
      const c = nowMs();
      if (!pl || Math.abs(pos - c) > 400) base = pos; else base = c + (pos - c) * 0.25;
      playing = !!pl; stamp = root.performance.now();
      if (active && !looping) start();
    }
    function setDuration(ms) { if (ms > 0) durMs = ms; }

    function toast(text) {
      toastEl.textContent = text; toastEl.classList.add('show');
      clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1500);
    }
    function flashHint() { hint.classList.add('show'); clearTimeout(hintTimer); hintTimer = setTimeout(() => hint.classList.remove('show'), 4500); }

    /* ---------- glass ---------- */
    function updateDrift() {
      if (!glass.animate) return;
      if (S.blurGlass && !REDUCED && active) {
        if (!driftAnim) driftAnim = glass.animate([{ transform: 'translate(-.8cqw,-.9cqh) scale(1)' }, { transform: 'translate(.9cqw,1.2cqh) scale(1.018)' }],
          { duration: 9500, direction: 'alternate', iterations: Infinity, easing: 'ease-in-out' });
        else if (driftAnim.play) driftAnim.play();
      } else if (driftAnim) { driftAnim.cancel(); driftAnim = null; }
    }

    /* ---------- frame loop ---------- */
    function frame() {
      looping = false;
      if (!alive || !active) return;
      const raw = nowMs(), tm = raw + offset();

      if (flat.length || backs.length) {
        let wi = -1;
        for (let i = 0; i < flat.length; i++) { if (flat[i].t0 <= tm + 30) wi = i; else break; }
        if (wi >= 0 && flat[wi].li !== curLine) {
          const li = flat[wi].li;
          if (items.length === 0 && curLine === -1) for (let k = Math.max(0, li - S.keepLines); k < li; k++) addLine(k, true);   // joined mid-song: show the chat history
          curLine = li; addLine(li);
        }

        let bi = -1;
        for (let i = 0; i < backs.length; i++) { if (backs[i].t0 <= tm + 30) bi = i; else break; }
        if (bi !== backIdx) {
          backIdx = bi;
          if (bi >= 0 && S.showBack) makeBubble(backs[bi].words.map((w) => ({ text: w.text, t0: w.t0 })), 'back');
        }

        for (const it of items) {
          for (const w of it.words) {
            if (!w.on) { if (tm >= w.t0 - 30) { w.on = true; w.el.classList.add('on'); } }
            else if (tm < w.t0 - 250) { w.on = false; w.el.classList.remove('on'); }
          }
        }

        for (const g of gaps) {
          if (tm >= g.s && tm < g.e - LEAVE_LEAD_MS) { if (!g.entered) { g.entered = true; addSys('♪ Entered the chat.'); } }
          else if (tm >= g.e - LEAVE_LEAD_MS && tm < g.e) { g.entered = true; if (!g.left) { g.left = true; addSys('♪ Left the chat.'); } }
          else if (tm < g.s - 500) { g.entered = false; g.left = false; }
        }

        if (!ended && durMs > 2000 && raw >= durMs - 450) { ended = true; showReceipt(); }
        else if (ended && raw < durMs - 4000) { ended = false; clearReceipt(); }
      }
      bar.style.width = durMs > 0 ? clamp((raw / durMs) * 100, 0, 100).toFixed(2) + '%' : '0%';
      start();
    }
    function start() { if (looping || !alive || !active) return; looping = true; root.requestAnimationFrame(frame); }
    function resetStack() {
      items.forEach((i) => i.el.remove()); items = []; receipt = null; curLine = -1; backIdx = -1; ended = false;
      gaps.forEach((g) => { g.entered = false; g.left = false; });
    }
    function setActive(v) {
      const was = active; active = !!v; stage.classList.toggle('wl-paused', !active);
      if (driftAnim) { if (active) driftAnim.play(); else driftAnim.pause(); }
      if (active && !was) { resetStack(); updateDrift(); maybeNotify(); start(); }
      else if (active) start();
    }

    applySettings();
    start();

    return { setSettings, setTrack, setTime, setDuration, setTrackOffset, setArt, setCustomFont, setActive, toast, flashHint,
      destroy() { alive = false; items.forEach((i) => i.el.remove()); items = []; } };
  }

  root.WLRenderer = { create, buildDemo, buildDemoArt, spring, DEFAULT_SETTINGS };
})(typeof window !== 'undefined' ? window : globalThis);
