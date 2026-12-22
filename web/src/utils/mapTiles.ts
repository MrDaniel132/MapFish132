import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { BaseMapType } from '../types';

export const BASE_MAP_ORDER: BaseMapType[] = ['hybrid', 'satellite', 'osm', 'topo'];

export const BASE_MAP_META: Record<
  BaseMapType,
  { label: string; fullLabel: string; tiles: string[]; attribution: string; maxzoom: number }
> = {
  hybrid: {
    label: 'Гибрид',
    fullLabel: 'Спутник + Схема',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    ],
    attribution: '© Esri, © OpenStreetMap',
    maxzoom: 19
  },
  satellite: {
    label: 'Спутник',
    fullLabel: 'Спутник',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    ],
    attribution: '© Esri World Imagery',
    maxzoom: 19
  },
  osm: {
    label: 'Схема',
    fullLabel: 'Схема OSM',
    tiles: ['https://tile.openstreetmap.org/{z}/{y}/{x}.png'],
    attribution: '© OpenStreetMap',
    maxzoom: 19
  },
  topo: {
    label: 'Топо',
    fullLabel: 'Топокарта',
    tiles: [
      'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'
    ],
    attribution: '© OpenTopoMap',
    maxzoom: 17
  }
};

function buildHybridVectorOverlayLayers(): LayerSpecification[] {
  const ruOrName = ['coalesce', ['get', 'name:ru'], ['get', 'name']] as unknown as string;

  return [
    {
      id: 'hybrid-buildings',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-color': '#F8FAFC',
        'fill-opacity': 0.16
      }
    },
    {
      id: 'hybrid-buildings-outline',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14.5,
      paint: {
        'line-color': '#E2E8F0',
        'line-width': 0.8,
        'line-opacity': 0.42
      }
    },
    {
      id: 'hybrid-boundaries',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['in', 'admin_level', 2, 4, 6],
      paint: {
        'line-color': '#CBD5E1',
        'line-width': 1.1,
        'line-opacity': 0.45,
        'line-dasharray': [3, 2]
      }
    },
    {
      id: 'hybrid-tracks-case',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['in', 'class', 'track', 'service', 'path'],
      paint: {
        'line-color': '#09111E',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 16, 3.8],
        'line-opacity': 0.65
      }
    },
    {
      id: 'hybrid-tracks',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['in', 'class', 'track', 'service', 'path'],
      paint: {
        'line-color': '#E2E8F0',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.9, 16, 2.0],
        'line-dasharray': [2.5, 1.5],
        'line-opacity': 0.85
      }
    },
    {
      id: 'hybrid-minor-roads-case',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['in', 'class', 'minor', 'street', 'tertiary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#09111E',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.2, 16, 6.5],
        'line-opacity': 0.78
      }
    },
    {
      id: 'hybrid-minor-roads',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['in', 'class', 'minor', 'street', 'tertiary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.1, 16, 4.2],
        'line-opacity': 0.9
      }
    },
    {
      id: 'hybrid-major-roads-case',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#09111E',
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.4, 15, 7.8],
        'line-opacity': 0.85
      }
    },
    {
      id: 'hybrid-major-roads',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FCD34D',
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.3, 15, 5.0],
        'line-opacity': 0.95
      }
    },
    {
      id: 'hybrid-waterway-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      minzoom: 11,
      layout: {
        'symbol-placement': 'line',
        'text-field': ruOrName,
        'text-font': ['Noto Sans Italic'],
        'text-size': 11.5
      },
      paint: {
        'text-color': '#67E8F9',
        'text-halo-color': '#060B14',
        'text-halo-width': 1.8
      }
    },
    {
      id: 'hybrid-road-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 12,
      layout: {
        'symbol-placement': 'line',
        'text-field': ruOrName,
        'text-font': ['Noto Sans Regular'],
        'text-size': 11
      },
      paint: {
        'text-color': '#FEF08A',
        'text-halo-color': '#060B14',
        'text-halo-width': 1.8
      }
    },
    {
      id: 'hybrid-poi-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'poi',
      minzoom: 14,
      layout: {
        'text-field': ruOrName,
        'text-font': ['Noto Sans Regular'],
        'text-size': 10.5,
        'text-max-width': 8
      },
      paint: {
        'text-color': '#E2E8F0',
        'text-halo-color': '#060B14',
        'text-halo-width': 1.6
      }
    },
    {
      id: 'hybrid-place-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      layout: {
        'text-field': ruOrName,
        'text-font': ['Noto Sans Bold'],
        'text-size': [
          'match',
          ['get', 'class'],
          'city',
          15,
          'town',
          13.5,
          'village',
          12,
          11
        ],
        'text-max-width': 9
      },
      paint: {
        'text-color': '#FFFFFF',
        'text-halo-color': '#060B14',
        'text-halo-width': 2.1
      }
    }
  ];
}

export function createBaseStyle(type: BaseMapType): StyleSpecification {
  const meta = BASE_MAP_META[type];
  const sources: StyleSpecification['sources'] = {
    'base-raster': {
      type: 'raster',
      tiles: meta.tiles,
      tileSize: 256,
      maxzoom: meta.maxzoom,
      attribution: meta.attribution
    }
  };

  const layers: LayerSpecification[] = [
    {
      id: 'base-raster-layer',
      type: 'raster',
      source: 'base-raster',
      minzoom: 0,
      maxzoom: 22
    }
  ];

  if (type === 'hybrid') {
    sources.openmaptiles = {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet'
    };
    layers.push(...buildHybridVectorOverlayLayers());
  }

  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources,
    layers
  };
}

function lonLatToTile(lon: number, lat: number, zoom: number): [number, number] {
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return [
    Math.max(0, Math.min(n - 1, x)),
    Math.max(0, Math.min(n - 1, y))
  ];
}

export function enumerateTileUrls(
  bounds: { west: number; south: number; east: number; north: number },
  minZoom: number,
  maxZoom: number,
  baseType: BaseMapType
): string[] {
  const template = BASE_MAP_META[baseType].tiles[0];
  const urls: string[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const [xMin, yMax] = lonLatToTile(bounds.west, bounds.south, z);
    const [xMax, yMin] = lonLatToTile(bounds.east, bounds.north, z);
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        urls.push(
          template
            .replace('{z}', String(z))
            .replace('{x}', String(x))
            .replace('{y}', String(y))
        );
      }
    }
  }
  return urls;
}

export async function downloadTilesForOffline(
  urls: string[],
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal
): Promise<{ done: number; errors: number }> {
  const cache = await caches.open('mapfish-tiles-v1');
  let done = 0;
  let errors = 0;
  const concurrency = 6;
  let index = 0;

  async function worker() {
    while (index < urls.length && !signal.aborted) {
      const i = index++;
      const url = urls[i];
      try {
        const existing = await cache.match(url);
        if (!existing) {
          const res = await fetch(url, { signal });
          if (res.ok || res.type === 'opaque') {
            await cache.put(url, res);
          } else {
            errors++;
          }
        }
      } catch {
        if (!signal.aborted) errors++;
      } finally {
        done++;
        onProgress(done, urls.length);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { done, errors };
}
