const { app, BrowserWindow, Tray, Menu, screen, globalShortcut, net, nativeImage, Notification, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

if (!app.requestSingleInstanceLock()) app.exit(0);

// ---------- settings ----------
const DEFAULTS = {
  bg: 'cover',            // 'black' | 'white' | 'gray' | 'cover'
  blurGlass: false, font: 'sf', bubbleSize: 3.4, keepLines: 3,
  showBack: true, showHeader: true, showProgress: true, showHint: true, notifications: true,
  nudge: 0, lyricsServer: '', displays: 'primary', startAtLogin: false, customFontName: '',
  songOffsets: {}
};
const ENUMS = { bg: ['black', 'white', 'gray', 'cover'], font: ['sf', 'system', 'custom'], displays: ['primary', 'all'] };
const validEnum = (k, v) => !ENUMS[k] || ENUMS[k].includes(v);
let settings = { ...DEFAULTS, songOffsets: {} };
let firstRun = false;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    for (const k of Object.keys(DEFAULTS)) if (typeof raw[k] === typeof DEFAULTS[k] && raw[k] !== null && validEnum(k, raw[k])) settings[k] = raw[k];
  } catch { firstRun = true; }
}
let saveTimer = null;
function writeSettings() {
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch {}
}
function saveSettings() { clearTimeout(saveTimer); saveTimer = setTimeout(writeSettings, 300); }

// ---------- state ----------
let tray = null;
let wins = [];
let settingsWin = null;
let shown = false;       // overlay open
let playing = false;
let visibleNow = false;
let track = { key: '', title: '', artist: '', state: 'idle', lines: [], dur: 0, wordSync: true };
let lastArt = null;   // { b64, mime } of the current cover
const cache = new Map();

const songOffset = () => (track.key && settings.songOffsets[track.key]) || 0;
const pubTrack = () => ({ key: track.key, title: track.title, artist: track.artist, state: track.state, lines: track.lines, dur: track.dur, wordSync: track.wordSync });
const artMime = (b64) => (b64.startsWith('iVBOR') ? 'image/png' : b64.startsWith('R0lGOD') ? 'image/gif' : 'image/jpeg');

// ---------- overlay windows ----------
const targetDisplays = () => (settings.displays === 'all' ? screen.getAllDisplays() : [screen.getPrimaryDisplay()]);

function send(channel, data) {
  wins.forEach((w) => { if (!w.isDestroyed()) w.webContents.send(channel, data); });
}
function broadcastSettings() {
  send('settings', settings);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings', settings);
}

// True fullscreen (kiosk) is what makes Windows hide the taskbar. It is re-asserted a few times
// because Windows only hides the taskbar once the window really is the foreground window.
function assertTop(w) {
  if (w.isDestroyed() || !visibleNow) return;
  w.setAlwaysOnTop(true, 'screen-saver');
  if (!w.isKiosk()) w.setKiosk(true);
  w.focus();
  w.moveTop();
}
function showWin(w) {
  if (w.isDestroyed()) return;
  if (w._display) w.setBounds(w._display.bounds);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.show();
  w.setKiosk(true);
  w.focus();
  w.moveTop();
  setTimeout(() => assertTop(w), 150);
  setTimeout(() => assertTop(w), 600);
}
function hideWin(w) {
  if (w.isDestroyed()) return;
  try { w.setKiosk(false); } catch {}
  w.hide();
}

function buildWindows() {
  wins.forEach((w) => { try { w.destroy(); } catch {} });
  wins = [];
  for (const d of targetDisplays()) {
    const w = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, resizable: false, movable: false, hasShadow: false,
      skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: '#000000',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    w._display = d;
    w.setAlwaysOnTop(true, 'screen-saver');
    w.loadFile(path.join(__dirname, 'overlay.html'));
    w.webContents.on('did-finish-load', () => {
      w.webContents.send('init', { settings, track: pubTrack(), playing });
      sendFontTo(w);
      if (lastArt) w.webContents.send('art', lastArt);
      if (visibleNow) { showWin(w); w.webContents.send('vis', true); }
    });
    wins.push(w);
  }
}

function closeOverlay() { shown = false; updateVisibility(); buildMenu(); }

function adjustSong(delta) {
  if (!track.key) return;
  const next = delta === 0 ? 0 : Math.max(-5000, Math.min(5000, songOffset() + delta));
  const map = { ...settings.songOffsets };
  if (next === 0) delete map[track.key]; else map[track.key] = next;
  const keys = Object.keys(map);
  if (keys.length > 500) delete map[keys[0]];
  applyPatch({ songOffsets: map });
  send('toast', next === 0 ? 'Timing reset' : next > 0 ? `Lyrics ${next} ms earlier` : `Lyrics ${-next} ms later`);
}

function registerOverlayKeys(on) {
  const keys = [
    ['Escape', closeOverlay],
    ['Control+Alt+Left', () => adjustSong(100)],
    ['Control+Alt+Right', () => adjustSong(-100)],
    ['Control+Alt+Up', () => adjustSong(0)]
  ];
  for (const [k, fn] of keys) { try { if (on) globalShortcut.register(k, fn); else globalShortcut.unregister(k); } catch {} }
}

function updateVisibility() {
  const want = shown;
  if (want === visibleNow) return;
  visibleNow = want;
  if (want) {
    registerOverlayKeys(true);
    wins.forEach(showWin);
    send('vis', true);
  } else {
    registerOverlayKeys(false);
    send('vis', false);
    const ws = wins.slice();
    setTimeout(() => { if (!visibleNow) ws.forEach(hideWin); }, 450);
  }
}

function toggleShown() { shown = !shown; updateVisibility(); buildMenu(); }

// ---------- settings window ----------
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 1180, height: 800, minWidth: 940, minHeight: 640, title: 'Wordlight',
    backgroundColor: '#0b0914', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
  settingsWin.webContents.on('did-finish-load', () => sendFontTo(settingsWin));
  settingsWin.on('closed', () => { settingsWin = null; });
}

function applyPatch(patch) {
  let rebuild = false, login = false, relyrics = false;
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULTS) || typeof v !== typeof DEFAULTS[k] || v === null || !validEnum(k, v)) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    if (settings[k] === v) continue;
    settings[k] = v;
    if (k === 'displays') rebuild = true;
    if (k === 'startAtLogin') login = true;
    if (k === 'lyricsServer') relyrics = true;
  }
  saveSettings();
  if (rebuild) buildWindows();
  if (login) app.setLoginItemSettings({ openAtLogin: settings.startAtLogin });
  if (relyrics && track.key) {
    cache.clear();
    track.state = 'loading'; track.lines = [];
    send('track', pubTrack());
    loadLyrics({ ...track }, track.dur);
  }
  broadcastSettings();
  buildMenu();
}

ipcMain.handle('get-settings', () => settings);
ipcMain.on('set-settings', (_e, patch) => applyPatch(patch));
ipcMain.on('reset-settings', () => applyPatch({ ...DEFAULTS, songOffsets: settings.songOffsets, lyricsServer: settings.lyricsServer, customFontName: settings.customFontName }));
// ---------- custom font ----------
const fontDir = () => path.join(app.getPath('userData'), 'fonts');
const fontFile = () => { try { return fs.readdirSync(fontDir()).map((f) => path.join(fontDir(), f)).find((f) => /^custom\./.test(path.basename(f))) || null; } catch { return null; } };
function sendFontTo(w) {
  if (!w || w.isDestroyed() || !settings.customFontName) return;
  const f = fontFile();
  if (!f) return;
  try { w.webContents.send('font', { b64: fs.readFileSync(f).toString('base64') }); } catch {}
}
function sendFontAll() { wins.forEach(sendFontTo); sendFontTo(settingsWin); }

ipcMain.handle('pick-font', async () => {
  const r = await dialog.showOpenDialog(settingsWin && !settingsWin.isDestroyed() ? settingsWin : undefined, {
    title: 'Choose a font file', properties: ['openFile'],
    filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }]
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const src = r.filePaths[0];
  try {
    fs.mkdirSync(fontDir(), { recursive: true });
    for (const f of fs.readdirSync(fontDir())) if (/^custom\./.test(f)) fs.unlinkSync(path.join(fontDir(), f));
    fs.copyFileSync(src, path.join(fontDir(), 'custom' + path.extname(src).toLowerCase()));
  } catch { return null; }
  applyPatch({ customFontName: path.basename(src), font: 'custom' });
  sendFontAll();
  return path.basename(src);
});
ipcMain.on('clear-font', () => {
  try { for (const f of fs.readdirSync(fontDir())) if (/^custom\./.test(f)) fs.unlinkSync(path.join(fontDir(), f)); } catch {}
  applyPatch({ customFontName: '', font: settings.font === 'custom' ? 'sf' : settings.font });
});

ipcMain.on('close', closeOverlay);
ipcMain.on('show-overlay', (_e, demo) => {
  shown = true; updateVisibility(); buildMenu();
  if (demo) setTimeout(() => send('demo', true), 350);
});

// ---------- tray ----------
function buildMenu() {
  if (!tray) return;
  const nowLabel = track.title ? `${track.artist} – ${track.title}` : 'Nothing playing';
  const status = { ready: 'Synced lyrics found', loading: 'Finding lyrics…', none: 'No synced lyrics found', instrumental: 'Instrumental', idle: '' }[track.state] || '';
  const so = songOffset();

  tray.setContextMenu(Menu.buildFromTemplate([
    { label: nowLabel.length > 60 ? nowLabel.slice(0, 57) + '…' : nowLabel, enabled: false },
    ...(status ? [{ label: status, enabled: false }] : []),
    { type: 'separator' },
    { label: 'Show lyrics fullscreen', type: 'checkbox', checked: shown, accelerator: 'Ctrl+Alt+L', registerAccelerator: false, click: toggleShown },
    { label: 'Settings…', click: openSettings },
    { label: 'Fix timing for this song', enabled: !!track.key, submenu: [
      { label: so === 0 ? 'No adjustment' : `${so > 0 ? '+' : ''}${so} ms`, enabled: false },
      { label: 'Lyrics earlier (+100 ms)   Ctrl+Alt+←', click: () => adjustSong(100) },
      { label: 'Lyrics later (−100 ms)   Ctrl+Alt+→', click: () => adjustSong(-100) },
      { label: 'Reset   Ctrl+Alt+↑', click: () => adjustSong(0) }
    ] },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: settings.startAtLogin, click: (i) => applyPatch({ startAtLogin: i.checked }) },
    { label: 'Wordlight · developed by Dewoix', enabled: false },
    { label: 'Quit Wordlight', click: () => app.quit() }
  ]));
  tray.setToolTip(`Wordlight – ${nowLabel}`);
}

// ---------- lyrics ----------
const cleanTitle = (s) => (s || '')
  .replace(/\s*[\(\[][^\)\]]*(feat|ft\.|remaster|live|version|edit|mix|deluxe)[^\)\]]*[\)\]]/ig, '')
  .replace(/\s+-\s+.*(remaster|live|version|edit|mix).*$/i, '')
  .trim();
const firstArtist = (s) => (s || '').split(/,|&| feat\.? | x /i)[0].trim();

async function getJson(url) {
  try {
    const r = await net.fetch(url, { headers: { 'User-Agent': 'Wordlight/1.1 (desktop lyrics overlay)' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

const isEnhanced = (t) => /<\d+:\d+(?:\.\d+)?>/.test(t || '');

// Picks the entry whose length is closest to the playing track, so a remaster/live cut does not drift.
function pickBest(arr, durSec) {
  let best = null, bestScore = Infinity;
  for (const c of arr) {
    if (!c || !c.syncedLyrics) continue;
    const diff = (durSec > 0 && c.duration > 0) ? Math.abs(c.duration - durSec) : 0;
    if (durSec > 0 && c.duration > 0 && diff > 6) continue;
    const score = diff - (isEnhanced(c.syncedLyrics) ? 1.5 : 0);
    if (score < bestScore) { best = c; bestScore = score; }
  }
  return best;
}

async function fetchLyrics(tk, durMs) {
  const bases = [settings.lyricsServer.trim(), 'https://lrclib.net/api/']
    .filter(Boolean).map((b) => (b.endsWith('/') ? b : b + '/'));
  const durSec = durMs > 0 ? Math.round(durMs / 1000) : 0;
  const titles = [...new Set([cleanTitle(tk.title), tk.title])].filter(Boolean);
  const artists = [...new Set([firstArtist(tk.artist), tk.artist])].filter(Boolean);
  let instrumental = null;

  for (const base of bases) {
    for (const title of titles) {
      for (const artist of artists) {
        const q = `artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`;
        const r = await getJson(`${base}get?${q}${durSec ? `&duration=${durSec}` : ''}`);
        if (r && r.syncedLyrics) return r;
        if (r && r.instrumental) instrumental = r;
      }
    }
    const t = encodeURIComponent(titles[0]), a = encodeURIComponent(artists[0] || '');
    const arr = await getJson(`${base}search?track_name=${t}&artist_name=${a}`);
    if (Array.isArray(arr)) {
      const best = pickBest(arr, durSec);
      if (best) return best;
      const inst = arr.find((x) => x.instrumental);
      if (inst) instrumental = inst;
    }
  }
  return instrumental;
}

// Turns a "[-offset] [mm:ss.xx] text" lyric file into lines with per-word timings (ms).
// - Enhanced LRC (<mm:ss.xx> word tags) gives true word timing; plain LRC is estimated from word length.
// - Words inside ( ) are background vocals and get a 4th element = 1.
function markBack(rawToks) {
  let depth = 0; const out = [];
  for (const k of rawToks) {
    const opens = (k.text.match(/\(/g) || []).length;
    const closes = (k.text.match(/\)/g) || []).length;
    const back = depth > 0 || opens > 0;
    depth = Math.max(0, depth + opens - closes);
    const clean = k.text.replace(/[()]/g, '');
    if (clean) out.push({ ...k, text: clean, back });
  }
  return out;
}

function enhancedTokens(raw, lineEnd) {
  const chunks = [...raw.matchAll(/<(\d+):(\d+(?:\.\d+)?)>\s*([^<]*)/g)]
    .map((m) => ({ t: Number(m[1]) * 60 + Number(m[2]), s: m[3] }));
  const words = [];
  let acc = '', accT = 0, lastT = 0;
  chunks.forEach((c, i) => {
    const nextT = chunks[i + 1] ? chunks[i + 1].t : lineEnd;
    const piece = c.s.replace(/\s+$/, '');
    if (!acc) accT = c.t;
    acc += piece;
    lastT = nextT;
    if (/\s$/.test(c.s) || i === chunks.length - 1) {
      const parts = acc.trim().split(/\s+/).filter(Boolean);
      const span = Math.max(0.05, lastT - accT);
      parts.forEach((p, k) => words.push({ text: p, t0: accT + (span * k) / parts.length, t1: accT + (span * (k + 1)) / parts.length }));
      acc = '';
    }
  });
  return words;
}

function parseLrc(text) {
  let enhancedLines = 0;
  const om = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(text);
  const lrcOffset = om ? Number(om[1]) / 1000 : 0;
  const entries = [];
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [];
    let rest = raw;
    let m;
    while ((m = /^\s*\[(\d+):(\d+(?:\.\d+)?)\]/.exec(rest))) { stamps.push(Number(m[1]) * 60 + Number(m[2])); rest = rest.slice(m[0].length); }
    if (!stamps.length) continue;
    const enhanced = isEnhanced(rest);
    const plain = rest.replace(/<[^>]*>/g, '').replace(/\[[^\]]*\]/g, '').trim();
    for (const t of stamps) entries.push({ t: t - lrcOffset, text: plain, raw: enhanced ? rest : null });
  }
  entries.sort((x, y) => x.t - y.t);
  const out = [];
  entries.forEach((e, i) => {
    if (!e.text) return;
    const next = entries[i + 1] ? entries[i + 1].t : e.t + 4;
    const gap = Math.max(0.3, next - e.t);
    let toks, usedEnh = false;
    if (e.raw) {
      const et = enhancedTokens(e.raw, Math.min(next, e.t + gap * 0.96));
      toks = markBack(et.map((x) => ({ text: x.text, t0: x.t0 - lrcOffset, t1: x.t1 - lrcOffset })));
      usedEnh = toks.length > 0;
    }
    if (!toks || !toks.length) {
      const raws = markBack(e.text.split(/\s+/).map((w) => ({ text: w })));
      if (!raws.length) return;
      const weights = raws.map((k) => k.text.replace(/[^\p{L}\p{N}]/gu, '').length + 1.5);
      const total = weights.reduce((p, c) => p + c, 0);
      const chars = raws.reduce((p, k) => p + k.text.length + 1, 0);
      const sing = Math.min(gap * 0.94, Math.max(0.8, 0.3 + chars * 0.075));
      let c = e.t;
      toks = raws.map((k, idx) => { const d = (weights[idx] / total) * sing; const o = { text: k.text, back: k.back, t0: c, t1: c + d }; c += d; return o; });
    }
    const w = toks.map((k) => {
      const item = [k.text, Math.round(Math.max(0, k.t0) * 1000), Math.round(Math.max(0, k.t1) * 1000)];
      if (k.back) item.push(1);
      return item;
    });
    if (usedEnh) enhancedLines++;
    out.push({ s: w[0][1], w });
  });
  return { lines: out, wordSynced: out.length > 0 && enhancedLines >= out.length * 0.6 };
}

async function loadLyrics(tk, durMs) {
  const apply = (res) => {
    if (track.key !== tk.key) return;
    if (!res) track.state = 'none';
    else if (res.instrumental) track.state = 'instrumental';
    else {
      const parsed = parseLrc(res.syncedLyrics || '');
      track.lines = parsed.lines; track.wordSync = parsed.wordSynced;
      track.state = track.lines.length ? 'ready' : 'none';
    }
    send('track', pubTrack());
    buildMenu();
  };
  const hit = cache.get(tk.key);
  if (hit !== undefined) return apply(hit);
  const res = await fetchLyrics(tk, durMs);
  cache.set(tk.key, res || null);
  apply(res);
}

// ---------- Windows media session poller ----------
let ps = null;
function startPoller() {
  const dest = path.join(app.getPath('userData'), 'smtc.ps1');
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fs.readFileSync(path.join(__dirname, 'smtc.ps1')));
  } catch (e) { console.error('Could not prepare smtc.ps1', e); return; }

  ps = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', dest], { windowsHide: true });
  let buf = '';
  ps.stdout.setEncoding('utf8');
  ps.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try { onSample(JSON.parse(line)); } catch {}
    }
  });
  ps.on('error', () => {});
  ps.on('exit', () => { ps = null; if (!app.isQuitting) setTimeout(startPoller, 2000); });
}

function onSample(s) {
  playing = s.status === 'Playing';
  const key = s.title ? `${s.artist || ''}|${s.title}` : '';
  if (key !== track.key) {
    track = { key, title: s.title || '', artist: s.artist || '', state: key ? 'loading' : 'idle', lines: [], dur: s.end || 0, wordSync: true };
    send('track', pubTrack());
    buildMenu();
    if (key) loadLyrics({ ...track }, s.end);
  }
  if (s.end > 0) track.dur = s.end;
  if (typeof s.art === 'string') {
    lastArt = s.art ? { b64: s.art, mime: artMime(s.art) } : null;
    send('art', lastArt);
  }
  send('pos', { pos: s.pos || 0, playing, dur: s.end || 0, offset: songOffset() });
}

// ---------- app lifecycle ----------
app.on('window-all-closed', () => {});
app.on('before-quit', () => { app.isQuitting = true; writeSettings(); if (ps) try { ps.kill(); } catch {} });

app.whenReady().then(() => {
  if (process.platform !== 'win32') console.warn('Wordlight reads the Windows media session; media detection only works on Windows.');
  loadSettings();
  app.setLoginItemSettings({ openAtLogin: settings.startAtLogin });

  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
  tray.on('click', toggleShown);
  buildMenu();
  buildWindows();
  screen.on('display-added', buildWindows);
  screen.on('display-removed', buildWindows);

  globalShortcut.register('Control+Alt+L', toggleShown);
  startPoller();

  if (firstRun && Notification.isSupported()) {
    new Notification({ title: 'Wordlight is running', body: 'Click the tray icon to open the lyrics fullscreen. Right-click it for Settings.' }).show();
    writeSettings();
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
