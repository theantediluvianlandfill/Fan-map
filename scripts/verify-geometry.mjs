import {
  DEFAULT_140_BEARING,
  DEFAULT_CENTER,
  POINT_A,
  POINT_B,
  THETA,
  abBearingTowardB,
  bearingDegrees,
  destination,
  distanceMiles,
  distanceToABMiles,
  densifyRay,
  unwrapLine,
  splitPolarCrossings,
  greatCircleMidpoint,
  UNRELIABLE_ERROR_DEG,
  buildUnreliableZoneGeoJSON,
  inUnreliableZone,
  lockErrorDeg,
  locked140Bearing,
  milesToKm,
  rayBearing,
  unreliableZoneLabel,
} from '../src/geo.js';

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exitCode = 1;
  } else {
    console.log('OK:', msg);
  }
}

const mid = greatCircleMidpoint();
console.log('Computed midpoint:', mid.lat.toFixed(9), mid.lon.toFixed(9));
assert(Math.abs(mid.lat - 40.628332) < 1e-6, 'midpoint lat matches 40.628332');
assert(Math.abs(mid.lon - -28.053715) < 1e-6, 'midpoint lon matches -28.053715');
assert(Math.abs(DEFAULT_CENTER.lat - mid.lat) < 1e-12, 'default center is the true midpoint');

assert(Math.abs(THETA - 103.64) < 1e-12, 'theta = 233.64 - 130');
assert(Math.abs(rayBearing(130, DEFAULT_140_BEARING) - 233.64) < 1e-12, '130 ray bearing is 233.64');
assert(Math.abs(locked140Bearing(mid, 'fixed', false) - 233.64) < 1e-12, 'fixed lock keeps 233.64');
assert(Math.abs(locked140Bearing(mid, 'fixed', true) - 53.64) < 1e-12, 'flip points 130 ray at 53.64');

const mb = bearingDegrees(mid, POINT_B);
const ma = bearingDegrees(mid, POINT_A);
console.log('Bearing midpoint → B:', mb.toFixed(6));
console.log('Bearing midpoint → A:', ma.toFixed(6));
console.log('Local A-B bearing at midpoint:', abBearingTowardB(mid).toFixed(6));
assert(Math.abs(mb - 233.64) < 0.01, 'midpoint-to-B bearing is about 233.64');
assert(Math.abs(ma - 53.64) < 0.01, 'midpoint-to-A bearing is about 53.64');

const distMB = distanceMiles(mid, POINT_B);
console.log('Distance midpoint → B (mi):', distMB.toFixed(6));

const samples = [];
let maxXt = 0;
for (let i = 0; i <= 32; i++) {
  const distMi = (distMB * i) / 32;
  const pt = destination(mid.lat, mid.lon, 233.64, milesToKm(distMi));
  const xt = distanceToABMiles(pt);
  maxXt = Math.max(maxXt, xt);
  samples.push({ i, distMi, lat: pt.lat, lon: pt.lon, xt });
}

console.log('\n130 ray vs A-B great circle, midpoint to B:');
for (const s of samples.filter((_, idx) => idx % 8 === 0)) {
  console.log(
    `  ${s.distMi.toFixed(3)} mi  ${s.lat.toFixed(6)}, ${s.lon.toFixed(6)}  cross-track ${s.xt.toFixed(6)} mi`,
  );
}
console.log('Max cross-track (mi):', maxXt.toFixed(6));
assert(maxXt <= 0.05, `130 ray stays within 0.05 mi of A-B between midpoint and B (max ${maxXt.toFixed(6)} mi)`);

const ray = densifyRay(mid, 233.64, distMB);
assert(ray.length === 129, 'ray densified to 128 segments (129 points)');

const crossed = unwrapLine([
  [179.2, -10],
  [-179.4, -10.2],
  [-178.8, -10.4],
]);
assert(crossed[1][0] > 180, 'antimeridian unwrap keeps successive longitudes continuous');
assert(Math.abs(crossed[1][0] - crossed[0][0]) < 180, 'unwrapped step stays under 180 degrees');

const polar = densifyRay({ lat: 80, lon: 175 }, 0, 800);
assert(polar.every((p) => Math.abs(p[1]) < 90), 'polar ray stays off the pole');
const polarParts = splitPolarCrossings(polar);
assert(polarParts.length >= 2, 'ray over the pole is split into separate parts');
let maxStep = 0;
for (const part of polarParts) {
  for (let i = 1; i < part.length; i++) {
    maxStep = Math.max(maxStep, Math.abs(part[i][0] - part[i - 1][0]));
  }
}
assert(maxStep < 90, `split polar ray longitudes stay continuous (max step ${maxStep.toFixed(3)})`);

const parallel = locked140Bearing(mid, 'parallel', false);
console.log('Parallel-mode 130 bearing at midpoint:', parallel.toFixed(6));
assert(Math.abs(parallel - mb) < 0.05, 'parallel mode at midpoint matches A-B direction');

assert(UNRELIABLE_ERROR_DEG === 1, 'unreliable threshold is 1 degree');
assert(lockErrorDeg(mid) < 1e-6, 'lock error on the A-B line is 0');
const lineBrg = abBearingTowardB(mid);
const errAt = (mi) => lockErrorDeg(destination(mid.lat, mid.lon, lineBrg + 90, milesToKm(mi)));
assert(errAt(100) <= 0.85, `100 mi off the line stays near 0.8° (${errAt(100).toFixed(3)})`);
assert(Math.abs(errAt(250) - 2) < 0.35, `250 mi off the line is about 2° (${errAt(250).toFixed(3)})`);
assert(Math.abs(errAt(500) - 4) < 0.6, `500 mi off the line is about 4° (${errAt(500).toFixed(3)})`);
assert(Math.abs(errAt(1000) - 10) < 1.2, `1000 mi off the line is about 10° (${errAt(1000).toFixed(3)})`);
assert(!inUnreliableZone(mid), 'midpoint is outside the unreliable zone');
assert(inUnreliableZone(destination(mid.lat, mid.lon, lineBrg + 90, milesToKm(250))), '250 mi off the line is unreliable');
assert(unreliableZoneLabel().includes('1°'), 'zone label names the 1° threshold');
const zone = buildUnreliableZoneGeoJSON();
assert(zone.fill.features.length > 0, 'unreliable fill has polygons');
assert(zone.boundary.features.length > 0, 'unreliable contour has lines');
const sample = zone.labelPoints[Math.floor(zone.labelPoints.length / 2)];
const sampleErr = lockErrorDeg({ lat: sample[1], lon: sample[0] });
assert(Math.abs(sampleErr - 1) < 0.15, `contour sample is near 1° (${sampleErr.toFixed(3)})`);

if (process.exitCode) {
  console.error('\nGeometry verification failed');
  process.exit(1);
}
console.log('\nGeometry verification passed');
