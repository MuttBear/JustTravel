// Menu theme + jingle. Plays on the screen that runs the brain (one audio source only).
let theme = null, jingleEl = null, want = 0, fadeT = 0, paused = false;
const VOL = { off: 0, low: 0.25, med: 0.5, high: 0.8 };

function el() {
  if (!theme) { theme = new Audio('audio/theme.ogg'); theme.loop = true; theme.volume = 0; theme.preload = 'auto'; }
  return theme;
}
function fadeTo(v, ms = 1200) {
  const a = el();
  cancelAnimationFrame(fadeT);
  const v0 = a.volume, t0 = performance.now();
  if (v > 0 && a.paused && !paused) a.play().catch(() => {});
  const step = now => {
    const f = Math.min(1, (now - t0) / ms);
    a.volume = Math.max(0, Math.min(1, v0 + (v - v0) * f));
    if (f < 1) fadeT = requestAnimationFrame(step);
    else if (v === 0) a.pause();
  };
  fadeT = requestAnimationFrame(step);
}
/** where: 'title' | 'game'. settings: musicVol, musicInGame */
export function setScene(where, s) {
  let v = VOL[s.musicVol || 'med'] ?? 0.5;
  if (where === 'game') v = s.musicInGame ? v * 0.45 : 0;
  want = v;
  fadeTo(v);
}
export function jingle(s) {
  const v = VOL[s.musicVol || 'med'] ?? 0.5;
  if (!v || paused) return;
  if (!jingleEl) jingleEl = new Audio('audio/jingle.ogg');
  jingleEl.volume = Math.min(1, v * 1.1); jingleEl.currentTime = 0;
  jingleEl.play().catch(() => {});
}
// The Android shell calls these when the app goes to the background / comes back
window.__pause = () => { paused = true; if (theme) theme.pause(); if (jingleEl) jingleEl.pause(); };
window.__resume = () => { paused = false; if (theme && want > 0) theme.play().catch(() => {}); };
// browsers only allow sound after the first interaction
window.addEventListener('pointerdown', () => { if (theme && want > 0 && theme.paused && !paused) theme.play().catch(() => {}); }, { once: false, passive: true });
