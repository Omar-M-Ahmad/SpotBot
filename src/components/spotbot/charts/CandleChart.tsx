"use client";

// مخطط الشموع اليابانية (SVG خالص، بدون مكتبات خارجية)
// يرسم داخلياً باتجاه LTR: أقدم شمعة على اليسار دائماً حتى داخل واجهة RTL.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { Candle, ChartMarker, StrategyOverlay } from "@/lib/types";
import { cn } from "@/lib/utils";

const UP = "#34d399";
const DOWN = "#fb7185";
const GUTTER_X = 54; // هامش أسعار اليسار
const GUTTER_B = 18; // هامش التوقيت أسفل
const PAD_TOP = 10; // مسافة علوية
const THIN_MODE = 220; // فوق هذا العدد: أجسام بعرض 1px فقط

function useContainerWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setWidth((prev) => (Math.abs(prev - w) > 0.5 ? Math.round(w) : prev));
    });
    ro.observe(el);
    const w = Math.round(el.getBoundingClientRect().width);
    if (w > 0) setWidth(w);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** تنسيق سعر: آلاف مع فواصل فوق 1000، منزلتان فوق 1، 4 أرقام معنوية تحت 1 */
function fmtPrice(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (abs >= 1) return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (abs === 0) return "0";
  return String(parseFloat(v.toPrecision(4)));
}

function fmtDateTime(t: number, withYear: boolean): string {
  if (!Number.isFinite(t)) return "—";
  const d = new Date(t);
  return withYear
    ? d.toLocaleString("en-GB", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : d.toLocaleString("en-GB", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
}

/** بحث ثنائي: أقرب فهرس للوقت t (المصفوفة مرتبة زمنياً) */
function nearestIndexByT<T extends { t: number }>(arr: T[], t: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(arr[lo - 1].t - t) <= Math.abs(arr[lo].t - t)) return lo - 1;
  return lo;
}

function triPoints(x: number, y: number, up: boolean): Array<[number, number]> {
  return up
    ? [
        [x, y],
        [x - 5, y + 9],
        [x + 5, y + 9],
      ]
    : [
        [x, y],
        [x - 5, y - 9],
        [x + 5, y - 9],
      ];
}

function scaledTri(pts: Array<[number, number]>, k: number): string {
  const cx = (pts[0][0] + pts[1][0] + pts[2][0]) / 3;
  const cy = (pts[0][1] + pts[1][1] + pts[2][1]) / 3;
  return pts
    .map(([px, py]) => `${(cx + (px - cx) * k).toFixed(2)},${(cy + (py - cy) * k).toFixed(2)}`)
    .join(" ");
}

export interface CandleChartProps {
  candles: Candle[];
  overlays?: StrategyOverlay[];
  markers?: ChartMarker[];
  height?: number; // default 420
  className?: string;
}

export function CandleChart({
  candles,
  overlays = [],
  markers = [],
  height = 420,
  className,
}: CandleChartProps) {
  const [ref, width] = useContainerWidth();
  const [hover, setHover] = useState<{ i: number; mx: number } | null>(null);

  const hasData = candles.length > 0;
  const showLegend = overlays.length > 0 && hasData && width > 0;
  const legendH = showLegend ? 20 : 0;

  const n = candles.length;
  const plotX = GUTTER_X;
  const plotW = Math.max(1, width - GUTTER_X);
  const plotY = PAD_TOP;
  const plotH = Math.max(1, height - PAD_TOP - GUTTER_B);
  const slot = n > 0 ? plotW / n : 0;

  // مقياس Y: يمتد على قيعان/قمم الشموع + كل قيم المؤشرات غير الفارغة، مع حشوة 6%
  const scale = useMemo(() => {
    if (n === 0) return null;
    let rawMin = Infinity;
    let rawMax = -Infinity;
    for (const c of candles) {
      if (Number.isFinite(c.l) && c.l < rawMin) rawMin = c.l;
      if (Number.isFinite(c.h) && c.h > rawMax) rawMax = c.h;
    }
    for (const ov of overlays) {
      for (const v of ov.values) {
        if (v !== null && Number.isFinite(v)) {
          if (v < rawMin) rawMin = v;
          if (v > rawMax) rawMax = v;
        }
      }
    }
    if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) return null;
    if (rawMax === rawMin) {
      const p = Math.abs(rawMin) * 0.01 || 1;
      rawMin -= p;
      rawMax += p;
    }
    const padY = (rawMax - rawMin) * 0.06;
    const dMin = rawMin - padY;
    const dMax = rawMax + padY;
    const yScale = (v: number): number => plotY + ((dMax - v) / (dMax - dMin)) * plotH;
    return { dMin, dMax, yScale };
  }, [candles, overlays, n, plotY, plotH]);

  // ربط الإشارات بأقرب شمعة زمنياً (تُحفظ كل الإشارات حتى لو تشاطرت الشمعة)
  const markersByIdx = useMemo(() => {
    const map = new Map<number, ChartMarker[]>();
    if (n === 0) return map;
    for (const mk of markers) {
      const i = nearestIndexByT(candles, mk.t);
      const list = map.get(i);
      if (list) list.push(mk);
      else map.set(i, [mk]);
    }
    return map;
  }, [candles, markers, n]);

  // الطبقة الثابتة (شبكة + شموع + مؤشرات + إشارات + تسميات) — لا تُعاد بناؤها مع حركة الفأرة
  const staticLayer = useMemo(() => {
    if (!scale || n === 0 || width <= 0) return null;
    const { yScale } = scale;

    const gridLines: ReactNode[] = [];
    for (let k = 0; k < 5; k++) {
      const gy = plotY + (plotH * k) / 4;
      const gv = scale.dMax - ((scale.dMax - scale.dMin) * k) / 4;
      gridLines.push(
        <g key={`grid-${k}`}>
          <line
            x1={plotX}
            x2={plotX + plotW}
            y1={gy}
            y2={gy}
            style={{ stroke: "oklch(1 0 0 / 6%)" }}
            strokeWidth={1}
          />
          <text
            x={plotX - 6}
            y={gy}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize={10}
            fill="#8ea0b8"
            className="font-mono"
          >
            {fmtPrice(gv)}
          </text>
        </g>,
      );
    }

    // الشموع
    const bw = n > THIN_MODE ? 1 : Math.max(1, slot * 0.6);
    const candleEls: ReactNode[] = [];
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      if (!Number.isFinite(c.o) || !Number.isFinite(c.c) || !Number.isFinite(c.h) || !Number.isFinite(c.l)) {
        continue;
      }
      const cx = plotX + (i + 0.5) * slot;
      const up = c.c >= c.o;
      const color = up ? UP : DOWN;
      const yH = yScale(c.h);
      const yL = yScale(c.l);
      const yO = yScale(c.o);
      const yC = yScale(c.c);
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1, Math.abs(yC - yO));
      candleEls.push(
        <g key={`c-${i}`} style={{ color }}>
          <line
            x1={cx}
            x2={cx}
            y1={yH}
            y2={yL}
            stroke={color}
            strokeWidth={1}
          />
          <rect
            x={cx - bw / 2}
            y={bodyTop}
            width={bw}
            height={bodyH}
            fill={color}
          />
        </g>,
      );
    }

    // خطوط المؤشرات: تُقطع عند القيم الفارغة (moveTo بعد كل فجوة)
    const overlayEls = overlays.map((ov) => {
      const len = Math.min(ov.values.length, n);
      let d = "";
      let pen = false;
      for (let i = 0; i < len; i++) {
        const v = ov.values[i];
        if (v === null || !Number.isFinite(v)) {
          pen = false;
          continue;
        }
        const x = plotX + (i + 0.5) * slot;
        d += `${pen ? "L" : "M"}${x.toFixed(2)},${yScale(v).toFixed(2)}`;
        pen = true;
      }
      if (!d) return null;
      return (
        <path
          key={`ov-${ov.key}`}
          d={d}
          fill="none"
          stroke={ov.color}
          strokeWidth={1.6}
          opacity={0.95}
          strokeLinejoin="round"
        />
      );
    });

    // إشارات الشراء/البيع مثلثات أسفل القاع / أعلى القمة مع توهج
    const markerEls: ReactNode[] = [];
    for (const [i, list] of markersByIdx) {
      const c = candles[i];
      if (!c) continue;
      const cx = plotX + (i + 0.5) * slot;
      for (let k = 0; k < list.length; k++) {
        const mk = list[k];
        const buy = mk.side === "BUY";
        const y = buy ? yScale(c.l) + 8 : yScale(c.h) - 8;
        const pts = triPoints(cx, y, buy);
        const color = buy ? UP : DOWN;
        markerEls.push(
          <g key={`mk-${i}-${k}`}>
            <polygon points={scaledTri(pts, 1.6)} fill={color} opacity={0.35} />
            <polygon
              points={pts.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(" ")}
              fill={color}
            />
          </g>,
        );
      }
    }

    // تسميات التوقيت: ~6 تسميات متساوية التباعد، الأخيرة بنهاية السطر
    const labelCount = Math.min(6, n);
    const idxSet = new Set<number>();
    for (let k = 0; k < labelCount; k++) {
      idxSet.add(labelCount === 1 ? 0 : Math.round((k * (n - 1)) / (labelCount - 1)));
    }
    const timeIdxs = Array.from(idxSet).sort((a, b) => a - b);
    const lastIdx = timeIdxs[timeIdxs.length - 1];
    const timeEls = timeIdxs.map((i) => {
      const t = candles[i]?.t ?? 0;
      const cx = plotX + (i + 0.5) * slot;
      return (
        <text
          key={`tx-${i}`}
          x={cx}
          y={height - 5}
          textAnchor={i === lastIdx ? "end" : "middle"}
          fontSize={10}
          fill="#8ea0b8"
        >
          {fmtDateTime(t, false)}
        </text>
      );
    });

    return (
      <g>
        {gridLines}
        {candleEls}
        {overlayEls}
        {markerEls}
        {timeEls}
      </g>
    );
  }, [scale, markersByIdx, overlays, candles, n, width, height, plotX, plotW, plotY, plotH, slot]);

  const onMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (n === 0 || slot <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const i = Math.min(n - 1, Math.max(0, Math.round((x - plotX) / slot - 0.5)));
    setHover({ i, mx: x });
  };

  // موضع التلميح: يسار المؤشر إذا تجاوز منتصف العرض، وإلا يمينه — مقيد داخل الحدود دائماً
  const tipW = Math.min(176, Math.max(120, width - 16));
  let tipLeft = 4;
  if (hover) {
    tipLeft =
      hover.mx > width / 2
        ? Math.max(4, hover.mx - 10 - tipW)
        : Math.max(4, Math.min(hover.mx + 10, width - tipW - 4));
  }

  const hoveredCandle = hover && candles[hover.i] ? candles[hover.i] : null;
  const hoveredMarkers = hover ? (markersByIdx.get(hover.i) ?? []) : [];
  const hoveredUp = hoveredCandle ? hoveredCandle.c >= hoveredCandle.o : true;
  const ohlcRows: Array<[string, number]> = hoveredCandle
    ? [
        ["الافتتاح", hoveredCandle.o],
        ["الأعلى", hoveredCandle.h],
        ["الأدنى", hoveredCandle.l],
        ["الإغلاق", hoveredCandle.c],
      ]
    : [];

  return (
    <div
      ref={ref}
      dir="ltr"
      className={cn("relative w-full overflow-hidden", className)}
      style={{ height: height + legendH }}
    >
      {showLegend ? (
        <div className="flex h-5 items-center gap-2 px-1">
          {overlays.map((ov) => (
            <span
              key={ov.key}
              className="flex items-center gap-1.5 text-[10px] text-muted-foreground"
            >
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: ov.color }} />
              {ov.label}
            </span>
          ))}
        </div>
      ) : null}

      {width <= 0 ? null : !hasData ? (
        <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
          لا توجد بيانات لعرضها
        </div>
      ) : (
        <div className="relative" style={{ height }}>
          <svg
            width={width}
            height={height}
            className="block cursor-crosshair"
            style={{ direction: "ltr" }}
            role="img"
            aria-label="مخطط الشموع السعرية"
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
          >
            {staticLayer}
            {hover && hoveredCandle && scale && slot > 0 ? (
              <g>
                <line
                  x1={plotX + (hover.i + 0.5) * slot}
                  x2={plotX + (hover.i + 0.5) * slot}
                  y1={plotY}
                  y2={plotY + plotH}
                  style={{ stroke: "oklch(1 0 0 / 20%)" }}
                  strokeWidth={1}
                />
                <line
                  x1={plotX}
                  x2={plotX + plotW}
                  y1={scale.yScale(hoveredCandle.c)}
                  y2={scale.yScale(hoveredCandle.c)}
                  style={{ stroke: "oklch(1 0 0 / 20%)" }}
                  strokeWidth={1}
                />
              </g>
            ) : null}
          </svg>

          {hover && hoveredCandle ? (
            <div
              dir="ltr"
              className="pointer-events-none absolute z-10 rounded-lg border border-white/10 bg-[#0a1220]/95 px-2.5 py-2 text-[11px] leading-snug shadow-xl"
              style={{ top: 8, left: tipLeft, width: tipW }}
            >
              <div className="num mb-1 text-[10px] text-muted-foreground">
                {fmtDateTime(hoveredCandle.t, true)}
              </div>
              {ohlcRows.map(([label, v]) => (
                <div key={label} className="flex justify-between gap-3">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="num" style={{ color: hoveredUp ? UP : DOWN }}>
                    {fmtPrice(v)}
                  </span>
                </div>
              ))}
              {overlays.map((ov) => {
                const raw = ov.values[hover.i];
                const val = raw !== null && raw !== undefined && Number.isFinite(raw) ? raw : null;
                return (
                  <div key={ov.key} className="flex justify-between gap-3">
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <span
                        className="inline-block h-1.5 w-1.5 rounded-full"
                        style={{ background: ov.color }}
                      />
                      {ov.label}
                    </span>
                    <span className="num">{val === null ? "—" : fmtPrice(val)}</span>
                  </div>
                );
              })}
              {hoveredMarkers.map((mk, k) => (
                <div
                  key={`${mk.t}-${mk.side}-${k}`}
                  className="mt-1 border-t border-white/10 pt-1"
                  style={{ color: mk.side === "BUY" ? UP : DOWN }}
                >
                  {mk.side === "BUY" ? "إشارة شراء" : "إشارة بيع"}{" "}
                  <span className="num">@ {fmtPrice(mk.price)}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
