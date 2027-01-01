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

/** Absolute compass bearing stored on a dropped line, or the fan-relative heading for older saves. */
export function droppedLineBearing(line, bearing130) {
  const stored = Number(line?.bearing);
  if (Number.isFinite(stored)) return wrapBearing(stored);
  return rayBearing(line?.heading, bearing130);
}

/** Dropped line along an absolute map bearing, both ways from center. */
export function droppedLineCoords(center, bearing, lengthMiles) {
  const half = Math.max(0.05, Number(lengthMiles) || 0) / 2;
  const heading = wrapBearing(bearing);
  const back = densifyRay(center, wrapBearing(heading + 180), half);
  const forward = densifyRay(center, heading, half);
  const coords = back.slice().reverse();
  for (let i = 1; i < forward.length; i++) coords.push(forward[i]);
  return unwrapLine(coords);
}

export function droppedLineEnds(center, bearing, lengthMiles) {
  const halfKm = milesToKm(Math.max(0.05, Number(lengthMiles) || 0) / 2);
  const heading = wrapBearing(bearing);
  return {
    a: destination(center.lat, center.lon, heading, halfKm),
    b: destination(center.lat, center.lon, wrapBearing(heading + 180), halfKm),
    bearing: heading,
  };
}

export function buildDroppedLineGeoJSON(lines, bearing130) {
  return {
    type: 'FeatureCollection',
    features: (lines || [])
      .filter((line) => line && !line.hidden)
      .map((line) => ({
        type: 'Feature',
        properties: {
          id: line.id,
          color: line.color || '#ff4fd8',
          width: Number(line.width) || 3,
        },
        geometry: lineGeometry(
          droppedLineCoords(
            { lat: line.lat, lon: line.lon },
            droppedLineBearing(line, bearing130),
            line.lengthMiles,
          ),
        ),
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
