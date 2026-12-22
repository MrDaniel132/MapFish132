import type { ControlPoint, DepthLayer, SearchResult, Waypoint } from '../types';
import { WAYPOINT_META } from '../types';

const EARTH_RADIUS_M = 6_371_008.8;
const MAX_MERCATOR_LAT = 85.05112878;

export function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
  return EARTH_RADIUS_M * c;
}

export function bearingDegrees(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(rLat2);
  const x =
    Math.cos(rLat1) * Math.sin(rLat2) -
    Math.sin(rLat1) * Math.cos(rLat2) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

export function formatCoords(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(6)}° ${latDir}, ${Math.abs(lon).toFixed(6)}° ${lonDir}`;
}

export function formatDistance(meters: number): string {
  return meters < 1000
    ? `${Math.round(meters)} м`
    : `${(meters / 1000).toFixed(2)} км`;
}

export function latLonToMercator(lat: number, lon: number): [number, number] {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const x = (lon + 180) / 360;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return [x, y];
}

export function mercatorToLatLon(mx: number, my: number): [number, number] {
  const lon = mx * 360 - 180;
  const n = Math.PI * (1 - 2 * my);
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [
    Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)),
    Math.max(-180, Math.min(180, lon))
  ];
}

function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, idx) => [...row, rhs[idx]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];

    const div = a[col][col];
    for (let j = col; j <= n; j++) a[col][j] /= div;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j <= n; j++) {
        a[row][j] -= factor * a[col][j];
      }
    }
  }
  return a.map((row) => row[n]);
}

/**
 * Computes MapLibre ImageSource quad corners [TL, TR, BR, BL] in [lng, lat]
 * from 2 (similarity), 3 (affine), or 4 (projective homography) control points.
 */
export function computeImageQuadCorners(
  points: ControlPoint[]
): [[number, number], [number, number], [number, number], [number, number]] | null {
  if (points.length < 2) return null;

  const cornersUV: [number, number][] = [
    [0, 0], // Top-Left
    [1, 0], // Top-Right
    [1, 1], // Bottom-Right
    [0, 1]  // Bottom-Left
  ];

  const merc = points.slice(0, 4).map((p) => ({
    u: p.imageNormX,
    v: p.imageNormY,
    ...(() => {
      const [mx, my] = latLonToMercator(p.latitude, p.longitude);
      return { mx, my };
    })()
  }));

  let mapPoint: (u: number, v: number) => [number, number];

  if (merc.length === 2) {
    const [p1, p2] = merc;
    const du = p2.u - p1.u;
    const dv = p2.v - p1.v;
    const dx = p2.mx - p1.mx;
    const dy = p2.my - p1.my;
    const denom = du * du + dv * dv;
    if (denom < 1e-12) return null;

    const a = (dx * du + dy * dv) / denom;
    const b = (dy * du - dx * dv) / denom;
    mapPoint = (u, v) => [
      p1.mx + a * (u - p1.u) - b * (v - p1.v),
      p1.my + b * (u - p1.u) + a * (v - p1.v)
    ];
  } else if (merc.length === 3) {
    const M = merc.map((p) => [p.u, p.v, 1]);
    const coeffX = solveLinearSystem(M, merc.map((p) => p.mx));
    const coeffY = solveLinearSystem(M, merc.map((p) => p.my));
    if (!coeffX || !coeffY) return null;

    mapPoint = (u, v) => [
      coeffX[0] * u + coeffX[1] * v + coeffX[2],
      coeffY[0] * u + coeffY[1] * v + coeffY[2]
    ];
  } else {
    // 4-point projective homography
    const A: number[][] = [];
    const b: number[] = [];
    for (const p of merc) {
      A.push([p.u, p.v, 1, 0, 0, 0, -p.u * p.mx, -p.v * p.mx]);
      b.push(p.mx);
      A.push([0, 0, 0, p.u, p.v, 1, -p.u * p.my, -p.v * p.my]);
      b.push(p.my);
    }
    const h = solveLinearSystem(A, b);
    if (!h) return null;

    mapPoint = (u, v) => {
      const w = h[6] * u + h[7] * v + 1;
      const safeW = Math.abs(w) < 1e-9 ? 1e-9 : w;
      return [
        (h[0] * u + h[1] * v + h[2]) / safeW,
        (h[3] * u + h[4] * v + h[5]) / safeW
      ];
    };
  }

  const out = cornersUV.map(([u, v]) => {
    const [mx, my] = mapPoint(u, v);
    const [lat, lon] = mercatorToLatLon(mx, my);
    return [lon, lat] as [number, number];
  });

  return [out[0], out[1], out[2], out[3]];
}

export function validateCalibrationGeometry(points: ControlPoint[]): string | null {
  if (points.length < 2) {
    return 'Добавьте минимум 2 опорные точки (лучше 3–4 по разным краям водоёма).';
  }
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const imgDist = Math.hypot(
        points[i].imageNormX - points[j].imageNormX,
        points[i].imageNormY - points[j].imageNormY
      );
      const geoDist = distanceMeters(
        points[i].latitude,
        points[i].longitude,
        points[j].latitude,
        points[j].longitude
      );
      if (imgDist < 0.03) {
        return `Точки ${i + 1} и ${j + 1} слишком близко на схеме — разнесите их по разным краям.`;
      }
      if (geoDist < 15) {
        return `Точки ${i + 1} и ${j + 1} слишком близко на карте (< 15 м).`;
      }
    }
  }
  if (points.length >= 3) {
    const [p1, p2, p3] = points;
    const area2 = Math.abs(
      (p2.imageNormX - p1.imageNormX) * (p3.imageNormY - p1.imageNormY) -
        (p3.imageNormX - p1.imageNormX) * (p2.imageNormY - p1.imageNormY)
    );
    if (area2 < 0.005) {
      return 'Первые 3 точки лежат почти на одной прямой — выберите точку в стороне.';
    }
  }
  return null;
}

const COORD_REGEX =
  /^\s*([-+]?\d{1,2}(?:[.,]\d+)?)\s*°?\s*([NSns])?\s*[,;\s]+\s*([-+]?\d{1,3}(?:[.,]\d+)?)\s*°?\s*([EWew])?\s*$/;

export function parseCoordinates(raw: string): [number, number] | null {
  const match = COORD_REGEX.exec(raw.trim());
  if (!match) return null;
  let lat = Number.parseFloat(match[1].replace(',', '.'));
  let lon = Number.parseFloat(match[3].replace(',', '.'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (match[2]?.toUpperCase() === 'S') lat = -Math.abs(lat);
  if (match[4]?.toUpperCase() === 'W') lon = -Math.abs(lon);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return [lat, lon];
}

export function getLayerBoundsAndCenter(layer: DepthLayer): {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  latitude: number;
  longitude: number;
  zoom: number;
} | null {
  if (layer.controlPoints.length < 2) return null;
  const lats = layer.controlPoints.map((c) => c.latitude);
  const lons = layer.controlPoints.map((c) => c.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const span = Math.max(maxLat - minLat, (maxLon - minLon) * 0.6);
  const zoom = span < 0.045 ? 13.8 : span < 0.12 ? 12.6 : 11.4;
  return {
    minLat,
    maxLat,
    minLon,
    maxLon,
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    zoom
  };
}

export function searchLocalItems(
  query: string,
  layers: DepthLayer[],
  waypoints: Waypoint[]
): SearchResult[] {
  const q = query.trim().toLowerCase();
  const results: SearchResult[] = [];

  const coords = parseCoordinates(query);
  if (coords) {
    results.push({
      title: formatCoords(coords[0], coords[1]),
      subtitle: 'Прямой переход по координатам',
      latitude: coords[0],
      longitude: coords[1],
      zoom: 15.5,
      badge: 'GPS'
    });
  }

  if (!q) return results;

  for (const layer of layers) {
    const info = getLayerBoundsAndCenter(layer);
    if (info && layer.name.toLowerCase().includes(q)) {
      results.push({
        title: layer.name,
        subtitle: `Ваша карта глубин (${layer.controlPoints.length} т.)`,
        latitude: info.latitude,
        longitude: info.longitude,
        zoom: info.zoom,
        badge: 'ГЛУБИНЫ'
      });
    }
  }

  for (const wp of waypoints) {
    const label = WAYPOINT_META[wp.category].label;
    if (
      wp.name.toLowerCase().includes(q) ||
      label.toLowerCase().includes(q) ||
      wp.note.toLowerCase().includes(q)
    ) {
      const depthPart = wp.depthMeters != null ? ` • ${wp.depthMeters} м` : '';
      results.push({
        title: wp.name,
        subtitle: `${label}${depthPart} • ${formatCoords(wp.latitude, wp.longitude)}`,
        latitude: wp.latitude,
        longitude: wp.longitude,
        zoom: 16,
        badge: 'ТОЧКА'
      });
    }
  }

  return results;
}
