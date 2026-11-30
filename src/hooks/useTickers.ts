"use client";

import { useEffect, useState } from "react";
import type { Ticker24h } from "@/lib/types";

interface UseTickersOptions {
  symbols?: string[];
  intervalMs?: number;
}

/** جلب ملخصات 24 ساعة الحقيقية من الخادم مع تحديث دوري */
export function useTickers({ symbols, intervalMs = 15_000 }: UseTickersOptions = {}) {
  const [tickers, setTickers] = useState<Ticker24h[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const key = (symbols ?? []).join(",");

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;

    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const q = key ? `?symbols=${encodeURIComponent(key)}` : "";
        const res = await fetch(`/api/market/tickers${q}`);
        const json = await res.json();
        if (!alive) return;
        if (!res.ok) throw new Error(json.error ?? "خطأ في جلب البيانات");
        setTickers(json.tickers ?? []);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "خطأ غير معروف");
      } finally {
        if (alive) setLoading(false);
      }
    };

    load();
    timer = setInterval(load, intervalMs);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [intervalMs, key]);

  return { tickers, loading, error };
}

/** خريطة سريعة رمز -> ملخص */
export function tickerMap(tickers: Ticker24h[]): Record<string, Ticker24h> {
  const map: Record<string, Ticker24h> = {};
  for (const t of tickers) map[t.symbol] = t;
  return map;
}
