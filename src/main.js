import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

maplibregl.setWorkerUrl(workerUrl);
import {
  DEFAULT_CENTER,
  POINT_A,
  POINT_B,
  RAY_LABELS_FULL,
  abBearingTowardB,
  buildFanGeoJSON,
  buildReferenceGeoJSON,
  destination,
  distanceToABMiles,
  locked140Bearing,
  milesToKm,
  rayLabelsForMode,
  wrapBearing,
} from './geo.js';
import { buildKml } from './kml.js';

const STORAGE_KEY = 'fan-map-state-v3';
const PREVIOUS_STORAGE_KEYS = ['fan-map-state-v2', 'fan-map-state-v1'];
const FAN_MODES = ['up', 'down', '360'];
const IMAGERY_ATTR =
  'Esri, Vantor, Earthstar Geographics, and the GIS User Community';
const OCEAN_ATTR =
  'Esri, Garmin, GEBCO, NOAA NGDC, and other contributors; labels: Esri, GEBCO, NOAA, National Geographic, Garmin, HERE, Geonames.org, and other contributors';

const defaultState = () => ({
  lat: DEFAULT_CENTER.lat,
  lon: DEFAULT_CENTER.lon,
  length: 250,
  fanMode: 'up',
  lockMode: 'parallel',
  freeOffset: 0,
  layer: 'imagery',
  lineWidth: 1,
  globe: false,
});

function normalizeFanMode(value) {
  const mode = String(value || '').trim().toLowerCase();
  return FAN_MODES.includes(mode) ? mode : null;
}

function modeFromSaved(parsed) {
  const mode = normalizeFanMode(parsed.mode || parsed.fanMode);
  if (mode) return mode;
  if (typeof parsed.flipped === 'boolean') return parsed.flipped ? 'up' : 'down';
  return 'up';
}

function readSavedState() {
  const current = localStorage.getItem(STORAGE_KEY);
  if (current) return { raw: current, key: STORAGE_KEY };
  for (const key of PREVIOUS_STORAGE_KEYS) {
    const raw = localStorage.getItem(key);
    if (raw) return { raw, key };
  }
  return null;
}

function loadState() {
  const base = defaultState();
  try {
    const saved = readSavedState();
    if (!saved) return base;
    const parsed = JSON.parse(saved.raw);
    const next = {
      ...base,
      ...parsed,
      lat: Number.isFinite(parsed.lat) ? parsed.lat : base.lat,
      lon: Number.isFinite(parsed.lon) ? parsed.lon : base.lon,
      length: clamp(Number(parsed.length) || 250, 25, 1000),
      lockMode: 'parallel',
      layer: parsed.layer === 'ocean' ? 'ocean' : 'imagery',
      lineWidth: snapLineWidth(parsed.lineWidth),
      globe: Boolean(parsed.globe),
      freeOffset: snapOffset(parsed.freeOffset),
      fanMode: modeFromSaved(parsed),
    };
    delete next.slideAlong;
    delete next.flipped;
    return next;
  } catch {
    return base;
  }
}

function modeFromParams(params) {
  const mode = normalizeFanMode(params.get('mode'));
  if (mode) return mode;
  if (!params.has('flip')) return null;
  const value = String(params.get('flip') || '').trim().toLowerCase();
  if (value === '1' || value === 'true' || value === 'up') return 'up';
  if (value === '0' || value === 'false' || value === 'down') return 'down';
  return null;
}

function fanModeLabel(mode = state.fanMode) {
  if (mode === 'down') return 'Down';
  if (mode === '360') return '360°';
  return 'Up';
}

function currentRayLabels() {
  return rayLabelsForMode(state.fanMode);
}

function fanPointsUp() {
  return state.fanMode !== 'down';
}

function saveState() {
  const payload = {
    lat: state.lat,
    lon: state.lon,
    length: state.length,
    fanMode: state.fanMode,
    mode: state.fanMode,
    lockMode: state.lockMode,
    slideAlong: false,
    freeOffset: state.freeOffset,
    layer: state.layer,
    lineWidth: state.lineWidth,
    globe: state.globe,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function snapLineWidth(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return clamp(Math.round(n * 2) / 2, 0.5, 4);
}

function wrapOffset(deg) {
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

function snapOffset(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  let d = Math.round(wrapOffset(n) * 100) / 100;
  if (Object.is(d, -0) || Math.abs(d) < 0.001) d = 0;
  return d;
}

function rotationOffset() {
  return snapOffset(state.freeOffset);
}

function fanIsOffGrid() {
  return rotationOffset() !== 0;
}

const state = loadState();
state.lockMode = 'parallel';
try {
  const saved = readSavedState();
  const parsed = saved ? JSON.parse(saved.raw) : null;
  const needsRewrite =
    Boolean(saved && saved.key !== STORAGE_KEY) ||
    Boolean(parsed && ((parsed.lockMode && parsed.lockMode !== 'parallel') || parsed.slideAlong || !normalizeFanMode(parsed.mode || parsed.fanMode)));
  if (needsRewrite) {
    saveState();
    for (const key of PREVIOUS_STORAGE_KEYS) localStorage.removeItem(key);
  }
} catch {
  /* ignore unreadable saved state */
}
try {
  const params = new URLSearchParams(window.location.search);
  const modeParam = modeFromParams(params);
  if (modeParam) state.fanMode = modeParam;
  if (params.has('lockMode') || params.has('slideAlong') || params.has('flip')) {
    params.delete('lockMode');
    params.delete('slideAlong');
    params.delete('flip');
    const next = params.toString();
    const url = `${window.location.pathname}${next ? `?${next}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', url);
  }
} catch {
  /* ignore URL parsing failures */
}

const els = {
  layer: document.getElementById('btn-layer'),
  snap: document.getElementById('btn-snap'),
  fanMode: document.getElementById('btn-fan-mode'),
  rotateBtn: document.getElementById('btn-rotate'),
  rotM1: document.getElementById('btn-rot-m1'),
  rotP1: document.getElementById('btn-rot-p1'),
  rotM001: document.getElementById('btn-rot-m001'),
  rotP001: document.getElementById('btn-rot-p001'),
  enReset: document.getElementById('btn-en-reset'),
  rotatePop: document.getElementById('rotate-pop'),
  rotateVal: document.getElementById('rotate-val'),
  kml: document.getElementById('btn-kml'),
  copy: document.getElementById('btn-copy'),
  share: document.getElementById('btn-share'),
  globe: document.getElementById('btn-globe'),
  zoomIn: document.getElementById('btn-zoom-in'),
  zoomOut: document.getElementById('btn-zoom-out'),
  length: document.getElementById('length'),
  lengthVal: document.getElementById('length-val'),
  lengthBtn: document.getElementById('btn-length'),
  lineWidth: document.getElementById('line-width'),
  lineWidthVal: document.getElementById('line-width-val'),
  widthBtn: document.getElementById('btn-width'),
  sliderPop: document.getElementById('slider-pop'),
  lengthPop: document.getElementById('length-pop'),
  widthPop: document.getElementById('width-pop'),
  handle: document.getElementById('handle'),
  readoutCenter: document.getElementById('readout-center'),
  readoutBearing: document.getElementById('readout-bearing'),
  readoutDist: document.getElementById('readout-dist'),
  attrib: document.getElementById('attrib'),
  toast: document.getElementById('toast'),
};

function rayWidthExpression() {
  return ['case', ['==', ['get', 'highlight'], true], state.lineWidth + 0.5, state.lineWidth];
}

function haloWidthExpression() {
  return ['case', ['==', ['get', 'highlight'], true], state.lineWidth + 1.5, state.lineWidth + 1];
}

function applyLineWidths() {
  if (!map.getLayer('rays')) return;
  map.setPaintProperty('ray-halo', 'line-width', haloWidthExpression());
  map.setPaintProperty('rays', 'line-width', rayWidthExpression());
  map.setPaintProperty('reference', 'line-width', state.lineWidth + 0.5);
}

function applyProjection() {
  map.setProjection({ type: state.globe ? 'globe' : 'mercator' });
}

function current140Bearing() {
  const bearing = locked140Bearing({ lat: state.lat, lon: state.lon }, 'parallel', fanPointsUp());
  return wrapBearing(bearing + rotationOffset());
}

function currentCenter() {
  return { lat: state.lat, lon: state.lon };
}

const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    sources: {
      imagery: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: IMAGERY_ATTR,
      },
      ocean: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: OCEAN_ATTR,
      },
      oceanRef: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: OCEAN_ATTR,
      },
    },
    layers: [
      { id: 'imagery', type: 'raster', source: 'imagery' },
      { id: 'ocean', type: 'raster', source: 'ocean', layout: { visibility: 'none' } },
      { id: 'ocean-ref', type: 'raster', source: 'oceanRef', layout: { visibility: 'none' } },
    ],
  },
  center: [state.lon, state.lat],
  zoom: 6,
  minZoom: 2,
  maxZoom: 18,
  attributionControl: false,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  maxPitch: 0,
});

map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
if (import.meta.env.DEV) window.__fanMap = map;

const labelMarkers = new Map();
const endMarkers = [];

function setLayer(layer) {
  state.layer = layer;
  const ocean = layer === 'ocean';
  map.setLayoutProperty('imagery', 'visibility', ocean ? 'none' : 'visible');
  map.setLayoutProperty('ocean', 'visibility', ocean ? 'visible' : 'none');
  map.setLayoutProperty('ocean-ref', 'visibility', ocean ? 'visible' : 'none');
  els.layer.textContent = ocean ? 'Imagery' : 'Ocean';
  els.layer.classList.toggle('on', ocean);
  els.attrib.textContent = ocean ? OCEAN_ATTR : IMAGERY_ATTR;
}

function ensureFanLayers() {
  if (map.getSource('rays')) return;
  const fan = buildFanGeoJSON(currentCenter(), state.length, current140Bearing(), currentRayLabels());
  const ref = buildReferenceGeoJSON();
  map.addSource('rays', { type: 'geojson', data: fan.rays });
  map.addSource('reference', { type: 'geojson', data: ref.line });

  map.addLayer({
    id: 'ray-halo',
    type: 'line',
    source: 'rays',
    paint: {
      'line-color': '#000000',
      'line-width': haloWidthExpression(),
      'line-opacity': 0.45,
    },
    layout: { 'line-cap': 'round', 'line-join': 'round' },
  });
  map.addLayer({
    id: 'rays',
    type: 'line',
    source: 'rays',
    paint: {
      'line-color': ['get', 'color'],
      'line-width': rayWidthExpression(),
    },
    layout: { 'line-cap': 'round', 'line-join': 'round' },
  });
  map.addLayer({
    id: 'reference',
    type: 'line',
    source: 'reference',
    paint: {
      'line-color': '#00FFFF',
      'line-width': state.lineWidth + 0.5,
    },
    layout: { 'line-cap': 'round', 'line-join': 'round' },
  });

  for (const k of RAY_LABELS_FULL) {
    const el = document.createElement('div');
    el.className = 'ray-label' + (k % 20 ? ' odd' : '') + (k === 140 ? ' highlight' : '');
    el.textContent = String(k);
    const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([state.lon, state.lat]).addTo(map);
    labelMarkers.set(k, marker);
  }

  for (const [name, pt] of [
    ['A', POINT_A],
    ['B', POINT_B],
  ]) {
    const el = document.createElement('div');
    el.className = 'ab-marker';
    el.textContent = name;
    endMarkers.push(new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([pt.lon, pt.lat]).addTo(map));
  }
}

function updateFan() {
  if (!map.getSource('rays')) return;
  const bearing140 = current140Bearing();
  const fan = buildFanGeoJSON(currentCenter(), state.length, bearing140, currentRayLabels());
  const active = new Set(currentRayLabels());
  for (const [k, marker] of labelMarkers) {
    marker.getElement().style.display = active.has(k) ? '' : 'none';
  }
  const offGrid = fanIsOffGrid();
  if (offGrid) {
    for (const feature of fan.rays.features) feature.properties.color = '#ffe14a';
  }
  if (import.meta.env.DEV) window.__fanRays = fan.rays;
  map.getSource('rays').setData(fan.rays);
  for (const f of fan.labels.features) {
    const marker = labelMarkers.get(f.properties.k);
    if (!marker) continue;
    marker.setLngLat(f.geometry.coordinates);
    marker.getElement().classList.toggle('offgrid', offGrid);
  }
  placeHandle();
  updateReadout();
}

function placeHandle() {
  const p = map.project([state.lon, state.lat]);
  els.handle.style.left = `${p.x}px`;
  els.handle.style.top = `${p.y}px`;
}

function updateReadout() {
  const bearing = current140Bearing();
  const dist = distanceToABMiles(currentCenter());
  els.readoutCenter.textContent = `${state.lat.toFixed(5)}, ${state.lon.toFixed(5)}`;
  els.readoutBearing.textContent = `140 ray ${bearing.toFixed(2)}°`;
  els.readoutDist.textContent = `${dist.toFixed(2)} mi from line`;
}

let openSlider = null;

function setOpenSlider(name) {
  openSlider = name;
  els.sliderPop.hidden = !name;
  els.lengthPop.hidden = name !== 'length';
  els.widthPop.hidden = name !== 'width';
  els.rotatePop.hidden = name !== 'rotate';
  const buttons = [
    ['length', els.lengthBtn],
    ['width', els.widthBtn],
    ['rotate', els.rotateBtn],
  ];
  for (const [key, btn] of buttons) {
    const on = name === key;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
}

function toggleSlider(name) {
  setOpenSlider(openSlider === name ? null : name);
}

function syncControls() {
  els.fanMode.textContent = `Fan: ${fanModeLabel()}`;
  els.length.value = String(state.length);
  els.lengthVal.textContent = String(Math.round(state.length));
  els.lengthBtn.textContent = `Length ${Math.round(state.length)} mi`;
  els.lineWidth.value = String(state.lineWidth);
  els.lineWidthVal.textContent = String(state.lineWidth);
  els.widthBtn.textContent = `Width ${state.lineWidth} px`;
  els.globe.classList.toggle('on', state.globe);
  els.globe.textContent = state.globe ? 'Flat map' : 'Globe view';
  els.rotateVal.textContent = rotationOffset().toFixed(2);
}

function setRotationOffset(next) {
  state.freeOffset = snapOffset(next);
  syncControls();
  updateFan();
  saveState();
}

function applyCenter(lat, lon) {
  state.lat = lat;
  state.lon = lon;
  updateFan();
}

let toastTimer = 0;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 1800);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback below */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '0';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, ta.value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function currentKml() {
  return buildKml({
    center: currentCenter(),
    lengthMiles: state.length,
    bearing140: current140Bearing(),
    labels: currentRayLabels(),
    mode: state.fanMode,
  });
}

function downloadKml() {
  const blob = new Blob([currentKml()], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'fan-map.kml';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function bindHandleDrag() {
  let dragging = false;

  const onMove = (e) => {
    if (!dragging) return;
    e.preventDefault();
    const rect = map.getCanvas().getBoundingClientRect();
    const ll = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
    applyCenter(ll.lat, ll.lng);
  };

  const stop = (e) => {
    if (!dragging) return;
    dragging = false;
    els.handle.classList.remove('dragging');
    map.dragPan.enable();
    try {
      els.handle.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    saveState();
  };

  els.handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenSlider(null);
    dragging = true;
    els.handle.classList.add('dragging');
    map.dragPan.disable();
    els.handle.setPointerCapture(e.pointerId);
  });
  els.handle.addEventListener('pointermove', onMove);
  els.handle.addEventListener('pointerup', stop);
  els.handle.addEventListener('pointercancel', stop);
}

function bindUi() {
  els.layer.addEventListener('click', () => {
    setLayer(state.layer === 'ocean' ? 'imagery' : 'ocean');
    saveState();
  });
  els.snap.addEventListener('click', () => {
    state.lat = DEFAULT_CENTER.lat;
    state.lon = DEFAULT_CENTER.lon;
    updateFan();
    saveState();
  });
  els.fanMode.addEventListener('click', () => {
    const index = FAN_MODES.indexOf(state.fanMode);
    state.fanMode = FAN_MODES[(index + 1) % FAN_MODES.length];
    syncControls();
    updateFan();
    saveState();
  });
  els.kml.addEventListener('click', downloadKml);
  els.copy.addEventListener('click', async () => {
    const ok = await copyText(currentKml());
    toast(ok ? 'KML copied' : 'Could not copy KML');
  });
  els.share.addEventListener('click', async () => {
    const share = new URL(window.location.href);
    share.searchParams.set('mode', state.fanMode);
    share.searchParams.delete('flip');
    const ok = await copyText(share.toString());
    toast(ok ? 'Link copied' : 'Could not copy link');
  });
  els.globe.addEventListener('click', () => {
    state.globe = !state.globe;
    applyProjection();
    syncControls();
    saveState();
  });
  els.lineWidth.addEventListener('input', () => {
    state.lineWidth = snapLineWidth(els.lineWidth.value);
    els.lineWidthVal.textContent = String(state.lineWidth);
    els.widthBtn.textContent = `Width ${state.lineWidth} px`;
    applyLineWidths();
  });
  els.lineWidth.addEventListener('change', saveState);
  els.zoomIn.addEventListener('click', () => map.zoomIn());
  els.zoomOut.addEventListener('click', () => map.zoomOut());
  els.length.addEventListener('input', () => {
    state.length = clamp(Number(els.length.value), 25, 1000);
    els.lengthVal.textContent = String(Math.round(state.length));
    els.lengthBtn.textContent = `Length ${Math.round(state.length)} mi`;
    updateFan();
  });
  els.length.addEventListener('change', saveState);
  els.lengthBtn.addEventListener('click', () => toggleSlider('length'));
  els.widthBtn.addEventListener('click', () => toggleSlider('width'));
  els.rotateBtn.addEventListener('click', () => toggleSlider('rotate'));
  els.rotM1.addEventListener('click', () => setRotationOffset(rotationOffset() - 1));
  els.rotP1.addEventListener('click', () => setRotationOffset(rotationOffset() + 1));
  els.rotM001.addEventListener('click', () => setRotationOffset(rotationOffset() - 0.01));
  els.rotP001.addEventListener('click', () => setRotationOffset(rotationOffset() + 0.01));
  els.enReset.addEventListener('click', () => setRotationOffset(0));
  els.sliderPop.addEventListener('pointerdown', (e) => e.stopPropagation());
  map.getCanvas().addEventListener('pointerdown', () => setOpenSlider(null));
  map.on('dragstart', () => setOpenSlider(null));
}

function fitFanInView() {
  map.jumpTo({ center: [state.lon, state.lat], zoom: Math.min(map.getZoom() || 6, 6) });
  const bearing140 = current140Bearing();
  const tips = [];
  for (const k of currentRayLabels()) {
    const tip = destination(state.lat, state.lon, k + (bearing140 - 140), milesToKm(state.length));
    tips.push([tip.lon, tip.lat]);
  }
  tips.push([state.lon, state.lat]);
  const lons = tips.map((c) => c[0]);
  const span = Math.max(...lons) - Math.min(...lons);
  const top = document.getElementById('topbar').getBoundingClientRect().height + 16;
  const bottom = document.getElementById('bottom').getBoundingClientRect().height + 16;
  if (span > 180 || Math.abs(state.lat) > 70) {
    map.jumpTo({ center: [state.lon, state.lat], zoom: Math.abs(state.lat) > 70 ? 3.2 : 5 });
    return;
  }
  const bounds = tips.reduce(
    (b, c) => b.extend(c),
    new maplibregl.LngLatBounds(tips[0], tips[0]),
  );
  map.fitBounds(bounds, {
    padding: { top, bottom, left: 28, right: 28 },
    maxZoom: 6,
    duration: 0,
  });
}

map.on('load', () => {
  ensureFanLayers();
  setLayer(state.layer);
  applyProjection();
  applyLineWidths();
  syncControls();
  updateFan();
  fitFanInView();
  bindHandleDrag();
  bindUi();
});

map.on('move', placeHandle);
map.on('resize', placeHandle);

window.addEventListener('error', (e) => {
  console.error(e.error || e.message);
});
