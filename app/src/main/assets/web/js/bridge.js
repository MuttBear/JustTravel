// Thin layer over the Java bridge (window.Android). In a desktop browser (for development)
// it falls back to fetch/localStorage and a BroadcastChannel between two tabs.

const A = window.Android;
export const native = !!A;
const params = new URLSearchParams(location.search);
export const role = params.get('role') || 'single'; // 'top' | 'bottom' | 'single'

let seq = 0;
const waiting = new Map();
const listeners = [];

// Java calls these
window.App = window.App || {};
window.App.res = data => {
  const w = waiting.get(data.id);
  if (w) { waiting.delete(data.id); w(data); }
};
window.App.msg = m => { for (const fn of listeners) try { fn(m); } catch (e) { console.error(e); } };
window.App.pad = (k, rep) => window.App.msg({ t: 'pad', k, rep });
window.App.stick = (x, y, rx, ry) => window.App.msg({ t: 'stick', x, y, rx, ry });

export function onMessage(fn) { listeners.push(fn); }

const chan = !A && 'BroadcastChannel' in window ? new BroadcastChannel('justtravel') : null;
if (chan) chan.onmessage = e => { if (e.data && e.data.to === role) window.App.msg(e.data.m); };

/** Send a message to the other screen. */
export function post(m) {
  if (A) A.post(JSON.stringify(m));
  else if (chan) chan.postMessage({ to: role === 'top' ? 'bottom' : 'top', m });
}

const UA_NOTE = 'JustTravel/0.1 (personal travel-simulation game; https://github.com/MuttBear/JustTravel)';

/** HTTP GET returning {ok,status,body}. Goes through Java so we can set a User-Agent and skip CORS. */
export function http(url, headers = {}) {
  if (A && A.http) {
    return new Promise(res => {
      const id = 'h' + (++seq);
      waiting.set(id, res);
      A.http(id, url, JSON.stringify(headers));
    });
  }
  return fetch(url, { headers }).then(async r => ({ ok: r.ok, status: r.status, body: await r.text() }))
    .catch(e => ({ ok: false, status: 0, body: '', error: String(e) }));
}
export async function getJSON(url, headers) {
  const r = await http(url, headers);
  if (!r.ok) { const e = new Error('HTTP ' + r.status + (r.error ? ' ' + r.error : '')); e.status = r.status; throw e; }
  return JSON.parse(r.body);
}
export const userAgent = UA_NOTE;

export function load() {
  try { return A ? A.load() : localStorage.getItem('justtravel.save') || ''; } catch (e) { return ''; }
}
export function save(json) {
  try { if (A) A.save(json); else localStorage.setItem('justtravel.save', json); } catch (e) {}
}
// ---- save slots ("1", "2", "3", "settings") ----
export function loadSlot(name) {
  try { return A ? (A.loadSlot(name) || '') : localStorage.getItem('justtravel.slot.' + name) || ''; } catch (e) { return ''; }
}
export function saveSlot(name, json) {
  try { if (A) A.saveSlot(name, json); else localStorage.setItem('justtravel.slot.' + name, json); } catch (e) {}
}
export function deleteSlot(name) {
  try { if (A) A.deleteSlot(name); else localStorage.removeItem('justtravel.slot.' + name); } catch (e) {}
}
/** Which slot to jump straight back into if the page reloads (screen swap). Kept on the Java side. */
export function setResume(slot) { try { A ? A.setResume(slot || '') : sessionStorage.setItem('jt.resume', slot || ''); } catch (e) {} }
export function getResume() { try { return A ? A.getResume() : sessionStorage.getItem('jt.resume') || ''; } catch (e) { return ''; } }
export function shouldIntro() { try { return A ? A.shouldIntro(role) : !sessionStorage.getItem('intro-' + role) && (sessionStorage.setItem('intro-' + role, 1), true); } catch (e) { return false; } }
export function dualState() { try { return A ? A.dualState() : 'none'; } catch (e) { return 'none'; } }
export function setDual(on) { try { A && A.setDual(on); } catch (e) {} }
export function toast(msg) { try { A ? A.toast(msg) : console.log('[toast]', msg); } catch (e) {} }
export function notify(title, text, progress) { try { A && A.tripNotify(title, text, Math.round(progress)); } catch (e) {} }
export function clearNotify() { try { A && A.clearNotify(); } catch (e) {} }
export function keepAwake(on) { try { A && A.keepAwake(!!on); } catch (e) {} }
export function exitApp() { try { A && A.exit(); } catch (e) {} }
