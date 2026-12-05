// Shared helpers: geography, polylines, time zones, formatting, seeded randomness.
// Used by both screens (the map screen computes positions itself so movement is smooth).

export const R_EARTH = 6371.0088; // km
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

export function hav(lat1, lon1, lat2, lon2) {
  const a = Math.sin((lat2 - lat1) * D2R / 2) ** 2 +
    Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin((lon2 - lon1) * D2R / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** distance in km between [lon,lat] pairs */
export const dist = (a, b) => hav(a[1], a[0], b[1], b[0]);

export function bearing(a, b) {
  const p1 = a[1] * D2R, p2 = b[1] * D2R, dl = (b[0] - a[0]) * D2R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}

/** Great-circle path between [lon,lat] a and b, n segments, longitudes kept continuous. */
export function greatCircle(a, b, n) {
  const d = dist(a, b) / R_EARTH;
  if (!n) n = Math.max(2, Math.min(256, Math.ceil(d * R_EARTH / 40)));
  if (d < 1e-9) return [a.slice(), b.slice()];
  const [l1, p1] = [a[0] * D2R, a[1] * D2R], [l2, p2] = [b[0] * D2R, b[1] * D2R];
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    out.push([Math.atan2(y, x) * R2D, Math.atan2(z, Math.sqrt(x * x + y * y)) * R2D]);
  }
  return unwrap(out);
}

/** Make longitudes continuous across the antimeridian (MapLibre draws them correctly then). */
export function unwrap(coords) {
  const out = [coords[0].slice()];
  for (let i = 1; i < coords.length; i++) {
    let lon = coords[i][0];
    const prev = out[i - 1][0];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    out.push([lon, coords[i][1]]);
  }
  return out;
}
export const normLon = lon => ((lon + 540) % 360) - 180;

/** Google encoded polyline -> [[lon,lat]...] */
export function decodePolyline(str, precision = 5) {
  const f = Math.pow(10, precision), out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length + 1);
      const d = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (which === 0) lat += d; else lon += d;
    }
    out.push([lon / f, lat / f]);
  }
  return out;
}

/** Cumulative distances (km) for a polyline. */
export function cumulative(coords) {
  const c = [0];
  for (let i = 1; i < coords.length; i++) c.push(c[i - 1] + dist(coords[i - 1], coords[i]));
  return c;
}

/** Point and bearing at fraction f (0..1) along a polyline, by distance. */
export function along(coords, cum, f) {
  if (!coords.length) return { p: [0, 0], b: 0, i: 0 };
  if (coords.length === 1) return { p: coords[0], b: 0, i: 0 };
  const total = cum[cum.length - 1];
  const target = Math.max(0, Math.min(1, f)) * total;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= target) lo = m; else hi = m; }
  const seg = cum[hi] - cum[lo];
  const t = seg > 0 ? (target - cum[lo]) / seg : 0;
  const a = coords[lo], b = coords[hi];
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], b: bearing(a, b), i: lo };
}

/** Simplify a polyline (Douglas–Peucker on plain degrees) to keep messages small. */
export function simplify(coords, tol = 0.0002) {
  if (coords.length < 3) return coords;
  const keep = new Uint8Array(coords.length); keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let md = 0, mi = -1;
    const [x1, y1] = coords[s], [x2, y2] = coords[e];
    const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
    for (let i = s + 1; i < e; i++) {
      const [x, y] = coords[i];
      let t = L ? ((x - x1) * dx + (y - y1) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      const ex = x1 + t * dx - x, ey = y1 + t * dy - y, d = ex * ex + ey * ey;
      if (d > md) { md = d; mi = i; }
    }
    if (mi > 0 && md > tol * tol) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
  }
  return coords.filter((_, i) => keep[i]);
}

// ---------- seeded randomness (stable schedules) ----------
export function hash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
export function rng(seed) {
  let s = typeof seed === 'number' ? seed >>> 0 : hash(String(seed));
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];

// ---------- time zones ----------
const dtfCache = new Map();
function dtf(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); }
    catch (e) { f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); }
    dtfCache.set(tz, f);
  }
  return f;
}
/** Wall-clock parts of instant t (ms) in zone tz. */
export function zoned(t, tz) {
  const o = {};
  for (const p of dtf(tz || 'UTC').formatToParts(new Date(t))) if (p.type !== 'literal') o[p.type] = +p.value;
  return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}
/** Offset of zone tz from UTC at instant t, in minutes. */
export function tzOffset(t, tz) {
  const z = zoned(t, tz);
  return Math.round((Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi, z.s) - Math.floor(t / 1000) * 1000) / 60000);
}
/** UTC instant for local wall time (y,mo,d,h,mi) in tz. */
export function fromLocal(y, mo, d, h, mi, tz) {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) guess = Date.UTC(y, mo - 1, d, h, mi) - tzOffset(guess, tz) * 60000;
  return guess;
}

// ---------- formatting ----------
export const settingsRef = { h24: true, units: 'km', currency: 'USD' };
const pad = n => String(n).padStart(2, '0');
export function fmtTime(t, tz) {
  const z = zoned(t, tz);
  if (settingsRef.h24) return `${pad(z.h)}:${pad(z.mi)}`;
  const h = z.h % 12 || 12;
  return `${h}:${pad(z.mi)} ${z.h < 12 ? 'am' : 'pm'}`;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function fmtDate(t, tz) {
  const z = zoned(t, tz);
  const dow = new Date(Date.UTC(z.y, z.mo - 1, z.d)).getUTCDay();
  return `${DOW[dow]} ${z.d} ${MON[z.mo - 1]}`;
}
export function fmtDur(ms) {
  ms = Math.max(0, ms);
  const m = Math.round(ms / 60000);
  if (m < 1) return `${Math.max(0, Math.round(ms / 1000))}s`;
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return r ? `${h}h ${pad(r)}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}
export function fmtDist(km) {
  if (settingsRef.units === 'mi') {
    const mi = km * 0.621371;
    return mi < 0.2 ? `${Math.round(mi * 5280)} ft` : mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi).toLocaleString('en-US')} mi`;
  }
  return km < 1 ? `${Math.round(km * 1000)} m` : km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-US')} km`;
}
export function fmtSpeed(kmh) {
  return settingsRef.units === 'mi' ? `${Math.round(kmh * 0.621371)} mph` : `${Math.round(kmh)} km/h`;
}
export function fmtMoney(usd) {
  return '$' + (Math.round(usd * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: usd % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function flag(cc) {
  if (!cc || cc.length !== 2) return '';
  return String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));
}

// ---------- journey geometry (shared by brain and map) ----------
/** Prepare legs for fast position lookups. */
export function prepLegs(legs) {
  for (const l of legs) if (!l._cum) l._cum = cumulative(l.coords);
  return legs;
}
/** Where is the traveller at sim time t on a journey?  */
export function positionAt(legs, t) {
  if (!legs || !legs.length) return null;
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i];
    if (t < l.dep) {
      // waiting before this leg starts, at its start point (or previous leg's end)
      const p = l.coords[0];
      return { leg: i, waiting: true, p, b: 0, frac: 0 };
    }
    if (t < l.arr) {
      const raw = (t - l.dep) / Math.max(1, l.arr - l.dep);
      const f = l.ease ? easeFlight(raw, l) : raw;
      const a = along(l.coords, l._cum || (l._cum = cumulative(l.coords)), f);
      return { leg: i, waiting: false, p: a.p, b: a.b, frac: raw };
    }
  }
  const last = legs[legs.length - 1];
  return { leg: legs.length, waiting: false, done: true, p: last.coords[last.coords.length - 1], b: 0, frac: 1 };
}
/** Planes: slow taxi/climb, fast cruise, slow approach. Returns distance fraction. */
export function easeFlight(f, l) {
  const tx = l.taxi || 0.06; // portion of time spent taxiing at each end
  if (f < tx) return 0.002 * (f / tx);
  if (f > 1 - tx) return 0.998 + 0.002 * ((f - (1 - tx)) / tx);
  const g = (f - tx) / (1 - 2 * tx);
  // smooth accel/decel over the airborne part
  const s = g < 0.1 ? 5 * g * g : g > 0.9 ? 1 - 5 * (1 - g) * (1 - g) : 0.05 + (g - 0.1) * (0.9 / 0.8);
  return 0.002 + 0.996 * s;
}
