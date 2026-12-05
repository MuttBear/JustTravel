// The bottom screen: a controller-friendly "travel phone" with apps for planning, tickets,
// ride-hailing, flights, ships, the clock and settings. It drives the engine (the brain).
import * as E from './engine.js';
import * as bridge from './bridge.js';
import * as svc from './services.js';
import { air, sea, loadSea, nearestAirports, searchAirports, flightsBetween, connections, flightPath, nearestPorts, sailings, seaRoute, rideAvailability, placeInfo } from './data.js';
import { icon, modeIcon } from './icons.js';
import { esc, fmtTime, fmtDate, fmtDur, fmtDist, fmtMoney, flag, dist, greatCircle, positionAt, hash, zoned, fromLocal, tzOffset } from './util.js';
import { STYLES } from './map.js';
import * as music from './music.js';
import { drawScene, pickScene, skyAt } from './scenes.js';
import { logoHTML } from './globe.js';

let root, viewEl, nowEl, sbEl, toastEl;
const stack = [];
let cur = null;
let focusIdx = 0;

// ---------- small HTML helpers ----------
const row = (ic, title, sub = '', right = '', a = '', arg = '', cls = '') =>
  `<div class="row f ${cls}" ${a ? `data-a="${a}"` : ''} data-arg="${esc(arg)}">${ic ? `<div class="row-ic">${ic.startsWith('<') ? ic : icon(ic)}</div>` : ''}<div class="row-main"><div class="row-t">${title}</div>${sub ? `<div class="row-s">${sub}</div>` : ''}</div>${right ? `<div class="row-r">${right}</div>` : ''}</div>`;
const btn = (label, a, arg = '', cls = '') => `<button class="btn f ${cls}" data-a="${a}" data-arg="${esc(arg)}">${label}</button>`;
const sec = t => `<div class="sec">${t}</div>`;
const note = t => `<div class="note">${t}</div>`;
const spinner = t => `<div class="loading"><div class="spin"></div>${t}</div>`;
const tzOf = p => placeInfo(p.lon, p.lat).tz;
const tHere = t => fmtTime(t, E.tzHere());
const money = v => E.state.settings.money === 'sandbox' ? fmtMoney(v) : fmtMoney(v);

// ---------- navigation ----------
function open(id, params = {}, replace = false) {
  if (cur) { cur._focus = Math.max(0, viewFocusables().indexOf(focusEl)); cur._scroll = viewEl.scrollTop; }
  if (replace) stack.pop();
  const scr = SCREENS[id](params);
  scr.id = id; scr.params = params;
  stack.push(scr);
  show(scr, true);
}
function back() {
  if (stack.length <= 1) { if (cur && cur.id !== 'home') open('home', {}, true); return; }
  const leaving = stack.pop();
  if (leaving.leave) leaving.leave();
  if (stack.length === 0) { open(E.currentSlot() ? 'home' : 'title'); return; }
  show(stack[stack.length - 1], false);
}
function home() {
  if (!E.currentSlot()) { while (stack.length > 1) { const s = stack.pop(); if (s.leave) s.leave(); } show(stack[0], false); return; }
  while (stack.length > 1) { const s = stack.pop(); if (s.leave) s.leave(); }
  if (!stack.length || stack[0].id !== 'home') { stack.length = 0; open('home'); return; }
  show(stack[0], false);
}
function show(scr, fresh) {
  cur = scr;
  if (fresh && scr.init) scr.init();
  draw();
  if (!fresh) { viewEl.scrollTop = scr._scroll || 0; const v = viewFocusables(); setFocusEl(v[Math.min(scr._focus || 0, v.length - 1)]); }
  else { viewEl.scrollTop = 0; setFocus(firstBody()); }
}
/** Re-render the current screen, keeping focus where it was. */
function draw() {
  if (!cur) return;
  const inView = viewFocusables();
  const keep = focusEl && viewEl.contains(focusEl) ? inView.indexOf(focusEl) : -1;
  const scroll = viewEl.scrollTop;
  root.dataset.screen = cur.id;
  root.dataset.mode = cur.mode || (cur.params && cur.params.fromTitle ? 'title' : 'game');
  viewEl.innerHTML = `<div class="hdr">${stack.length > 1 ? `<button class="hdr-back f" data-a="__back">${icon('back')}</button>` : ''}<div class="hdr-t">${cur.title || ''}</div>${cur.hdrRight ? cur.hdrRight() : ''}</div><div class="body">${cur.view()}</div>`;
  viewEl.scrollTop = scroll;
  if (keep >= 0) { const v = viewFocusables(); setFocusEl(v[Math.min(keep, v.length - 1)], false); }
  else if (!focusEl || !root.contains(focusEl)) setFocus(firstBody(), false);
  else markFocus();
  if (cur.after) cur.after(viewEl);
}
function firstBody() { const fs = focusables(); const i = fs.findIndex(el => el.closest('.body')); return i < 0 ? 0 : i; }
function refresh(scr) { if (scr === cur) draw(); }

// ---------- focus (D-pad) ----------
let focusEl = null;
function focusables() {
  return [...root.querySelectorAll('.f')].filter(el => el.offsetParent !== null && !el.disabled);
}
function viewFocusables() { return focusables().filter(el => viewEl.contains(el)); }
function markFocus() {
  for (const el of root.querySelectorAll('.focus')) if (el !== focusEl) el.classList.remove('focus');
  if (focusEl) focusEl.classList.add('focus');
}
function setFocusEl(el, scroll = true) {
  focusEl = el || null;
  const fs = focusables();
  focusIdx = Math.max(0, fs.indexOf(focusEl));
  markFocus();
  if (focusEl && scroll) focusEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function setFocus(i, scroll = true) {
  const fs = focusables();
  if (!fs.length) { focusEl = null; focusIdx = 0; return; }
  setFocusEl(fs[Math.max(0, Math.min(i, fs.length - 1))], scroll);
}
function moveFocus(dir) {
  const fs = focusables();
  if (!fs.length) return;
  const curEl = focusEl && fs.includes(focusEl) ? focusEl : fs[0];
  const a = curEl.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = -1, bs = Infinity;
  fs.forEach((el, i) => {
    if (el === curEl) return;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const dx = bx - ax, dy = by - ay;
    let primary, secondary;
    if (dir === 'up') { if (b.bottom > a.top + 4 && by >= ay) return; primary = -dy; secondary = Math.abs(dx); }
    if (dir === 'down') { if (b.top < a.bottom - 4 && by <= ay) return; primary = dy; secondary = Math.abs(dx); }
    if (dir === 'left') { if (b.right > a.left + 4 && bx >= ax) return; primary = -dx; secondary = Math.abs(dy); }
    if (dir === 'right') { if (b.left < a.right - 4 && bx <= ax) return; primary = dx; secondary = Math.abs(dy); }
    if (primary <= 0) return;
    const overlap = dir === 'up' || dir === 'down' ? (Math.min(a.right, b.right) - Math.max(a.left, b.left)) > 0 : (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) > 0;
    const score = primary + secondary * (overlap ? 0.3 : 2.5);
    if (score < bs) { bs = score; best = i; }
  });
  if (best >= 0) setFocus(best);
  else if (dir === 'down' || dir === 'up') { viewEl.scrollBy({ top: dir === 'down' ? 60 : -60, behavior: 'smooth' }); }
}

// ---------- input ----------
export function pad(k, rep) {
  if (E.state.settings.swapAB) { if (k === 'a') k = 'b'; else if (k === 'b') k = 'a'; }
  if (cur && cur.onPad && cur.onPad(k, rep)) return;
  switch (k) {
    case 'up': case 'down': case 'left': case 'right': {
      const el = focusEl;
      if ((k === 'left' || k === 'right') && el && el.dataset.opt) { cycleOpt(el.dataset.opt, k === 'right' ? 1 : -1); return; }
      moveFocus(k); return;
    }
    case 'a': { if (focusEl && root.contains(focusEl)) focusEl.click(); else setFocus(firstBody()); return; }
    case 'b': case 'back': back(); return;
    case 'start': if (!E.currentSlot()) { const c = root.querySelector('[data-a="continue"]'); if (c && cur.id === 'title') c.click(); return; } home(); return;
    case 'select': if (!E.currentSlot()) return; if (cur && cur.id === 'watch') back(); else open('watch'); return;
    case 'y': if (!E.currentSlot()) return; if (!rep) { const s = E.cycleSpeed(1); flash(s === 1 ? 'Real time' : `Time ×${s}`); } return;
    case 'x': if (!E.currentSlot()) return; if (!rep) { const s = E.cycleSpeed(-1); flash(s === 1 ? 'Real time' : `Time ×${s}`); } return;
    case 'follow': E.mapCmd({ t: 'recenter' }); flash('Following you'); return;
    case 'l1': case 'r1': E.mapCmd({ t: 'pad', k }); return;
  }
}

function onClick(e) {
  const el = e.target.closest('[data-a]');
  if (!el || !root.contains(el)) return;
  const fe = el.closest('.f'); if (fe) setFocusEl(fe, false);
  const a = el.dataset.a, arg = el.dataset.arg;
  if (a === '__back') return back();
  if (a === '__home') return home();
  if (a === '__open') return open(arg);
  if (a === '__opt') return cycleOpt(arg, 1);
  const scr = cur;
  if (scr && scr.acts && scr.acts[a]) scr.acts[a](arg, el);
  else if (GLOBAL_ACTS[a]) GLOBAL_ACTS[a](arg, el);
}

const GLOBAL_ACTS = {
  skip() { const t = E.nextEvent(); if (t) { E.jumpTo(t); flash('Skipped ahead'); } },
  speed() { const s = E.cycleSpeed(1); flash(s === 1 ? 'Real time' : `Time ×${s}`); },
  journey() { if (E.state.journey) open('journey'); else open('go'); },
  watch() { open('watch'); },
};

let flashT = 0;
export function flash(msg, ms = 1800) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(flashT);
  flashT = setTimeout(() => toastEl.classList.remove('show'), ms);
}

// ---------- status bar + "now" strip ----------
function renderBars() {
  if (!E.currentSlot()) return;
  const st = E.state, t = E.now(), tz = E.tzHere();
  const sc = st.clock.scale;
  sbEl.innerHTML = `<span class="sb-time">${fmtTime(t, tz)}</span><span class="sb-place">${flag(st.player.cc)} ${esc(st.player.city || '')}</span><span class="sb-speed ${sc > 1 ? 'fast' : ''}" data-a="speed">${st.clock.paused ? 'II' : sc === 1 ? '1×' : sc + '×'}</span>${st.settings.money === 'sandbox' ? '' : `<span class="sb-money">${fmtMoney(st.wallet.balance)}</span>`}`;
  const s = E.status();
  const skippable = E.nextEvent() > 0;
  nowEl.className = 'now ' + s.mode;
  nowEl.innerHTML = `<div class="now-main" data-a="journey"><div class="now-ic">${icon(s.mode === 'idle' ? 'idle' : s.mode === 'wait' ? 'wait' : s.icon === 'transit' ? 'train' : s.icon || 'go')}</div><div class="now-txt"><div class="now-t">${esc(s.title)}</div><div class="now-s">${esc(s.sub || '')}</div></div></div><button class="now-watch f" data-a="watch" title="Watch">${icon('film')}</button>${skippable ? `<button class="now-skip f" data-a="skip">${icon('ffwd')}<span>Skip</span></button>` : ''}${s.progress >= 0 ? `<div class="now-bar"><div style="width:${(s.progress * 100).toFixed(1)}%"></div></div>` : ''}`;
  // the strip was rebuilt: if focus lived there, move it to its replacement (or back to the screen)
  if (focusEl && !root.contains(focusEl)) { const sk = nowEl.querySelector('.now-skip'); if (sk) setFocusEl(sk, false); else setFocus(firstBody(), false); }
}

// ---------- settings options ----------
const OPTS = {
  mapStyle: { label: 'Map style', vals: Object.keys(STYLES), name: v => STYLES[v].name },
  globe: { label: 'Globe view', vals: [true, false], name: v => v ? 'Globe' : 'Flat map' },
  sky: { label: 'Atmosphere glow', vals: [true, false], name: v => v ? 'On' : 'Off' },
  mapLabels: { label: 'Map labels', vals: [true, false], name: v => v ? 'Shown' : 'Hidden' },
  showAirports: { label: 'Airports on map', vals: [true, false], name: v => v ? 'Shown' : 'Hidden' },
  stations: { label: 'Stations & metro lines', vals: [true, false], name: v => v ? 'Highlighted' : 'Normal' },
  showSeaLanes: { label: 'Shipping lanes', vals: [false, true], name: v => v ? 'Shown' : 'Hidden' },
  follow: { label: 'Camera', vals: ['follow', 'heading', 'free'], name: v => ({ follow: 'Follow (north up)', heading: 'Follow (heading up)', free: 'Free' }[v]) },
  autoZoom: { label: 'Auto zoom by transport', vals: [true, false], name: v => v ? 'On' : 'Off' },
  pitch: { label: 'Camera tilt', vals: [0, 30, 45, 60], name: v => v + '°' },
  routeColor: { label: 'Route colour', vals: ['#ff5a36', '#ffd23f', '#3ddc97', '#2f7bff', '#c86bfa', '#ff4f9a', '#ffffff'], swatch: true },
  dotColor: { label: 'Traveller colour', vals: ['#2f7bff', '#ff5a36', '#3ddc97', '#ffd23f', '#c86bfa', '#ffffff', '#111111'], swatch: true },
  dotSize: { label: 'Traveller size', vals: [0.8, 1, 1.3, 1.7], name: v => ({ 0.8: 'Small', 1: 'Normal', 1.3: 'Large', 1.7: 'Huge' }[v]) },
  accent: { label: 'Phone accent', vals: ['#ff5a36', '#2f7bff', '#3ddc97', '#ffd23f', '#c86bfa', '#ff4f9a'], swatch: true },
  uiTheme: { label: 'Phone theme', vals: ['dark', 'light', 'midnight'], name: v => v[0].toUpperCase() + v.slice(1) },
  uiScale: { label: 'Text size', vals: [0.9, 1, 1.12], name: v => ({ 0.9: 'Small', 1: 'Normal', 1.12: 'Large' }[v]) },
  units: { label: 'Units', vals: ['km', 'mi'], name: v => v === 'km' ? 'Kilometres' : 'Miles' },
  h24: { label: 'Clock', vals: [true, false], name: v => v ? '24-hour' : '12-hour' },
  swapAB: { label: 'A / B buttons', vals: [false, true], name: v => v ? 'Swapped (Nintendo style)' : 'Xbox style (A = select)' },
  money: { label: 'Money', vals: ['sandbox', 'budget'], name: v => v === 'sandbox' ? 'Unlimited (sandbox)' : 'Budget challenge' },
  musicVol: { label: 'Music volume', vals: ['off', 'low', 'med', 'high'], name: v => ({ off: 'Off', low: 'Low', med: 'Medium', high: 'High' }[v]) },
  musicInGame: { label: 'Music while travelling', vals: [false, true], name: v => v ? 'On (quiet)' : 'Title screen only' },
  notifications: { label: 'Trip notifications', vals: [true, false], name: v => v ? 'On' : 'Off' },
  keepAwake: { label: 'Keep screen on while travelling', vals: [true, false], name: v => v ? 'On' : 'Off' },
};
function optRow(k) {
  const o = OPTS[k], v = E.state.settings[k];
  const val = o.swatch ? `<span class="sw" style="background:${v}"></span>` : esc(o.name(v));
  return `<div class="row opt f" data-a="__opt" data-arg="${k}" data-opt="${k}"><div class="row-main"><div class="row-t">${o.label}</div></div><div class="row-r opt-v">‹ ${val} ›</div></div>`;
}
function cycleOpt(k, d) {
  const o = OPTS[k]; if (!o) return;
  const i = o.vals.findIndex(v => v === E.state.settings[k]);
  const v = o.vals[(i + d + o.vals.length) % o.vals.length];
  E.setSetting(k, v);
  if (k === 'musicVol' || k === 'musicInGame') music.setScene(E.currentSlot() ? 'game' : 'title', E.state.settings);
  applyTheme();
  draw();
}
export function applyTheme() {
  const s = E.state.settings;
  document.documentElement.style.setProperty('--accent', s.accent);
  document.documentElement.dataset.theme = s.uiTheme;
  document.documentElement.style.setProperty('--ui-scale', s.uiScale);
}

// ---------- planner state ----------
const plan = { dest: null, routes: {}, err: {}, transit: null, transitErr: '', transitAt: 0 };
function setDest(d) {
  plan.dest = d; plan.routes = {}; plan.err = {}; plan.transit = null; plan.transitErr = '';
  const h = E.state.history.filter(x => x.name !== d.name || Math.abs(x.lat - d.lat) > 0.001);
  h.unshift({ name: d.name, sub: d.sub || '', lon: d.lon, lat: d.lat, cc: d.cc || '' });
  E.state.history = h.slice(0, 12);
  E.save();
}
const destPt = (d, label, color) => ({ type: 'Feature', properties: { label, color }, geometry: { type: 'Point', coordinates: [d.lon, d.lat] } });
const lineF = (coords, color, width = 4, opacity = 0.85) => ({ type: 'Feature', properties: { color, width, opacity }, geometry: { type: 'LineString', coordinates: coords } });

function loadRoad(profile) {
  const key = profile;
  if (plan.routes[key] || plan.err[key] === 'loading') return;
  plan.err[key] = 'loading';
  const d = plan.dest;
  svc.road(profile, E.here(), [d.lon, d.lat]).then(r => { if (plan.dest === d) { plan.routes[key] = r; delete plan.err[key]; refreshAll(); } })
    .catch(e => {
      if (plan.dest !== d) return;
      if (/No road/.test(e.message)) plan.err[key] = 'No road route';
      else { plan.routes[key] = svc.approxRoad(profile, E.here(), [d.lon, d.lat]); delete plan.err[key]; }
      refreshAll();
    });
}
function refreshAll() { if (cur) draw(); }

// ============================================================================
// SCREENS
// ============================================================================
const APPS = [
  { id: 'go', name: 'Go', ic: 'go', c: '#ff5a36' },
  { id: 'transit', name: 'Transit', ic: 'train', c: '#3ddc97' },
  { id: 'rydr', name: 'Rydr', ic: 'ride', c: '#111' },
  { id: 'zoomo', name: 'Zoomo', ic: 'ride', c: '#7b3fe4' },
  { id: 'flights', name: 'SkyHop', ic: 'flight', c: '#2f7bff' },
  { id: 'harbor', name: 'Harbor', ic: 'ship', c: '#0b7a9a' },
  { id: 'tickets', name: 'Tickets', ic: 'ticket', c: '#ffb020' },
  { id: 'journal', name: 'Journal', ic: 'journal', c: '#8a5a44' },
  { id: 'clock', name: 'Clock', ic: 'clock', c: '#444' },
  { id: 'settings', name: 'Settings', ic: 'gear', c: '#6b7280' },
];

const SCREENS = {
  // ------------------------------------------------------------------ home
  home: () => ({
    title: 'Just Travel',
    hdrRight: () => `<div class="hdr-r">${esc(fmtDate(E.now(), E.tzHere()))}</div>`,
    view() {
      const badge = id => {
        if (id === 'tickets') { const n = E.state.tickets.filter(t => t.status === 'valid' || t.status === 'missed').length; return n ? `<span class="badge">${n}</span>` : ''; }
        if (id === 'go' && E.state.journey) return `<span class="badge dot"></span>`;
        return '';
      };
      return `<div class="apps">${APPS.map(a => `<div class="app f" data-a="__open" data-arg="${a.id}"><div class="app-ic" style="background:${a.c}">${icon(a.ic)}${badge(a.id)}</div><div class="app-n">${a.name}</div></div>`).join('')}</div>`;
    },
  }),

  // ------------------------------------------------------------------ title screen
  title: () => ({
    mode: 'title', title: '',
    view() {
      const last = E.latestSlot();
      const items = [];
      if (last) items.push(`<button class="tbtn f primary" data-a="continue"><span class="tb-ic">${icon('play')}</span><span class="tb-main"><b>Continue</b><small>${flag(last.cc)} ${esc(last.travelling ? last.journeyTitle : last.place)} · ${esc(slotLine(last))}</small></span></button>`);
      items.push(`<button class="tbtn f ${last ? '' : 'primary'}" data-a="newgame"><span class="tb-ic">${icon('go')}</span><span class="tb-main"><b>New journey</b><small>Start anywhere on Earth</small></span></button>`);
      items.push(`<button class="tbtn f" data-a="load"><span class="tb-ic">${icon('journal')}</span><span class="tb-main"><b>Load journey</b><small>${E.SLOTS.filter(s => E.slotInfo(s)).length} of 3 slots used</small></span></button>`);
      items.push(`<div class="tb-row"><button class="tbtn small f" data-a="settings">${icon('gear')}<b>Settings</b></button><button class="tbtn small f" data-a="credits">${icon('star')}<b>Credits</b></button>${bridge.native ? `<button class="tbtn small f" data-a="quitapp">${icon('close')}<b>Quit</b></button>` : ''}</div>`);
      return `<div class="title-top">${logoHTML('small')}</div><div class="tmenu">${items.join('')}</div><div class="tfoot">A select · B back · ${bridge.native ? 'v0.2' : 'browser build'}</div>`;
    },
    acts: {
      continue() { const l = E.latestSlot(); if (l) startSlot(l.slot, false); },
      newgame() { open('slots', { mode: 'new' }); },
      load() { open('slots', { mode: 'load' }); },
      settings() { open('settings', { fromTitle: true }); },
      credits() { open('credits'); },
      quitapp() { E.saveNow(); bridge.exitApp(); },
    },
  }),
  slots: ({ mode }) => ({
    mode: 'title', title: mode === 'new' ? 'New journey · choose a slot' : 'Load journey',
    view() {
      return E.SLOTS.map(s => {
        const info = E.slotInfo(s);
        const card = info ? `<div class="slot-n">Slot ${s}</div><div class="slot-t">${flag(info.cc)} ${esc(info.travelling ? info.journeyTitle : info.place)}</div><div class="slot-s">${esc([info.city, info.country].filter(Boolean).join(', '))}</div><div class="slot-s">${esc(slotLine(info))}</div>`
          : `<div class="slot-n">Slot ${s}</div><div class="slot-t muted">Empty</div><div class="slot-s">${mode === 'new' ? 'Start a new journey here' : 'Nothing saved yet'}</div>`;
        return `<div class="slot"><button class="slot-main f ${info ? '' : 'empty'}" data-a="pick" data-arg="${s}">${card}</button>${info ? `<button class="slot-del f" data-a="del" data-arg="${s}" title="Delete">${icon('close')}</button>` : ''}</div>`;
      }).join('') + note(mode === 'new' ? 'Starting in a used slot replaces that journey.' : 'Your journey is saved automatically as you travel.');
    },
    acts: {
      pick(s) {
        const info = E.slotInfo(s);
        if (mode === 'load') { if (info) startSlot(s, false); else open('slots', { mode: 'new' }, true); return; }
        if (info) open('confirm', { fromTitle: true, text: `Replace the journey in slot ${s} (${info.place})?`, yes: () => startSlot(s, true) });
        else startSlot(s, true);
      },
      del(s) { const info = E.slotInfo(s); open('confirm', { fromTitle: true, text: `Delete the journey in slot ${s} (${info ? info.place : ''})? This can't be undone.`, yes: () => { E.deleteGame(s); back(); draw(); flash('Deleted'); } }); },
    },
  }),
  credits: () => ({
    mode: 'title', title: 'Credits',
    view() {
      return `<div class="credits">${logoHTML('small')}
        <p>A slow-travel sandbox for the AYN Thor.</p>
        <p><b>Map data</b> © OpenStreetMap contributors<br><b>Map tiles</b> OpenFreeMap · Esri · CARTO · OpenTopoMap<br><b>Timetables</b> Transitous (MOTIS)<br><b>Roads</b> OSRM via FOSSGIS<br><b>Places</b> Photon by komoot<br><b>Airline routes</b> Jonty/airline-route-data<br><b>Sea lanes</b> searoute · Eurostat<br><b>Coastlines</b> Natural Earth via world-atlas<br><b>Rendering</b> MapLibre GL JS · d3-geo</p>
        <p><b>Music</b> "Just Travel" menu theme, original</p></div>`;
    },
  }),

  // ------------------------------------------------------------------ cutscene viewer
  watch: () => {
    let raf = 0, canvas = null, ctx = null, t0 = performance.now(), showCap = true;
    const scr = {
      mode: 'watch', title: '',
      view() { return `<canvas class="scene"></canvas><div class="watch-hint">B back · A ${showCap ? 'hide' : 'show'} caption</div>`; },
      after(el) {
        canvas = el.querySelector('canvas.scene'); ctx = canvas.getContext('2d');
        cancelAnimationFrame(raf);
        const loop = now => { raf = requestAnimationFrame(loop); render((now - t0) / 1000); };
        raf = requestAnimationFrame(loop);
      },
      onPad(k) { if (k === 'a') { showCap = !showCap; draw(); return true; } if (k === 'b' || k === 'back') { back(); return true; } return false; },
      leave() { cancelAnimationFrame(raf); },
      acts: {},
    };
    scr.acts = {};
    function render(t) {
      if (!canvas || !canvas.isConnected) { cancelAnimationFrame(raf); return; }
      const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const info = sceneInfo();
      if (!showCap) { info.title = ''; }
      drawScene(info.scene, ctx, w, h, t, info);
    }
    return scr;
  },
  start: () => ({
    title: 'Where does your trip begin?',
    view() {
      return `${note('Pick a starting point anywhere on Earth. From there, every road, rail line, flight and sea lane is yours to explore.')}
      ${row('search', 'Search for a place…', 'Any city, street or landmark', '', 'search')}
      ${sec('Popular starting points')}
      ${STARTS.map((s, i) => row(`<span class="flag">${flag(s[1])}</span>`, esc(s[0]), esc(s[2]), '', 'pick', i)).join('')}`;
    },
    acts: {
      search() { open('search', { purpose: 'start', title: 'Start from…' }); },
      pick(i) { const s = STARTS[+i]; startAt({ name: s[2], lon: s[4], lat: s[3], cc: s[1], city: s[0] }); },
    },
  }),

  // ------------------------------------------------------------------ search with on-screen keyboard
  search: (p) => {
    let q = p.q || '', results = [], loading = false, err = '', timer = 0, seqN = 0;
    const scr = {
      title: p.title || 'Search',
      view() {
        const list = results.length ? results.map((r, i) => row(r.type === 'airport' ? 'flight' : r.type === 'port' ? 'ship' : 'pin', esc(r.name), esc(r.sub || ''), r.cc ? `<span class="flag">${flag(r.cc)}</span>` : '', 'pick', i)).join('')
          : loading ? spinner('Searching the map…') : err ? note(esc(err)) : note(q ? 'No matches yet' : p.purpose === 'airport' ? 'Type a city, airport name or code (e.g. LHR)' : 'Type a place: a city, street, station, landmark…');
        return `<div class="q"><span>${icon('search')}</span><div class="q-t">${esc(q)}<span class="caret"></span></div></div>
        <div class="kb">${KB.map(r => `<div class="kb-r">${r.map(k => `<button class="kb-k f ${k.length > 1 ? 'wide' : ''}" data-a="key" data-arg="${esc(k)}">${k === '⌫' ? '⌫' : k === ' ' ? 'space' : esc(k)}</button>`).join('')}</div>`).join('')}</div>
        <div class="results">${list}</div>`;
      },
      acts: {
        key(k) {
          if (k === '⌫') q = q.slice(0, -1);
          else if (k === 'clear') q = '';
          else if (k === 'go') { const r = focusables().find(el => el.dataset.a === 'pick'); if (r) { r.click(); } return; }
          else q += k;
          update();
        },
        pick(i) { const r = results[+i]; if (r) choose(r); },
      },
      onPad(k) {
        if (k === 'x') { q = q.slice(0, -1); update(); return true; }
        if (k === 'y') { q += ' '; update(); return true; }
        return false;
      },
      after() {
        if (!scr._kbBound) {
          scr._kbBound = true;
          scr._onKey = e => {
            if (cur !== scr) return;
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { q += e.key; update(); e.preventDefault(); }
            else if (e.key === 'Backspace') { q = q.slice(0, -1); update(); e.preventDefault(); }
          };
          window.addEventListener('keydown', scr._onKey);
        }
      },
      leave() { if (scr._onKey) window.removeEventListener('keydown', scr._onKey); },
    };
    function choose(r) {
      if (p.purpose === 'start') { startAt(r); return; }
      if (p.onPick) { p.onPick(r); return; }
      setDest(r); back(); open('plan');
    }
    function update() {
      const local = [];
      if (p.purpose !== 'port') for (const ap of searchAirports(q, p.purpose === 'airport' ? 12 : 3)) local.push({ type: 'airport', name: `${ap.name} (${ap.code})`, sub: `${ap.city}, ${ap.country}`, lon: ap.lon, lat: ap.lat, cc: ap.cc, ap });
      if (p.purpose === 'port' || p.purpose === 'dest') {
        const ql = q.trim().toLowerCase();
        if (ql.length >= 2) for (const pt of sea.ports) if (pt.name.toLowerCase().includes(ql)) local.push({ type: 'port', name: `Port of ${pt.name}`, sub: 'Seaport', lon: pt.lon, lat: pt.lat, cc: pt.cc, port: pt });
      }
      results = local; err = '';
      clearTimeout(timer);
      if (q.trim().length >= 3 && p.purpose !== 'airport' && p.purpose !== 'port') {
        loading = true;
        const my = ++seqN;
        timer = setTimeout(() => {
          svc.geocode(q.trim(), E.state.started ? E.here() : null).then(rs => {
            if (my !== seqN) return;
            loading = false;
            results = local.concat(rs.map(r => ({ type: 'place', ...r, sub: [r.kind, r.sub].filter(Boolean).join(' · ') })));
            refresh(scr);
          }).catch(e => { if (my !== seqN) return; loading = false; err = 'Search is offline (' + e.message + '). Airports still work.'; refresh(scr); });
        }, 650);
      } else loading = false;
      refresh(scr);
    }
    if (q) setTimeout(update, 0);
    return scr;
  },

  // ------------------------------------------------------------------ Go: choose destination
  go: () => ({
    title: 'Go',
    view() {
      const st = E.state;
      if (st.journey) return `${note('You are on your way. Open the trip to see every step.')}${row('go', 'Current trip', esc(st.journey.title), '', '__open', 'journey')}`;
      const nearAp = nearestAirports(st.player.lon, st.player.lat, 3, 150);
      return `${row('search', 'Where to?', 'Search any place on Earth', '', 'search', '', 'big')}
        ${note(bridge.role === 'bottom' ? 'Tip: tap the top screen to pick a spot on the map.' : 'Tip: tap the map to pick a spot.')}
        ${st.history.length ? sec('Recent') + st.history.slice(0, 5).map((h, i) => row('pin', esc(h.name), esc(h.sub || ''), h.cc ? `<span class="flag">${flag(h.cc)}</span>` : '', 'recent', i)).join('') : ''}
        ${nearAp.length ? sec('Airports near you') + nearAp.map(x => row('flight', `${esc(x.ap.name)} (${x.ap.code})`, `${fmtDist(x.d)} away · ${x.ap.size} routes`, '', 'airport', x.ap.code)).join('') : ''}
        ${sec('Ideas')}${IDEAS.map((x, i) => row(`<span class="flag">${flag(x[1])}</span>`, esc(x[0]), esc(x[2]), '', 'idea', i)).join('')}`;
    },
    acts: {
      search() { open('search', { purpose: 'dest', title: 'Where to?' }); },
      recent(i) { setDest(E.state.history[+i]); open('plan'); },
      airport(code) { const ap = air.byCode.get(code); setDest({ name: `${ap.name} (${ap.code})`, sub: `${ap.city}, ${ap.country}`, lon: ap.lon, lat: ap.lat, cc: ap.cc }); open('plan'); },
      idea(i) { const x = IDEAS[+i]; setDest({ name: x[0], sub: x[2], lon: x[4], lat: x[3], cc: x[1] }); open('plan'); },
    },
  }),

  // ------------------------------------------------------------------ plan: all the ways to get there
  plan: () => {
    const scr = {
      title: 'Ways to get there',
      init() {
        const d = plan.dest;
        const km = dist(E.here(), [d.lon, d.lat]);
        scr.km = km;
        if (km < 80) loadRoad('foot');
        if (km < 60 && rideAvailability(...E.here()) > 15) loadRoad('bike');
        if (km < 400) loadRoad('car');
        E.preview([destPt(d, d.name), lineF(greatCircle(E.here(), [d.lon, d.lat]), '#ffffff', 2, 0.5)]);
      },
      view() {
        const d = plan.dest, st = E.state, t = E.now();
        if (!d) return note('No destination');
        const km = scr.km;
        const out = [`<div class="dest"><div class="dest-n">${flag(d.cc)} ${esc(d.name)}</div><div class="dest-s">${esc(d.sub || '')} · ${fmtDist(km)} as the crow flies</div></div>`];
        if (st.journey) out.push(note('Finish or cancel your current trip first.'));
        // walking
        if (km < 80) {
          const r = plan.routes.foot;
          out.push(r ? row('walk', `Walk${r.approx ? ' (approx.)' : ''}`, `${fmtDist(r.km)} · arrive ${tHere(t + r.sec * 1000)}`, fmtDur(r.sec * 1000), 'walk')
            : plan.err.foot === 'loading' ? row('walk', 'Walk', 'Finding a footpath…') : row('walk', 'Walk', esc(plan.err.foot || '…')));
        }
        if (plan.routes.bike) { const r = plan.routes.bike; out.push(row('bike', 'Bike share', `${fmtDist(r.km)} · ${money(bikePrice(r))}`, fmtDur(r.sec * 1000), 'bike')); }
        // ride-hailing
        if (km < 400) {
          const r = plan.routes.car, avail = rideAvailability(...E.here());
          if (avail < 4) out.push(row('ride', 'Ride-hailing', 'No drivers out here, too remote'));
          else if (r) out.push(row('ride', 'Rydr / Zoomo ride', `${fmtDist(r.km)} · from ${money(E.rideQuote(r, E.RIDE_TYPES[0], 'zoomo'))}`, fmtDur(r.sec * 1000), 'ride'));
          else out.push(row('ride', 'Ride-hailing', plan.err.car === 'loading' ? 'Checking the roads…' : esc(plan.err.car || '…')));
        }
        // public transport
        out.push(row('train', 'Public transport', plan.transit ? `${plan.transit.length} connections found · real timetables` : 'Trains, metro, buses, trams & ferries · real timetables', '', 'transit'));
        // flights
        if (km > 120) {
          const from = nearestAirports(st.player.lon, st.player.lat, 3, 200), to = nearestAirports(d.lon, d.lat, 3, 200);
          let direct = 0;
          for (const a of from) for (const b of to) if (air.routeMap[a.ap.i].get(b.ap.i)) direct++;
          out.push(row('flight', 'Fly', from.length && to.length ? `${from.map(x => x.ap.code).join('/')} → ${to.map(x => x.ap.code).join('/')} · ${direct ? direct + ' direct route' + (direct > 1 ? 's' : '') : 'connections'}` : 'No airport nearby', '', from.length && to.length ? 'fly' : ''));
        }
        // sea
        if (km > 60) {
          const pf = nearestPorts(st.player.lon, st.player.lat, 1, 300)[0], pt = nearestPorts(d.lon, d.lat, 1, 300)[0];
          if (pf && pt && pf.p !== pt.p) out.push(row('ship', 'By sea', `${pf.p.name} → ${pt.p.name} · ferries, freighters & cruises`, '', 'sea'));
        }
        return out.join('');
      },
      acts: {
        walk() { const r = plan.routes.foot; if (!r || E.state.journey) return; go('walk', r, 'Walk'); },
        bike() { const r = plan.routes.bike; if (!r || E.state.journey) return; if (!E.pay(bikePrice(r))) return flash('Not enough money'); go('bike', r, 'Bike share'); },
        ride() { open('ride', { app: 'rydr' }); },
        transit() { open('transitList'); },
        fly() { open('flights', { fromHere: true }); },
        sea() { open('harbor'); },
      },
      leave() { E.clearPreview(); },
    };
    return scr;
  },

  // ------------------------------------------------------------------ Transit app: stations near you, live boards
  transit: () => {
    const ts = { stops: null, err: '', at: null };
    const scr = {
      title: 'Transit',
      init() { load(); },
      view() {
        const out = [];
        out.push(row('search', plan.dest ? `Plan a trip to ${esc(plan.dest.name)}` : 'Plan a trip…', plan.dest ? 'Best connections with real timetables' : 'Search a destination, get door-to-door connections', '', 'plan', '', 'big'));
        if (plan.dest) out.push(row('pin', 'Somewhere else…', '', '', 'other'));
        out.push(sec('Stations near you'));
        if (ts.err) out.push(note(esc(ts.err)) + btn('Try again', 'retry'));
        else if (!ts.stops) out.push(spinner('Finding stations…'));
        else if (!ts.stops.length) out.push(note('No public transport stops within 3 km. Walk, hail a ride, or plan a trip to a bigger place.'));
        else ts.stops.slice(0, 25).forEach((s, i) => out.push(row(stopIcon(s.modes), esc(s.name), `${fmtDist(s.d)} away${s.modes ? ' · ' + modesText(s.modes) : ''}`, '', 'stop', i)));
        return out.join('');
      },
      acts: {
        plan() { if (plan.dest) open('transitList'); else open('search', { purpose: 'dest', title: 'Where to?', onPick: d => { setDest(d); back(); open('transitList'); } }); },
        other() { open('search', { purpose: 'dest', title: 'Where to?', onPick: d => { setDest(d); back(); open('transitList'); } }); },
        stop(i) { open('board', { stop: ts.stops[+i] }); },
        retry() { load(); },
      },
      leave() { E.clearPreview(); },
    };
    async function load() {
      ts.err = ''; ts.stops = null; refresh(scr);
      const [lon, lat] = E.here();
      try {
        let s = await svc.nearbyStops(lon, lat, 1.2);
        if (s.length < 3) s = await svc.nearbyStops(lon, lat, 3);
        ts.stops = s;
        E.preview(s.slice(0, 25).map(x => destPt(x, x.name, '#9b59ff')), false);
      } catch (e) { ts.err = 'The timetable service could not be reached (' + e.message + ').'; }
      refresh(scr);
    }
    return scr;
  },

  board: ({ stop }) => {
    const bs = { list: null, err: '', from: 0 };
    const walkMs = () => dist(E.here(), [stop.lon, stop.lat]) * 1.3 / 4.8 * 3600e3;
    const scr = {
      title: stop.name,
      init() { E.preview([destPt(stop, stop.name, '#9b59ff')], false); E.mapCmd({ t: 'fly', p: [stop.lon, stop.lat], z: 16, hold: 8000 }); load(E.now()); },
      view() {
        const tz = tzOf(stop);
        const out = [`<div class="dest-s pad">${fmtDist(dist(E.here(), [stop.lon, stop.lat]))} away · about ${fmtDur(walkMs())} on foot</div>`];
        if (bs.err) return out.join('') + note(esc(bs.err)) + btn('Try again', 'retry');
        if (!bs.list) return out.join('') + spinner('Loading departures…');
        if (!bs.list.length) return out.join('') + note('No departures in the next few hours.') + btn('Later departures', 'later');
        const reach = E.now() + walkMs();
        bs.list.forEach((d, i) => {
          const late = d.dep < reach;
          out.push(`<div class="row f dep ${late ? 'gone' : ''}" data-a="pick" data-arg="${i}"><div class="dep-t">${fmtTime(d.dep, tz)}${d.realTime ? '<i class="rt"></i>' : ''}</div><div class="row-main"><div class="row-t"><span class="chip" style="${d.color ? `background:${d.color};color:${textOn(d.color)}` : ''}">${icon(modeIcon('transit', d.mode))}${esc(d.line || svc.TRANSIT_LABEL[d.mode] || '')}</span> ${esc(d.headsign)}</div><div class="row-s">${d.from.track ? 'Platform ' + esc(d.from.track) + ' · ' : ''}${esc(svc.TRANSIT_LABEL[d.mode] || '')}${d.agency ? ' · ' + esc(d.agency) : ''}</div></div><div class="row-r muted">${fmtDur(d.dep - E.now())}</div></div>`);
        });
        out.push(btn('Later departures', 'later'));
        return out.join('');
      },
      acts: {
        pick(i) { open('hop', { dep: bs.list[+i], stop }); },
        later() { load((bs.list && bs.list.length ? bs.list[bs.list.length - 1].dep : E.now()) + 60000); },
        retry() { load(bs.from || E.now()); },
      },
      leave() { E.clearPreview(); },
    };
    async function load(t) {
      bs.from = t; bs.list = null; bs.err = ''; refresh(scr);
      try {
        const lists = await Promise.all(stop.ids.slice(0, 4).map(id => svc.departures(id, t).catch(() => [])));
        const seen = new Set();
        bs.list = lists.flat().filter(d => { const k = d.tripId + d.dep; if (seen.has(k)) return false; seen.add(k); return d.next.length; }).sort((a, b) => a.dep - b.dep).slice(0, 30);
      } catch (e) { bs.err = 'Departures could not be loaded (' + e.message + ').'; }
      refresh(scr);
    }
    return scr;
  },

  hop: ({ dep, stop }) => ({
    title: `${svc.TRANSIT_LABEL[dep.mode] || 'Line'} ${dep.line} → ${dep.headsign}`,
    init() { E.preview([lineF([[dep.from.lon, dep.from.lat], ...dep.next.map(s => [s.lon, s.lat])], dep.color || '#9b59ff', 4), ...dep.next.map(s => destPt(s, '', dep.color || '#9b59ff')), destPt(dep.from, dep.from.name, '#ffffff')]); },
    view() {
      const tz = tzOf(dep.from);
      return `<div class="dest-s pad">Departs ${fmtTime(dep.dep, tz)} from ${esc(dep.from.name)}${dep.from.track ? ', platform ' + esc(dep.from.track) : ''}. Where do you want to get off?</div>` +
        dep.next.map((s, i) => row(i === dep.next.length - 1 ? 'pin' : '<span class="stopdot"></span>', esc(s.name), `arrive ${fmtTime(s.arr, tz)} · ${fmtDur(s.arr - dep.dep)}`, money(fare(dep, i)), 'off', i)).join('');
    },
    acts: {
      async off(i) {
        if (E.state.journey) return flash('Finish your current trip first');
        const to = dep.next[+i];
        const here = E.here(), st = [dep.from.lon, dep.from.lat];
        let walk = null;
        if (dist(here, st) > 0.06) { try { walk = await svc.road('foot', here, st); } catch (e) { walk = svc.approxRoad('foot', here, st); } }
        const t = E.now();
        if (walk && t + walk.sec * 1000 > dep.dep - 20000) return flash("You can't reach the platform in time. Pick a later one.");
        if (dep.dep < t) return flash('That one has left');
        const price = fare(dep, +i);
        if (!E.pay(price)) return flash('Not enough money');
        let shape = null;
        try { shape = await svc.tripShape(dep.tripId); } catch (e) {}
        const stopsPath = [st, ...dep.next.slice(0, +i + 1).map(s => [s.lon, s.lat])];
        const coords = shape && shape.length > 1 ? svc.clipLine(shape, st, [to.lon, to.lat]) : stopsPath;
        const label = svc.TRANSIT_LABEL[dep.mode] || 'Transit';
        const tk = E.addTicket({ kind: 'transit', title: `${label} ${dep.line} to ${to.name}`, sub: `${dep.from.name} → ${to.name}`, dep: dep.dep, arr: to.arr, price, tz: tzOf(dep.from), data: { lines: [dep.line] } });
        const legs = [];
        if (walk) legs.push({ kind: 'walk', title: `Walk to ${dep.from.name}`, doing: `Walking to ${dep.from.name}`, sub: fmtDist(walk.km), dep: t, arr: t + walk.sec * 1000, coords: walk.coords });
        legs.push({ kind: 'transit', mode: dep.mode, color: dep.color, line: dep.line, headsign: dep.headsign, track: dep.from.track, title: `${label} ${dep.line} → ${dep.headsign}`, doing: `On the ${label.toLowerCase()} ${dep.line} to ${to.name}`, sub: dep.agency, wait: `${dep.from.track ? 'Platform ' + dep.from.track + ' · ' : ''}${dep.line} to ${dep.headsign}`, dep: dep.dep, arr: to.arr, coords, to });
        if (E.startJourney({ kind: 'transit', title: `${label} ${dep.line} to ${to.name}`, fromName: E.state.player.name, toName: to.name, legs, tickets: [tk.id] })) { E.clearPreview(); home(); open('journey'); }
      },
    },
    leave() { E.clearPreview(); },
  }),

  // ------------------------------------------------------------------ public transport list
  transitList: () => {
    const scr = {
      title: 'Public transport',
      init() { if (!plan.transit || E.now() - plan.transitAt > 15 * 60000) search(); else previewIts(); },
      view() {
        if (!plan.dest) return note('Choose a destination in Go first.');
        if (!plan.transit && !plan.transitErr) return spinner('Checking timetables…');
        if (plan.transitErr) return note(esc(plan.transitErr)) + btn('Try again', 'retry');
        if (!plan.transit.length) return note('No public transport connection found for this trip right now. Try another time, a ride to a bigger station, or a flight.') + btn('Search later departures', 'later');
        const tz = E.tzHere();
        return `<div class="dest-s pad">to ${esc(plan.dest.name)}</div>` + plan.transit.map((it, i) => {
          const chips = it.legs.filter(l => l.transit || l.km > 0.3).map(l => l.transit ? `<span class="chip" style="${l.color ? `background:${l.color};color:${textOn(l.color)}` : ''}">${icon(modeIcon('transit', l.mode))}${esc(l.line || svc.TRANSIT_LABEL[l.mode] || '')}</span>` : `<span class="chip walk">${icon('walk')}${Math.round((l.arr - l.dep) / 60000)}′</span>`).join('');
          const gone = it.dep < E.now() - 30000;
          return `<div class="row f it ${gone ? 'gone' : ''}" data-a="pick" data-arg="${i}"><div class="row-main"><div class="row-t">${fmtTime(it.dep, tz)} → ${fmtTime(it.arr, tzOf(plan.dest))} <span class="muted">· ${fmtDur(it.arr - it.dep)} · ${it.transfers} change${it.transfers === 1 ? '' : 's'}</span></div><div class="chips">${chips}</div></div><div class="row-r">${money(svc.itineraryFare(it))}</div></div>`;
        }).join('') + btn('Later departures', 'later');
      },
      acts: {
        retry() { search(); },
        later() { const last = plan.transit && plan.transit.length ? plan.transit[plan.transit.length - 1].dep + 60000 : E.now() + 3600e3; search(last); },
        pick(i) { open('itinerary', { it: plan.transit[+i] }); },
      },
      leave() { E.clearPreview(); },
    };
    function search(at) {
      plan.transit = null; plan.transitErr = ''; refresh(scr);
      const d = plan.dest;
      svc.transit(E.here(), [d.lon, d.lat], Math.max(E.now(), at || 0)).then(its => {
        if (plan.dest !== d) return;
        plan.transit = its; plan.transitAt = E.now(); previewIts(); refresh(scr);
      }).catch(e => { plan.transitErr = 'The timetable service could not be reached (' + e.message + ').'; refresh(scr); });
    }
    function previewIts() {
      if (!plan.transit || !plan.transit.length) return;
      const it = plan.transit[0];
      E.preview([...it.legs.map(l => lineF(l.coords, l.transit ? (l.color || '#3ddc97') : '#ffffff', l.transit ? 5 : 3)), destPt(plan.dest, plan.dest.name)]);
    }
    return scr;
  },

  itinerary: ({ it }) => ({
    title: 'Connection',
    init() { E.preview([...it.legs.map(l => lineF(l.coords, l.transit ? (l.color || '#3ddc97') : '#ffffff', l.transit ? 5 : 3)), destPt(plan.dest, plan.dest.name)]); },
    view() {
      const price = svc.itineraryFare(it);
      const gone = it.dep < E.now() - 30000;
      return `<div class="timeline">${it.legs.map(l => {
        const tz = tzOf(l.from);
        if (!l.transit) return `<div class="tl walk">${icon(l.mode === 'BIKE' ? 'bike' : 'walk')}<div><b>${fmtTime(l.dep, tz)}</b> Walk ${fmtDist(l.km)} to ${esc(l.to.name)}</div></div>`;
        return `<div class="tl" style="--lc:${l.color || 'var(--accent)'}">${icon(modeIcon('transit', l.mode))}<div><b>${fmtTime(l.dep, tz)}</b> ${esc(l.from.name)}${l.from.track ? ` · platform ${esc(l.from.track)}` : ''}<br><span class="line">${esc(svc.TRANSIT_LABEL[l.mode] || 'Transit')} ${esc(l.line)}</span> towards ${esc(l.headsign || l.to.name)}${l.agency ? ` · ${esc(l.agency)}` : ''}${l.realTime ? ' · <span class="live">live</span>' : ''}<br><b>${fmtTime(l.arr, tzOf(l.to))}</b> ${esc(l.to.name)}${l.to.track ? ` · platform ${esc(l.to.track)}` : ''} <span class="muted">(${l.stops} stops)</span></div></div>`;
      }).join('')}</div>
      ${gone ? note('This connection has already left.') : btn(`Buy ticket ${money(price)} & go`, 'buy', '', 'primary wide')}`;
    },
    acts: {
      buy() {
        if (E.state.journey) return flash('Finish your current trip first');
        const price = svc.itineraryFare(it);
        if (!E.pay(price)) return flash('Not enough money');
        const tk = E.addTicket({ kind: 'transit', title: `Ticket to ${plan.dest.name}`, sub: it.legs.filter(l => l.transit).map(l => `${svc.TRANSIT_LABEL[l.mode] || ''} ${l.line}`).join(' → '), dep: it.dep, arr: it.arr, price, tz: E.tzHere(), data: { lines: it.legs.filter(l => l.transit).map(l => l.line) } });
        const legs = it.legs.map(l => l.transit ? {
          kind: 'transit', mode: l.mode, color: l.color, line: l.line, headsign: l.headsign, track: l.from.track, title: `${svc.TRANSIT_LABEL[l.mode] || 'Transit'} ${l.line}${l.headsign ? ' → ' + l.headsign : ''}`,
          doing: `On the ${svc.TRANSIT_LABEL[l.mode] || 'train'} ${l.line} to ${l.to.name}`, sub: l.agency,
          wait: `${l.from.track ? 'Platform ' + l.from.track + ' · ' : ''}${l.line} to ${l.headsign || l.to.name}`,
          dep: l.dep, arr: l.arr, coords: l.coords, to: l.to,
        } : { kind: l.mode === 'BIKE' ? 'bike' : 'walk', title: `Walk to ${l.to.name}`, doing: `Walking to ${l.to.name}`, sub: fmtDist(l.km), wait: `Leave at ${tHere(l.dep)}`, dep: l.dep, arr: Math.max(l.arr, l.dep + 1000), coords: l.coords, to: l.to });
        const ok = E.startJourney({ kind: 'transit', title: `To ${plan.dest.name}`, fromName: E.state.player.name, toName: plan.dest.name, legs, tickets: [tk.id] });
        if (ok) { E.clearPreview(); home(); open('journey'); }
      },
    },
    leave() { E.clearPreview(); },
  }),

  // ------------------------------------------------------------------ ride-hailing apps
  rydr: () => SCREENS.ride({ app: 'rydr' }),
  zoomo: () => SCREENS.ride({ app: 'zoomo' }),
  ride: ({ app }) => {
    const appName = app === 'zoomo' ? 'Zoomo' : 'Rydr';
    const scr = {
      title: appName,
      init() { if (plan.dest && !E.state.journey) { loadRoad('car'); } root.dataset.app = app; },
      view() {
        const st = E.state;
        if (st.journey && st.journey.ride) {
          const r = st.journey.ride, s = E.status();
          return `<div class="ride-card ${app}"><div class="ride-big">${esc(s.title)}</div><div>${esc(r.name)} · ★${r.rating}</div><div>${esc(r.car)} · <b class="plate">${esc(r.plate)}</b></div><div class="muted">${esc(s.sub)}</div></div>`;
        }
        if (st.journey) return note('You are already travelling.');
        const avail = rideAvailability(...E.here());
        const out = [`<div class="ride-brand ${app}">${icon('ride')} ${appName}</div>`];
        if (avail < 4) return out.join('') + note(`No ${appName} drivers in this area. You're too far from a city.`);
        out.push(row('pin', plan.dest ? esc(plan.dest.name) : 'Where to?', plan.dest ? esc(plan.dest.sub || '') : 'Set your destination', '', 'dest'));
        if (!plan.dest) return out.join('');
        const r = plan.routes.car;
        if (!r) return out.join('') + (plan.err.car && plan.err.car !== 'loading' ? note(esc(plan.err.car)) : spinner('Pricing your ride…'));
        if (r.km > 400) return out.join('') + note('That is too far for a ride. Try a train or a flight.');
        out.push(`<div class="dest-s pad">${fmtDist(r.km)} · about ${fmtDur(r.sec * 1000)}${r.approx ? ' (estimated)' : ''}</div>`);
        for (const ty of E.RIDE_TYPES) out.push(row('ride', ty.name, `${ty.seats} seats · arrives ${tHere(E.now() + r.sec * 1000 + 5 * 60000)}`, money(E.rideQuote(r, ty, app)), 'req', ty.id));
        return out.join('');
      },
      acts: {
        dest() { open('search', { purpose: 'dest', title: 'Where to?', onPick: d => { setDest(d); back(); loadRoad('car'); draw(); E.preview([destPt(d, d.name)]); } }); },
        async req(id) {
          const ty = E.RIDE_TYPES.find(x => x.id === id), r = plan.routes.car;
          const price = E.rideQuote(r, ty, app);
          if (!E.pay(price)) return flash('Not enough money');
          flash(`Requesting a ${appName}…`);
          await E.requestRide({ dest: plan.dest, route: r, type: ty, app, price });
          E.clearPreview();
          draw();
        },
      },
      leave() { delete root.dataset.app; },
    };
    return scr;
  },

  // ------------------------------------------------------------------ flights (SkyHop)
  flights: (p) => {
    const st = E.state;
    const fs = { from: null, to: null, day: 0, results: null };
    const fromNear = nearestAirports(st.player.lon, st.player.lat, 4, 200);
    if (fromNear.length) fs.from = fromNear[0].ap;
    if (plan.dest && p.fromHere !== false) { const tn = nearestAirports(plan.dest.lon, plan.dest.lat, 3, 200); if (tn.length) fs.to = tn[0].ap; }
    const scr = {
      title: 'SkyHop flights',
      view() {
        const out = [];
        out.push(row('flight', fs.from ? `From ${esc(fs.from.city || fs.from.name)} (${fs.from.code})` : 'From: choose airport', fs.from ? esc(fs.from.name) : '', '', 'pickFrom'));
        out.push(row('pin', fs.to ? `To ${esc(fs.to.city || fs.to.name)} (${fs.to.code})` : 'To: choose airport', fs.to ? esc(fs.to.name) : '', '', 'pickTo'));
        out.push(`<div class="days">${[0, 1, 2, 3, 4, 5, 6].map(i => `<button class="day f ${i === fs.day ? 'on' : ''}" data-a="day" data-arg="${i}">${i === 0 ? 'Today' : fmtDate(dayStart(i), fs.from ? fs.from.tz : 'UTC').split(' ').slice(0, 2).join(' ')}</button>`).join('')}</div>`);
        if (fs.from && fs.to) {
          const res = results();
          if (!res.length) out.push(note('No flights on this day. Try another day, another airport, or a connection via a hub.'));
          for (let i = 0; i < res.length; i++) {
            const r = res[i];
            const f1 = r.legs[0], fl = r.legs[r.legs.length - 1];
            const price = r.legs.reduce((s, f) => s + f.price.eco, 0) * (r.legs.length > 1 ? 0.85 : 1);
            out.push(`<div class="row f fl" data-a="pick" data-arg="${i}"><div class="row-main"><div class="row-t">${fmtTime(f1.dep, fs.from.tz)} → ${fmtTime(fl.arr, fs.to.tz)}${dayDiff(f1.dep, fl.arr, fs.from.tz, fs.to.tz)} <span class="muted">· ${fmtDur(fl.arr - f1.dep)}</span></div><div class="row-s">${r.legs.map(f => esc(f.num)).join(' + ')} · ${esc(f1.carrier)}${r.legs.length > 1 ? ` · via ${r.via}` : ' · nonstop'}</div></div><div class="row-r">${money(Math.round(price))}</div></div>`);
          }
          if (fs.from) out.push(note(`${fs.from.code} has ${fs.from.size} routes. Route data: real airline network, updated weekly.`));
        } else if (fs.from) {
          out.push(sec(`Nonstop from ${fs.from.code}`));
          const dests = air.routes[fs.from.i].map(r => air.airports[r[0]]).sort((a, b) => b.size - a.size).slice(0, 40);
          for (const ap of dests) out.push(row(`<span class="flag">${flag(ap.cc)}</span>`, `${esc(ap.city || ap.name)} (${ap.code})`, esc(ap.country), '', 'setTo', ap.code));
        }
        return out.join('');
      },
      acts: {
        pickFrom() { open('search', { purpose: 'airport', title: 'Fly from…', onPick: r => { fs.from = r.ap || nearestAirports(r.lon, r.lat, 1, 300)[0]?.ap; fs.results = null; back(); } }); },
        pickTo() { open('search', { purpose: 'airport', title: 'Fly to…', onPick: r => { fs.to = r.ap || nearestAirports(r.lon, r.lat, 1, 300)[0]?.ap; fs.results = null; back(); } }); },
        setTo(code) { fs.to = air.byCode.get(code); fs.results = null; draw(); prevArc(); setFocus(2); },
        day(i) { fs.day = +i; fs.results = null; draw(); },
        pick(i) { open('flight', { offer: results()[+i], from: fs.from, to: fs.to }); },
      },
      init() { prevArc(); },
      leave() { E.clearPreview(); },
    };
    function prevArc() { if (fs.from && fs.to) E.preview([lineF(flightPath(fs.from, fs.to), '#7cc4ff', 3), destPt(fs.from, fs.from.code), destPt(fs.to, fs.to.code)]); }
    function dayStart(i) {
      const tz = fs.from ? fs.from.tz : 'UTC';
      if (i === 0) return E.now();
      const z = zoned(E.now() + i * 86400000, tz);
      return fromLocal(z.y, z.mo, z.d, 0, 0, tz);
    }
    function dayEnd(i) {
      const tz = fs.from ? fs.from.tz : 'UTC';
      const z = zoned(E.now() + i * 86400000, tz);
      return fromLocal(z.y, z.mo, z.d, 23, 59, tz) + 60000;
    }
    function results() {
      if (fs.results) return fs.results;
      const t0 = Math.max(E.now() + 45 * 60000, dayStart(fs.day)), t1 = dayEnd(fs.day);
      const direct = flightsBetween(fs.from.i, fs.to.i, t0, t1, E.now()).map(f => ({ legs: [f], dep: f.dep, arr: f.arr }));
      const conn = direct.length >= 6 ? [] : connections(fs.from.i, fs.to.i, t0, t1, E.now(), direct.length ? 6 : 14);
      const best = direct.length ? Math.min(...direct.map(d => d.arr - d.dep)) : Infinity;
      fs.results = direct.concat(conn.filter(c => c.arr - c.dep <= best * 1.6 + 2 * 3600e3)).sort((a, b) => a.dep - b.dep);
      return fs.results;
    }
    return scr;
  },

  flight: ({ offer, from, to }) => {
    let cls = 'eco';
    return {
      title: offer.legs.length > 1 ? `${from.code} → ${to.code} via ${offer.via}` : offer.legs[0].num,
      init() { E.preview([...offer.legs.map(f => lineF(flightPath(air.byCode.get(f.from), air.byCode.get(f.to)), '#7cc4ff', 3)), ...offer.legs.map(f => destPt(air.byCode.get(f.to), f.to)), destPt(from, from.code)]); },
      view() {
        const parts = offer.legs.map(f => {
          const A = air.byCode.get(f.from), B = air.byCode.get(f.to);
          return `<div class="bp"><div class="bp-top"><span>${esc(f.carrier)}</span><span>${esc(f.num)}</span></div><div class="bp-mid"><div><div class="bp-code">${A.code}</div><div>${fmtTime(f.dep, A.tz)}</div><div class="muted">${esc(fmtDate(f.dep, A.tz))}</div></div><div class="bp-plane">${icon('flight')}<div class="muted">${fmtDur(f.arr - f.dep)}</div></div><div><div class="bp-code">${B.code}</div><div>${fmtTime(f.arr, B.tz)}</div><div class="muted">${esc(fmtDate(f.arr, B.tz))}</div></div></div><div class="bp-bot muted">${esc(f.aircraft)} · ${fmtDist(f.km)} · Terminal ${f.terminal}</div></div>`;
        }).join(offer.legs.length > 1 ? `<div class="conn">Connection at ${offer.via} · ${fmtDur(offer.legs[1].dep - offer.legs[0].arr)}</div>` : '');
        const price = c => Math.round(offer.legs.reduce((s, f) => s + f.price[c], 0) * (offer.legs.length > 1 ? 0.85 : 1));
        return `${parts}
          <div class="classes">${[['eco', 'Economy'], ['prem', 'Premium'], ['bus', 'Business']].map(([k, n]) => `<button class="cls f ${k === cls ? 'on' : ''}" data-a="cls" data-arg="${k}"><div>${n}</div><b>${money(price(k))}</b></button>`).join('')}</div>
          ${btn(`Book ${money(price(cls))}`, 'book', '', 'primary wide')}
          ${note('Be at the departure airport: check-in opens 3 h before and closes 40 min before departure. Miss it and the plane leaves without you.')}`;
      },
      acts: {
        cls(k) { cls = k; draw(); },
        book() {
          const price = Math.round(offer.legs.reduce((s, f) => s + f.price[cls], 0) * (offer.legs.length > 1 ? 0.85 : 1));
          if (!E.pay(price)) return flash('Not enough money');
          const f1 = offer.legs[0], fl = offer.legs[offer.legs.length - 1];
          E.addTicket({
            kind: 'flight', title: offer.legs.length > 1 ? `${f1.from} → ${fl.to} (via ${offer.via})` : `${f1.num} ${f1.from} → ${f1.to}`,
            sub: `${f1.carrier} · ${{ eco: 'Economy', prem: 'Premium', bus: 'Business' }[cls]}`, dep: f1.dep, arr: fl.arr, price, tz: air.byCode.get(f1.from).tz, cls,
            data: { from: f1.from, to: fl.to, flights: offer.legs.map(f => ({ num: f.num, carrier: f.carrier, from: f.from, to: f.to, dep: f.dep, arr: f.arr, min: f.min, km: f.km, aircraft: f.aircraft, gate: f.gate, terminal: f.terminal })) },
          });
          flash('Booked! Now get to the airport.');
          E.clearPreview();
          const A = air.byCode.get(f1.from);
          home(); open('tickets');
          if (dist(E.here(), [A.lon, A.lat]) > 4) { setDest({ name: `${A.name} (${A.code})`, sub: `Terminal ${f1.terminal}`, lon: A.lon, lat: A.lat, cc: A.cc }); open('plan'); }
        },
      },
      leave() { E.clearPreview(); },
    };
  },

  // ------------------------------------------------------------------ ships (Harbor)
  harbor: () => {
    const hs = { from: null, to: null, list: null, loading: true };
    const scr = {
      title: 'Harbor · sea travel',
      init() {
        loadSea().then(() => {
          hs.loading = false;
          const near = nearestPorts(E.state.player.lon, E.state.player.lat, 1, 400)[0];
          hs.from = near ? near.p : null;
          if (plan.dest) { const t = nearestPorts(plan.dest.lon, plan.dest.lat, 1, 400)[0]; if (t && t.p !== hs.from) hs.to = t.p; }
          prev(); draw();
        });
      },
      view() {
        if (hs.loading) return spinner('Loading sea lanes…');
        const out = [];
        out.push(row('ship', hs.from ? `From ${esc(hs.from.name)}` : 'No seaport within 400 km', hs.from ? `${fmtDist(dist(E.here(), [hs.from.lon, hs.from.lat]))} from you` : 'Travel to the coast first', '', 'pickFrom'));
        out.push(row('pin', hs.to ? `To ${esc(hs.to.name)}` : 'To: choose a port', '', '', 'pickTo'));
        if (hs.from && hs.to) {
          const t0 = E.now() + 60 * 60000, list = sailings(hs.from, hs.to, t0, t0 + 21 * 86400000, E.now());
          hs.list = list;
          if (!list.length) out.push(note('No sailings on this route in the next three weeks.'));
          list.slice(0, 12).forEach((s, i) => out.push(row(icon('ship'), `${fmtDate(s.dep, tzOf(s.from))} ${fmtTime(s.dep, tzOf(s.from))} · ${esc(s.kind)}`, `${esc(s.ship)} · ${esc(s.line)} · ${fmtDur(s.arr - s.dep)}`, money(s.price), 'pick', i)));
        } else if (hs.from) {
          out.push(sec('Ports'));
          sea.ports.filter(p => p !== hs.from).map(p => ({ p, d: dist([hs.from.lon, hs.from.lat], [p.lon, p.lat]) })).sort((a, b) => a.d - b.d).slice(0, 40)
            .forEach(x => out.push(row(`<span class="flag">${flag(x.p.cc)}</span>`, esc(x.p.name), fmtDist(x.d), '', 'setTo', x.p.i)));
        }
        out.push(note('Local ferries also appear in Transit with real timetables.'));
        return out.join('');
      },
      acts: {
        pickFrom() { open('search', { purpose: 'port', title: 'Sail from…', onPick: r => { hs.from = r.port; back(); prev(); } }); },
        pickTo() { open('search', { purpose: 'port', title: 'Sail to…', onPick: r => { hs.to = r.port; back(); prev(); } }); },
        setTo(i) { hs.to = sea.ports[+i]; draw(); prev(); setFocus(2); },
        pick(i) {
          const s = hs.list[+i];
          if (!E.pay(s.price)) return flash('Not enough money');
          E.addTicket({ kind: 'ship', title: `${s.ship} to ${s.to.name}`, sub: `${s.line} · ${s.kind}`, dep: s.dep, arr: s.arr, price: s.price, tz: tzOf(s.from), data: { fromPort: s.from, toPort: s.to, ship: s.ship, line: s.line, kind: s.kind, dep: s.dep, arr: s.arr } });
          flash('Booked! Be at the port 4 h before sailing.');
          E.clearPreview(); home(); open('tickets');
          if (dist(E.here(), [s.from.lon, s.from.lat]) > 6) { setDest({ name: `Port of ${s.from.name}`, sub: 'Passenger terminal', lon: s.from.lon, lat: s.from.lat, cc: s.from.cc }); open('plan'); }
        },
      },
      leave() { E.clearPreview(); },
    };
    function prev() {
      if (hs.from && hs.to) { const r = seaRoute(hs.from, hs.to); if (r) E.preview([lineF(r.coords, '#3fa9f5', 3), destPt(hs.to, hs.to.name), destPt(hs.from, hs.from.name)]); }
    }
    return scr;
  },

  // ------------------------------------------------------------------ tickets
  tickets: () => ({
    title: 'Tickets',
    view() {
      const ts = E.state.tickets;
      if (!ts.length) return note('No tickets yet. Book flights in SkyHop, sailings in Harbor, or buy a transit ticket from Go.');
      const order = { active: 0, valid: 1, missed: 2, used: 3, refunded: 4, void: 5 };
      return [...ts].sort((a, b) => (order[a.status] - order[b.status]) || (a.status === 'valid' ? a.dep - b.dep : b.dep - a.dep)).slice(0, 60).map(t =>
        row(t.kind === 'transit' ? 'train' : t.kind, esc(t.title), `${fmtDate(t.dep, t.tz || E.tzHere())} ${fmtTime(t.dep, t.tz || E.tzHere())} · ${esc(t.sub || '')}`, `<span class="st ${t.status}">${STATUS[t.status]}</span>`, 'open', t.id)).join('');
    },
    acts: { open(id) { open('ticket', { id }); } },
  }),
  ticket: ({ id }) => ({
    title: 'Ticket',
    view() {
      const t = E.state.tickets.find(x => x.id === id);
      if (!t) return note('Ticket not found');
      const tz = t.tz || E.tzHere();
      const out = [`<div class="pass ${t.kind}"><div class="pass-k">${icon(t.kind === 'transit' ? 'train' : t.kind)} ${({ flight: 'Boarding pass', ship: 'Sailing ticket', transit: 'Transit ticket', ride: 'Ride receipt' })[t.kind]}</div><div class="pass-t">${esc(t.title)}</div><div>${esc(t.sub || '')}</div><div>${fmtDate(t.dep, tz)} · ${fmtTime(t.dep, tz)}</div>${t.kind === 'flight' ? t.data.flights.map(f => `<div class="muted">${esc(f.num)} ${f.from}→${f.to} · gate ${f.gate} · seat ${seat(t, f)}</div>`).join('') : ''}<div class="qr">${qr(t.id)}</div><div class="pass-f"><span class="st ${t.status}">${STATUS[t.status]}</span><b>${money(t.price)}</b></div></div>`];
      if (t.status === 'valid' && (t.kind === 'flight' || t.kind === 'ship')) {
        const where = t.kind === 'flight' ? air.byCode.get(t.data.from) : t.data.fromPort;
        const d = dist(E.here(), [where.lon, where.lat]);
        if (d > 4) out.push(btn(`Get to ${t.kind === 'flight' ? where.code : where.name} (${fmtDist(d)})`, 'getThere', '', 'primary wide'));
        else out.push(note(`You're at the ${t.kind === 'flight' ? 'airport' : 'port'}. Check-in is automatic once it opens (${fmtTime(t.dep - (t.kind === 'flight' ? 3 : 4) * 3600e3, tz)}).`));
        if (E.nextEvent()) out.push(btn('Skip to check-in', 'skip'));
        out.push(btn(`Cancel for refund (${t.dep - E.now() > 86400e3 ? '80' : '40'}%)`, 'refund'));
      }
      if (t.status === 'missed' && t.kind === 'flight') out.push(btn(`Rebook on next flight (${money(120)} fee)`, 'rebook', '', 'primary wide'));
      return out.join('');
    },
    acts: {
      getThere() {
        const t = E.state.tickets.find(x => x.id === id);
        const w = t.kind === 'flight' ? air.byCode.get(t.data.from) : t.data.fromPort;
        setDest({ name: t.kind === 'flight' ? `${w.name} (${w.code})` : `Port of ${w.name}`, sub: t.kind === 'flight' ? 'Airport' : 'Passenger terminal', lon: w.lon, lat: w.lat, cc: w.cc });
        open('plan');
      },
      refund() { const t = E.state.tickets.find(x => x.id === id); const a = E.refundTicket(t); flash(`Refunded ${money(a)}`); draw(); },
      rebook() {
        const t = E.state.tickets.find(x => x.id === id);
        const A = air.byCode.get(t.data.from), B = air.byCode.get(t.data.to);
        const t0 = E.now() + 90 * 60000, t1 = t0 + 2 * 86400000;
        let offer = flightsBetween(A.i, B.i, t0, t1, E.now()).map(f => ({ legs: [f], via: '' }))[0];
        if (!offer) offer = connections(A.i, B.i, t0, t1, E.now(), 4)[0];
        if (!offer) return flash('No flights in the next two days');
        if (!E.pay(120)) return flash('Not enough money for the change fee');
        t.status = 'void';
        const f1 = offer.legs[0], fl = offer.legs[offer.legs.length - 1];
        const nt = E.addTicket({ kind: 'flight', title: offer.legs.length > 1 ? `${f1.from} → ${fl.to} (via ${offer.via})` : `${f1.num} ${f1.from} → ${f1.to}`, sub: `${f1.carrier} · rebooked`, dep: f1.dep, arr: fl.arr, price: t.price, tz: A.tz, data: { from: f1.from, to: fl.to, flights: offer.legs.map(f => ({ num: f.num, carrier: f.carrier, from: f.from, to: f.to, dep: f.dep, arr: f.arr, min: f.min, km: f.km, aircraft: f.aircraft, gate: f.gate, terminal: f.terminal })) } });
        flash(`Rebooked on ${f1.num} at ${fmtTime(f1.dep, A.tz)}`);
        open('ticket', { id: nt.id }, true);
      },
      skip() { GLOBAL_ACTS.skip(); },
    },
  }),

  // ------------------------------------------------------------------ current journey
  journey: () => ({
    title: 'Your trip',
    view() {
      const j = E.state.journey;
      if (!j) return note('Not travelling right now.') + btn('Go somewhere', '__open', 'go', 'primary wide');
      const t = E.now(), pos = positionAt(j.legs, t);
      const items = j.legs.map((l, i) => {
        const tz = placeInfo(l.coords[0][0], l.coords[0][1]).tz;
        const state = i < pos.leg ? 'done' : i === pos.leg ? 'now' : '';
        const ic = l.ghost ? 'ride' : modeIcon(l.kind, l.mode);
        return `<div class="tl ${state}" ${l.color ? `style="--lc:${l.color}"` : ''}>${icon(ic)}<div><b>${fmtTime(l.dep, tz)}</b> ${esc(l.title)}${l.sub ? `<br><span class="muted">${esc(l.sub)}</span>` : ''}${state === 'now' && pos.waiting && l.wait ? `<br><span class="live">${esc(l.wait)}</span>` : ''}</div></div>`;
      }).join('');
      const last = j.legs[j.legs.length - 1];
      return `<div class="dest-s pad">${esc(j.title)} · arrive ${fmtTime(last.arr, placeInfo(last.coords[0][0], last.coords[0][1]).tz)} (${fmtDur(last.arr - t)})</div>
        <div class="btns">${btn(`${icon('film')} Watch`, 'watch', '', 'primary')}${E.nextEvent() ? btn(`${icon('ffwd')} Skip wait`, 'skip') : ''}${btn(`${icon('globe')} Overview`, 'overview')}${btn(`${icon('target')} Follow`, 'follow')}${E.canCancel() ? btn('Stop here', 'cancel', '', 'danger') : ''}</div>
        <div class="timeline">${items}</div>`;
    },
    acts: {
      skip() { GLOBAL_ACTS.skip(); draw(); },
      overview() { E.mapCmd({ t: 'overview' }); },
      watch() { open('watch'); },
      follow() { E.mapCmd({ t: 'recenter' }); },
      cancel() { if (E.cancelJourney()) { flash('Trip stopped'); draw(); } },
    },
  }),

  // ------------------------------------------------------------------ journal
  journal: () => ({
    title: 'Journal',
    view() {
      const s = E.state.stats, km = s.km || {};
      const total = Object.values(km).reduce((a, b) => a + b, 0);
      const by = Object.entries(km).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1]);
      const ic = k => ({ train: 'train', metro: 'metro', bus: 'bus', tram: 'tram' }[k] || k);
      return `<div class="stats"><div><b>${fmtDist(total)}</b><span>travelled</span></div><div><b>${s.countries.length}</b><span>countries</span></div><div><b>${s.cities.length}</b><span>places</span></div><div><b>${s.flights}</b><span>flights</span></div></div>
        <div class="flags">${s.countries.map(c => `<span title="${c}">${flag(c)}</span>`).join('')}</div>
        ${by.length ? `<div class="modes">${by.map(([k, v]) => `<span class="chip">${icon(ic(k))}${fmtDist(v)}</span>`).join('')}</div>` : ''}
        ${E.state.settings.money !== 'sandbox' ? note(`Wallet ${fmtMoney(E.state.wallet.balance)} · spent ${fmtMoney(E.state.wallet.spent)}`) : note(`Spent so far: ${fmtMoney(E.state.wallet.spent)}`)}
        ${sec('Trips')}
        ${E.state.journal.length ? E.state.journal.slice(0, 80).map(e => row(e.kind === 'transit' ? 'train' : e.kind, esc(e.title), `${fmtDate(e.t, E.tzHere())} · ${fmtDist(e.km)} · ${fmtDur(e.dur)}`, '', '')).join('') : note('Your trips will appear here.')}`;
    },
  }),

  // ------------------------------------------------------------------ clock
  clock: () => ({
    title: 'World clock',
    view() {
      const t = E.now(), tz = E.tzHere(), c = E.state.clock;
      return `<div class="bigclock"><div class="bc-t">${fmtTime(t, tz)}</div><div class="bc-d">${fmtDate(t, tz)} · ${esc(tz.replace(/_/g, ' '))}</div><div class="bc-s">${c.paused ? 'Paused' : c.scale === 1 ? 'Real time (1 second = 1 second)' : `×${c.scale}: 1 real second = ${fmtDur(c.scale * 1000)}`}</div></div>
        <div class="speeds">${E.SPEEDS.map(s => `<button class="spd f ${s === c.scale ? 'on' : ''}" data-a="set" data-arg="${s}">${s}×</button>`).join('')}</div>
        <div class="btns">${btn(c.paused ? `${icon('play')} Resume` : `${icon('pause')} Pause`, 'pause')}${E.nextEvent() ? btn(`${icon('ffwd')} Skip wait`, 'skip') : ''}${btn('Back to real time', 'real')}</div>
        ${note('Y speeds time up, X slows it down. Timetables and flights follow the in-game clock, so speeding up makes departures arrive sooner.')}`;
    },
    acts: {
      set(s) { E.setScale(+s); draw(); },
      pause() { E.setPaused(!E.state.clock.paused); draw(); },
      skip() { GLOBAL_ACTS.skip(); draw(); },
      real() { if (E.state.journey) return flash("Can't rewind time during a trip"); E.state.clock = { sim: Date.now(), real: Date.now(), scale: 1, paused: false }; E.setScale(1); flash('Clock synced to real time'); draw(); },
    },
  }),

  // ------------------------------------------------------------------ settings
  settings: (sp = {}) => ({
    title: 'Settings',
    view() {
      const ds = bridge.dualState();
      const inGame = !!E.currentSlot();
      return `${inGame ? row('home', 'Save & quit to title', `Slot ${E.currentSlot()} · saved automatically`, '', 'quit', '', 'big') : ''}
        ${sec('Sound')}${['musicVol', 'musicInGame'].map(optRow).join('')}
        ${sec('Map')}${['mapStyle', 'globe', 'sky', 'mapLabels', 'stations', 'showAirports', 'showSeaLanes'].map(optRow).join('')}
        ${sec('Camera')}${['follow', 'autoZoom', 'pitch'].map(optRow).join('')}
        ${sec('Look')}${['routeColor', 'dotColor', 'dotSize', 'accent', 'uiTheme', 'uiScale'].map(optRow).join('')}
        ${sec('Game')}${['units', 'h24', 'swapAB', 'money', 'notifications', 'keepAwake'].map(optRow).join('')}
        ${ds !== 'none' ? row('swap', 'Dual screen', ds === 'on' ? 'Map on top, phone on the bottom screen' : 'Everything on the top screen', ds === 'on' ? 'On' : 'Off', 'dual') : ''}
        ${E.state.settings.money === 'budget' ? row('wallet', 'Wallet', fmtMoney(E.state.wallet.balance), 'Top up', 'topup') : ''}
        ${inGame ? `${sec('World')}
        ${row('pin', 'Start somewhere else', 'Teleport to a new starting point (keeps your journal)', '', 'teleport')}
        ${row('close', 'Reset this save', 'Clear tickets, journal and stats in this slot', '', 'reset')}` : ''}
        ${sec('About')}
        ${note('Just Travel · map data © OpenStreetMap contributors · tiles OpenFreeMap, Esri, CARTO, OpenTopoMap · timetables Transitous (MOTIS) · routing OSRM/FOSSGIS · geocoding Photon by komoot · airline routes from Jonty/airline-route-data · sea lanes from searoute (Eurostat). Flight and sailing times are generated from the real route network.')}`;
    },
    acts: {
      dual() { bridge.setDual(bridge.dualState() !== 'on'); },
      quit() { enterTitle(); },
      topup() { E.state.wallet.balance += 1000; E.save(); flash('+$1,000'); draw(); },
      teleport() { if (E.state.journey) return flash('Finish your trip first'); open('start'); },
      reset() { open('confirm', { text: 'Reset this save? Tickets, journal and stats in this slot will be cleared.', yes: () => { E.resetGame(); stack.length = 0; open('start'); } }); },
    },
  }),

  confirm: ({ text, yes, fromTitle }) => ({
    title: 'Are you sure?', mode: fromTitle ? 'title' : undefined,
    view() { return `${note(esc(text))}<div class="btns">${btn('Cancel', '__back')}${btn('Yes', 'yes', '', 'danger')}</div>`; },
    acts: { yes() { yes(); } },
  }),
};

// ---------- helpers ----------
function slotLine(i) {
  const h = Math.floor(i.playMs / 3600e3), m = Math.round((i.playMs % 3600e3) / 60000);
  return `${i.countries} ${i.countries === 1 ? 'country' : 'countries'} · ${fmtDist(i.km)} · ${h ? h + 'h ' : ''}${m}m played`;
}
export function enterTitle() {
  if (E.currentSlot()) E.quitToTitle();
  bridge.setResume('');
  for (const s of stack) if (s.leave) s.leave();
  stack.length = 0;
  E.mapCmd({ t: 'title', on: true });
  music.setScene('title', E.state.settings);
  open('title');
}
function startSlot(name, fresh) {
  for (const s of stack) if (s.leave) s.leave();
  stack.length = 0;
  if (fresh) E.newGame(name); else E.loadGame(name);
  bridge.setResume(name);
  E.mapCmd({ t: 'title', on: false });
  music.setScene('game', E.state.settings);
  music.jingle(E.state.settings);
  if (!E.state.started) open('start');
  else { open('home'); if (E.state.journey) open('journey'); E.refreshPlace(); }
  renderBars();
}
/** Everything the cutscene needs to know about the current moment. */
function sceneInfo() {
  const st = E.state, t = E.now(), s = E.status(), j = st.journey;
  let leg = null, pos = null, here = E.here();
  if (j) { pos = positionAt(j.legs, t); leg = pos.done ? null : j.legs[Math.min(pos.leg, j.legs.length - 1)]; here = pos.p; }
  const tz = placeInfo(here[0], here[1]).tz;
  const z = zoned(t, tz);
  const info = { tod: z.h + z.mi / 60, title: s.title, sub: s.sub, progress: s.progress, accent: st.settings.accent, scene: pickScene({ status: s, leg, pos }) };
  if (!leg) return info;
  const left = leg.dep - t;
  info.countdown = pos.waiting ? (left > 0 ? 'in ' + fmtDur(left) : 'now') : '';
  info.line = leg.line || (leg.title || '').replace(/^.*?(\S+) →.*$/, '$1');
  info.headsign = leg.headsign || ''; info.track = leg.track || ''; info.color = leg.color;
  info.underground = leg.mode === 'SUBWAY' && (info.scene === 'platform' || Math.floor((pos.frac || 0) * 7) % 3 !== 2);
  if (info.scene === 'platform' || (info.scene === 'curb' && leg.kind === 'transit')) {
    info.arrive = pos.waiting && left < 90000 ? 1 - left / 90000 : 0;
    if (info.scene === 'curb') { info.app = `${svc.TRANSIT_LABEL[leg.mode] || 'Bus'} ${info.line}`; info.waitText = info.countdown; info.carColor = leg.color || '#2f7bff'; info.matched = true; }
  }
  if (info.scene === 'curb' && leg.kind === 'ride') {
    const r = j.ride || {};
    info.app = r.app ? `${r.app} · ${r.name || ''}` : 'Ride';
    if (leg.ghost) { info.matched = !pos.waiting; info.arrive = pos.waiting ? 0 : Math.max(0, (pos.frac - 0.7) / 0.3); info.waitText = pos.waiting ? 'Finding a driver…' : `${r.car || ''} · ${fmtDur(leg.arr - t)}`; }
    else { info.matched = true; info.arrive = 1; info.waitText = `${r.plate || ''} is here`; }
    info.carColor = /white/.test(r.car) ? '#eeeeee' : /black/.test(r.car) ? '#1a1a1a' : /silver|grey/.test(r.car) ? '#9aa1ab' : /blue/.test(r.car) ? '#2f5bd8' : /red/.test(r.car) ? '#c0392b' : '#dddddd';
  }
  if (info.scene === 'ride') info.etaText = fmtTime(leg.arr, tz);
  if (info.scene === 'window') {
    const km = leg._cum ? leg._cum[leg._cum.length - 1] : 10;
    info.speed = km / Math.max(0.01, (leg.arr - leg.dep) / 3600e3);
    info.bus = /BUS|COACH/.test(leg.mode || ''); info.urban = rideAvailability(here[0], here[1]) > 25;
    info.next = leg.to ? 'Next: ' + leg.to.name : '';
  }
  if (info.scene === 'gate') { const m = /gate (\S+)/i.exec(leg.doing || leg.wait || ''); info.gate = m ? m[1] : ''; info.boarding = !pos.waiting && /Boarding/.test(leg.title); }
  if (info.scene === 'flight') {
    const taxi = leg.taxi || 0.06, f = pos.waiting ? 0 : pos.frac;
    info.alt = f < taxi ? 0 : f > 1 - taxi ? 0 : Math.min(1, (f - taxi) / 0.05);
    info.rolling = f > taxi * 0.6 && f < taxi; info.progress = f;
    info.overSea = placeInfo(here[0], here[1]).km > 350; info.flightInfo = leg.title;
  }
  if (info.scene === 'baggage') { info.belt = 1 + (hash(leg.title || '') % 9); info.from = (j.title || '').split(' ')[1] || ''; }
  if (info.scene === 'ship') info.docked = pos.waiting || leg.kind === 'process';
  if (leg.kind === 'bike') info.bike = true;
  return info;
}
function fare(dep, i) {
  const pts = [[dep.from.lon, dep.from.lat], ...dep.next.slice(0, i + 1).map(s => [s.lon, s.lat])];
  let km = 0; for (let k = 1; k < pts.length; k++) km += dist(pts[k - 1], pts[k]);
  return Math.round(svc.legFare({ mode: dep.mode, km }) * 100) / 100;
}
function stopIcon(modes) { return modes && modes.length ? modeIcon('transit', modes.find(m => /RAIL|SUBWAY|SUBURBAN|METRO/.test(m)) || modes[0]) : 'transit'; }
function modesText(modes) { return [...new Set(modes.map(m => svc.TRANSIT_LABEL[m] || m))].slice(0, 3).join(', '); }
const STATUS = { valid: 'Valid', active: 'In use', used: 'Used', missed: 'Missed', refunded: 'Refunded', void: 'Void' };
const KB = [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '-'], ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '⌫'], ['clear', ' ', 'go']];
function bikePrice(r) { return Math.round((3 + (r.sec / 60) * 0.15) * 100) / 100; }
function textOn(hex) { const h = hex.replace('#', ''); if (h.length < 6) return '#fff'; const n = parseInt(h, 16); return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 150 ? '#111' : '#fff'; }
const tzOffMin = (t, tz) => tzOffset(t, tz);
function dayDiff(a, b, tza, tzb) {
  const da = new Date(a + tzOffMin(a, tza) * 60000).getUTCDate(), db = new Date(b + tzOffMin(b, tzb) * 60000).getUTCDate();
  return da !== db ? `<sup>+${Math.max(1, Math.round((b + tzOffMin(b, tzb) * 60000 - (a + tzOffMin(a, tza) * 60000)) / 86400000))}</sup>` : '';
}
function seat(t, f) { const h = hash(t.id + f.num); return (t.cls === 'bus' ? 1 + h % 6 : t.cls === 'prem' ? 10 + h % 6 : 18 + h % 30) + 'ABCDEF'[h % 6]; }
function qr(id) {
  const h = []; let x = hash(id);
  for (let i = 0; i < 121; i++) { x = (x * 1103515245 + 12345) >>> 0; h.push((x >> 16) & 1); }
  const corner = (r, c) => (r < 3 && c < 3) || (r < 3 && c > 7) || (r > 7 && c < 3);
  return `<svg viewBox="0 0 11 11">${h.map((b, i) => { const r = Math.floor(i / 11), c = i % 11; return (corner(r, c) ? !(r % 2 === 1 && c % 2 === 1 && (r === 1 || r === 9) && (c === 1 || c === 9)) : b) ? `<rect x="${c}" y="${r}" width="1" height="1"/>` : ''; }).join('')}</svg>`;
}

function go(kind, r, label) {
  const d = plan.dest, t = E.now();
  const legs = [{ kind, title: `${label} to ${d.name}`, doing: `${kind === 'walk' ? 'Walking' : 'Cycling'} to ${d.name}`, sub: fmtDist(r.km), dep: t, arr: t + r.sec * 1000, coords: r.coords, to: d }];
  if (E.startJourney({ kind, title: `${label} to ${d.name}`, fromName: E.state.player.name, toName: d.name, legs })) { E.clearPreview(); home(); open('journey'); }
}

function startAt(p) {
  const st = E.state;
  st.player.lon = p.lon; st.player.lat = p.lat; st.player.name = p.name; st.player.cc = p.cc || ''; st.player.city = p.city || '';
  st.started = true;
  E.sendPlayer();
  E.mapCmd({ t: 'fly', p: [p.lon, p.lat], z: 14, hold: 2500 });
  E.refreshPlace();
  E.save();
  stack.length = 0;
  open('home');
  flash(`Welcome to ${p.city || p.name}!`, 2500);
}

/** A spot was tapped on the map (either screen). */
export function mapTap(lon, lat) {
  if (!E.state.started || E.state.journey) return;
  const d = { name: 'Dropped pin', sub: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lon, lat, cc: '' };
  setDest(d);
  if (cur && cur.id === 'plan') { stack.pop(); }
  open('plan');
  svc.reverse(lon, lat).then(r => {
    if (plan.dest !== d) return;
    d.name = r.name; d.sub = [r.city, r.country].filter(Boolean).join(', '); d.cc = r.cc;
    E.state.history[0] = { ...E.state.history[0], name: d.name, sub: d.sub, cc: d.cc };
    E.preview([destPt(d, d.name), lineF(greatCircle(E.here(), [d.lon, d.lat]), '#ffffff', 2, 0.5)], false);
    refreshAll();
  }).catch(() => {});
}

const STARTS = [
  ['New York', 'US', 'Times Square, New York', 40.758, -73.9855], ['London', 'GB', 'Trafalgar Square, London', 51.508, -0.128],
  ['Paris', 'FR', 'Place de la Concorde, Paris', 48.8656, 2.3212], ['Tokyo', 'JP', 'Shibuya Crossing, Tokyo', 35.6595, 139.7005],
  ['Sydney', 'AU', 'Circular Quay, Sydney', -33.8611, 151.2108], ['São Paulo', 'BR', 'Avenida Paulista, São Paulo', -23.5614, -46.6559],
  ['Cape Town', 'ZA', 'V&A Waterfront, Cape Town', -33.9036, 18.4207], ['Mumbai', 'IN', 'Gateway of India, Mumbai', 18.922, 72.8347],
  ['Berlin', 'DE', 'Alexanderplatz, Berlin', 52.5219, 13.4132], ['Mexico City', 'MX', 'Zócalo, Mexico City', 19.4326, -99.1332],
  ['Singapore', 'SG', 'Marina Bay, Singapore', 1.2834, 103.8607], ['Istanbul', 'TR', 'Sultanahmet, Istanbul', 41.0055, 28.9768],
  ['Reykjavík', 'IS', 'Hallgrímskirkja, Reykjavík', 64.1417, -21.9266], ['Nairobi', 'KE', 'Kenyatta Avenue, Nairobi', -1.2841, 36.8233],
  ['Los Angeles', 'US', 'Santa Monica Pier, Los Angeles', 34.0094, -118.4973], ['Seoul', 'KR', 'Gwanghwamun, Seoul', 37.5759, 126.9768],
];
const IDEAS = [
  ['Eiffel Tower', 'FR', 'Paris, France', 48.8584, 2.2945], ['Machu Picchu', 'PE', 'Cusco Region, Peru', -13.1631, -72.545],
  ['Mount Fuji 5th Station', 'JP', 'Yamanashi, Japan', 35.3956, 138.7331], ['Sydney Opera House', 'AU', 'Sydney, Australia', -33.8568, 151.2153],
  ['Grand Canyon Village', 'US', 'Arizona, USA', 36.0544, -112.1401], ['Santorini (Oia)', 'GR', 'Greece', 36.4618, 25.3753],
  ['Ushuaia', 'AR', 'Tierra del Fuego, Argentina', -54.8019, -68.303], ['Nordkapp', 'NO', 'Finnmark, Norway', 71.1685, 25.7838],
  ['Hobbiton', 'NZ', 'Matamata, New Zealand', -37.8721, 175.6829], ['Petra', 'JO', "Ma'an, Jordan", 30.3285, 35.4444],
  ['Zermatt', 'CH', 'Valais, Switzerland', 46.0207, 7.7491], ['Ilulissat', 'GL', 'Greenland', 69.2198, -51.0986],
];

// ---------- boot ----------
export function mount(el) {
  root = el;
  root.innerHTML = `<div class="sb"></div><div class="now"></div><div class="view"></div><div class="toast"></div>`;
  sbEl = root.querySelector('.sb'); nowEl = root.querySelector('.now'); viewEl = root.querySelector('.view'); toastEl = root.querySelector('.toast');
  root.addEventListener('click', onClick);
  applyTheme();
  E.onChange(what => {
    if (what === 'tick' || what === 'clock') {
      renderBars();
      if (cur && (cur.id === 'journey' || cur.id === 'clock' || (cur.id === 'ride' || cur.id === 'rydr' || cur.id === 'zoomo')) && E.state.journey) { if (!cur._lastLive || Date.now() - cur._lastLive > 1000) { cur._lastLive = Date.now(); draw(); } }
      else if (cur && cur.id === 'clock') { if (!cur._lastLive || Date.now() - cur._lastLive > 1000) { cur._lastLive = Date.now(); draw(); } }
      return;
    }
    if (what === 'arrived') { flash(`Arrived: ${E.state.player.name}`, 3000); if (cur && (cur.id === 'journey' || cur.id === 'ride')) home(); else draw(); }
    if (what === 'newcountry') flash(`New country! ${flag(E.state.player.cc)} ${E.state.player.country || ''}`, 3500);
    if (what === 'missed') flash('You missed a departure. See Tickets.', 3500);
    if (what === 'journey' || what === 'tickets' || what === 'place') { renderBars(); if (cur && ['home', 'tickets', 'ticket', 'journey', 'go'].includes(cur.id)) draw(); }
  });
}
/** First screen after launch: straight back into a save (after a screen swap), or the title screen. */
export function boot(resume) {
  if (resume && E.slotInfo(resume) !== null) startSlot(resume, false);
  else enterTitle();
}
