import React, { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Download,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import type {
  AppSettings,
  BaseMapType,
  DepthLayer,
  GnssSnapshot,
  SearchResult,
  Waypoint,
  WaypointCategory
} from '../types';
import { WAYPOINT_META } from '../types';
import {
  bearingDegrees,
  distanceMeters,
  formatCoords,
  formatDistance,
  getLayerBoundsAndCenter,
  searchLocalItems
} from '../utils/geoMath';
import { BASE_MAP_META, BASE_MAP_ORDER } from '../utils/mapTiles';
import { getTileCacheStats } from '../utils/storage';

const SheetShell: React.FC<{
  title: string;
  subtitle?: string;
  onClose: () => void;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, onClose, rightSlot, children }) => (
  <div className="fixed inset-0 z-40 flex items-end justify-center max-w-[480px] mx-auto">
    <div
      className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    />
    <div className="relative w-full max-h-[84dvh] flex flex-col rounded-t-3xl bg-slate-900/95 backdrop-blur-2xl border-t border-white/15 shadow-2xl pb-[max(16px,env(safe-area-inset-bottom))]">
      <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mt-2.5 mb-1 shrink-0" />
      <div className="px-4 py-2.5 flex items-center gap-2 border-b border-white/10 shrink-0">
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-bold text-white truncate">{title}</h2>
          {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
        </div>
        {rightSlot}
        <button
          onClick={onClose}
          className="w-9 h-9 rounded-full bg-white/5 active:bg-white/15 flex items-center justify-center text-slate-300"
          aria-label="Закрыть"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="overflow-y-auto px-4 pt-3 pb-2">{children}</div>
    </div>
  </div>
);

const buildDefaultLayerSearchResults = (layers: DepthLayer[]): SearchResult[] =>
  layers
    .map((l) => {
      const info = getLayerBoundsAndCenter(l);
      if (!info) return null;
      return {
        title: l.name,
        subtitle: `Ваша карта глубин (${l.controlPoints.length} т.)`,
        latitude: info.latitude,
        longitude: info.longitude,
        zoom: info.zoom,
        badge: 'ГЛУБИНЫ'
      } satisfies SearchResult;
    })
    .filter((x): x is SearchResult => x !== null);

export const SearchSheet: React.FC<{
  layers: DepthLayer[];
  waypoints: Waypoint[];
  onSelect: (res: SearchResult) => void;
  onClose: () => void;
}> = ({ layers, waypoints, onSelect, onClose }) => {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResult[]>(() =>
    buildDefaultLayerSearchResults(layers)
  );
  const [status, setStatus] = useState(
    'Ищет водоёмы Беларуси, деревни, ваши точки и координаты (53.95, 27.35)'
  );

  useEffect(() => {
    if (!query.trim()) {
      setResults(buildDefaultLayerSearchResults(layers));
      return;
    }
    const local = searchLocalItems(query, layers, waypoints);
    if (local.length > 0) {
      setResults(local);
      setStatus('Локальные совпадения (нажмите «Найти» для поиска по карте)');
    }
  }, [query, layers, waypoints]);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    const local = searchLocalItems(q, layers, waypoints);
    setLoading(true);
    setStatus('Поиск по карте…');

    try {
      const encoded = encodeURIComponent(q);
      const fetchJson = async (url: string) => {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as Array<{
          lat: string;
          lon: string;
          name?: string;
          display_name?: string;
          category?: string;
          type?: string;
        }>;
      };

      let raw = await fetchJson(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=by&accept-language=ru&limit=12&q=${encoded}`
      );
      if (raw.length === 0) {
        raw = await fetchJson(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=ru&limit=8&q=${encoded}`
        );
      }

      const online: SearchResult[] = raw
        .map((item) => {
          const lat = Number.parseFloat(item.lat);
          const lon = Number.parseFloat(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
          const display = item.display_name || '';
          const title = (item.name || display.split(',')[0] || q).trim();
          const isWater =
            item.category === 'water' ||
            ['water', 'lake', 'reservoir', 'river', 'pond'].includes(item.type || '');
          return {
            title,
            subtitle: display,
            latitude: lat,
            longitude: lon,
            zoom: isWater ? 13.5 : 14,
            badge: isWater ? 'ВОДА' : 'КАРТА'
          };
        })
        .filter((x): x is SearchResult => x !== null);

      const combined = [...local, ...online];
      setResults(combined);
      setStatus(
        combined.length > 0
          ? `Найдено результатов: ${combined.length}`
          : `Ничего не найдено по запросу «${q}»`
      );
    } catch {
      setResults(local);
      setStatus(
        local.length > 0
          ? 'Нет интернета — показаны локальные результаты'
          : 'Нет интернета для онлайн-поиска. Координаты и свои точки работают офлайн.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SheetShell title="Поиск на карте" onClose={onClose}>
      <form onSubmit={runSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Нарочь, Припять, Минск, 54.85, 26.75"
            autoFocus
            className="w-full h-11 pl-10 pr-3 rounded-xl bg-slate-800 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="h-11 px-4 rounded-xl bg-cyan-500 active:bg-cyan-400 text-slate-950 font-bold text-sm shrink-0"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Найти'}
        </button>
      </form>

      <p className="text-xs text-slate-400 mt-2.5 mb-2">{status}</p>

      <div className="space-y-2 pb-2">
        {results.map((item, idx) => (
          <button
            key={`${item.title}-${idx}`}
            onClick={() => onSelect(item)}
            className="w-full text-left p-3 rounded-2xl bg-slate-800/80 active:bg-slate-700/80 border border-white/5 flex items-center gap-3"
          >
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-white truncate">{item.title}</div>
              <div className="text-xs text-slate-400 line-clamp-2 mt-0.5">{item.subtitle}</div>
            </div>
            <span className="px-2 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 text-[10px] font-bold shrink-0">
              {item.badge}
            </span>
          </button>
        ))}
      </div>
    </SheetShell>
  );
};

export const LayersSheet: React.FC<{
  layers: DepthLayer[];
  onImportFile: (file: File, name: string) => Promise<void>;
  onToggleVisible: (id: string) => void;
  onFocusLayer: (layer: DepthLayer) => void;
  onCalibrateLayer: (layer: DepthLayer) => void;
  onDeleteLayer: (id: string) => void;
  onClose: () => void;
}> = ({
  layers,
  onImportFile,
  onToggleVisible,
  onFocusLayer,
  onCalibrateLayer,
  onDeleteLayer,
  onClose
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [layerName, setLayerName] = useState('');
  const [importing, setImporting] = useState(false);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPendingFile(file);
    setLayerName(file.name.replace(/\.[^/.]+$/, '').slice(0, 32));
    e.target.value = '';
  };

  const confirmImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFile) return;
    setImporting(true);
    try {
      await onImportFile(pendingFile, layerName.trim() || 'Карта глубин');
      setPendingFile(null);
      setLayerName('');
    } finally {
      setImporting(false);
    }
  };

  return (
    <SheetShell
      title="Карты глубин"
      subtitle="Наложение схем на карту"
      onClose={onClose}
      rightSlot={
        <button
          onClick={() => fileInputRef.current?.click()}
          className="h-9 px-3 rounded-xl bg-cyan-500 active:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
        >
          <Upload className="w-3.5 h-3.5" />
          Загрузить
        </button>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      {pendingFile && (
        <form
          onSubmit={confirmImport}
          className="mb-3 p-3 rounded-2xl bg-cyan-950/50 border border-cyan-400/30 space-y-2.5"
        >
          <div className="text-xs font-semibold text-cyan-200">
            Название водоёма для загруженной картинки:
          </div>
          <input
            type="text"
            value={layerName}
            onChange={(e) => setLayerName(e.target.value)}
            placeholder="Например: Минское море"
            autoFocus
            className="w-full h-10 px-3 rounded-xl bg-slate-900 border border-white/15 text-sm text-white focus:outline-none focus:border-cyan-400"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPendingFile(null)}
              className="flex-1 h-9 rounded-xl bg-white/10 text-slate-300 text-xs font-medium"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={importing}
              className="flex-1 h-9 rounded-xl bg-cyan-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-1"
            >
              {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Перейти к привязке'}
            </button>
          </div>
        </form>
      )}

      {layers.length === 0 && !pendingFile ? (
        <div className="py-8 text-center space-y-3">
          <p className="text-sm text-slate-300">Пока нет загруженных схем глубин.</p>
          <p className="text-xs text-slate-400">
            Нажмите «Загрузить», выберите картинку с телефона и расставьте 2–4 опорные точки.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 pb-2">
          {layers.map((layer) => {
            const calibrated = layer.controlPoints.length >= 2;
            return (
              <div
                key={layer.id}
                className="p-3 rounded-2xl bg-slate-800/80 border border-white/10 flex items-center gap-2.5"
              >
                <button
                  onClick={() => onToggleVisible(layer.id)}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    layer.visible
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30'
                      : 'bg-white/5 text-slate-500'
                  }`}
                  aria-label="Переключить видимость"
                >
                  {layer.visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                </button>

                <button
                  onClick={() => onFocusLayer(layer)}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="text-sm font-semibold text-white truncate">{layer.name}</div>
                  <div className="text-xs text-slate-400">
                    {calibrated
                      ? `Привязана (${layer.controlPoints.length} т.)`
                      : 'Не привязана — нажмите «Привязка»'}
                  </div>
                </button>

                <button
                  onClick={() => onCalibrateLayer(layer)}
                  className="h-9 px-2.5 rounded-xl bg-white/5 active:bg-white/15 text-cyan-300 text-xs font-semibold flex items-center gap-1"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Привязка
                </button>

                <button
                  onClick={() => onDeleteLayer(layer.id)}
                  className="w-9 h-9 rounded-xl bg-rose-500/10 active:bg-rose-500/25 text-rose-400 flex items-center justify-center"
                  aria-label="Удалить слой"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </SheetShell>
  );
};

export const WaypointsSheet: React.FC<{
  waypoints: Waypoint[];
  gnss: GnssSnapshot | null;
  onAddNew: () => void;
  onFocus: (wp: Waypoint) => void;
  onNavigate: (wp: Waypoint) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}> = ({ waypoints, gnss, onAddNew, onFocus, onNavigate, onDelete, onClose }) => (
  <SheetShell
    title="Рыболовные точки"
    subtitle={`Сохранено: ${waypoints.length}`}
    onClose={onClose}
    rightSlot={
      <button
        onClick={onAddNew}
        className="h-9 px-3 rounded-xl bg-cyan-500 active:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1"
      >
        <Plus className="w-3.5 h-3.5" />
        Здесь
      </button>
    }
  >
    {waypoints.length === 0 ? (
      <div className="py-8 text-center space-y-2">
        <p className="text-sm text-slate-300">Точек пока нет.</p>
        <p className="text-xs text-slate-400">
          Нажмите «+ Точка» на главном экране или удерживайте палец на нужном месте карты.
        </p>
      </div>
    ) : (
      <div className="space-y-2 pb-2">
        {waypoints.map((wp) => {
          const meta = WAYPOINT_META[wp.category];
          const dist = gnss
            ? formatDistance(distanceMeters(gnss.latitude, gnss.longitude, wp.latitude, wp.longitude))
            : null;
          return (
            <div
              key={wp.id}
              className="p-3 rounded-2xl bg-slate-800/80 border border-white/10 flex items-center gap-2.5"
            >
              <span
                className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/70"
                style={{ backgroundColor: meta.color }}
              />
              <button onClick={() => onFocus(wp)} className="flex-1 min-w-0 text-left">
                <div className="text-sm font-semibold text-white truncate">
                  {wp.name}
                  {wp.depthMeters != null ? ` (${wp.depthMeters} м)` : ''}
                </div>
                <div className="text-xs text-slate-400 truncate">
                  {meta.label}
                  {dist ? ` • ${dist}` : ''}
                  {wp.note ? ` • ${wp.note}` : ''}
                </div>
              </button>

              <button
                onClick={() => onNavigate(wp)}
                className="h-9 px-2.5 rounded-xl bg-amber-500/15 active:bg-amber-500/30 text-amber-300 text-xs font-semibold flex items-center gap-1"
              >
                <Navigation className="w-3.5 h-3.5" />
                Курс
              </button>

              <button
                onClick={() => onDelete(wp.id)}
                className="w-9 h-9 rounded-xl bg-rose-500/10 active:bg-rose-500/25 text-rose-400 flex items-center justify-center"
                aria-label="Удалить точку"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    )}
  </SheetShell>
);

export const AddWaypointSheet: React.FC<{
  latitude: number;
  longitude: number;
  initialDepth?: number | null;
  onSave: (wp: Omit<Waypoint, 'id' | 'createdAt'>) => void;
  onClose: () => void;
}> = ({ latitude, longitude, initialDepth, onSave, onClose }) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<WaypointCategory>('hole');
  const [depth, setDepth] = useState(() =>
    initialDepth != null ? initialDepth.toFixed(1) : ''
  );
  const [note, setNote] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedDepth = Number.parseFloat(depth.replace(',', '.'));
    onSave({
      name: name.trim() || WAYPOINT_META[category].label,
      category,
      depthMeters: Number.isFinite(parsedDepth) ? parsedDepth : null,
      note: note.trim(),
      latitude,
      longitude
    });
  };

  return (
    <SheetShell
      title="Новая точка"
      subtitle={formatCoords(latitude, longitude)}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3 pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(WAYPOINT_META) as WaypointCategory[]).map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                  active
                    ? 'bg-cyan-500/20 border-cyan-400 text-white'
                    : 'bg-slate-800 border-white/10 text-slate-300'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: WAYPOINT_META[cat].color }}
                />
                {WAYPOINT_META[cat].label}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Название (например: Яма у острова)"
          className="w-full h-11 px-3 rounded-xl bg-slate-800 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />

        <input
          type="text"
          inputMode="decimal"
          value={depth}
          onChange={(e) => setDepth(e.target.value)}
          placeholder="Глубина в метрах (необязательно)"
          className="w-full h-11 px-3 rounded-xl bg-slate-800 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />

        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Заметка (груз, приманка, дно)"
          className="w-full h-11 px-3 rounded-xl bg-slate-800 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />

        <button
          type="submit"
          className="w-full h-11 rounded-xl bg-emerald-500 active:bg-emerald-600 text-slate-950 font-bold text-sm"
        >
          Сохранить точку
        </button>
      </form>
    </SheetShell>
  );
};

export const WaypointDetailSheet: React.FC<{
  waypoint: Waypoint;
  gnss: GnssSnapshot | null;
  onNavigate: () => void;
  onDelete: () => void;
  onClose: () => void;
}> = ({ waypoint, gnss, onNavigate, onDelete, onClose }) => {
  const meta = WAYPOINT_META[waypoint.category];
  const dist = gnss
    ? distanceMeters(gnss.latitude, gnss.longitude, waypoint.latitude, waypoint.longitude)
    : null;
  const brg = gnss
    ? bearingDegrees(gnss.latitude, gnss.longitude, waypoint.latitude, waypoint.longitude)
    : null;

  return (
    <SheetShell
      title={`${meta.label}: ${waypoint.name}`}
      subtitle={formatCoords(waypoint.latitude, waypoint.longitude)}
      onClose={onClose}
    >
      <div className="space-y-3 pb-2">
        <div className="grid grid-cols-2 gap-2">
          <div className="p-3 rounded-2xl bg-slate-800/80 border border-white/5">
            <div className="text-[11px] text-slate-400">Глубина</div>
            <div className="text-base font-bold text-cyan-300">
              {waypoint.depthMeters != null ? `${waypoint.depthMeters} м` : '—'}
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-slate-800/80 border border-white/5">
            <div className="text-[11px] text-slate-400">До точки</div>
            <div className="text-base font-bold text-amber-300">
              {dist != null ? `${formatDistance(dist)} • ${Math.round(brg || 0)}°` : 'Нет GPS'}
            </div>
          </div>
        </div>

        {waypoint.note && (
          <div className="p-3 rounded-2xl bg-slate-800/60 border border-white/5 text-xs text-slate-200">
            {waypoint.note}
          </div>
        )}

        <div className="flex gap-2">
          <button
            onClick={onNavigate}
            className="flex-1 h-11 rounded-xl bg-amber-500 active:bg-amber-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-1.5"
          >
            <Compass className="w-4 h-4" />
            Вести к точке
          </button>
          <button
            onClick={onDelete}
            className="h-11 px-4 rounded-xl bg-rose-500/15 active:bg-rose-500/30 text-rose-400 font-semibold text-sm flex items-center gap-1.5"
          >
            <Trash2 className="w-4 h-4" />
            Удалить
          </button>
        </div>
      </div>
    </SheetShell>
  );
};

const ToggleRow: React.FC<{
  title: string;
  desc?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ title, desc, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="w-full py-2.5 flex items-center justify-between gap-3 text-left"
  >
    <div className="min-w-0">
      <div className="text-sm text-white font-medium">{title}</div>
      {desc && <div className="text-xs text-slate-400">{desc}</div>}
    </div>
    <div
      className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
        checked ? 'bg-cyan-500' : 'bg-slate-700'
      }`}
    >
      <div
        className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </div>
  </button>
);

export const SettingsSheet: React.FC<{
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onDownloadOfflineArea: (
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal
  ) => Promise<{ done: number; errors: number }>;
  onClearTileCache: () => Promise<void>;
  onClose: () => void;
}> = ({
  settings,
  onUpdateSettings,
  onDownloadOfflineArea,
  onClearTileCache,
  onClose
}) => {
  const [cacheStats, setCacheStats] = useState({ tileCount: 0, approxMb: 0 });
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refreshStats = () => {
    getTileCacheStats().then(setCacheStats);
  };

  useEffect(() => {
    refreshStats();
    return () => abortRef.current?.abort();
  }, []);

  const handleDownload = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setDownloading(true);
    setOfflineNote(null);
    setProgress({ done: 0, total: 1 });
    try {
      const res = await onDownloadOfflineArea((done, total) => {
        setProgress({ done, total });
      }, controller.signal);
      refreshStats();
      setOfflineNote(
        res.errors > 0
          ? `Сохранено тайлов: ${res.done - res.errors} (пропущено ${res.errors})`
          : `Готово! Область (${res.done} тайлов) сохранена для офлайна.`
      );
    } catch (err) {
      setOfflineNote(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <SheetShell title="Настройки" onClose={onClose}>
      <div className="space-y-4 pb-2">
        <div>
          <div className="text-[11px] font-bold tracking-wider text-cyan-400 uppercase mb-1">
            GPS и экран
          </div>
          <ToggleRow
            title="Сглаживание GPS (фильтр дрейфа)"
            desc="Убирает скачки позиции, когда лодка стоит"
            checked={settings.gpsSmoothing}
            onChange={(v) => onUpdateSettings({ ...settings, gpsSmoothing: v })}
          />
          <ToggleRow
            title="Не выключать экран"
            desc="Держит экран активным на воде (Wake Lock)"
            checked={settings.keepScreenOn}
            onChange={(v) => onUpdateSettings({ ...settings, keepScreenOn: v })}
          />
        </div>

        <div className="border-t border-white/10 pt-3">
          <div className="text-[11px] font-bold tracking-wider text-cyan-400 uppercase mb-1">
            Отображение на карте
          </div>
          <ToggleRow
            title="Отметки и линии глубин (в метрах)"
            desc="Подписи глубин и изобаты поверх цветовой карты"
            checked={settings.showDepthLabels}
            onChange={(v) => onUpdateSettings({ ...settings, showDepthLabels: v })}
          />
          <ToggleRow
            title="Показывать круг точности GPS"
            checked={settings.showAccuracyCircle}
            onChange={(v) => onUpdateSettings({ ...settings, showAccuracyCircle: v })}
          />
          <ToggleRow
            title="Показывать подписи точек"
            checked={settings.showWaypointLabels}
            onChange={(v) => onUpdateSettings({ ...settings, showWaypointLabels: v })}
          />
          <div className="mt-2">
            <div className="text-xs text-slate-400 mb-1.5">Режим карты</div>
            <div className="grid grid-cols-4 gap-1.5">
              {BASE_MAP_ORDER.map((t: BaseMapType) => (
                <button
                  key={t}
                  onClick={() => onUpdateSettings({ ...settings, baseMapType: t })}
                  className={`h-9 rounded-xl text-xs font-semibold border ${
                    settings.baseMapType === t
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                      : 'bg-slate-800 border-white/10 text-slate-300'
                  }`}
                >
                  {BASE_MAP_META[t].label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="border-t border-white/10 pt-3 space-y-2.5">
          <div className="text-[11px] font-bold tracking-wider text-cyan-400 uppercase">
            Офлайн-режим (PWA)
          </div>
          <div className="text-xs text-slate-300 flex items-center justify-between">
            <span>В кэше подложки:</span>
            <span className="font-semibold text-cyan-300">
              {cacheStats.tileCount} тайлов (~{cacheStats.approxMb.toFixed(1)} МБ)
            </span>
          </div>

          {downloading && progress && (
            <div className="space-y-1">
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-cyan-400 transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%`
                  }}
                />
              </div>
              <div className="text-[11px] text-slate-400 text-right">
                {progress.done} / {progress.total}
              </div>
            </div>
          )}

          {offlineNote && (
            <div className="p-2.5 rounded-xl bg-slate-800 border border-white/10 text-xs text-cyan-200">
              {offlineNote}
            </div>
          )}

          <button
            onClick={downloading ? () => abortRef.current?.abort() : handleDownload}
            className="w-full h-11 rounded-xl bg-cyan-500 active:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" />
            {downloading ? 'Остановить загрузку' : 'Скачать видимую область офлайн'}
          </button>

          <button
            onClick={async () => {
              await onClearTileCache();
              refreshStats();
              setOfflineNote('Кэш подложки очищен.');
            }}
            className="w-full h-10 rounded-xl bg-rose-500/10 active:bg-rose-500/20 text-rose-400 font-semibold text-xs flex items-center justify-center gap-1.5"
          >
            <MapPin className="w-3.5 h-3.5" />
            Очистить кэш подложки
          </button>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Для работы на iPhone без интернета откройте сайт в Safari → «Поделиться» → «На экран Домой».
          </p>
        </div>
      </div>
    </SheetShell>
  );
};
