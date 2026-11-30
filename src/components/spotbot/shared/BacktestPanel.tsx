"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Bot, BrainCircuit, ChartCandlestick, LineChart, Loader2, Play, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CandleChart } from "@/components/spotbot/charts/CandleChart";
import { EquityChart } from "@/components/spotbot/charts/EquityChart";
import { StatCard } from "@/components/spotbot/shared/StatCard";
import { defaultParams, getStrategy, STRATEGY_CATALOG } from "@/lib/strategies";
import { INTERVALS, SYMBOL_BASE_NAMES } from "@/lib/market";
import type { Interval } from "@/lib/types";
import { baseOf, fmtDate, fmtDateTime, fmtPct, fmtQty, fmtUsdSmart, pnlColor } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BacktestResult } from "@/lib/types";

interface BacktestPanelProps {
  className?: string;
}

export function BacktestPanel({ className }: BacktestPanelProps) {
  const [symbol, setSymbol] = useState<string>("BTCUSDT");
  const [interval, setInterval] = useState<Interval>("1h");
  const [strategyId, setStrategyId] = useState<string>("ema_cross");
  const [params, setParams] = useState<Record<string, number>>(() => defaultParams(getStrategy("ema_cross")));
  const [capital, setCapital] = useState("10000");
  const [orderUsd, setOrderUsd] = useState("2000");
  const [candlesLimit, setCandlesLimit] = useState("1000");
  const [useAdaptive, setUseAdaptive] = useState(false);

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [running, setRunning] = useState(false);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);

  const strategy = getStrategy(strategyId);

  const onStrategyChange = (id: string) => {
    setStrategyId(id);
    setParams(defaultParams(getStrategy(id)));
  };

  const baseline = useMemo(() => {
    if (!result || result.equityCurve.length === 0) return undefined;
    const first = result.equityCurve[0].price;
    if (!first) return undefined;
    return result.equityCurve.map((p) => ({
      t: p.t,
      value: result.metrics.initialCapital * (p.price / first),
    }));
  }, [result]);

  const run = async () => {
    setRunning(true);
    setResult(null);
    setAnalysis(null);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          symbol,
          interval,
          strategyId,
          params,
          initialCapital: Number(capital) || 10000,
          quoteOrderUsd: Number(orderUsd) || 2000,
          limit: Number(candlesLimit) || 1000,
          useAdaptive,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "فشل الاختبار");
      setResult(json.result as BacktestResult);
      toast.success("اكتمل الاختبار الرجعي على بيانات حقيقية");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "فشل الاختبار الرجعي");
    } finally {
      setRunning(false);
    }
  };

  const analyze = async () => {
    if (!result) return;
    setAnalysisLoading(true);
    try {
      const res = await fetch("/api/ai/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "backtest",
          metrics: result.metrics,
          symbol,
          interval,
          strategyName: result.strategyNameAr,
          period: `${fmtDate(result.from)} إلى ${fmtDate(result.to)}`,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "فشل التحليل");
      setAnalysis(json.analysis as string);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "فشل تحليل الذكاء الاصطناعي");
    } finally {
      setAnalysisLoading(false);
    }
  };

  const m = result?.metrics;

  return (
    <div className={cn("space-y-6", className)}>
      {/* ===== إعدادات الاختبار ===== */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="mb-4 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 className="text-base font-semibold">إعدادات الاختبار — كل المعطيات مفتوحة وقابلة للتعديل</h3>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6 lg:gap-4">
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
          <div className="col-span-2 space-y-1.5 md:col-span-1">
            <Label className="text-xs">الاستراتيجية</Label>
            <Select value={strategyId} onValueChange={onStrategyChange} disabled={useAdaptive}>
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
            <Label className="text-xs" htmlFor="bt-capital">رأس المال ($)</Label>
            <Input id="bt-capital" className="num" inputMode="numeric" value={capital} onChange={(e) => setCapital(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="bt-order">حجم الأمر ($)</Label>
            <Input id="bt-order" className="num" inputMode="numeric" value={orderUsd} onChange={(e) => setOrderUsd(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">عدد الشموع</Label>
            <Select value={candlesLimit} onValueChange={setCandlesLimit}>
              <SelectTrigger className="w-full" aria-label="عدد الشموع">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="300">300 شمعة</SelectItem>
                <SelectItem value="500">500 شمعة</SelectItem>
                <SelectItem value="800">800 شمعة</SelectItem>
                <SelectItem value="1000">1000 شمعة</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* المجمع التكيفي */}
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/60 p-3">
          <label htmlFor="bt-adaptive" className="min-w-0 flex-1 cursor-pointer">
            <span className="block text-xs font-semibold">المجمع التكيفي</span>
            <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
              عند التفعيل يتولى المجمع التكيفي (4 خبراء + تعلم) اتخاذ القرار بدل الاستراتيجية المنفردة.
            </span>
          </label>
          <Switch
            id="bt-adaptive"
            checked={useAdaptive}
            onCheckedChange={setUseAdaptive}
            aria-label="تشغيل المجمع التكيفي"
          />
        </div>

        {/* معاملات الاستراتيجية */}
        <fieldset
          disabled={useAdaptive}
          className="mt-4 border-t border-border/60 pt-4 disabled:opacity-60"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {strategy.params.map((p) => (
              <div key={p.key} className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">{p.label}</Label>
                  <span className="num text-xs font-semibold text-primary">{params[p.key]}</span>
                </div>
                <Slider
                  aria-label={p.label}
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={[params[p.key] ?? p.default]}
                  onValueChange={([v]) => setParams((prev) => ({ ...prev, [p.key]: v }))}
                />
              </div>
            ))}
          </div>
        </fieldset>

        <div className="mt-4 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
          <Button onClick={run} disabled={running} className="gap-2 sm:w-44">
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {running ? "جارٍ التشغيل على بيانات حقيقية..." : "تشغيل الاختبار"}
          </Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            التنفيذ عند إغلاق الشمعة مع رسوم سبوت 0.1% وانزلاق سعري 0.05% على كل أمر — بيانات شموع فعلية من Binance.
          </p>
        </div>
      </div>

      {/* ===== النتائج ===== */}
      {result && m && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-4">
            <StatCard
              label="العائد الإجمالي"
              value={fmtPct(m.returnPct)}
              tone={m.returnPct >= 0 ? "up" : "down"}
              sub={`صافي الربح ${fmtUsdSmart(m.netProfit)}$`}
              icon={LineChart}
            />
            <StatCard
              label="شراء واحتفاظ (مقارنة)"
              value={fmtPct(m.buyHoldReturnPct)}
              tone={m.buyHoldReturnPct >= 0 ? "up" : "down"}
              sub={`الفارق ${fmtPct(m.returnVsBuyHold)}`}
              icon={ChartCandlestick}
            />
            <StatCard
              label="معدل الصفقات الرابحة"
              value={`${m.winRate.toFixed(1)}%`}
              sub={`${m.wins} رابحة / ${m.losses} خاسرة`}
              icon={Bot}
            />
            <StatCard
              label="أقصى تراجع"
              value={`-${m.maxDrawdownPct.toFixed(2)}%`}
              tone="down"
              sub={`معامل الربح ${m.profitFactor != null ? m.profitFactor.toFixed(2) : "—"}`}
              icon={ShieldCheck}
            />
          </div>

          <Tabs defaultValue="equity" className="w-full">
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="equity" className="gap-1.5">
                <LineChart className="h-4 w-4" /> منحنى رأس المال
              </TabsTrigger>
              <TabsTrigger value="candles" className="gap-1.5">
                <ChartCandlestick className="h-4 w-4" /> الشموع والإشارات
              </TabsTrigger>
            </TabsList>
            <TabsContent value="equity" className="mt-3">
              <div className="glass-card rounded-2xl p-3 md:p-4" dir="ltr">
                <EquityChart
                  data={result.equityCurve.map((p) => ({ t: p.t, equity: p.equity }))}
                  baseline={baseline}
                  height={340}
                />
              </div>
            </TabsContent>
            <TabsContent value="candles" className="mt-3">
              <div className="glass-card rounded-2xl p-3 md:p-4" dir="ltr">
                <CandleChart
                  candles={result.candles}
                  overlays={result.overlays}
                  markers={result.markers}
                  height={360}
                />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            منهجية الاختبار: {result.candlesUsed} شمعة حقيقية للزوج {result.symbol} (فاصل {result.interval}) من
            بيانات Binance الفعلية — الفترة {fmtDate(result.from)} إلى {fmtDate(result.to)} — تنفيذ عند إغلاق كل
            شمعة، رسوم 0.1% وانزلاق 0.05% مطبقان على كل أمر، بدون أي تعديل يدوي على النتائج.
          </p>

          {result.executionModelAr && (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              نموذج التنفيذ: {result.executionModelAr}
            </p>
          )}

          {/* تحليل AI */}
          <div className="glass-card rounded-2xl p-4 md:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <BrainCircuit className="h-5 w-5 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-semibold">قراءة الذكاء الاصطناعي للنتائج</h3>
              </div>
              <Button variant="secondary" size="sm" onClick={analyze} disabled={analysisLoading} className="gap-2">
                {analysisLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <BrainCircuit className="h-4 w-4" />}
                {analysisLoading ? "جارٍ التحليل..." : "حلّل النتائج"}
              </Button>
            </div>
            {analysis && (
              <p className="mt-3 rounded-xl bg-primary/5 p-3 text-sm leading-relaxed text-foreground/90">
                {analysis}
              </p>
            )}
          </div>

          {/* جدول الصفقات */}
          <div className="glass-card rounded-2xl p-4 md:p-6">
            <h3 className="mb-3 text-sm font-semibold">
              سجل الصفقات ({result.trades.length} أمر — {m.trades} صفقة مكتملة)
            </h3>
            <div className="max-h-96 overflow-y-auto rounded-xl border border-border/50">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-card/95 backdrop-blur">
                  <tr className="text-muted-foreground">
                    <th className="px-3 py-2.5 text-start font-medium">الوقت</th>
                    <th className="px-3 py-2.5 text-start font-medium">الاتجاه</th>
                    <th className="px-3 py-2.5 text-start font-medium">السعر</th>
                    <th className="px-3 py-2.5 text-start font-medium">الكمية</th>
                    <th className="px-3 py-2.5 text-start font-medium">الربح/الخسارة</th>
                    <th className="hidden px-3 py-2.5 text-start font-medium md:table-cell">السبب</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.map((t, idx) => (
                    <tr key={`${t.t}-${idx}`} className="border-t border-border/40">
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
                      <td className="num px-3 py-2.5">{fmtUsdSmart(t.price)}</td>
                      <td className="num px-3 py-2.5">{fmtQty(t.qty)}</td>
                      <td className={cn("num px-3 py-2.5 font-semibold", pnlColor(t.pnlPct))}>
                        {t.pnlPct != null ? fmtPct(t.pnlPct) : "—"}
                      </td>
                      <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{t.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* إشارات رفضها ذاكرة الأخطاء (شفافية) */}
          {result.vetoedSignals && result.vetoedSignals.length > 0 && (
            <div className="glass-card rounded-2xl p-4 md:p-6">
              <div className="mb-3 flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h3 className="text-sm font-semibold">
                  إشارات رفضها ذاكرة الأخطاء ({result.vetoedSignals.length})
                </h3>
              </div>
              <div className="max-h-96 overflow-y-auto rounded-xl border border-border/50">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card/95 backdrop-blur">
                    <tr className="text-muted-foreground">
                      <th className="px-3 py-2.5 text-start font-medium">الوقت</th>
                      <th className="px-3 py-2.5 text-start font-medium">السعر</th>
                      <th className="px-3 py-2.5 text-start font-medium">النتيجة الافتراضية</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.vetoedSignals.slice(0, 10).map((v, idx) => (
                      <tr key={`${v.t}-${idx}`} className="border-t border-border/40">
                        <td className="num px-3 py-2.5 text-muted-foreground">{fmtDateTime(v.t)}</td>
                        <td className="num px-3 py-2.5">{fmtUsdSmart(v.price)}$</td>
                        <td className={cn("num px-3 py-2.5 font-semibold", pnlColor(v.outcomePct8))}>
                          {v.outcomePct8 != null ? fmtPct(v.outcomePct8) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                النتيجة الافتراضية بعد 8 شموع — تُستخدم لتقييم جودة الرفض.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
