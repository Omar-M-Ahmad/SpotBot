// ===== مصنّف أنماط السوق (Market Regime Detection) =====
// قابل للتفسير بالكامل: كل تصنيف يعيد الميزات المستخدمة وأسباب القرار.
// يعمل على الشموع المغلقة فقط — لا يستخدم أي بيانات مستقبلية.

import { adx, atr, donchian, ema, efficiencyRatio, percentileRank } from "../indicators";
import type { Candle } from "../types";

export type Regime =
  | "TREND_UP"
  | "TREND_DOWN"
  | "SIDEWAYS"
  | "HIGH_VOL_CHOP"
  | "LOW_VOL"
  | "BREAKOUT"
  | "VOL_EXPANSION"
  | "VOL_CONTRACTION";

export interface RegimeFeatures {
  /** ميل EMA50 خلال آخر 10 شموع مقيساً بوحدات ATR */
  emaSlopeAtr: number;
  /** موقع السعر من المتوسط المرجعي (EMA200 أو أقرب بديل) كنسبة */
  priceVsEma200: number;
  /** ترتيب EMA50 نسبةً إلى المرجع */
  emaStack: number;
  /** ADX(14) — قوة الاتجاه */
  adx14: number;
  /** نسبة كاوفمان للكفاءة (14) */
  er14: number;
  /** ATR نسبة إلى السعر (%) */
  atrPct: number;
  /** الرتبة المئينية للتقلب ضمن آخر 120 شمعة */
  atrRank: number;
  /** اتساع نطاق المدى (20) ورتبته المئينية */
  bbWidthPct: number;
  bbWidthRank: number;
  /** حجم التداول نسبة لمتوسطه (20) */
  volRatio: number;
  /** موقع السعر من دونشيانه(20) السابق [0..1] */
  donchianPos: number;
}

export interface RegimeResult {
  regime: Regime;
  labelAr: string;
  features: RegimeFeatures;
  reasons: string[];
}

export const REGIME_LABELS_AR: Record<Regime, string> = {
  TREND_UP: "اتجاه صاعد",
  TREND_DOWN: "اتجاه هابط",
  SIDEWAYS: "عرضي متذبذب",
  HIGH_VOL_CHOP: "تقلب عالٍ فوضوي",
  LOW_VOL: "تقلب منخفض",
  BREAKOUT: "اختراق سعري",
  VOL_EXPANSION: "توسع تقلب",
  VOL_CONTRACTION: "انكماش تقلب",
};

const MIN_CANDLES = 60;

/**
 * تصنيف نمط السوق على الشموع المغلقة الممررة.
 * candles يجب أن تكون شموعاً مغلقة فقط (بدون الشمعة قيد التكوين).
 */
export function detectRegime(closedCandles: Candle[]): RegimeResult {
  const candles = closedCandles;
  const n = candles.length;
  if (n < MIN_CANDLES) {
    return {
      regime: "SIDEWAYS",
      labelAr: REGIME_LABELS_AR.SIDEWAYS,
      features: emptyFeatures(),
      reasons: ["بيانات غير كافية للتصنيف الدقيق — يُستخدم الوضع الافتراضي"],
    };
  }
  const i = n - 1;
  const closes = candles.map((c) => c.c);
  const ema50 = ema(closes, 50);
  const refPeriod = Math.min(200, Math.max(50, Math.floor(n * 0.9)));
  const emaRefArr = ema(closes, refPeriod);
  const atr14 = atr(candles, 14);
  const adx14 = adx(candles, 14);
  const er14 = efficiencyRatio(closes, 14);
  const volumes = candles.map((c) => c.v);
  const volSma20 = volumes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, volumes.length);
  const donch = donchian(candles, 20);

  const atrNow = atr14[i] ?? (candles[i].h - candles[i].l) / 2;
  const atrPct = candles[i].c > 0 ? (atrNow / candles[i].c) * 100 : 0;
  const atrRank = percentileRank(atr14, i, 120) ?? 0.5;

  const ema50Now = ema50[i] ?? candles[i].c;
  const ema50Prev = ema50[Math.max(0, i - 10)] ?? ema50Now;
  const emaRef = emaRefArr[i] ?? candles[i].c;
  const slopeAtr = atrNow > 0 ? (ema50Now - ema50Prev) / atrNow : 0;
  const priceVsEma = candles[i].c / emaRef - 1;
  const emaStack = ema50Now / emaRef - 1;
  const adxNow = adx14[i] ?? 0;
  const erNow = er14[i] ?? 0.5;
  const volRatio = volSma20 > 0 ? volumes[i] / volSma20 : 1;

  // اتساع نطاق المدى (20): (أعلى - أدنى) / المنتصف + رتبته المئينية
  const bbSeries: (number | null)[] = candles.map((_, j) => {
    if (j < 19) return null;
    const w = candles.slice(j - 19, j + 1);
    const h = Math.max(...w.map((x) => x.h));
    const l = Math.min(...w.map((x) => x.l));
    const m = (h + l) / 2;
    return m > 0 ? ((h - l) / m) * 100 : null;
  });
  const bbWidthRank = percentileRank(bbSeries, i, 120) ?? 0.5;
  const bbWidthPct = bbSeries[i] ?? 0;

  const donHigh = donch.high[i];
  const donLow = donch.low[i];
  const donchianPos =
    donHigh != null && donLow != null && donHigh > donLow
      ? (candles[i].c - donLow) / (donHigh - donLow)
      : 0.5;

  const features: RegimeFeatures = {
    emaSlopeAtr: round(slopeAtr, 3),
    priceVsEma200: round(priceVsEma, 4),
    emaStack: round(emaStack, 4),
    adx14: round(adxNow, 1),
    er14: round(erNow, 3),
    atrPct: round(atrPct, 3),
    atrRank: round(atrRank, 3),
    bbWidthPct: round(bbWidthPct, 3),
    bbWidthRank: round(bbWidthRank, 3),
    volRatio: round(volRatio, 3),
    donchianPos: round(donchianPos, 3),
  };

  // منطق التصنيف بأولوية واضحة (قابل للشرح):
  // 1) فوضى التقلب العالي: تقلب مرتفع جداً + اتجاه ضعيف
  if (atrRank >= 0.85 && erNow < 0.22) {
    return done("HIGH_VOL_CHOP", features, [
      `الرتبة المئينية للتقلب ${pct(atrRank)} ≥ 85% مع كفاءة اتجاه ${round(erNow, 2)} < 0.22`,
    ]);
  }
  // 2) توسع تقلب مفاجئ: تقلب في أعلى 10% من النطاق التاريخي
  if (atrRank >= 0.9) {
    return done("VOL_EXPANSION", features, [`التقلب عند ${pct(atrRank)} من أعلى النطاق — توسع مستمر`]);
  }
  // 3) اختراق: إغلاق فوق قمة دونشيانه(20) السابقة بقوة اتجاه
  if (donHigh != null && candles[i].c > donHigh && adxNow >= 20) {
    return done("BREAKOUT", features, [
      `إغلاق فوق قمة دونشيانه(20) السابقة (${round(donHigh, 2)}) مع ADX ${round(adxNow, 0)} ≥ 20`,
    ]);
  }
  // 4) انكماش تقلب (سابق للانفجار السعري غالباً)
  if (bbWidthRank <= 0.15 && atrRank <= 0.35) {
    return done("VOL_CONTRACTION", features, [
      `اتساع النطاق عند ${pct(bbWidthRank)} من أدنى مستوياته — ضغط تقلب`,
    ]);
  }
  // 5) اتجاه صاعد
  if (priceVsEma > 0 && emaStack >= -0.005 && erNow >= 0.24 && slopeAtr > 0) {
    return done("TREND_UP", features, [
      `السعر فوق المرجع بنسبة ${round(priceVsEma * 100, 1)}%، ميل EMA50 موجب (${round(slopeAtr, 2)} ATR)، الكفاءة ${round(erNow, 2)} ≥ 0.24`,
    ]);
  }
  // 6) اتجاه هابط (مرآة)
  if (priceVsEma < 0 && emaStack <= 0.005 && erNow >= 0.24 && slopeAtr < 0) {
    return done("TREND_DOWN", features, [
      `السعر تحت المرجع بنسبة ${round(priceVsEma * 100, 1)}%، ميل EMA50 سالب، الكفاءة ${round(erNow, 2)} ≥ 0.24`,
    ]);
  }
  // 7) تقلب منخفض هادئ
  if (atrRank <= 0.15) {
    return done("LOW_VOL", features, [`التقلب عند ${pct(atrRank)} من أدنى النطاق`]);
  }
  // 8) العرضي كحالة افتراضية
  return done("SIDEWAYS", features, [
    `كفاءة الاتجاه ${round(erNow, 2)} < 0.24 و ADX ${round(adxNow, 0)} — لا هيمنة لاتجاه واضح`,
  ]);
}

function done(regime: Regime, features: RegimeFeatures, reasons: string[]): RegimeResult {
  return { regime, labelAr: REGIME_LABELS_AR[regime], features, reasons };
}

function round(v: number, d: number): number {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function emptyFeatures(): RegimeFeatures {
  return {
    emaSlopeAtr: 0,
    priceVsEma200: 0,
    emaStack: 0,
    adx14: 0,
    er14: 0,
    atrPct: 0,
    atrRank: 0,
    bbWidthPct: 0,
    bbWidthRank: 0,
    volRatio: 1,
    donchianPos: 0.5,
  };
}
