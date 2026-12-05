// Title-screen globe: an offline, canvas-drawn Earth with a real day/night terminator,
// city lights at real airports and flights tracing real airline routes.
// Also used to render the Cocoon artwork (tools/render_art.html).

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
let libs = null;
export function loadGlobeLibs(base = '') {
  if (!libs) libs = (async () => {
    if (!window.d3 || !window.d3.geoOrthographic) {
      await loadScript(base + 'lib/d3-array.min.js');
      await loadScript(base + 'lib/d3-geo.min.js');
    }
    if (!window.topojson) await loadScript(base + 'lib/topojson-client.min.js');
    const [topo, ap] = await Promise.all([fetch(base + 'data/land-50m.json').then(r => r.json()), fetch(base + 'data/airports.json').then(r => r.json())]);
    const land = window.topojson.feature(topo, topo.objects.land);
    const airports = ap.airports.map((a, i) => ({ code: a[0], lon: a[6], lat: a[5], size: ap.routes[i].length, routes: ap.routes[i] }));
    return { land, airports };
  })();
  return libs;
}

/** Subsolar point for an instant (good to ~1°). */
export function subsolar(t) {
  const d = new Date(t);
  const day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10));
  const hrs = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  return [-(hrs - 12) * 15, decl];
}

export async function createGlobe(canvas, opts = {}) {
  const { land, airports } = await loadGlobeLibs(opts.base || '');
  const d3 = window.d3;
  const ctx = canvas.getContext('2d');
  const big = airports.filter(a => a.size >= 18);
  const hubs = airports.filter(a => a.size >= 90);
  // flights along real routes between bigger airports
  const rand = mulberry(opts.seed || 11);
  const flights = [];
  while (flights.length < (opts.flights || 22) && hubs.length) {
    const a = hubs[Math.floor(rand() * hubs.length)];
    const r = a.routes[Math.floor(rand() * a.routes.length)];
    const b = airports[r[0]];
    if (!b || d3.geoDistance([a.lon, a.lat], [b.lon, b.lat]) < 0.12) continue;
    flights.push({ a, b, interp: d3.geoInterpolate([a.lon, a.lat], [b.lon, b.lat]), phase: rand(), speed: 0.05 + rand() * 0.05 });
  }
  const stars = Array.from({ length: 160 }, () => [rand(), rand(), rand()]);
  const proj = d3.geoOrthographic().clipAngle(90).precision(0.6);
  const path = d3.geoPath(proj, ctx);
  const grat = d3.geoGraticule10();
  const S = { cx: 0.62, cy: 0.5, r: 0.56, tilt: -18, lon: opts.lon ?? 10, spin: opts.spin ?? 4, time: opts.time || null, accent: opts.accent || '#ff5a36', ...opts };

  function frame(tSec) {
    const dpr = S.dpr || window.devicePixelRatio || 1;
    const w = canvas.clientWidth || canvas.width / dpr, h = canvas.clientHeight || canvas.height / dpr;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = w * S.cx, cy = h * S.cy, R = Math.min(w, h) * S.r;
    // space
    const bg = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, Math.max(w, h) * 1.1);
    bg.addColorStop(0, '#0f2547'); bg.addColorStop(0.45, '#081225'); bg.addColorStop(1, '#02040a');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    for (const [x, y, b] of stars) { ctx.fillStyle = `rgba(255,255,255,${0.15 + b * 0.55 * (0.7 + 0.3 * Math.sin(tSec * (1 + b * 2) + x * 40))})`; ctx.fillRect(x * w, y * h, b > 0.85 ? 2 : 1, b > 0.85 ? 2 : 1); }
    // atmosphere glow
    const glow = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.22);
    glow.addColorStop(0, 'rgba(90,170,255,0.55)'); glow.addColorStop(0.35, 'rgba(60,130,255,0.18)'); glow.addColorStop(1, 'rgba(40,90,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, Math.PI * 2); ctx.fill();

    const lon = S.lon + tSec * S.spin;
    proj.scale(R).translate([cx, cy]).rotate([-lon, S.tilt, 0]);
    // ocean
    const oc = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
    oc.addColorStop(0, '#2d6fc0'); oc.addColorStop(0.7, '#123f7a'); oc.addColorStop(1, '#0a2448');
    ctx.fillStyle = oc; ctx.beginPath(); path({ type: 'Sphere' }); ctx.fill();
    ctx.strokeStyle = 'rgba(160,200,255,0.10)'; ctx.lineWidth = 0.7; ctx.beginPath(); path(grat); ctx.stroke();
    // land
    const lg = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    lg.addColorStop(0, '#7fc28a'); lg.addColorStop(0.5, '#4f9a62'); lg.addColorStop(1, '#2f6b44');
    ctx.fillStyle = lg; ctx.beginPath(); path(land); ctx.fill();
    ctx.strokeStyle = 'rgba(220,255,230,0.25)'; ctx.lineWidth = 0.6; ctx.stroke();
    // night side
    const sun = subsolar(S.time ? S.time : Date.now());
    const anti = [sun[0] + 180, -sun[1]];
    for (const [rad, a] of [[90, 0.5], [87, 0.08], [84, 0.07], [80, 0.06]]) {
      ctx.fillStyle = `rgba(3,8,24,${a})`; ctx.beginPath(); path(d3.geoCircle().center(anti).radius(rad)()); ctx.fill();
    }
    // city lights on the night side, dim dots on the day side
    for (const a of big) {
      const p = proj([a.lon, a.lat]);
      if (!p || d3.geoDistance([a.lon, a.lat], [lon, -S.tilt]) > 1.55) continue;
      const night = d3.geoDistance([a.lon, a.lat], anti) < Math.PI / 2 - 0.05;
      const s = Math.min(3.2, 0.6 + a.size / 90);
      if (night) {
        const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], s * 3.5);
        g.addColorStop(0, 'rgba(255,214,140,0.95)'); g.addColorStop(1, 'rgba(255,180,90,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], s * 3.5, 0, Math.PI * 2); ctx.fill();
      } else { ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillRect(p[0] - 0.7, p[1] - 0.7, 1.4, 1.4); }
    }
    // flights
    for (const f of flights) {
      const k = ((tSec * f.speed + f.phase) % 1.25);
      if (k > 1) continue;
      const head = Math.min(1, k * 1.15), tail = Math.max(0, head - 0.35);
      const coords = []; for (let i = 0; i <= 24; i++) coords.push(f.interp(tail + (head - tail) * i / 24));
      // lift the arc off the surface a little
      ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      const pts = coords.map((c, i) => { const p = proj(c); const vis = d3.geoDistance(c, [lon, -S.tilt]) < Math.PI / 2; if (!p || !vis) return null; const tt = tail + (head - tail) * i / 24; const lift = 1 + 0.08 * Math.sin(Math.PI * tt); return [cx + (p[0] - cx) * lift, cy + (p[1] - cy) * lift]; });
      for (let i = 1; i < pts.length; i++) {
        if (!pts[i] || !pts[i - 1]) continue;
        ctx.strokeStyle = `rgba(255,${150 + i * 4},${90 + i * 5},${(i / pts.length) * 0.9})`;
        ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
      }
      const hp = pts[pts.length - 1];
      if (hp && head < 1) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hp[0], hp[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    }
    // shading for a 3D feel
    const sh = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.45, R * 0.05, cx, cy, R * 1.02);
    sh.addColorStop(0, 'rgba(255,255,255,0.16)'); sh.addColorStop(0.5, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(0,0,20,0.45)');
    ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  }

  let raf = 0, running = false, t0 = performance.now(), last = 0;
  function loop(now) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (now - last < (S.frameMs || 33)) return; // ~30 fps is plenty for a slow spin
    last = now; frame((now - t0) / 1000);
  }
  return {
    frame, set(o) { Object.assign(S, o); },
    start() { if (running) return; running = true; raf = requestAnimationFrame(loop); },
    stop() { running = false; cancelAnimationFrame(raf); },
  };
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** The "Just Travel" wordmark as HTML (used on the title screen and in the artwork). */
export function logoHTML(cls = '') {
  return `<div class="logo ${cls}"><svg class="logo-orbit" viewBox="0 0 400 120" preserveAspectRatio="none"><path d="M4 112 C 130 132, 318 74, 396 8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="7 7" stroke-linecap="round"/></svg>
    <svg class="logo-plane" viewBox="0 0 24 24"><path fill="currentColor" d="M21 15.5v-2l-8-5V3.5a1.5 1.5 0 00-3 0V8.5l-8 5v2l8-2.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-5z"/></svg>
    <div class="logo-just">JUST</div><div class="logo-travel">TRAVEL</div></div>`;
}
