const r = WLRenderer.create(document.getElementById('stage'), { hint: 'Click or press Esc to close' });
r.setActive(false);   // nothing runs while the overlay is hidden
const real = { track: null, offset: 0, art: null };
let demo = false, demoTimer = null;

function startDemo() {
  stopDemo(true);
  demo = true;
  const d = WLRenderer.buildDemo();
  r.setTrack(d); r.setTrackOffset(0); r.setArt(WLRenderer.buildDemoArt(document));
  const t0 = performance.now(), loop = d.dur + 2500;
  demoTimer = setInterval(() => r.setTime((performance.now() - t0) % loop, true), 100);
}
function stopDemo(silent) {
  if (!demo) return;
  demo = false; clearInterval(demoTimer);
  if (!silent) { r.setTrack(real.track); r.setTrackOffset(real.offset); r.setArt(real.art); }
}

document.addEventListener('click', () => window.wl.close());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.wl.close(); });

window.wl.onInit((d) => { r.setSettings(d.settings); real.track = d.track; r.setTrack(d.track); r.setTime(0, d.playing); });
window.wl.onSettings((s) => r.setSettings(s));
window.wl.onTrack((t) => { real.track = t; if (!demo) r.setTrack(t); });
window.wl.onArt((a) => { real.art = a ? `data:${a.mime};base64,${a.b64}` : null; if (!demo) r.setArt(real.art); });
window.wl.onPos((p) => {
  real.offset = p.offset || 0;
  if (demo) return;
  r.setTime(p.pos, p.playing); r.setDuration(p.dur); r.setTrackOffset(real.offset);
});
window.wl.onVis((v) => {
  document.body.classList.toggle('in', v);
  r.setActive(v);
  if (v) r.flashHint(); else setTimeout(() => stopDemo(false), 600);
});
window.wl.onDemo((on) => { if (on) startDemo(); });
window.wl.onToast((t) => r.toast(t));
window.wl.onFont((f) => r.setCustomFont(f.b64));
