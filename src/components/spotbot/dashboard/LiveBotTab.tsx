"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  BrainCircuit,
  ChartCandlestick,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Square,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { CandleChart } from "@/components/spotbot/charts/CandleChart";
import { EquityChart } from "@/components/spotbot/charts/EquityChart";
import { StatCard } from "@/components/spotbot/shared/StatCard";
import { useBot } from "@/components/spotbot/dashboard/DashboardShell";
import { defaultParams, getStrategy, STRATEGY_CATALOG } from "@/lib/strategies";
import { INTERVALS, SYMBOL_BASE_NAMES } from "@/lib/market";
import type { BotState, Candle, ChartMarker, StrategyOverlay } from "@/lib/types";
import { baseOf, fmtDateTime, fmtPct, fmtQty, fmtUsdSmart, pnlColor } from "@/lib/format";
import { cn } from "@/lib/utils";

export function LiveBotTab() {
  const { state, loading, actions, apply, refresh } = useBot();

  // نموذج الإعدادات المحلي
  const [cfgSymbol, setCfgSymbol] = useState("BTCUSDT");
  const [cfgInterval, setCfgInterval] = useState("1h");
  const [cfgStrategyId, setCfgStrategyId] = useState("ema_cross");
  const [cfgParams, setCfgParams] = useState<Record<string, number>>(defaultParams(getStrategy("ema_cross")));
  const [cfgMode, setCfgMode] = useState<"strategy" | "adaptive">("strategy");
  const [cfgOrderUsd, setCfgOrderUsd] = useState("2000");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState(true);

  // مزامنة النموذج مع حالة الخادم بعد اكتمال دورة العرض الحالية.
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => {
      setCfgSymbol(state.symbol);
      setCfgInterval(state.interval);
      setCfgStrategyId(state.strategyId);
      setCfgParams(state.params);
      setCfgMode(state.mode === "adaptive" ? "adaptive" : "strategy");
      setCfgOrderUsd(String(state.quoteOrderUsd));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [state?.symbol, state?.interval, state?.strategyId, state?.params, state?.quoteOrderUsd, state]);

  // تنبيهات العمليات
  useEffect(() => {
    if (actions.length > 0) {
      toast(actions.join(" • "));
      void refresh();
    }
  }, [actions]);

  const loadCandles = useCallback(async () => {
    if (!state) return;
    setCandlesLoading(true);
    try {
      const res = await fetch(`/api/market/klines?symbol=${state.symbol}&interval=${state.interval}&limit=250`);
      const json = await res.json();
      if (res.ok) setCandles(json.candles ?? []);
    } catch {
      // تجاهل — الشارت اختياري
    } finally {
      setCandlesLoading(false);
    }
  }, [state?.symbol, state?.interval, state]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadCandles(), 0);
    const id = setInterval(() => {
      if (!document.hidden) void loadCandles();
    }, 30_000);
    return () => {
      window.clearTimeout(initialLoad);
      clearInterval(id);
    };
  }, [loadCandles]);

  const overlays: StrategyOverlay[] = useMemo(() => {
    if (!state || candles.length < 30) return [];
    const strategy = getStrategy(state.strategyId);
    try {
      return strategy.compute(candles, state.params).overlays;
    } catch {
      return [];
    }
  }, [state?.strategyId, state?.params, candles]);

  const markers: ChartMarker[] = useMemo(
    () =>
      state?.trades
        .slice()
        .reverse()
        .map((t) => ({ t: t.t, side: t.side, price: t.price })) ?? [],
    [state?.trades],
  );

  if (loading || !state) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44 rounded-2xl" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }

  const running = state.status === "RUNNING";
  const cfgStrategy = getStrategy(cfgStrategyId);

  const act = async (path: string, label: string) => {
    setBusy(label);
    try {
      const res = await fetch(path, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "فشل التنفيذ");
      apply(json);
      toast.success(label);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "فشل التنفيذ");
    } finally {
      setBusy(null);
    }
  };

  const saveConfig = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/bot/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          symbol: cfgSymbol,
          interval: cfgInterval,
          strategyId: cfgStrategyId,
          mode: cfgMode,
          params: cfgParams,
          quoteOrderUsd: Number(cfgOrderUsd) || 2000,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "فشل الحفظ");
      apply(json);
      toast.success("تم حفظ إعدادات الروبوت");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "فشل الحفظ");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-lg font-bold md:text-xl">الروبوت المباشر — تداول ورقي على أسعار حقيقية</h1>
          <p className="mt-1 text-xs text-muted-foreground md:text-sm">
            يقيّم الإشارات على كل شمعة مغلقة وينفّذ بسعر السوق اللحظي — المحاكاة تتقدم تلقائياً أثناء تواجدك في
            المنصة، أو اضغط «خطوة فورية».
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {running ? (
            <Button
              variant="secondary"
              onClick={() => void act("/api/bot/stop", "تم إيقاف الروبوت")}
              disabled={busy !== null}
              className="gap-2"
            >
              {busy === "تم إيقاف الروبوت" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4" />}
              إيقاف
            </Button>
          ) : (
            <Button
              onClick={() => void act("/api/bot/start", "تم تشغيل الروبوت")}
              disabled={busy !== null}
              className="gap-2"
            >
              {busy === "تم تشغيل الروبوت" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              تشغيل
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => void act("/api/bot/tick", "تم تنفيذ خطوة فورية")}
            disabled={busy !== null || !running}
            title={running ? "تقييم فوري الآن" : "متاح فقط أثناء التشغيل"}
            className="gap-2"
          >
            <Zap className="h-4 w-4" />
            خطوة فورية
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" className="gap-2 text-rose-400 hover:text-rose-300" disabled={busy !== null}>
                <RotateCcw className="h-4 w-4" />
                إعادة تعيين
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-400" />
                  إعادة تعيين المحفظة؟
                </AlertDialogTitle>
                <AlertDialogDescription>
                  سيتم حذف جميع الصفقات واللقطات وإعادة الرصيد إلى {fmtUsdSmart(state.initialCapital)}$ والدولار
                  الافتراضي. لا يمكن التراجع عن هذه العملية.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>إلغاء</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => void act("/api/bot/reset", "تمت إعادة تعيين المحفظة")}
                  className="bg-rose-600 text-white hover:bg-rose-500"
                >
                  تأكيد الإعادة
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>

      {/* بطاقات الحالة */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-4">
        <StatCard
          label="رصيد USDT"
          value={`${fmtUsdSmart(state.balanceQuote)}$`}
          icon={Bot}
          sub={running ? "الروبوت يعمل الآن" : "الروبوت متوقف"}
        />
        <StatCard
          label="قيمة المركز المفتوح"
          value={state.positionQty > 0 ? `${fmtUsdSmart(state.positionValue)}$` : "—"}
          icon={ChartCandlestick}
          sub={
            state.positionQty > 0
              ? `${fmtQty(state.positionQty)} ${baseOf(state.symbol)} @ ${fmtUsdSmart(state.avgEntry)}$`
              : "لا يوجد مركز"
          }
        />
        <StatCard
          label="القيمة الإجمالية"
          value={`${fmtUsdSmart(state.equity)}$`}
          tone={state.equity >= state.initialCapital ? "up" : "down"}
          icon={Zap}
          sub={`من ${fmtUsdSmart(state.initialCapital)}$ ابتدائياً`}
        />
        <StatCard
          label="صافي الربح المحقق"
          value={`${fmtUsdSmart(state.realizedPnl)}$`}
          tone={state.realizedPnl > 0 ? "up" : state.realizedPnl < 0 ? "down" : "default"}
          icon={BrainCircuit}
          sub={`رسوم ${fmtUsdSmart(state.totalFees)}$`}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[380px_1fr]">
        {/* الإعدادات */}
        <div className="glass-card rounded-2xl p-4 md:p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold">إعدادات الروبوت</h3>
            {running && (
              <span className="rounded-full bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-amber-400">
                أوقف الروبوت للتعديل
              </span>
            )}
          </div>
          <fieldset disabled={running} className="space-y-4 disabled:opacity-60">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">الزوج</Label>
                <Select value={cfgSymbol} onValueChange={setCfgSymbol}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    {Object.keys(SYMBOL_BASE_NAMES).map((s) => (
                      <SelectItem key={s} value={s}>{baseOf(s)}/USDT</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">الفاصل</Label>
                <Select value={cfgInterval} onValueChange={setCfgInterval}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INTERVALS.map((i) => (
                      <SelectItem key={i.id} value={i.id}>{i.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">الاستراتيجية</Label>
              <Select
                value={cfgStrategyId}
                onValueChange={(id) => {
                  setCfgStrategyId(id);
                  setCfgParams(defaultParams(getStrategy(id)));
                }}
              >
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STRATEGY_CATALOG.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.nameAr}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] leading-relaxed text-muted-foreground">{cfgStrategy.descAr}</p>
            </div>
            {/* وضع القرار: استراتيجية منفردة أو المجمع التكيفي */}
            <div className="space-y-1.5">
              <Label className="text-xs">وضع القرار</Label>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="وضع القرار">
                <button
                  type="button"
                  onClick={() => setCfgMode("strategy")}
                  aria-pressed={cfgMode === "strategy"}
                  className={cn(
                    "min-h-[44px] rounded-xl border px-2 text-xs font-semibold transition-colors",
                    cfgMode === "strategy"
                      ? "border-primary/40 bg-primary/12 text-primary shadow-[inset_0_0_0_1px_oklch(0.63_0.19_252/25%)]"
                      : "border-border/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  استراتيجية منفردة
                </button>
                <button
                  type="button"
                  onClick={() => setCfgMode("adaptive")}
                  aria-pressed={cfgMode === "adaptive"}
                  className={cn(
                    "min-h-[44px] rounded-xl border px-2 text-xs font-semibold transition-colors",
                    cfgMode === "adaptive"
                      ? "border-primary/40 bg-primary/12 text-primary shadow-[inset_0_0_0_1px_oklch(0.63_0.19_252/25%)]"
                      : "border-border/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  المجمع التكيفي
                </button>
              </div>
              {cfgMode === "adaptive" && (
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  الوضع التكيفي: خبراء مرجّحون بالنمط + بوابة ثقة + ذاكرة أخطاء
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="bot-order">حجم أمر الشراء ($)</Label>
              <Input
                id="bot-order"
                className="num"
                inputMode="numeric"
                value={cfgOrderUsd}
                onChange={(e) => setCfgOrderUsd(e.target.value)}
              />
            </div>
            <div className="space-y-3 border-t border-border/60 pt-3">
              {cfgStrategy.params.map((p) => (
                <div key={p.key} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-muted-foreground">{p.label}</Label>
                    <span className="num text-xs font-semibold text-primary">{cfgParams[p.key] ?? p.default}</span>
                  </div>
                  <Slider
                    aria-label={p.label}
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={[cfgParams[p.key] ?? p.default]}
                    onValueChange={([v]) => setCfgParams((prev) => ({ ...prev, [p.key]: v }))}
                  />
                </div>
              ))}
            </div>
            <Button onClick={saveConfig} disabled={saving || running} className="w-full gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              حفظ الإعدادات
            </Button>
          </fieldset>

          {/* قراءة المؤشرات الحالية */}
          {state.readout.length > 0 && (
            <div className="mt-5 border-t border-border/60 pt-4">
              <h4 className="mb-2 text-xs font-semibold text-muted-foreground">قراءة المؤشرات على آخر شمعة مغلقة</h4>
              <div className="space-y-2">
                {state.readout.map((r) => (
                  <div key={r.label} className="flex items-center justify-between rounded-lg bg-accent/40 px-3 py-2">
                    <span className="text-xs text-muted-foreground">{r.label}</span>
                    <span className="num text-xs font-bold">{r.value}</span>
                  </div>
                ))}
                {state.lastSignal && (
                  <div className="flex items-center justify-between rounded-lg bg-accent/40 px-3 py-2">
                    <span className="text-xs text-muted-foreground">آخر إشارة</span>
                    <span
                      className={cn(
                        "rounded-md px-2 py-0.5 text-[11px] font-bold",
                        state.lastSignal === "BUY" ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400",
                      )}
                    >
                      {state.lastSignal === "BUY" ? "شراء" : "بيع"}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* الرسوم والصفقات */}
        <div className="space-y-5">
          <div className="glass-card rounded-2xl p-3 md:p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                قيمة المحفظة ({state.snapshots.length} لقطة حية)
              </h3>
              <span className="num text-[10px] text-muted-foreground">
                {baseOf(state.symbol)}/USDT · {state.interval}
              </span>
            </div>
            <div dir="ltr">
              {state.snapshots.length >= 2 ? (
                <EquityChart
                  data={state.snapshots.map((s) => ({ t: s.t, equity: s.equity }))}
                  height={220}
                />
              ) : (
                <div className="flex h-[220px] items-center justify-center rounded-xl border border-dashed border-border/60 text-xs text-muted-foreground">
                  شغّل الروبوت لتسجيل لقطات القيمة (لقطة كل دقيقة كحد أقصى)
                </div>
              )}
            </div>
          </div>

          <div className="glass-card rounded-2xl p-3 md:p-4">
            <h3 className="mb-3 text-sm font-semibold">الشموع والمؤشرات ({state.symbol})</h3>
            <div dir="ltr">
              {candlesLoading && candles.length === 0 ? (
                <Skeleton className="h-72 w-full rounded-xl" />
              ) : (
                <CandleChart candles={candles} overlays={overlays} markers={markers} height={300} />
              )}
            </div>
          </div>

          <div className="glass-card rounded-2xl p-4 md:p-6">
            <h3 className="mb-3 text-sm font-semibold">صفقات الروبوت ({state.trades.length})</h3>
            {state.trades.length === 0 ? (
              <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-border/60 text-xs text-muted-foreground">
                لا توجد صفقات بعد — عند أول إشارة سيظهر التنفيذ هنا فوراً
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto rounded-xl border border-border/50">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card/95 backdrop-blur">
                    <tr className="text-muted-foreground">
                      <th className="px-3 py-2.5 text-start font-medium">الوقت</th>
                      <th className="px-3 py-2.5 text-start font-medium">الاتجاه</th>
                      <th className="px-3 py-2.5 text-start font-medium">السعر</th>
                      <th className="px-3 py-2.5 text-start font-medium">الكمية</th>
                      <th className="px-3 py-2.5 text-start font-medium">النتيجة</th>
                      <th className="hidden px-3 py-2.5 text-start font-medium md:table-cell">السبب</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.trades.map((t) => (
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
                        <td className={cn("num px-3 py-2.5 font-semibold", pnlColor(t.pnlPct))}>
                          {t.pnlPct != null ? fmtPct(t.pnlPct) : "—"}
                        </td>
                        <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{t.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
