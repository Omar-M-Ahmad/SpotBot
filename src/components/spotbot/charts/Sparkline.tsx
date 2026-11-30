"use client";

// مخطط مصغر (Sparkline) بـ SVG خالص: خط + تعبئة متدرجة، بدون محاور أو تفاعل.

import { useId, useMemo } from "react";
import { cn } from "@/lib/utils";

export interface SparklineProps {
  data: number[];
  up?: boolean; // true → أخضر، false → أحمر
  width?: number; // عرض viewBox (default 200)
  height?: number; // ارتفاع viewBox (default 64)
  className?: string;
}

export function Sparkline({ data, up = false, width = 200, height = 64, className }: SparklineProps) {
  const rawId = useId();
  const gid = `sparkgrad-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const color = up ? "#34d399" : "#fb7185";

  const geo = useMemo(() => {
    let mn = Infinity;
    let mx = -Infinity;
    let count = 0;
    for (const v of data) {
      if (Number.isFinite(v)) {
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        count++;
      }
    }
    if (count < 2) return null;
    if (mx === mn) {
      const p = Math.abs(mn) * 0.01 || 1;
      mn -= p;
      mx += p;
    }
    const top = height * 0.12;
    const bot = height * 0.88;
    const span = mx - mn;
    const n = data.length;
    const pts: string[] = [];
    let firstX = 0;
    let lastX = 0;
    for (let i = 0; i < n; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) continue;
      const x = (i / (n - 1)) * width;
      const y = top + ((mx - v) / span) * (bot - top);
      if (pts.length === 0) {
        firstX = x;
      }
      lastX = x;
      pts.push(`${x.toFixed(2)},${y.toFixed(2)}`);
    }
    const line = `M${pts[0]} L${pts.slice(1).join(" L")}`;
    const area = `${line} L${lastX.toFixed(2)},${height} L${firstX.toFixed(2)},${height} Z`;
    return { points: pts.join(" "), line, area };
  }, [data, width, height]);

  return (
    <div className={cn("w-full", className)} style={{ height }} aria-hidden="true">
      {geo ? (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="block h-full w-full"
        >
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={geo.area} fill={`url(#${gid})`} stroke="none" />
          <polyline
            points={geo.points}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : null}
    </div>
  );
}
