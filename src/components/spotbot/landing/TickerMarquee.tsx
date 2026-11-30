"use client";

import { useTickers } from "@/hooks/useTickers";
import { baseOf, fmtPct, fmtUsdSmart } from "@/lib/format";
import { cn } from "@/lib/utils";

const SKELETON_COUNT = 8;
const MAX_CHIPS = 16;

export function TickerMarquee() {
  const { tickers, loading } = useTickers({ intervalMs: 15000 });

  // أثناء التحميل الأول: هياكل عظمية فقط
  if (loading && tickers.length === 0) {
    return (
      <section aria-label="جارٍ تحميل أسعار السوق" className="marquee-wrap overflow-hidden border-y border-border/60 bg-card/40 py-3">
        <div dir="ltr" className="flex gap-3 overflow-hidden px-4">
          {Array.from({ length: SKELETON_COUNT }).map((_, i) => (
            <div key={i} className="animate-shimmer h-7 w-28 rounded-lg" />
          ))}
        </div>
      </section>
    );
  }

  // فشل التحميل وتوفر بيانات: لا نعرض شيئاً
  if (tickers.length === 0) return null;

  const list = tickers.slice(0, MAX_CHIPS);

  return (
    <section
      aria-label="أسعار السوق اللحظية من Binance"
      className="marquee-wrap overflow-hidden border-y border-border/60 bg-card/40 py-3"
    >
      {/* المسار مكرر مرتين لحلقة سلسة — بيانات Binance حقيقية */}
      <div dir="ltr" className="animate-marquee flex w-max">
        {[0, 1].map((half) => (
          <div
            key={half}
            aria-hidden={half === 1 ? true : undefined}
            className="flex gap-3 pe-3"
          >
            {list.map((t) => {
              const up = t.changePercent >= 0;
              return (
                <div
                  key={`${half}-${t.symbol}`}
                  className="flex items-center gap-2 rounded-lg border border-border/50 bg-background/60 px-3 py-1.5"
                >
                  <span className="num text-xs font-bold text-foreground">{baseOf(t.symbol)}</span>
                  <span className="num text-xs text-foreground/80">${fmtUsdSmart(t.price)}</span>
                  <span
                    className={cn(
                      "num text-[11px] font-bold",
                      up ? "text-emerald-400" : "text-rose-400",
                    )}
                  >
                    {fmtPct(t.changePercent)}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
