// ===== الانحدار اللوجستي الأونلاين (OLR) — نسخة مستقرة مُحسّنة =====
// تحسينات جوهرية على نسخة Aegis-Quant (حسب نتائج التدقيق):
// 1) AdaGrad مع تباطؤ (0.9/0.1) بدل التراكم الأحادي الذي يجمّد التعلم بعد عشرات التحديثات.
// 2) قيود صريحة على الأوزان تمنع الانفجار العددي.
// 3) تسمية النتيجة بعائد R-multiple (مقيس بالتقلب) بدل الربح المطلق.

import type { FeatureVector, OlrState } from "./types";

const LR = 0.15;
const CLAMP_W = 2.0;
const CLAMP_BIAS_MIN = -0.25;
const CLAMP_BIAS_MAX = 0.65;
const SIGMOID_INPUT_CLAMP = 12;

export function sigmoid(z: number): number {
  const x = Math.max(-SIGMOID_INPUT_CLAMP, Math.min(SIGMOID_INPUT_CLAMP, z));
  return 1 / (1 + Math.exp(-x));
}

export function initialOlrState(): OlrState {
  // أوليات موثقة ومحايدة تميل لعدم التدخل حتى يتراكم دليل كافٍ
  return {
    weights: [0.2, 0.25, -0.12, 0.08, 0.14, 0.12, 0.3, 0.1],
    gradSq: [2, 2, 2, 2, 2, 2, 2, 2],
    updates: 0,
  };
}

export function olrPredict(state: OlrState, x: FeatureVector): number {
  let z = 0;
  for (let i = 0; i < Math.min(x.length, state.weights.length); i++) {
    z += state.weights[i] * x[i];
  }
  return sigmoid(z);
}

/**
 * تحديث أونلاين واحد بعد إغلاق صفقة.
 * y = 1 إذا كانت النتيجة إيجابية (R > 0).
 * λ غير متماثل: الخطأ يتضاعف (مبدأ "ذاكرة الأخطاء") والربح يقاس بحجم R.
 */
export function olrUpdate(
  state: OlrState,
  x: FeatureVector,
  y: 0 | 1,
  rMultipleValue: number,
): OlrState {
  const p = olrPredict(state, x);
  const err = p - y;
  // مضاعف الخطأ غير المتماثل: الخسارة تلقى وزناً أكبر (1.35)، والربح يكبر مع حجم R (حتى 1.5)
  const lambda = y === 1 ? Math.min(1.5, 1 + 0.2 * Math.max(0, rMultipleValue)) : 1.35;
  const weights = [...state.weights];
  const gradSq = [...state.gradSq];
  for (let i = 0; i < weights.length && i < x.length; i++) {
    const g = (i === 0 ? 0.35 : lambda) * err * x[i];
    // AdaGrad مع تباطؤ — يعالج تجمّد التعلم في النسخة المرجعية
    gradSq[i] = 0.9 * gradSq[i] + 0.1 * g * g;
    const step = (i === 0 ? LR * 0.5 : LR) / (Math.sqrt(gradSq[i]) + 1e-8);
    let w = weights[i] - step * g;
    // قيود صريحة: الانحياز ضمن نطاق ضيق، والميزات ضمن ±2
    if (i === 0) w = Math.max(CLAMP_BIAS_MIN, Math.min(CLAMP_BIAS_MAX, w));
    else w = Math.max(-CLAMP_W, Math.min(CLAMP_W, w));
    weights[i] = w;
  }
  return { weights, gradSq, updates: state.updates + 1 };
}
