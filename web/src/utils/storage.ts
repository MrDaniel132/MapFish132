import type { AppSettings, DepthLayer, Waypoint } from '../types';

const DB_NAME = 'mapfish_by_db';
const DB_VERSION = 1;
const STORE_KV = 'kv';

const KEY_LAYERS = 'depth_layers';
const KEY_WAYPOINTS = 'waypoints';
const KEY_SETTINGS = 'settings';
const KEY_VILEYKA_SEEDED = 'vileyka_seeded_v1';
const KEY_CHIZHOVKA_SEEDED = 'chizhovka_seeded_v1';
const KEY_HYBRID_MIGRATED = 'hybrid_default_v1';

export function getDefaultChizhovkaLayer(): DepthLayer {
  return {
    id: 'builtin-chizhovka-1',
    name: 'Чижовское вдхр. (Минск)',
    imageDataUrl: '/maps/chizhovka.png?v=1',
    imageWidth: 2048,
    imageHeight: 1825,
    opacity: 0.84,
    visible: true,
    colorMode: 'thermal',
    maxDepthMeters: 5,
    contoursUrl: '/maps/chizhovka-contours.json?v=1',
    scoreCalibration: {
      minScore: 18,
      maxScore: 298,
      minDepth: 0.3,
      maxDepth: 4.7,
      visualMaxScore: 235
    },
    controlPoints: [
      { id: 'c-nw', imageNormX: 0, imageNormY: 0, latitude: 53.8562, longitude: 27.5998 },
      { id: 'c-ne', imageNormX: 1, imageNormY: 0, latitude: 53.8562, longitude: 27.6348 },
      { id: 'c-se', imageNormX: 1, imageNormY: 1, latitude: 53.8378, longitude: 27.6348 },
      { id: 'c-sw', imageNormX: 0, imageNormY: 1, latitude: 53.8378, longitude: 27.5998 }
    ],
    createdAt: 1734710000000
  };
}

export function getDefaultVileykaLayer(): DepthLayer {
  return {
    id: 'builtin-vileyka-1',
    name: 'Вилейское вдхр. (Garmin Эхолот 0.5 м)',
    imageDataUrl: '/maps/vileyka.png?v=7',
    imageWidth: 4096,
    imageHeight: 3292,
    opacity: 0.94,
    visible: true,
    colorMode: 'sonar',
    maxDepthMeters: 10.6,
    contoursUrl: '/maps/vileyka-contours.json?v=7',
    scoreCalibration: {
      minScore: 15,
      maxScore: 305,
      minDepth: 0.2,
      maxDepth: 10.6,
      visualMaxScore: 305
    },
    controlPoints: [
      { id: 'v-nw', imageNormX: 0, imageNormY: 0, latitude: 54.5596866, longitude: 26.9625589 },
      { id: 'v-ne', imageNormX: 1, imageNormY: 0, latitude: 54.5596866, longitude: 27.3107837 },
      { id: 'v-se', imageNormX: 1, imageNormY: 1, latitude: 54.3970471, longitude: 27.3107837 },
      { id: 'v-sw', imageNormX: 0, imageNormY: 1, latitude: 54.3970471, longitude: 26.9625589 }
    ],
    createdAt: 1734700000000
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  baseMapType: 'hybrid',
  gpsSmoothing: true,
  keepScreenOn: true,
  showAccuracyCircle: true,
  showWaypointLabels: true,
  showDepthLabels: true
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve(req.result !== undefined ? (req.result as T) : fallback);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return fallback;
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    const req = tx.objectStore(STORE_KV).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export const loadLayers = async (): Promise<DepthLayer[]> => {
  const existing = await idbGet<DepthLayer[]>(KEY_LAYERS, []);
  const seeded = await idbGet<boolean>(KEY_VILEYKA_SEEDED, false);
  const chizhovkaSeeded = await idbGet<boolean>(KEY_CHIZHOVKA_SEEDED, false);

  let current = [...existing];
  let changed = false;

  if (!seeded && !current.some((l) => l.id === 'builtin-vileyka-1')) {
    current = [getDefaultVileykaLayer(), ...current];
    await idbSet(KEY_VILEYKA_SEEDED, true);
    changed = true;
  }

  if (!chizhovkaSeeded && !current.some((l) => l.id === 'builtin-chizhovka-1')) {
    current = [...current, getDefaultChizhovkaLayer()];
    await idbSet(KEY_CHIZHOVKA_SEEDED, true);
    changed = true;
  }

  // Keep builtin layers synced with updated calibrations / pure-vector contours
  let needsVileykaFirst = false;
  let patched = current.map((l) => {
    if (
      l.id === 'builtin-vileyka-1' &&
      (l.contoursUrl !== '/maps/vileyka-contours.json?v=7' ||
        l.imageDataUrl !== '/maps/vileyka.png?v=7' ||
        l.scoreCalibration?.minDepth !== 0.2 ||
        l.scoreCalibration?.visualMaxScore !== 305)
    ) {
      changed = true;
      needsVileykaFirst = true;
      const def = getDefaultVileykaLayer();
      return {
        ...l,
        name: def.name,
        imageDataUrl: def.imageDataUrl,
        imageWidth: def.imageWidth,
        imageHeight: def.imageHeight,
        opacity: def.opacity,
        colorMode: def.colorMode,
        contoursUrl: def.contoursUrl,
        maxDepthMeters: def.maxDepthMeters,
        scoreCalibration: def.scoreCalibration
      };
    }
    if (
      l.id === 'builtin-chizhovka-1' &&
      (l.contoursUrl !== '/maps/chizhovka-contours.json?v=1' ||
        l.scoreCalibration?.maxDepth !== 4.7 ||
        l.scoreCalibration?.visualMaxScore !== 235)
    ) {
      changed = true;
      const def = getDefaultChizhovkaLayer();
      return {
        ...l,
        imageDataUrl: def.imageDataUrl,
        contoursUrl: def.contoursUrl,
        maxDepthMeters: def.maxDepthMeters,
        scoreCalibration: def.scoreCalibration
      };
    }
    return l;
  });

  if (needsVileykaFirst) {
    const vil = patched.find((l) => l.id === 'builtin-vileyka-1');
    if (vil && patched[0]?.id !== 'builtin-vileyka-1') {
      patched = [vil, ...patched.filter((l) => l.id !== 'builtin-vileyka-1')];
      changed = true;
    }
  }

  if (changed) {
    await idbSet(KEY_LAYERS, patched);
  }
  return patched;
};
export const saveLayers = (layers: DepthLayer[]) => idbSet(KEY_LAYERS, layers);

export const loadWaypoints = () => idbGet<Waypoint[]>(KEY_WAYPOINTS, []);
export const saveWaypoints = (waypoints: Waypoint[]) => idbSet(KEY_WAYPOINTS, waypoints);

export const loadSettings = async (): Promise<AppSettings> => {
  const saved = await idbGet<Partial<AppSettings>>(KEY_SETTINGS, {});
  const hybridMigrated = await idbGet<boolean>(KEY_HYBRID_MIGRATED, false);
  const merged: AppSettings = { ...DEFAULT_SETTINGS, ...saved };
  if (!hybridMigrated) {
    merged.baseMapType = 'hybrid';
    await idbSet(KEY_HYBRID_MIGRATED, true);
    await idbSet(KEY_SETTINGS, merged);
  }
  return merged;
};
export const saveSettings = (settings: AppSettings) => idbSet(KEY_SETTINGS, settings);

/**
 * Downsamples oversized uploaded depth map images safely to max 2048px
 * so WebGL ImageSource works smoothly on iOS Safari without memory spikes.
 */
export async function processImageFile(
  file: File
): Promise<{ dataUrl: string; width: number; height: number }> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      el.src = bitmapUrl;
    });

    const maxDim = 2048;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/png');
    return { dataUrl, width, height };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function getTileCacheStats(): Promise<{ tileCount: number; approxMb: number }> {
  if (!('caches' in window)) return { tileCount: 0, approxMb: 0 };
  try {
    const cache = await caches.open('mapfish-tiles-v1');
    const keys = await cache.keys();
    // Estimate ~28 KB per cached raster tile if Content-Length is unavailable.
    return { tileCount: keys.length, approxMb: (keys.length * 28) / 1024 };
  } catch {
    return { tileCount: 0, approxMb: 0 };
  }
}

export async function clearTileCache(): Promise<void> {
  if (!('caches' in window)) return;
  await caches.delete('mapfish-tiles-v1');
}
