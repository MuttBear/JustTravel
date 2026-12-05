// Live world services (all free, open data):
//  - Photon (komoot) geocoding over OpenStreetMap
//  - OSRM routing over OpenStreetMap, hosted by FOSSGIS (car / foot / bike)
//  - Transitous (MOTIS 2): real timetables for trains, metros, trams, buses and ferries worldwide
// Every call is made only when the player asks for it, and results are cached, to stay light
// on these volunteer-run services.
import { getJSON } from './bridge.js';
import { decodePolyline, dist, greatCircle, cumulative } from './util.js';

const cache = new Map();
function cached(key, ttlMs, fn) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < ttlMs) return c.p;
  const p = fn().catch(e => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), p });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return p;
}

// ---------- places ----------
export function geocode(q, near) {
  const bias = near ? `&lat=${near[1].toFixed(3)}&lon=${near[0].toFixed(3)}` : '';
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lang=en${bias}`;
  return cached('g:' + url, 3600e3, async () => {
    const j = await getJSON(url);
    return (j.features || []).map(f => {
      const p = f.properties || {};
      const where = [p.city && p.city !== p.name ? p.city : '', p.state && p.state !== p.name ? p.state : '', p.country].filter(Boolean).join(', ');
      const street = p.street ? (p.housenumber ? p.housenumber + ' ' : '') + p.street : '';
      return {
        name: p.name || street || p.city || q,
        sub: [street !== p.name ? street : '', where].filter(Boolean).join(' · '),
        kind: (p.osm_value || p.type || '').replace(/_/g, ' '),
        cc: (p.countrycode || '').toUpperCase(),
        lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
      };
    });
  });
}

export function reverse(lon, lat) {
  const url = `https://photon.komoot.io/reverse?lon=${lon.toFixed(5)}&lat=${lat.toFixed(5)}&lang=en&limit=1`;
  return cached('r:' + url, 86400e3, async () => {
    const j = await getJSON(url);
    const p = (j.features && j.features[0] && j.features[0].properties) || {};
    const street = p.street ? (p.housenumber ? p.housenumber + ' ' : '') + p.street : '';
    return { name: p.name || street || p.city || p.county || p.state || 'Somewhere', city: p.city || p.county || p.state || '', country: p.country || '', cc: (p.countrycode || '').toUpperCase() };
  });
}

// ---------- roads ----------
const PROFILE = { car: 'routed-car', foot: 'routed-foot', bike: 'routed-bike' };
/** Road route between [lon,lat] points. Returns {coords, km, sec, approx}. */
export function road(profile, a, b) {
  const url = `https://routing.openstreetmap.de/${PROFILE[profile]}/route/v1/driving/${a[0].toFixed(6)},${a[1].toFixed(6)};${b[0].toFixed(6)},${b[1].toFixed(6)}?overview=full&geometries=polyline6`;
  return cached('o:' + url, 3600e3, async () => {
    try {
      const j = await getJSON(url);
      if (j.code !== 'Ok' || !j.routes || !j.routes.length) throw new Error(j.message || j.code || 'No route');
      const r = j.routes[0];
      const coords = decodePolyline(r.geometry, 6);
      // join the exact start/end points to the road
      if (dist(a, coords[0]) > 0.01) coords.unshift(a.slice());
      if (dist(b, coords[coords.length - 1]) > 0.01) coords.push(b.slice());
      return { coords, km: r.distance / 1000, sec: r.duration, approx: false };
    } catch (e) {
      if (e.message === 'NoRoute' || /No ?Route/i.test(e.message)) throw new Error('No road connects these places');
      throw e;
    }
  });
}
/** Straight-ish fallback when the routing server can't be reached. */
export function approxRoad(profile, a, b) {
  const crow = dist(a, b);
  const km = crow * (profile === 'foot' ? 1.25 : 1.35);
  const kmh = profile === 'foot' ? 4.8 : profile === 'bike' ? 15 : crow < 15 ? 28 : crow < 80 ? 55 : 80;
  return { coords: greatCircle(a, b, Math.max(2, Math.ceil(crow / 2))), km, sec: km / kmh * 3600, approx: true };
}

// ---------- public transport (Transitous) ----------
let apiVer = null;
const VERSIONS = ['v6', 'v5', 'v4', 'v3', 'v2', 'v1'];
const MODES_NEW = 'TRAM,SUBWAY,FERRY,BUS,COACH,RAIL,FUNICULAR,AERIAL_LIFT';

export const TRANSIT_LABEL = {
  WALK: 'Walk', BIKE: 'Bike', CAR: 'Car', TRAM: 'Tram', SUBWAY: 'Metro', FERRY: 'Ferry', AIRPLANE: 'Flight', BUS: 'Bus',
  COACH: 'Coach', RAIL: 'Train', HIGHSPEED_RAIL: 'High-speed train', LONG_DISTANCE: 'Intercity train', NIGHT_RAIL: 'Night train',
  REGIONAL_FAST_RAIL: 'Regional express', REGIONAL_RAIL: 'Regional train', SUBURBAN: 'Suburban rail', METRO: 'Suburban rail',
  FUNICULAR: 'Funicular', AERIAL_LIFT: 'Cable car', AREAL_LIFT: 'Cable car', CABLE_CAR: 'Cable car', ODM: 'On-demand bus', FLEX: 'Flex bus', OTHER: 'Transit',
};

function planUrl(ver, from, to, time, withModes) {
  const p = new URLSearchParams({
    fromPlace: `${from[1].toFixed(6)},${from[0].toFixed(6)}`,
    toPlace: `${to[1].toFixed(6)},${to[0].toFixed(6)}`,
    time: new Date(time).toISOString(),
    numItineraries: '6',
    detailedTransfers: 'false',
  });
  if (withModes) p.set('transitModes', MODES_NEW);
  return `https://api.transitous.org/api/${ver}/plan?${p}`;
}

/** Real public-transport itineraries leaving at/after `time`. */
export function transit(from, to, time) {
  const key = `t:${from.map(x => x.toFixed(4))}:${to.map(x => x.toFixed(4))}:${Math.floor(time / 300000)}`;
  return cached(key, 600e3, async () => {
    const versions = apiVer ? [apiVer] : VERSIONS;
    let lastErr = null;
    for (const ver of versions) {
      for (const withModes of [true, false]) {
        try {
          const j = await getJSON(planUrl(ver, from, to, time, withModes));
          apiVer = ver;
          return parsePlan(j);
        } catch (e) {
          lastErr = e;
          if (e.status === 404) break;          // try an older API version
          if (e.status === 400) continue;       // maybe a mode name this version doesn't know
          throw e;                              // network or server trouble
        }
      }
    }
    throw lastErr || new Error('Transit planner unavailable');
  });
}

function parsePlan(j) {
  const its = (j.itineraries || []).map(it => {
    const legs = (it.legs || []).map(l => {
      const g = l.legGeometry || {};
      let coords = g.points ? decodePolyline(g.points, g.precision || 7) : [];
      const a = [l.from.lon, l.from.lat], b = [l.to.lon, l.to.lat];
      if (!coords.length) coords = [a, b];
      const transitLeg = l.mode !== 'WALK' && l.mode !== 'BIKE' && l.mode !== 'CAR';
      return {
        mode: l.mode,
        transit: transitLeg,
        from: { name: l.from.name, lon: l.from.lon, lat: l.from.lat, track: l.from.track || l.from.scheduledTrack || '' },
        to: { name: l.to.name, lon: l.to.lon, lat: l.to.lat, track: l.to.track || l.to.scheduledTrack || '' },
        dep: Date.parse(l.startTime), arr: Date.parse(l.endTime),
        line: l.displayName || l.routeShortName || l.tripShortName || '',
        headsign: l.headsign || '',
        agency: l.agencyName || '',
        color: l.routeColor ? '#' + l.routeColor.replace('#', '') : '',
        realTime: !!l.realTime,
        stops: (l.intermediateStops || []).length,
        km: (l.distance ? l.distance / 1000 : 0) || cumulative(coords).pop(),
        coords,
      };
    });
    return { dep: Date.parse(it.startTime), arr: Date.parse(it.endTime), transfers: it.transfers || 0, legs };
  }).filter(it => it.legs.some(l => l.transit));
  return its;
}

// ---- stations & departure boards ----
const verFor = {};
/** GET a MOTIS endpoint, trying newer API versions first (remembered per endpoint). */
async function motis(path, params) {
  const versions = verFor[path] ? [verFor[path]] : VERSIONS;
  let last = null;
  for (const v of versions) {
    try {
      const j = await getJSON(`https://api.transitous.org/api/${v}/${path}?${new URLSearchParams(params)}`);
      verFor[path] = v;
      return j;
    } catch (e) { last = e; if (e.status === 404) continue; throw e; }
  }
  throw last || new Error('Timetable service unavailable');
}

/** Public-transport stops around a point (real GTFS stops). */
export function nearbyStops(lon, lat, km = 1.2) {
  const dLat = km / 111, dLon = km / (111 * Math.cos(lat * Math.PI / 180));
  const key = `s:${lon.toFixed(3)},${lat.toFixed(3)},${km}`;
  return cached(key, 3600e3, async () => {
    const params = { min: `${(lat - dLat).toFixed(5)},${(lon - dLon).toFixed(5)}`, max: `${(lat + dLat).toFixed(5)},${(lon + dLon).toFixed(5)}` };
    let j;
    try { j = await motis('map/stops', { ...params, grouped: 'true' }); }
    catch (e) { if (e.status === 400) j = await motis('map/stops', params); else throw e; }
    const list = (Array.isArray(j) ? j : j.stops || []).filter(s => s.stopId && s.name);
    // merge platforms of the same station (same name, close together)
    const out = [];
    for (const s of list) {
      const d = dist([lon, lat], [s.lon, s.lat]);
      const twin = out.find(o => o.name === s.name && dist([o.lon, o.lat], [s.lon, s.lat]) < 0.25);
      if (twin) { twin.ids.push(s.stopId); if (s.modes) twin.modes = [...new Set([...(twin.modes || []), ...s.modes])]; continue; }
      out.push({ name: s.name, stopId: s.parentId || s.stopId, ids: [s.stopId], lon: s.lon, lat: s.lat, d, modes: s.modes || null, importance: s.importance || 0 });
    }
    return out.sort((a, b) => (a.d - b.d) - (b.importance - a.importance) * 0.5);
  });
}

/** Live departure board for a stop. Each departure carries the stops that follow. */
export async function departures(stopId, time, n = 24) {
  const params = { stopId, time: new Date(time).toISOString(), n: String(n), fetchStops: 'true', arriveBy: 'false' };
  const j = await motis('stoptimes', params);
  return (j.stopTimes || []).filter(st => !st.cancelled && !st.tripCancelled && st.place && (st.place.departure || st.place.scheduledDeparture)).map(st => ({
    tripId: st.tripId, mode: st.mode, line: st.displayName || st.routeShortName || st.tripShortName || '',
    headsign: st.headsign || (st.tripTo && st.tripTo.name) || '', agency: st.agencyName || '',
    color: st.routeColor ? '#' + st.routeColor.replace('#', '') : '', realTime: !!st.realTime,
    from: { name: st.place.name, lon: st.place.lon, lat: st.place.lat, track: st.place.track || st.place.scheduledTrack || '' },
    dep: Date.parse(st.place.departure || st.place.scheduledDeparture),
    next: (st.nextStops || []).filter(s => s.arrival || s.scheduledArrival).map(s => ({ name: s.name, lon: s.lon, lat: s.lat, arr: Date.parse(s.arrival || s.scheduledArrival), track: s.track || s.scheduledTrack || '' })),
  })).sort((a, b) => a.dep - b.dep);
}

/** Geometry of a trip (for drawing the ride along the real line). */
export function tripShape(tripId) {
  return cached('trip:' + tripId, 3600e3, async () => {
    const j = await motis('trip', { tripId });
    const coords = [];
    for (const l of j.legs || []) {
      const g = l.legGeometry;
      if (g && g.points) coords.push(...decodePolyline(g.points, g.precision || 7));
    }
    return coords;
  });
}
/** Cut a line between the points nearest to a and b. */
export function clipLine(coords, a, b) {
  if (!coords || coords.length < 2) return [a, b];
  const near = (p, from) => { let bi = from, bd = 1e9; for (let i = from; i < coords.length; i++) { const d = (coords[i][0] - p[0]) ** 2 + (coords[i][1] - p[1]) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  const i = near(a, 0), k = near(b, i);
  if (k <= i) return [a, b];
  return [a, ...coords.slice(i, k + 1), b];
}

/** Ticket price estimate (USD) for one transit leg. */
export function legFare(l) {
  const km = l.km || 0;
  switch (l.mode) {
    case 'HIGHSPEED_RAIL': return 15 + km * 0.2;
    case 'LONG_DISTANCE': case 'NIGHT_RAIL': return 8 + km * 0.14;
    case 'REGIONAL_RAIL': case 'REGIONAL_FAST_RAIL': case 'RAIL': return 3 + km * 0.12;
    case 'COACH': return 5 + km * 0.06;
    case 'FERRY': return km > 15 ? 10 + km * 0.2 : 3.5;
    case 'AERIAL_LIFT': case 'AREAL_LIFT': case 'CABLE_CAR': case 'FUNICULAR': return 6;
    default: return 2.75; // bus / tram / metro / suburban: flat urban fare
  }
}
export function itineraryFare(it) {
  let urban = 0, other = 0;
  for (const l of it.legs) {
    if (!l.transit) continue;
    const f = legFare(l);
    if (f === 2.75) urban += f; else other += f;
  }
  return Math.round((Math.min(urban, 9) + other) * 100) / 100;
}
