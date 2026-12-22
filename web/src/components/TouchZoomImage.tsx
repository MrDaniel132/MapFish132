import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react';
import type { ControlPoint } from '../types';

export interface TouchZoomImageHandle {
  getCenterNormalized: () => { x: number; y: number } | null;
  fit: () => void;
}

interface Props {
  src: string;
  imageWidth: number;
  imageHeight: number;
  points: ControlPoint[];
}

export const TouchZoomImage = forwardRef<TouchZoomImageHandle, Props>(
  ({ src, imageWidth, imageHeight, points }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
    const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
    const transformRef = useRef(transform);
    transformRef.current = transform;

    const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const lastPinchDistRef = useRef<number | null>(null);
    const lastTapRef = useRef<number>(0);

    const fit = useCallback(() => {
      const el = containerRef.current;
      if (!el || !imageWidth || !imageHeight) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(w / imageWidth, h / imageHeight) * 0.94;
      const x = (w - imageWidth * scale) / 2;
      const y = (h - imageHeight * scale) / 2;
      setViewSize({ w, h });
      setTransform({ x, y, scale });
    }, [imageWidth, imageHeight]);

    useEffect(() => {
      fit();
      const ro = new ResizeObserver(() => {
        const el = containerRef.current;
        if (el) setViewSize({ w: el.clientWidth, h: el.clientHeight });
      });
      if (containerRef.current) ro.observe(containerRef.current);
      return () => ro.disconnect();
    }, [fit]);

    useImperativeHandle(
      ref,
      () => ({
        getCenterNormalized: () => {
          const el = containerRef.current;
          if (!el || !imageWidth || !imageHeight) return null;
          const cx = el.clientWidth / 2;
          const cy = el.clientHeight / 2;
          const { x, y, scale } = transformRef.current;
          const imgX = (cx - x) / scale;
          const imgY = (cy - y) / scale;
          return {
            x: Math.max(0, Math.min(1, imgX / imageWidth)),
            y: Math.max(0, Math.min(1, imgY / imageHeight))
          };
        },
        fit
      }),
      [fit, imageWidth, imageHeight]
    );

    const handlePointerDown = (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        const now = Date.now();
        if (now - lastTapRef.current < 280) {
          fit();
          lastTapRef.current = 0;
        } else {
          lastTapRef.current = now;
        }
      } else if (pointersRef.current.size === 2) {
        const pts = Array.from(pointersRef.current.values());
        lastPinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    };

    const handlePointerMove = (e: React.PointerEvent) => {
      const prev = pointersRef.current.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        setTransform((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
      } else if (pointersRef.current.size === 2) {
        const pts = Array.from(pointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const prevDist = lastPinchDistRef.current;
        if (prevDist && prevDist > 5 && containerRef.current) {
          const rect = containerRef.current.getBoundingClientRect();
          const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
          const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
          const factor = dist / prevDist;
          setTransform((t) => {
            const minScale = Math.min(viewSize.w / imageWidth, viewSize.h / imageHeight) * 0.4;
            const nextScale = Math.max(minScale || 0.1, Math.min(12, t.scale * factor));
            const applied = nextScale / t.scale;
            return {
              scale: nextScale,
              x: midX - (midX - t.x) * applied,
              y: midY - (midY - t.y) * applied
            };
          });
        }
        lastPinchDistRef.current = dist;
      }
    };

    const handlePointerUp = (e: React.PointerEvent) => {
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) {
        lastPinchDistRef.current = null;
      }
    };

    const handleWheel = (e: React.WheelEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setTransform((t) => {
        const nextScale = Math.max(0.1, Math.min(12, t.scale * factor));
        const applied = nextScale / t.scale;
        return {
          scale: nextScale,
          x: mx - (mx - t.x) * applied,
          y: my - (my - t.y) * applied
        };
      });
    };

    return (
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className="relative w-full h-full overflow-hidden bg-[#070D17] touch-none select-none"
      >
        <div
          style={{
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
            transformOrigin: '0 0',
            width: imageWidth,
            height: imageHeight
          }}
          className="absolute top-0 left-0 will-change-transform"
        >
          <img
            src={src}
            alt="Схема глубин"
            draggable={false}
            className="w-full h-full block pointer-events-none"
          />
        </div>

        {/* Numbered control pins rendered in screen space so they stay crisp */}
        {points.map((cp, idx) => {
          const sx = transform.x + cp.imageNormX * imageWidth * transform.scale;
          const sy = transform.y + cp.imageNormY * imageHeight * transform.scale;
          return (
            <div
              key={cp.id}
              style={{ transform: `translate3d(${sx - 13}px, ${sy - 13}px, 0)` }}
              className="absolute top-0 left-0 w-[26px] h-[26px] rounded-full bg-amber-400 border-2 border-white text-slate-950 font-bold text-xs flex items-center justify-center shadow-lg pointer-events-none"
            >
              {idx + 1}
            </div>
          );
        })}

        {/* Fixed precision cyan center crosshair */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="relative w-12 h-12 flex items-center justify-center">
            <div className="absolute w-12 h-[2px] bg-cyan-400 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
            <div className="absolute h-12 w-[2px] bg-cyan-400 shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
            <div className="w-5 h-5 rounded-full border-2 border-cyan-300 shadow-[0_0_8px_rgba(0,0,0,0.85)]" />
          </div>
        </div>
      </div>
    );
  }
);
