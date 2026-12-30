import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

maplibregl.setWorkerUrl(workerUrl);
import {
  DEFAULT_CENTER,
  POINT_A,
  POINT_B,
  RAY_LABELS_FULL,
  buildFanGeoJSON,
  buildReferenceGeoJSON,
  buildTraceGeoJSON,
  buildUnreliableZoneGeoJSON,
  destination,
  greatCircleMidpoint,
  distanceToABMiles,
  inUnreliableZone,
  lockErrorDeg,
  locked140Bearing,
  milesToKm,
  rayLabelsForMode,
  unreliableZoneLabel,
  wrapBearing,
} from './geo.js';
import { buildKml } from './kml.js';

const STORAGE_KEY = 'fan-map-state-v3';
const TRACE_KEY = 'fan-map-traces-v1';
const LENGTH_MIN = 25;
const LENGTH_MAX = 2000;
const LENGTH_SLIDER_MAX = 10000;
const TRACE_COLOR = '#ff4fd8';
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
      length: clampLength(parsed.length),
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

function clampLength(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 250;
  return clamp(Math.round(n), LENGTH_MIN, LENGTH_MAX);
}

function lengthToSlider(miles) {
  const eased = (clampLength(miles) - LENGTH_MIN) / (LENGTH_MAX - LENGTH_MIN);
  return Math.round(Math.pow(eased, 1 / 1.7) * LENGTH_SLIDER_MAX);
}

function sliderToLength(raw) {
  const t = clamp(Number(raw) || 0, 0, LENGTH_SLIDER_MAX) / LENGTH_SLIDER_MAX;
  return clampLength(LENGTH_MIN + (LENGTH_MAX - LENGTH_MIN) * Math.pow(t, 1.7));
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
  if (params.has('length')) state.length = clampLength(params.get('length'));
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
  traceBtn: document.getElementById('btn-trace'),
  traceOptionsBtn: document.getElementById('btn-trace-options'),
  tracePop: document.getElementById('trace-pop'),
  traceUndo: document.getElementById('btn-trace-undo'),
  traceClear: document.getElementById('btn-trace-clear'),
  traceSaveFile: document.getElementById('btn-trace-save-file'),
  traceLoadFile: document.getElementById('btn-trace-load-file'),
  traceFile: document.getElementById('trace-file'),
  traceLoadDialog: document.getElementById('trace-load-dialog'),
  traceLoadMessage: document.getElementById('trace-load-message'),
  traceReplace: document.getElementById('btn-trace-replace'),
  traceAdd: document.getElementById('btn-trace-add'),
  traceLoadCancel: document.getElementById('btn-trace-load-cancel'),
  traceDialog: document.getElementById('trace-dialog'),
  traceLabel: document.getElementById('trace-label'),
  traceSave: document.getElementById('btn-trace-save'),
  traceCancel: document.getElementById('btn-trace-cancel'),
  traceDelete: document.getElementById('btn-trace-delete'),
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
  readoutWarning: document.getElementById('readout-warning'),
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
const zoneLabelMarkers = [];
let zoneLabelPoints = [];

let traceOn = false;
let traces = loadTraces();
let pendingStart = null;
let pendingSegment = null;
let editingTraceId = null;
let traceOptionsOpen = false;
const traceMarkers = [];

function loadTraces() {
  try {
    const parsed = JSON.parse(localStorage.getItem(TRACE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, index) => {
        const start = item?.start;
        const end = item?.end;
        if (!start || !end) return null;
        const lat1 = Number(start.lat);
        const lon1 = Number(start.lon);
        const lat2 = Number(end.lat);
        const lon2 = Number(end.lon);
        if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
        return {
          id: String(item.id || `trace-${index + 1}`),
          start: { lat: lat1, lon: lon1 },
          end: { lat: lat2, lon: lon2 },
          label: String(item.label || '').slice(0, 40),
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function saveTraces() {
  localStorage.setItem(TRACE_KEY, JSON.stringify(traces));
}

function clearTraceMarkers() {
  while (traceMarkers.length) traceMarkers.pop().remove();
}

function addTraceMarker(lngLat, element) {
  const marker = new maplibregl.Marker({ element, anchor: 'center' }).setLngLat(lngLat).addTo(map);
  traceMarkers.push(marker);
  return marker;
}

function renderTraces() {
  const drawn = pendingSegment
    ? [...traces, { id: 'pending', start: pendingSegment.start, end: pendingSegment.end }]
    : traces;
  if (map.getSource('traces')) map.getSource('traces').setData(buildTraceGeoJSON(drawn));
  clearTraceMarkers();
  for (const trace of traces) {
    for (const point of [trace.start, trace.end]) {
      const pin = document.createElement('div');
      pin.className = 'trace-pin';
      addTraceMarker([point.lon, point.lat], pin);
    }
    const mid = greatCircleMidpoint(trace.start, trace.end);
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'trace-label';
    label.textContent = trace.label || 'Trace';
    label.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openTraceDialog({ editId: trace.id });
    });
    addTraceMarker([mid.lon, mid.lat], label);
  }
  if (pendingStart) {
    const pin = document.createElement('div');
    pin.className = 'trace-pin';
    addTraceMarker([pendingStart.lon, pendingStart.lat], pin);
  }
  if (pendingSegment) {
    for (const point of [pendingSegment.start, pendingSegment.end]) {
      const pin = document.createElement('div');
      pin.className = 'trace-pin';
      addTraceMarker([point.lon, point.lat], pin);
    }
  }
}

function placeTraceDialog() {
  const dialog = els.traceDialog;
  const viewport = window.visualViewport;
  if (!viewport) {
    dialog.style.bottom = '';
    return;
  }
  const keyboard = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
  dialog.style.bottom = `${Math.round(keyboard + 12)}px`;
}

function closeTraceDialog() {
  els.traceDialog.hidden = true;
  pendingSegment = null;
  editingTraceId = null;
  els.traceDelete.hidden = true;
  renderTraces();
}

function openTraceDialog({ editId = null, segment = null } = {}) {
  editingTraceId = editId;
  pendingSegment = segment;
  const existing = editId ? traces.find((trace) => trace.id === editId) : null;
  els.traceLabel.value = existing ? existing.label : '';
  els.traceDelete.hidden = !existing;
  els.traceDialog.hidden = false;
  placeTraceDialog();
  renderTraces();
  els.traceLabel.focus();
}

function cancelTraceDialog() {
  // Cancel drops an unsaved segment. An edit keeps the saved segment unchanged.
  closeTraceDialog();
}

function saveTraceDialog() {
  const label = els.traceLabel.value.trim().slice(0, 40);
  if (editingTraceId) {
    const trace = traces.find((item) => item.id === editingTraceId);
    if (trace) trace.label = label || trace.label;
  } else if (pendingSegment) {
    traces.push({
      id: `trace-${Date.now()}`,
      start: pendingSegment.start,
      end: pendingSegment.end,
      label: label || 'Trace',
    });
  }
  saveTraces();
  closeTraceDialog();
}

function deleteEditingTrace() {
  if (!editingTraceId) return;
  traces = traces.filter((trace) => trace.id !== editingTraceId);
  saveTraces();
  closeTraceDialog();
}

function undoLastTrace() {
  if (pendingSegment || !els.traceDialog.hidden) {
    closeTraceDialog();
    return;
  }
  if (pendingStart) {
    pendingStart = null;
    renderTraces();
    return;
  }
  if (!traces.length) return;
  traces.pop();
  saveTraces();
  renderTraces();
}

const TRACE_FILE_FORMAT = 'fan-map-traces';
const TRACE_FILE_VERSION = 1;
let pendingLoadedTraces = null;

function traceFileName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `fan-map-traces-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

function downloadAttributeSupported() {
  const anchor = document.createElement('a');
  if (!('download' in anchor)) return false;
  const ua = navigator.userAgent || '';
  const iOS = /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return !iOS;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function saveTracesFile() {
  const payload = {
    format: TRACE_FILE_FORMAT,
    version: TRACE_FILE_VERSION,
    savedAt: new Date().toISOString(),
    traces: traces.map((trace, order) => ({
      id: trace.id,
      order,
      start: { lat: trace.start.lat, lon: trace.start.lon },
      end: { lat: trace.end.lat, lon: trace.end.lon },
      label: trace.label,
    })),
  };
  const name = traceFileName();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  const canShareFile = Boolean(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
  if (!downloadAttributeSupported() && canShareFile) {
    navigator.share({ files: [file], title: name }).catch(() => downloadBlob(blob, name));
    return;
  }
  downloadBlob(blob, name);
}

function parseTraceFile(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || parsed.format !== TRACE_FILE_FORMAT || parsed.version !== TRACE_FILE_VERSION || !Array.isArray(parsed.traces)) {
    throw new Error('That file is not a Fan Map traces file.');
  }
  return parsed.traces.map((item, index) => {
    const start = item?.start;
    const end = item?.end;
    const lat1 = Number(start?.lat);
    const lon1 = Number(start?.lon);
    const lat2 = Number(end?.lat);
    const lon2 = Number(end?.lon);
    if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) {
      throw new Error('That traces file has a segment with missing coordinates.');
    }
    if (Math.abs(lat1) > 90 || Math.abs(lat2) > 90 || Math.abs(lon1) > 180 || Math.abs(lon2) > 180) {
      throw new Error('That traces file has a coordinate outside the map.');
    }
    return {
      id: String(item.id || `trace-${index + 1}`),
      order: Number.isFinite(Number(item.order)) ? Number(item.order) : index,
      start: { lat: lat1, lon: lon1 },
      end: { lat: lat2, lon: lon2 },
      label: String(item.label || '').slice(0, 40),
    };
  }).sort((a, b) => a.order - b.order).map(({ order, ...trace }) => trace);
}

function closeTraceLoadDialog() {
  pendingLoadedTraces = null;
  els.traceLoadDialog.hidden = true;
}

function openTraceLoadDialog(loaded) {
  pendingLoadedTraces = loaded;
  els.traceLoadMessage.textContent = `Load ${loaded.length} trace${loaded.length === 1 ? '' : 's'}?`;
  els.traceLoadDialog.hidden = false;
}

function applyLoadedTraces(mode) {
  if (!pendingLoadedTraces) return;
  const loaded = pendingLoadedTraces.map((trace) => ({
    id: trace.id,
    start: { lat: trace.start.lat, lon: trace.start.lon },
    end: { lat: trace.end.lat, lon: trace.end.lon },
    label: trace.label,
  }));
  if (mode === 'replace') {
    traces = loaded;
  } else {
    const used = new Set(traces.map((trace) => trace.id));
    for (const trace of loaded) {
      let id = trace.id;
      if (used.has(id)) id = `${id}-added-${Date.now()}-${used.size}`;
      used.add(id);
      traces.push({ ...trace, id });
    }
  }
  saveTraces();
  closeTraceLoadDialog();
  renderTraces();
}

async function loadTracesFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const loaded = parseTraceFile(text);
    openTraceLoadDialog(loaded);
  } catch (error) {
    toast(error.message || 'That traces file could not be read.');
  } finally {
    els.traceFile.value = '';
  }
}

function clearAllTraces() {
  if (!traces.length && !pendingStart && !pendingSegment) return;
  if (!window.confirm('Clear all traces?')) return;
  traces = [];
  pendingStart = null;
  saveTraces();
  closeTraceDialog();
}

function setTraceOn(next) {
  traceOn = next;
  if (!traceOn) {
    pendingStart = null;
    traceOptionsOpen = false;
    els.tracePop.hidden = true;
  }
  syncControls();
  renderTraces();
}

function onTraceMapClick(event) {
  if (!traceOn || !els.traceDialog.hidden) return;
  const point = { lat: event.lngLat.lat, lon: event.lngLat.lng };
  if (!pendingStart) {
    pendingStart = point;
    renderTraces();
    return;
  }
  const segment = { start: pendingStart, end: point };
  pendingStart = null;
  openTraceDialog({ segment });
}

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

function placeZoneLabels() {
  const marker = zoneLabelMarkers[0];
  if (!marker || !zoneLabelPoints.length) return;
  const canvas = map.getCanvas();
  const mid = map.project(map.getCenter());
  const fan = map.project([state.lon, state.lat]);
  let best = null;
  let bestScore = Infinity;
  for (const coord of zoneLabelPoints) {
    const point = map.project(coord);
    const onScreen = point.x > 112 && point.x < canvas.clientWidth - 112 && point.y > 36 && point.y < canvas.clientHeight - 16;
    const dist = (point.x - mid.x) ** 2 + (point.y - mid.y) ** 2;
    const fanDist = Math.hypot(point.x - fan.x, point.y - fan.y);
    const clearOfFan = fanDist > 110;
    const score = (onScreen ? dist : dist + 1e12) + (clearOfFan ? 0 : 1e9);
    if (score < bestScore) {
      bestScore = score;
      best = coord;
    }
  }
  if (!best) {
    marker.getElement().style.display = 'none';
    return;
  }
  marker.setLngLat(best);
  const point = map.project(best);
  const visible = point.x > 8 && point.x < canvas.clientWidth - 8 && point.y > 8 && point.y < canvas.clientHeight - 8;
  marker.getElement().style.display = visible ? '' : 'none';
}

function ensureZoneLayers() {
  if (map.getSource('zone-fill')) return;
  const zone = buildUnreliableZoneGeoJSON();
  zoneLabelPoints = zone.labelPoints || [];
  map.addSource('zone-fill', { type: 'geojson', data: zone.fill });
  map.addSource('zone-boundary', { type: 'geojson', data: zone.boundary });
  map.addLayer({
    id: 'zone-fill',
    type: 'fill',
    source: 'zone-fill',
    paint: {
      'fill-color': '#ff2020',
      'fill-opacity': 0.2,
      'fill-antialias': false,
    },
  });
  map.addLayer({
    id: 'zone-boundary',
    type: 'line',
    source: 'zone-boundary',
    paint: {
      'line-color': '#ff2020',
      'line-width': 2,
      'line-dasharray': [2, 1.5],
      'line-opacity': 0.95,
    },
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
  });
  const el = document.createElement('div');
  el.className = 'zone-label';
  el.textContent = unreliableZoneLabel();
  const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -8] })
    .setLngLat([state.lon, state.lat])
    .addTo(map);
  zoneLabelMarkers.push(marker);
  placeZoneLabels();
}

function ensureFanLayers() {
  if (map.getSource('rays')) return;
  ensureZoneLayers();
  const fan = buildFanGeoJSON(currentCenter(), state.length, current140Bearing(), currentRayLabels());
  const ref = buildReferenceGeoJSON();
  map.addSource('rays', { type: 'geojson', data: fan.rays });
  map.addSource('reference', { type: 'geojson', data: ref.line });
  map.addSource('traces', { type: 'geojson', data: buildTraceGeoJSON(traces) });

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
  map.addLayer({
    id: 'trace-halo',
    type: 'line',
    source: 'traces',
    paint: {
      'line-color': '#000000',
      'line-width': 5,
      'line-opacity': 0.7,
    },
    layout: { 'line-cap': 'round', 'line-join': 'round' },
  });
  map.addLayer({
    id: 'trace-line',
    type: 'line',
    source: 'traces',
    paint: {
      'line-color': TRACE_COLOR,
      'line-width': 3,
    },
    layout: { 'line-cap': 'round', 'line-join': 'round' },
  });

  for (const k of RAY_LABELS_FULL) {
    const el = document.createElement('div');
    el.className = 'ray-label' + (k % 20 ? ' odd' : '') + (k === 130 ? ' highlight' : '');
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
  els.readoutBearing.textContent = `130 ray ${bearing.toFixed(2)}°`;
  els.readoutDist.textContent = `${dist.toFixed(2)} mi from line`;
  const error = lockErrorDeg(currentCenter());
  const unreliable = inUnreliableZone(currentCenter());
  els.readoutWarning.hidden = !unreliable;
  if (unreliable) els.readoutWarning.textContent = `⚠ Unreliable zone: lock error ${error.toFixed(2)}°`;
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
  els.length.value = String(lengthToSlider(state.length));
  els.length.setAttribute('aria-valuenow', String(Math.round(state.length)));
  els.lengthVal.textContent = String(Math.round(state.length));
  els.lengthBtn.textContent = `Length ${Math.round(state.length)} mi`;
  els.traceBtn.textContent = traceOn ? 'Trace: On' : 'Trace: Off';
  els.traceBtn.classList.toggle('on', traceOn);
  els.traceBtn.setAttribute('aria-pressed', traceOn ? 'true' : 'false');
  els.traceOptionsBtn.hidden = !traceOn;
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
    traces,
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
    share.searchParams.set('length', String(Math.round(state.length)));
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
    state.length = sliderToLength(els.length.value);
    els.length.setAttribute('aria-valuenow', String(state.length));
    els.lengthVal.textContent = String(state.length);
    els.lengthBtn.textContent = `Length ${state.length} mi`;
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
  els.traceBtn.addEventListener('click', () => setTraceOn(!traceOn));
  els.traceOptionsBtn.addEventListener('click', () => {
    traceOptionsOpen = !traceOptionsOpen;
    els.tracePop.hidden = !traceOptionsOpen;
    setOpenSlider(null);
  });
  els.traceUndo.addEventListener('click', undoLastTrace);
  els.traceClear.addEventListener('click', clearAllTraces);
  els.traceSaveFile.addEventListener('click', saveTracesFile);
  els.traceLoadFile.addEventListener('click', () => els.traceFile.click());
  els.traceFile.addEventListener('change', () => loadTracesFile(els.traceFile.files && els.traceFile.files[0]));
  els.traceReplace.addEventListener('click', () => applyLoadedTraces('replace'));
  els.traceAdd.addEventListener('click', () => applyLoadedTraces('add'));
  els.traceLoadCancel.addEventListener('click', closeTraceLoadDialog);
  els.traceLoadDialog.addEventListener('pointerdown', (event) => event.stopPropagation());
  els.traceSave.addEventListener('click', saveTraceDialog);
  els.traceCancel.addEventListener('click', cancelTraceDialog);
  els.traceDelete.addEventListener('click', deleteEditingTrace);
  els.traceLabel.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveTraceDialog();
    }
  });
  els.traceDialog.addEventListener('pointerdown', (event) => event.stopPropagation());
  els.tracePop.addEventListener('pointerdown', (event) => event.stopPropagation());
  els.sliderPop.addEventListener('pointerdown', (e) => e.stopPropagation());
  map.getCanvas().addEventListener('pointerdown', () => setOpenSlider(null));
  map.on('dragstart', () => setOpenSlider(null));
  map.on('click', onTraceMapClick);
  window.visualViewport?.addEventListener('resize', placeTraceDialog);
  window.visualViewport?.addEventListener('scroll', placeTraceDialog);
}

function fitFanInView() {
  map.jumpTo({ center: [state.lon, state.lat], zoom: Math.min(map.getZoom() || 6, 6) });
  const bearing140 = current140Bearing();
  const tips = [];
  for (const k of currentRayLabels()) {
    const tip = destination(state.lat, state.lon, k + (bearing140 - 130), milesToKm(state.length));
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
  renderTraces();
  fitFanInView();
  bindHandleDrag();
  bindUi();
});

map.on('move', () => {
  placeHandle();
  placeZoneLabels();
});
map.on('resize', () => {
  placeHandle();
  placeZoneLabels();
});

window.addEventListener('error', (e) => {
  console.error(e.error || e.message);
});
