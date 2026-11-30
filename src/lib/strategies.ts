// ===== كتالوج الاستراتيجيات الحقيقية (محرك إشارات يعمل على الخادم والعميل) =====
// كل استراتيجية مبنية على حسابات تحليل فني فعلية بدون أي إشارات عشوائية أو مُصطنعة.

import { bollinger, ema, macd, rsi } from "./indicators";
import type {
  Candle,
  Signal,
  StrategyComputeResult,
  StrategyDef,
  StrategyMeta,
} from "./types";

function fmt(n: number, digits = 2): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

// ---------- 1) تقاطع المتوسطات المتحركة ----------
const emaCross: StrategyDef = {
  id: "ema_cross",
  nameAr: "تقاطع المتوسطات الأُسّية",
  nameEn: "EMA Crossover",
  descAr:
    "يشتري عندما يقطع المتوسط السريع المتوسط البطيء صعوداً، ويبيع عند القطع هبوطاً. استراتيجية متابعة اتجاه كلاسيكية.",
  buyReasonAr: "تقاطع صعودي للمتوسطات",
  sellReasonAr: "تقاطع هبوطي للمتوسطات",
  params: [
    { key: "fast", label: "المتوسط السريع", min: 3, max: 50, step: 1, default: 9 },
    { key: "slow", label: "المتوسط البطيء", min: 10, max: 200, step: 1, default: 21 },
  ],
  compute(candles: Candle[], params: Record<string, number>): StrategyComputeResult {
    const fast = Math.max(2, Math.round(params.fast ?? 9));
    const slow = Math.max(fast + 1, Math.round(params.slow ?? 21));
    const closes = candles.map((c) => c.c);
    const f = ema(closes, fast);
    const s = ema(closes, slow);
    const signals: (Signal | null)[] = candles.map((_, i) => {
      if (i === 0) return null;
      const fPrev = f[i - 1];
      const sPrev = s[i - 1];
      const fNow = f[i];
      const sNow = s[i];
      if (fPrev == null || sPrev == null || fNow == null || sNow == null) return null;
      if (fPrev <= sPrev && fNow > sNow) return "BUY";
      if (fPrev >= sPrev && fNow < sNow) return "SELL";
      return null;
    });
    const lastSignal = signals[signals.length - 1] ?? null;
    const lastFast = f[f.length - 1];
    const lastSlow = s[s.length - 1];
    return {
      signals,
      overlays: [
        { key: "emaFast", label: `EMA ${fast}`, color: "#22d3ee", values: f },
        { key: "emaSlow", label: `EMA ${slow}`, color: "#f59e0b", values: s },
      ],
      readout: [
        { label: `EMA ${fast} (سريع)`, value: lastFast != null ? fmt(lastFast, 2) : "—" },
        { label: `EMA ${slow} (بطيء)`, value: lastSlow != null ? fmt(lastSlow, 2) : "—" },
        {
          label: "الميل الحالي",
          value:
            lastFast != null && lastSlow != null
              ? lastFast > lastSlow
                ? "صاعد (سريع أعلى)"
                : "هابط (سريع أسفل)"
              : "—",
        },
      ],
      lastSignal,
    };
  },
};

// ---------- 2) ارتداد RSI ----------
const rsiReversion: StrategyDef = {
  id: "rsi_reversion",
  nameAr: "ارتداد مؤشر القوة النسبية",
  nameEn: "RSI Mean Reversion",
  descAr:
    "يشتري عند خروج المؤشر من منطقة التشبع البيعي، ويبيع عند خروجه من منطقة التشبع الشرائي. استراتيجية ارتداد نحو المتوسط.",
  buyReasonAr: "خروج RSI من التشبع البيعي",
  sellReasonAr: "خروج RSI من التشبع الشرائي",
  params: [
    { key: "period", label: "فترة RSI", min: 5, max: 40, step: 1, default: 14 },
    { key: "oversold", label: "مستوى التشبع البيعي", min: 15, max: 45, step: 1, default: 30 },
    { key: "overbought", label: "مستوى التشبع الشرائي", min: 55, max: 90, step: 1, default: 70 },
  ],
  compute(candles: Candle[], params: Record<string, number>): StrategyComputeResult {
    const period = Math.max(2, Math.round(params.period ?? 14));
    const os = Math.min(params.oversold ?? 30, (params.overbought ?? 70) - 5);
    const ob = Math.max(params.overbought ?? 70, (params.oversold ?? 30) + 5);
    const closes = candles.map((c) => c.c);
    const r = rsi(closes, period);
    const signals: (Signal | null)[] = candles.map((_, i) => {
      if (i === 0) return null;
      const prev = r[i - 1];
      const now = r[i];
      if (prev == null || now == null) return null;
      if (prev < os && now >= os) return "BUY";
      if (prev > ob && now <= ob) return "SELL";
      return null;
    });
    const lastSignal = signals[signals.length - 1] ?? null;
    const lastRsi = r[r.length - 1];
    return {
      signals,
      overlays: [],
      readout: [
        { label: `RSI ${period}`, value: lastRsi != null ? fmt(lastRsi, 1) : "—" },
        { label: "منطقة التشبع البيعي", value: fmt(os, 0) },
        { label: "منطقة التشبع الشرائي", value: fmt(ob, 0) },
      ],
      lastSignal,
    };
  },
};

// ---------- 3) زخم MACD ----------
const macdMomentum: StrategyDef = {
  id: "macd_momentum",
  nameAr: "زخم MACD",
  nameEn: "MACD Momentum",
  descAr:
    "يشتري عند عبور خط الزخم (Histogram) الصفر صعوداً ويبيع عند عبوره هبوطاً. يلتقط تحولات الزخم مبكراً.",
  buyReasonAr: "عبور زخم MACD صعوداً",
  sellReasonAr: "عبور زخم MACD هبوطاً",
  params: [
    { key: "fast", label: "EMA السريع", min: 5, max: 30, step: 1, default: 12 },
    { key: "slow", label: "EMA البطيء", min: 15, max: 60, step: 1, default: 26 },
    { key: "signal", label: "خط الإشارة", min: 3, max: 30, step: 1, default: 9 },
  ],
  compute(candles: Candle[], params: Record<string, number>): StrategyComputeResult {
    const fast = Math.max(2, Math.round(params.fast ?? 12));
    const slow = Math.max(fast + 1, Math.round(params.slow ?? 26));
    const sig = Math.max(1, Math.round(params.signal ?? 9));
    const closes = candles.map((c) => c.c);
    const { hist } = macd(closes, fast, slow, sig);
    const signals: (Signal | null)[] = candles.map((_, i) => {
      if (i === 0) return null;
      const prev = hist[i - 1];
      const now = hist[i];
      if (prev == null || now == null) return null;
      if (prev <= 0 && now > 0) return "BUY";
      if (prev >= 0 && now < 0) return "SELL";
      return null;
    });
    const lastSignal = signals[signals.length - 1] ?? null;
    const lastHist = hist[hist.length - 1];
    return {
      signals,
      overlays: [],
      readout: [
        { label: "زخم MACD (Histogram)", value: lastHist != null ? fmt(lastHist, 4) : "—" },
        { label: "اتجاه الزخم", value: lastHist != null ? (lastHist > 0 ? "إيجابي" : "سلبي") : "—" },
      ],
      lastSignal,
    };
  },
};

// ---------- 4) ارتداد بولينجر ----------
const bbandsReversion: StrategyDef = {
  id: "bbands_reversion",
  nameAr: "ارتداد نطاقات بولينجر",
  nameEn: "Bollinger Bands Reversion",
  descAr:
    "يشتري عند عودة السعر فوق النطاق السفلي بعد اختراقه، ويبيع عند عودته تحت النطاق العلوي. يراهن على عودة السعر للمتوسط.",
  buyReasonAr: "عودة السعر فوق النطاق السفلي",
  sellReasonAr: "عودة السعر تحت النطاق العلوي",
  params: [
    { key: "period", label: "فترة النطاق", min: 10, max: 60, step: 1, default: 20 },
    { key: "mult", label: "مضاعف الانحراف", min: 1, max: 4, step: 0.1, default: 2 },
  ],
  compute(candles: Candle[], params: Record<string, number>): StrategyComputeResult {
    const period = Math.max(5, Math.round(params.period ?? 20));
    const mult = Math.max(0.5, params.mult ?? 2);
    const closes = candles.map((c) => c.c);
    const { upper, middle, lower } = bollinger(closes, period, mult);
    const signals: (Signal | null)[] = candles.map((_, i) => {
      if (i === 0) return null;
      const loPrev = lower[i - 1];
      const loNow = lower[i];
      const upPrev = upper[i - 1];
      const upNow = upper[i];
      const cPrev = closes[i - 1];
      const cNow = closes[i];
      if (loPrev == null || loNow == null || upPrev == null || upNow == null) return null;
      if (cPrev < loPrev && cNow >= loNow) return "BUY";
      if (cPrev > upPrev && cNow <= upNow) return "SELL";
      return null;
    });
    const lastSignal = signals[signals.length - 1] ?? null;
    const lastClose = closes[closes.length - 1];
    const lastUpper = upper[upper.length - 1];
    const lastLower = lower[lower.length - 1];
    return {
      signals,
      overlays: [
        { key: "bbUpper", label: "بولينجر العلوي", color: "#a78bfa", values: upper },
        { key: "bbMiddle", label: "بولينجر الأوسط", color: "#64748b", values: middle },
        { key: "bbLower", label: "بولينجر السفلي", color: "#a78bfa", values: lower },
      ],
      readout: [
        { label: "النطاق العلوي", value: lastUpper != null ? fmt(lastUpper, 2) : "—" },
        { label: "النطاق الأوسط", value: middle[middle.length - 1] != null ? fmt(middle[middle.length - 1] as number, 2) : "—" },
        { label: "النطاق السفلي", value: lastLower != null ? fmt(lastLower, 2) : "—" },
        {
          label: "موقع السعر",
          value:
            lastUpper != null && lastLower != null
              ? lastClose > lastUpper
                ? "فوق النطاق العلوي"
                : lastClose < lastLower
                  ? "تحت النطاق السفلي"
                  : "داخل النطاق"
              : "—",
        },
      ],
      lastSignal,
    };
  },
};

const STRATEGIES: StrategyDef[] = [emaCross, rsiReversion, macdMomentum, bbandsReversion];

export function getStrategy(id: string): StrategyDef {
  return STRATEGIES.find((s) => s.id === id) ?? emaCross;
}

export function defaultParams(strategy: StrategyDef): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of strategy.params) out[p.key] = p.default;
  return out;
}

/** نسخة خفيفة للعرض في الواجهة (بدون دوال الحساب) */
export const STRATEGY_CATALOG: StrategyMeta[] = STRATEGIES.map(({ compute, buyReasonAr, sellReasonAr, ...meta }) => {
  void compute;
  void buyReasonAr;
  void sellReasonAr;
  return meta;
});

export { STRATEGIES };
