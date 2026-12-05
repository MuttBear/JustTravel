// Bundled world data: real airports + real airline routes (carriers, block times) and the
// global shipping-lane network. Schedules are generated deterministically from the real
// route network, so the same flight exists every time you look for it.
import { hav, dist, greatCircle, rng, hash, zoned, fromLocal, pick, unwrap } from './util.js';

export const air = { airports: [], routes: [], carriers: [], byCode: new Map(), routeMap: [] };
export const sea = { nodes: null, adj: null, ports: [] };
let ready = null;

export function loadData() {
  if (ready) return ready;
  ready = (async () => {
    const a = await (await fetch('data/airports.json')).json();
    air.carriers = a.carriers;
    air.airports = a.airports.map((x, i) => ({ i, code: x[0], name: x[1], city: x[2], cc: x[3], country: x[4], lat: x[5], lon: x[6], tz: x[7], size: a.routes[i].length }));
    air.routes = a.routes;
    air.airports.forEach(ap => air.byCode.set(ap.code, ap));
    air.routeMap = a.routes.map(rs => { const m = new Map(); rs.forEach(r => m.set(r[0], r)); return m; });
    return true;
  })();
  return ready;
}

let seaReady = null;
export function loadSea() {
  if (seaReady) return seaReady;
  seaReady = (async () => {
    const s = await (await fetch('data/sea.json')).json();
    sea.nodes = s.nodes;
    const n = s.nodes.length / 2;
    const adj = Array.from({ length: n }, () => []);
    for (const line of s.lines) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const w = hav(s.nodes[a * 2 + 1], s.nodes[a * 2], s.nodes[b * 2 + 1], s.nodes[b * 2]);
      adj[a].push(b, w); adj[b].push(a, w);
    }
    sea.adj = adj;
    sea.ports = s.ports.map((p, i) => ({ i, name: p[0], cc: p[1], lat: p[2], lon: p[3], node: p[4], snap: p[5] }));
    return true;
  })();
  return seaReady;
}

// ---------- lookups ----------
export function nearestAirports(lon, lat, n = 3, maxKm = 250, minSize = 1) {
  const out = [];
  for (const ap of air.airports) {
    if (ap.size < minSize) continue;
    const d = hav(lat, lon, ap.lat, ap.lon);
    if (d <= maxKm) out.push({ ap, d, s: d - 12 * Math.log(ap.size + 1) });
  }
  out.sort((x, y) => x.s - y.s);
  return out.slice(0, n);
}
const tzCache = new Map();
/** Best-guess time zone + country for a point: from the nearest airport. */
export function placeInfo(lon, lat) {
  const key = Math.round(lon * 5) + ',' + Math.round(lat * 5);
  let v = tzCache.get(key);
  if (v) return v;
  let best = null, bd = 1e9;
  for (const ap of air.airports) { const d = hav(lat, lon, ap.lat, ap.lon); if (d < bd) { bd = d; best = ap; } }
  v = best ? { tz: best.tz, cc: best.cc, country: best.country, city: best.city, km: bd } : { tz: 'UTC', cc: '', country: '', city: '', km: 0 };
  if (tzCache.size > 2000) tzCache.clear();
  tzCache.set(key, v);
  return v;
}
/** Is ride-hailing plausible here? (near an airport with a reasonable network = urban area) */
export function rideAvailability(lon, lat) {
  let score = 0;
  for (const ap of air.airports) {
    const d = hav(lat, lon, ap.lat, ap.lon);
    if (d < 60) score += ap.size / (1 + d / 15);
  }
  return score; // 0 = rural, >30 busy city
}
export function searchAirports(q, n = 8) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const res = [];
  for (const ap of air.airports) {
    let s = 0;
    if (ap.code.toLowerCase() === q) s = 100;
    else if (ap.city.toLowerCase().startsWith(q)) s = 50;
    else if (ap.name.toLowerCase().includes(q)) s = 30;
    else if (ap.city.toLowerCase().includes(q)) s = 20;
    if (s) res.push({ ap, s: s + Math.log(ap.size + 1) * 3 });
  }
  return res.sort((a, b) => b.s - a.s).slice(0, n).map(r => r.ap);
}

// ---------- flights ----------
const SHORT = ['ATR 72-600', 'De Havilland Dash 8-400', 'Embraer E175'];
const MED = ['Airbus A320neo', 'Boeing 737-800', 'Embraer E190-E2', 'Airbus A220-300'];
const MEDL = ['Airbus A321neo', 'Boeing 737 MAX 8', 'Airbus A320', 'Boeing 757-200'];
const LONG = ['Boeing 787-9', 'Airbus A330-900', 'Boeing 767-300ER', 'Airbus A350-900'];
const ULTRA = ['Airbus A350-1000', 'Boeing 777-300ER', 'Airbus A380-800', 'Boeing 787-10'];

function aircraftFor(km, r) {
  return pick(r, km < 400 ? SHORT : km < 1300 ? MED : km < 4500 ? MEDL : km < 9000 ? LONG : ULTRA);
}

function carrierFactor(ci) { return 0.75 + (hash('cf' + ci) % 1000) / 1000 * 0.75; }

/** Flights from airport index a to b departing within [t0, t1] (ms UTC). */
export function flightsBetween(a, b, t0, t1, now = t0) {
  const r = air.routeMap[a].get(b);
  if (!r) return [];
  const [, min, km0, carriers] = r;
  const A = air.airports[a], B = air.airports[b];
  const km = km0 || Math.round(hav(A.lat, A.lon, B.lat, B.lon));
  const base = Math.sqrt(A.size * B.size);
  const out = [];
  const startLocal = zoned(t0 - 86400000, A.tz);
  const days = Math.ceil((t1 - t0) / 86400000) + 2;
  for (let di = 0; di < days; di++) {
    const dayUtc = Date.UTC(startLocal.y, startLocal.mo - 1, startLocal.d + di);
    const dd = new Date(dayUtc);
    const y = dd.getUTCFullYear(), mo = dd.getUTCMonth() + 1, d = dd.getUTCDate(), dow = dd.getUTCDay();
    carriers.forEach((ci, k) => {
      const seed = `${A.code}-${B.code}-${ci}`;
      const rr = rng(seed);
      let perDay = Math.round(base / 55 / Math.pow(carriers.length, 0.35) * (0.6 + rr()));
      perDay = Math.max(1, Math.min(min > 420 ? 2 : min > 240 ? 4 : 9, perDay));
      // thin routes don't fly every day
      if (base < 22) {
        const nDays = 2 + (hash(seed + 'd') % 5);
        const mask = rng(seed + 'm');
        const set = new Set(); while (set.size < nDays) set.add(Math.floor(mask() * 7));
        if (!set.has(dow)) return;
      }
      const C = air.carriers[ci];
      for (let s = 0; s < perDay; s++) {
        const r2 = rng(seed + ':' + s);
        const span = 17 * 60;
        let lm = 330 + Math.floor(((s + 0.15 + 0.7 * r2()) / perDay) * span);
        if (min > 420 && r2() < 0.5) lm = 18 * 60 + Math.floor(r2() * 330); // long-haul: many evening departures
        lm = Math.round(lm / 5) * 5;
        const dep = fromLocal(y, mo, d, Math.floor(lm / 60), lm % 60, A.tz);
        if (dep < t0 || dep > t1) continue;
        const dayVar = (hash(seed + s + d) % 11) - 5;
        const dur = Math.max(25, min + dayVar);
        const num = (C[0] || 'XX') + (100 + (hash(seed + 'n' + s) % 8900));
        const ahead = (dep - now) / 86400000;
        const urg = ahead < 1 ? 1.8 : ahead < 3 ? 1.4 : ahead < 7 ? 1.15 : ahead > 30 ? 0.9 : 1;
        const load = 0.85 + (hash(num + y + mo + d) % 1000) / 1000 * 0.5;
        const eco = Math.round((32 + 0.11 * Math.pow(km, 0.93)) * carrierFactor(ci) * urg * load);
        out.push({
          id: `${num}-${y}${String(mo).padStart(2, '0')}${String(d).padStart(2, '0')}`,
          num, carrier: C[1], carrierCode: C[0], from: A.code, to: B.code, a, b,
          dep, arr: dep + dur * 60000, min: dur, km, aircraft: aircraftFor(km, rng(num)),
          price: { eco, prem: Math.round(eco * 1.9), bus: Math.round(eco * (min > 150 ? 4.2 : 2.4)) },
          gate: String.fromCharCode(65 + hash(num + d) % 6) + (1 + hash(num + 'g' + d) % 40),
          terminal: 1 + hash(A.code + C[0]) % Math.max(1, Math.min(5, Math.round(A.size / 60))),
        });
      }
    });
  }
  return out.sort((x, y) => x.dep - y.dep);
}

/** One-stop connections a -> hub -> b. */
export function connections(a, b, t0, t1, now, max = 14) {
  const A = air.airports[a], B = air.airports[b];
  const direct = hav(A.lat, A.lon, B.lat, B.lon);
  const hubs = [];
  for (const r of air.routes[a]) {
    const x = r[0];
    if (x === b) continue;
    const r2 = air.routeMap[x].get(b);
    if (!r2) continue;
    const X = air.airports[x];
    const detour = (hav(A.lat, A.lon, X.lat, X.lon) + hav(X.lat, X.lon, B.lat, B.lon)) / Math.max(1, direct);
    if (detour > 1.6) continue;
    hubs.push({ x, score: detour - Math.log(X.size + 1) * 0.05 });
  }
  hubs.sort((p, q) => p.score - q.score);
  const out = [];
  for (const h of hubs.slice(0, 10)) {
    const first = flightsBetween(a, h.x, t0, t1, now);
    if (!first.length) continue;
    const second = flightsBetween(h.x, b, t0, t1 + 86400000 * 1.5, now);
    for (const f1 of first) {
      const f2 = second.find(f => f.dep >= f1.arr + 55 * 60000 && f.dep <= f1.arr + 14 * 3600000);
      if (f2) out.push({ legs: [f1, f2], dep: f1.dep, arr: f2.arr, via: air.airports[h.x].code });
    }
  }
  out.sort((p, q) => (p.arr - p.dep) - (q.arr - q.dep));
  const seen = new Set(), res = [];
  for (const c of out) { const k = c.legs[0].id; if (seen.has(k)) continue; seen.add(k); res.push(c); if (res.length >= max) break; }
  return res.sort((p, q) => p.dep - q.dep);
}

export function flightPath(A, B) { return greatCircle([A.lon, A.lat], [B.lon, B.lat]); }

// ---------- sea ----------
function dijkstra(src, dst) {
  const n = sea.adj.length, D = new Float64Array(n).fill(Infinity), P = new Int32Array(n).fill(-1);
  const heap = [[0, src]]; D[src] = 0;
  const push = it => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [d, u] = pop();
    if (u === dst) break;
    if (d > D[u]) continue;
    const e = sea.adj[u];
    for (let k = 0; k < e.length; k += 2) { const v = e[k], nd = d + e[k + 1]; if (nd < D[v]) { D[v] = nd; P[v] = u; push([nd, v]); } }
  }
  if (!isFinite(D[dst])) return null;
  const path = []; for (let u = dst; u !== -1; u = P[u]) path.push([sea.nodes[u * 2], sea.nodes[u * 2 + 1]]);
  return path.reverse();
}

const seaCache = new Map();
export function seaRoute(p1, p2) {
  const key = p1.i + '-' + p2.i;
  if (seaCache.has(key)) return seaCache.get(key);
  const crow = hav(p1.lat, p1.lon, p2.lat, p2.lon);
  const mid = crow < 150 ? [] : dijkstra(p1.node, p2.node); // short crossings (Dover–Calais, Helsinki–Tallinn) sail straight
  if (!mid) return null;
  const coords = mid.length ? unwrap([[p1.lon, p1.lat], ...mid, [p2.lon, p2.lat]]) : greatCircle([p1.lon, p1.lat], [p2.lon, p2.lat], 24);
  let km = 0; for (let i = 1; i < coords.length; i++) km += dist(coords[i - 1], coords[i]);
  const res = { coords, km };
  seaCache.set(key, res);
  return res;
}
export function nearestPorts(lon, lat, n = 3, maxKm = 400) {
  return sea.ports.map(p => ({ p, d: hav(lat, lon, p.lat, p.lon) })).filter(x => x.d <= maxKm).sort((a, b) => a.d - b.d).slice(0, n);
}
/** Passenger-carrying ship sailings (freighter passage & repositioning cruises). */
export function sailings(p1, p2, t0, t1, now) {
  const route = seaRoute(p1, p2);
  if (!route) return [];
  const seed = `${p1.name}>${p2.name}`;
  const r = rng(seed);
  const kind = route.km < 900 ? 'Ferry' : r() < 0.55 ? 'Freighter passage' : 'Cruise';
  const knots = kind === 'Ferry' ? 21 : kind === 'Cruise' ? 19 : 17;
  const kmh = knots * 1.852;
  const hours = route.km / kmh + (kind === 'Ferry' ? 0.5 : 6);
  const every = kind === 'Ferry' ? 1 : route.km < 4000 ? 3 + Math.floor(r() * 3) : 7 + Math.floor(r() * 8);
  const lines = kind === 'Ferry' ? ['Baltic & Blue Ferries', 'Strait Line', 'Harbour Express'] : kind === 'Cruise' ? ['Meridian Cruises', 'Aurora Line', 'Compass Voyages'] : ['Maersk', 'CMA CGM', 'MSC', 'Hapag-Lloyd', 'Grimaldi', 'NYK Line'];
  const ships = ['Aurora', 'Northern Star', 'Cape Horizon', 'Sea Wanderer', 'Pacific Dawn', 'Atlantic Spirit', 'Coral Bay', 'Ocean Gem', 'Harbour Light', 'Polar Wind'];
  const tz = placeInfo(p1.lon, p1.lat).tz;
  const z0 = zoned(t0, tz);
  const out = [];
  const epoch = Math.floor(Date.UTC(z0.y, z0.mo - 1, z0.d) / 86400000);
  for (let day = epoch - 1; day <= epoch + Math.ceil((t1 - t0) / 86400000) + 1; day++) {
    if ((day + (hash(seed) % every)) % every !== 0) continue;
    const dd = new Date(day * 86400000);
    const rr = rng(seed + day);
    const h = kind === 'Ferry' ? 7 + Math.floor(rr() * 14) : 14 + Math.floor(rr() * 7);
    const dep = fromLocal(dd.getUTCFullYear(), dd.getUTCMonth() + 1, dd.getUTCDate(), h, rr() < 0.5 ? 0 : 30, tz);
    if (dep < t0 || dep > t1) continue;
    const price = Math.round(kind === 'Ferry' ? 25 + route.km * 0.18 : (hours / 24) * (kind === 'Cruise' ? 210 : 115) + 60);
    out.push({ id: `S${hash(seed + day) % 100000}`, kind, line: pick(rr, lines), ship: (kind === 'Freighter passage' ? 'MV ' : 'MS ') + pick(rr, ships), from: p1, to: p2, dep, arr: dep + hours * 3600000, km: route.km, price });
  }
  return out;
}
