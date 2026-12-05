// "Cutscenes": hand-coded animated scenes of what the traveller is doing right now,
// drawn on a canvas. The sky follows the real local time of day where you are.

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function mix(c1, c2, t) { const a = hex(c1), b = hex(c2); return `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], t))).join(',')})`; }
function srand(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// sky colours through the day: [hour, top, horizon]
const SKY = [[0, '#070b1c', '#18203d'], [4.5, '#0b1030', '#2a2a55'], [6, '#3a3f7a', '#f2a07a'], [7.5, '#5f9fe8', '#cde6ff'], [12, '#3f8cf0', '#bfe0ff'],
  [16.5, '#4f86d8', '#f5d6a8'], [18.5, '#40357a', '#ff8a5c'], [20, '#151a40', '#4a3a6a'], [21.5, '#070b1c', '#18203d'], [24, '#070b1c', '#18203d']];
export function skyAt(h) {
  for (let i = 1; i < SKY.length; i++) if (h <= SKY[i][0]) {
    const [h0, t0, b0] = SKY[i - 1], [h1, t1, b1] = SKY[i];
    const f = (h - h0) / (h1 - h0);
    return { top: mix(t0, t1, f), hor: mix(b0, b1, f) };
  }
  return { top: SKY[0][1], hor: SKY[0][2] };
}
const isNight = h => h < 6 || h > 20;
const dark = h => (h < 5 || h > 21) ? 1 : h < 7 ? 1 - (h - 5) / 2 : h > 19 ? (h - 19) / 2 : 0;

function sky(c, w, h, tod, horizon = h) {
  const s = skyAt(tod);
  const g = c.createLinearGradient(0, 0, 0, horizon);
  g.addColorStop(0, s.top); g.addColorStop(1, s.hor);
  c.fillStyle = g; c.fillRect(0, 0, w, horizon);
  const d = dark(tod);
  if (d > 0.3) { // stars
    const r = srand(42); c.fillStyle = `rgba(255,255,255,${(d - 0.3) * 0.9})`;
    for (let i = 0; i < 60; i++) { const x = r() * w, y = r() * horizon * 0.8; c.fillRect(x, y, r() < 0.15 ? 2 : 1, r() < 0.15 ? 2 : 1); }
  }
  // sun / moon
  const dayF = (tod - 6) / 14;
  if (dayF > -0.05 && dayF < 1.05) {
    const x = w * (0.1 + 0.8 * dayF), y = horizon - Math.sin(clamp(dayF, 0, 1) * Math.PI) * horizon * 0.75 + 10;
    const g2 = c.createRadialGradient(x, y, 2, x, y, 40); g2.addColorStop(0, 'rgba(255,240,200,0.9)'); g2.addColorStop(1, 'rgba(255,220,150,0)');
    c.fillStyle = g2; c.beginPath(); c.arc(x, y, 40, 0, TAU); c.fill();
    c.fillStyle = '#fff6d8'; c.beginPath(); c.arc(x, y, 9, 0, TAU); c.fill();
  } else {
    const nf = ((tod + 4) % 24) / 10;
    const x = w * (0.15 + 0.7 * clamp(nf, 0, 1)), y = horizon * 0.25 + 10;
    c.fillStyle = '#f3f1e6'; c.beginPath(); c.arc(x, y, 8, 0, TAU); c.fill();
    c.fillStyle = skyAt(tod).top; c.beginPath(); c.arc(x + 4, y - 2, 7, 0, TAU); c.fill();
  }
}

function clouds(c, w, y0, t, speed, alpha, seed = 1, scale = 1) {
  const r = srand(seed); c.fillStyle = `rgba(255,255,255,${alpha})`;
  for (let i = 0; i < 7; i++) {
    const span = w + 240;
    const x = ((r() * span - t * speed * (0.6 + r() * 0.6)) % span + span) % span - 120;
    const y = y0 + r() * 40 * scale, s = (20 + r() * 26) * scale;
    for (const [ex, ey, rx, ry] of [[x, y, s * 1.8, s * 0.55], [x + s * 0.8, y - s * 0.3, s, s * 0.6], [x - s * 0.9, y - s * 0.15, s * 0.9, s * 0.5]]) { c.beginPath(); c.ellipse(ex, ey, rx, ry, 0, 0, TAU); c.fill(); }
  }
}

/** Repeating skyline layer scrolling left. */
function skyline(c, w, base, t, speed, color, seed, hmin, hmax, lit) {
  const r = srand(seed), bs = [];
  let x = 0; while (x < 900) { const bw = 22 + r() * 46; bs.push([x, bw, hmin + r() * (hmax - hmin), r()]); x += bw + r() * 6; }
  const period = x, off = ((t * speed) % period + period) % period;
  for (let k = -1; k <= Math.ceil(w / period) + 1; k++) for (const [bx, bw, bh, s] of bs) {
    const X = bx + k * period - off;
    if (X > w || X + bw < 0) continue;
    c.fillStyle = color; c.fillRect(X, base - bh, bw, bh);
    if (lit > 0) {
      const rr = srand(Math.floor(s * 1e6));
      c.fillStyle = `rgba(255,214,120,${0.75 * lit})`;
      for (let wy = base - bh + 6; wy < base - 6; wy += 9) for (let wx = X + 4; wx < X + bw - 4; wx += 8) if (rr() < 0.38) c.fillRect(wx, wy, 4, 5);
    }
  }
}
function hills(c, w, base, t, speed, color, amp, seed, freq = 0.012) {
  const off = t * speed;
  c.fillStyle = color; c.beginPath(); c.moveTo(0, base + 200);
  for (let x = 0; x <= w + 10; x += 8) {
    const X = x + off;
    const y = base - amp * (0.55 + 0.25 * Math.sin(X * freq + seed) + 0.2 * Math.sin(X * freq * 2.3 + seed * 3));
    c.lineTo(x, y);
  }
  c.lineTo(w, base + 200); c.closePath(); c.fill();
}
function person(c, x, y, s, phase, color = '#22324a', bag = false, phone = false) {
  // simple figure, y = feet. phase animates legs/arms when walking (NaN = standing)
  const walk = !isNaN(phase), sw = walk ? Math.sin(phase) : 0;
  c.save(); c.translate(x, y); c.scale(s, s);
  c.strokeStyle = color; c.fillStyle = color; c.lineCap = 'round'; c.lineWidth = 5;
  c.beginPath(); c.moveTo(0, -28); c.lineTo(-sw * 8, 0); c.moveTo(0, -28); c.lineTo(sw * 8, 0); c.stroke();      // legs
  c.lineWidth = 9; c.beginPath(); c.moveTo(0, -28); c.lineTo(0, -52); c.stroke();                                // body
  c.lineWidth = 4; c.beginPath(); c.moveTo(0, -48); c.lineTo(sw * 9 + (phone ? 6 : 0), phone ? -40 : -30); c.moveTo(0, -48); c.lineTo(-sw * 9, -30); c.stroke();
  c.beginPath(); c.arc(0, -60, 7, 0, TAU); c.fill();
  if (phone) { c.fillStyle = '#9fd0ff'; c.fillRect(6, -46, 5, 8); }
  if (bag) { c.fillStyle = '#c0563c'; c.fillRect(-16, -26, 12, 18); c.fillStyle = '#333'; c.fillRect(-12, -30, 4, 4); }
  c.restore();
}
function caption(c, w, h, info) {
  if (!info.title) return;
  const pad = 10;
  c.font = '600 14px Roboto, system-ui, sans-serif';
  const g = c.createLinearGradient(0, h - 70, 0, h);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.75)');
  c.fillStyle = g; c.fillRect(0, h - 74, w, 74);
  c.fillStyle = '#fff'; c.fillText(trunc(c, info.title, w - 2 * pad), pad, h - 32);
  c.font = '12px Roboto, system-ui, sans-serif'; c.fillStyle = 'rgba(255,255,255,0.8)';
  c.fillText(trunc(c, info.sub || '', w - 2 * pad), pad, h - 14);
  if (info.progress >= 0) { c.fillStyle = 'rgba(255,255,255,0.25)'; c.fillRect(0, h - 3, w, 3); c.fillStyle = info.accent || '#ff5a36'; c.fillRect(0, h - 3, w * info.progress, 3); }
}
function trunc(c, s, max) { if (c.measureText(s).width <= max) return s; while (s.length > 1 && c.measureText(s + '…').width > max) s = s.slice(0, -1); return s + '…'; }
function sign(c, x, y, w, h, text, sub, bg = '#1c2a44', fg = '#ffd23f') {
  c.fillStyle = bg; c.fillRect(x, y, w, h); c.strokeStyle = '#0a0f1a'; c.lineWidth = 2; c.strokeRect(x, y, w, h);
  c.fillStyle = fg; c.font = `700 ${Math.round(h * 0.42)}px Roboto, sans-serif`; c.fillText(trunc(c, text, w - 10), x + 6, y + h * 0.5);
  if (sub) { c.fillStyle = '#fff'; c.font = `${Math.round(h * 0.3)}px Roboto, sans-serif`; c.fillText(trunc(c, sub, w - 10), x + 6, y + h * 0.86); }
}

// ================================================================= scenes
const SCENES = {
  // ---- walking through town
  walk(c, w, h, t, i) {
    const hor = h * 0.62; sky(c, w, h, i.tod, hor); clouds(c, w, 30, t, 6, 0.5 * (1 - dark(i.tod)) + 0.08, 3);
    const d = dark(i.tod);
    skyline(c, w, hor + 10, t, 8, mix('#7d8fb0', '#1b2236', d), 11, 40, 110, d);
    skyline(c, w, hor + 40, t, 22, mix('#4f6080', '#11172a', d), 22, 30, 90, d);
    c.fillStyle = mix('#9aa3ad', '#2a2f3a', d); c.fillRect(0, hor + 40, w, h); // pavement
    c.fillStyle = mix('#6b7280', '#1d2230', d); c.fillRect(0, hor + 76, w, 6);
    // trees & lamps passing
    for (let k = 0; k < 4; k++) {
      const x = ((k * 160 - t * 40) % 640 + 640) % 640 - 60;
      if (k % 2) { c.fillStyle = mix('#3c8d4a', '#13301a', d); c.beginPath(); c.arc(x, hor + 2, 26, 0, TAU); c.fill(); c.fillStyle = '#5b4030'; c.fillRect(x - 3, hor + 20, 6, 22); }
      else { c.fillStyle = '#2b2f38'; c.fillRect(x, hor - 40, 4, 82); c.fillStyle = d > 0.3 ? '#ffe3a0' : '#cfd6e0'; c.fillRect(x - 6, hor - 44, 16, 6); if (d > 0.3) { const g = c.createRadialGradient(x + 2, hor - 40, 2, x + 2, hor - 40, 60); g.addColorStop(0, 'rgba(255,220,140,.35)'); g.addColorStop(1, 'rgba(255,220,140,0)'); c.fillStyle = g; c.fillRect(x - 60, hor - 100, 124, 160); } }
    }
    if (i.bike) {
      const x = w * 0.42, y = hor + 72; c.strokeStyle = '#1f2937'; c.lineWidth = 3;
      for (const dx of [-18, 18]) { c.beginPath(); c.arc(x + dx, y - 10, 11, 0, TAU); c.stroke(); }
      c.beginPath(); c.moveTo(x - 18, y - 10); c.lineTo(x - 2, y - 26); c.lineTo(x + 18, y - 10); c.moveTo(x - 2, y - 26); c.lineTo(x + 12, y - 28); c.stroke();
      person(c, x - 2, y - 14, 0.75, t * 6, '#22324a');
    } else person(c, w * 0.42, hor + 74, 1, t * 7, mix('#22324a', '#0d1422', d * 0.5), true);
    caption(c, w, h, i);
  },

  // ---- curbside waiting for a ride
  curb(c, w, h, t, i) {
    const hor = h * 0.55, d = dark(i.tod); sky(c, w, h, i.tod, hor);
    skyline(c, w, hor + 20, 0, 0, mix('#6c7da0', '#161d31', d), 5, 60, 140, d);
    c.fillStyle = mix('#3a3f48', '#16191f', d); c.fillRect(0, hor + 20, w, h); // road
    c.fillStyle = mix('#b8bec7', '#3a404c', d); c.fillRect(0, hor + 20, w, 46); // sidewalk
    c.fillStyle = '#e8e8e8'; for (let x = 0; x < w; x += 40) c.fillRect(x, hor + 108, 22, 3);
    person(c, w * 0.3, hor + 60, 1.05, NaN, '#22324a', true, true);
    // phone bubble
    const bx = w * 0.36, by = hor - 60;
    c.fillStyle = 'rgba(15,18,24,.9)'; c.beginPath(); c.roundRect(bx, by, 150, 46, 10); c.fill();
    c.fillStyle = '#fff'; c.font = '600 12px Roboto'; c.fillText(trunc(c, i.app || 'Rydr', 140), bx + 10, by + 18);
    c.fillStyle = '#ffd23f'; c.font = '11px Roboto'; c.fillText(trunc(c, i.waitText || 'Finding a driver…', 140), bx + 10, by + 35);
    // car arriving: comes in as the wait runs out
    const f = clamp(i.arrive ?? 0, 0, 1);
    if (f > 0) {
      const x = lerp(w + 60, w * 0.55, 1 - Math.pow(1 - f, 3));
      car(c, x, hor + 96, 1.1, i.carColor || '#e8e8e8', d, i.app);
    } else if (!i.matched) { // searching dots
      c.fillStyle = '#fff'; for (let k = 0; k < 3; k++) { const a = 0.3 + 0.7 * Math.max(0, Math.sin(t * 4 - k * 0.8)); c.globalAlpha = a; c.beginPath(); c.arc(bx + 120 + k * 8, by + 18, 2.5, 0, TAU); c.fill(); } c.globalAlpha = 1;
    }
    caption(c, w, h, i);
  },

  // ---- in the back seat
  ride(c, w, h, t, i) {
    const hor = h * 0.42, d = dark(i.tod); sky(c, w, h, i.tod, hor);
    skyline(c, w, hor + 2, t, 10, mix('#6c7da0', '#161d31', d), 9, 20, 70, d);
    // road with vanishing point
    c.fillStyle = mix('#4a4f58', '#15181e', d); c.beginPath(); c.moveTo(w * 0.47, hor); c.lineTo(w * 0.53, hor); c.lineTo(w * 1.1, h); c.lineTo(-w * 0.1, h); c.fill();
    c.fillStyle = mix('#5d8a4a', '#16261a', d); c.beginPath(); c.moveTo(0, hor); c.lineTo(w * 0.47, hor); c.lineTo(-w * 0.1, h); c.lineTo(0, h); c.fill(); c.beginPath(); c.moveTo(w, hor); c.lineTo(w * 0.53, hor); c.lineTo(w * 1.1, h); c.lineTo(w, h); c.fill();
    for (let k = 0; k < 8; k++) { // lane dashes rushing toward us
      const z = ((k / 8 + t * 0.5) % 1), y = hor + (h - hor) * z * z, s = z * z;
      c.fillStyle = '#f2f2f2'; c.fillRect(w / 2 - 2 - s * 4, y, 4 + s * 8, 6 + s * 30);
      const px = w / 2 + (z * z) * w * 0.62, py = y; // poles / lamps
      c.fillStyle = '#2b2f38'; c.fillRect(px, py - 60 * s, 2 + 4 * s, 60 * s);
      if (d > 0.3) { c.fillStyle = 'rgba(255,220,140,.8)'; c.beginPath(); c.arc(px, py - 60 * s, 2 + 5 * s, 0, TAU); c.fill(); }
    }
    // car interior: roof, headrests, dashboard, driver
    c.fillStyle = '#111317'; c.fillRect(0, 0, w, h * 0.08); c.fillRect(0, 0, w * 0.06, h); c.fillRect(w * 0.94, 0, w * 0.06, h);
    c.fillStyle = '#1d2026'; c.beginPath(); c.roundRect(-20, h * 0.74, w + 40, h, 30); c.fill();
    c.fillStyle = '#2a2e36'; c.beginPath(); c.roundRect(w * 0.12, h * 0.52, w * 0.24, h * 0.34, 16); c.fill(); c.beginPath(); c.roundRect(w * 0.64, h * 0.52, w * 0.24, h * 0.34, 16); c.fill();
    c.fillStyle = '#3b2b22'; c.beginPath(); c.arc(w * 0.24, h * 0.5, 22, 0, TAU); c.fill(); // driver's head
    c.fillStyle = '#20232a'; c.beginPath(); c.arc(w * 0.24, h * 0.47, 22, Math.PI, TAU); c.fill(); // hair
    c.strokeStyle = '#0c0d10'; c.lineWidth = 7; c.beginPath(); c.arc(w * 0.2, h * 0.86, 34, Math.PI * 1.1, Math.PI * 1.9); c.stroke(); // wheel
    c.fillStyle = '#0f2a1a'; c.fillRect(w * 0.43, h * 0.78, w * 0.14, h * 0.08); c.fillStyle = '#3ddc97'; c.font = '10px Roboto'; c.fillText('➜ ' + (i.etaText || ''), w * 0.44, h * 0.83);
    c.fillStyle = 'rgba(255,255,255,.75)'; c.fillRect(w * 0.42, h * 0.1, w * 0.16, h * 0.05); // mirror
    caption(c, w, h, i);
  },

  // ---- station platform
  platform(c, w, h, t, i) {
    const d = dark(i.tod), under = i.underground;
    if (under) { c.fillStyle = '#1b1e26'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a2f3b'; for (let x = 0; x < w; x += 36) c.fillRect(x, 0, 18, h * 0.5); c.fillStyle = '#d9dde6'; for (let x = 10; x < w; x += 80) c.fillRect(x, 8, 50, 4); }
    else { sky(c, w, h, i.tod, h * 0.5); skyline(c, w, h * 0.5, 0, 0, mix('#7d8fb0', '#141a2c', d), 31, 30, 90, d); c.fillStyle = mix('#c6ccd4', '#3a4050', d); c.fillRect(0, 0, w, 22); for (let x = 20; x < w; x += 110) c.fillRect(x, 0, 8, h * 0.62); }
    // tracks
    c.fillStyle = '#2b2b2e'; c.fillRect(0, h * 0.5, w, h * 0.16);
    c.fillStyle = '#6b5a48'; for (let x = 0; x < w; x += 18) c.fillRect(x, h * 0.53, 10, h * 0.1);
    c.fillStyle = '#b8bcc4'; c.fillRect(0, h * 0.545, w, 3); c.fillRect(0, h * 0.615, w, 3);
    // platform edge
    c.fillStyle = under ? '#8a8f99' : mix('#a9afb8', '#3e4450', d); c.fillRect(0, h * 0.66, w, h); c.fillStyle = '#ffd23f'; c.fillRect(0, h * 0.66, w, 5);
    // board sign
    sign(c, w * 0.06, h * 0.08 + (under ? 10 : 18), w * 0.5, 40, (i.track ? `Platform ${i.track}` : 'Next train'), `${i.line || ''} ${i.headsign ? '→ ' + i.headsign : ''}`.trim());
    c.fillStyle = '#0c0f16'; c.fillRect(w * 0.6, h * 0.08 + (under ? 10 : 18), w * 0.32, 40); c.fillStyle = '#ffb020'; c.font = '700 16px Roboto'; c.fillText(i.countdown || '', w * 0.62, h * 0.08 + (under ? 10 : 18) + 26);
    // waiting people
    person(c, w * 0.22, h * 0.86, 0.95, NaN, '#2b3a55', true, true);
    person(c, w * 0.56, h * 0.88, 0.9, NaN, '#5a3a4a');
    person(c, w * 0.74, h * 0.87, 0.85, NaN, '#3a5a4a', false, true);
    // arriving / departing train
    const f = i.arrive ?? 0;
    if (f > 0) train(c, lerp(w + 20, -w * 0.15, 1 - Math.pow(1 - f, 2.4)), h * 0.66, w * 1.6, h * 0.36, i.color || '#d23a3a', d);
    caption(c, w, h, i);
  },

  // ---- looking out of a train / bus / tram window
  window(c, w, h, t, i) {
    const d = dark(i.tod);
    if (i.underground) {
      c.fillStyle = '#0b0c10'; c.fillRect(0, 0, w, h);
      for (let k = 0; k < 6; k++) { const x = ((k * 140 - t * 900) % 840 + 840) % 840 - 100; c.fillStyle = 'rgba(255,230,180,.65)'; c.fillRect(x, h * 0.3, 60, 3); c.fillRect(x + 20, h * 0.62, 40, 2); }
      c.fillStyle = '#1a1d24'; for (let x = (-(t * 900) % 60); x < w; x += 60) c.fillRect(x, h * 0.18, 4, h * 0.6);
    } else {
      const hor = h * 0.55; sky(c, w, h, i.tod, hor); clouds(c, w, 30, t, 10, 0.5 * (1 - d) + 0.06, 7);
      const sp = i.speed || 80; const k = sp / 80;
      hills(c, w, hor + 10, t, 10 * k, mix('#7fa36b', '#18261c', d), 50, 1, 0.008);
      if (i.urban) skyline(c, w, hor + 30, t, 45 * k, mix('#5a6b8c', '#141a2c', d), 44, 20, 80, d);
      else hills(c, w, hor + 30, t, 40 * k, mix('#5b8a4a', '#122016', d), 30, 4, 0.02);
      c.fillStyle = mix('#4f7a40', '#0f1a12', d); c.fillRect(0, hor + 30, w, h);
      for (let q = 0; q < 6; q++) { const x = ((q * 120 - t * 260 * k) % 720 + 720) % 720 - 40; c.fillStyle = '#2b2f38'; c.fillRect(x, hor - 30, 5, 80); c.fillRect(x - 10, hor - 30, 25, 3); }
      c.strokeStyle = 'rgba(30,30,30,.6)'; c.lineWidth = 1; c.beginPath(); c.moveTo(0, hor - 24 + Math.sin(t * 2) * 2); c.lineTo(w, hor - 24 + Math.sin(t * 2 + 2) * 2); c.stroke();
      c.fillStyle = mix('#5d4a3a', '#1a140f', d); c.fillRect(0, hor + 58, w, 12);
    }
    // window frame + interior
    const col = i.bus ? '#2c3442' : '#3a3f4a';
    c.fillStyle = col; c.fillRect(0, 0, w, h * 0.1); c.fillRect(0, h * 0.72, w, h); c.fillRect(0, 0, w * 0.05, h); c.fillRect(w * 0.95, 0, w * 0.05, h); c.fillRect(w * 0.49, 0, w * 0.03, h * 0.72);
    c.fillStyle = 'rgba(255,255,255,.05)'; c.beginPath(); c.moveTo(w * 0.1, h * 0.1); c.lineTo(w * 0.3, h * 0.1); c.lineTo(w * 0.15, h * 0.72); c.lineTo(w * 0.05, h * 0.72); c.fill();
    c.fillStyle = '#4b5263'; c.fillRect(0, h * 0.72, w, 8);
    c.fillStyle = i.color || '#d23a3a'; c.fillRect(0, h * 0.1, w, 4);
    // a little info screen
    c.fillStyle = '#0a0c12'; c.fillRect(w * 0.6, h * 0.76, w * 0.3, 26); c.fillStyle = '#ffb020'; c.font = '700 11px Roboto'; c.fillText(trunc(c, i.next || i.line || '', w * 0.28), w * 0.61, h * 0.76 + 17);
    caption(c, w, h, i);
  },

  // ---- airport security
  security(c, w, h, t, i) {
    c.fillStyle = '#d9dee6'; c.fillRect(0, 0, w, h); c.fillStyle = '#c3c9d3'; c.fillRect(0, h * 0.62, w, h);
    for (let x = 0; x < w; x += 60) { c.fillStyle = '#eef1f5'; c.fillRect(x + 6, 10, 46, 12); }
    sign(c, w * 0.05, h * 0.06, w * 0.42, 34, 'SECURITY', 'All liquids under 100 ml', '#14325f', '#fff');
    // scanner arch
    const ax = w * 0.62; c.fillStyle = '#8b93a1'; c.fillRect(ax, h * 0.22, 10, h * 0.44); c.fillRect(ax + 60, h * 0.22, 10, h * 0.44); c.fillRect(ax, h * 0.22, 70, 12);
    c.fillStyle = Math.sin(t * 3) > 0.6 ? '#3ddc97' : '#555'; c.beginPath(); c.arc(ax + 35, h * 0.2, 5, 0, TAU); c.fill();
    // x-ray belt with bags
    c.fillStyle = '#2b2f38'; c.fillRect(0, h * 0.56, w * 0.58, 14); c.fillStyle = '#4a5160'; c.fillRect(w * 0.18, h * 0.38, w * 0.22, h * 0.2);
    c.fillStyle = '#111'; c.fillRect(w * 0.18 + 6, h * 0.4, w * 0.22 - 12, h * 0.16);
    for (let k = 0; k < 4; k++) { const x = ((k * 70 + t * 30) % 280) - 30; const inBox = x > w * 0.18 && x < w * 0.4; c.fillStyle = inBox ? 'rgba(120,200,255,.6)' : ['#c0563c', '#2f7bff', '#3a3a3a', '#7b3fe4'][k]; c.fillRect(x, h * 0.5, 30, 18); }
    // queue shuffling forward
    const q = (t * 0.25) % 1;
    for (let k = 0; k < 5; k++) person(c, w * 0.95 - k * 34 + q * 34 * (k === 0 ? 0 : 0.3), h * 0.9, 0.9, NaN, ['#22324a', '#5a3a4a', '#3a5a4a', '#4a4a6a', '#6a5a3a'][k], k % 2 === 0);
    caption(c, w, h, i);
  },

  // ---- at the gate, plane outside
  gate(c, w, h, t, i) {
    const hor = h * 0.5, d = dark(i.tod);
    sky(c, w, h, i.tod, hor);
    c.fillStyle = mix('#8a8f98', '#23262e', d); c.fillRect(0, hor, w, h * 0.2);
    plane(c, w * 0.55 + Math.sin(t * 0.2) * 0, hor + 36, 1.15, d, i.boarding);
    // window mullions + floor
    c.fillStyle = '#2b2f38'; for (let x = 0; x < w; x += w / 4) c.fillRect(x, 0, 6, h * 0.7); c.fillRect(0, h * 0.68, w, 6);
    c.fillStyle = '#5a5f6b'; c.fillRect(0, h * 0.7, w, h);
    // seats
    for (let k = 0; k < 6; k++) { c.fillStyle = '#2f3f66'; c.fillRect(10 + k * 70, h * 0.8, 56, 18); c.fillRect(10 + k * 70, h * 0.74, 56, 8); }
    person(c, w * 0.15, h * 0.97, 0.75, NaN, '#22324a', true, true);
    sign(c, w * 0.62, h * 0.74, w * 0.34, 36, `Gate ${i.gate || ''}`, i.boarding ? 'BOARDING' : (i.countdown || ''), '#0c1326', i.boarding ? '#3ddc97' : '#ffd23f');
    caption(c, w, h, i);
  },

  // ---- plane window
  flight(c, w, h, t, i) {
    const d = dark(i.tod), alt = i.alt ?? 1; // 0 on ground → 1 cruising
    c.fillStyle = '#dfe3ea'; c.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h * 0.45, rw = Math.min(w * 0.34, 150), rh = rw * 1.3;
    c.save(); c.beginPath(); c.ellipse(cx, cy, rw, rh, 0, 0, TAU); c.clip();
    if (alt < 0.15) { // runway
      sky(c, w, h, i.tod, cy + 10);
      c.fillStyle = mix('#7f9a6a', '#1a2216', d); c.fillRect(0, cy + 10, w, h);
      c.fillStyle = '#555'; c.fillRect(0, cy + 30, w, 30);
      for (let x = (-(t * (i.rolling ? 500 : 40)) % 60); x < w; x += 60) { c.fillStyle = '#eee'; c.fillRect(x, cy + 44, 30, 3); }
    } else {
      const g = c.createLinearGradient(0, cy - rh, 0, cy + rh);
      const s = skyAt(i.tod); g.addColorStop(0, s.top); g.addColorStop(0.55, s.hor);
      g.addColorStop(0.62, d > 0.5 ? '#0a0e1c' : (i.overSea ? '#2a6aa8' : '#6d8f5a')); g.addColorStop(1, d > 0.5 ? '#05070e' : (i.overSea ? '#174a80' : '#4d6f3f'));
      c.fillStyle = g; c.fillRect(cx - rw, cy - rh, rw * 2, rh * 2);
      if (d > 0.5 && !i.overSea) { const r = srand(5); c.fillStyle = 'rgba(255,200,120,.8)'; for (let k = 0; k < 40; k++) { const x = ((r() * 400 - t * 8) % 400 + 400) % 400 + cx - 200, y = cy + rh * 0.15 + r() * rh; c.fillRect(x, y, 2, 2); } }
      clouds(c, w, cy + rh * 0.2, t, 14, 0.7 * (1 - d * 0.6), 9, 1.2);
      clouds(c, w, cy - rh * 0.1, t, 30, 0.85 * (1 - d * 0.6), 12, 0.8);
      // wing
      c.fillStyle = mix('#cfd5de', '#3a404c', d); c.beginPath(); c.moveTo(cx - rw, cy + rh * 0.35); c.lineTo(cx + rw * 0.9, cy + rh * 0.1 + Math.sin(t) * 2); c.lineTo(cx + rw * 0.95, cy + rh * 0.18); c.lineTo(cx - rw, cy + rh * 0.6); c.fill();
      if (d > 0.3 && Math.sin(t * 5) > 0.85) { c.fillStyle = '#ff3b3b'; c.beginPath(); c.arc(cx + rw * 0.9, cy + rh * 0.13, 4, 0, TAU); c.fill(); }
    }
    c.restore();
    c.strokeStyle = '#c3c8d0'; c.lineWidth = 16; c.beginPath(); c.ellipse(cx, cy, rw + 8, rh + 8, 0, 0, TAU); c.stroke();
    c.fillStyle = '#eef0f4'; c.fillRect(cx - rw - 4, cy - rh - 18, rw * 2 + 8, 22 + rh * (i.shade || 0)); // window shade
    // seat-back screen with the flight map
    c.fillStyle = '#0d1424'; c.beginPath(); c.roundRect(w * 0.04, h * 0.66, w * 0.3, h * 0.2, 6); c.fill();
    c.strokeStyle = '#7cc4ff'; c.lineWidth = 1.5; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(w * 0.06, h * 0.82); c.quadraticCurveTo(w * 0.19, h * 0.66, w * 0.32, h * 0.82); c.stroke(); c.setLineDash([]);
    const pf = clamp(i.progress ?? 0, 0, 1), px = lerp(w * 0.06, w * 0.32, pf), py = h * 0.82 - Math.sin(pf * Math.PI) * h * 0.08;
    c.fillStyle = '#fff'; c.beginPath(); c.arc(px, py, 3, 0, TAU); c.fill();
    c.fillStyle = '#7cc4ff'; c.font = '9px Roboto'; c.fillText(i.flightInfo || '', w * 0.06, h * 0.7);
    caption(c, w, h, i);
  },

  // ---- baggage claim
  baggage(c, w, h, t, i) {
    c.fillStyle = '#d5d9e0'; c.fillRect(0, 0, w, h); c.fillStyle = '#b9bfca'; c.fillRect(0, h * 0.6, w, h);
    sign(c, w * 0.05, 14, w * 0.5, 34, `Baggage claim ${i.belt || ''}`, i.from ? `from ${i.from}` : '', '#14325f', '#fff');
    c.fillStyle = '#3a3f48'; c.beginPath(); c.ellipse(w / 2, h * 0.62, w * 0.42, h * 0.12, 0, 0, TAU); c.fill();
    c.fillStyle = '#8a9099'; c.beginPath(); c.ellipse(w / 2, h * 0.6, w * 0.34, h * 0.08, 0, 0, TAU); c.fill();
    for (let k = 0; k < 7; k++) { const a = t * 0.4 + k * TAU / 7; const x = w / 2 + Math.cos(a) * w * 0.38, y = h * 0.62 + Math.sin(a) * h * 0.1; c.fillStyle = ['#c0563c', '#2f7bff', '#222', '#7b3fe4', '#3ddc97', '#ffb020', '#555'][k]; c.fillRect(x - 14, y - 12, 28, 18); }
    person(c, w * 0.18, h * 0.95, 0.9, NaN, '#22324a'); person(c, w * 0.8, h * 0.96, 0.9, NaN, '#5a3a4a', true);
    caption(c, w, h, i);
  },

  // ---- on deck / at the terminal of a ship
  ship(c, w, h, t, i) {
    const hor = h * 0.48, d = dark(i.tod); sky(c, w, h, i.tod, hor); clouds(c, w, 30, t, 5, 0.5 * (1 - d) + 0.06, 15);
    const sea = c.createLinearGradient(0, hor, 0, h); sea.addColorStop(0, mix('#3d7fb8', '#0b1a30', d)); sea.addColorStop(1, mix('#1b4f80', '#050b16', d));
    c.fillStyle = sea; c.fillRect(0, hor, w, h);
    if (i.docked) { skyline(c, w, hor, 0, 0, mix('#6a7c99', '#121a2a', d), 61, 15, 60, d); c.fillStyle = '#777'; c.fillRect(0, hor - 4, w, 6); }
    c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 1.5;
    for (let row = 0; row < 7; row++) { const y = hor + 8 + row * row * 5; c.beginPath(); for (let x = 0; x <= w; x += 10) c.lineTo(x, y + Math.sin(x * 0.05 + t * (1.5 + row * 0.3) * (i.docked ? 0.4 : 1) + row) * (1 + row * 0.4)); c.stroke(); }
    // gulls
    c.strokeStyle = '#eee'; c.lineWidth = 2; for (let k = 0; k < 3; k++) { const x = ((k * 160 + t * 20) % (w + 60)) - 30, y = hor * 0.5 + Math.sin(t + k) * 10, f = Math.sin(t * 6 + k) * 4; c.beginPath(); c.moveTo(x - 8, y - f); c.quadraticCurveTo(x - 4, y - 5, x, y); c.quadraticCurveTo(x + 4, y - 5, x + 8, y - f); c.stroke(); }
    // deck & railing (gently rolling)
    c.save(); c.translate(w / 2, h); c.rotate(Math.sin(t * 0.6) * (i.docked ? 0.004 : 0.02)); c.translate(-w / 2, -h);
    c.fillStyle = '#c8b089'; c.fillRect(-20, h * 0.8, w + 40, h); c.fillStyle = '#ddd'; c.fillRect(-20, h * 0.66, w + 40, 5); c.fillRect(-20, h * 0.73, w + 40, 3);
    for (let x = -20; x < w + 20; x += 28) c.fillRect(x, h * 0.66, 4, h * 0.14);
    person(c, w * 0.7, h * 0.97, 1, NaN, '#22324a');
    c.restore();
    caption(c, w, h, i);
  },

  // ---- exploring: a quiet spot in town
  idle(c, w, h, t, i) {
    const hor = h * 0.62, d = dark(i.tod); sky(c, w, h, i.tod, hor); clouds(c, w, 26, t, 4, 0.55 * (1 - d) + 0.06, 2);
    skyline(c, w, hor + 4, t, 1.5, mix('#7d8fb0', '#1b2236', d), 77, 40, 130, d);
    c.fillStyle = mix('#5d9a4f', '#12261a', d); c.fillRect(0, hor, w, h);
    c.fillStyle = mix('#c9b48a', '#3a3428', d); c.beginPath(); c.moveTo(w * 0.45, hor); c.lineTo(w * 0.55, hor); c.lineTo(w * 0.8, h); c.lineTo(w * 0.2, h); c.fill();
    // bench + traveller with a map
    c.fillStyle = '#6b4a32'; c.fillRect(w * 0.12, h * 0.8, w * 0.22, 8); c.fillRect(w * 0.12, h * 0.74, w * 0.22, 6); c.fillRect(w * 0.14, h * 0.8, 5, 26); c.fillRect(w * 0.31, h * 0.8, 5, 26);
    person(c, w * 0.22, h * 0.8, 0.9, NaN, '#22324a', false, true);
    c.fillStyle = mix('#3c8d4a', '#13301a', d); c.beginPath(); c.arc(w * 0.82, hor - 10, 40, 0, TAU); c.fill(); c.fillStyle = '#5b4030'; c.fillRect(w * 0.82 - 5, hor + 20, 10, 40);
    caption(c, w, h, i);
  },
};

function car(c, x, y, s, color, d, app) {
  c.save(); c.translate(x, y); c.scale(s, s);
  c.fillStyle = color; c.beginPath(); c.roundRect(-55, -30, 110, 26, 8); c.fill(); c.beginPath(); c.roundRect(-34, -48, 64, 24, 10); c.fill();
  c.fillStyle = '#9fc6e8'; c.fillRect(-28, -44, 24, 16); c.fillRect(0, -44, 24, 16);
  c.fillStyle = '#111'; for (const dx of [-32, 34]) { c.beginPath(); c.arc(dx, -4, 11, 0, TAU); c.fill(); }
  if (d > 0.3) { c.fillStyle = 'rgba(255,240,200,.9)'; c.fillRect(-56, -24, 6, 6); }
  c.fillStyle = app === 'Zoomo' ? '#7b3fe4' : '#111'; c.fillRect(-6, -54, 18, 6);
  c.restore();
}
function train(c, x, y, len, hh, color, d) {
  c.fillStyle = '#e9edf3'; c.beginPath(); c.roundRect(x, y - hh, len, hh, [24, 6, 6, 6]); c.fill();
  c.fillStyle = color; c.fillRect(x, y - hh * 0.32, len, hh * 0.1);
  c.fillStyle = d > 0.3 ? '#ffe7a6' : '#2b3a55';
  for (let wx = x + 40; wx < x + len - 20; wx += 46) c.fillRect(wx, y - hh * 0.78, 34, hh * 0.32);
  c.fillStyle = '#9aa1ab'; for (let dx = x + 120; dx < x + len; dx += 220) c.fillRect(dx, y - hh * 0.85, 26, hh * 0.78);
}
function plane(c, x, y, s, d, boarding) {
  c.save(); c.translate(x, y); c.scale(s, s);
  c.fillStyle = mix('#f4f6f9', '#5a606c', d * 0.7);
  c.beginPath(); c.roundRect(-150, -22, 300, 34, 17); c.fill();
  c.beginPath(); c.moveTo(110, -20); c.lineTo(150, -70); c.lineTo(165, -70); c.lineTo(150, -10); c.fill(); // tail
  c.fillStyle = mix('#dfe3ea', '#454a55', d * 0.7); c.beginPath(); c.moveTo(-20, 4); c.lineTo(60, 40); c.lineTo(80, 40); c.lineTo(40, 0); c.fill();
  c.fillStyle = '#2f7bff'; c.fillRect(-150, -2, 300, 4);
  c.fillStyle = d > 0.3 ? '#ffe7a6' : '#2b3a55'; for (let wx = -110; wx < 100; wx += 12) c.fillRect(wx, -12, 6, 6);
  c.fillStyle = '#1b2230'; c.beginPath(); c.moveTo(-150, -8); c.lineTo(-138, -16); c.lineTo(-128, -10); c.fill();
  if (boarding) { c.fillStyle = '#9aa1ab'; c.fillRect(-120, -30, 60, 18); }
  c.fillStyle = '#222'; for (const dx of [-110, 10, 30]) { c.beginPath(); c.arc(dx, 16, 6, 0, TAU); c.fill(); }
  c.restore();
}

/** Decide which scene fits the traveller's current situation. */
export function pickScene(ctx) {
  const { status: s, leg, pos } = ctx;
  if (!leg) return 'idle';
  const waiting = pos && pos.waiting;
  const title = (leg.title || '') + ' ' + (leg.doing || '');
  if (leg.kind === 'process') {
    if (/Security|Check-in & security/i.test(title)) return 'security';
    if (/Boarding/i.test(title)) return 'gate';
    if (/Arrivals|Baggage/i.test(title)) return 'baggage';
    if (/Transfer|Connecting/i.test(title)) return 'gate';
    if (/port|Disembark/i.test(title)) return 'ship';
    return 'gate';
  }
  if (leg.ghost) return 'curb';
  if (leg.kind === 'ride') return waiting ? 'curb' : 'ride';
  if (leg.kind === 'flight') return 'flight';
  if (leg.kind === 'ship') return 'ship';
  if (leg.kind === 'transit') return waiting ? (leg.mode === 'BUS' || leg.mode === 'COACH' ? 'curb' : 'platform') : (leg.mode === 'FERRY' ? 'ship' : 'window');
  if (leg.kind === 'walk' || leg.kind === 'bike') return waiting ? 'idle' : 'walk';
  return s && s.mode === 'idle' ? 'idle' : 'walk';
}

export function drawScene(name, c, w, h, t, info) {
  c.save();
  try { (SCENES[name] || SCENES.idle)(c, w, h, t, info); } catch (e) { console.error(e); }
  c.restore();
}
export const SCENE_NAMES = Object.keys(SCENES);
