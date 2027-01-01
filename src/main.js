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
  buildDroppedLineGeoJSON,
  buildFanGeoJSON,
  buildReferenceGeoJSON,
  destination,
  distanceMiles,
  droppedLineBearing,
  droppedLineEnds,
  distanceToABMiles,
  locked140Bearing,
  milesToKm,
  rayBearing,
  rayLabelsForMode,
  wrapBearing,
} from './geo.js';
import { buildKml } from './kml.js';

const STORAGE_KEY = 'fan-map-state-v3';
const DROP_KEY = 'fan-map-dropped-lines-v1';
const LENGTH_MIN = 25;
const LENGTH_MAX = 2000;
const LENGTH_SLIDER_MAX = 10000;
const DROP_COLORS = ['#ff4fd8', '#ffe14a', '#4fd2ff', '#7CFF6B', '#ffffff', '#ff7a3d'];
const DROP_WIDTH_MIN = 0.5;
const DROP_WIDTH_MAX = 12;
const DROP_LENGTH_MIN = 0.2;
const DROP_LENGTH_MAX = 4000;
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
  dropBtn: document.getElementById('btn-drop'),
  dropPanel: document.getElementById('drop-panel'),
  dropClose: document.getElementById('btn-drop-close'),
  headingGrid: document.getElementById('heading-grid'),
  customHeading: document.getElementById('custom-heading'),
  customHeadingBtn: document.getElementById('btn-custom-heading'),
  linePanel: document.getElementById('line-panel'),
  lineClose: document.getElementById('btn-line-close'),
  lineHint: document.getElementById('line-hint'),
  lineLock: document.getElementById('btn-line-lock'),
  lineDelete: document.getElementById('btn-line-delete'),
  lineHeadingReadout: document.getElementById('line-heading-readout'),
  lineLengthReadout: document.getElementById('line-length-readout'),
  lineThickness: document.getElementById('line-thickness'),
  lineColor: document.getElementById('line-color'),
  lineHidden: document.getElementById('line-hidden'),
  lineLabel: document.getElementById('line-label'),
  rotatePop: document.getElementById('rotate-pop'),
  rotateVal: document.getElementById('rotate-val'),
  kml: document.getElementById('btn-kml'),
  save: document.getElementById('btn-save'),
  load: document.getElementById('btn-load'),
  setupFile: document.getElementById('setup-file'),
  setupError: document.getElementById('setup-error'),
  copy: document.getElementById('btn-copy'),
  share: document.getElementById('btn-share'),
  globe: document.getElementById('btn-globe'),
  more: document.getElementById('btn-more'),
  moreMenu: document.getElementById('more-menu'),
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

let droppedLines = loadDroppedLines();
if (droppedLines.length) saveDroppedLines();
let selectedDropId = null;
let lastDropWidth = 3;
const dropMarkers = [];
let dropKnobMarker = null;
let dropTetherEl = null;
const dropPointers = new Map();
let dropGesture = null;
let dropMapMoved = false;

function clampDropWidth(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 3;
  return clamp(Math.round(n * 2) / 2, DROP_WIDTH_MIN, DROP_WIDTH_MAX);
}

function clampDropLength(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 40;
  return clamp(n, DROP_LENGTH_MIN, DROP_LENGTH_MAX);
}

function wrapHeading(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ((n % 360) + 360) % 360;
}

function loadDroppedLines() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DROP_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, index) => {
        const lat = Number(item?.lat);
        const lon = Number(item?.lon);
        if (![lat, lon].every(Number.isFinite)) return null;
        const heading = wrapHeading(item.heading);
        const storedBearing = Number(item.bearing);
        return {
          id: String(item.id || `drop-${index + 1}`),
          lat,
          lon,
          heading,
          bearing: Number.isFinite(storedBearing)
            ? wrapHeading(storedBearing)
            : rayBearing(heading, current140Bearing()),
          lengthMiles: clampDropLength(item.lengthMiles),
          color: typeof item.color === 'string' ? item.color : DROP_COLORS[0],
          width: clampDropWidth(item.width),
          label: String(item.label || '').slice(0, 40),
          hidden: Boolean(item.hidden),
          locked: item.locked !== false,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function saveDroppedLines() {
  localStorage.setItem(DROP_KEY, JSON.stringify(droppedLines));
}

function selectedDropLine() {
  return droppedLines.find((line) => line.id === selectedDropId) || null;
}

function selectedUnlockedDrop() {
  const line = selectedDropLine();
  return line && !line.locked ? line : null;
}

function defaultDropLengthMiles() {
  const center = map.getCenter();
  const projected = map.project(center);
  const left = map.unproject([projected.x - 90, projected.y]);
  const right = map.unproject([projected.x + 90, projected.y]);
  const span = distanceMiles(
    { lat: left.lat, lon: left.lng },
    { lat: right.lat, lon: right.lng },
  );
  return clampDropLength(span || 40);
}

function dropLineLabel(line) {
  if (line.label) return line.label;
  const heading = Number(line.heading.toFixed(line.heading % 1 ? 1 : 0));
  return `${heading}° · ${line.lengthMiles.toFixed(1)} mi`;
}

function clearDropMarkers() {
  while (dropMarkers.length) dropMarkers.pop().remove();
  if (dropKnobMarker) {
    dropKnobMarker.remove();
    dropKnobMarker = null;
  }
  if (dropTetherEl) {
    dropTetherEl.remove();
    dropTetherEl = null;
  }
}

function lineAbsoluteBearing(line) {
  const bearing = droppedLineBearing(line, current140Bearing());
  line.bearing = bearing;
  return bearing;
}

function lineScreenDirection(line) {
  const ends = droppedLineEnds({ lat: line.lat, lon: line.lon }, lineAbsoluteBearing(line), line.lengthMiles);
  const a = map.project([ends.a.lon, ends.a.lat]);
  const b = map.project([ends.b.lon, ends.b.lat]);
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

function dropKnobScreen(line) {
  const center = map.project([line.lon, line.lat]);
  const dir = lineScreenDirection(line);
  return {
    center,
    knob: { x: center.x - dir.y * 72, y: center.y + dir.x * 72 },
  };
}

function placeDropKnob() {
  const line = selectedUnlockedDrop();
  if (!line || line.hidden || !dropKnobMarker || !dropTetherEl) return;
  const { center, knob } = dropKnobScreen(line);
  const lngLat = map.unproject([knob.x, knob.y]);
  dropKnobMarker.setLngLat(lngLat);
  const dx = knob.x - center.x;
  const dy = knob.y - center.y;
  const length = Math.hypot(dx, dy);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  dropTetherEl.style.width = `${length}px`;
  dropTetherEl.style.left = `${center.x}px`;
  dropTetherEl.style.top = `${center.y}px`;
  dropTetherEl.style.transform = `rotate(${angle}deg)`;
}

function refreshDroppedGeometry() {
  if (map.getSource('dropped')) {
    map.getSource('dropped').setData(buildDroppedLineGeoJSON(droppedLines, current140Bearing()));
  }
  placeDropKnob();
  const line = selectedDropLine();
  if (line) {
    els.lineLengthReadout.textContent = `Length: ${line.lengthMiles.toFixed(1)} mi`;
  }
}

function renderDroppedLines() {
  if (map.getSource('dropped')) {
    map.getSource('dropped').setData(buildDroppedLineGeoJSON(droppedLines, current140Bearing()));
  }
  if (map.getLayer('drop-line')) {
    map.setPaintProperty('drop-line', 'line-width', ['get', 'width']);
    map.setPaintProperty('drop-halo', 'line-width', ['+', ['get', 'width'], 2]);
  }
  clearDropMarkers();
  for (const line of droppedLines) {
    if (line.hidden) continue;
    const ends = droppedLineEnds({ lat: line.lat, lon: line.lon }, lineAbsoluteBearing(line), line.lengthMiles);
    const label = document.createElement('div');
    label.className = 'drop-label';
    label.textContent = dropLineLabel(line);
    label.style.color = line.color;
    dropMarkers.push(
      new maplibregl.Marker({ element: label, anchor: 'bottom' }).setLngLat([ends.a.lon, ends.a.lat]).addTo(map),
    );
  }
  const unlocked = selectedUnlockedDrop();
  if (unlocked && !unlocked.hidden) {
    dropTetherEl = document.createElement('div');
    dropTetherEl.className = 'drop-tether';
    map.getCanvasContainer().appendChild(dropTetherEl);
    const knob = document.createElement('div');
    knob.className = 'drop-knob';
    knob.setAttribute('aria-label', 'Move dropped line');
    knob.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      beginDropMove(event, unlocked);
    });
    knob.addEventListener('pointermove', onDropPointerMove);
    knob.addEventListener('pointerup', onDropPointerUp);
    knob.addEventListener('pointercancel', onDropPointerUp);
    dropKnobMarker = new maplibregl.Marker({ element: knob, anchor: 'center' })
      .setLngLat([unlocked.lon, unlocked.lat])
      .addTo(map);
    placeDropKnob();
  }
  syncDropGestureLock();
  syncLinePanel();
}

function syncDropGestureLock() {
  const unlocked = Boolean(selectedUnlockedDrop());
  if (unlocked) {
    map.dragPan.disable();
    map.scrollZoom.disable();
    map.touchZoomRotate.disable();
    map.doubleClickZoom.disable();
    map.boxZoom.disable();
  } else {
    map.dragPan.enable();
    map.scrollZoom.enable();
    map.touchZoomRotate.enable();
    map.doubleClickZoom.enable();
    map.boxZoom.enable();
  }
}

function syncLinePanel() {
  const line = selectedDropLine();
  els.linePanel.hidden = !line;
  if (!line) return;
  els.lineLock.textContent = line.locked ? 'Unlock' : 'Lock';
  els.lineHint.textContent = line.locked
    ? 'Locked. Unlock to change length or position.'
    : 'Pinch or scroll to set length. Drag anywhere to move. Lock when done.';
  const headingText = Number(line.heading.toFixed(line.heading % 1 ? 1 : 0));
  els.lineHeadingReadout.textContent = `Heading ${headingText}°`;
  els.lineLengthReadout.textContent = `Length: ${line.lengthMiles.toFixed(1)} mi`;
  els.lineThickness.value = String(line.width);
  els.lineColor.value = line.color;
  els.lineHidden.checked = line.hidden;
  if (document.activeElement !== els.lineLabel) els.lineLabel.value = line.label || dropLineLabel(line);
  els.lineThickness.disabled = false;
}

function closeDropPanels() {
  els.dropPanel.hidden = true;
  els.dropBtn.setAttribute('aria-expanded', 'false');
  els.dropBtn.classList.remove('on');
  selectedDropId = null;
  els.linePanel.hidden = true;
  renderDroppedLines();
}

function openDropPanel() {
  setOpenSlider(null);
  setMoreMenu(false);
  selectedDropId = null;
  els.linePanel.hidden = true;
  els.dropPanel.hidden = false;
  els.dropBtn.setAttribute('aria-expanded', 'true');
  els.dropBtn.classList.add('on');
  renderDroppedLines();
}

function selectDropLine(id) {
  selectedDropId = id;
  els.dropPanel.hidden = true;
  els.dropBtn.setAttribute('aria-expanded', 'false');
  els.dropBtn.classList.remove('on');
  setOpenSlider(null);
  renderDroppedLines();
}

function dropLineAtViewCenter(heading) {
  const center = map.getCenter();
  const line = {
    id: `drop-${Date.now()}`,
    lat: center.lat,
    lon: center.lng,
    heading: wrapHeading(heading),
    bearing: rayBearing(wrapHeading(heading), current140Bearing()),
    lengthMiles: defaultDropLengthMiles(),
    color: DROP_COLORS[droppedLines.length % DROP_COLORS.length],
    width: lastDropWidth,
    label: '',
    hidden: false,
    locked: false,
  };
  droppedLines.push(line);
  saveDroppedLines();
  selectDropLine(line.id);
  toast('Pinch to set length. Drag anywhere to move. Lock when done.');
}

function moveDropByPixels(line, dx, dy) {
  const projected = map.project([line.lon, line.lat]);
  const next = map.unproject([projected.x + dx, projected.y + dy]);
  line.lat = next.lat;
  line.lon = next.lng;
}

function beginDropMove(event, line) {
  const point = { x: event.clientX, y: event.clientY };
  dropGesture = {
    type: 'move',
    id: line.id,
    startX: point.x,
    startY: point.y,
    origLat: line.lat,
    origLon: line.lon,
    moved: false,
  };
  try {
    event.target.setPointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
}

function applyDropPinch(line, distNow, startDist, startLen) {
  const factor = distNow / (startDist || 1);
  line.lengthMiles = clampDropLength(startLen * factor);
}

function canvasPoint(event) {
  const rect = map.getCanvas().getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function onDropPointerDown(event) {
  const unlocked = selectedUnlockedDrop();
  if (!unlocked) return;
  dropPointers.set(event.pointerId, canvasPoint(event));
  try {
    map.getCanvas().setPointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
  if (dropPointers.size >= 2) {
    const pts = [...dropPointers.values()];
    dropGesture = {
      type: 'pinch',
      id: unlocked.id,
      startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      startLen: unlocked.lengthMiles,
    };
    return;
  }
  dropGesture = {
    type: 'move',
    id: unlocked.id,
    startX: event.clientX,
    startY: event.clientY,
    origLat: unlocked.lat,
    origLon: unlocked.lon,
    moved: false,
    closeOnTap: true,
  };
}

function onDropPointerMove(event) {
  if (!dropGesture) return;
  if (dropPointers.has(event.pointerId)) dropPointers.set(event.pointerId, canvasPoint(event));
  const line = droppedLines.find((item) => item.id === dropGesture.id);
  if (!line || line.locked) return;
  if (dropGesture.type === 'pinch' && dropPointers.size >= 2) {
    const pts = [...dropPointers.values()];
    applyDropPinch(line, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), dropGesture.startDist, dropGesture.startLen);
    refreshDroppedGeometry();
    return;
  }
  if (dropGesture.type === 'move') {
    const dx = event.clientX - dropGesture.startX;
    const dy = event.clientY - dropGesture.startY;
    dropGesture.moved = dropGesture.moved || Math.hypot(dx, dy) > 4;
    const origin = map.project([dropGesture.origLon, dropGesture.origLat]);
    const next = map.unproject([origin.x + dx, origin.y + dy]);
    line.lat = next.lat;
    line.lon = next.lng;
    refreshDroppedGeometry();
  }
}

function onDropPointerUp(event) {
  dropPointers.delete(event.pointerId);
  if (dropPointers.size >= 2) return;
  if (dropGesture && dropGesture.type === 'pinch' && dropPointers.size < 2) {
    const line = droppedLines.find((item) => item.id === dropGesture.id);
    if (line) saveDroppedLines();
    dropGesture = null;
    return;
  }
  if (dropGesture && dropGesture.type === 'move') {
    if (dropGesture.moved) {
      saveDroppedLines();
      renderDroppedLines();
    } else if (dropGesture.closeOnTap) closeDropPanels();
    dropGesture = null;
  }
}

function onDropWheel(event) {
  const unlocked = selectedUnlockedDrop();
  if (!unlocked) return;
  event.preventDefault();
  event.stopPropagation();
  unlocked.lengthMiles = clampDropLength(unlocked.lengthMiles * (event.deltaY < 0 ? 1.06 : 1 / 1.06));
  saveDroppedLines();
  refreshDroppedGeometry();
}

function hitDropLine(point) {
  if (!map.getLayer('drop-line')) return null;
  const hits = map.queryRenderedFeatures(
    [
      [point.x - 10, point.y - 10],
      [point.x + 10, point.y + 10],
    ],
    { layers: ['drop-line'] },
  );
  const id = hits[0]?.properties?.id;
  return droppedLines.find((line) => line.id === id) || null;
}

function onDropMapClick(event) {
  if (dropMapMoved) {
    dropMapMoved = false;
    return;
  }
  if (selectedUnlockedDrop()) return;
  const hit = hitDropLine(event.point);
  if (hit) {
    selectDropLine(hit.id);
    return;
  }
  if (!els.dropPanel.hidden || selectedDropId) closeDropPanels();
}

function buildHeadingGrid() {
  els.headingGrid.innerHTML = '';
  for (let heading = 0; heading < 360; heading += 10) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn${heading % 20 === 10 ? ' odd' : ''}`;
    btn.textContent = `${heading}°`;
    btn.addEventListener('click', () => dropLineAtViewCenter(heading));
    els.headingGrid.appendChild(btn);
  }
}

function setSelectedDropWidth(value) {
  const line = selectedDropLine();
  if (!line) return;
  line.width = clampDropWidth(value);
  lastDropWidth = line.width;
  saveDroppedLines();
  renderDroppedLines();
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

function ensureFanLayers() {
  if (map.getSource('rays')) return;
  const fan = buildFanGeoJSON(currentCenter(), state.length, current140Bearing(), currentRayLabels());
  const ref = buildReferenceGeoJSON();
  map.addSource('rays', { type: 'geojson', data: fan.rays });
  map.addSource('reference', { type: 'geojson', data: ref.line });
  map.addSource('dropped', { type: 'geojson', data: buildDroppedLineGeoJSON(droppedLines, current140Bearing()) });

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
    id: 'drop-halo',
    type: 'line',
    source: 'dropped',
    paint: {
      'line-color': '#000000',
      'line-width': ['+', ['get', 'width'], 2],
      'line-opacity': 0.55,
    },
    layout: { 'line-cap': 'round', 'line-join': 'round' },
  });
  map.addLayer({
    id: 'drop-line',
    type: 'line',
    source: 'dropped',
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['get', 'width'],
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
  renderDroppedLines();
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
  setMoreMenu(false);
  setOpenSlider(openSlider === name ? null : name);
}

function syncControls() {
  els.fanMode.textContent = fanModeLabel();
  els.length.value = String(lengthToSlider(state.length));
  els.length.setAttribute('aria-valuenow', String(Math.round(state.length)));
  els.lengthVal.textContent = String(Math.round(state.length));
  els.lengthBtn.textContent = 'Len';
  els.lineWidth.value = String(state.lineWidth);
  els.lineWidthVal.textContent = String(state.lineWidth);
  els.widthBtn.textContent = 'Width';
  els.globe.classList.toggle('on', state.globe);
  els.globe.textContent = state.globe ? 'Flat' : 'Globe';
  els.rotateVal.textContent = rotationOffset().toFixed(2);
}

function setMoreMenu(open) {
  els.moreMenu.hidden = !open;
  els.more.setAttribute('aria-expanded', open ? 'true' : 'false');
  els.more.classList.toggle('on', open);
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
    droppedLines,
  });
}

const SETUP_FORMAT = 'fan-map-setup';
const SETUP_VERSION = 1;

function setupFileName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `fan-map-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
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

function showSetupError(message) {
  clearTimeout(toastTimer);
  els.toast.classList.remove('show');
  els.setupError.hidden = false;
  els.setupError.textContent = message;
}

function clearSetupError() {
  els.setupError.hidden = true;
  els.setupError.textContent = '';
}

function currentSetup() {
  const center = map.getCenter();
  return {
    format: SETUP_FORMAT,
    version: SETUP_VERSION,
    savedAt: new Date().toISOString(),
    fan: { lat: state.lat, lon: state.lon },
    view: { lat: center.lat, lon: center.lng, zoom: map.getZoom() },
    fanMode: state.fanMode,
    rotation: rotationOffset(),
    length: state.length,
    width: state.lineWidth,
    layer: state.layer,
    globe: Boolean(state.globe),
    droppedLines: droppedLines.map((line) => ({
      id: line.id,
      lat: line.lat,
      lon: line.lon,
      heading: line.heading,
      bearing: lineAbsoluteBearing(line),
      lengthMiles: line.lengthMiles,
      width: line.width,
      color: line.color,
      label: line.label,
      hidden: Boolean(line.hidden),
      locked: Boolean(line.locked),
    })),
  };
}

function saveSetup() {
  clearSetupError();
  const name = setupFileName();
  const blob = new Blob([JSON.stringify(currentSetup(), null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  const canShareFile = Boolean(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
  if (!downloadAttributeSupported() && canShareFile) {
    navigator.share({ files: [file], title: name }).catch(() => downloadBlob(blob, name));
    return;
  }
  downloadBlob(blob, name);
  toast('Setup saved');
}

function finiteNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`That setup file has an invalid ${label}.`);
  return n;
}

function parseSetupFile(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || parsed.format !== SETUP_FORMAT || parsed.version !== SETUP_VERSION) {
    throw new Error('That file is not a Fan Map setup file.');
  }
  const fanLat = finiteNumber(parsed.fan?.lat, 'fan latitude');
  const fanLon = finiteNumber(parsed.fan?.lon, 'fan longitude');
  const viewLat = finiteNumber(parsed.view?.lat, 'map latitude');
  const viewLon = finiteNumber(parsed.view?.lon, 'map longitude');
  const zoom = finiteNumber(parsed.view?.zoom, 'map zoom');
  if (Math.abs(fanLat) > 90 || Math.abs(viewLat) > 90 || Math.abs(fanLon) > 180 || Math.abs(viewLon) > 180) {
    throw new Error('That setup file has a coordinate outside the map.');
  }
  const mode = normalizeFanMode(parsed.fanMode);
  if (!mode) throw new Error('That setup file has an unknown fan mode.');
  if (!Array.isArray(parsed.droppedLines)) throw new Error('That setup file is missing its dropped lines.');
  const lines = parsed.droppedLines.map((item, index) => {
    const lat = finiteNumber(item?.lat, 'dropped line latitude');
    const lon = finiteNumber(item?.lon, 'dropped line longitude');
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new Error('That setup file has a dropped line outside the map.');
    }
    const heading = wrapHeading(finiteNumber(item.heading, 'dropped line heading'));
    const storedBearing = Number(item.bearing);
    return {
      id: String(item.id || `drop-${index + 1}`),
      lat,
      lon,
      heading,
      bearing: Number.isFinite(storedBearing) ? wrapHeading(storedBearing) : null,
      lengthMiles: clampDropLength(finiteNumber(item.lengthMiles, 'dropped line length')),
      width: clampDropWidth(finiteNumber(item.width, 'dropped line thickness')),
      color: typeof item.color === 'string' && item.color ? item.color : DROP_COLORS[0],
      label: String(item.label || '').slice(0, 40),
      hidden: Boolean(item.hidden),
      locked: Boolean(item.locked),
    };
  });
  return {
    fanLat,
    fanLon,
    viewLat,
    viewLon,
    zoom: clamp(zoom, 2, 18),
    fanMode: mode,
    rotation: snapOffset(parsed.rotation),
    length: clampLength(parsed.length),
    width: snapLineWidth(parsed.width),
    layer: parsed.layer === 'ocean' ? 'ocean' : 'imagery',
    globe: Boolean(parsed.globe),
    lines,
    fanBearing: wrapBearing(
      locked140Bearing({ lat: fanLat, lon: fanLon }, 'parallel', mode !== 'down') + snapOffset(parsed.rotation),
    ),
  };
}

function applySetup(setup) {
  state.lat = setup.fanLat;
  state.lon = setup.fanLon;
  state.fanMode = setup.fanMode;
  state.freeOffset = setup.rotation;
  state.length = setup.length;
  state.lineWidth = setup.width;
  state.globe = setup.globe;
  droppedLines = setup.lines.map((line) => ({
    ...line,
    bearing: Number.isFinite(line.bearing) ? line.bearing : rayBearing(line.heading, setup.fanBearing),
  }));
  selectedDropId = null;
  setLayer(setup.layer);
  applyProjection();
  applyLineWidths();
  syncControls();
  updateFan();
  renderDroppedLines();
  map.jumpTo({ center: [setup.viewLon, setup.viewLat], zoom: setup.zoom });
  saveState();
  saveDroppedLines();
  closeDropPanels();
}

async function loadSetupFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const setup = parseSetupFile(text);
    applySetup(setup);
    clearSetupError();
    toast('Setup loaded');
  } catch (error) {
    showSetupError(error.message || 'That setup file could not be read.');
  } finally {
    els.setupFile.value = '';
  }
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
  els.save.addEventListener('click', saveSetup);
  els.load.addEventListener('click', () => els.setupFile.click());
  els.setupFile.addEventListener('change', () => loadSetupFile(els.setupFile.files && els.setupFile.files[0]));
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
  els.more.addEventListener('click', () => setMoreMenu(els.moreMenu.hidden));
  els.moreMenu.addEventListener('click', () => setMoreMenu(false));
  els.moreMenu.addEventListener('pointerdown', (e) => e.stopPropagation());
  els.lineWidth.addEventListener('input', () => {
    state.lineWidth = snapLineWidth(els.lineWidth.value);
    els.lineWidthVal.textContent = String(state.lineWidth);
    applyLineWidths();
  });
  els.lineWidth.addEventListener('change', saveState);
  els.zoomIn.addEventListener('click', () => map.zoomIn());
  els.zoomOut.addEventListener('click', () => map.zoomOut());
  els.length.addEventListener('input', () => {
    state.length = sliderToLength(els.length.value);
    els.length.setAttribute('aria-valuenow', String(state.length));
    els.lengthVal.textContent = String(state.length);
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
  els.dropBtn.addEventListener('click', () => {
    if (els.dropPanel.hidden) openDropPanel();
    else closeDropPanels();
  });
  els.dropClose.addEventListener('click', closeDropPanels);
  els.lineClose.addEventListener('click', closeDropPanels);
  els.customHeadingBtn.addEventListener('click', () => {
    const heading = Number(els.customHeading.value);
    if (!Number.isFinite(heading)) {
      toast('Type a heading');
      return;
    }
    dropLineAtViewCenter(heading);
  });
  els.lineLock.addEventListener('click', () => {
    const line = selectedDropLine();
    if (!line) return;
    line.locked = !line.locked;
    saveDroppedLines();
    renderDroppedLines();
    toast(line.locked ? 'Line locked' : 'Line unlocked');
  });
  els.lineDelete.addEventListener('click', () => {
    if (!selectedDropId) return;
    droppedLines = droppedLines.filter((line) => line.id !== selectedDropId);
    saveDroppedLines();
    closeDropPanels();
  });
  els.lineThickness.addEventListener('input', () => setSelectedDropWidth(els.lineThickness.value));
  for (const btn of document.querySelectorAll('[data-thick]')) {
    btn.addEventListener('click', () => {
      const line = selectedDropLine();
      if (!line) return;
      setSelectedDropWidth(line.width + Number(btn.dataset.thick));
    });
  }
  els.lineColor.addEventListener('input', () => {
    const line = selectedDropLine();
    if (!line) return;
    line.color = els.lineColor.value;
    saveDroppedLines();
    renderDroppedLines();
  });
  els.lineHidden.addEventListener('change', () => {
    const line = selectedDropLine();
    if (!line) return;
    line.hidden = els.lineHidden.checked;
    saveDroppedLines();
    renderDroppedLines();
  });
  els.lineLabel.addEventListener('change', () => {
    const line = selectedDropLine();
    if (!line) return;
    line.label = els.lineLabel.value.trim().slice(0, 40);
    saveDroppedLines();
    renderDroppedLines();
  });
  for (const btn of document.querySelectorAll('[data-line-nudge]')) {
    btn.addEventListener('click', () => {
      const line = selectedUnlockedDrop();
      if (!line) return;
      const [dx, dy] = btn.dataset.lineNudge.split(',').map(Number);
      moveDropByPixels(line, dx, dy);
      saveDroppedLines();
      renderDroppedLines();
    });
  }
  els.sliderPop.addEventListener('pointerdown', (e) => e.stopPropagation());
  els.dropPanel.addEventListener('pointerdown', (e) => e.stopPropagation());
  els.linePanel.addEventListener('pointerdown', (e) => e.stopPropagation());
  map.getCanvas().addEventListener('pointerdown', (event) => {
    setOpenSlider(null);
    setMoreMenu(false);
    dropMapMoved = false;
    onDropPointerDown(event);
  });
  map.getCanvas().addEventListener('pointermove', onDropPointerMove);
  map.getCanvas().addEventListener('pointerup', onDropPointerUp);
  map.getCanvas().addEventListener('pointercancel', onDropPointerUp);
  map.getCanvas().addEventListener('wheel', onDropWheel, { passive: false, capture: true });
  map.on('dragstart', () => {
    setOpenSlider(null);
    dropMapMoved = true;
  });
  map.on('movestart', () => {
    if (!selectedUnlockedDrop()) dropMapMoved = true;
  });
  map.on('click', onDropMapClick);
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
  buildHeadingGrid();
  renderDroppedLines();
  fitFanInView();
  bindHandleDrag();
  bindUi();
});

map.on('move', () => {
  placeHandle();
  placeDropKnob();
});
map.on('resize', () => {
  placeHandle();
  placeDropKnob();
});

window.__fanMapApp = {
  getDroppedLines() {
    return droppedLines.map((line) => ({ ...line }));
  },
  getSetup() {
    return currentSetup();
  },
  current140Bearing,
  rayBearing,
  getMap() {
    return map;
  },
};

window.addEventListener('error', (e) => {
  console.error(e.error || e.message);
});
