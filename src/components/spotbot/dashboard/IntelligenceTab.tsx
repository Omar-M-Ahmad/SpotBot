"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Brain,
  BrainCircuit,
  Cog,
  History,
  Info,
  ListChecks,
  RefreshCcw,
  Scale,
  ShieldAlert,
  TriangleAlert,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/spotbot/shared/StatCard";
import { EXPERT_IDS, EXPERT_LABELS_AR } from "@/lib/trading/learning/types";
import type { ExpertId } from "@/lib/trading/learning/types";
import { fmtDateTime, fmtPct } from "@/lib/format";
import { cn } from "@/lib/utils";

// ===== أنواع استجابة GET /api/intelligence =====

interface RegimeFeatures {
  emaSlopeAtr: number;
  priceVsEma200: number;
  emaStack: number;
  adx14: number;
  er14: number;
  atrPct: number;
  atrRank: number;
  bbWidthPct: number;
  bbWidthRank: number;
  volRatio: number;
  donchianPos: number;
}

interface RegimeData {
  regime: string;
  labelAr: string;
  features: RegimeFeatures;
  reasons: string[];
}

interface IntelligenceResponse {
  regime: RegimeData | null;
  weights: {
    current: Record<string, number>;
    learned: Record<string, Record<string, number>>;
    initial: Record<string, Record<string, number>>;
  };
  olr: { updates: number; weights: number[] };
  mistakes: {
    id: string;
    regime: string;
    direction: "LONG" | "SHORT";
    rMultiple: number;
    pnlPct: number;
    lesson: string;
    falsePositives: number;
    checks: number;
    createdAt: number;
  }[];
  decisions: {
    id: string;
    t: number;
    candleTime: number;
    regime: string;
    action: "BUY" | "SELL" | "HOLD" | "VETO";
    ensembleScore: number | null;
    confidence: number | null;
    olrP: number | null;
    vetoReason: string | null;
    executed: boolean;
  }[];
  stats: {
    closedTrades: number;
    activeMistakes: number;
    vetoCount: number;
    avgMfePct: number | null;
    avgMaePct: number | null;
  };
  serverTime: number;
}

const REGIME_OPTIONS: { id: string; labelAr: string }[] = [
  { id: "TREND_UP", labelAr: "اتجاه صاعد" },
  { id: "TREND_DOWN", labelAr: "اتجاه هابط" },
  { id: "SIDEWAYS", labelAr: "عرضي متذبذب" },
  { id: "HIGH_VOL_CHOP", labelAr: "تقلب عالٍ فوضوي" },
  { id: "LOW_VOL", labelAr: "تقلب منخفض" },
  { id: "BREAKOUT", labelAr: "اختراق سعري" },
  { id: "VOL_EXPANSION", labelAr: "توسع تقلب" },
  { id: "VOL_CONTRACTION", labelAr: "انكماش تقلب" },
];

const REGIME_LABELS: Record<string, string> = Object.fromEntries(
  REGIME_OPTIONS.map((r) => [r.id, r.labelAr]),
);

/** تعريف شريط الميزة: نطاق العرض المرجعي + صيغة التنسيق */
interface FeatureDef {
  key: keyof RegimeFeatures;
  labelAr: string;
  min: number;
  max: number;
  fmt: (v: number) => string;
}

const FEATURE_DEFS: FeatureDef[] = [
  { key: "emaSlopeAtr", labelAr: "ميل المتوسط (بـ ATR)", min: -2, max: 2, fmt: (v) => v.toFixed(2) },
  { key: "priceVsEma200", labelAr: "السعر مقابل المرجع", min: -0.2, max: 0.2, fmt: (v) => fmtPct(v * 100, 1) },
  { key: "emaStack", labelAr: "ترتيب المتوسطات", min: -0.2, max: 0.2, fmt: (v) => fmtPct(v * 100, 1) },
  { key: "adx14", labelAr: "قوة الاتجاه ADX", min: 0, max: 60, fmt: (v) => v.toFixed(0) },
  { key: "er14", labelAr: "كفاءة الاتجاه", min: 0, max: 1, fmt: (v) => v.toFixed(2) },
  { key: "atrPct", labelAr: "التقلب من السعر", min: 0, max: 10, fmt: (v) => `${v.toFixed(2)}%` },
  { key: "atrRank", labelAr: "رتبة التقلب المئينية", min: 0, max: 1, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "bbWidthPct", labelAr: "اتساع النطاق", min: 0, max: 15, fmt: (v) => `${v.toFixed(2)}%` },
  { key: "bbWidthRank", labelAr: "رتبة اتساع النطاق", min: 0, max: 1, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "volRatio", labelAr: "الحجم مقابل متوسطه", min: 0, max: 3, fmt: (v) => `${v.toFixed(2)}×` },
  { key: "donchianPos", labelAr: "الموقع في قناة دونشيانه", min: 0, max: 1, fmt: (v) => `${Math.round(v * 100)}%` },
];

const EXPERT_ORDER: ExpertId[] = EXPERT_IDS;

const ACTION_BADGES: Record<string, { labelAr: string; className: string }> = {
  BUY: { labelAr: "دخول", className: "bg-emerald-500/15 text-emerald-400" },
  SELL: { labelAr: "خروج", className: "bg-rose-500/15 text-rose-400" },
  VETO: { labelAr: "رفض وقائي", className: "bg-amber-500/15 text-amber-400" },
  HOLD: { labelAr: "انتظار", className: "bg-muted text-muted-foreground" },
};

function weightPct(v: number | undefined): string {
  const w = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return `${(w * 100).toFixed(1)}%`;
}

function barPct(v: number | undefined, min: number, max: number): number {
  const w = typeof v === "number" && Number.isFinite(v) ? v : min;
  return Math.min(100, Math.max(0, ((w - min) / (max - min)) * 100));
}

function pctOf(v: number | null | undefined): string {
  return v != null && Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—";
}

function numOf(v: number | null | undefined, digits = 2): string {
  return v != null && Number.isFinite(v) ? v.toFixed(digits) : "—";
}

export function IntelligenceTab() {
  const [data, setData] = useState<IntelligenceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRegime, setSelectedRegime] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await fetch("/api/intelligence", { cache: "no-store", signal: ac.signal });
      const json = (await res.json()) as IntelligenceResponse & { error?: string };
      if (ac.signal.aborted) return;
      if (!res.ok) throw new Error(json.error ?? "تعذر جلب حالة الذكاء التكيفي");
      setData(json);
      setError(null);
    } catch (err) {
      if (ac.signal.aborted) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "تعذر جلب حالة الذكاء التكيفي");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, []);

  // استطلاع كل 10 ثوانٍ مع تنظيف كامل عند مغادرة التبويب
  useEffect(() => {
    const initialLoad = window.setTimeout(() => void load(), 0);
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    }, 10_000);
    return () => {
      window.clearTimeout(initialLoad);
      clearInterval(id);
      abortRef.current?.abort();
    };
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56 rounded-xl" />
        <Skeleton className="h-56 rounded-2xl" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="glass-card flex flex-col items-center gap-3 rounded-2xl p-8 text-center">
        <TriangleAlert className="h-8 w-8 text-amber-400" aria-hidden="true" />
        <p className="text-sm font-bold">تعذر جلب حالة الذكاء التكيفي</p>
        <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">{error}</p>
        <Button size="sm" variant="outline" onClick={() => void load()} className="gap-2">
          <RefreshCcw className="h-4 w-4" />
          إعادة المحاولة
        </Button>
      </div>
    );
  }

  if (!data) return null;

  const regime = data.regime;
  const featureCells = regime
    ? FEATURE_DEFS.map((f) => {
        const v = regime.features[f.key];
        return {
          key: f.key,
          labelAr: f.labelAr,
          text: v != null && Number.isFinite(v) ? f.fmt(v) : "—",
          width: barPct(v, f.min, f.max),
        };
      })
    : [];

  const browseRegime = selectedRegime || regime?.regime || "SIDEWAYS";
  const learnedWeights = data.weights.learned[browseRegime];
  const hasLearned = learnedWeights != null;
  const initialWeights = data.weights.initial[browseRegime];
  const weightRows = EXPERT_ORDER.map((id) => ({
    id,
    labelAr: EXPERT_LABELS_AR[id],
    learned: learnedWeights?.[id],
    initial: initialWeights?.[id],
  }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold md:text-xl">الذكاء التكيفي</h1>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground md:text-sm">
          مصنّف أنماط السوق + مجمع خبراء مرجّح + ذاكرة أخطاء — كل مكون موثق وقابل للتدقيق على هذه الصفحة، والتحديث
          تلقائي كل 10 ثوانٍ.
        </p>
      </div>

      {/* ===== نمط السوق الحالي ===== */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Brain className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 className="text-base font-semibold">نمط السوق الحالي</h3>
          {regime && (
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-bold text-primary">
              {regime.regime}
            </span>
          )}
        </div>
        {regime ? (
          <>
            <p className="mt-3 text-2xl font-bold md:text-3xl">{regime.labelAr}</p>
            {regime.reasons.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {regime.reasons.map((r, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" aria-hidden="true" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            )}
            {featureCells.length > 0 && (
              <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-border/60 pt-4 sm:grid-cols-2 lg:grid-cols-3">
                {featureCells.map((c) => (
                  <div key={c.key}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">{c.labelAr}</span>
                      <span className="num text-xs font-semibold">{c.text}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted/70">
                      <div className="h-full rounded-full bg-primary/80" style={{ width: `${c.width}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-dashed border-border/60 bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            تعذر تصنيف النمط حالياً — بانتظار شموع مغلقة كافية للزوج المُعد في الروبوت. سيعاد التصنيف تلقائياً مع كل
            تحديث.
          </div>
        )}
      </div>

      {/* ===== أوزان الخبراء ===== */}
      <div className="glass-card rounded-2xl p-4 md:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Scale className="h-5 w-5 text-primary" aria-hidden="true" />
            <h3 className="text-base font-semibold">أوزان الخبراء</h3>
            {browseRegime === regime?.regime && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                النمط الحالي
              </span>
            )}
          </div>
          <div className="w-full sm:w-60">
            <Select value={browseRegime} onValueChange={setSelectedRegime}>
              <SelectTrigger className="w-full" aria-label="اختيار نمط السوق">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REGIME_OPTIONS.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.labelAr}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          الأوزان المعروفة للنمط المختار — الشريط الأساسي باللون الأزرق: الأوزان المتعلمة من الصفقات المغلقة، الشريط
          الباهت: الأوزان الأولية الموثقة.
        </p>
        {!hasLearned && (
          <p className="mt-2 text-[11px] font-medium text-amber-400">
            لم يتضمن التعلم بعد — أوزان أولية
          </p>
        )}
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {weightRows.map((row) => (
            <div key={row.id} className="rounded-xl border border-border/50 bg-card/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">{row.labelAr}</span>
                <span className="num text-xs font-bold text-primary">{weightPct(row.learned)}</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted/70">
                <div className="h-full rounded-full bg-primary" style={{ width: weightPct(row.learned) }} />
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted/70">
                  <div
                    className="h-full rounded-full bg-muted-foreground/45"
                    style={{ width: weightPct(row.initial) }}
                  />
                </div>
                <span className="num text-[10px] text-muted-foreground">أولي {weightPct(row.initial)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ===== حالة التعلم ===== */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Cog className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold">حالة التعلم</h3>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:gap-4">
          <StatCard
            label="تحديثات النموذج الخطي"
            value={String(data.olr.updates)}
            icon={BrainCircuit}
            sub="OLR — يتحدث مع كل صفقة مغلقة"
          />
          <StatCard
            label="الصفقات المغلقة"
            value={String(data.stats.closedTrades)}
            icon={ArrowLeftRight}
            sub="المصدر الوحيد للتعلم"
          />
          <StatCard
            label="أخطاء نشطة في الذاكرة"
            value={String(data.stats.activeMistakes)}
            icon={TriangleAlert}
            sub="تُستخدم لرفض الإشارات المشابهة"
          />
          <StatCard
            label="عمليات الرفض الوقائي"
            value={String(data.stats.vetoCount)}
            icon={ShieldAlert}
            sub="إشارات رفضتها ذاكرة الأخطاء"
          />
          <StatCard
            label="متوسط أقصى تحرك مواتٍ"
            value={data.stats.avgMfePct != null ? fmtPct(data.stats.avgMfePct) : "—"}
            icon={TrendingUp}
            sub="MFE — آخر 50 صفقة مغلقة"
          />
          <StatCard
            label="متوسط أقصى تحرك معاكس"
            value={data.stats.avgMaePct != null ? fmtPct(data.stats.avgMaePct) : "—"}
            icon={TrendingDown}
            sub="MAE — آخر 50 صفقة مغلقة"
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* ===== ذاكرة الأخطاء النشطة ===== */}
        <div className="glass-card rounded-2xl p-4 md:p-6">
          <div className="mb-3 flex items-center gap-2">
            <TriangleAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold">ذاكرة الأخطاء النشطة</h3>
          </div>
          {data.mistakes.length === 0 ? (
            <div className="flex min-h-20 items-center justify-center rounded-xl border border-dashed border-border/60 px-4 text-center text-xs leading-relaxed text-muted-foreground">
              لا أخطاء مسجلة بعد — تتشارك الذاكرة مع كل صفقة خاسرة (R ≤ -0.3)
            </div>
          ) : (
            <ul className="max-h-96 space-y-3 overflow-y-auto pe-1">
              {data.mistakes.map((m) => (
                <li key={m.id} className="rounded-xl border border-border/50 bg-card/60 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                      {REGIME_LABELS[m.regime] ?? m.regime}
                    </span>
                    <span
                      className={cn(
                        "rounded-md px-2 py-0.5 text-[11px] font-bold",
                        m.direction === "LONG" ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400",
                      )}
                    >
                      {m.direction === "LONG" ? "شراء" : "بيع"}
                    </span>
                    <span className="num text-xs font-bold text-rose-400">R {m.rMultiple.toFixed(2)}</span>
                    <span className="num text-[10px] text-muted-foreground">{fmtDateTime(m.createdAt)}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-foreground/90">{m.lesson}</p>
                  {m.checks > 0 && (
                    <p className="mt-1.5 text-[10px] text-muted-foreground">
                      معدل الإشارات الكاذبة بعد التعلم:{" "}
                      <span className="num font-semibold">{Math.round((m.falsePositives / m.checks) * 100)}%</span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* ===== سجل القرارات القابلة للتدقيق ===== */}
        <div className="glass-card rounded-2xl p-4 md:p-6">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-semibold">سجل القرارات القابلة للتدقيق</h3>
            </div>
            {data.decisions.length > 0 && (
              <span className="num text-[10px] text-muted-foreground">{data.decisions.length} قرار</span>
            )}
          </div>
          {data.decisions.length === 0 ? (
            <div className="flex min-h-20 items-center justify-center rounded-xl border border-dashed border-border/60 px-4 text-center text-xs leading-relaxed text-muted-foreground">
              لا قرارات مسجلة بعد — يُوثَّق قرار كامل عند كل شمعة مغلقة أثناء عمل الروبوت
            </div>
          ) : (
            <ul className="max-h-96 space-y-2 overflow-y-auto pe-1">
              {data.decisions.map((d) => {
                const badge = ACTION_BADGES[d.action] ?? ACTION_BADGES.HOLD;
                return (
                  <li
                    key={d.id}
                    className="flex flex-col gap-1.5 rounded-xl border border-border/50 bg-card/60 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-bold", badge.className)}>
                        {badge.labelAr}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{REGIME_LABELS[d.regime] ?? d.regime}</span>
                      {d.vetoReason && <span className="text-[11px] font-medium text-amber-400">{d.vetoReason}</span>}
                      {!d.executed && <span className="text-[10px] text-muted-foreground/80">غير منفذة</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span>
                        ثقة <span className="num font-semibold text-foreground/90">{pctOf(d.confidence)}</span>
                      </span>
                      <span>
                        OLR <span className="num font-semibold text-foreground/90">{pctOf(d.olrP)}</span>
                      </span>
                      <span>
                        الدرجة <span className="num font-semibold text-foreground/90">{numOf(d.ensembleScore)}</span>
                      </span>
                      <span className="num">{fmtDateTime(d.t)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* ملاحظة الشفافية */}
      <p className="flex items-start gap-2 rounded-xl border border-border/50 bg-card/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
        <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        كل قرار موثق بالميزات والأوزان والأسباب — لا صندوق أسود. التعلم يحدث فقط من الصفقات المغلقة الفعلية.
      </p>
    </div>
  );
}
