"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { CandleChart } from "@/components/spotbot/charts/CandleChart";
import { useTickers, tickerMap } from "@/hooks/useTickers";
import { INTERVALS, SYMBOL_BASE_NAMES, TRADING_SYMBOLS } from "@/lib/market";
import type { Candle, Interval } from "@/lib/types";
import { baseOf, fmtCompact, fmtPct, fmtUsdSmart } from "@/lib/format";
import { cn } from "@/lib/utils";

export function MarketTab() {
  const [symbol, setSymbol] = useState<string>("BTCUSDT");
  const [timeframe, setTimeframe] = useState<Interval>("1h");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const { tickers } = useTickers({ intervalMs: 12_000 });
  const map = tickerMap(tickers);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/market/klines?symbol=${symbol}&interval=${timeframe}&limit=300`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "تعذر جلب الشموع");
      setCandles(json.candles ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطأ غير معروف");
    } finally {
      setLoading(false);
    }
  }, [symbol, timeframe]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void load(), 0);
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => {
      window.clearTimeout(initialLoad);
      clearInterval(id);
    };
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    if (!q) return [...TRADING_SYMBOLS];
    return TRADING_SYMBOLS.filter((s) => s.includes(q) || SYMBOL_BASE_NAMES[s]?.includes(search.trim()));
  }, [search]);

  const tk = map[symbol];

  return (
    <div className="space-y-4">
      {/* ملخص الزوج */}
      <div className="glass-card flex flex-col gap-3 rounded-2xl p-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex items-baseline gap-2">
            <h2 className="text-lg font-bold">{baseOf(symbol)}/USDT</h2>
            <span className="text-xs text-muted-foreground">{SYMBOL_BASE_NAMES[symbol]}</span>
          </div>
          <p className="num mt-1 text-2xl font-bold" dir="ltr">
            {tk ? `${fmtUsdSmart(tk.price)}$` : loading ? "…" : "—"}
            {tk && (
              <span className={cn("ms-2 text-sm font-semibold", tk.changePercent >= 0 ? "text-emerald-400" : "text-rose-400")}>
                {fmtPct(tk.changePercent, 2)}
              </span>
            )}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-4 text-xs">
          <div>
            <p className="text-muted-foreground">أعلى 24س</p>
            <p className="num font-semibold">{tk ? `${fmtUsdSmart(tk.highPrice)}$` : "—"}</p>
          </div>
          <div>
            <p className="text-muted-foreground">أدنى 24س</p>
            <p className="num font-semibold">{tk ? `${fmtUsdSmart(tk.lowPrice)}$` : "—"}</p>
          </div>
          <div>
            <p className="text-muted-foreground">حجم 24س</p>
            <p className="num font-semibold">{tk ? `${fmtCompact(tk.quoteVolume)}$` : "—"}</p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        {/* قائمة الأزواج */}
        <div className="glass-card rounded-2xl p-3">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن زوج..."
              className="ps-8 text-xs"
              aria-label="بحث عن زوج تداول"
            />
          </div>
          <div className="mt-2 max-h-64 space-y-1 overflow-y-auto lg:max-h-[480px]">
            {filtered.map((s) => {
              const t = map[s];
              const active = s === symbol;
              return (
                <button
                  key={s}
                  onClick={() => setSymbol(s)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-start transition-colors",
                    active ? "bg-primary/12 text-primary" : "hover:bg-accent/50",
                  )}
                >
                  <div>
                    <p className={cn("text-xs font-bold", active && "text-primary")}>{baseOf(s)}</p>
                    <p className="text-[10px] text-muted-foreground">{SYMBOL_BASE_NAMES[s]}</p>
                  </div>
                  <div className="text-end">
                    <p className="num text-xs font-semibold">{t ? fmtUsdSmart(t.price) : "…"}</p>
                    {t && (
                      <p className={cn("num text-[10px] font-semibold", t.changePercent >= 0 ? "text-emerald-400" : "text-rose-400")}>
                        {fmtPct(t.changePercent, 1)}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* الشارت */}
        <div className="glass-card rounded-2xl p-3 md:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="الفاصل الزمني">
              {INTERVALS.map((i) => (
                <button
                  key={i.id}
                  onClick={() => setTimeframe(i.id)}
                  className={cn(
                    "num rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                    timeframe === i.id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent/50",
                  )}
                  aria-pressed={timeframe === i.id}
                >
                  {i.id}
                </button>
              ))}
            </div>
            <Button variant="ghost" size="sm" onClick={() => void load()} className="gap-1.5 text-xs">
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              تحديث
            </Button>
          </div>
          <div dir="ltr">
            {error ? (
              <div className="flex h-80 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-destructive/40 text-sm text-rose-400">
                <span>{error}</span>
                <Button variant="outline" size="sm" onClick={() => void load()}>
                  إعادة المحاولة
                </Button>
              </div>
            ) : loading && candles.length === 0 ? (
              <Skeleton className="h-80 w-full rounded-xl" />
            ) : (
              <CandleChart candles={candles} height={420} />
            )}
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground">
            شموع حقيقية من Binance — تحديث تلقائي كل 30 ثانية.
          </p>
        </div>
      </div>
    </div>
  );
}
