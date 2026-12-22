import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  ChevronDown,
  ChevronUp,
  CloudSun,
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Search,
  Settings,
  Sliders,
  X
} from 'lucide-react';
import { CalibrationModal } from './components/CalibrationModal';
import {
  AddWaypointSheet,
  LayersSheet,
  SearchSheet,
  SettingsSheet,
  WaypointDetailSheet,
  WaypointsSheet
} from './components/BottomSheets';
import { WeatherSheet } from './components/WeatherSheet';
import { useGnss } from './hooks/useGnss';
import {
  DEPTH_COLOR_MODES,
  WAYPOINT_META,
  type AppSettings,
  type ControlPoint,
  type DepthColorMode,
  type DepthLayer,
  type RegionalWeather,
  type SearchResult,
  type Waypoint
} from './types';
import {
  getLayerSoundingsGeoJson,
  interpolatePaletteColor,
  renderLayerToCanvas,
  sampleLayerDepthAtLatLon
} from './utils/depthColorize';
import {
  bearingDegrees,
  computeImageQuadCorners,
  distanceMeters,
  formatCoords,
  formatDistance,
  getLayerBoundsAndCenter
} from './utils/geoMath';
import {
  BASE_MAP_META,
  BASE_MAP_ORDER,
  createBaseStyle,
  downloadTilesForOffline,
  enumerateTileUrls
} from './utils/mapTiles';
import {
  clearTileCache,
  DEFAULT_SETTINGS,
  loadLayers,
  loadSettings,
  loadWaypoints,
  processImageFile,
  saveLayers,
  saveSettings,
  saveWaypoints
} from './utils/storage';
import { fetchRegionalWeather, loadCachedWeather } from './utils/weather';

type ActiveSheet =
  | null
  | 'search'
  | 'layers'
  | 'waypoints'
  | 'weather'
  | 'settings'
  | { type: 'addWaypoint'; lat: number; lon: number; initialDepth?: number | null }
  | { type: 'waypointDetail'; waypointId: string };

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: []
};

function buildAccuracyCircleFeature(lat: number, lon: number, radiusMeters: number) {
  const steps = 48;
  const coords: [number, number][] = [];
  const earthR = 6_371_008.8;
  const latRad = (lat * Math.PI) / 180;
  const dLat = radiusMeters / earthR;
  const dLon = radiusMeters / (earthR * Math.max(0.1, Math.cos(latRad)));

  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    const pLat = lat + (dLat * Math.sin(theta) * 180) / Math.PI;
    const pLon = lon + (dLon * Math.cos(theta) * 180) / Math.PI;
    coords.push([pLon, pLat]);
  }
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {},
        geometry: { type: 'Polygon' as const, coordinates: [coords] }
      }
    ]
  };
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [layers, setLayers] = useState<DepthLayer[]>([]);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [loadedStorage, setLoadedStorage] = useState(false);

  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [calibratingLayerId, setCalibratingLayerId] = useState<string | null>(null);
  const [targetWaypointId, setTargetWaypointId] = useState<string | null>(null);
  const [followGps, setFollowGps] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [viewCenter, setViewCenter] = useState<[number, number] | null>(null);
  const [layerPanelCollapsed, setLayerPanelCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mapfish_layer_collapsed') === '1';
    } catch {
      return false;
    }
  });

  // Tap-to-probe depth spot
  const [probedSpot, setProbedSpot] = useState<{
    lat: number;
    lon: number;
    depth: number;
  } | null>(null);

  // Regional weather state
  const [weather, setWeather] = useState<RegionalWeather | null>(() =>
    loadCachedWeather()
  );
  const [weatherMode, setWeatherMode] = useState<'gps' | 'map'>('gps');
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  // Combined GeoJSON for vector depth bands, marshes, contour lines, channels & soundings of visible layers
  const [depthNotesFc, setDepthNotesFc] =
    useState<GeoJSON.FeatureCollection>(EMPTY_FC);
  const [vectorBandLayerIds, setVectorBandLayerIds] = useState<string[]>([]);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userArrowElRef = useRef<HTMLDivElement | null>(null);
  const probeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const wpMarkersRef = useRef<maplibregl.Marker[]>([]);
  const styleReadyRef = useRef(false);
  const layerCanvasesRef = useRef<
    Record<string, { canvas: HTMLCanvasElement; renderedKey: string }>
  >({});
  const layersRef = useRef<DepthLayer[]>(layers);
  layersRef.current = layers;
  const hasAutoCenteredRef = useRef(false);
  const followGpsRef = useRef(followGps);
  followGpsRef.current = followGps;

  const { gnss, gpsError, compassDeg, compassActive, enableCompass } = useGnss(
    settings.gpsSmoothing
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  // Load persisted data from IndexedDB on startup.
  useEffect(() => {
    Promise.all([loadSettings(), loadLayers(), loadWaypoints()]).then(
      ([s, l, w]) => {
        setSettings(s);
        setLayers(l);
        setWaypoints(w);
        setLoadedStorage(true);
      }
    );
  }, []);

  // Load pure-vector depth bands, contour lines, channels & sounding labels for visible calibrated layers.
  useEffect(() => {
    const RELIEF_BAND_HEX = [
      '#B80202', '#D40000', '#FF0800', '#FF6600', '#FF9900', '#FFB300',
      '#FFCC00', '#FFD21A', '#FFCC99', '#FFFFCC', '#FAFCD2', '#CCFFFF',
      '#C2F6FF', '#99CCFF', '#8CC2FF', '#6699FF', '#0099FF', '#008AE6',
      '#0066FF', '#0033FF', '#0010E8'
    ];

    let cancelled = false;
    const active = layers.filter((l) => l.visible && l.controlPoints.length >= 2);
    if (active.length === 0) {
      setDepthNotesFc(EMPTY_FC);
      setVectorBandLayerIds([]);
      return;
    }
    Promise.all(active.map((l) => getLayerSoundingsGeoJson(l)))
      .then((collections) => {
        if (cancelled) return;
        const vecIds: string[] = [];
        const mergedFeatures: GeoJSON.Feature[] = [];

        collections.forEach((c, idx) => {
          const layer = active[idx];
          const mode: DepthColorMode = layer.colorMode || 'original';
          const isRelief = mode === 'relief';
          const isSolidContours = mode === 'relief' || mode === 'sonar';
          const hasBands = c.features.some((f) => f.properties?.kind === 'band');
          const useVectorFill = hasBands && mode !== 'original';
          if (useVectorFill) vecIds.push(layer.id);
          const maxD = layer.maxDepthMeters || 10.6;

          for (const f of c.features) {
            const kind = f.properties?.kind;
            if (kind === 'band' || kind === 'marsh') {
              if (!useVectorFill) continue;
              let fillColor = '#0F9914';
              if (mode === 'relief') {
                if (kind === 'band') {
                  const bIdx = Math.max(
                    0,
                    Math.min(RELIEF_BAND_HEX.length - 1, Number(f.properties?.band ?? 0))
                  );
                  fillColor = RELIEF_BAND_HEX[bIdx];
                }
              } else {
                const midD = kind === 'marsh' ? 0.2 : Number(f.properties?.midDepth ?? 5);
                const [cr, cg, cb] = interpolatePaletteColor(
                  Math.max(0, Math.min(1, midD / maxD)),
                  mode
                );
                fillColor = `rgb(${cr},${cg},${cb})`;
              }
              mergedFeatures.push({
                ...f,
                properties: {
                  ...f.properties,
                  _layerId: layer.id,
                  _fillColor: fillColor,
                  _opacity: layer.opacity,
                  _isRelief: isRelief,
                  _isSolidContours: isSolidContours
                }
              });
            } else {
              mergedFeatures.push({
                ...f,
                properties: {
                  ...f.properties,
                  _layerId: layer.id,
                  _opacity: layer.opacity,
                  _isRelief: isRelief,
                  _isSolidContours: isSolidContours
                }
              });
            }
          }
        });

        setVectorBandLayerIds(vecIds);
        setDepthNotesFc({
          type: 'FeatureCollection',
          features: mergedFeatures
        });
      })
      .catch(() => {
        if (!cancelled) {
          setDepthNotesFc(EMPTY_FC);
          setVectorBandLayerIds([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [layers]);

  // Weather loader
  const refreshWeather = useCallback(
    async (explicitMode?: 'gps' | 'map') => {
      const targetMode = explicitMode ?? weatherMode;
      let lat = 54.485;
      let lon = 27.135;
      let resolvedSource: 'gps' | 'map' = 'map';

      if (targetMode === 'gps' && gnss) {
        lat = gnss.latitude;
        lon = gnss.longitude;
        resolvedSource = 'gps';
      } else if (mapRef.current) {
        const c = mapRef.current.getCenter();
        lat = c.lat;
        lon = c.lng;
        resolvedSource = 'map';
      } else if (gnss) {
        lat = gnss.latitude;
        lon = gnss.longitude;
        resolvedSource = 'gps';
      }

      setWeatherLoading(true);
      setWeatherError(null);
      try {
        const data = await fetchRegionalWeather(lat, lon, resolvedSource);
        setWeather(data);
      } catch (err) {
        setWeatherError(
          err instanceof Error ? err.message : 'Не удалось загрузить погоду'
        );
      } finally {
        setWeatherLoading(false);
      }
    },
    [weatherMode, gnss]
  );

  // Auto-fetch regional weather once map or GPS is ready.
  const initialWeatherFetchedRef = useRef(false);
  useEffect(() => {
    if (!mapReady || initialWeatherFetchedRef.current) return;
    initialWeatherFetchedRef.current = true;
    refreshWeather(gnss ? 'gps' : 'map');
  }, [mapReady, gnss, refreshWeather]);

  // Re-fetch when opening weather sheet if stale (> 15 min), GPS newly arrived, or map moved >12 km.
  useEffect(() => {
    if (activeSheet !== 'weather') return;
    const movedFar =
      weather &&
      weather.source === 'map' &&
      viewCenter &&
      distanceMeters(viewCenter[0], viewCenter[1], weather.latitude, weather.longitude) > 12_000;
    if (
      !weather ||
      Date.now() - weather.fetchedAtMs > 15 * 60_000 ||
      (weatherMode === 'gps' && gnss && weather.source !== 'gps') ||
      movedFar
    ) {
      refreshWeather();
    }
  }, [activeSheet, weather, weatherMode, gnss, viewCenter, refreshWeather]);

  // Screen Wake Lock when enabled.
  useEffect(() => {
    if (!settings.keepScreenOn || !('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    const requestLock = async () => {
      try {
        if (document.visibilityState === 'visible') {
          sentinel = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Ignore on unsupported browsers
      }
    };
    requestLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') requestLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      sentinel?.release().catch(() => {});
    };
  }, [settings.keepScreenOn]);

  // Initialize MapLibre once settings have loaded.
  useEffect(() => {
    if (!loadedStorage || !mapContainerRef.current || mapRef.current) return;

    const firstCalibrated = layers.find(
      (l) => l.visible && l.controlPoints.length >= 2
    );
    const initBounds = firstCalibrated ? getLayerBoundsAndCenter(firstCalibrated) : null;
    const initCenter: [number, number] = initBounds
      ? [initBounds.longitude, initBounds.latitude]
      : [27.5619, 53.9023];
    const initZoom = initBounds ? initBounds.zoom : 6.8;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: createBaseStyle(settings.baseMapType),
      center: initCenter,
      zoom: initZoom,
      attributionControl: { compact: true }
    });

    map.on('load', () => {
      styleReadyRef.current = true;
      if (initBounds) {
        map.fitBounds(
          [
            [initBounds.minLon, initBounds.minLat],
            [initBounds.maxLon, initBounds.maxLat]
          ],
          { padding: { top: 140, bottom: 215, left: 24, right: 24 }, duration: 0, maxZoom: 14.5 }
        );
      }
      const c = map.getCenter();
      setViewCenter([c.lat, c.lng]);
      setMapReady(true);
    });
    map.on('moveend', () => {
      const c = map.getCenter();
      setViewCenter([c.lat, c.lng]);
    });
    map.on('dragstart', () => {
      if (followGpsRef.current) setFollowGps(false);
    });
    map.on('contextmenu', (e) => {
      setActiveSheet({ type: 'addWaypoint', lat: e.lngLat.lat, lon: e.lngLat.lng });
    });

    // Tap on water to probe exact depth in meters
    map.on('click', async (e) => {
      const candidates = [...layersRef.current]
        .reverse()
        .filter((l) => l.visible && l.controlPoints.length >= 2);
      for (const layer of candidates) {
        try {
          const d = await sampleLayerDepthAtLatLon(layer, e.lngLat.lat, e.lngLat.lng);
          if (d !== null) {
            setProbedSpot({ lat: e.lngLat.lat, lon: e.lngLat.lng, depth: d });
            return;
          }
        } catch {
          // Ignore sampling errors
        }
      }
      setProbedSpot(null);
    });

    mapRef.current = map;
    return () => {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      probeMarkerRef.current?.remove();
      probeMarkerRef.current = null;
      wpMarkersRef.current.forEach((m) => m.remove());
      wpMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      styleReadyRef.current = false;
      setMapReady(false);
    };
  }, [loadedStorage]);

  // Render probed depth dot marker on map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!probedSpot) {
      probeMarkerRef.current?.remove();
      probeMarkerRef.current = null;
      return;
    }
    if (!probeMarkerRef.current) {
      const el = document.createElement('div');
      el.className =
        'w-4 h-4 rounded-full bg-cyan-400 border-2 border-white shadow-[0_0_10px_rgba(34,211,238,0.9)] pointer-events-none';
      probeMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([probedSpot.lon, probedSpot.lat])
        .addTo(map);
    } else {
      probeMarkerRef.current.setLngLat([probedSpot.lon, probedSpot.lat]);
    }
  }, [probedSpot]);

  // Long-press on mobile touch screens to add a waypoint at exact tap coordinates.
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return;
    let timer: number | null = null;
    let startX = 0;
    let startY = 0;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (timer) clearTimeout(timer);
        return;
      }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      timer = window.setTimeout(() => {
        const map = mapRef.current;
        if (!map) return;
        const rect = el.getBoundingClientRect();
        const lngLat = map.unproject([startX - rect.left, startY - rect.top]);
        setActiveSheet({ type: 'addWaypoint', lat: lngLat.lat, lon: lngLat.lng });
      }, 620);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!timer || e.touches.length !== 1) {
        if (timer) clearTimeout(timer);
        timer = null;
        return;
      }
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startX, t.clientY - startY) > 12) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const onTouchEnd = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [loadedStorage]);

  const targetWaypoint = useMemo(
    () => waypoints.find((w) => w.id === targetWaypointId) || null,
    [waypoints, targetWaypointId]
  );

  // Sync calibrated depth layers + vector contours/soundings + accuracy circle + nav line.
  const syncMapDataLayers = useCallback(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    // 1. Remove stale depth layers not present anymore.
    const desiredIds = new Set(
      layers.filter((l) => l.visible && l.controlPoints.length >= 2).map((l) => l.id)
    );
    const styleLayers = map.getStyle().layers || [];
    for (const sl of styleLayers) {
      if (sl.id.startsWith('depth-lyr-')) {
        const id = sl.id.replace('depth-lyr-', '');
        if (!desiredIds.has(id)) {
          map.removeLayer(sl.id);
          if (map.getSource(`depth-src-${id}`)) map.removeSource(`depth-src-${id}`);
        }
      }
    }

    // Place depth rasters underneath vector depth bands / Hybrid roads/bridges/labels.
    const rasterBeforeId = map.getLayer('depth-bands-fill')
      ? 'depth-bands-fill'
      : map.getLayer('hybrid-buildings')
        ? 'hybrid-buildings'
        : map.getLayer('gps-acc-fill')
          ? 'gps-acc-fill'
          : undefined;

    // 2. Add/update visible calibrated depth layers via direct CanvasSource.
    for (const layer of layers) {
      if (!layer.visible || layer.controlPoints.length < 2) continue;
      const quad = computeImageQuadCorners(layer.controlPoints);
      if (!quad) continue;

      const activeMode: DepthColorMode = layer.colorMode || 'original';
      const desiredKey = `${activeMode}:${layer.maxDepthMeters ?? ''}:${layer.scoreCalibration?.minDepth ?? ''}:${layer.scoreCalibration?.maxDepth ?? ''}:${layer.scoreCalibration?.visualMaxScore ?? ''}:${layer.imageDataUrl.slice(0, 64)}`;
      let entry = layerCanvasesRef.current[layer.id];
      if (!entry) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, layer.imageWidth);
        canvas.height = Math.max(1, layer.imageHeight);
        entry = { canvas, renderedKey: '' };
        layerCanvasesRef.current[layer.id] = entry;
      }

      const srcId = `depth-src-${layer.id}`;
      const lyrId = `depth-lyr-${layer.id}`;
      const existingSrc = map.getSource(srcId) as maplibregl.CanvasSource | undefined;

      if (existingSrc) {
        existingSrc.setCoordinates(quad);
      } else {
        map.addSource(srcId, {
          type: 'canvas',
          canvas: entry.canvas,
          coordinates: quad,
          animate: false
        });
        map.addLayer(
          {
            id: lyrId,
            type: 'raster',
            source: srcId,
            paint: { 'raster-opacity': layer.opacity, 'raster-fade-duration': 0 }
          },
          rasterBeforeId
        );
      }

      const hideRasterForVector =
        vectorBandLayerIds.includes(layer.id) && activeMode !== 'original';

      if (map.getLayer(lyrId)) {
        map.setPaintProperty(
          lyrId,
          'raster-opacity',
          hideRasterForVector ? 0 : layer.opacity
        );
      }

      if (!hideRasterForVector && entry.renderedKey !== desiredKey) {
        entry.renderedKey = desiredKey;
        const targetEntry = entry;
        renderLayerToCanvas(
          layer.id,
          layer.imageDataUrl,
          activeMode,
          targetEntry.canvas,
          layer.scoreCalibration,
          layer.maxDepthMeters
        )
          .then(() => {
            if (targetEntry.renderedKey !== desiredKey) return;
            const currentMap = mapRef.current;
            const src = currentMap?.getSource(srcId) as maplibregl.CanvasSource | undefined;
            if (currentMap && src) {
              src.play();
              currentMap.once('render', () => src.pause());
            }
          })
          .catch(() => {
            if (targetEntry.renderedKey === desiredKey) targetEntry.renderedKey = '';
          });
      }
    }

    // 3. Pure-Vector Bathymetry Polygons (0.5m steps + marshes), Contours, Drowned Rivers/Canals & Labels
    const hasVisibleLayer = layers.some((l) => l.visible && l.controlPoints.length >= 2);
    const notesData = hasVisibleLayer ? depthNotesFc : EMPTY_FC;
    const notesSrc = map.getSource('depth-notes-src') as
      | maplibregl.GeoJSONSource
      | undefined;
    const beforeHybridId = map.getLayer('hybrid-buildings')
      ? 'hybrid-buildings'
      : map.getLayer('gps-acc-fill')
        ? 'gps-acc-fill'
        : undefined;
    const labelVis = settings.showDepthLabels ? 'visible' : 'none';

    if (notesSrc) {
      notesSrc.setData(notesData);
      for (const lblLayerId of [
        'depth-contours-label-major',
        'depth-contours-label-minor',
        'depth-soundings-major',
        'depth-soundings-minor'
      ]) {
        if (map.getLayer(lblLayerId)) {
          map.setLayoutProperty(lblLayerId, 'visibility', labelVis);
        }
      }
    } else {
      map.addSource('depth-notes-src', { type: 'geojson', data: notesData });

      // 3a. Pure sub-pixel vector 0.5m depth band polygons (infinite retina sharpness at any zoom!)
      map.addLayer(
        {
          id: 'depth-bands-fill',
          type: 'fill',
          source: 'depth-notes-src',
          filter: ['==', ['get', 'kind'], 'band'],
          paint: {
            'fill-color': ['coalesce', ['get', '_fillColor'], '#FFCC00'],
            'fill-outline-color': ['coalesce', ['get', '_fillColor'], '#FFCC00'],
            'fill-opacity': ['coalesce', ['get', '_opacity'], 0.96],
            'fill-antialias': true
          }
        },
        beforeHybridId
      );

      // 3b. Flooded green reed / marsh polygons (#0F9914)
      map.addLayer(
        {
          id: 'depth-marsh-fill',
          type: 'fill',
          source: 'depth-notes-src',
          filter: ['==', ['get', 'kind'], 'marsh'],
          paint: {
            'fill-color': ['coalesce', ['get', '_fillColor'], '#0F9914'],
            'fill-outline-color': ['coalesce', ['get', '_fillColor'], '#0F9914'],
            'fill-opacity': ['coalesce', ['get', '_opacity'], 0.96],
            'fill-antialias': true
          }
        },
        beforeHybridId
      );

      // 3c. Crisp outer water shoreline border (0.0m)
      map.addLayer(
        {
          id: 'depth-shore-line',
          type: 'line',
          source: 'depth-notes-src',
          filter: ['==', ['get', 'kind'], 'shore'],
          paint: {
            'line-color': '#141820',
            'line-opacity': ['*', ['coalesce', ['get', '_opacity'], 0.96], 0.72],
            'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.45, 14, 0.85, 16.5, 1.15]
          }
        },
        beforeHybridId
      );

      // 3d. Solid dark 0.5m isobath contours for 'relief' mode (zoom-decluttered so steep banks stay crisp!)
      map.addLayer(
        {
          id: 'depth-contours-relief',
          type: 'line',
          source: 'depth-notes-src',
          filter: [
            'all',
            ['==', ['get', 'kind'], 'contour'],
            ['==', ['boolean', ['get', '_isSolidContours'], false], true]
          ],
          paint: {
            'line-color': '#141820',
            'line-opacity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10.5,
              ['case', ['boolean', ['get', 'major'], false], 0.65, 0.34],
              12.5,
              ['case', ['boolean', ['get', 'major'], false], 0.82, 0.66],
              14.5,
              ['case', ['boolean', ['get', 'major'], false], 0.90, 0.84]
            ],
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10.5,
              ['case', ['boolean', ['get', 'major'], false], 0.58, 0.40],
              13.5,
              ['case', ['boolean', ['get', 'major'], false], 0.98, 0.76],
              16.5,
              ['case', ['boolean', ['get', 'major'], false], 1.38, 1.10]
            ]
          }
        },
        beforeHybridId
      );

      // 3e. Light dashed contours for dark modes ('thermal', 'sonar', 'shallow_alert', 'original') & Chizhovskoe
      map.addLayer(
        {
          id: 'depth-contours-dark',
          type: 'line',
          source: 'depth-notes-src',
          filter: [
            'all',
            ['==', ['get', 'kind'], 'contour'],
            ['!=', ['boolean', ['get', '_isSolidContours'], false], true]
          ],
          paint: {
            'line-color': '#FFFFFF',
            'line-opacity': 0.45,
            'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.65, 15, 1.25],
            'line-dasharray': [3, 2]
          }
        },
        beforeHybridId
      );

      // 3f. Vivid royal-blue drowned riverbeds (Viliya, Iliya, Kosuta) & straight Čiževičy peat canals
      map.addLayer(
        {
          id: 'depth-channel-line',
          type: 'line',
          source: 'depth-notes-src',
          filter: ['==', ['get', 'kind'], 'channel'],
          layout: {
            'line-cap': 'round',
            'line-join': 'round'
          },
          paint: {
            'line-color': [
              'case',
              ['boolean', ['get', '_isRelief'], false],
              '#0014FF',
              '#38BDF8'
            ],
            'line-opacity': ['*', ['coalesce', ['get', '_opacity'], 0.96], 0.85],
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10.5,
              ['case', ['==', ['get', 'role'], 'ditch'], 0.6, 1.0],
              13.5,
              ['case', ['==', ['get', 'role'], 'ditch'], 1.2, 1.85],
              16.5,
              ['case', ['==', ['get', 'role'], 'ditch'], 1.9, 2.85]
            ]
          }
        },
        beforeHybridId
      );

      // 3g. Clean inline contour depth digits (major integer contours from z=11.6, 0.5m half-contours from z=12.8)
      map.addLayer({
        id: 'depth-contours-label-major',
        type: 'symbol',
        source: 'depth-notes-src',
        minzoom: 11.6,
        filter: [
          'all',
          ['==', ['get', 'kind'], 'contour'],
          ['!=', ['get', 'canLabel'], false],
          ['==', ['boolean', ['get', 'major'], true], true]
        ],
        layout: {
          visibility: labelVis,
          'symbol-placement': 'line',
          'symbol-spacing': 195,
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.6, 9.5, 14, 11, 16.5, 12]
        },
        paint: {
          'text-color': [
            'case',
            ['boolean', ['get', '_isSolidContours'], false],
            '#0B1220',
            '#E2E8F0'
          ],
          'text-halo-color': [
            'case',
            ['boolean', ['get', '_isSolidContours'], false],
            'rgba(255, 255, 255, 0.85)',
            '#050A14'
          ],
          'text-halo-width': 1.25
        }
      });

      map.addLayer({
        id: 'depth-contours-label-minor',
        type: 'symbol',
        source: 'depth-notes-src',
        minzoom: 12.8,
        filter: [
          'all',
          ['==', ['get', 'kind'], 'contour'],
          ['!=', ['get', 'canLabel'], false],
          ['==', ['boolean', ['get', 'major'], true], false]
        ],
        layout: {
          visibility: labelVis,
          'symbol-placement': 'line',
          'symbol-spacing': 195,
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.8, 9.5, 14.5, 10.8, 16.5, 11.8]
        },
        paint: {
          'text-color': [
            'case',
            ['boolean', ['get', '_isSolidContours'], false],
            '#0B1220',
            '#E2E8F0'
          ],
          'text-halo-color': [
            'case',
            ['boolean', ['get', '_isSolidContours'], false],
            'rgba(255, 255, 255, 0.85)',
            '#050A14'
          ],
          'text-halo-width': 1.2
        }
      });

      // 3h. Spot soundings (used by Chizhovskoe & user-uploaded maps; Vileyka uses clean contour labels 1-to-1 like video)
      map.addLayer({
        id: 'depth-soundings-major',
        type: 'symbol',
        source: 'depth-notes-src',
        minzoom: 10.4,
        filter: [
          'all',
          ['==', ['get', 'kind'], 'sounding'],
          ['==', ['get', 'detail'], 'major']
        ],
        layout: {
          visibility: labelVis,
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10.5, 10.5, 14.5, 12.5],
          'text-padding': 4,
          'text-allow-overlap': false
        },
        paint: {
          'text-color': '#FFFFFF',
          'text-halo-color': '#040812',
          'text-halo-width': 1.9
        }
      });
      map.addLayer({
        id: 'depth-soundings-minor',
        type: 'symbol',
        source: 'depth-notes-src',
        minzoom: 12.6,
        filter: [
          'all',
          ['==', ['get', 'kind'], 'sounding'],
          ['==', ['get', 'detail'], 'minor']
        ],
        layout: {
          visibility: labelVis,
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-padding': 3,
          'text-allow-overlap': false
        },
        paint: {
          'text-color': '#F1F5F9',
          'text-halo-color': '#040812',
          'text-halo-width': 1.7
        }
      });
    }

    // 4. GPS accuracy circle GeoJSON.
    const accData =
      gnss && settings.showAccuracyCircle
        ? buildAccuracyCircleFeature(
            gnss.latitude,
            gnss.longitude,
            gnss.accuracyMeters
          )
        : EMPTY_FC;

    const accSrc = map.getSource('gps-acc-src') as maplibregl.GeoJSONSource | undefined;
    if (accSrc) {
      accSrc.setData(accData);
    } else {
      map.addSource('gps-acc-src', { type: 'geojson', data: accData });
      map.addLayer({
        id: 'gps-acc-fill',
        type: 'fill',
        source: 'gps-acc-src',
        paint: { 'fill-color': '#22D3EE', 'fill-opacity': 0.14 }
      });
      map.addLayer({
        id: 'gps-acc-line',
        type: 'line',
        source: 'gps-acc-src',
        paint: { 'line-color': '#22D3EE', 'line-width': 1.5, 'line-opacity': 0.7 }
      });
    }

    // 5. Navigation dashed line GeoJSON.
    const navData =
      gnss && targetWaypoint
        ? {
            type: 'FeatureCollection' as const,
            features: [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: {
                  type: 'LineString' as const,
                  coordinates: [
                    [gnss.longitude, gnss.latitude],
                    [targetWaypoint.longitude, targetWaypoint.latitude]
                  ]
                }
              }
            ]
          }
        : EMPTY_FC;

    const navSrc = map.getSource('nav-line-src') as maplibregl.GeoJSONSource | undefined;
    if (navSrc) {
      navSrc.setData(navData);
    } else {
      map.addSource('nav-line-src', { type: 'geojson', data: navData });
      map.addLayer({
        id: 'nav-line-lyr',
        type: 'line',
        source: 'nav-line-src',
        paint: {
          'line-color': '#F59E0B',
          'line-width': 3,
          'line-dasharray': [2.5, 2]
        }
      });
    }
    map.triggerRepaint();
  }, [
    layers,
    depthNotesFc,
    vectorBandLayerIds,
    settings.showDepthLabels,
    gnss,
    targetWaypoint,
    settings.showAccuracyCircle
  ]);

  useEffect(() => {
    if (!mapReady) return;
    syncMapDataLayers();
  }, [mapReady, syncMapDataLayers]);

  // Update user GPS marker + auto-follow / initial center.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gnss) return;

    if (!userMarkerRef.current) {
      const container = document.createElement('div');
      container.className =
        'relative flex items-center justify-center w-10 h-10 pointer-events-none';
      const arrow = document.createElement('div');
      arrow.innerHTML = `
        <svg width="32" height="32" viewBox="0 0 32 32">
          <path d="M16 3 L26 26 L16 21 L6 26 Z" fill="#22D3EE" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>
        </svg>
      `;
      container.appendChild(arrow);
      userArrowElRef.current = arrow;
      userMarkerRef.current = new maplibregl.Marker({ element: container })
        .setLngLat([gnss.longitude, gnss.latitude])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([gnss.longitude, gnss.latitude]);
    }

    const heading =
      gnss.speedMps >= 0.7 && gnss.headingDeg !== null ? gnss.headingDeg : compassDeg;
    if (userArrowElRef.current) {
      userArrowElRef.current.style.transform = `rotate(${Math.round(heading)}deg)`;
    }

    const hasVisibleCalibrated = layers.some(
      (l) => l.visible && l.controlPoints.length >= 2
    );
    if (!hasAutoCenteredRef.current && !hasVisibleCalibrated) {
      hasAutoCenteredRef.current = true;
      map.flyTo({ center: [gnss.longitude, gnss.latitude], zoom: 14, duration: 500 });
    } else if (followGps) {
      map.setCenter([gnss.longitude, gnss.latitude]);
    }
  }, [gnss, compassDeg, followGps, layers]);

  // Render waypoint markers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    wpMarkersRef.current.forEach((m) => m.remove());
    wpMarkersRef.current = waypoints.map((wp) => {
      const meta = WAYPOINT_META[wp.category];
      const isSelected = wp.id === targetWaypointId;
      const el = document.createElement('div');
      el.className = 'flex flex-col items-center cursor-pointer';

      if (settings.showWaypointLabels) {
        const badge = document.createElement('div');
        badge.className =
          'mb-1 px-2 py-0.5 rounded-lg bg-slate-950/90 border border-white/15 text-[11px] font-semibold text-white whitespace-nowrap shadow-md';
        badge.textContent =
          wp.depthMeters != null ? `${wp.name} (${wp.depthMeters}м)` : wp.name;
        el.appendChild(badge);
      }

      const dot = document.createElement('div');
      dot.className = `w-4 h-4 rounded-full border-2 border-white shadow-lg ${
        isSelected ? 'ring-4 ring-amber-400/60 scale-110' : ''
      }`;
      dot.style.backgroundColor = meta.color;
      el.appendChild(dot);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setActiveSheet({ type: 'waypointDetail', waypointId: wp.id });
      });

      return new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([wp.longitude, wp.latitude])
        .addTo(map);
    });
  }, [waypoints, targetWaypointId, settings.showWaypointLabels, mapReady]);

  const updateSettings = (next: AppSettings) => {
    const baseChanged = next.baseMapType !== settings.baseMapType;
    setSettings(next);
    saveSettings(next);
    if (baseChanged && mapRef.current) {
      const map = mapRef.current;
      styleReadyRef.current = false;
      // Clear renderedKeys so CanvasSource textures upload cleanly into the new style
      Object.values(layerCanvasesRef.current).forEach((e) => {
        e.renderedKey = '';
      });
      map.setStyle(createBaseStyle(next.baseMapType));
      map.once('styledata', () => {
        styleReadyRef.current = true;
        syncMapDataLayers();
      });
    }
  };

  const cycleBaseMap = () => {
    const nextType =
      BASE_MAP_ORDER[(BASE_MAP_ORDER.indexOf(settings.baseMapType) + 1) % BASE_MAP_ORDER.length];
    updateSettings({ ...settings, baseMapType: nextType });
    showToast(`Карта: ${BASE_MAP_META[nextType].fullLabel}`);
  };

  const handleCenterGps = async () => {
    if (!compassActive) {
      await enableCompass();
    }
    if (!gnss) {
      showToast(gpsError || 'Ожидание сигнала GPS…');
      return;
    }
    setFollowGps(true);
    const map = mapRef.current;
    if (map) {
      map.flyTo({
        center: [gnss.longitude, gnss.latitude],
        zoom: Math.max(map.getZoom(), 15),
        duration: 450
      });
    }
  };

  const handleImportLayerFile = async (file: File, name: string) => {
    const processed = await processImageFile(file);
    const newLayer: DepthLayer = {
      id: crypto.randomUUID(),
      name,
      imageDataUrl: processed.dataUrl,
      imageWidth: processed.width,
      imageHeight: processed.height,
      opacity: 0.75,
      visible: true,
      colorMode: 'thermal',
      maxDepthMeters: 10,
      controlPoints: [],
      createdAt: Date.now()
    };
    const updated = [...layers, newLayer];
    setLayers(updated);
    await saveLayers(updated);
    setActiveSheet(null);
    setCalibratingLayerId(newLayer.id);
  };

  const handleSaveCalibration = async (layerId: string, points: ControlPoint[]) => {
    const updated = layers.map((l) =>
      l.id === layerId ? { ...l, controlPoints: points, visible: true } : l
    );
    setLayers(updated);
    await saveLayers(updated);
    setCalibratingLayerId(null);

    if (points.length > 0 && mapRef.current) {
      setFollowGps(false);
      mapRef.current.flyTo({
        center: [points[0].longitude, points[0].latitude],
        zoom: 13.5,
        duration: 500
      });
    }
    showToast('Карта глубин привязана');
  };

  const activeCalibratedLayer = useMemo(() => {
    const calibrated = layers.filter((l) => l.visible && l.controlPoints.length >= 2);
    if (calibrated.length === 0) return null;
    if (!viewCenter) return calibrated[0];

    const [vLat, vLon] = viewCenter;
    const containing = [...calibrated].reverse().find((l) => {
      const b = getLayerBoundsAndCenter(l);
      return (
        b &&
        vLat >= b.minLat &&
        vLat <= b.maxLat &&
        vLon >= b.minLon &&
        vLon <= b.maxLon
      );
    });
    if (containing) return containing;

    let best = calibrated[0];
    let bestDist = Infinity;
    for (const l of calibrated) {
      const b = getLayerBoundsAndCenter(l);
      if (!b) continue;
      const d = distanceMeters(vLat, vLon, b.latitude, b.longitude);
      if (d < bestDist) {
        bestDist = d;
        best = l;
      }
    }
    return best;
  }, [layers, viewCenter]);

  const calibratingLayer = useMemo(
    () => layers.find((l) => l.id === calibratingLayerId) || null,
    [layers, calibratingLayerId]
  );

  const accColorClass = !gnss
    ? 'bg-rose-500'
    : gnss.accuracyMeters <= 5
      ? 'bg-emerald-400'
      : gnss.accuracyMeters <= 15
        ? 'bg-amber-400'
        : 'bg-rose-500';

  const navDist =
    gnss && targetWaypoint
      ? distanceMeters(
          gnss.latitude,
          gnss.longitude,
          targetWaypoint.latitude,
          targetWaypoint.longitude
        )
      : null;
  const navBearing =
    gnss && targetWaypoint
      ? bearingDegrees(
          gnss.latitude,
          gnss.longitude,
          targetWaypoint.latitude,
          targetWaypoint.longitude
        )
      : null;

  const maxDepth = activeCalibratedLayer?.maxDepthMeters || 10;
  const scaleTicks = useMemo(() => {
    const cal = activeCalibratedLayer?.scoreCalibration;
    if (cal) {
      const visTop =
        cal.visualMaxScore != null
          ? Math.min(
              cal.maxDepth,
              cal.minDepth +
                ((cal.visualMaxScore - cal.minScore) /
                  Math.max(1, cal.maxScore - cal.minScore)) *
                  (cal.maxDepth - cal.minDepth)
            )
          : cal.maxDepth;
      return [
        `${cal.minDepth.toFixed(1)}м`,
        `${(cal.minDepth + (visTop - cal.minDepth) * 0.25).toFixed(1)}м`,
        `${(cal.minDepth + (visTop - cal.minDepth) * 0.5).toFixed(1)}м`,
        `${(cal.minDepth + (visTop - cal.minDepth) * 0.75).toFixed(1)}м`,
        `${cal.maxDepth.toFixed(1)}м`
      ];
    }
    if (maxDepth === 10) {
      return ['0.5м', '2.5м', '5м', '7.5м', '10м'];
    }
    return [
      '0.5м',
      `${Math.round(maxDepth * 0.25)}м`,
      `${Math.round(maxDepth * 0.5)}м`,
      `${Math.round(maxDepth * 0.75)}м`,
      `${maxDepth}м`
    ];
  }, [activeCalibratedLayer, maxDepth]);

  return (
    <div className="relative h-[100dvh] w-full max-w-[480px] mx-auto overflow-hidden bg-[#09111E] shadow-2xl">
      {/* Fullscreen MapLibre Canvas */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Top Glass HUD + Search */}
      <div className="absolute top-0 inset-x-0 z-20 pt-[max(10px,env(safe-area-inset-top))] px-3 space-y-2 pointer-events-none">
        {/* GNSS Status Pill */}
        <div className="pointer-events-auto rounded-2xl bg-slate-950/80 backdrop-blur-xl border border-white/10 px-3 py-2 shadow-xl">
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${accColorClass}`} />
            <div className="flex-1 min-w-0 text-xs font-bold text-white truncate">
              {gnss
                ? `Точность ±${gnss.accuracyMeters.toFixed(1)} м`
                : gpsError || 'Поиск GPS…'}
            </div>
            <button
              onClick={() =>
                updateSettings({ ...settings, gpsSmoothing: !settings.gpsSmoothing })
              }
              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold tracking-wide ${
                settings.gpsSmoothing
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30'
                  : 'bg-white/10 text-slate-300'
              }`}
            >
              {settings.gpsSmoothing ? 'ФИЛЬТР: ВКЛ' : 'СЫРОЙ GPS'}
            </button>
          </div>

          <button
            onClick={() => {
              if (!gnss) return;
              const txt = `${gnss.latitude.toFixed(6)}, ${gnss.longitude.toFixed(6)}`;
              navigator.clipboard?.writeText(txt).catch(() => {});
              showToast(`Координаты скопированы: ${txt}`);
            }}
            className="mt-1 w-full text-left font-mono text-[11px] text-slate-300 truncate active:text-cyan-300"
          >
            {gnss
              ? `${formatCoords(gnss.latitude, gnss.longitude)}  •  ${(gnss.speedMps * 3.6).toFixed(1)} км/ч`
              : 'Нажмите на воду на карте, чтобы узнать глубину'}
          </button>
        </div>

        {/* Search + Settings Bar */}
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            onClick={() => setActiveSheet('search')}
            className="flex-1 h-10 px-3.5 rounded-xl bg-slate-950/80 backdrop-blur-xl border border-white/10 flex items-center gap-2 text-left text-xs text-slate-300 active:bg-slate-900 shadow-lg"
          >
            <Search className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="truncate">Поиск водоёма, точки или координат…</span>
          </button>

          <button
            onClick={() => setActiveSheet('settings')}
            className="w-10 h-10 rounded-xl bg-slate-950/80 backdrop-blur-xl border border-white/10 flex items-center justify-center text-slate-200 active:bg-slate-900 shadow-lg"
            aria-label="Настройки"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>

        {/* Tapped Spot Depth Readout Pill */}
        {probedSpot && (
          <div className="pointer-events-auto rounded-xl bg-slate-950/92 backdrop-blur-xl border border-cyan-400/45 px-3 py-2 flex items-center gap-2 shadow-lg">
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold text-cyan-300">
                Глубина в точке: ~{probedSpot.depth.toFixed(1)} м
              </div>
              <div className="text-[10px] font-mono text-slate-400 truncate">
                {probedSpot.lat.toFixed(5)}°, {probedSpot.lon.toFixed(5)}°
              </div>
            </div>
            <button
              onClick={() => {
                const spot = probedSpot;
                setProbedSpot(null);
                setActiveSheet({
                  type: 'addWaypoint',
                  lat: spot.lat,
                  lon: spot.lon,
                  initialDepth: spot.depth
                });
              }}
              className="h-7 px-2.5 rounded-lg bg-cyan-500 text-slate-950 text-[11px] font-bold shrink-0"
            >
              + В точки
            </button>
            <button
              onClick={() => setProbedSpot(null)}
              className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center text-slate-300 shrink-0"
              aria-label="Закрыть замер"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Active Navigation Banner */}
        {targetWaypoint && (
          <div className="pointer-events-auto rounded-xl bg-slate-950/90 backdrop-blur-xl border border-amber-400/50 px-3 py-2 flex items-center gap-2 shadow-lg">
            <Navigation className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="flex-1 min-w-0 text-xs font-bold text-amber-300 truncate">
              {targetWaypoint.name}
              {navDist != null ? ` • ${formatDistance(navDist)}` : ''}
              {navBearing != null ? ` • ${Math.round(navBearing)}°` : ''}
            </div>
            <button
              onClick={() => setTargetWaypointId(null)}
              className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center text-slate-200"
              aria-label="Сбросить курс"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="absolute top-36 inset-x-6 z-30 flex justify-center pointer-events-none">
          <div className="px-4 py-2 rounded-full bg-slate-950/95 border border-cyan-400/35 text-xs font-medium text-cyan-200 shadow-xl">
            {toast}
          </div>
        </div>
      )}

      {/* Bottom Controls Stack */}
      <div className="absolute bottom-0 inset-x-0 z-20 px-3 pb-[max(12px,env(safe-area-inset-bottom))] space-y-2 pointer-events-none">
        {/* Right-side Floating Map Controls */}
        <div className="flex flex-col items-end gap-2">
          <div className="pointer-events-auto flex flex-col rounded-2xl bg-slate-950/80 backdrop-blur-xl border border-white/10 overflow-hidden shadow-xl">
            <button
              onClick={() => mapRef.current?.zoomIn({ duration: 220 })}
              className="w-11 h-10 flex items-center justify-center text-white active:bg-white/10 border-b border-white/10"
              aria-label="Приблизить"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              onClick={() => mapRef.current?.zoomOut({ duration: 220 })}
              className="w-11 h-10 flex items-center justify-center text-white active:bg-white/10"
              aria-label="Отдалить"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={async () => {
              const ok = await enableCompass();
              showToast(ok ? 'Компас включён' : 'Разрешите доступ к датчикам ориентации');
            }}
            className={`pointer-events-auto w-11 h-11 rounded-2xl backdrop-blur-xl border flex items-center justify-center shadow-xl active:scale-95 ${
              compassActive
                ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-300'
                : 'bg-slate-950/80 border-white/10 text-slate-300'
            }`}
            aria-label="Включить компас"
          >
            <Compass className="w-5 h-5" />
          </button>

          <button
            onClick={handleCenterGps}
            className={`pointer-events-auto h-11 px-4 rounded-2xl backdrop-blur-xl border font-bold text-xs flex items-center gap-1.5 shadow-xl active:scale-95 ${
              followGps
                ? 'bg-cyan-500 border-cyan-300 text-slate-950'
                : 'bg-slate-950/85 border-white/15 text-white'
            }`}
          >
            <Crosshair className="w-4 h-4" />
            Мой GPS
          </button>
        </div>

        {/* Opacity, Color Mode & Meter Scale Card for Active Depth Map (Collapsible) */}
        {activeCalibratedLayer && (
          <div className="pointer-events-auto rounded-2xl bg-slate-950/88 backdrop-blur-xl border border-white/10 px-3.5 py-2 shadow-xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !layerPanelCollapsed;
                  setLayerPanelCollapsed(next);
                  try {
                    localStorage.setItem('mapfish_layer_collapsed', next ? '1' : '0');
                  } catch {}
                }}
                className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5"
              >
                <span className="text-xs font-semibold text-white truncate">
                  {activeCalibratedLayer.name}
                </span>
                {layerPanelCollapsed && (
                  <span className="text-[10.5px] font-semibold text-cyan-300 shrink-0">
                    • {DEPTH_COLOR_MODES[activeCalibratedLayer.colorMode || 'original'].shortLabel} •{' '}
                    {Math.round(activeCalibratedLayer.opacity * 100)}%
                  </span>
                )}
              </button>

              <div className="flex items-center gap-2 shrink-0">
                {!layerPanelCollapsed && (
                  <>
                    <button
                      onClick={() =>
                        updateSettings({
                          ...settings,
                          showDepthLabels: !settings.showDepthLabels
                        })
                      }
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        settings.showDepthLabels
                          ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-300'
                          : 'bg-white/5 border-white/10 text-slate-400'
                      }`}
                    >
                      {settings.showDepthLabels ? 'Цифры: ВКЛ' : 'Цифры: ВЫКЛ'}
                    </button>
                    <span className="text-xs font-bold text-cyan-300">
                      {Math.round(activeCalibratedLayer.opacity * 100)}%
                    </span>
                  </>
                )}

                <button
                  onClick={() => {
                    const updated = layers.map((l) =>
                      l.id === activeCalibratedLayer.id ? { ...l, visible: !l.visible } : l
                    );
                    setLayers(updated);
                    saveLayers(updated);
                  }}
                  className="text-slate-300 p-0.5"
                  aria-label="Скрыть слой"
                >
                  {activeCalibratedLayer.visible ? (
                    <Eye className="w-4 h-4 text-cyan-400" />
                  ) : (
                    <EyeOff className="w-4 h-4" />
                  )}
                </button>

                <button
                  onClick={() => {
                    const next = !layerPanelCollapsed;
                    setLayerPanelCollapsed(next);
                    try {
                      localStorage.setItem('mapfish_layer_collapsed', next ? '1' : '0');
                    } catch {}
                  }}
                  className="w-7 h-7 rounded-lg bg-white/8 active:bg-white/20 flex items-center justify-center text-slate-200"
                  aria-label={layerPanelCollapsed ? 'Развернуть панель' : 'Свернуть панель'}
                >
                  {layerPanelCollapsed ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {!layerPanelCollapsed && (
              <>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={activeCalibratedLayer.opacity}
                  onChange={(e) => {
                    const val = Number.parseFloat(e.target.value);
                    setLayers((prev) =>
                      prev.map((l) =>
                        l.id === activeCalibratedLayer.id ? { ...l, opacity: val } : l
                      )
                    );
                  }}
                  onPointerUp={() => saveLayers(layers)}
                  onTouchEnd={() => saveLayers(layers)}
                  className="marine-slider w-full"
                />

                {/* Color Depth Mode Pills */}
                <div className="grid grid-cols-5 gap-1">
                  {(Object.keys(DEPTH_COLOR_MODES) as DepthColorMode[]).map((mode) => {
                    const current = activeCalibratedLayer.colorMode || 'original';
                    const active = current === mode;
                    return (
                      <button
                        key={mode}
                        onClick={() => {
                          const updated = layers.map((l) =>
                            l.id === activeCalibratedLayer.id ? { ...l, colorMode: mode } : l
                          );
                          setLayers(updated);
                          saveLayers(updated);
                          showToast(`Режим: ${DEPTH_COLOR_MODES[mode].label}`);
                        }}
                        className={`h-7 rounded-lg text-[9.5px] sm:text-[10.5px] font-semibold transition-colors px-0.5 truncate ${
                          active
                            ? 'bg-cyan-500 text-slate-950 font-bold'
                            : 'bg-white/8 text-slate-300 active:bg-white/15'
                        }`}
                      >
                        {DEPTH_COLOR_MODES[mode].shortLabel}
                      </button>
                    );
                  })}
                </div>

                {/* Numbered Meter Depth Scale */}
                <div className="space-y-1 pt-0.5">
                  <div
                    className="w-full h-2 rounded-full border border-white/10"
                    style={{
                      background:
                        DEPTH_COLOR_MODES[activeCalibratedLayer.colorMode || 'original']
                          .gradientCss
                    }}
                  />
                  <div className="flex items-center justify-between text-[10px] font-semibold text-slate-300 px-0.5">
                    {scaleTicks.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Bottom 5-Action Mobile Dock */}
        <div className="pointer-events-auto grid grid-cols-5 gap-1 p-1.5 rounded-2xl bg-slate-950/92 backdrop-blur-2xl border border-white/10 shadow-2xl">
          <button
            onClick={cycleBaseMap}
            className="h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 active:bg-white/10"
          >
            <Layers className="w-4 h-4 text-cyan-400" />
            <span className="text-[10.5px] font-medium truncate max-w-full px-1">
              {BASE_MAP_META[settings.baseMapType].label}
            </span>
          </button>

          <button
            onClick={() => setActiveSheet('layers')}
            className="h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 active:bg-white/10"
          >
            <Sliders className="w-4 h-4 text-cyan-400" />
            <span className="text-[10.5px] font-medium">Глубины</span>
          </button>

          <button
            onClick={() => setActiveSheet('weather')}
            className="h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 active:bg-white/10"
          >
            <CloudSun className="w-4 h-4 text-sky-400" />
            <span className="text-[10.5px] font-medium truncate max-w-full px-0.5">
              {weather
                ? `${weather.current.temperatureC > 0 ? '+' : ''}${Math.round(weather.current.temperatureC)}° Погода`
                : 'Погода'}
            </span>
          </button>

          <button
            onClick={() => setActiveSheet('waypoints')}
            className="h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 active:bg-white/10"
          >
            <MapPin className="w-4 h-4 text-amber-400" />
            <span className="text-[10.5px] font-medium">Точки ({waypoints.length})</span>
          </button>

          <button
            onClick={() => {
              if (gnss) {
                setActiveSheet({
                  type: 'addWaypoint',
                  lat: gnss.latitude,
                  lon: gnss.longitude
                });
              } else {
                const c = mapRef.current?.getCenter();
                setActiveSheet({
                  type: 'addWaypoint',
                  lat: c?.lat ?? 54.485,
                  lon: c?.lng ?? 27.135
                });
              }
            }}
            className="h-12 rounded-xl bg-cyan-500 active:bg-cyan-400 text-slate-950 flex flex-col items-center justify-center gap-0.5 font-bold"
          >
            <Plus className="w-4 h-4" />
            <span className="text-[10.5px]">Точка</span>
          </button>
        </div>
      </div>

      {/* Bottom Sheets */}
      {activeSheet === 'search' && (
        <SearchSheet
          layers={layers}
          waypoints={waypoints}
          onSelect={(res: SearchResult) => {
            setFollowGps(false);
            mapRef.current?.flyTo({
              center: [res.longitude, res.latitude],
              zoom: res.zoom,
              duration: 550
            });
            setActiveSheet(null);
          }}
          onClose={() => setActiveSheet(null)}
        />
      )}

      {activeSheet === 'layers' && (
        <LayersSheet
          layers={layers}
          onImportFile={handleImportLayerFile}
          onToggleVisible={(id) => {
            const updated = layers.map((l) =>
              l.id === id ? { ...l, visible: !l.visible } : l
            );
            setLayers(updated);
            saveLayers(updated);
          }}
          onFocusLayer={(layer) => {
            const bounds = getLayerBoundsAndCenter(layer);
            if (!bounds) {
              showToast('Сначала привяжите карту по точкам');
              return;
            }
            setFollowGps(false);
            mapRef.current?.fitBounds(
              [
                [bounds.minLon, bounds.minLat],
                [bounds.maxLon, bounds.maxLat]
              ],
              { padding: { top: 140, bottom: 215, left: 24, right: 24 }, duration: 550, maxZoom: 15 }
            );
            setActiveSheet(null);
          }}
          onCalibrateLayer={(layer) => {
            setActiveSheet(null);
            setCalibratingLayerId(layer.id);
          }}
          onDeleteLayer={(id) => {
            const updated = layers.filter((l) => l.id !== id);
            setLayers(updated);
            saveLayers(updated);
          }}
          onClose={() => setActiveSheet(null)}
        />
      )}

      {activeSheet === 'weather' && (
        <WeatherSheet
          weather={weather}
          loading={weatherLoading}
          error={weatherError}
          hasGps={Boolean(gnss)}
          mode={weatherMode}
          onChangeMode={(nextMode) => {
            setWeatherMode(nextMode);
            refreshWeather(nextMode);
          }}
          onRefresh={() => refreshWeather()}
          onClose={() => setActiveSheet(null)}
        />
      )}

      {activeSheet === 'waypoints' && (
        <WaypointsSheet
          waypoints={waypoints}
          gnss={gnss}
          onAddNew={() => {
            if (gnss) {
              setActiveSheet({
                type: 'addWaypoint',
                lat: gnss.latitude,
                lon: gnss.longitude
              });
            } else {
              const c = mapRef.current?.getCenter();
              setActiveSheet({
                type: 'addWaypoint',
                lat: c?.lat ?? 54.485,
                lon: c?.lng ?? 27.135
              });
            }
          }}
          onFocus={(wp) => {
            setFollowGps(false);
            mapRef.current?.flyTo({
              center: [wp.longitude, wp.latitude],
              zoom: 16,
              duration: 450
            });
            setActiveSheet(null);
          }}
          onNavigate={(wp) => {
            setTargetWaypointId(wp.id);
            setActiveSheet(null);
          }}
          onDelete={(id) => {
            const updated = waypoints.filter((w) => w.id !== id);
            setWaypoints(updated);
            saveWaypoints(updated);
            if (targetWaypointId === id) setTargetWaypointId(null);
          }}
          onClose={() => setActiveSheet(null)}
        />
      )}

      {activeSheet === 'settings' && (
        <SettingsSheet
          settings={settings}
          onUpdateSettings={updateSettings}
          onDownloadOfflineArea={async (onProgress, signal) => {
            const map = mapRef.current;
            if (!map) throw new Error('Карта не готова');
            const bounds = map.getBounds();
            const curZoom = Math.floor(map.getZoom());
            const minZoom = Math.max(10, Math.min(14, curZoom));
            const maxZoom = Math.min(17, Math.max(14, curZoom + 3));

            const urls = enumerateTileUrls(
              {
                west: bounds.getWest(),
                south: bounds.getSouth(),
                east: bounds.getEast(),
                north: bounds.getNorth()
              },
              minZoom,
              maxZoom,
              settings.baseMapType
            );
            if (urls.length > 1500) {
              throw new Error(
                `Слишком большая область (${urls.length} тайлов). Приблизьте карту ближе к озеру (до 1500 тайлов).`
              );
            }
            return downloadTilesForOffline(urls, onProgress, signal);
          }}
          onClearTileCache={clearTileCache}
          onClose={() => setActiveSheet(null)}
        />
      )}

      {typeof activeSheet === 'object' && activeSheet?.type === 'addWaypoint' && (
        <AddWaypointSheet
          latitude={activeSheet.lat}
          longitude={activeSheet.lon}
          initialDepth={activeSheet.initialDepth}
          onSave={(draft) => {
            const wp: Waypoint = {
              ...draft,
              id: crypto.randomUUID(),
              createdAt: Date.now()
            };
            const updated = [...waypoints, wp];
            setWaypoints(updated);
            saveWaypoints(updated);
            setActiveSheet(null);
            showToast(`Точка «${wp.name}» сохранена`);
          }}
          onClose={() => setActiveSheet(null)}
        />
      )}

      {typeof activeSheet === 'object' &&
        activeSheet?.type === 'waypointDetail' &&
        (() => {
          const wp = waypoints.find((w) => w.id === activeSheet.waypointId);
          if (!wp) return null;
          return (
            <WaypointDetailSheet
              waypoint={wp}
              gnss={gnss}
              onNavigate={() => {
                setTargetWaypointId(wp.id);
                setActiveSheet(null);
              }}
              onDelete={() => {
                const updated = waypoints.filter((w) => w.id !== wp.id);
                setWaypoints(updated);
                saveWaypoints(updated);
                if (targetWaypointId === wp.id) setTargetWaypointId(null);
                setActiveSheet(null);
              }}
              onClose={() => setActiveSheet(null)}
            />
          );
        })()}

      {/* Fullscreen Calibration Modal */}
      {calibratingLayer && (
        <CalibrationModal
          layer={calibratingLayer}
          initialBaseMap={settings.baseMapType}
          initialCenter={
            mapRef.current
              ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat]
              : [27.135, 54.485]
          }
          gnss={gnss}
          onSave={(pts) => handleSaveCalibration(calibratingLayer.id, pts)}
          onClose={() => setCalibratingLayerId(null)}
        />
      )}
    </div>
  );
}
export default App;
