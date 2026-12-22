export type BaseMapType = 'hybrid' | 'satellite' | 'osm' | 'topo';

export type DepthColorMode = 'relief' | 'original' | 'thermal' | 'sonar' | 'shallow_alert';

export const DEPTH_COLOR_MODES: Record<
  DepthColorMode,
  { label: string; shortLabel: string; gradientCss: string }
> = {
  relief: {
    label: 'Рельеф (шаг 0.5 м)',
    shortLabel: 'Рельеф',
    gradientCss:
      'linear-gradient(90deg, #b80202 0%, #ff6600 18%, #ffcc00 34%, #ffffcc 50%, #ccffff 62%, #6699ff 76%, #0066ff 90%, #0000ff 100%)',
  },
  original: {
    label: 'Оригинал',
    shortLabel: 'Ориг.',
    gradientCss: 'linear-gradient(90deg, #93c5fd, #3b82f6, #1e3a8a)'
  },
  thermal: {
    label: 'Бордо-Оранж (Ямы)',
    shortLabel: 'Бордо',
    gradientCss: 'linear-gradient(90deg, #fef08a, #fb923c, #ea3838, #9f1239, #4c0522)'
  },
  sonar: {
    label: 'Эхолот',
    shortLabel: 'Эхолот',
    gradientCss: 'linear-gradient(90deg, #67e8f9, #10b981, #f59e0b, #dc2626, #581c87)'
  },
  shallow_alert: {
    label: 'Мель красным',
    shortLabel: 'Мель',
    gradientCss: 'linear-gradient(90deg, #7f1d1d, #ef4444, #fb923c, #38bdf8, #1e3a8a)'
  }
};

export interface ControlPoint {
  id: string;
  imageNormX: number; // 0..1
  imageNormY: number; // 0..1
  latitude: number;
  longitude: number;
}

export interface ScoreCalibration {
  minScore: number;
  maxScore: number;
  minDepth: number;
  maxDepth: number;
  visualMaxScore?: number;
}

export interface DepthLayer {
  id: string;
  name: string;
  imageDataUrl: string;
  imageWidth: number;
  imageHeight: number;
  opacity: number;
  visible: boolean;
  colorMode?: DepthColorMode;
  maxDepthMeters?: number;
  contoursUrl?: string;
  scoreCalibration?: ScoreCalibration;
  controlPoints: ControlPoint[];
  createdAt: number;
}

export type WaypointCategory = 'hole' | 'dropoff' | 'snag' | 'spot' | 'launch';

export const WAYPOINT_META: Record<
  WaypointCategory,
  { label: string; color: string; bgClass: string }
> = {
  hole: { label: 'Яма', color: '#06B6D4', bgClass: 'bg-cyan-500' },
  dropoff: { label: 'Бровка', color: '#F59E0B', bgClass: 'bg-amber-500' },
  snag: { label: 'Коряга', color: '#EF4444', bgClass: 'bg-red-500' },
  spot: { label: 'Точка', color: '#22C55E', bgClass: 'bg-emerald-500' },
  launch: { label: 'Спуск', color: '#A855F7', bgClass: 'bg-purple-500' }
};

export interface Waypoint {
  id: string;
  name: string;
  category: WaypointCategory;
  depthMeters: number | null;
  note: string;
  latitude: number;
  longitude: number;
  createdAt: number;
}

export interface GnssSnapshot {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps: number;
  headingDeg: number | null;
  timestampMs: number;
}

export interface AppSettings {
  baseMapType: BaseMapType;
  gpsSmoothing: boolean;
  keepScreenOn: boolean;
  showAccuracyCircle: boolean;
  showWaypointLabels: boolean;
  showDepthLabels: boolean;
}

export interface SearchResult {
  title: string;
  subtitle: string;
  latitude: number;
  longitude: number;
  zoom: number;
  badge: string;
}

export interface PressurePoint {
  timeIso: string;
  timestampMs: number;
  pressureMmHg: number;
  pressureHpa: number;
  tempC: number;
  isForecast: boolean;
}

export interface WeatherCurrent {
  temperatureC: number;
  apparentTempC: number;
  humidityPct: number;
  windSpeedMs: number;
  windGustsMs: number;
  windDirectionDeg: number;
  pressureMmHg: number;
  pressureHpa: number;
  cloudCoverPct: number;
  precipitationMm: number;
  weatherCode: number;
  timeIso: string;
}

export interface RegionalWeather {
  placeName: string;
  latitude: number;
  longitude: number;
  source: 'gps' | 'map';
  current: WeatherCurrent;
  pressureHistory: PressurePoint[];
  fetchedAtMs: number;
}
