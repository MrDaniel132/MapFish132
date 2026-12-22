import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { Check, Crosshair, Layers, Plus, RotateCcw, Undo2, X } from 'lucide-react';
import type { BaseMapType, ControlPoint, DepthLayer, GnssSnapshot } from '../types';
import { computeImageQuadCorners, validateCalibrationGeometry } from '../utils/geoMath';
import { BASE_MAP_META, BASE_MAP_ORDER, createBaseStyle } from '../utils/mapTiles';
import { TouchZoomImage, type TouchZoomImageHandle } from './TouchZoomImage';

interface Props {
  layer: DepthLayer;
  initialBaseMap: BaseMapType;
  initialCenter: [number, number]; // [lon, lat]
  gnss: GnssSnapshot | null;
  onSave: (points: ControlPoint[]) => void;
  onClose: () => void;
}

export const CalibrationModal: React.FC<Props> = ({
  layer,
  initialBaseMap,
  initialCenter,
  gnss,
  onSave,
  onClose
}) => {
  const [points, setPoints] = useState<ControlPoint[]>(() => [...layer.controlPoints]);
  const [baseMap, setBaseMap] = useState<BaseMapType>(initialBaseMap);
  const [splitMode, setSplitMode] = useState<'even' | 'map' | 'image'>('even');
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const imageViewRef = useRef<TouchZoomImageHandle>(null);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    const startCenter: [number, number] =
      layer.controlPoints.length > 0
        ? [layer.controlPoints[0].longitude, layer.controlPoints[0].latitude]
        : initialCenter;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: createBaseStyle(baseMap),
      center: startCenter,
      zoom: layer.controlPoints.length > 0 ? 13 : 11,
      attributionControl: false
    });
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const syncOverlay = () => {
      if (!map.isStyleLoaded()) return;
      const quad = computeImageQuadCorners(points);
      const existing = map.getSource('calib-preview') as maplibregl.ImageSource | undefined;
      if (quad) {
        if (existing) {
          existing.setCoordinates(quad);
        } else {
          map.addSource('calib-preview', {
            type: 'image',
            url: layer.imageDataUrl,
            coordinates: quad
          });
          map.addLayer({
            id: 'calib-preview-layer',
            type: 'raster',
            source: 'calib-preview',
            paint: { 'raster-opacity': 0.55, 'raster-fade-duration': 0 }
          });
        }
      } else if (existing) {
        if (map.getLayer('calib-preview-layer')) map.removeLayer('calib-preview-layer');
        map.removeSource('calib-preview');
      }
    };

    syncOverlay();
    map.once('styledata', syncOverlay);
  }, [points, layer.imageDataUrl, baseMap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = points.map((cp, idx) => {
      const el = document.createElement('div');
      el.className =
        'w-[26px] h-[26px] rounded-full bg-amber-400 border-2 border-white text-slate-950 font-bold text-xs flex items-center justify-center shadow-lg';
      el.textContent = String(idx + 1);
      return new maplibregl.Marker({ element: el })
        .setLngLat([cp.longitude, cp.latitude])
        .addTo(map);
    });
  }, [points]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) {
      map.resize();
    }
  }, [splitMode]);

  const handleSwitchBase = () => {
    const next = BASE_MAP_ORDER[(BASE_MAP_ORDER.indexOf(baseMap) + 1) % BASE_MAP_ORDER.length];
    setBaseMap(next);
    mapRef.current?.setStyle(createBaseStyle(next));
  };

  const handleAddPoint = () => {
    if (points.length >= 4) return;
    const map = mapRef.current;
    const norm = imageViewRef.current?.getCenterNormalized();
    if (!map || !norm) return;
    const center = map.getCenter();
    setPoints((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        imageNormX: norm.x,
        imageNormY: norm.y,
        latitude: center.lat,
        longitude: center.lng
      }
    ]);
    setWarningMsg(null);
  };

  const handleSave = () => {
    const warn = validateCalibrationGeometry(points);
    if (points.length < 2) {
      setWarningMsg(warn);
      return;
    }
    if (warn && !warningMsg) {
      setWarningMsg(`${warn} Нажмите «Сохранить» ещё раз, если хотите сохранить так.`);
      return;
    }
    onSave(points);
  };

  const topFlex =
    splitMode === 'even' ? 'flex-1' : splitMode === 'map' ? 'flex-[2.6]' : 'flex-[0.9]';
  const botFlex =
    splitMode === 'even' ? 'flex-1' : splitMode === 'image' ? 'flex-[2.6]' : 'flex-[0.9]';

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#09111E] max-w-[480px] mx-auto">
      {/* Header */}
      <div className="pt-[max(12px,env(safe-area-inset-top))] px-3 pb-2.5 bg-slate-900/95 border-b border-white/10 flex items-center gap-2">
        <button
          onClick={onClose}
          className="w-10 h-10 rounded-xl bg-white/5 active:bg-white/15 flex items-center justify-center text-slate-300"
          aria-label="Закрыть"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate">{layer.name}</div>
          <div className="text-xs text-cyan-400">
            Точек: {points.length}/4{' '}
            {points.length < 2
              ? '(нужно мин. 2, лучше 4)'
              : points.length < 4
                ? '(можно ещё для точности)'
                : '(максимальная точность)'}
          </div>
        </div>

        <button
          onClick={handleSave}
          className="h-10 px-3.5 rounded-xl bg-emerald-500 active:bg-emerald-600 text-slate-950 font-semibold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
        >
          <Check className="w-4 h-4" />
          Готово
        </button>
      </div>

      {warningMsg && (
        <div className="px-3 py-2 bg-amber-500/20 border-b border-amber-400/40 text-amber-200 text-xs">
          {warningMsg}
        </div>
      )}

      {/* Top Half: Base Map */}
      <div className={`relative ${topFlex} min-h-0 transition-all duration-200`}>
        <div ref={mapContainerRef} className="w-full h-full" />

        {/* Fixed red center crosshair */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="relative w-12 h-12 flex items-center justify-center">
            <div className="absolute w-12 h-[2px] bg-rose-500 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
            <div className="absolute h-12 w-[2px] bg-rose-500 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
            <div className="w-5 h-5 rounded-full border-2 border-rose-400 shadow-[0_0_8px_rgba(0,0,0,0.85)]" />
          </div>
        </div>

        <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-slate-950/80 backdrop-blur border border-white/10 text-[11px] text-slate-200 pointer-events-none">
          1. Наведите прицел на ориентир на карте
        </div>

        <div className="absolute top-2.5 right-2.5 flex gap-1.5">
          {gnss && (
            <button
              onClick={() =>
                mapRef.current?.flyTo({
                  center: [gnss.longitude, gnss.latitude],
                  zoom: 14,
                  duration: 450
                })
              }
              className="h-8 px-2.5 rounded-lg bg-slate-950/85 backdrop-blur border border-white/15 text-[11px] font-medium text-cyan-300 flex items-center gap-1 active:scale-95"
            >
              <Crosshair className="w-3.5 h-3.5" />
              GPS
            </button>
          )}
          <button
            onClick={handleSwitchBase}
            className="h-8 px-2.5 rounded-lg bg-slate-950/85 backdrop-blur border border-white/15 text-[11px] font-medium text-white flex items-center gap-1 active:scale-95"
          >
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            {BASE_MAP_META[baseMap].label}
          </button>
        </div>
      </div>

      {/* Middle Action Strip */}
      <div className="px-2.5 py-2 bg-slate-900 border-y border-white/10 flex items-center gap-2">
        <button
          onClick={() => setPoints((p) => p.slice(0, -1))}
          disabled={points.length === 0}
          className="h-10 px-3 rounded-xl bg-white/5 disabled:opacity-35 text-slate-200 text-xs font-medium flex items-center gap-1 active:bg-white/15"
        >
          <Undo2 className="w-4 h-4" />
          Убрать
        </button>

        <button
          onClick={handleAddPoint}
          disabled={points.length >= 4}
          className="flex-1 h-10 px-3 rounded-xl bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400 active:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-cyan-500/20"
        >
          <Plus className="w-4 h-4" />
          {points.length >= 4 ? 'Все 4 точки заданы' : `Зафиксировать пару (${points.length + 1}/4)`}
        </button>

        <button
          onClick={() =>
            setSplitMode((m) => (m === 'even' ? 'map' : m === 'map' ? 'image' : 'even'))
          }
          className="h-10 px-3 rounded-xl bg-white/5 text-cyan-300 text-xs font-semibold active:bg-white/15"
        >
          {splitMode === 'even' ? '50/50' : splitMode === 'map' ? 'Карта' : 'Схема'}
        </button>
      </div>

      {/* Bottom Half: Depth Image */}
      <div className={`relative ${botFlex} min-h-0 transition-all duration-200 pb-[env(safe-area-inset-bottom)]`}>
        <TouchZoomImage
          ref={imageViewRef}
          src={layer.imageDataUrl}
          imageWidth={layer.imageWidth}
          imageHeight={layer.imageHeight}
          points={points}
        />

        <div className="pointer-events-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-slate-950/80 backdrop-blur border border-white/10 text-[11px] text-slate-200">
          2. Наведите прицел на тот же ориентир на схеме
        </div>

        <button
          onClick={() => imageViewRef.current?.fit()}
          className="absolute top-2.5 right-2.5 h-8 px-2.5 rounded-lg bg-slate-950/85 backdrop-blur border border-white/15 text-[11px] font-medium text-slate-200 flex items-center gap-1 active:scale-95"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Сброс
        </button>
      </div>
    </div>
  );
};
