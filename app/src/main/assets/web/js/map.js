// The top screen: a MapLibre globe that shows the traveller, the journey and the HUD.
// It owns no game data. The brain sends it the journey's geometry/times and a clock anchor,
// and this screen computes the moving position itself every frame so motion stays smooth.
import * as maplibregl from '../lib/maplibre-gl.mjs';
import { positionAt, prepLegs, fmtTime, fmtDate, fmtSpeed, settingsRef, esc, along, easeFlight } from './util.js';
import { icon, modeIcon } from './icons.js';
import { createGlobe, logoHTML } from './globe.js';

export const STYLES = {
  liberty: { name: 'OpenFreeMap Liberty', url: 'https://tiles.openfreemap.org/styles/liberty' },
  bright: { name: 'OpenFreeMap Bright', url: 'https://tiles.openfreemap.org/styles/bright' },
  positron: { name: 'Positron (light)', url: 'https://tiles.openfreemap.org/styles/positron' },
  dark: { name: 'Dark', url: 'https://tiles.openfreemap.org/styles/dark' },
  fiord: { name: 'Fiord (blue)', url: 'https://tiles.openfreemap.org/styles/fiord' },
  satellite: { name: 'Satellite (Esri)', raster: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attr: 'Imagery © Esri, Maxar, Earthstar Geographics', max: 19 },
  topo: { name: 'Topographic', raster: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'], attr: '© OpenStreetMap contributors, SRTM · © OpenTopoMap (CC-BY-SA)', max: 17 },
  voyager: { name: 'Voyager (CARTO)', raster: ['https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png', 'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png'], attr: '© OpenStreetMap contributors © CARTO', max: 20 },
  darkmatter: { name: 'Dark Matter (CARTO)', raster: ['https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png', 'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'], attr: '© OpenStreetMap contributors © CARTO', max: 20 },
  osm: { name: 'OpenStreetMap Standard', raster: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attr: '© OpenStreetMap contributors', max: 19, tile: 256 },
};

const ZOOM_FOR = { walk: 16.2, bike: 15.2, ride: 14.6, transit: 13.2, train: 11.5, metro: 14, bus: 14.5, tram: 15, flight: 4.6, ship: 5.5, process: 15.5, wait: 15.5, idle: 15 };

export function createMap(container, hudEl, { onTap, single } = {}) {
  let S = {};                // settings from the brain
  let clock = { sim: Date.now(), real: Date.now(), scale: 1, paused: false };
  let legs = null, player = [0, 0], playerName = '';
  let hud = null, tz = 'UTC';
  let followUntil = 0;       // follow paused after the user moves the map
  let stick = { x: 0, y: 0, rx: 0, ry: 0 };
  let styleKey = null, ready = false, airportsGeo = null, seaGeo = null;
  let previewFeatures = [];
  let lastRouteUpdate = 0, lastLegIdx = -1;

  const map = new maplibregl.Map({
    container, style: buildStyle('liberty'), center: [-40, 30], zoom: 1.6,
    attributionControl: false, fadeDuration: 150, pitchWithRotate: true, maxPitch: 75,
    canvasContextAttributes: { antialias: true, preserveDrawingBuffer: false },
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  styleKey = 'liberty';

  const userMoved = () => { followUntil = Date.now() + 12000; };
  map.on('dragstart', userMoved);
  map.on('rotatestart', userMoved);
  map.on('click', e => { onTap && onTap(e.lngLat.wrap().lng, e.lngLat.lat); });
  map.on('style.load', () => { ready = true; decorate(); });
  let fellBack = false;
  map.on('error', e => {
    // A vector style that can't be fetched: fall back to a raster map once (until the setting changes)
    if (!fellBack && !ready && STYLES[styleKey] && STYLES[styleKey].url) { fellBack = true; map.setStyle(buildStyle('voyager')); }
  });

  // ---------- markers ----------
  const meEl = document.createElement('div');
  meEl.className = 'me';
  meEl.innerHTML = `<div class="me-pulse"></div><div class="me-dot"></div><div class="me-ic"></div>`;
  const me = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([0, 0]).addTo(map);
  const vehEl = document.createElement('div');
  vehEl.className = 'veh';
  const veh = new maplibregl.Marker({ element: vehEl, rotationAlignment: 'map' }).setLngLat([0, 0]);
  let vehShown = false, meIcon = '';

  function buildStyle(key) {
    const st = STYLES[key] || STYLES.liberty;
    if (st.url) return st.url;
    return {
      version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: { base: { type: 'raster', tiles: st.raster, tileSize: st.tile || 256, maxzoom: st.max || 19, attribution: st.attr } },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0b1a2a' } }, { id: 'base', type: 'raster', source: 'base' }],
    };
  }

  async function loadOverlays() {
    if (!airportsGeo) {
      try {
        const a = await (await fetch('data/airports.json')).json();
        airportsGeo = { type: 'FeatureCollection', features: a.airports.map((x, i) => ({ type: 'Feature', properties: { code: x[0], size: a.routes[i].length }, geometry: { type: 'Point', coordinates: [x[6], x[5]] } })) };
      } catch (e) { airportsGeo = { type: 'FeatureCollection', features: [] }; }
    }
    if (S.showSeaLanes && !seaGeo) {
      try {
        const s = await (await fetch('data/sea.json')).json();
        seaGeo = { type: 'FeatureCollection', features: s.lines.map(l => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.map(i => [s.nodes[i * 2], s.nodes[i * 2 + 1]]) } })) };
      } catch (e) { seaGeo = { type: 'FeatureCollection', features: [] }; }
    }
    decorate();
  }

  function labelFont() {
    // OpenFreeMap styles ship Noto Sans; raster styles use the same glyph server
    return ['Noto Sans Regular'];
  }

  function decorate() {
    if (!ready) return;
    try { map.setProjection({ type: S.globe === false ? 'mercator' : 'globe' }); } catch (e) {}
    try {
      if (S.sky !== false) map.setSky({ 'sky-color': '#0a1a33', 'horizon-color': '#9cc6ff', 'fog-color': '#cfe3ff', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.6, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0] });
      else map.setSky({ 'atmosphere-blend': 0 });
    } catch (e) {}
    // hide base-map labels if wanted
    for (const l of map.getStyle().layers || []) {
      if (l.type === 'symbol' && !l.id.startsWith('jt-')) try { map.setLayoutProperty(l.id, 'visibility', S.mapLabels === false ? 'none' : 'visible'); } catch (e) {}
    }
    const add = (id, src) => { if (!map.getSource(id)) map.addSource(id, src); };
    const empty = { type: 'FeatureCollection', features: [] };
    if (S.showSeaLanes && seaGeo) {
      add('jt-sea', { type: 'geojson', data: seaGeo });
      if (!map.getLayer('jt-sea')) map.addLayer({ id: 'jt-sea', type: 'line', source: 'jt-sea', paint: { 'line-color': '#5fb6ff', 'line-opacity': 0.35, 'line-width': 1, 'line-dasharray': [2, 2] } });
    } else if (map.getLayer('jt-sea')) map.removeLayer('jt-sea');
    if (airportsGeo) {
      add('jt-airports', { type: 'geojson', data: airportsGeo });
      if (!map.getLayer('jt-ap')) {
        map.addLayer({ id: 'jt-ap', type: 'circle', source: 'jt-airports', minzoom: 2.5, filter: ['>', ['get', 'size'], ['step', ['zoom'], 120, 4, 40, 6, 0]], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, ['min', 4, ['+', 1.2, ['/', ['get', 'size'], 90]]], 9, 5], 'circle-color': '#ffffff', 'circle-stroke-color': '#1d3b66', 'circle-stroke-width': 1.2, 'circle-opacity': 0.9 } });
        map.addLayer({ id: 'jt-ap-label', type: 'symbol', source: 'jt-airports', minzoom: 4.2, filter: ['>', ['get', 'size'], ['step', ['zoom'], 80, 6, 10, 7, 0]], layout: { 'text-field': ['get', 'code'], 'text-font': labelFont(), 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#1d3b66', 'text-halo-width': 1.4 } });
      }
      for (const id of ['jt-ap', 'jt-ap-label']) map.setLayoutProperty(id, 'visibility', S.showAirports === false ? 'none' : 'visible');
    }
    // Stations & subway / rail lines from the vector tiles (OpenMapTiles schema), drawn bolder than the base style
    const omt = map.getSource('openmaptiles');
    const firstSymbol = (map.getStyle().layers || []).find(l => l.type === 'symbol' && !l.id.startsWith('jt-'));
    if (omt && !map.getLayer('jt-transit-lines')) {
      try {
        map.addLayer({ id: 'jt-transit-lines', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', minzoom: 9,
          filter: ['any', ['==', ['get', 'class'], 'transit'], ['all', ['==', ['get', 'class'], 'rail'], ['!', ['in', ['coalesce', ['get', 'service'], ''], ['literal', ['yard', 'siding', 'spur', 'crossover']]]]]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['match', ['get', 'class'], 'transit', '#9b59ff', '#6b7280'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 3.2, 17, 5], 'line-opacity': ['match', ['coalesce', ['get', 'brunnel'], ''], 'tunnel', 0.55, 0.9], 'line-dasharray': ['match', ['coalesce', ['get', 'brunnel'], ''], 'tunnel', ['literal', [2, 1.2]], ['literal', [1, 0]]] } }, firstSymbol && firstSymbol.id);
        const isStation = ['all', ['==', ['get', 'class'], 'railway'], ['in', ['coalesce', ['get', 'subclass'], ''], ['literal', ['station', 'halt', 'subway', 'subway_entrance', 'tram_stop', 'light_rail']]]];
        map.addLayer({ id: 'jt-stations', type: 'circle', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 11, filter: ['all', isStation, ['!=', ['get', 'subclass'], 'subway_entrance']],
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 14, 5.5, 17, 8], 'circle-color': '#ffffff', 'circle-stroke-color': ['match', ['coalesce', ['get', 'subclass'], ''], 'tram_stop', '#ff4f9a', 'halt', '#6b7280', '#9b59ff'], 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 16, 3] } });
        map.addLayer({ id: 'jt-station-labels', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 13, filter: ['all', isStation, ['!=', ['get', 'subclass'], 'subway_entrance']],
          layout: { 'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']], 'text-font': labelFont(), 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 17, 13], 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 },
          paint: { 'text-color': '#3b1d73', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 } });
        map.addLayer({ id: 'jt-entrances', type: 'circle', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 16, filter: ['all', ['==', ['get', 'class'], 'railway'], ['==', ['get', 'subclass'], 'subway_entrance']],
          paint: { 'circle-radius': 3.5, 'circle-color': '#9b59ff', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2 } });
      } catch (e) { console.warn('station layers', e); }
    }
    for (const id of ['jt-transit-lines', 'jt-stations', 'jt-station-labels', 'jt-entrances']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', S.stations === false ? 'none' : 'visible');
    add('jt-preview', { type: 'geojson', data: { type: 'FeatureCollection', features: previewFeatures } });
    add('jt-route', { type: 'geojson', data: empty });
    add('jt-done', { type: 'geojson', data: empty });
    const rc = S.routeColor || '#ff5a36';
    if (!map.getLayer('jt-preview-line')) {
      map.addLayer({ id: 'jt-preview-line', type: 'line', source: 'jt-preview', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], rc], 'line-width': ['coalesce', ['get', 'width'], 4], 'line-opacity': ['coalesce', ['get', 'opacity'], 0.85] } });
      map.addLayer({ id: 'jt-preview-pt', type: 'circle', source: 'jt-preview', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': ['coalesce', ['get', 'color'], rc], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      map.addLayer({ id: 'jt-preview-label', type: 'symbol', source: 'jt-preview', filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'label']], layout: { 'text-field': ['get', 'label'], 'text-font': labelFont(), 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top' }, paint: { 'text-color': '#fff', 'text-halo-color': '#000', 'text-halo-width': 1.5 } });
    }
    if (!map.getLayer('jt-route-casing')) {
      map.addLayer({ id: 'jt-route-casing', type: 'line', source: 'jt-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b1220', 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 3, 14, 9], 'line-opacity': 0.55 } });
      map.addLayer({ id: 'jt-route-solid', type: 'line', source: 'jt-route', filter: ['!', ['in', ['get', 'kind'], ['literal', ['walk', 'flight', 'ship']]]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], rc], 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 2, 14, 6] } });
      map.addLayer({ id: 'jt-route-dash', type: 'line', source: 'jt-route', filter: ['in', ['get', 'kind'], ['literal', ['walk', 'flight', 'ship']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], rc], 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 2, 14, 5], 'line-dasharray': [1.2, 1.6] } });
      map.addLayer({ id: 'jt-done', type: 'line', source: 'jt-done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#8a94a6', 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 2, 14, 6], 'line-opacity': 0.9 } });
    }
    for (const id of ['jt-route-solid', 'jt-route-dash', 'jt-preview-pt']) try { map.setPaintProperty(id, id === 'jt-preview-pt' ? 'circle-color' : 'line-color', ['coalesce', ['get', 'color'], rc]); } catch (e) {}
    drawRoute(true);
  }

  function legColor(l) {
    if (l.color && l.color.length >= 4) return l.color;
    return { flight: '#7cc4ff', ship: '#3fa9f5', walk: '#e8e8e8', bike: '#56d364' }[l.kind] || null;
  }
  function drawRoute(force) {
    if (!ready || !map.getSource('jt-route')) return;
    const feats = [], done = [];
    if (legs) {
      const t = simNow();
      const pos = positionAt(legs, t);
      legs.forEach((l, i) => {
        if (l.kind === 'process' || l.coords.length < 2) return;
        const props = { kind: l.ghost ? 'walk' : l.kind, color: l.ghost ? '#b0b8c8' : legColor(l) };
        if (i < pos.leg || pos.done) done.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.coords } });
        else if (i === pos.leg && !pos.waiting) {
          const a = along(l.coords, l._cum, l.ease ? easeFlight(pos.frac, l) : pos.frac);
          const head = l.coords.slice(0, a.i + 1).concat([a.p]);
          const tail = [a.p].concat(l.coords.slice(a.i + 1));
          if (!l.ghost && head.length > 1) done.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: head } });
          if (tail.length > 1) feats.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: tail } });
        } else feats.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: l.coords } });
      });
    }
    map.getSource('jt-route').setData({ type: 'FeatureCollection', features: feats });
    map.getSource('jt-done').setData({ type: 'FeatureCollection', features: done });
  }
  function simNow() { return clock.paused ? clock.sim : clock.sim + (Date.now() - clock.real) * clock.scale; }

  // ---------- frame loop ----------
  let lastFrame = performance.now();
  function frame(ts) {
    const dt = Math.min(0.1, (ts - lastFrame) / 1000); lastFrame = ts;
    let p = player, b = 0, kind = 'idle', vehicle = null, moving = false;
    if (legs) {
      const t = simNow();
      const pos = positionAt(legs, t);
      const l = legs[Math.min(pos.leg, legs.length - 1)];
      p = pos.p; b = pos.b;
      if (pos.done) kind = 'idle';
      else if (pos.waiting) kind = 'wait';
      else if (l.ghost) { vehicle = pos.p; p = l.coords[l.coords.length - 1]; kind = 'wait'; }
      else { kind = l.kind; moving = l.kind !== 'process'; }
      if (l && l.kind === 'transit' && kind === 'transit') kind = modeIcon('transit', l.mode);
      if (pos.leg !== lastLegIdx || Date.now() - lastRouteUpdate > 500) { lastLegIdx = pos.leg; lastRouteUpdate = Date.now(); drawRoute(); }
    }
    me.setLngLat(p);
    const ic = moving ? kind : kind === 'wait' ? 'wait' : '';
    if (ic !== meIcon) { meIcon = ic; meEl.querySelector('.me-ic').innerHTML = ic ? icon(ic) : ''; meEl.classList.toggle('moving', !!ic && moving); meEl.dataset.kind = ic; }
    if (moving && (kind === 'flight' || kind === 'ship' || kind === 'ride' || kind === 'train' || kind === 'metro' || kind === 'bus' || kind === 'tram' || kind === 'bike')) {
      meEl.querySelector('.me-ic').style.transform = kind === 'flight' ? `rotate(${b}deg)` : '';
    } else meEl.querySelector('.me-ic').style.transform = '';
    if (vehicle) { if (!vehShown) { veh.addTo(map); vehShown = true; vehEl.innerHTML = icon('ride'); } veh.setLngLat(vehicle); }
    else if (vehShown) { veh.remove(); vehShown = false; }

    // sticks pan / zoom
    if (Math.abs(stick.x) > 0.15 || Math.abs(stick.y) > 0.15) { map.panBy([stick.x * 700 * dt, stick.y * 700 * dt], { duration: 0 }); followUntil = Date.now() + 8000; }
    if (Math.abs(stick.ry) > 0.2) map.setZoom(map.getZoom() - stick.ry * 2.2 * dt);
    if (Math.abs(stick.rx) > 0.2) map.setBearing(map.getBearing() + stick.rx * 60 * dt);

    // camera
    const follow = S.follow !== 'free' && Date.now() > followUntil;
    if (follow && ready && !map.isMoving()) {
      const target = { center: p };
      if (S.autoZoom !== false) {
        let z = ZOOM_FOR[kind] ?? 15;
        if (kind === 'flight' && legs) { const l = legs[lastLegIdx]; if (l) z = flightZoom(l); }
        const cur = map.getZoom();
        target.zoom = cur + (z - cur) * Math.min(1, dt * 1.2);
      }
      const pit = +S.pitch || 0;
      if (Math.abs(map.getPitch() - pit) > 0.5) target.pitch = map.getPitch() + (pit - map.getPitch()) * Math.min(1, dt * 2);
      if (S.follow === 'heading' && moving) {
        let db = ((b - map.getBearing() + 540) % 360) - 180;
        target.bearing = map.getBearing() + db * Math.min(1, dt * 1.5);
      }
      map.jumpTo(target);
    }
    renderHud(kind);
    requestAnimationFrame(frame);
  }
  function flightZoom(l) {
    const km = l._cum ? l._cum[l._cum.length - 1] : 2000;
    return Math.max(2.2, Math.min(6, 8.6 - Math.log2(km / 60)));
  }
  requestAnimationFrame(frame);

  // ---------- HUD ----------
  let hudKey = '';
  function renderHud(kind) {
    if (!hudEl) return;
    const t = simNow();
    const s = hud || { title: playerName, sub: '', progress: -1, mode: 'idle' };
    const speedTxt = clock.paused ? 'Paused' : clock.scale === 1 ? 'Real time' : `×${clock.scale}`;
    const key = [Math.floor(t / 1000), s.title, s.sub, s.progress, speedTxt, kind, tz].join('|');
    if (key === hudKey) return;
    hudKey = key;
    const ic = s.mode === 'idle' ? 'idle' : s.mode === 'wait' ? 'wait' : (kind === 'idle' ? 'go' : kind);
    hudEl.innerHTML = `
      <div class="hud-card">
        <div class="hud-ic">${icon(ic)}</div>
        <div class="hud-txt"><div class="hud-title">${esc(s.title)}</div><div class="hud-sub">${esc(s.sub || '')}</div></div>
      </div>
      <div class="hud-clock"><div class="hud-time">${fmtTime(t, tz)}</div><div class="hud-date">${fmtDate(t, tz)}</div><div class="hud-speed ${clock.scale > 1 ? 'fast' : ''}">${speedTxt}</div></div>
      ${s.progress >= 0 ? `<div class="hud-bar"><div style="width:${(s.progress * 100).toFixed(1)}%"></div></div>` : ''}
      ${s.speed ? `<div class="hud-kmh">${fmtSpeed(s.speed)}</div>` : ''}
      ${!single && followUntil > Date.now() ? `<div class="hud-hint">Click a stick to follow again</div>` : ''}`;
  }

  // ---------- title screen overlay ----------
  let titleEl = null, globe = null, titleOn = false;
  async function setTitle(on) {
    if (on === titleOn) return;
    titleOn = on;
    document.documentElement.classList.toggle('in-title', on);
    if (on) {
      if (!titleEl) {
        titleEl = document.createElement('div');
        titleEl.className = 'title-screen';
        titleEl.innerHTML = `<canvas class="title-globe"></canvas><div class="title-logo">${logoHTML()}<div class="title-tag">Every road, rail line, flight and sea lane. In real time.</div></div><div class="title-press">${single ? '' : 'Use the bottom screen to begin'}</div>`;
        container.parentNode.appendChild(titleEl);
      }
      titleEl.classList.remove('out');
      titleEl.style.display = '';
      try {
        if (!globe) globe = await createGlobe(titleEl.querySelector('canvas'), single ? { cx: 0.29, cy: 0.64, r: 0.42, lon: -20 } : { cx: 0.68, cy: 0.52, r: 0.6, lon: -30 });
        if (titleOn) globe.start();
      } catch (e) { console.warn('title globe', e); }
    } else if (titleEl) {
      titleEl.classList.add('out');
      setTimeout(() => { if (!titleOn) { titleEl.style.display = 'none'; globe && globe.stop(); } }, 900);
    }
  }

  // ---------- messages from the brain ----------
  function msg(m) {
    switch (m.t) {
      case 'title': setTitle(!!m.on); break;
      case 'settings': {
        const prev = S; S = m.s || {};
        settingsRef.h24 = S.h24; settingsRef.units = S.units;
        document.documentElement.style.setProperty('--route', S.routeColor || '#ff5a36');
        document.documentElement.style.setProperty('--dot', S.dotColor || '#2f7bff');
        document.documentElement.style.setProperty('--dot-scale', S.dotSize || 1);
        if (S.mapStyle !== styleKey) { styleKey = S.mapStyle in STYLES ? S.mapStyle : 'liberty'; ready = false; fellBack = false; map.setStyle(buildStyle(styleKey)); }
        else decorate();
        if (S.showSeaLanes && !seaGeo) loadOverlays();
        if (prev.follow !== S.follow) followUntil = 0;
        break;
      }
      case 'clock': clock = m.c; break;
      case 'player': player = m.p; playerName = m.name || ''; break;
      case 'journey':
        legs = m.legs ? prepLegs(m.legs) : null; lastLegIdx = -1; drawRoute(true);
        if (legs) followUntil = 0;
        break;
      case 'hud': hud = m.s; tz = m.tz || tz; if (m.clock) clock = m.clock; break;
      case 'preview': {
        previewFeatures = m.features || [];
        const src = map.getSource('jt-preview');
        if (src) src.setData({ type: 'FeatureCollection', features: previewFeatures });
        if (m.fit && previewFeatures.length) fitTo(previewFeatures);
        break;
      }
      case 'fly': followUntil = Date.now() + (m.hold || 15000); map.flyTo({ center: m.p, zoom: m.z ?? map.getZoom(), duration: 1600, essential: true }); break;
      case 'zoom': map.easeTo({ zoom: map.getZoom() + m.d, duration: 250 }); break;
      case 'recenter': followUntil = 0; break;
      case 'overview': {
        if (legs) fitTo(legs.filter(l => l.coords.length > 1).map(l => ({ geometry: { type: 'LineString', coordinates: l.coords } })));
        break;
      }
      case 'stick': stick = m; break;
      case 'pad':
        if (m.k === 'l1') map.easeTo({ zoom: map.getZoom() - 1, duration: 250 });
        if (m.k === 'r1') map.easeTo({ zoom: map.getZoom() + 1, duration: 250 });
        if (m.k === 'follow') followUntil = 0;
        break;
    }
  }
  function fitTo(features) {
    let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (const f of features) {
      const g = f.geometry; const cs = g.type === 'Point' ? [g.coordinates] : g.coordinates;
      for (const [x, y] of cs) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
    if (minX > maxX) return;
    followUntil = Date.now() + 20000;
    const w = container.clientWidth, h = container.clientHeight;
    const pad = { top: Math.min(90, h * 0.22), bottom: Math.min(40, h * 0.1), left: Math.min(40, w * 0.08), right: single ? Math.min(w * 0.5, w - 120) : Math.min(40, w * 0.08) };
    try { map.fitBounds([[minX, minY], [maxX, maxY]], { padding: pad, maxZoom: 15, duration: 1200 }); } catch (e) {}
  }

  loadOverlays();
  return { map, msg };
}
