// Entry point. One page, three roles:
//   top    – the globe map + HUD (display only)
//   bottom – the travel phone + the game brain (owns data, saves)
//   single – both in one screen (no second display, or dual-screen switched off)
import * as bridge from './bridge.js';
import { loadData } from './data.js';
import * as E from './engine.js';

const app = document.getElementById('app');
const role = bridge.role;
document.documentElement.dataset.role = role;

function intro(el) {
  if (!bridge.shouldIntro()) return;
  const d = document.createElement('div');
  d.className = 'intro';
  d.innerHTML = `<div class="intro-in"><div class="intro-globe"></div><div class="intro-t">JUST TRAVEL</div><div class="intro-s">anywhere · any way · in real time</div></div>`;
  el.appendChild(d);
  setTimeout(() => d.classList.add('out'), 2200);
  setTimeout(() => d.remove(), 3100);
}

async function startMap(withPhone) {
  const { createMap } = await import('./map.js');
  app.insertAdjacentHTML('beforeend', `<div id="map"></div><div id="hud" class="hud"></div>`);
  let phone = null;
  const m = createMap(document.getElementById('map'), document.getElementById('hud'), {
    single: withPhone,
    onTap: (lon, lat) => { if (phone) phone.mapTap(lon, lat); else bridge.post({ t: 'tap', lon, lat }); },
  });
  window.__map = m.map;
  intro(app);
  return { m, setPhone: p => { phone = p; } };
}

async function startBrain(mapMsg) {
  await loadData();
  E.migrate();
  E.loadSettings();
  if (mapMsg) E.attachLocalMap(mapMsg);
  const phone = await import('./phone.js');
  app.insertAdjacentHTML('beforeend', `<div id="phone" class="phone"></div>`);
  phone.mount(document.getElementById('phone'));
  E.startLoop();
  E.sendAll();
  phone.boot(bridge.getResume());
  window.__E = E;
  window.__flush = () => E.saveNow();
  return phone;
}

(async () => {
  if (role === 'top') {
    const { m } = await startMap(false);
    bridge.onMessage(msg => m.msg(msg));
    bridge.post({ t: 'hello' }); // ask the brain for everything
  } else if (role === 'bottom') {
    const phone = await startBrain(null);
    bridge.onMessage(msg => {
      if (msg.t === 'pad') phone.pad(msg.k, msg.rep);
      else if (msg.t === 'tap') phone.mapTap(msg.lon, msg.lat);
      else if (msg.t === 'hello') E.sendAll();
      else if (msg.t === 'stick') bridge.post(msg);
    });
  } else {
    const { m, setPhone } = await startMap(true);
    const phone = await startBrain(m.msg);
    setPhone(phone);
    const toggle = document.createElement('button');
    toggle.className = 'panel-toggle';
    toggle.textContent = '☰';
    toggle.onclick = () => document.body.classList.toggle('panel-hidden');
    app.appendChild(toggle);
    bridge.onMessage(msg => {
      if (msg.t === 'pad') {
        if (msg.k === 'select') { document.body.classList.toggle('panel-hidden'); return; }
        if (msg.k === 'l1' || msg.k === 'r1') { m.msg(msg); return; }
        if (document.body.classList.contains('panel-hidden') && !['start', 'y', 'x'].includes(msg.k)) {
          if (msg.k === 'a' || msg.k === 'b' || msg.k === 'back') document.body.classList.remove('panel-hidden');
          else if (msg.k === 'follow') m.msg({ t: 'recenter' });
          return;
        }
        phone.pad(msg.k, msg.rep);
      } else if (msg.t === 'stick') m.msg(msg);
    });
  }
})().catch(e => {
  console.error(e);
  app.insertAdjacentHTML('beforeend', `<div class="fatal">Something went wrong starting Just Travel:<br>${String(e && e.message || e)}</div>`);
});

// Desktop development: keyboard -> controller
if (!bridge.native) {
  const K = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Escape: 'b', Backspace: null, '[': 'l1', ']': 'r1', Tab: 'select', Home: 'start', F2: 'y', F3: 'x', F4: 'follow' };
  window.addEventListener('keydown', e => {
    if (role === 'top') return;
    const k = K[e.key];
    if (!k) return;
    // let the search screen take typed characters
    if (document.querySelector('[data-screen="search"]') && e.key.length === 1) return;
    e.preventDefault();
    window.App.pad(k, e.repeat ? 1 : 0);
  });
}
