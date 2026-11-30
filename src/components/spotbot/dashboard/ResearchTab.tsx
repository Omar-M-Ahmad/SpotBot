"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  FlaskConical,
  Info,
  Layers,
  LineChart,
  Loader2,
  Microscope,
  Play,
  Repeat,
  TrendingDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { StatCard } from "@/components/spotbot/shared/StatCard";
import { getStrategy, STRATEGY_CATALOG } from "@/lib/strategies";
import { INTERVALS, SYMBOL_BASE_NAMES } from "@/lib/market";
import type { Interval } from "@/lib/types";
import { baseOf, fmtDateTime, fmtPct, pnlColor } from "@/lib/format";
import { cn } from "@/lib/utils";

// ===== أنواع استجابة /api/research/walkforward =====

interface FoldOos {
  returnPct: number;
  maxDrawdownPct: number;
  trades: number;
  winRate: number;
  profitFactor: number | null;
  benchmarkPct: number;
}

interface FoldResult {
  fold: number;
  trainFrom: number;
  trainTo: number;
  testFrom: number;
  testTo: number;
  bestParams: Record<string, number>;
  trainScore: number;
  oos: FoldOos;
}

interface WalkForwardAggregate {
  folds: number;
  oosMeanReturnPct: number;
  oosMeanDrawdownPct: number;
  positiveFolds: number;
  consistencyPct: number;
  combinedOOSReturnPct: number;
  noteAr: string;
}

interface WalkForwardResult {
  symbol: string;
  interval: string;
  strategyId: string;
  strategyNameAr: string;
  foldsResults: FoldResult[];
  aggregate: WalkForwardAggregate;
  candlesUsed: number;
  dataQuality: { missingCandles: number; duplicatesRemoved: number; invalidRemoved: number };
}

interface ExperimentRow {
  id: string;
  symbol: string;
  interval: string;
  strategyId: string;
  createdAt: number;
  aggregate: WalkForwardAggregate | null;
}

const CANDLE_OPTIONS = ["3000", "5000", "8000", "12000", "15000"];

export function ResearchTab() {
  // نموذج الإعدادات
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setInterval] = useState<Interval>("1h");
  const [strategyId, setStrategyId] = useState("ema_cross");
  const [folds, setFolds] = useState(3);
  const [totalCandles, setTotalCandles] = useState("5000");

  const [result, setResult] = useState<WalkForwardResult | null>(null);
  const [running, setRunning] = useState(false);
  const [experiments, setExperiments] = useState<ExperimentRow[] | null>(null);

  const loadExperiments = useCallback(async () => {
    try {
      const res = await fetch("/api/research/walkforward", { cache: "no-store" });
      const json = await res.json();
      setExperiments((json.experiments ?? []) as ExperimentRow[]);
    } catch {
      setExperiments([]);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadExperiments(), 0);
    return () => window.clearTimeout(timer);
  }, [loadExperiments]);

  const run = async () => {
    setRunning(true);
    setResult(null);
    try {
      const res = await fetch("/api/research/walkforward", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          symbol,
          interval,
          strategyId,
          folds,
          totalCandles: Number(totalCandles) || 5000,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "فشل تحليل Walk-Forward");
      setResult(json.result as WalkForwardResult);
      toast.success("اكتمل التحليل — النتائج خارج العينة جاهزة");
      void loadExperiments();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "فشل تشغيل تحليل Walk-Forward");
    } finally {
      setRunning(false);
    }
  };

  const a = result?.aggregate;
  const dq = result?.dataQuality;
  const dqIssues =
    dq != null && (dq.missingCandles > 0 || dq.duplicatesRemoved > 0 || dq.invalidRemoved > 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold md:text-xl">الأبحاث والمحسّن</h1>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground md:text-sm">
          محسّن معاملات بمنهجية Walk-Forward زمنية صارمة: يبحث عن أفضل المعاملات على بيانات التدريب فقط ثم يقيّمها على
          قطاعات لم يرها التدريب — بلا تسرب بيانات ولا تحيز مستقبلي.
        </p>
      </div>

      {/* ===== إعداد التحليل ===== */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="mb-4 flex items-center gap-2">
          <FlaskConical className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 className="text-base font-semibold">إعداد تحليل Walk-Forward</h3>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">الزوج</Label>
            <Select value={symbol} onValueChange={setSymbol}>
              <SelectTrigger className="w-full" aria-label="اختيار الزوج">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {Object.keys(SYMBOL_BASE_NAMES).map((s) => (
                  <SelectItem key={s} value={s}>
                    <span className="num">{baseOf(s)}/USDT</span>
                    <span className="ms-2 text-xs text-muted-foreground">{SYMBOL_BASE_NAMES[s]}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">الفاصل الزمني</Label>
            <Select value={interval} onValueChange={(v) => setInterval(v as Interval)}>
              <SelectTrigger className="w-full" aria-label="اختيار الفاصل الزمني">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTERVALS.map((i) => (
                  <SelectItem key={i.id} value={i.id}>
                    {i.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">الاستراتيجية</Label>
            <Select value={strategyId} onValueChange={setStrategyId}>
              <SelectTrigger className="w-full" aria-label="اختيار الاستراتيجية">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STRATEGY_CATALOG.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.nameAr}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">عدد الشموع الكلي</Label>
            <Select value={totalCandles} onValueChange={setTotalCandles}>
              <SelectTrigger className="w-full" aria-label="عدد الشموع">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CANDLE_OPTIONS.map((c) => (
                  <SelectItem key={c} value={c}>
                    <span className="num">{c}</span> شمعة تاريخية
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* القطاعات الزمنية */}
        <div className="mt-4 border-t border-border/60 pt-4">
          <div className="space-y-2 sm:max-w-sm">
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">عدد القطاعات الزمنية (Folds)</Label>
              <span className="num text-xs font-semibold text-primary">{folds}</span>
            </div>
            <Slider
              aria-label="عدد القطاعات الزمنية"
              min={2}
              max={5}
              step={1}
              value={[folds]}
              onValueChange={([v]) => setFolds(v)}
            />
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              يقسّم البيانات إلى <span className="num">{folds}</span> قطاعات متتالية: التحسين على الماضي فقط
              والتقييم خارج العينة على كل قطاع.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
          <Button onClick={run} disabled={running} className="gap-2 sm:w-52">
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {running ? "جارٍ التحليل..." : "تشغيل التحليل"}
          </Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            قد يستغرق التحليل من 10 إلى 60 ثانية حسب عدد الشموع والقطاعات — بيانات تاريخية حقيقية من Binance.
          </p>
        </div>
        {running && (
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-primary/5 p-3 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
            يجري التحليل عبر قطاعات زمنية متتالية...
          </div>
        )}
      </div>

      {/* ===== النتائج ===== */}
      {result && a && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-4">
            <StatCard
              label="متوسط العائد خارج العينة"
              value={fmtPct(a.oosMeanReturnPct)}
              tone={a.oosMeanReturnPct >= 0 ? "up" : "down"}
              sub={`على ${a.folds} قطاعات زمنية متتالية`}
              icon={LineChart}
            />
            <StatCard
              label="متوسط التراجع"
              value={`-${a.oosMeanDrawdownPct.toFixed(2)}%`}
              tone="down"
              sub="أقصى تراجع داخل اختبارات خارج العينة"
              icon={TrendingDown}
            />
            <StatCard
              label="اتساق النتائج"
              value={`${a.consistencyPct.toFixed(1)}%`}
              sub={`${a.positiveFolds} من ${a.folds} قطاعات رابحة`}
              icon={Repeat}
            />
            <StatCard
              label="العائد المجمّع OOS"
              value={fmtPct(a.combinedOOSReturnPct)}
              tone={a.combinedOOSReturnPct >= 0 ? "up" : "down"}
              sub="مضاعفة رأس المال عبر القطاعات بالتتابع"
              icon={Layers}
            />
          </div>

          {/* جدول القطاعات */}
          <div className="glass-card rounded-2xl p-4 md:p-6">
            <h3 className="mb-3 text-sm font-semibold">
              نتائج القطاعات خارج العينة — {result.strategyNameAr} على{" "}
              <span className="num">{result.symbol}</span> (فاصل <span className="num">{result.interval}</span>)
            </h3>
            <div className="overflow-x-auto rounded-xl border border-border/50">
              <table className="w-full text-xs">
                <thead className="bg-card/95">
                  <tr className="text-muted-foreground">
                    <th className="px-3 py-2.5 text-start font-medium">القطاع</th>
                    <th className="px-3 py-2.5 text-start font-medium">المعاملات المثلى (من التدريب)</th>
                    <th className="px-3 py-2.5 text-start font-medium">العائد</th>
                    <th className="px-3 py-2.5 text-start font-medium">أقصى تراجع</th>
                    <th className="px-3 py-2.5 text-start font-medium">الصفقات</th>
                    <th className="px-3 py-2.5 text-start font-medium">الرابحة</th>
                    <th className="hidden px-3 py-2.5 text-start font-medium md:table-cell">معامل الربح</th>
                    <th className="hidden px-3 py-2.5 text-start font-medium md:table-cell">السوق (مقارنة)</th>
                  </tr>
                </thead>
                <tbody>
                  {result.foldsResults.map((f) => {
                    const paramDefs = getStrategy(result.strategyId).params;
                    return (
                      <tr key={f.fold} className="border-t border-border/40">
                        <td className="num px-3 py-2.5 font-bold">{f.fold}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {Object.entries(f.bestParams).map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary"
                              >
                                {paramDefs.find((p) => p.key === k)?.label ?? k} <span className="num">{v}</span>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className={cn("num px-3 py-2.5 font-bold", pnlColor(f.oos.returnPct))}>
                          {fmtPct(f.oos.returnPct)}
                        </td>
                        <td className="num px-3 py-2.5 text-rose-400">-{f.oos.maxDrawdownPct.toFixed(2)}%</td>
                        <td className="num px-3 py-2.5">{f.oos.trades}</td>
                        <td className="num px-3 py-2.5">{f.oos.winRate.toFixed(1)}%</td>
                        <td className="num hidden px-3 py-2.5 md:table-cell">
                          {f.oos.profitFactor != null ? f.oos.profitFactor.toFixed(2) : "—"}
                        </td>
                        <td className={cn("num hidden px-3 py-2.5 md:table-cell", pnlColor(f.oos.benchmarkPct))}>
                          {fmtPct(f.oos.benchmarkPct)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 rounded-xl bg-primary/5 p-3 text-[11px] leading-relaxed text-muted-foreground">
              {a.noteAr}
            </p>
            {dqIssues && dq && (
              <p className="mt-2 text-[11px] leading-relaxed text-amber-400">
                جودة البيانات: <span className="num font-semibold">{dq.missingCandles}</span> شمعة مفقودة ·{" "}
                <span className="num font-semibold">{dq.duplicatesRemoved}</span> شمعة مكررة أزيلت ·{" "}
                <span className="num font-semibold">{dq.invalidRemoved}</span> شمعة غير صالحة أزيلت
              </p>
            )}
          </div>
        </div>
      )}

      {/* ===== تجارب سابقة ===== */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="mb-3 flex items-center gap-2">
          <Microscope className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold">تجارب سابقة</h3>
        </div>
        {experiments === null ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : experiments.length === 0 ? (
          <p className="text-xs text-muted-foreground">لا توجد تجارب محفوظة بعد — شغّل أول تحليل من الأعلى.</p>
        ) : (
          <div className="max-h-96 overflow-y-auto rounded-xl border border-border/50">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card/95 backdrop-blur">
                <tr className="text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">التاريخ</th>
                  <th className="px-3 py-2.5 text-start font-medium">الزوج</th>
                  <th className="hidden px-3 py-2.5 text-start font-medium sm:table-cell">الفاصل</th>
                  <th className="hidden px-3 py-2.5 text-start font-medium sm:table-cell">الاستراتيجية</th>
                  <th className="px-3 py-2.5 text-start font-medium">العائد المجمّع OOS</th>
                </tr>
              </thead>
              <tbody>
                {experiments.map((e) => (
                  <tr key={e.id} className="border-t border-border/40">
                    <td className="num px-3 py-2.5 text-muted-foreground">{fmtDateTime(e.createdAt)}</td>
                    <td className="num px-3 py-2.5 font-semibold">{e.symbol}</td>
                    <td className="num hidden px-3 py-2.5 sm:table-cell">{e.interval}</td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">{getStrategy(e.strategyId).nameAr}</td>
                    <td
                      className={cn(
                        "num px-3 py-2.5 font-bold",
                        pnlColor(e.aggregate?.combinedOOSReturnPct ?? null),
                      )}
                    >
                      {e.aggregate?.combinedOOSReturnPct != null
                        ? fmtPct(e.aggregate.combinedOOSReturnPct)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* إخلاء المسؤولية المنهجي */}
      <p className="flex items-start gap-2 rounded-xl border border-border/50 bg-card/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        التحسين يجري على بيانات التدريب فقط وتقييم النتائج على قطاعات لم يرها التدريب إطلاقاً — النتائج خارج العينة
        هي المؤشر الوحيد الموثوق.
      </p>
    </div>
  );
}
