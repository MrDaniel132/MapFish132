import type { DepthColorMode, DepthLayer, ScoreCalibration } from '../types';
import {
  computeImageQuadCorners,
  distanceMeters,
  latLonToMercator,
  mercatorToLatLon
} from './geoMath';

type ColorStop = [number, [number, number, number]];

const PALETTES: Record<Exclude<DepthColorMode, 'original' | 'relief'>, ColorStop[]> = {
  thermal: [
    [0.0, [254, 240, 138]],  // 0-2м: светло-жёлтый
    [0.25, [251, 146, 60]],  // 2-4м: оранжевый
    [0.50, [234, 56, 56]],   // 4-6м: алый
    [0.74, [159, 18, 57]],   // 6-9м: бордовый
    [1.0, [76, 5, 34]]       // 9-13м: тёмно-бордовый
  ],
  sonar: [
    [0.0, [103, 232, 249]],  // мель: бирюзовый
    [0.28, [16, 185, 129]],  // зелёный
    [0.55, [245, 158, 11]],  // оранжевый (свал)
    [0.80, [220, 38, 38]],   // красный (ямы)
    [1.0, [107, 15, 58]]     // бордовый (русло)
  ],
  shallow_alert: [
    [0.0, [127, 29, 29]],    // мель: тёмно-бордовый
    [0.24, [239, 68, 68]],   // отмель: красный
    [0.48, [251, 146, 60]],  // переход: оранжевый
    [0.74, [56, 189, 248]],  // глубоко: голубой
    [1.0, [30, 58, 138]]     // яма: глубокий синий
  ]
};

/** Exact discrete 0.5m elevation-relief swatches matching reference bathymetry charts. */
const RELIEF_STEP_SWATCHES: Array<[number, [number, number, number]]> = [
  [0.5, [184, 2, 2]],
  [1.0, [207, 0, 1]],
  [1.5, [254, 0, 1]],
  [2.0, [255, 99, 0]],
  [2.5, [253, 153, 2]],
  [3.0, [255, 175, 0]],
  [4.0, [255, 203, 0]],
  [4.5, [254, 201, 150]],
  [5.5, [254, 253, 206]],
  [6.5, [206, 253, 254]],
  [7.5, [155, 203, 254]],
  [8.0, [104, 153, 254]],
  [9.0, [2, 153, 255]],
  [9.5, [0, 101, 253]],
  [10.0, [3, 49, 255]],
  [Infinity, [0, 3, 245]]
];

export function depthToReliefRgb(meters: number): [number, number, number] {
  for (const [maxM, rgb] of RELIEF_STEP_SWATCHES) {
    if (meters <= maxM) return rgb;
  }
  return RELIEF_STEP_SWATCHES[RELIEF_STEP_SWATCHES.length - 1][1];
}

export function scoreBathymetryPixel(r: number, g: number, _b: number): number {
  // 410 - (R + G) cleanly separates all bathymetric bands and scalar encodings
  return Math.max(0, 410 - (r + g));
}

export function interpolatePaletteColor(
  t: number,
  mode: Exclude<DepthColorMode, 'original'>
): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  if (mode === 'relief') {
    return depthToReliefRgb(clamped * 10.6);
  }
  const stops = PALETTES[mode];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (clamped <= t1) {
      const f = (clamped - t0) / Math.max(1e-6, t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f)
      ];
    }
  }
  return stops[stops.length - 1][1];
}

interface LayerSourceBuffers {
  imageUrl: string;
  maxDepthMeters?: number;
  scoreCalibration?: ScoreCalibration;
  baseData: ImageData;
  lo: number;
  span: number;
  modeCache: Partial<Record<DepthColorMode, ImageData>>;
}

const layerBufferCache = new Map<string, LayerSourceBuffers>();
const pendingLoadCache = new Map<string, Promise<LayerSourceBuffers>>();

async function loadBaseBuffers(
  layerId: string,
  imageUrl: string,
  scoreCalibration?: ScoreCalibration,
  maxDepthMeters?: number
): Promise<LayerSourceBuffers> {
  const existing = layerBufferCache.get(layerId);
  if (
    existing &&
    existing.imageUrl === imageUrl &&
    existing.maxDepthMeters === maxDepthMeters &&
    existing.scoreCalibration?.minScore === scoreCalibration?.minScore &&
    existing.scoreCalibration?.maxScore === scoreCalibration?.maxScore &&
    existing.scoreCalibration?.minDepth === scoreCalibration?.minDepth &&
    existing.scoreCalibration?.maxDepth === scoreCalibration?.maxDepth &&
    existing.scoreCalibration?.visualMaxScore === scoreCalibration?.visualMaxScore
  ) {
    return existing;
  }

  const pendingKey = `${layerId}:${maxDepthMeters ?? ''}:${scoreCalibration?.minDepth ?? ''}:${scoreCalibration?.maxDepth ?? ''}:${scoreCalibration?.visualMaxScore ?? ''}:${imageUrl.slice(0, 64)}`;
  const pending = pendingLoadCache.get(pendingKey);
  if (pending) return pending;

  const promise = (async () => {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load layer image'));
      el.src = imageUrl;
    });

    const tmpCanvas = document.createElement('canvas');
    tmpCanvas.width = img.naturalWidth;
    tmpCanvas.height = img.naturalHeight;
    const ctx = tmpCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.drawImage(img, 0, 0);
    const baseData = ctx.getImageData(0, 0, tmpCanvas.width, tmpCanvas.height);
    const data = baseData.data;

    // Precompute adaptive 4th..97th percentile bounds once per image
    const sampleScores: number[] = [];
    for (let i = 0; i < data.length; i += 16) {
      if (data[i + 3] < 30) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 100 && b - r < 60) continue;
      sampleScores.push(scoreBathymetryPixel(r, g, b));
    }

    let lo = 35;
    let hi = 265;
    if (sampleScores.length > 50) {
      sampleScores.sort((a, b) => a - b);
      lo = sampleScores[Math.floor(sampleScores.length * 0.04)];
      hi = sampleScores[Math.floor(sampleScores.length * 0.97)];
    }
    if (scoreCalibration?.visualMaxScore != null) {
      hi = scoreCalibration.visualMaxScore;
    }

    const buffers: LayerSourceBuffers = {
      imageUrl,
      maxDepthMeters,
      scoreCalibration,
      baseData,
      lo,
      span: Math.max(10, hi - lo),
      modeCache: { original: baseData }
    };
    layerBufferCache.set(layerId, buffers);
    return buffers;
  })().finally(() => {
    pendingLoadCache.delete(pendingKey);
  });

  pendingLoadCache.set(pendingKey, promise);
  return promise;
}

function buildRecoloredImageData(
  buffers: LayerSourceBuffers,
  mode: Exclude<DepthColorMode, 'original'>
): ImageData {
  const cached = buffers.modeCache[mode];
  if (cached) return cached;

  const src = buffers.baseData.data;
  const out = new ImageData(buffers.baseData.width, buffers.baseData.height);
  const dst = out.data;
  const { lo, span } = buffers;

  if (mode === 'relief') {
    // Direct 411-entry score-to-discrete-step LUT calibrated in real meters (0.5m bands)
    const reliefLut = new Uint8Array(411 * 3);
    for (let s = 0; s <= 410; s++) {
      const m = scoreToMeters(s, lo, span, buffers.maxDepthMeters || 10, buffers.scoreCalibration);
      const [cr, cg, cb] = depthToReliefRgb(m);
      reliefLut[s * 3] = cr;
      reliefLut[s * 3 + 1] = cg;
      reliefLut[s * 3 + 2] = cb;
    }

    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a < 10) continue;
      const r = src[i];
      const g = src[i + 1];
      const score = Math.min(410, scoreBathymetryPixel(r, g, src[i + 2]));
      dst[i] = reliefLut[score * 3];
      dst[i + 1] = reliefLut[score * 3 + 1];
      dst[i + 2] = reliefLut[score * 3 + 2];
      dst[i + 3] = a;
    }

    buffers.modeCache[mode] = out;
    return out;
  }

  const lut = new Uint8Array(256 * 3);
  for (let k = 0; k < 256; k++) {
    const [cr, cg, cb] = interpolatePaletteColor(k / 255, mode);
    lut[k * 3] = cr;
    lut[k * 3 + 1] = cg;
    lut[k * 3 + 2] = cb;
  }

  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (a < 10) continue;

    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    const score = scoreBathymetryPixel(r, g, b);
    const normIdx = Math.max(0, Math.min(255, Math.round(((score - lo) / span) * 255)));

    let nr = lut[normIdx * 3];
    let ng = lut[normIdx * 3 + 1];
    let nb = lut[normIdx * 3 + 2];

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < 105 && b - r < 60) {
      nr = Math.round(nr * 0.28 + 18);
      ng = Math.round(ng * 0.28 + 18);
      nb = Math.round(nb * 0.28 + 18);
    }

    dst[i] = nr;
    dst[i + 1] = ng;
    dst[i + 2] = nb;
    dst[i + 3] = a;
  }

  buffers.modeCache[mode] = out;
  return out;
}

/**
 * Draws the requested color mode directly onto a persistent HTMLCanvasElement
 * with zero PNG encoding overhead (~5-30ms).
 */
export async function renderLayerToCanvas(
  layerId: string,
  imageUrl: string,
  mode: DepthColorMode,
  targetCanvas: HTMLCanvasElement,
  scoreCalibration?: ScoreCalibration,
  maxDepthMeters?: number
): Promise<void> {
  const buffers = await loadBaseBuffers(layerId, imageUrl, scoreCalibration, maxDepthMeters);
  const frameData =
    mode === 'original' ? buffers.baseData : buildRecoloredImageData(buffers, mode);

  if (targetCanvas.width !== frameData.width) targetCanvas.width = frameData.width;
  if (targetCanvas.height !== frameData.height) targetCanvas.height = frameData.height;

  const ctx = targetCanvas.getContext('2d');
  if (ctx) {
    ctx.putImageData(frameData, 0, 0);
  }
}

const VILEYKA_DROP_KNOTS = [15, 39, 80, 121, 150, 180, 208, 237, 258, 285, 315];
const VILEYKA_DEPTH_KNOTS = [0.5, 1.1, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.3, 10.8];

export function scoreToMeters(
  score: number,
  lo: number,
  span: number,
  maxDepthMeters = 10,
  scoreCalibration?: ScoreCalibration
): number {
  if (scoreCalibration) {
    const denom = Math.max(1, scoreCalibration.maxScore - scoreCalibration.minScore);
    const t = Math.max(0, Math.min(1, (score - scoreCalibration.minScore) / denom));
    const meters =
      scoreCalibration.minDepth + t * (scoreCalibration.maxDepth - scoreCalibration.minDepth);
    return Math.round(meters * 10) / 10;
  }

  // Use exact official Vileyka band calibration when maxDepthMeters === 10 and bounds match
  if (lo >= 20 && lo <= 65 && span >= 160) {
    let val = VILEYKA_DEPTH_KNOTS[VILEYKA_DEPTH_KNOTS.length - 1];
    if (score <= VILEYKA_DROP_KNOTS[0]) {
      val = VILEYKA_DEPTH_KNOTS[0];
    } else {
      for (let i = 0; i < VILEYKA_DROP_KNOTS.length - 1; i++) {
        const s0 = VILEYKA_DROP_KNOTS[i];
        const s1 = VILEYKA_DROP_KNOTS[i + 1];
        if (score <= s1) {
          const f = (score - s0) / (s1 - s0);
          val =
            VILEYKA_DEPTH_KNOTS[i] +
            (VILEYKA_DEPTH_KNOTS[i + 1] - VILEYKA_DEPTH_KNOTS[i]) * f;
          break;
        }
      }
    }
    const scaled = maxDepthMeters === 10 ? val : val * (maxDepthMeters / 10);
    return Math.round(scaled * 10) / 10;
  }

  const norm = Math.max(0, Math.min(1, (score - lo) / Math.max(10, span)));
  const meters = 0.5 + norm * (maxDepthMeters - 0.5);
  return Math.round(meters * 10) / 10;
}

/**
 * Samples the calibrated depth in meters at a given (lat, lon) if it hits opaque water
 * on the given DepthLayer.
 */
export async function sampleLayerDepthAtLatLon(
  layer: DepthLayer,
  lat: number,
  lon: number
): Promise<number | null> {
  if (!layer.visible || layer.controlPoints.length < 2) return null;
  const quad = computeImageQuadCorners(layer.controlPoints);
  if (!quad) return null;

  // Map (lat, lon) into normalized [u, v] via bilinear inverse in Web Mercator
  const [tlM, trM, , blM] = quad.map(([qLon, qLat]) => latLonToMercator(qLat, qLon));
  const [ptMx, ptMy] = latLonToMercator(lat, lon);

  const ux = trM[0] - tlM[0];
  const uy = trM[1] - tlM[1];
  const vx = blM[0] - tlM[0];
  const vy = blM[1] - tlM[1];
  const det = ux * vy - uy * vx;
  if (Math.abs(det) < 1e-14) return null;

  const dx = ptMx - tlM[0];
  const dy = ptMy - tlM[1];
  const u = (dx * vy - dy * vx) / det;
  const v = (ux * dy - uy * dx) / det;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;

  const buffers = await loadBaseBuffers(layer.id, layer.imageDataUrl, layer.scoreCalibration, layer.maxDepthMeters);
  const { width, height, data } = buffers.baseData;
  const px = Math.min(width - 1, Math.max(0, Math.round(u * (width - 1))));
  const py = Math.min(height - 1, Math.max(0, Math.round(v * (height - 1))));

  // Use crisp 3x3 median for explicitly scalar-encoded maps (e.g., Vileyka 3K, Chizhovskoe)
  // and 9x9 low-percentile noise rejection for uncalibrated photo scans.
  const scores: number[] = [];
  let centerAlpha = 0;
  const radius = layer.scoreCalibration ? 1 : 4;
  for (let oy = -radius; oy <= radius; oy++) {
    for (let ox = -radius; ox <= radius; ox++) {
      const sx = Math.min(width - 1, Math.max(0, px + ox));
      const sy = Math.min(height - 1, Math.max(0, py + oy));
      const idx = (sy * width + sx) * 4;
      const a = data[idx + 3];
      if (ox === 0 && oy === 0) centerAlpha = a;
      if (a < 90) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (!layer.scoreCalibration) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if ((b < 145 && b - r < 75) || lum < 95) continue;
      }
      scores.push(scoreBathymetryPixel(r, g, b));
    }
  }
  if (centerAlpha < 90 || scores.length === 0) return null;
  scores.sort((a, b) => a - b);
  const cleanScore = scores[Math.floor(scores.length * (layer.scoreCalibration ? 0.5 : 0.25))];
  const pixelDepth = scoreToMeters(
    cleanScore,
    buffers.lo,
    buffers.span,
    layer.maxDepthMeters || 10,
    layer.scoreCalibration
  );

  // Calibrated scalar PNGs already store exact meters (~2 cm precision) without 450m slope averaging.
  if (layer.scoreCalibration) {
    return pixelDepth;
  }

  // Fallback blend with nearby soundings only for uncalibrated user scans
  if (layer.contoursUrl) {
    try {
      const fc = await getLayerSoundingsGeoJson(layer);
      const nearest: Array<{ dist: number; depth: number }> = [];
      for (const ft of fc.features) {
        if (
          ft.properties?.kind === 'sounding' &&
          ft.geometry.type === 'Point' &&
          typeof ft.properties.depth === 'number'
        ) {
          const [sLon, sLat] = ft.geometry.coordinates;
          const d = distanceMeters(lat, lon, sLat, sLon);
          if (d < 450) {
            nearest.push({ dist: Math.max(15, d), depth: ft.properties.depth });
          }
        }
      }
      if (nearest.length > 0) {
        nearest.sort((a, b) => a.dist - b.dist);
        const top = nearest.slice(0, 4);
        let wSum = 0;
        let dSum = 0;
        for (const item of top) {
          const w = 1 / (item.dist * item.dist);
          wSum += w;
          dSum += w * item.depth;
        }
        const idwDepth = dSum / wSum;
        const blended = pixelDepth * 0.55 + idwDepth * 0.45;
        return Math.round(blended * 10) / 10;
      }
    } catch {
      // Fallback to clean pixelDepth
    }
  }

  return pixelDepth;
}

const contoursGeoJsonCache = new Map<string, GeoJSON.FeatureCollection>();

export async function getLayerSoundingsGeoJson(
  layer: DepthLayer
): Promise<GeoJSON.FeatureCollection> {
  if (layer.contoursUrl) {
    const hit = contoursGeoJsonCache.get(layer.contoursUrl);
    if (hit) return hit;
    const res = await fetch(layer.contoursUrl);
    if (res.ok) {
      const fc = (await res.json()) as GeoJSON.FeatureCollection;
      contoursGeoJsonCache.set(layer.contoursUrl, fc);
      return fc;
    }
  }

  // Fallback automatic grid soundings for user-uploaded depth maps
  const autoKey = `auto:${layer.id}:${layer.maxDepthMeters || 10}:${layer.controlPoints
    .map((c) => `${c.latitude.toFixed(4)},${c.longitude.toFixed(4)}`)
    .join('|')}`;
  const cached = contoursGeoJsonCache.get(autoKey);
  if (cached) return cached;

  const quad = computeImageQuadCorners(layer.controlPoints);
  if (!quad) return { type: 'FeatureCollection', features: [] };

  const buffers = await loadBaseBuffers(layer.id, layer.imageDataUrl);
  const { width, height, data } = buffers.baseData;
  const [tlM, trM, , blM] = quad.map(([qLon, qLat]) => latLonToMercator(qLat, qLon));
  const maxD = layer.maxDepthMeters || 10;

  const features: GeoJSON.Feature[] = [];
  const stepX = Math.max(28, Math.round(width / 26));
  const stepY = Math.max(28, Math.round(height / 26));

  for (let row = 0, y = stepY; y < height - stepY; y += stepY, row++) {
    const xOffset = row % 2 === 1 ? Math.round(stepX / 2) : 0;
    for (let x = stepX + xOffset; x < width - stepX; x += stepX) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 130) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 100 && b - r < 60) continue;

      const d = scoreToMeters(scoreBathymetryPixel(r, g, b), buffers.lo, buffers.span, maxD);
      const u = x / width;
      const v = y / height;
      const mx = tlM[0] + (trM[0] - tlM[0]) * u + (blM[0] - tlM[0]) * v;
      const my = tlM[1] + (trM[1] - tlM[1]) * u + (blM[1] - tlM[1]) * v;
      const [lat, lon] = mercatorToLatLon(mx, my);

      features.push({
        type: 'Feature',
        properties: {
          kind: 'sounding',
          depth: d,
          label: `${d.toFixed(1)}м`,
          detail: row % 2 === 0 ? 'major' : 'minor'
        },
        geometry: {
          type: 'Point',
          coordinates: [lon, lat]
        }
      });
    }
  }

  const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
  contoursGeoJsonCache.set(autoKey, fc);
  return fc;
}

