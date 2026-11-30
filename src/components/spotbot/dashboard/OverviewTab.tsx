"use client";

import { ArrowLeftRight, Bot, ChevronLeft, Play, Square, Wallet, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Sparkline } from "@/components/spotbot/charts/Sparkline";
import { StatCard } from "@/components/spotbot/shared/StatCard";
import { useBot } from "@/components/spotbot/dashboard/DashboardShell";
import { useNavStore } from "@/lib/store";
import { useTickers, tickerMap } from "@/hooks/useTickers";
import { TRADING_SYMBOLS, SYMBOL_BASE_NAMES } from "@/lib/market";
import { getStrategy } from "@/lib/strategies";
import { baseOf, fmtDateTime, fmtPct, fmtUsdSmart, pnlColor } from "@/lib/format";
import { cn } from "@/lib/utils";

export function OverviewTab() {
  const { state, loading, apply, refresh } = useBot();
  const setTab = useNavStore((s) => s.setTab);
  const { tickers } = useTickers({ intervalMs: 15_000 });
  const map = tickerMap(tickers);

  const toggleBot = async () => {
    if (!state) return;
    const running = state.status === "RUNNING";
    try {
      const res = await fetch(running ? "/api/bot/stop" : "/api/bot/start", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      apply(json);
      void refresh();
    } catch {
      // الأخطاء تظهر في تبويب الروبوت
    }
  };

  if (loading || !state) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  const strategy = getStrategy(state.strategyId);
  const running = state.status === "RUNNING";
  const spark = state.snapshots.map((s) => s.equity);
  const topSymbols = [...TRADING_SYMBOLS].slice(0, 4);

  return (
    <div className="space-y-5">
      {/* ملخص المحفظة */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-4">
        <StatCard
          label="القيمة الإجمالية للمحفظة"
          value={`${fmtUsdSmart(state.equity)}$`}
          icon={Wallet}
          tone="accent"
          sub={`رأس المال الابتدائي ${fmtUsdSmart(state.initialCapital)}$`}
        />
        <StatCard
          label="الربح المحقق"
          value={`${fmtUsdSmart(state.realizedPnl)}$`}
          tone={state.realizedPnl > 0 ? "up" : state.realizedPnl < 0 ? "down" : "default"}
          icon={ArrowLeftRight}
          sub={`الرسوم المدفوعة ${fmtUsdSmart(state.totalFees)}$`}
        />
        <StatCard
          label="الربح غير المحقق"
          value={state.positionQty > 0 ? `${fmtUsdSmart(state.unrealizedPnl)}$` : "—"}
          tone={state.unrealizedPnl > 0 ? "up" : state.unrealizedPnl < 0 ? "down" : "default"}
          icon={Zap}
          sub={
            state.positionQty > 0
              ? `مركز مفتوح بمتوسط ${fmtUsdSmart(state.avgEntry)}$`
              : "لا يوجد مركز مفتوح"
          }
        />
        <StatCard
          label={`سعر ${baseOf(state.symbol)} الحالي`}
          value={`${fmtUsdSmart(state.price)}$`}
          tone={state.changePercent24h >= 0 ? "up" : "down"}
          icon={Zap}
          sub={`تغير 24 ساعة ${fmtPct(state.changePercent24h)}`}
        />
      </div>

      {/* حالة الروبوت */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                "flex h-11 w-11 items-center justify-center rounded-xl",
                running ? "bg-emerald-500/15 text-emerald-400" : "bg-primary/10 text-primary",
              )}
            >
              <Bot className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold">{strategy.nameAr}</h3>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-bold",
                    running ? "bg-emerald-500/15 text-emerald-400" : "bg-muted text-muted-foreground",
                  )}
                >
                  {running ? "يعمل الآن" : "متوقف"}
                </span>
              </div>
              <p className="num mt-1 text-xs text-muted-foreground">
                {state.symbol} · فاصل {state.interval} · أمر {fmtUsdSmart(state.quoteOrderUsd)}$
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={toggleBot} size="sm" className="gap-2" variant={running ? "secondary" : "default"}>
              {running ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {running ? "إيقاف" : "تشغيل"}
            </Button>
            <Button onClick={() => setTab("live")} size="sm" variant="outline" className="gap-1.5">
              فتح الروبوت
              <ChevronLeft className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {state.readout.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/60 pt-4 sm:grid-cols-3">
            {state.readout.map((r) => (
              <div key={r.label}>
                <p className="text-[10px] text-muted-foreground">{r.label}</p>
                <p className="num mt-0.5 text-sm font-semibold">{r.value}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* منحنى القيمة */}
        <div className="glass-card rounded-2xl p-4 md:p-5">
          <h3 className="text-sm font-semibold">تطور قيمة المحفظة (لقطات حية)</h3>
          <div className="mt-3" dir="ltr">
            {spark.length >= 2 ? (
              <Sparkline data={spark} up={spark[spark.length - 1] >= spark[0]} height={120} width={520} />
            ) : (
              <div className="flex h-[120px] items-center justify-center rounded-xl border border-dashed border-border/60 text-xs text-muted-foreground">
                ستظهر اللقطات تلقائياً أثناء عمل الروبوت (لقطة كل دقيقة كحد أقصى)
              </div>
            )}
          </div>
        </div>

        {/* السوق السريع */}
        <div className="glass-card rounded-2xl p-4 md:p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">السوق المباشر (أسعار حقيقية)</h3>
            <button onClick={() => setTab("market")} className="text-xs text-primary hover:underline">
              عرض الكل
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {topSymbols.map((s) => {
              const tk = map[s];
              return (
                <button
                  key={s}
                  onClick={() => setTab("market")}
                  className="rounded-xl border border-border/60 bg-card/60 p-3 text-start transition-colors hover:border-primary/40 hover:bg-accent/40"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{baseOf(s)}</span>
                    {tk && (
                      <span
                        className={cn(
                          "num text-[10px] font-bold",
                          tk.changePercent >= 0 ? "text-emerald-400" : "text-rose-400",
                        )}
                      >
                        {fmtPct(tk.changePercent, 1)}
                      </span>
                    )}
                  </div>
                  <p className="num mt-1 text-sm font-semibold">
                    {tk ? `${fmtUsdSmart(tk.price)}$` : "…"}
                  </p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">{SYMBOL_BASE_NAMES[s]}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* آخر الصفقات */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">آخر عمليات الروبوت</h3>
          <button onClick={() => setTab("history")} className="text-xs text-primary hover:underline">
            السجل الكامل
          </button>
        </div>
        {state.trades.length === 0 ? (
          <div className="flex h-24 items-center justify-center rounded-xl border border-dashed border-border/60 text-xs text-muted-foreground">
            لا توجد عمليات بعد — شغّل الروبوت وانتظر إشارة أولى
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto rounded-xl border border-border/50">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card/95 backdrop-blur">
                <tr className="text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">الوقت</th>
                  <th className="px-3 py-2.5 text-start font-medium">الاتجاه</th>
                  <th className="px-3 py-2.5 text-start font-medium">السعر</th>
                  <th className="px-3 py-2.5 text-start font-medium">النتيجة</th>
                </tr>
              </thead>
              <tbody>
                {state.trades.slice(0, 8).map((t) => (
                  <tr key={t.id} className="border-t border-border/40">
                    <td className="num px-3 py-2.5 text-muted-foreground">{fmtDateTime(t.t)}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[11px] font-bold",
                          t.side === "BUY" ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400",
                        )}
                      >
                        {t.side === "BUY" ? "شراء" : "بيع"}
                      </span>
                    </td>
                    <td className="num px-3 py-2.5">{fmtUsdSmart(t.price)}$</td>
                    <td className={cn("num px-3 py-2.5 font-semibold", pnlColor(t.pnlPct))}>
                      {t.pnlPct != null ? fmtPct(t.pnlPct) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
