"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Loader2, Percent, RefreshCw, Scale, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/spotbot/shared/StatCard";
import type { BotTradeView } from "@/lib/types";
import { fmtDateTime, fmtPct, fmtQty, fmtUsdSmart, pnlColor } from "@/lib/format";
import { cn } from "@/lib/utils";

interface TradesResponse {
  trades: BotTradeView[];
  summary: {
    total: number;
    closedTrades: number;
    wins: number;
    winRate: number;
    realizedPnl: number;
    totalFees: number;
  };
}

export function HistoryTab() {
  const [data, setData] = useState<TradesResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/bot/trades");
      const json = await res.json();
      if (res.ok) setData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold md:text-xl">سجل الصفقات الكامل</h1>
          <p className="mt-1 text-xs text-muted-foreground md:text-sm">
            كل أمر نفّذه الروبوت مسجل هنا بالسعر والوقت والسبب — شفافية كاملة.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} className="gap-1.5">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          تحديث
        </Button>
      </div>

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-4">
            <StatCard
              label="إجمالي الأوامر"
              value={String(data.summary.total)}
              icon={Wallet}
              sub={`${data.summary.closedTrades} صفقة مكتملة`}
            />
            <StatCard
              label="معدل الصفقات الرابحة"
              value={`${data.summary.winRate.toFixed(1)}%`}
              icon={Percent}
              sub={`${data.summary.wins} رابحة من ${data.summary.closedTrades}`}
            />
            <StatCard
              label="صافي الربح المحقق"
              value={`${fmtUsdSmart(data.summary.realizedPnl)}$`}
              tone={data.summary.realizedPnl > 0 ? "up" : data.summary.realizedPnl < 0 ? "down" : "default"}
              icon={data.summary.realizedPnl >= 0 ? ArrowUpRight : ArrowDownRight}
            />
            <StatCard
              label="إجمالي الرسوم المدفوعة"
              value={`${fmtUsdSmart(data.summary.totalFees)}$`}
              icon={Scale}
              sub="رسوم سبوت 0.1% لكل أمر"
            />
          </div>

          <div className="glass-card rounded-2xl p-4 md:p-6">
            {data.trades.length === 0 ? (
              <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-border/60 text-xs text-muted-foreground">
                السجل فارغ — شغّل الروبوت أو جرّب الاختبار الرجعي
              </div>
            ) : (
              <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-border/50">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card/95 backdrop-blur">
                    <tr className="text-muted-foreground">
                      <th className="px-3 py-2.5 text-start font-medium">الوقت</th>
                      <th className="px-3 py-2.5 text-start font-medium">الاتجاه</th>
                      <th className="px-3 py-2.5 text-start font-medium">السعر</th>
                      <th className="px-3 py-2.5 text-start font-medium">الكمية</th>
                      <th className="px-3 py-2.5 text-start font-medium">القيمة</th>
                      <th className="px-3 py-2.5 text-start font-medium">الرسوم</th>
                      <th className="px-3 py-2.5 text-start font-medium">النتيجة</th>
                      <th className="hidden px-3 py-2.5 text-start font-medium lg:table-cell">السبب</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.trades.map((t) => (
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
                        <td className="num px-3 py-2.5">{fmtQty(t.qty)}</td>
                        <td className="num px-3 py-2.5">{fmtUsdSmart(t.quoteAmount)}$</td>
                        <td className="num px-3 py-2.5 text-muted-foreground">{fmtUsdSmart(t.fee)}$</td>
                        <td className={cn("num px-3 py-2.5 font-semibold", pnlColor(t.pnlPct))}>
                          {t.pnlPct != null ? `${fmtPct(t.pnlPct)} (${fmtUsdSmart(t.pnl ?? 0)}$)` : "—"}
                        </td>
                        <td className="hidden px-3 py-2.5 text-muted-foreground lg:table-cell">{t.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-destructive/40 p-4 text-sm text-rose-400">
          تعذر جلب السجل — حاول التحديث مرة أخرى.
        </div>
      )}
    </div>
  );
}
