/** Spherical geodesy for the fan. Earth radius matches the requested 6371.0088 km. */

export const EARTH_RADIUS_KM = 6371.0088;
export const KM_PER_MILE = 1.609344;
export const EARTH_RADIUS_MI = EARTH_RADIUS_KM / KM_PER_MILE;

export const POINT_A = { lat: 42.250686, lon: -25.003164 };
export const POINT_B = { lat: 38.929581, lon: -30.956264 };

/** Default 130-ray compass bearing, degrees. */
export const DEFAULT_140_BEARING = 233.64;
/** label k has bearing (k + THETA) mod 360, so ray 130 points at 233.64. */
export const THETA = DEFAULT_140_BEARING - 130;

export const RAY_LABELS = [];
for (let k = 0; k <= 180; k += 10) RAY_LABELS.push(k);

export const RAY_LABELS_FULL = [];
for (let k = 0; k < 360; k += 10) RAY_LABELS_FULL.push(k);

export function rayLabelsForMode(mode) {
  return mode === '360' ? RAY_LABELS_FULL : RAY_LABELS;
}

export const RAY_SEGMENTS = 128;
export const REF_SEGMENTS = 128;
const POLE_LAT = 89.999;

/** Lock error above this many degrees is inside the unreliable zone. */
export const UNRELIABLE_ERROR_DEG = 1;
const ZONE_GRID_STEP = 0.5;
const ZONE_POLE_LAT = 89.999;

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export function toRad(d) {
  return d * DEG;
}
export function toDeg(r) {
  return r * RAD;
}

export function wrapLon(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function wrapBearing(deg) {
  return ((deg % 360) + 360) % 360;
}

export function milesToKm(mi) {
  return mi * KM_PER_MILE;
}

export function toVec(lat, lon) {
  const p = toRad(lat);
  const l = toRad(lon);
  const cp = Math.cos(p);
  return [cp * Math.cos(l), cp * Math.sin(l), Math.sin(p)];
}

export function toLatLon(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  const x = v[0] / n;
  const y = v[1] / n;
  const z = v[2] / n;
  return { lat: toDeg(Math.asin(Math.max(-1, Math.min(1, z)))), lon: wrapLon(toDeg(Math.atan2(y, x))) };
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}
function scale(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}
function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function angularDistance(a, b) {
  const va = toVec(a.lat, a.lon);
  const vb = toVec(b.lat, b.lon);
  return Math.acos(Math.max(-1, Math.min(1, dot(va, vb))));
}

export function distanceMiles(a, b) {
  return angularDistance(a, b) * EARTH_RADIUS_MI;
}

/** Initial compass bearing from a to b, degrees. */
export function bearingDegrees(a, b) {
  const p1 = toRad(a.lat);
  const l1 = toRad(a.lon);
  const p2 = toRad(b.lat);
  const l2 = toRad(b.lon);
  const y = Math.sin(l2 - l1) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(l2 - l1);
  return wrapBearing(toDeg(Math.atan2(y, x)));
}

/** Destination point along a great circle. distKm along initial bearing. */
export function destination(lat, lon, bearingDeg, distKm) {
  const p1 = toRad(lat);
  const l1 = toRad(lon);
  const th = toRad(bearingDeg);
  const d = distKm / EARTH_RADIUS_KM;
  const sinp1 = Math.sin(p1);
  const cosp1 = Math.cos(p1);
  const sind = Math.sin(d);
  const cosd = Math.cos(d);
  const p2 = Math.asin(sinp1 * cosd + cosp1 * sind * Math.cos(th));
  const l2 = l1 + Math.atan2(Math.sin(th) * sind * cosp1, cosd - sinp1 * Math.sin(p2));
  return { lat: toDeg(p2), lon: wrapLon(toDeg(l2)) };
}

/** True spherical midpoint of A and B. */
export function greatCircleMidpoint(a = POINT_A, b = POINT_B) {
  const va = toVec(a.lat, a.lon);
  const vb = toVec(b.lat, b.lon);
  return toLatLon(add(va, vb));
}

export const DEFAULT_CENTER = greatCircleMidpoint();

function abNormal() {
  return norm(cross(toVec(POINT_A.lat, POINT_A.lon), toVec(POINT_B.lat, POINT_B.lon)));
}

const AB_NORMAL = abNormal();

/** Closest point on the infinite A–B great circle. */
export function closestPointOnAB(point) {
  const c = toVec(point.lat, point.lon);
  const proj = add(c, scale(AB_NORMAL, -dot(c, AB_NORMAL)));
  let p = norm(proj);
  if (dot(p, c) < 0) p = scale(p, -1);
  return toLatLon(p);
}

/** Unsigned cross-track distance from point to the A–B great circle, in miles. */
export function distanceToABMiles(point) {
  const c = toVec(point.lat, point.lon);
  const dxt = Math.asin(Math.max(-1, Math.min(1, Math.abs(dot(c, AB_NORMAL)))));
  return dxt * EARTH_RADIUS_MI;
}

/**
 * Local compass bearing of the A–B great circle at `point`, oriented A → B.
 * Used so the 130 ray can stay parallel to the reference line.
 */
export function abBearingTowardB(point) {
  const p = toVec(point.lat, point.lon);
  let tangent = cross(AB_NORMAL, p);
  const b = toVec(POINT_B.lat, POINT_B.lon);
  const a = toVec(POINT_A.lat, POINT_A.lon);
  // Orient the tangent so it points from A toward B along the short arc.
  const abDir = add(b, scale(a, -dot(a, b)));
  if (dot(tangent, abDir) < 0) tangent = scale(tangent, -1);
  tangent = norm(tangent);
  // Convert ENU tangent to compass bearing at `point`.
  const lat = toRad(point.lat);
  const lon = toRad(point.lon);
  const east = [-Math.sin(lon), Math.cos(lon), 0];
  const north = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)];
  const e = dot(tangent, east);
  const n = dot(tangent, north);
  return wrapBearing(toDeg(Math.atan2(e, n)));
}

export function locked140Bearing(center, lockMode, flipped) {
  let bearing = lockMode === 'parallel' ? abBearingTowardB(closestPointOnAB(center)) : DEFAULT_140_BEARING;
  if (flipped) bearing = wrapBearing(bearing + 180);
  return bearing;
}

export function rayBearing(label, bearing130) {
  return wrapBearing(label + (bearing130 - 130));
}

function wrap180(deg) {
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

function enuBasis(lat, lon) {
  const p = toRad(lat);
  const l = toRad(lon);
  return {
    east: [-Math.sin(l), Math.cos(l), 0],
    north: [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)],
  };
}

function compassBearingOf(lat, lon, vec) {
  const { east, north } = enuBasis(lat, lon);
  return wrapBearing(toDeg(Math.atan2(dot(vec, east), dot(vec, north))));
}

function rotateAbout(vec, axis, angle) {
  const k = norm(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kxv = cross(k, vec);
  const kdv = dot(k, vec);
  return [
    vec[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
    vec[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
    vec[2] * c + kxv[2] * s + k[2] * kdv * (1 - c),
  ];
}

/**
 * Degrees by which the parallel lock differs from the A–B tangent carried to `point`.
 * Lock bearing is the line's compass bearing at the closest point P.
 * True bearing is that tangent, parallel-transported along the geodesic P→point.
 */
export function lockErrorDeg(point) {
  const lat = Math.max(-ZONE_POLE_LAT, Math.min(ZONE_POLE_LAT, Number(point.lat)));
  const lon = Number(point.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 0;
  const here = { lat, lon };
  const closest = closestPointOnAB(here);
  const lock = abBearingTowardB(closest);
  const pv = toVec(closest.lat, closest.lon);
  const cv = toVec(lat, lon);
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(pv, cv))));
  if (ang < 1e-10) return 0;
  const { east, north } = enuBasis(closest.lat, closest.lon);
  const br = toRad(lock);
  const tangent = norm([
    east[0] * Math.sin(br) + north[0] * Math.cos(br),
    east[1] * Math.sin(br) + north[1] * Math.cos(br),
    east[2] * Math.sin(br) + north[2] * Math.cos(br),
  ]);
  const transported = rotateAbout(tangent, cross(pv, cv), ang);
  const radial = dot(transported, cv);
  const local = [
    transported[0] - cv[0] * radial,
    transported[1] - cv[1] * radial,
    transported[2] - cv[2] * radial,
  ];
  const truth = compassBearingOf(lat, lon, local);
  return Math.abs(wrap180(lock - truth));
}

export function inUnreliableZone(point) {
  return lockErrorDeg(point) > UNRELIABLE_ERROR_DEG;
}

export function unreliableZoneLabel() {
  return `Unreliable zone – compass lock off by more than ${UNRELIABLE_ERROR_DEG}°`;
}

function zoneLerp(a, b, ea, eb) {
  const denom = eb - ea;
  const t = Math.abs(denom) < 1e-12 ? 0.5 : (UNRELIABLE_ERROR_DEG - ea) / denom;
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function stitchContour(segments) {
  const adj = new Map();
  const add = (a, b) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push(b);
  };
  for (const [a, b] of segments) {
    add(a, b);
    add(b, a);
  }
  const used = new Set();
  const edgeId = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const lines = [];
  for (const start of adj.keys()) {
    for (const next of adj.get(start)) {
      const first = edgeId(start, next);
      if (used.has(first)) continue;
      const line = [start];
      let prev = start;
      let cur = next;
      used.add(first);
      line.push(cur);
      while (true) {
        const options = (adj.get(cur) || []).filter((node) => node !== prev && !used.has(edgeId(cur, node)));
        if (!options.length) break;
        const node = options[0];
        used.add(edgeId(cur, node));
        prev = cur;
        cur = node;
        line.push(cur);
        if (cur === start) break;
      }
      if (line.length > 1) lines.push(line);
    }
  }
  return lines;
}

let zoneCache = null;

/** Shade where lock error exceeds the threshold, with the 1° contour as the border. */
export function buildUnreliableZoneGeoJSON() {
  if (zoneCache) return zoneCache;
  const step = ZONE_GRID_STEP;
  const lons = [];
  const lats = [];
  for (let lon = -180; lon <= 180 + 1e-9; lon += step) lons.push(Number(lon.toFixed(6)));
  for (let lat = -90; lat <= 90 + 1e-9; lat += step) {
    lats.push(Math.max(-ZONE_POLE_LAT, Math.min(ZONE_POLE_LAT, Number(lat.toFixed(6)))));
  }
  const nLon = lons.length;
  const nLat = lats.length;
  const err = new Float64Array(nLat * nLon);
  const at = (r, c) => err[r * nLon + c];
  for (let r = 0; r < nLat; r++) {
    for (let c = 0; c < nLon; c++) {
      err[r * nLon + c] = lockErrorDeg({ lat: lats[r], lon: lons[c] });
    }
  }

  const fills = [];
  const rows = nLat - 1;
  const cols = nLon - 1;
  const cellBad = (r, c) => {
    const sum = at(r, c) + at(r, c + 1) + at(r + 1, c) + at(r + 1, c + 1);
    return sum / 4 > UNRELIABLE_ERROR_DEG;
  };
  const pushRect = (c0, c1, r0, r1) => {
    const west = lons[c0];
    const east = lons[c1 + 1];
    const south = lats[r0];
    const north = lats[r1 + 1];
    fills.push({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ]],
      },
    });
  };
  let open = [];
  for (let r = 0; r < rows; r++) {
    const runs = [];
    let c = 0;
    while (c < cols) {
      if (!cellBad(r, c)) {
        c++;
        continue;
      }
      const c0 = c;
      while (c < cols && cellBad(r, c)) c++;
      runs.push({ c0, c1: c - 1, r0: r });
    }
    const next = [];
    for (const run of runs) {
      const match = open.find((item) => item.c0 === run.c0 && item.c1 === run.c1);
      if (match) {
        match.r1 = r;
        next.push(match);
        open = open.filter((item) => item !== match);
      } else {
        next.push({ ...run, r1: r });
      }
    }
    for (const item of open) pushRect(item.c0, item.c1, item.r0, item.r1);
    open = next;
  }
  for (const item of open) pushRect(item.c0, item.c1, item.r0, item.r1);

  const points = new Map();
  const segments = [];
  const remember = (key, lon, lat) => {
    if (!points.has(key)) points.set(key, [lon, lat]);
    return key;
  };
  const crossH = (r, c) => {
    const e0 = at(r, c);
    const e1 = at(r, c + 1);
    if ((e0 > UNRELIABLE_ERROR_DEG) === (e1 > UNRELIABLE_ERROR_DEG)) return null;
    return remember(`h:${r}:${c}`, zoneLerp(lons[c], lons[c + 1], e0, e1), lats[r]);
  };
  const crossV = (r, c) => {
    const e0 = at(r, c);
    const e1 = at(r + 1, c);
    if ((e0 > UNRELIABLE_ERROR_DEG) === (e1 > UNRELIABLE_ERROR_DEG)) return null;
    return remember(`v:${r}:${c}`, lons[c], zoneLerp(lats[r], lats[r + 1], e0, e1));
  };
  const table = [
    [],
    [[3, 0]],
    [[0, 1]],
    [[3, 1]],
    [[1, 2]],
    [[3, 2], [0, 1]],
    [[0, 2]],
    [[3, 2]],
    [[2, 3]],
    [[2, 0]],
    [[0, 3], [1, 2]],
    [[2, 1]],
    [[1, 3]],
    [[1, 0]],
    [[0, 3]],
    [],
  ];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sw = at(r, c) > UNRELIABLE_ERROR_DEG;
      const se = at(r, c + 1) > UNRELIABLE_ERROR_DEG;
      const ne = at(r + 1, c + 1) > UNRELIABLE_ERROR_DEG;
      const nw = at(r + 1, c) > UNRELIABLE_ERROR_DEG;
      const idx = (sw ? 1 : 0) | (se ? 2 : 0) | (ne ? 4 : 0) | (nw ? 8 : 0);
      const edges = [crossH(r, c), crossV(r, c + 1), crossH(r + 1, c), crossV(r, c)];
      for (const [a, b] of table[idx]) {
        if (edges[a] && edges[b]) segments.push([edges[a], edges[b]]);
      }
    }
  }

  const bounds = [];
  const labelPoints = [];
  for (const keys of stitchContour(segments)) {
    const coords = keys.map((key) => points.get(key));
    const parts = [[]];
    for (const coord of coords) {
      const part = parts[parts.length - 1];
      if (part.length && Math.abs(coord[0] - part[part.length - 1][0]) > 180) parts.push([]);
      parts[parts.length - 1].push(coord);
    }
    for (const part of parts) {
      if (part.length < 2) continue;
      bounds.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: part },
      });
      for (let i = 0; i < part.length; i += 4) labelPoints.push(part[i]);
    }
  }

  zoneCache = {
    fill: { type: 'FeatureCollection', features: fills },
    boundary: { type: 'FeatureCollection', features: bounds },
    labelPoints,
  };
  return zoneCache;
}

/** Keep each longitude within 180° of the previous point, allowing values beyond ±180. */
export function unwrapLongitude(prevLon, lon) {
  let next = lon;
  while (next - prevLon > 180) next -= 360;
  while (next - prevLon < -180) next += 360;
  return next;
}

export function unwrapLine(coords) {
  if (!coords.length) return coords;
  const out = [[coords[0][0], coords[0][1]]];
  for (let i = 1; i < coords.length; i++) {
    out.push([unwrapLongitude(out[i - 1][0], coords[i][0]), coords[i][1]]);
  }
  return out;
}

function guardPolePoint(point, prev) {
  let lat = point.lat;
  let lon = point.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return prev ? { lat: prev.lat, lon: prev.lon } : { lat: 0, lon: 0 };
  }
  if (Math.abs(lat) >= POLE_LAT) {
    lat = Math.sign(lat || 1) * POLE_LAT;
    if (prev) lon = prev.lon;
  }
  return { lat, lon };
}

export function densifyRay(center, bearingDeg, lengthMiles, segments = RAY_SEGMENTS) {
  const lengthKm = milesToKm(lengthMiles);
  const raw = [];
  let prev = null;
  for (let i = 0; i <= segments; i++) {
    const p = guardPolePoint(
      destination(center.lat, center.lon, bearingDeg, (lengthKm * i) / segments),
      prev,
    );
    raw.push([p.lon, p.lat]);
    prev = p;
  }
  return unwrapLine(raw);
}

/**
 * Split a line where it crosses a pole. After the pole, longitude flips by about
 * 180°, which would otherwise draw a streak across a Mercator map.
 */
export function splitPolarCrossings(coords) {
  if (!coords.length) return [];
  const parts = [[]];
  for (const coord of coords) {
    const part = parts[parts.length - 1];
    if (part.length) {
      const prev = part[part.length - 1];
      const dLon = Math.abs(coord[0] - prev[0]);
      const nearPole = Math.abs(coord[1]) > 85 || Math.abs(prev[1]) > 85;
      if (dLon > 90 && nearPole) {
        const poleLat = prev[1] + coord[1] >= 0 ? POLE_LAT : -POLE_LAT;
        part.push([prev[0], poleLat]);
        parts.push([[coord[0], poleLat], coord]);
        continue;
      }
    }
    part.push(coord);
  }
  return parts.filter((part) => part.length > 1);
}

function lineGeometry(coords) {
  const parts = splitPolarCrossings(coords);
  if (parts.length <= 1) {
    return { type: 'LineString', coordinates: parts[0] || coords };
  }
  return { type: 'MultiLineString', coordinates: parts };
}

export function densifyGreatCircle(a, b, segments = REF_SEGMENTS) {
  const va = toVec(a.lat, a.lon);
  const vb = toVec(b.lat, b.lon);
  const omega = Math.acos(Math.max(-1, Math.min(1, dot(va, vb))));
  const coords = [];
  if (omega < 1e-12) {
    coords.push([a.lon, a.lat], [b.lon, b.lat]);
    return coords;
  }
  const so = Math.sin(omega);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const s0 = Math.sin((1 - t) * omega) / so;
    const s1 = Math.sin(t * omega) / so;
    const p = toLatLon([s0 * va[0] + s1 * vb[0], s0 * va[1] + s1 * vb[1], s0 * va[2] + s1 * vb[2]]);
    const guarded = guardPolePoint(p, coords.length ? { lat: coords[coords.length - 1][1], lon: coords[coords.length - 1][0] } : null);
    coords.push([guarded.lon, guarded.lat]);
  }
  return unwrapLine(coords);
}

export function rayColor(label) {
  return label % 20 === 0 ? '#FFFFFF' : 'rgb(230, 30, 30)';
}

export function buildFanGeoJSON(center, lengthMiles, bearing130, labelsForRays = RAY_LABELS) {
  const rays = [];
  const labels = [];
  for (const k of labelsForRays) {
    const bearing = rayBearing(k, bearing130);
    const coords = densifyRay(center, bearing, lengthMiles);
    const tip = coords[coords.length - 1];
    rays.push({
      type: 'Feature',
      properties: {
        k,
        color: rayColor(k),
        highlight: k === 130,
      },
      geometry: lineGeometry(coords),
    });
    labels.push({
      type: 'Feature',
      properties: { k, text: String(k), highlight: k === 130 },
      geometry: { type: 'Point', coordinates: tip },
    });
  }
  return {
    rays: { type: 'FeatureCollection', features: rays },
    labels: { type: 'FeatureCollection', features: labels },
  };
}

export function buildTraceGeoJSON(traces) {
  return {
    type: 'FeatureCollection',
    features: (traces || []).map((trace) => ({
      type: 'Feature',
      properties: { id: trace.id },
      geometry: lineGeometry(densifyGreatCircle(trace.start, trace.end)),
    })),
  };
}

export function buildReferenceGeoJSON() {
  return {
    line: {
      type: 'Feature',
      properties: {},
      geometry: lineGeometry(densifyGreatCircle(POINT_A, POINT_B)),
    },
    ends: {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { name: 'A' }, geometry: { type: 'Point', coordinates: [POINT_A.lon, POINT_A.lat] } },
        { type: 'Feature', properties: { name: 'B' }, geometry: { type: 'Point', coordinates: [POINT_B.lon, POINT_B.lat] } },
      ],
    },
  };
}
