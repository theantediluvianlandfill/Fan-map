import {
  POINT_A,
  POINT_B,
  UNRELIABLE_ERROR_DEG,
  buildUnreliableZoneGeoJSON,
  densifyGreatCircle,
  densifyRay,
  rayBearing,
  rayColor,
  unreliableZoneLabel,
  wrapLon,
} from './geo.js';

function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** KML color is aabbggrr. */
function kmlColor(css) {
  if (css === '#FFFFFF') return 'ffffffff';
  if (css === '#00FFFF') return 'ffffff00';
  if (typeof css === 'string' && /^#[0-9a-fA-F]{6}$/.test(css)) {
    const r = css.slice(1, 3);
    const g = css.slice(3, 5);
    const b = css.slice(5, 7);
    return `ff${b}${g}${r}`.toLowerCase();
  }
  if (css.startsWith('rgb')) {
    const m = css.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (m) {
      const r = Number(m[1]).toString(16).padStart(2, '0');
      const g = Number(m[2]).toString(16).padStart(2, '0');
      const b = Number(m[3]).toString(16).padStart(2, '0');
      return `ff${b}${g}${r}`;
    }
  }
  return 'ffffffff';
}

function wrapCoord([lon, lat]) {
  return [wrapLon(lon), lat];
}

function lineCoords(coords) {
  return coords.map((c) => {
    const [lon, lat] = wrapCoord(c);
    return `${lon.toFixed(7)},${lat.toFixed(7)},0`;
  }).join(' ');
}

/** Split a line where wrapped longitude jumps across the antimeridian. */
function splitAtAntimeridian(coords) {
  if (!coords.length) return [];
  const parts = [];
  let current = [wrapCoord(coords[0])];
  for (let i = 1; i < coords.length; i++) {
    const prev = current[current.length - 1];
    const next = wrapCoord(coords[i]);
    const nearPole = Math.abs(next[1]) > 85 || Math.abs(prev[1]) > 85;
    if (Math.abs(next[0] - prev[0]) > 180 || (nearPole && Math.abs(next[0] - prev[0]) > 90)) {
      if (current.length > 1) parts.push(current);
      current = [next];
    } else {
      current.push(next);
    }
  }
  if (current.length > 1) parts.push(current);
  return parts;
}

function polygonPlacemark(name, styleUrl, ring) {
  const closed = ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
    ? [...ring, ring[0]]
    : ring;
  return `
    <Placemark>
      <name>${xmlEscape(name)}</name>
      <styleUrl>#${styleUrl}</styleUrl>
      <Polygon>
        <tessellate>1</tessellate>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${lineCoords(closed)}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>`;
}

function unreliableZoneFolder() {
  const zone = buildUnreliableZoneGeoJSON();
  const parts = [];
  zone.fill.features.forEach((feature, index) => {
    parts.push(polygonPlacemark(`Unreliable fill ${index + 1}`, 'zoneFill', feature.geometry.coordinates[0]));
  });
  zone.boundary.features.forEach((feature, index) => {
    parts.push(linePlacemarks(`${UNRELIABLE_ERROR_DEG}° boundary ${index + 1}`, 'zoneLine', feature.geometry.coordinates));
  });
  const labelPoint = zone.labelPoints && zone.labelPoints[0];
  if (labelPoint) {
    parts.push(`
    <Placemark>
      <name>${xmlEscape(unreliableZoneLabel())}</name>
      <styleUrl>#hiddenIcon</styleUrl>
      <Point><coordinates>${labelPoint[0].toFixed(7)},${labelPoint[1].toFixed(7)},0</coordinates></Point>
    </Placemark>`);
  }
  return `
    <Folder>
      <name>Unreliable zone</name>
      ${parts.join('\n')}
    </Folder>`;
}

function linePlacemarks(name, styleUrl, coords) {
  return splitAtAntimeridian(coords)
    .map(
      (part) => `
    <Placemark>
      <name>${name}</name>
      <styleUrl>#${styleUrl}</styleUrl>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${lineCoords(part)}</coordinates>
      </LineString>
    </Placemark>`,
    )
    .join('\n');
}

export function buildKml({ center, lengthMiles, bearing140: bearing130, labels, mode, traces = [] }) {
  const styles = [];
  const placemarks = [];
  const modeName = mode === '360' ? '360°' : mode === 'down' ? 'Down' : 'Up';

  styles.push(`
    <Style id="ref">
      <LineStyle><color>ffffff00</color><width>1.5</width></LineStyle>
    </Style>
    <Style id="hiddenIcon">
      <IconStyle><scale>0</scale></IconStyle>
      <LabelStyle><scale>1.1</scale></LabelStyle>
    </Style>
    <Style id="zoneFill">
      <LineStyle><color>00000000</color><width>0</width></LineStyle>
      <PolyStyle><color>330000ff</color><fill>1</fill><outline>0</outline></PolyStyle>
    </Style>
    <Style id="zoneLine">
      <LineStyle><color>ff0000ff</color><width>2</width></LineStyle>
    </Style>`);

  for (const k of labels) {
    const color = rayColor(k);
    const width = 1;
    styles.push(`
    <Style id="ray${k}">
      <LineStyle><color>${kmlColor(color)}</color><width>${width}</width></LineStyle>
    </Style>`);
    const bearing = rayBearing(k, bearing130);
    const coords = densifyRay(center, bearing, lengthMiles);
    placemarks.push(linePlacemarks(String(k), `ray${k}`, coords));
    const tip = wrapCoord(coords[coords.length - 1]);
    placemarks.push(`
    <Placemark>
      <name>${k}</name>
      <styleUrl>#hiddenIcon</styleUrl>
      <Point>
        <coordinates>${tip[0].toFixed(7)},${tip[1].toFixed(7)},0</coordinates>
      </Point>
    </Placemark>`);
  }

  styles.push(`
    <Style id="trace">
      <LineStyle><color>${kmlColor('#FF4FD8')}</color><width>3</width></LineStyle>
    </Style>`);
  for (const trace of traces) {
    const name = trace.label || 'Trace';
    const coords = densifyGreatCircle(trace.start, trace.end);
    placemarks.push(linePlacemarks(xmlEscape(name), 'trace', coords));
  }

  const ref = densifyGreatCircle(POINT_A, POINT_B);
  placemarks.push(linePlacemarks('A-B', 'ref', ref));
  placemarks.push(`
    <Placemark>
      <name>A</name>
      <styleUrl>#hiddenIcon</styleUrl>
      <Point><coordinates>${POINT_A.lon},${POINT_A.lat},0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>B</name>
      <styleUrl>#hiddenIcon</styleUrl>
      <Point><coordinates>${POINT_B.lon},${POINT_B.lat},0</coordinates></Point>
    </Placemark>`);

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${xmlEscape(`Fan Map (${modeName})`)}</name>
    <description>${xmlEscape(`Fan mode: ${modeName}`)}</description>
    ${styles.join('\n')}
    ${unreliableZoneFolder()}
    ${placemarks.join('\n')}
  </Document>
</kml>
`;
}
