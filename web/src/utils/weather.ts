import type { PressurePoint, RegionalWeather } from '../types';

const HPA_TO_MMHG = 0.75006156;
const WEATHER_CACHE_KEY = 'mapfish_last_weather_v1';

export function hpaToMmHg(hpa: number): number {
  return Math.round(hpa * HPA_TO_MMHG * 10) / 10;
}

export function windDegToCompassRu(deg: number): string {
  const dirs = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
  const normalized = ((deg % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

export function describeWeatherCodeRu(code: number): {
  label: string;
  emoji: string;
} {
  if (code === 0) return { label: 'Ясно', emoji: '☀️' };
  if (code === 1) return { label: 'Малооблачно', emoji: '🌤️' };
  if (code === 2) return { label: 'Переменная облачность', emoji: '⛅' };
  if (code === 3) return { label: 'Пасмурно', emoji: '☁️' };
  if (code === 45 || code === 48) return { label: 'Туман', emoji: '🌫️' };
  if (code >= 51 && code <= 57) return { label: 'Морось', emoji: '🌦️' };
  if (code >= 61 && code <= 67) return { label: 'Дождь', emoji: '🌧️' };
  if (code >= 71 && code <= 77) return { label: 'Снег', emoji: '❄️' };
  if (code >= 80 && code <= 82) return { label: 'Ливень', emoji: '🌧️' };
  if (code === 85 || code === 86) return { label: 'Снегопад', emoji: '🌨️' };
  if (code >= 95) return { label: 'Гроза', emoji: '⛈️' };
  return { label: 'Облачно', emoji: '☁️' };
}

export function analyzePressureTrend(
  history: PressurePoint[],
  currentMmHg: number
): { delta12h: number; status: string; biteHint: string; colorClass: string } {
  const pastPoints = history.filter((p) => !p.isForecast);
  if (pastPoints.length < 13) {
    return {
      delta12h: 0,
      status: 'Стабильное',
      biteHint: 'Ровный фон давления — благоприятно для рыбалки',
      colorClass: 'text-emerald-400'
    };
  }
  const ref = pastPoints[Math.max(0, pastPoints.length - 13)];
  const delta = Math.round((currentMmHg - ref.pressureMmHg) * 10) / 10;

  if (Math.abs(delta) <= 1.8) {
    return {
      delta12h: delta,
      status: 'Стабильное',
      biteHint: 'Давление держится ровно за 12 ч — отличный фон для клёва',
      colorClass: 'text-emerald-400'
    };
  }
  if (delta > 1.8) {
    return {
      delta12h: delta,
      status: `Растёт (+${delta.toFixed(1)} мм)`,
      biteHint:
        delta > 4.5
          ? 'Резкий рост давления — мирная рыба может быть пассивна'
          : 'Плавный рост — часто активизируется окунь и судак',
      colorClass: delta > 4.5 ? 'text-amber-400' : 'text-cyan-300'
    };
  }
  return {
    delta12h: delta,
    status: `Падает (${delta.toFixed(1)} мм)`,
    biteHint:
      delta < -4.5
        ? 'Резкое падение к непогоде — щука часто выходит перед сломом'
        : 'Плавное снижение — хороший шанс по щуке и лещу',
    colorClass: delta < -4.5 ? 'text-rose-400' : 'text-amber-300'
  };
}

async function reverseGeocodeName(lat: number, lon: number): Promise<string> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=11&accept-language=ru`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) throw new Error('nominatim');
    const data = (await res.json()) as {
      name?: string;
      address?: Record<string, string>;
      display_name?: string;
    };
    const addr = data.address || {};
    const primary =
      data.name ||
      addr.village ||
      addr.town ||
      addr.city ||
      addr.municipality ||
      addr.county;
    const secondary = addr.county || addr.state;
    if (primary && secondary && primary !== secondary) {
      return `${primary}, ${secondary}`;
    }
    if (primary) return primary;
    if (data.display_name) {
      return data.display_name.split(',').slice(0, 2).join(',').trim();
    }
  } catch {
    // Fallback to clean coordinates below
  }
  return `${lat.toFixed(3)}° N, ${lon.toFixed(3)}° E`;
}

export function loadCachedWeather(): RegionalWeather | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as RegionalWeather;
  } catch {
    return null;
  }
}

export async function fetchRegionalWeather(
  lat: number,
  lon: number,
  source: 'gps' | 'map'
): Promise<RegionalWeather> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&hourly=surface_pressure,temperature_2m` +
    `&wind_speed_unit=ms&past_days=5&forecast_days=1&timezone=auto`;

  const [meteoRes, placeName] = await Promise.all([
    fetch(url),
    reverseGeocodeName(lat, lon)
  ]);

  if (!meteoRes.ok) {
    throw new Error(`Ошибка сервера погоды (${meteoRes.status})`);
  }

  const data = (await meteoRes.json()) as {
    current: {
      time: string;
      temperature_2m: number;
      relative_humidity_2m: number;
      apparent_temperature: number;
      precipitation: number;
      weather_code: number;
      cloud_cover: number;
      surface_pressure: number;
      wind_speed_10m: number;
      wind_direction_10m: number;
      wind_gusts_10m: number;
    };
    hourly: {
      time: string[];
      surface_pressure: (number | null)[];
      temperature_2m: (number | null)[];
    };
  };

  const c = data.current;
  const nowMs = Date.parse(c.time) || Date.now();

  const pressureHistory: PressurePoint[] = [];
  const times = data.hourly?.time || [];
  const pressures = data.hourly?.surface_pressure || [];
  const temps = data.hourly?.temperature_2m || [];

  for (let i = 0; i < times.length; i++) {
    const pHpa = pressures[i];
    if (pHpa == null || !Number.isFinite(pHpa)) continue;
    const ts = Date.parse(times[i]);
    pressureHistory.push({
      timeIso: times[i],
      timestampMs: Number.isFinite(ts) ? ts : nowMs,
      pressureHpa: pHpa,
      pressureMmHg: hpaToMmHg(pHpa),
      tempC: temps[i] ?? c.temperature_2m,
      isForecast: Number.isFinite(ts) ? ts > nowMs + 30 * 60_000 : false
    });
  }

  const result: RegionalWeather = {
    placeName,
    latitude: lat,
    longitude: lon,
    source,
    current: {
      temperatureC: c.temperature_2m,
      apparentTempC: c.apparent_temperature,
      humidityPct: c.relative_humidity_2m,
      windSpeedMs: c.wind_speed_10m,
      windGustsMs: c.wind_gusts_10m,
      windDirectionDeg: c.wind_direction_10m,
      pressureHpa: Math.round(c.surface_pressure),
      pressureMmHg: hpaToMmHg(c.surface_pressure),
      cloudCoverPct: c.cloud_cover,
      precipitationMm: c.precipitation,
      weatherCode: c.weather_code,
      timeIso: c.time
    },
    pressureHistory,
    fetchedAtMs: Date.now()
  };

  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(result));
  } catch {
    // Ignore storage quota issues
  }

  return result;
}
