// The game "brain": world clock, the traveller, journeys, tickets, journal and saving.
// Runs on exactly one screen (the bottom screen in dual-screen mode, otherwise the only screen).
import * as bridge from './bridge.js';
import { positionAt, prepLegs, dist, fmtTime, fmtDur, fmtDist, settingsRef, simplify, cumulative, along, hash, rng, pick } from './util.js';
import { air, placeInfo, flightPath, seaRoute } from './data.js';
import * as svc from './services.js';

export const DEFAULT_SETTINGS = {
  mapStyle: 'liberty', globe: true, sky: true, pitch: 0, follow: 'follow', autoZoom: true,
  routeColor: '#ff5a36', dotColor: '#2f7bff', dotSize: 1, accent: '#ff5a36', uiTheme: 'dark', uiScale: 1,
  showAirports: true, showSeaLanes: false, stations: true, terrainShade: false, mapLabels: true,
  units: 'km', h24: true, swapAB: false, notifications: true, keepAwake: true, money: 'sandbox',
};

const SPEEDS = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800];
export { SPEEDS };

export const SLOTS = ['1', '2', '3'];
let slot = null;
export const currentSlot = () => slot;
const freshState = () => ({
  v: 1, started: false,
  clock: { sim: Date.now(), real: Date.now(), scale: 1, paused: false },
  player: { lon: -73.9857, lat: 40.7484, name: 'Midtown Manhattan', city: 'New York', country: 'United States', cc: 'US' },
  journey: null, tickets: [], wallet: { balance: 3000, spent: 0 }, journal: [],
  stats: { km: {}, trips: 0, countries: [], cities: [], flights: 0, airports: [] },
  history: [], playMs: 0, savedAt: 0,
});

export const state = {
  v: 1,
  started: false,
  clock: { sim: Date.now(), real: Date.now(), scale: 1, paused: false },
  player: { lon: -73.9857, lat: 40.7484, name: 'Midtown Manhattan', city: 'New York', country: 'United States', cc: 'US' },
  journey: null,
  tickets: [],
  wallet: { balance: 3000, spent: 0 },
  journal: [],
  stats: { km: {}, trips: 0, countries: [], cities: [], flights: 0, airports: [] },
  settings: { ...DEFAULT_SETTINGS },
  history: [], // recent destinations
};

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(what) { for (const fn of listeners) try { fn(what); } catch (e) { console.error(e); } }

// ---------- clock ----------
export function now() {
  const c = state.clock;
  if (c.paused) return c.sim;
  return c.sim + (Date.now() - c.real) * c.scale;
}
function rebase() { state.clock.sim = now(); state.clock.real = Date.now(); }
export function setScale(s) { rebase(); state.clock.scale = s; sendClock(); emit('clock'); save(); }
export function cycleSpeed(dir = 1) {
  const i = SPEEDS.indexOf(state.clock.scale);
  const n = SPEEDS[(Math.max(0, i) + dir + SPEEDS.length) % SPEEDS.length];
  setScale(n);
  return n;
}
export function setPaused(p) { rebase(); state.clock.paused = !!p; sendClock(); emit('clock'); }
/** Jump the clock forward (used by "skip the wait"). Never backwards. */
export function jumpTo(t) { const n = now(); if (t <= n) return; rebase(); state.clock.sim = t; sendClock(); emit('clock'); tick(true); save(); }

// ---------- where am I ----------
export function here() { return [state.player.lon, state.player.lat]; }
export function tzHere() { return placeInfo(state.player.lon, state.player.lat).tz; }
export function livePos() {
  const j = state.journey;
  if (!j) return { p: here(), b: 0, idle: true };
  const pos = positionAt(j.legs, now());
  const l = j.legs[Math.min(pos.leg, j.legs.length - 1)];
  if (l && l.ghost && !pos.waiting && !pos.done) return { ...pos, p: l.coords[l.coords.length - 1], vehicle: pos.p };
  return pos;
}

// ---------- saving (3 slots + one shared settings file) ----------
let saveTimer = 0;
const serialize = () => { const { settings, ...rest } = state; return JSON.stringify(rest, (k, v) => (k === '_cum' ? undefined : v)); };
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
/** Save immediately (the Android shell calls this before going to the background or swapping screens). */
export function saveNow() {
  clearTimeout(saveTimer);
  if (!slot || !state.started) return;
  rebase();
  state.savedAt = Date.now();
  bridge.saveSlot(slot, serialize());
}
export function saveSettings() { bridge.saveSlot('settings', JSON.stringify(state.settings)); }
export function loadSettings() {
  try { const s = JSON.parse(bridge.loadSlot('settings') || '{}'); state.settings = { ...DEFAULT_SETTINGS, ...s }; }
  catch (e) { state.settings = { ...DEFAULT_SETTINGS }; }
  applySettingsRefs();
}
/** One-time move of the old single save into slot 1. */
export function migrate() {
  const old = bridge.load();
  if (!old) return;
  try {
    const s = JSON.parse(old);
    if (s.settings && !bridge.loadSlot('settings')) bridge.saveSlot('settings', JSON.stringify(s.settings));
    if (!bridge.loadSlot('1')) { delete s.settings; s.savedAt = Date.now(); bridge.saveSlot('1', JSON.stringify(s)); }
  } catch (e) {}
  bridge.save('');
}
/** Summary of a slot for the title screen (null if empty). */
export function slotInfo(name) {
  const raw = bridge.loadSlot(name);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (!s.started) return null;
    const km = Object.values((s.stats && s.stats.km) || {}).reduce((a, b) => a + b, 0);
    return { slot: name, place: s.player.name, city: s.player.city, country: s.player.country, cc: s.player.cc, countries: (s.stats.countries || []).length, km, trips: s.stats.trips || 0, playMs: s.playMs || 0, savedAt: s.savedAt || 0, travelling: !!s.journey, journeyTitle: s.journey && s.journey.title, sim: s.clock && s.clock.sim };
  } catch (e) { return null; }
}
export function latestSlot() {
  return SLOTS.map(slotInfo).filter(Boolean).sort((a, b) => b.savedAt - a.savedAt)[0] || null;
}
function resetTo(s) {
  const settings = state.settings;
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, freshState(), s || {});
  state.settings = settings;
  state.stats = { km: {}, trips: 0, countries: [], cities: [], flights: 0, airports: [], ...(state.stats || {}) };
}
export function loadGame(name) {
  const raw = bridge.loadSlot(name);
  let s = null;
  try { s = raw ? JSON.parse(raw) : null; } catch (e) { s = null; }
  resetTo(s); delete state.settings_; slot = name;
  // The world kept turning while you were away, at the speed you left it at (only real time after 6 h)
  const c = state.clock, away = Date.now() - c.real;
  if (away > 6 * 3600e3 && c.scale > 1) { c.sim = c.sim + 6 * 3600e3 * c.scale + (away - 6 * 3600e3); c.real = Date.now(); }
  if (state.journey) prepLegs(state.journey.legs);
  lastPlay = Date.now();
  sendAll(); emit('all');
  return state.started;
}
export function newGame(name) {
  resetTo(null); slot = name; lastPlay = Date.now();
  bridge.deleteSlot(name);
  sendAll(); emit('all');
}
export function deleteGame(name) { bridge.deleteSlot(name); }
export function quitToTitle() {
  saveNow();
  slot = null;
  bridge.clearNotify(); bridge.keepAwake(false);
  toMap({ t: 'journey', legs: null });
  clearPreview();
}
export function load() { return false; }
export function resetGame() {
  if (slot) bridge.deleteSlot(slot);
  resetTo(null);
  sendAll(); emit('all');
}

export function setSetting(k, v) {
  state.settings[k] = v;
  applySettingsRefs();
  bridge.post({ t: 'settings', s: state.settings });
  if (localMap) localMap({ t: 'settings', s: state.settings });
  emit('settings'); saveSettings();
}
export function applySettingsRefs() {
  settingsRef.h24 = state.settings.h24;
  settingsRef.units = state.settings.units;
}

// ---------- talking to the map screen ----------
let localMap = null; // single-screen mode: deliver map messages directly
export function attachLocalMap(fn) { localMap = fn; }
function toMap(m) { if (localMap) localMap(m); else bridge.post(m); }
function sendClock() { toMap({ t: 'clock', c: { sim: now(), real: Date.now(), scale: state.clock.scale, paused: state.clock.paused } }); }
function slimLegs(legs) {
  return legs.map(l => ({ kind: l.kind, mode: l.mode, dep: l.dep, arr: l.arr, ease: l.ease, taxi: l.taxi, ghost: l.ghost, color: l.color, coords: l.coords }));
}
export function sendJourney() { toMap({ t: 'journey', legs: state.journey ? slimLegs(state.journey.legs) : null }); }
export function sendPlayer() { toMap({ t: 'player', p: here(), name: state.player.name }); }
export function sendAll() {
  toMap({ t: 'settings', s: state.settings });
  toMap({ t: 'title', on: !slot });
  sendClock(); sendPlayer(); sendJourney();
}
export function preview(features, fit = true) { toMap({ t: 'preview', features, fit }); }
export function clearPreview() { toMap({ t: 'preview', features: [] }); }
export function mapCmd(m) { toMap(m); }

// ---------- money ----------
export function canAfford(usd) { return state.settings.money === 'sandbox' || state.wallet.balance >= usd; }
export function pay(usd) {
  usd = Math.round(usd * 100) / 100;
  if (!canAfford(usd)) return false;
  if (state.settings.money !== 'sandbox') state.wallet.balance -= usd;
  state.wallet.spent += usd;
  return true;
}
export function refund(usd) { if (state.settings.money !== 'sandbox') state.wallet.balance += usd; state.wallet.spent -= usd; }

// ---------- journeys ----------
let jid = 0;
const newId = p => p + Date.now().toString(36) + (++jid);

export function canCancel() {
  const j = state.journey;
  if (!j) return false;
  const pos = positionAt(j.legs, now());
  const l = j.legs[pos.leg];
  if (!l) return true;
  if (pos.waiting) return l.kind !== 'process' || !j.locked;
  return l.kind === 'walk' || l.kind === 'bike' || l.ghost;
}
export function cancelJourney() {
  const j = state.journey;
  if (!j || !canCancel()) return false;
  const pos = livePos();
  state.player.lon = pos.p[0]; state.player.lat = pos.p[1];
  // any partial movement still counts
  logProgress(j, now());
  state.journey = null;
  if (j.onCancel) try { j.onCancel(); } catch (e) {}
  for (const t of state.tickets) if (j.tickets && j.tickets.includes(t.id) && t.status === 'active') t.status = t.kind === 'flight' || t.kind === 'ship' ? 'valid' : 'void';
  bridge.clearNotify();
  bridge.keepAwake(false);
  sendJourney(); sendPlayer();
  refreshPlace();
  emit('journey'); save();
  return true;
}

export function startJourney(j) {
  if (state.journey) return false;
  j.id = j.id || newId('J');
  j.legs = prepLegs(j.legs.filter(l => l.coords && l.coords.length));
  j.legs.forEach(l => { if (l.coords.length > 400) { l.coords = simplify(l.coords, 0.00005); l._cum = cumulative(l.coords); } });
  j.logged = j.logged || {};
  state.journey = j;
  for (const t of state.tickets) if (j.tickets && j.tickets.includes(t.id)) t.status = 'active';
  if (state.settings.keepAwake) bridge.keepAwake(true);
  sendJourney();
  emit('journey'); save();
  return true;
}

function logProgress(j, t) {
  // add distance travelled on legs (partial leg too) to the stats
  for (let i = 0; i < j.legs.length; i++) {
    const l = j.legs[i];
    if (l.ghost || l.kind === 'process') continue;
    let f = t >= l.arr ? 1 : t <= l.dep ? 0 : (t - l.dep) / (l.arr - l.dep);
    const km = (l._cum ? l._cum[l._cum.length - 1] : 0) * f;
    const prev = j.logged[i] || 0;
    if (km > prev) {
      const k = statKey(l);
      state.stats.km[k] = (state.stats.km[k] || 0) + (km - prev);
      j.logged[i] = km;
    }
  }
}
export function statKey(l) {
  if (l.kind === 'transit') {
    if (/RAIL|SUBURBAN|METRO|FUNICULAR/.test(l.mode)) return /SUBWAY|SUBURBAN|METRO/.test(l.mode) ? 'metro' : 'train';
    if (l.mode === 'SUBWAY') return 'metro';
    if (l.mode === 'FERRY') return 'ship';
    if (l.mode === 'TRAM') return 'tram';
    return 'bus';
  }
  return l.kind; // walk, bike, ride, flight, ship
}

function finishJourney(j) {
  logProgress(j, j.legs[j.legs.length - 1].arr);
  const last = j.legs[j.legs.length - 1];
  const end = last.coords[last.coords.length - 1];
  state.player.lon = end[0]; state.player.lat = end[1];
  state.player.name = j.toName || last.to?.name || state.player.name;
  state.stats.trips++;
  state.journal.unshift({ t: last.arr, title: j.title, from: j.fromName, to: state.player.name, kind: j.kind, km: j.legs.reduce((s, l) => s + (l.ghost || l.kind === 'process' ? 0 : (l._cum ? l._cum[l._cum.length - 1] : 0)), 0), dur: last.arr - j.legs[0].dep });
  if (state.journal.length > 400) state.journal.length = 400;
  for (const t of state.tickets) if (j.tickets && j.tickets.includes(t.id) && t.status === 'active') t.status = 'used';
  state.journey = null;
  if (j.onArrive) try { j.onArrive(); } catch (e) {}
  bridge.keepAwake(false);
  if (state.settings.notifications) bridge.notify('Arrived', `${j.title} · you're at ${state.player.name}`, -1);
  sendJourney(); sendPlayer();
  refreshPlace(true);
  emit('arrived');
  save();
}

export function refreshPlace(arrived) {
  const info = placeInfo(state.player.lon, state.player.lat);
  state.player.tz = info.tz;
  svc.reverse(state.player.lon, state.player.lat).then(p => {
    if (!state.journey) {
      if (!arrived || !state.player.name || state.player.name === 'Somewhere') state.player.name = p.name;
      state.player.city = p.city || info.city; state.player.country = p.country || info.country; state.player.cc = p.cc || info.cc;
      visit(state.player.cc, state.player.city);
      sendPlayer(); emit('place'); save();
    }
  }).catch(() => {
    state.player.city = info.city; state.player.cc = info.cc; state.player.country = info.country;
    visit(info.cc, info.city);
    emit('place');
  });
}
function visit(cc, city) {
  if (cc && !state.stats.countries.includes(cc)) { state.stats.countries.push(cc); emit('newcountry'); }
  if (city && !state.stats.cities.includes(city)) state.stats.cities.push(city);
}

// ---------- status text (HUD + phone status line) ----------
export function status() {
  const t = now();
  const j = state.journey;
  const tz = tzHere();
  if (!state.started) return { mode: 'idle', title: 'Welcome to Just Travel', sub: 'Choose where your trip begins', progress: -1 };
  if (!j) {
    const next = nextTicket();
    let line2 = '';
    if (next) {
      const where = next.kind === 'flight' ? air.byCode.get(next.data.from) : next.data.fromPort;
      const d = where ? dist(here(), [where.lon, where.lat]) : 999;
      if (next.status === 'valid' && d < (next.kind === 'flight' ? 4 : 6)) {
        const open = next.dep - (next.kind === 'flight' ? 3 * 3600e3 : 4 * 3600e3);
        line2 = t < open ? `${next.title} · check-in opens ${fmtTime(open, next.tz || tz)}` : `${next.title} · checking in…`;
      } else line2 = `Next: ${next.title} · departs ${fmtTime(next.dep, next.tz || tz)} (${fmtDur(next.dep - t)})`;
    }
    return { mode: 'idle', title: state.player.name || 'Exploring', sub: line2 || [state.player.city, state.player.country].filter(Boolean).join(', '), progress: -1 };
  }
  const pos = positionAt(j.legs, t);
  if (pos.done) return { mode: 'idle', title: 'Arriving…', sub: '', progress: 1 };
  const l = j.legs[pos.leg];
  const first = j.legs[0].dep, last = j.legs[j.legs.length - 1].arr;
  const total = Math.max(1, last - first), progress = Math.max(0, Math.min(1, (t - first) / total));
  if (pos.waiting) {
    const wait = l.wait || `Waiting · ${l.title}`;
    return { mode: 'wait', icon: l.kind, title: wait, sub: `${l.title} · ${l.kind === 'process' ? 'starts' : 'departs'} ${fmtTime(l.dep, tz)} · in ${fmtDur(l.dep - t)}`, progress, eta: last, waitUntil: l.dep, journeyTitle: j.title };
  }
  const remain = l.arr - t;
  const km = l._cum ? l._cum[l._cum.length - 1] : 0;
  const speed = l.kind === 'process' || l.ghost ? 0 : km / Math.max(1e-6, (l.arr - l.dep) / 3600e3);
  return {
    mode: 'move', icon: l.ghost ? 'wait' : l.kind, title: l.doing || l.title, sub: `${l.sub ? l.sub + ' · ' : ''}${l.kind === 'process' ? 'done' : 'arrive'} ${fmtTime(l.arr, placeInfo(l.coords[l.coords.length - 1][0], l.coords[l.coords.length - 1][1]).tz)} (${fmtDur(remain)})`,
    progress, eta: last, speed: Math.round(speed), journeyTitle: j.title, waitUntil: l.kind === 'process' || l.ghost ? l.arr : 0,
  };
}
/** Next interesting moment to skip to. */
export function nextEvent() {
  const t = now();
  const j = state.journey;
  if (j) {
    const pos = positionAt(j.legs, t);
    const l = j.legs[pos.leg];
    if (!l) return 0;
    if (pos.waiting) return l.dep - 60000;
    if (l.kind === 'process' || l.ghost) return l.arr - 5000;
    return 0;
  }
  const next = nextTicket();
  if (next && next.status === 'valid' && atDeparturePoint(next)) {
    const open = next.dep - (next.kind === 'flight' ? 3 * 3600e3 : 4 * 3600e3);
    if (t < open) return open + 1000;
  }
  return 0;
}

// ---------- tickets ----------
export function addTicket(tk) { tk.id = tk.id || newId('T'); tk.bought = now(); tk.status = tk.status || 'valid'; state.tickets.unshift(tk); emit('tickets'); save(); return tk; }
export function nextTicket() {
  return state.tickets.filter(t => (t.kind === 'flight' || t.kind === 'ship') && t.status === 'valid').sort((a, b) => a.dep - b.dep)[0] || null;
}
function atDeparturePoint(tk) {
  const where = tk.kind === 'flight' ? air.byCode.get(tk.data.from) : tk.data.fromPort;
  if (!where) return false;
  return dist(here(), [where.lon, where.lat]) < (tk.kind === 'flight' ? 4 : 6);
}
export function refundTicket(tk) {
  if (tk.status !== 'valid' && tk.status !== 'missed') return 0;
  const pct = tk.status === 'missed' ? 0 : tk.dep - now() > 86400e3 ? 0.8 : 0.4;
  const amt = Math.round(tk.price * pct * 100) / 100;
  refund(amt);
  tk.status = 'refunded';
  emit('tickets'); save();
  return amt;
}

function checkTickets() {
  const t = now();
  let changed = false;
  for (const tk of state.tickets) {
    if (tk.status !== 'valid') continue;
    if (tk.kind !== 'flight' && tk.kind !== 'ship') continue;
    const closes = tk.dep - (tk.kind === 'flight' ? 40 : 30) * 60000;
    if (t > closes) {
      tk.status = 'missed'; changed = true;
      if (state.settings.notifications) bridge.notify('Missed departure', `${tk.title} left without you`, -1);
      emit('missed');
      continue;
    }
    if (!state.journey && atDeparturePoint(tk)) {
      const open = tk.dep - (tk.kind === 'flight' ? 3 * 3600e3 : 4 * 3600e3);
      if (t >= open) { (tk.kind === 'flight' ? boardFlight : boardShip)(tk); changed = true; break; }
    }
  }
  if (changed) { emit('tickets'); save(); }
}

function at(p) { return [[p.lon, p.lat]]; }

function boardFlight(tk) {
  const t = now();
  const legs = [];
  const flights = tk.data.flights;
  const A0 = air.byCode.get(flights[0].from);
  const tzA = A0.tz;
  const r = rng(tk.id);
  const secMin = 12 + Math.floor(r() * 30);
  legs.push({ kind: 'process', title: `Check-in & security at ${A0.code}`, doing: `Security at ${A0.name}`, sub: 'Queue', dep: t, arr: Math.min(t + secMin * 60000, flights[0].dep - 50 * 60000), coords: at(A0) });
  if (legs[0].arr <= legs[0].dep) legs[0].arr = legs[0].dep + 60000;
  flights.forEach((f, i) => {
    const A = air.byCode.get(f.from), B = air.byCode.get(f.to);
    const path = flightPath(A, B);
    legs.push({ kind: 'process', title: `Boarding ${f.num}`, doing: `Boarding ${f.num} · gate ${f.gate}`, sub: `${f.carrier}`, wait: `At gate ${f.gate} · ${f.num} to ${B.city || B.code}`, dep: f.dep - 35 * 60000, arr: f.dep, coords: at(A) });
    legs.push({ kind: 'flight', title: `${f.num} ${A.code} → ${B.code}`, sub: `${f.carrier} · ${f.aircraft}`, wait: `Taxiing`, dep: f.dep, arr: f.arr, coords: path, ease: true, taxi: Math.min(0.12, 14 / Math.max(30, f.min)), to: { name: B.name } });
    const last = i === flights.length - 1;
    legs.push({ kind: 'process', title: last ? `Arrivals at ${B.code}` : `Transfer at ${B.code}`, doing: last ? `Deplaning & arrivals · ${B.name}` : `Connecting at ${B.name}`, sub: last ? 'Baggage claim' : 'Transfer desk', dep: f.arr, arr: f.arr + (last ? 18 + Math.floor(r() * 22) : 15) * 60000, coords: at(B) });
    state.stats.flights++;
    for (const c of [A.code, B.code]) if (!state.stats.airports.includes(c)) state.stats.airports.push(c);
  });
  const B = air.byCode.get(flights[flights.length - 1].to);
  startJourney({ kind: 'flight', title: tk.title, fromName: A0.name, toName: `${B.name} (${B.code})`, legs, tickets: [tk.id], locked: true });
  if (state.settings.notifications) bridge.notify('Checked in', `${tk.title} · gate ${flights[0].gate}`, 0);
}

function boardShip(tk) {
  const t = now();
  const s = tk.data;
  const route = seaRoute(s.fromPort, s.toPort);
  if (!route) { tk.status = 'void'; return; }
  const legs = [
    { kind: 'process', title: `Check-in at ${s.fromPort.name} terminal`, doing: `Port check-in · ${s.fromPort.name}`, sub: s.line, dep: t, arr: Math.min(t + 25 * 60000, s.dep - 20 * 60000), coords: at(s.fromPort) },
    { kind: 'ship', title: `${s.ship} to ${s.toPort.name}`, sub: `${s.line} · ${s.kind}`, wait: `Aboard ${s.ship} · sailing soon`, dep: s.dep, arr: s.arr, coords: route.coords, to: { name: s.toPort.name } },
    { kind: 'process', title: `Disembarking at ${s.toPort.name}`, doing: `Disembarking · ${s.toPort.name}`, sub: 'Passport control', dep: s.arr, arr: s.arr + 40 * 60000, coords: at(s.toPort) },
  ];
  if (legs[0].arr <= legs[0].dep) legs[0].arr = legs[0].dep + 60000;
  startJourney({ kind: 'ship', title: tk.title, fromName: s.fromPort.name, toName: `Port of ${s.toPort.name}`, legs, tickets: [tk.id], locked: true });
}

// ---------- ride-hailing ----------
const DRIVERS = ['Ahmed', 'Maria', 'Kenji', 'Fatima', 'Lucas', 'Priya', 'Tomasz', 'Aisha', 'Diego', 'Mei', 'Kwame', 'Sofia', 'Ivan', 'Olu', 'Hana', 'Mateo', 'Leila', 'Arjun', 'Chloe', 'Samir', 'Yuki', 'Nia', 'Pedro', 'Elif'];
const CARS = ['Toyota Prius', 'Toyota Camry', 'Honda Civic', 'Hyundai Ioniq', 'Kia Niro', 'Skoda Octavia', 'Tesla Model 3', 'Nissan Leaf', 'VW Passat', 'Ford Fusion', 'Chevrolet Malibu', 'BYD Atto 3'];
const XL = ['Toyota Sienna', 'Honda Odyssey', 'VW Touran', 'Chrysler Pacifica', 'Kia Carnival'];
const COLORS = ['white', 'black', 'silver', 'grey', 'blue', 'red'];

export const RIDE_TYPES = [
  { id: 'eco', name: 'Economy', mult: 1, seats: 4 },
  { id: 'comfort', name: 'Comfort', mult: 1.38, seats: 4 },
  { id: 'xl', name: 'XL', mult: 1.75, seats: 6 },
];
export function rideQuote(route, type, app) {
  const surge = 1 + (Math.max(0, Math.sin(now() / 3600e3)) * 0.4);
  const base = app === 'zoomo' ? { f: 2.1, km: 1.05, min: 0.32 } : { f: 2.6, km: 1.15, min: 0.28 };
  return Math.max(6, Math.round((base.f + route.km * base.km + route.sec / 60 * base.min) * type.mult * surge * 100) / 100);
}

/** Request a ride: finds a driver nearby, drives them to you, then drives you. */
export async function requestRide({ dest, route, type, app, price }) {
  const pickup = here();
  const r = rng(now() + ':' + pickup.join());
  const ang = r() * Math.PI * 2, km = 0.8 + r() * 2.5;
  const start = [pickup[0] + Math.cos(ang) * km / (111 * Math.cos(pickup[1] * Math.PI / 180)), pickup[1] + Math.sin(ang) * km / 111];
  let approach;
  try { approach = await svc.road('car', start, pickup); } catch (e) { approach = svc.approxRoad('car', start, pickup); }
  const t = now();
  const find = (15 + r() * 60) * 1000;
  const name = pick(r, DRIVERS), car = `${pick(r, COLORS)} ${pick(r, type.id === 'xl' ? XL : CARS)}`;
  const plate = String.fromCharCode(65 + Math.floor(r() * 26), 65 + Math.floor(r() * 26), 65 + Math.floor(r() * 26)) + ' ' + (100 + Math.floor(r() * 899));
  const rating = (4.6 + r() * 0.39).toFixed(2);
  const appName = app === 'zoomo' ? 'Zoomo' : 'Rydr';
  const dep1 = t + find, arr1 = dep1 + Math.max(60, approach.sec * (0.9 + r() * 0.4)) * 1000;
  const dep2 = arr1 + (40 + r() * 80) * 1000;
  const tk = addTicket({ kind: 'ride', title: `${appName} ${type.name} to ${dest.name}`, sub: `${name} · ${car} · ${plate}`, dep: dep2, arr: dep2 + route.sec * 1000, price, data: { driver: name, car, plate, rating, app: appName } });
  const legs = [
    { kind: 'ride', ghost: true, title: `${name} is on the way`, doing: `${name} is on the way · ${car}`, sub: `${plate} · ★${rating}`, wait: `${appName}: finding you a driver…`, dep: dep1, arr: arr1, coords: approach.coords },
    { kind: 'ride', title: `${appName} to ${dest.name}`, doing: `Riding with ${name}`, sub: `${car} · ${plate}`, wait: `${name} has arrived · ${car} · ${plate}`, dep: dep2, arr: dep2 + route.sec * 1000, coords: route.coords, to: { name: dest.name } },
  ];
  startJourney({ kind: 'ride', title: `${appName} to ${dest.name}`, fromName: state.player.name, toName: dest.name, legs, tickets: [tk.id], ride: { name, car, plate, rating, app: appName } });
  return tk;
}

// ---------- the loop ----------
let lastStatusAt = 0, lastNotifyAt = 0;
let lastPlay = Date.now();
export function tick(force) {
  if (!slot) return;
  const nowReal = Date.now();
  if (state.started) state.playMs = (state.playMs || 0) + Math.min(5000, nowReal - lastPlay);
  lastPlay = nowReal;
  const t = now();
  const j = state.journey;
  if (j) {
    const pos = positionAt(j.legs, t);
    if (pos.done) { finishJourney(j); return; }
    if (Date.now() - lastNotifyAt > 15000 && state.settings.notifications) {
      lastNotifyAt = Date.now();
      const s = status();
      bridge.notify(s.journeyTitle || 'Travelling', s.title + ' · ' + s.sub, Math.round(s.progress * 100));
    }
  } else checkTickets();
  if (force || Date.now() - lastStatusAt > 500) {
    lastStatusAt = Date.now();
    const s = status();
    toMap({ t: 'hud', s, place: state.player.name, tz: tzHere(), clock: { sim: now(), real: Date.now(), scale: state.clock.scale, paused: state.clock.paused } });
    emit('tick');
  }
}

let loopTimer = 0;
export function startLoop() {
  clearInterval(loopTimer);
  loopTimer = setInterval(() => tick(false), 250);
  setInterval(() => { if (slot && state.started) save(); }, 10000);
}
