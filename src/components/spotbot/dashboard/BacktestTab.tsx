"use client";

import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { BacktestPanel } from "@/components/spotbot/shared/BacktestPanel";
import { Skeleton } from "@/components/ui/skeleton";
import { getStrategy } from "@/lib/strategies";
import { fmtDate, fmtPct, pnlColor } from "@/lib/format";
import { cn } from "@/lib/utils";

interface RunRow {
  id: string;
  symbol: string;
  interval: string;
  strategyId: string;
  initialCapital: number;
  candlesUsed: number;
  fromTime: number;
  toTime: number;
  returnPct: number;
  createdAt: number;
}

export function BacktestTab() {
  const [runs, setRuns] = useState<RunRow[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/backtest")
      .then((r) => r.json())
      .then((json) => {
        if (alive) setRuns(json.runs ?? []);
      })
      .catch(() => {
        if (alive) setRuns([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold md:text-xl">مختبر الاختبار الرجعي</h1>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground md:text-sm">
          شغّل أي استراتيجية على شموع Binance الحقيقية — رسوم وانزلاق مطبقان تلقائياً، والنتائج محسوبة بالكامل من
          البيانات دون أي تدخل.
        </p>
      </div>

      <BacktestPanel />

      {/* سجل آخر الاختبارات */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="mb-3 flex items-center gap-2">
          <Clock3 className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold">آخر الاختبارات التي أجريتها على المنصة</h3>
        </div>
        {runs === null ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : runs.length === 0 ? (
          <p className="text-xs text-muted-foreground">لا يوجد سجل بعد — شغّل أول اختبار من الأعلى.</p>
        ) : (
          <div className="max-h-72 overflow-y-auto rounded-xl border border-border/50">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card/95 backdrop-blur">
                <tr className="text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">الزوج</th>
                  <th className="px-3 py-2.5 text-start font-medium">الاستراتيجية</th>
                  <th className="hidden px-3 py-2.5 text-start font-medium md:table-cell">الفترة</th>
                  <th className="px-3 py-2.5 text-start font-medium">العائد</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-t border-border/40">
                    <td className="num px-3 py-2.5 font-semibold">
                      {r.symbol} · {r.interval}
                    </td>
                    <td className="px-3 py-2.5">{getStrategy(r.strategyId).nameAr}</td>
                    <td className="num hidden px-3 py-2.5 text-muted-foreground md:table-cell">
                      {fmtDate(r.fromTime)} ← {fmtDate(r.toTime)}
                    </td>
                    <td className={cn("num px-3 py-2.5 font-bold", pnlColor(r.returnPct))}>
                      {fmtPct(r.returnPct)}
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
