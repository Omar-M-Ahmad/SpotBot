// ===== ذاكرة الأخطاء (Mistake Memory) — نسخة محسّنة إحصائياً =====
// تحسينات على نسخة Aegis (حسب التدقيق):
// - سقف لكل نمط سوق يمنع هيمنة نمط واحد (توازن).
// - عتبات رفض إحصائية مبررة (عينة دنيا 5 + متوسط R) بدل عتبة تشابه وحدها.
// - تتبع الإيجابيات الكاذبة: كل رفض يُقيَّم لاحقاً — إذا كان الرفض سيعيق صفقة رابحة
//   تُعدَّ الأنماط المشابهة "إيجابية كاذبة" ويُخفَّف تأثيرها حتى التعطيل.

import type { FeatureVector, MistakeRecord } from "./types";

export const MISTAKE_MAX_TOTAL = 50;
export const MISTAKE_MAX_PER_REGIME = 15;
/** الدنيا الإحصائية قبل السماح بأي رفض: 5 أخطاء مشابهة بمتوسط R سلبي واضح */
export const VETO_MIN_SAMPLES = 5;

/** تطبيع متجه الميزات قبل حساب التشابه (tanh يضبط المدى) */
function normalize(v: FeatureVector): FeatureVector {
  return v.map((x) => Math.tanh(x));
}

/** تشابه جيبي مع تخفيف زمني: الأخطاء الأحدث أهمية أعلى */
export function similarity(a: FeatureVector, b: FeatureVector, recencyRank: number, total: number): number {
  const va = normalize(a);
  const vb = normalize(b);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 1; i < Math.min(va.length, vb.length); i++) {
    dot += va[i] * vb[i];
    na += va[i] * va[i];
    nb += vb[i] * vb[i];
  }
  if (na === 0 || nb === 0) return 0;
  const cos = dot / (Math.sqrt(na) * Math.sqrt(nb));
  // loadMistakes يرتب الأحدث أولاً؛ rank=0 يحصل على أعلى وزن.
  const newestRank = Math.max(0, total - 1);
  const normalizedAge = Math.min(1, Math.max(0, recencyRank) / Math.max(1, newestRank));
  const recency = 1 - 0.12 * normalizedAge;
  return Math.max(0, cos * recency);
}

/**
 * قرار الرفض بناءً على ذاكرة الأخطاء — عتبات مبررة إحصائياً:
 * الشرط أ: ≥5 أخطاء مشابهة + متوسط R ≤ -0.45 + تشابه ≥ 0.88
 * الشرط ب: ≥8 أخطاء مشابهة + متوسط R ≤ -0.30 + تشابه ≥ 0.82
 * لا يرفض أبداً على أساس خسارة واحدة (كما ينص المتطلب الصريح).
 */
export function evaluateMistakeVeto(args: {
  regime: string;
  direction: "LONG" | "SHORT";
  features: FeatureVector;
  mistakes: MistakeRecord[];
  olrP: number;
  gate: number;
}): { veto: boolean; reasonAr?: string; matchedIds: string[] } {
  const { regime, direction, features, mistakes, olrP, gate } = args;
  const relevant = mistakes
    .filter((m) => m.active && m.regime === regime && m.direction === direction)
    .slice(0, 30);
  if (relevant.length < VETO_MIN_SAMPLES) {
    return { veto: false, matchedIds: [] };
  }
  const scored = relevant
    .map((m, idx) => ({ m, sim: similarity(features, m.features, idx, relevant.length) }))
    .filter((s) => s.sim >= 0.75)
    .sort((a, b) => b.sim - a.sim);
  if (scored.length < VETO_MIN_SAMPLES) {
    return { veto: false, matchedIds: [] };
  }
  const top = scored.slice(0, 10);
  const avgR = top.reduce((a, s) => a + s.m.rMultiple, 0) / top.length;
  const maxSim = top[0].sim;
  const avgFalsePositiveRate =
    top.reduce((a, s) => a + (s.m.checks > 0 ? s.m.falsePositives / s.m.checks : 0), 0) / top.length;

  // ارتفاع الإيجابيات الكاذبة يخفف قوة الدليل السلبي ولا يضخّم العقوبة.
  const adjustedAvgR = avgR * (1 - Math.min(0.8, Math.max(0, avgFalsePositiveRate)));

  const condA = top.length >= VETO_MIN_SAMPLES && adjustedAvgR <= -0.45 && maxSim >= 0.88;
  const condB = top.length >= 8 && adjustedAvgR <= -0.3 && maxSim >= 0.82;
  if ((condA || condB) && olrP < Math.max(gate, 0.62)) {
    const ids = top.map((s) => s.m.id).filter((x): x is string => x != null);
    return {
      veto: true,
      reasonAr: `ذاكرة الأخطاء: ${top.length} خسارة مشابهة في نمط «${regime}» بمتوسط R ${avgR.toFixed(2)} وتشابه ${(maxSim * 100).toFixed(0)}% — رفض وقائي مع تتبع الإيجابيات الكاذبة`,
      matchedIds: ids,
    };
  }
  return { veto: false, matchedIds: [] };
}

/** درس عربي موصوف تلقائياً لكل خطأ (للعرض والشرح) */
export function buildLessonAr(args: {
  regimeLabelAr: string;
  direction: "LONG" | "SHORT";
  rMultiple: number;
  expertId: string | null;
  expertLabelAr?: string;
}): string {
  const dir = args.direction === "LONG" ? "شراء" : "بيع";
  const expert = args.expertLabelAr ?? args.expertId ?? "غير محدد";
  return `صفقة ${dir} في نمط «${args.regimeLabelAr}» خسرت ${args.rMultiple.toFixed(2)}R — الخبير المهيمن: ${expert}. يجب تقليل الثقة في سياقات مشابهة ما لم تتغير الميزات جوهرياً.`;
}

/** إدارة السقف: أقصى عدد مسجل إجمالاً ولكل نمط (الأقدم يُحذف أولاً) */
export function enforceMistakeCaps(mistakes: MistakeRecord[]): MistakeRecord[] {
  const perRegime = new Map<string, number>();
  const kept: MistakeRecord[] = [];
  for (const m of mistakes) {
    const c = perRegime.get(m.regime) ?? 0;
    if (c >= MISTAKE_MAX_PER_REGIME) continue;
    perRegime.set(m.regime, c + 1);
    kept.push(m);
    if (kept.length >= MISTAKE_MAX_TOTAL) break;
  }
  return kept;
}
