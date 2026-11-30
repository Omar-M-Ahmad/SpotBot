"use client";

// مخطط منحنى المحفظة (SVG خالص) مع خط مقارنة اختياري (شراء واحتفاظ)
// يرسم داخلياً باتجاه LTR: أقدم نقطة على اليسار حتى داخل واجهة RTL.

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";

const MAIN = "#3b82f6";
const BASE = "#94a3b8";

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

function fmtValue(v: number): string {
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
    : d.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour12: false });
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

export interface EquityChartProps {
  data: { t: number; equity: number }[];
  baseline?: { t: number; value: number }[]; // خط مقارنة اختياري
  height?: number; // default 300
  className?: string;
}

export function EquityChart({ data, baseline, height = 300, className }: EquityChartProps) {
  const [ref, width] = useContainerWidth();
  const [hover, setHover] = useState<{ i: number; mx: number } | null>(null);
  const rawId = useId();
  const gid = `eqgrad-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const hasData = data.length > 0;
  const hasBaseline = Array.isArray(baseline) && baseline.length > 1;
  const legendH = 20;

  const plotX = 54;
  const plotW = Math.max(1, width - plotX);
  const plotY = 10;
  const plotH = Math.max(1, height - 10 - 18);

  // نطاق X: اتحاد توقيت السلسلتين، ونطاق Y: اتحاد القيمتين مع حشوة 8%
  const scale = useMemo(() => {
    if (!hasData) return null;
    let tMin = Infinity;
    let tMax = -Infinity;
    let vMin = Infinity;
    let vMax = -Infinity;
    for (const p of data) {
      if (Number.isFinite(p.t)) {
        if (p.t < tMin) tMin = p.t;
        if (p.t > tMax) tMax = p.t;
      }
      if (Number.isFinite(p.equity)) {
        if (p.equity < vMin) vMin = p.equity;
        if (p.equity > vMax) vMax = p.equity;
      }
    }
    if (hasBaseline) {
      for (const p of baseline) {
        if (Number.isFinite(p.t)) {
          if (p.t < tMin) tMin = p.t;
          if (p.t > tMax) tMax = p.t;
        }
        if (Number.isFinite(p.value)) {
          if (p.value < vMin) vMin = p.value;
          if (p.value > vMax) vMax = p.value;
        }
      }
    }
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || !Number.isFinite(vMin) || !Number.isFinite(vMax)) {
      return null;
    }
    if (tMax === tMin) tMax = tMin + 1;
    if (vMax === vMin) {
      const p = Math.abs(vMin) * 0.01 || 1;
      vMin -= p;
      vMax += p;
    }
    const padY = (vMax - vMin) * 0.08;
    const dMin = vMin - padY;
    const dMax = vMax + padY;
    const span = tMax - tMin;
    const xScale = (t: number): number => plotX + ((t - tMin) / span) * plotW;
    const yScale = (v: number): number => plotY + ((dMax - v) / (dMax - dMin)) * plotH;
    return { tMin, span, dMin, dMax, xScale, yScale };
  }, [data, hasBaseline, baseline, hasData, plotX, plotW, plotY, plotH]);

  // الطبقة الثابتة: شبكة + المسار الرئيسي + منطقة متدرجة + خط المقارنة + تسميات
  const staticLayer = useMemo(() => {
    if (!scale || width <= 0) return null;
    const { xScale, yScale } = scale;

    const els: ReactNode[] = [];

    for (let k = 0; k < 5; k++) {
      const gy = plotY + (plotH * k) / 4;
      const gv = scale.dMax - ((scale.dMax - scale.dMin) * k) / 4;
      els.push(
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
            {fmtValue(gv)}
          </text>
        </g>,
      );
    }

    // خط المقارنة (شراء واحتفاظ): متقطع، بلا تعبئة، يُرسم بمقياس مستقل على نفس نطاق X
    if (hasBaseline) {
      let d = "";
      let pen = false;
      for (const p of baseline) {
        if (!Number.isFinite(p.t) || !Number.isFinite(p.value)) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${xScale(p.t).toFixed(2)},${yScale(p.value).toFixed(2)}`;
        pen = true;
      }
      if (d) {
        els.push(
          <path
            key="baseline"
            d={d}
            fill="none"
            stroke={BASE}
            strokeWidth={1.3}
            strokeDasharray="5 4"
          />,
        );
      }
    }

    // السلسلة الرئيسية: منطقة متدرجة + خط بتوهج ناعم
    let lineD = "";
    let pen = false;
    let allFinite = true;
    let firstX = 0;
    let lastX = 0;
    for (let i = 0; i < data.length; i++) {
      const p = data[i];
      if (!Number.isFinite(p.t) || !Number.isFinite(p.equity)) {
        pen = false;
        allFinite = false;
        continue;
      }
      const x = xScale(p.t);
      if (!pen) firstX = x;
      lastX = x;
      lineD += `${pen ? "L" : "M"}${x.toFixed(2)},${yScale(p.equity).toFixed(2)}`;
      pen = true;
    }
    if (lineD) {
      if (allFinite) {
        const areaD = `${lineD} L${lastX.toFixed(2)},${(plotY + plotH).toFixed(2)} L${firstX.toFixed(
          2,
        )},${(plotY + plotH).toFixed(2)} Z`;
        els.push(
          <path key="area" d={areaD} fill={`url(#${gid})`} stroke="none" />,
        );
      }
      els.push(
        <path
          key="line"
          d={lineD}
          fill="none"
          stroke={MAIN}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          style={{ filter: "drop-shadow(0 0 6px oklch(0.63 0.19 252 / 50%))" }}
        />,
      );
    }

    // تسميات التوقيت: 4 تسميات متساوية التباعد على السلسلة الرئيسية
    const labelCount = Math.min(4, data.length);
    const idxSet = new Set<number>();
    for (let k = 0; k < labelCount; k++) {
      idxSet.add(labelCount === 1 ? 0 : Math.round((k * (data.length - 1)) / (labelCount - 1)));
    }
    const idxs = Array.from(idxSet).sort((a, b) => a - b);
    const lastIdx = idxs[idxs.length - 1];
    for (const i of idxs) {
      const p = data[i];
      if (!p) continue;
      els.push(
        <text
          key={`tx-${i}`}
          x={xScale(p.t)}
          y={height - 5}
          textAnchor={i === lastIdx ? "end" : "middle"}
          fontSize={10}
          fill="#8ea0b8"
        >
          {fmtDateTime(p.t, false)}
        </text>,
      );
    }

    return <g>{els}</g>;
  }, [scale, data, hasBaseline, baseline, gid, width, height, plotX, plotW, plotY, plotH]);

  const onMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (!scale || data.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const tMouse = scale.tMin + ((Math.min(plotX + plotW, Math.max(plotX, x)) - plotX) / plotW) * scale.span;
    const i = Math.min(data.length - 1, Math.max(0, nearestIndexByT(data, tMouse)));
    setHover({ i, mx: x });
  };

  const tipW = Math.min(190, Math.max(120, width - 16));
  let tipLeft = 4;
  if (hover) {
    tipLeft =
      hover.mx > width / 2
        ? Math.max(4, hover.mx - 10 - tipW)
        : Math.max(4, Math.min(hover.mx + 10, width - tipW - 4));
  }

  const hoveredPoint = hover && data[hover.i] ? data[hover.i] : null;
  const hoveredBase =
    hoveredPoint && hasBaseline && baseline ? baseline[nearestIndexByT(baseline, hoveredPoint.t)] : null;
  const hoveredX = hoveredPoint && scale ? scale.xScale(hoveredPoint.t) : 0;
  const hoveredY = hoveredPoint && scale ? scale.yScale(hoveredPoint.equity) : 0;

  return (
    <div
      ref={ref}
      dir="ltr"
      className={cn("relative w-full overflow-hidden", className)}
      style={{ height: height + legendH }}
    >
      <div dir="ltr" className="flex h-5 items-center gap-2 px-1">
        <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: MAIN }} />
          قيمة المحفظة
        </span>
        {hasBaseline ? (
          <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <span
              className="inline-block h-2 w-2 rounded-full border border-dashed"
              style={{ borderColor: BASE }}
            />
            شراء واحتفاظ
          </span>
        ) : null}
      </div>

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
            aria-label="مخطط قيمة المحفظة"
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
          >
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={MAIN} stopOpacity={0.25} />
                <stop offset="100%" stopColor={MAIN} stopOpacity={0} />
              </linearGradient>
            </defs>
            {staticLayer}
            {hover && hoveredPoint && scale ? (
              <g>
                <line
                  x1={hoveredX}
                  x2={hoveredX}
                  y1={plotY}
                  y2={plotY + plotH}
                  style={{ stroke: "oklch(1 0 0 / 20%)" }}
                  strokeWidth={1}
                />
                <line
                  x1={plotX}
                  x2={plotX + plotW}
                  y1={hoveredY}
                  y2={hoveredY}
                  style={{ stroke: "oklch(1 0 0 / 20%)" }}
                  strokeWidth={1}
                />
                <circle cx={hoveredX} cy={hoveredY} r={3.5} fill={MAIN} stroke="#0a1220" strokeWidth={1.5} />
              </g>
            ) : null}
          </svg>

          {hover && hoveredPoint ? (
            <div
              dir="ltr"
              className="pointer-events-none absolute z-10 rounded-lg border border-white/10 bg-[#0a1220]/95 px-2.5 py-2 text-[11px] leading-snug shadow-xl"
              style={{ top: 8, left: tipLeft, width: tipW }}
            >
              <div className="num mb-1 text-[10px] text-muted-foreground">
                {fmtDateTime(hoveredPoint.t, true)}
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">قيمة المحفظة</span>
                <span className="num" style={{ color: MAIN }}>
                  {fmtValue(hoveredPoint.equity)}$
                </span>
              </div>
              {hasBaseline && hoveredBase ? (
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">شراء واحتفاظ</span>
                  <span className="num" style={{ color: BASE }}>
                    {fmtValue(hoveredBase.value)}$
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
