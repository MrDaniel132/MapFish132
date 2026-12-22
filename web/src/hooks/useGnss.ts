import { useCallback, useEffect, useRef, useState } from 'react';
import type { GnssSnapshot } from '../types';
import { distanceMeters } from '../utils/geoMath';

class WebGeoSmoother {
  private hasState = false;
  private lat = 0;
  private lon = 0;
  private acc = 999;
  private lastMs = 0;

  reset() {
    this.hasState = false;
    this.acc = 999;
    this.lastMs = 0;
  }

  update(
    rawLat: number,
    rawLon: number,
    rawAcc: number,
    speedMps: number,
    ts: number,
    enabled: boolean
  ): [number, number, number] {
    const safeAcc = Math.max(1, rawAcc);
    if (!enabled || !this.hasState) {
      this.hasState = true;
      this.lat = rawLat;
      this.lon = rawLon;
      this.acc = safeAcc;
      this.lastMs = ts;
      return [rawLat, rawLon, safeAcc];
    }

    const age = ts - this.lastMs;
    if (age < 10_000 && this.acc < 12 && safeAcc > 45) {
      return [this.lat, this.lon, this.acc];
    }

    const dist = distanceMeters(this.lat, this.lon, rawLat, rawLon);
    let alpha = 0.4;
    if (age > 12_000) alpha = 1;
    else if (dist > Math.max(safeAcc * 1.6, 5)) alpha = 0.85;
    else if (speedMps >= 1.2) alpha = 0.78;
    else if (speedMps >= 0.5) alpha = 0.55;
    else alpha = Math.min(0.55, Math.max(0.2, this.acc / (this.acc + safeAcc)));

    this.lat += alpha * (rawLat - this.lat);
    this.lon += alpha * (rawLon - this.lon);
    this.acc = Math.max(1, this.acc + alpha * (safeAcc - this.acc));
    this.lastMs = ts;
    return [this.lat, this.lon, this.acc];
  }
}

export function useGnss(smoothingEnabled: boolean) {
  const [gnss, setGnss] = useState<GnssSnapshot | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [compassDeg, setCompassDeg] = useState<number>(0);
  const [compassActive, setCompassActive] = useState<boolean>(false);

  const smootherRef = useRef(new WebGeoSmoother());
  const smoothingRef = useRef(smoothingEnabled);

  useEffect(() => {
    smoothingRef.current = smoothingEnabled;
    if (!smoothingEnabled) smootherRef.current.reset();
  }, [smoothingEnabled]);

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setGpsError('Геолокация не поддерживается браузером');
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError(null);
        const speed = pos.coords.speed ?? 0;
        const [lat, lon, acc] = smootherRef.current.update(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy ?? 20,
          speed,
          pos.timestamp || Date.now(),
          smoothingRef.current
        );
        setGnss({
          latitude: lat,
          longitude: lon,
          accuracyMeters: acc,
          speedMps: speed,
          headingDeg: pos.coords.heading ?? null,
          timestampMs: pos.timestamp || Date.now()
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Нет доступа к GPS — разрешите геолокацию в Safari/настройках');
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError('Поиск спутников…');
        } else {
          setGpsError('Таймаут GPS — выйдите на открытое небо');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 15000
      }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  const enableCompass = useCallback(async () => {
    // iOS 13+ requires explicit user-gesture permission for DeviceOrientationEvent.
    const doe = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof doe?.requestPermission === 'function') {
      try {
        const res = await doe.requestPermission();
        if (res !== 'granted') return false;
      } catch {
        return false;
      }
    }
    setCompassActive(true);
    return true;
  }, []);

  useEffect(() => {
    if (!compassActive) return;

    const handler = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number })
        .webkitCompassHeading;
      let deg: number | null = null;
      if (typeof webkitHeading === 'number' && !Number.isNaN(webkitHeading)) {
        deg = webkitHeading;
      } else if (typeof ev.alpha === 'number') {
        deg = (360 - ev.alpha) % 360;
      }
      if (deg !== null) {
        setCompassDeg(((deg % 360) + 360) % 360);
      }
    };

    window.addEventListener('deviceorientation', handler, true);
    return () => window.removeEventListener('deviceorientation', handler, true);
  }, [compassActive]);

  return { gnss, gpsError, compassDeg, compassActive, enableCompass };
}
