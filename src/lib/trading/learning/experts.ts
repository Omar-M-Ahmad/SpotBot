// ===== الخبراء الأربعة (Experts) — أصوات حالة مستمرة مشتقة من الشموع المغلقة =====
// كل خبير يصوت: +1 (صاعد) / -1 (هابط) / 0 (محايد) — بدون أي استخدام للبيانات المستقبلية.

import { bollinger, ema, macd, rsi } from "../../indicators";
import type { Candle } from "../../types";
import type { ExpertId } from "./types";
import { EXPERT_IDS } from "./types";

export interface ExpertVotes {
  votes: Record<ExpertId, number>;
  /** قيم مساعدة لميزات القرار */
  rsi: number;
  ensembleAux: number;
}

/**
 * حساب أصوات الخبراء على آخر شمعة مغلقة.
 * candles يجب أن تكون شموعاً مغلقة فقط.
 */
export function computeExpertVotes(closed: Candle[]): ExpertVotes {
  const closes = closed.map((c) => c.c);
  const i = closed.length - 1;

  // 1) خبير الاتجاه: موقع EMA9 من EMA21
  const f = ema(closes, 9);
  const s = ema(closes, 21);
  const fNow = f[i];
  const sNow = s[i];
  const trendVote = fNow != null && sNow != null ? (fNow > sNow ? 1 : -1) : 0;

  // 2) خبير الزخم: إشارة MACD Histogram
  const { hist } = macd(closes, 12, 26, 9);
  const hNow = hist[i];
  const momentumVote = hNow != null ? (hNow > 0 ? 1 : -1) : 0;

  // 3) خبير الارتداد: RSI في مناطق التشبع
  const r = rsi(closes, 14);
  const rsiNow = r[i] ?? 50;
  const revVote = rsiNow <= 40 ? 1 : rsiNow >= 62 ? -1 : 0;

  // 4) خبير النطاقات: موقع السعر ضمن بولينجر
  const bb = bollinger(closes, 20, 2);
  const upper = bb.upper[i];
  const lower = bb.lower[i];
  const close = closes[i];
  let bandVote = 0;
  if (upper != null && lower != null && upper > lower) {
    const pos = (close - lower) / (upper - lower);
    if (pos <= 0.15) bandVote = 1;
    else if (pos >= 0.85) bandVote = -1;
  }

  return {
    votes: {
      ema_cross: trendVote,
      macd_momentum: momentumVote,
      rsi_reversion: revVote,
      bbands_reversion: bandVote,
    },
    rsi: rsiNow,
    ensembleAux: trendVote,
  };
}

/** أوزان أولية موثقة لكل نمط سوق (منهجية: الخبير يُرجَّح حيث يفترض نظرياً أن يتفوق) */
export const INITIAL_WEIGHTS: Record<string, Record<ExpertId, number>> = {
  TREND_UP: { ema_cross: 0.4, macd_momentum: 0.3, rsi_reversion: 0.15, bbands_reversion: 0.15 },
  TREND_DOWN: { ema_cross: 0.4, macd_momentum: 0.3, rsi_reversion: 0.15, bbands_reversion: 0.15 },
  SIDEWAYS: { ema_cross: 0.15, macd_momentum: 0.15, rsi_reversion: 0.35, bbands_reversion: 0.35 },
  HIGH_VOL_CHOP: { ema_cross: 0.15, macd_momentum: 0.15, rsi_reversion: 0.3, bbands_reversion: 0.4 },
  LOW_VOL: { ema_cross: 0.2, macd_momentum: 0.2, rsi_reversion: 0.3, bbands_reversion: 0.3 },
  BREAKOUT: { ema_cross: 0.35, macd_momentum: 0.35, rsi_reversion: 0.15, bbands_reversion: 0.15 },
  VOL_EXPANSION: { ema_cross: 0.3, macd_momentum: 0.3, rsi_reversion: 0.2, bbands_reversion: 0.2 },
  VOL_CONTRACTION: { ema_cross: 0.25, macd_momentum: 0.2, rsi_reversion: 0.25, bbands_reversion: 0.3 },
};

export function ensureWeightsComplete(weights: Record<string, Partial<Record<ExpertId, number>>> | undefined, regime: string): Record<ExpertId, number> {
  const base = INITIAL_WEIGHTS[regime] ?? INITIAL_WEIGHTS.SIDEWAYS;
  const stored = weights?.[regime] ?? {};
  const out = {} as Record<ExpertId, number>;
  for (const id of EXPERT_IDS) {
    const v = stored[id];
    out[id] = typeof v === "number" && Number.isFinite(v) ? v : base[id];
  }
  return out;
}

/**
 * تحديث أوزان الخبراء بعد إغلاق صفقة (تحسين على نسخة Aegis):
 * - تخميد بعدد العينات: لا رد فعل مبالغ على عدد قليل من الصفقات.
 * - انجذاب زمني نحو الأوليات (2%): يمنع الانجراف الدائم.
 * - حد أدنى للأوزان (0.10) وإعادة تطبيع.
 * - يتطلب عينة دنيا (3 صفقات) في النمط قبل أي تكيف.
 */
export function updateWeights(args: {
  regime: string;
  weights: Record<ExpertId, number>;
  votes: Record<ExpertId, number>;
  direction: "LONG" | "SHORT";
  reward: number; // R-multiple مقصوص
  samples: number; // عدد الصفقات المغلقة في هذا النمط حتى الآن
}): Record<ExpertId, number> {
  const { regime, weights, votes, direction, reward, samples } = args;
  if (samples < 3) return weights; // يتطلب عينة دنيا قبل التكيف
  const dirSign = direction === "LONG" ? 1 : -1;
  const eta = 0.25 / Math.sqrt(1 + samples);
  const prior = INITIAL_WEIGHTS[regime] ?? INITIAL_WEIGHTS.SIDEWAYS;
  const next = {} as Record<ExpertId, number>;
  let sum = 0;
  for (const id of EXPERT_IDS) {
    const alignment = votes[id] * dirSign; // هل كان صوت الخبير متسقاً مع اتجاه الصفقة
    let w = weights[id] * Math.exp(eta * reward * alignment);
    w = 0.98 * w + 0.02 * prior[id]; // انجذاب خفيف نحو الأولية
    next[id] = Math.max(0.1, w);
    sum += next[id];
  }
  for (const id of EXPERT_IDS) next[id] = next[id] / sum;
  return next;
}
