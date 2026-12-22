import React, { useMemo, useRef, useState } from 'react';
import {
  CloudRain,
  Compass,
  Droplets,
  Gauge,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Wind,
  X
} from 'lucide-react';
import type { PressurePoint, RegionalWeather } from '../types';
import {
  analyzePressureTrend,
  describeWeatherCodeRu,
  windDegToCompassRu
} from '../utils/weather';

function formatDayShortRu(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(5, 10);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
}

function formatDateTimeRu(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

const PressureChart: React.FC<{
  points: PressurePoint[];
  currentMmHg: number;
}> = ({ points, currentMmHg }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = 360;
  const H = 165;
  const padL = 34;
  const padR = 12;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const stats = useMemo(() => {
    if (points.length === 0) return null;
    const vals = points.map((p) => p.pressureMmHg);
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const minV = Math.floor(rawMin - 1.5);
    const maxV = Math.ceil(rawMax + 1.5);
    const span = Math.max(4, maxV - minV);

    const xOf = (idx: number) =>
      padL + (idx / Math.max(1, points.length - 1)) * plotW;
    const yOf = (val: number) =>
      padT + (1 - (val - minV) / span) * plotH;

    let nowIdx = points.findIndex((p) => p.isForecast);
    if (nowIdx === -1) nowIdx = points.length - 1;
    else nowIdx = Math.max(0, nowIdx - 1);

    const pastPts = points.slice(0, nowIdx + 1);
    const futPts = points.slice(nowIdx);

    const pastPath = pastPts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.pressureMmHg).toFixed(1)}`)
      .join(' ');

    const areaPath =
      pastPts.length > 1
        ? `${pastPath} L${xOf(nowIdx).toFixed(1)},${(padT + plotH).toFixed(1)} L${xOf(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
        : '';

    const futPath =
      futPts.length > 1
        ? futPts
            .map(
              (p, i) =>
                `${i === 0 ? 'M' : 'L'}${xOf(nowIdx + i).toFixed(1)},${yOf(p.pressureMmHg).toFixed(1)}`
            )
            .join(' ')
        : '';

    // Pick ~5 midnight/day ticks across history
    const dayTicks: Array<{ idx: number; label: string }> = [];
    let lastDay = '';
    for (let i = 0; i < points.length; i++) {
      const dayKey = points[i].timeIso.slice(0, 10);
      if (dayKey !== lastDay) {
        lastDay = dayKey;
        dayTicks.push({ idx: i, label: formatDayShortRu(points[i].timeIso) });
      }
    }

    const midV = Math.round((minV + maxV) / 2);
    return {
      minV,
      maxV,
      midV,
      rawMin,
      rawMax,
      nowIdx,
      pastPath,
      areaPath,
      futPath,
      dayTicks,
      xOf,
      yOf
    };
  }, [points, plotW, plotH]);

  if (!stats) {
    return (
      <div className="h-36 flex items-center justify-center text-xs text-slate-400">
        Нет почасовых данных давления
      </div>
    );
  }

  const handlePointer = (clientX: number) => {
    const el = svgRef.current;
    if (!el || points.length === 0) return;
    const rect = el.getBoundingClientRect();
    const relX = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
    const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
    const idx = Math.round(ratio * (points.length - 1));
    setHoverIdx(idx);
  };

  const activeIdx = hoverIdx ?? stats.nowIdx;
  const activePt = points[activeIdx] || points[stats.nowIdx];

  return (
    <div className="rounded-2xl bg-slate-950/75 border border-white/10 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold text-white">
            Атмосферное давление (5 дней + сутки)
          </div>
          <div className="text-[11px] text-cyan-300 font-medium mt-0.5">
            {activePt
              ? `${formatDateTimeRu(activePt.timeIso)}${activePt.isForecast ? ' (прогноз)' : ''} — ${activePt.pressureMmHg.toFixed(1)} мм рт. ст. (${activePt.tempC > 0 ? '+' : ''}${activePt.tempC.toFixed(1)}°C)`
              : `${currentMmHg.toFixed(1)} мм рт. ст.`}
          </div>
        </div>
        <div className="text-right text-[10px] text-slate-400 shrink-0">
          <div>Макс: {stats.rawMax.toFixed(0)}</div>
          <div>Мин: {stats.rawMin.toFixed(0)}</div>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-40 touch-none select-none"
        onPointerDown={(e) => {
          (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
          handlePointer(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'touch') {
            handlePointer(e.clientX);
          }
        }}
        onPointerUp={() => setHoverIdx(null)}
        onPointerCancel={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="pressureGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal Y grid lines (mmHg) */}
        {[stats.minV, stats.midV, stats.maxV].map((val) => {
          const y = stats.yOf(val);
          return (
            <g key={val}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 5}
                y={y + 3.5}
                textAnchor="end"
                fill="#94A3B8"
                fontSize="9.5"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Vertical Day separators & labels */}
        {stats.dayTicks.map((t) => {
          const x = stats.xOf(t.idx);
          return (
            <g key={`${t.idx}-${t.label}`}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke="rgba(255,255,255,0.06)"
              />
              <text
                x={Math.min(W - 18, Math.max(padL + 10, x + 2))}
                y={H - 7}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize="9"
              >
                {t.label}
              </text>
            </g>
          );
        })}

        {/* Past 5 days filled area & curve */}
        {stats.areaPath && <path d={stats.areaPath} fill="url(#pressureGrad)" />}
        {stats.pastPath && (
          <path
            d={stats.pastPath}
            fill="none"
            stroke="#22D3EE"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Next 24h forecast dashed curve */}
        {stats.futPath && (
          <path
            d={stats.futPath}
            fill="none"
            stroke="#F59E0B"
            strokeWidth="2"
            strokeDasharray="4 3"
          />
        )}

        {/* "Now" vertical marker */}
        <line
          x1={stats.xOf(stats.nowIdx)}
          y1={padT}
          x2={stats.xOf(stats.nowIdx)}
          y2={padT + plotH}
          stroke="#F59E0B"
          strokeOpacity="0.65"
          strokeWidth="1.2"
        />
        <text
          x={stats.xOf(stats.nowIdx)}
          y={11}
          textAnchor="middle"
          fill="#FCD34D"
          fontSize="8.5"
          fontWeight="bold"
        >
          Сейчас
        </text>

        {/* Active scrubbed / current point dot */}
        {activePt && (
          <g>
            <line
              x1={stats.xOf(activeIdx)}
              y1={padT}
              x2={stats.xOf(activeIdx)}
              y2={padT + plotH}
              stroke="rgba(255,255,255,0.35)"
              strokeWidth="1"
            />
            <circle
              cx={stats.xOf(activeIdx)}
              cy={stats.yOf(activePt.pressureMmHg)}
              r="4.5"
              fill={activePt.isForecast ? '#F59E0B' : '#22D3EE'}
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
          </g>
        )}
      </svg>

      <div className="flex items-center justify-between text-[10px] text-slate-400">
        <span>Проведите пальцем по графику для точного часа</span>
        <span className="text-amber-300">- - прогноз 24ч</span>
      </div>
    </div>
  );
};

export const WeatherSheet: React.FC<{
  weather: RegionalWeather | null;
  loading: boolean;
  error: string | null;
  hasGps: boolean;
  mode: 'gps' | 'map';
  onChangeMode: (mode: 'gps' | 'map') => void;
  onRefresh: () => void;
  onClose: () => void;
}> = ({
  weather,
  loading,
  error,
  hasGps,
  mode,
  onChangeMode,
  onRefresh,
  onClose
}) => {
  const meta = weather ? describeWeatherCodeRu(weather.current.weatherCode) : null;
  const trend = weather
    ? analyzePressureTrend(weather.pressureHistory, weather.current.pressureMmHg)
    : null;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center max-w-[480px] mx-auto">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative w-full max-h-[88dvh] flex flex-col rounded-t-3xl bg-slate-900/96 backdrop-blur-2xl border-t border-white/15 shadow-2xl pb-[max(16px,env(safe-area-inset-bottom))]">
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mt-2.5 mb-1 shrink-0" />

        {/* Header */}
        <div className="px-4 py-2.5 flex items-center gap-2 border-b border-white/10 shrink-0">
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-bold text-white truncate">Погода для рыбалки</h2>
            <p className="text-xs text-cyan-300 truncate flex items-center gap-1">
              <MapPin className="w-3 h-3 shrink-0" />
              {weather ? weather.placeName : 'Определение региона…'}
            </p>
          </div>

          <button
            onClick={onRefresh}
            disabled={loading}
            className="w-9 h-9 rounded-full bg-white/5 active:bg-white/15 flex items-center justify-center text-cyan-300"
            aria-label="Обновить погоду"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/5 active:bg-white/15 flex items-center justify-center text-slate-300"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 pt-3 pb-2 space-y-3">
          {/* Source Switcher: My GPS vs Map Center */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950/70 border border-white/10">
            <button
              onClick={() => onChangeMode('gps')}
              className={`h-8 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                mode === 'gps'
                  ? 'bg-cyan-500 text-slate-950 font-bold'
                  : 'text-slate-300 active:bg-white/10'
              }`}
            >
              <Navigation className="w-3.5 h-3.5" />
              Моё GPS {!hasGps && '(ожид.)'}
            </button>
            <button
              onClick={() => onChangeMode('map')}
              className={`h-8 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                mode === 'map'
                  ? 'bg-cyan-500 text-slate-950 font-bold'
                  : 'text-slate-300 active:bg-white/10'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              Центр карты
            </button>
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/30 text-xs text-rose-200">
              {error}
              {weather && ' Показаны последние сохранённые данные.'}
            </div>
          )}

          {loading && !weather ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-300">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
              <span className="text-xs">Загрузка метеоданных и архива давления за 5 дней…</span>
            </div>
          ) : weather && meta && trend ? (
            <>
              {/* Hero Temperature & Bite Hint Card */}
              <div className="rounded-2xl bg-gradient-to-br from-slate-800/90 to-slate-900/95 border border-white/10 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="text-4xl leading-none">{meta.emoji}</span>
                    <div>
                      <div className="text-3xl font-extrabold text-white tracking-tight">
                        {weather.current.temperatureC > 0 ? '+' : ''}
                        {weather.current.temperatureC.toFixed(1)}°C
                      </div>
                      <div className="text-xs text-slate-300">
                        {meta.label} • ощущается как{' '}
                        {weather.current.apparentTempC > 0 ? '+' : ''}
                        {weather.current.apparentTempC.toFixed(1)}°C
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-white/10 flex items-start gap-2">
                  <Gauge className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <span className={`font-bold ${trend.colorClass}`}>{trend.status}: </span>
                    <span className="text-slate-300">{trend.biteHint}</span>
                  </div>
                </div>
              </div>

              {/* 4 Compact Fisherman Metric Cards */}
              <div className="grid grid-cols-2 gap-2">
                {/* Wind Speed & Direction */}
                <div className="p-3 rounded-2xl bg-slate-800/75 border border-white/10">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Wind className="w-3.5 h-3.5 text-cyan-400" />
                    Ветер и направление
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <div>
                      <div className="text-lg font-bold text-white">
                        {weather.current.windSpeedMs.toFixed(1)} м/с
                      </div>
                      <div className="text-[11px] text-slate-400">
                        порывы до {weather.current.windGustsMs.toFixed(1)} м/с
                      </div>
                    </div>
                    <div className="flex flex-col items-center">
                      <div
                        className="w-7 h-7 rounded-full bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 text-xs font-bold"
                        title={`Ветер ${weather.current.windDirectionDeg}°`}
                      >
                        <span
                          style={{
                            display: 'inline-block',
                            transform: `rotate(${(weather.current.windDirectionDeg + 180) % 360}deg)`
                          }}
                        >
                          ↑
                        </span>
                      </div>
                      <span className="text-[11px] font-bold text-cyan-300 mt-0.5">
                        {windDegToCompassRu(weather.current.windDirectionDeg)} ({weather.current.windDirectionDeg}°)
                      </span>
                    </div>
                  </div>
                </div>

                {/* Current Pressure */}
                <div className="p-3 rounded-2xl bg-slate-800/75 border border-white/10">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Gauge className="w-3.5 h-3.5 text-amber-400" />
                    Давление сейчас
                  </div>
                  <div className="mt-1 text-lg font-bold text-white">
                    {weather.current.pressureMmHg.toFixed(1)}{' '}
                    <span className="text-xs font-medium text-slate-300">мм рт. ст.</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {weather.current.pressureHpa} гПа • норма ~745 мм
                  </div>
                </div>

                {/* Humidity */}
                <div className="p-3 rounded-2xl bg-slate-800/75 border border-white/10">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Droplets className="w-3.5 h-3.5 text-sky-400" />
                    Влажность воздуха
                  </div>
                  <div className="mt-1 text-lg font-bold text-white">
                    {weather.current.humidityPct}%
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Облачность: {weather.current.cloudCoverPct}%
                  </div>
                </div>

                {/* Precipitation */}
                <div className="p-3 rounded-2xl bg-slate-800/75 border border-white/10">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <CloudRain className="w-3.5 h-3.5 text-indigo-400" />
                    Осадки сейчас
                  </div>
                  <div className="mt-1 text-lg font-bold text-white">
                    {weather.current.precipitationMm.toFixed(1)} мм
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Обновлено:{' '}
                    {new Date(weather.fetchedAtMs).toLocaleTimeString('ru-RU', {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </div>
                </div>
              </div>

              {/* 5-Day Pressure History Chart */}
              <PressureChart
                points={weather.pressureHistory}
                currentMmHg={weather.current.pressureMmHg}
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
