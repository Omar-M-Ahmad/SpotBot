// ===== خط أنابيب القرار التكيفي — كل قرار موثق وقابل للشرح (لا صندوق أسود) =====
// التسلسل: تحليل نمط السوق → أصوات الخبراء → تجميع مرجّح → ثقة OLR →
// بوابة ثقة → فحص ذاكرة الأخطاء → قرار نهائي مع الأسباب الكاملة.

import type { Candle } from "../../types";
import { detectRegime, REGIME_LABELS_AR } from "../regime";
import type { RegimeFeatures } from "../regime";
import { computeExpertVotes, ensureWeightsComplete, updateWeights } from "./experts";
import { evaluateMistakeVeto, buildLessonAr, enforceMistakeCaps } from "./mistakes";
import { initialOlrState, olrPredict, olrUpdate } from "./onlineLR";
import { rMultiple } from "../orderMath";
import { EXPERT_IDS, EXPERT_LABELS_AR } from "./types";
import type { Decision, ExpertId, FeatureVector, LearningStore, WeightsByRegime } from "./types";

/** عتبة النقاط الجماعية: |score| يجب أن يتجاوزها */
export const ENSEMBLE_THRESHOLD = 0.15;
/** قصّ R-multiple في التحديثات لمنع ردود الفعل المبالغ فيها */
const R_CLAMP_MIN = -2;
const R_CLAMP_MAX = 3;

export interface DecideInput {
  botId: string;
  closed: Candle[];
  gateBase: number;
  inPosition: boolean;
  /** نسبة نجاح آخر 20 صفقة مغلقة (0..1) — بديل محايد 0.55 إن لم تتوفر */
  rollingWinRate?: number;
  store: LearningStore;
}

/** بناء متجه الميزات الثماني من ميزات النمط + النقاط الجماعية */
export function buildFeatureVector(
  features: RegimeFeatures,
  ensembleScore: number,
  rsi: number,
  rollingWinRate: number,
): FeatureVector {
  return [
    1,
    Math.tanh((features.er14 - 0.24) * 3),
    Math.tanh((features.atrRank - 0.52) * 2.4),
    Math.tanh((rsi - 50) / 25),
    Math.tanh((features.priceVsEma200 * 100) / 3),
    Math.tanh((features.volRatio - 1) * 1.4),
    Math.tanh(ensembleScore * 2),
    Math.tanh((rollingWinRate - 0.5) * 2.5),
  ];
}

/** القرار التكيفي الكامل — الشرح مضمن في النتيجة */
export async function decideAdaptive(input: DecideInput): Promise<Decision> {
  const { closed, inPosition, store, botId, gateBase } = input;
  const rollingWinRate = input.rollingWinRate ?? 0.55;

  const regimeResult = detectRegime(closed);
  const { votes, rsi } = computeExpertVotes(closed);
  const storedWeights: WeightsByRegime = await store.loadWeights(botId);
  const weights = ensureWeightsComplete(storedWeights, regimeResult.regime);

  let score = 0;
  let dominantExpert: ExpertId | null = null;
  let dominantContrib = -Infinity;
  for (const id of EXPERT_IDS) {
    const contrib = weights[id] * votes[id];
    score += contrib;
    if (contrib > dominantContrib) {
      dominantContrib = contrib;
      dominantExpert = id;
    }
  }

  const x = buildFeatureVector(regimeResult.features, score, rsi, rollingWinRate);
  const olr = (await store.loadModel(botId)) ?? initialOlrState();
  const p = olrPredict(olr, x);
  const confidence = score >= 0 ? p : 1 - p;

  const reasonsAr: string[] = [];
  reasonsAr.push(`نمط السوق: ${regimeResult.labelAr} — ${regimeResult.reasons.join("؛ ")}`);
  reasonsAr.push(
    `أصوات الخبراء: ${EXPERT_IDS.map((id) => `${EXPERT_LABELS_AR[id]}: ${votes[id] > 0 ? "+" : ""}${votes[id]} (وزن ${(weights[id] * 100).toFixed(0)}%)`).join("، ")}`,
  );
  reasonsAr.push(`النقاط الجماعية: ${score.toFixed(3)} (العتبة ±${ENSEMBLE_THRESHOLD}) — ثقة النموذج ${(p * 100).toFixed(0)}% مقابل بوابة ${(gateBase * 100).toFixed(0)}%`);

  let action: Decision["action"] = "HOLD";
  let vetoReason: string | undefined;
  let matchedMistakeIds: string[] = [];

  if (score >= ENSEMBLE_THRESHOLD && !inPosition) {
    if (p < gateBase) {
      reasonsAr.push(`رفض الدخول: الثقة ${(p * 100).toFixed(0)}% أقل من البوابة ${(gateBase * 100).toFixed(0)}%`);
    } else {
      const veto = evaluateMistakeVeto({
        regime: regimeResult.regime,
        direction: "LONG",
        features: x,
        mistakes: await store.loadMistakes(botId),
        olrP: p,
        gate: gateBase,
      });
      if (veto.veto) {
        action = "VETO";
        vetoReason = veto.reasonAr;
        matchedMistakeIds = veto.matchedIds;
        reasonsAr.push(`تم الرفض الوقائي: ${veto.reasonAr}`);
      } else {
        action = "BUY";
        reasonsAr.push("قبول الإشارة: إجماع كافٍ + ثقة أعلى من البوابة + لا نمط خسارة مشابه بارز");
      }
    }
  } else if (score <= -ENSEMBLE_THRESHOLD && inPosition) {
    action = "SELL";
    reasonsAr.push("إشارة خروج: إجماع الخبراء انقلب ضد المركز");
  } else {
    reasonsAr.push(inPosition ? "الإبقاء على المركز: لا إشارة خروج كافية" : "الانتظار: لا إجماع كافٍ للدخول");
  }

  return {
    candleTime: closed[closed.length - 1].t,
    regime: regimeResult.regime,
    regimeLabelAr: regimeResult.labelAr,
    features: regimeResult.features as unknown as Record<string, number>,
    olrFeatures: [...x],
    matchedMistakeIds,
    votes,
    weights,
    ensembleScore: Math.round(score * 1000) / 1000,
    olrP: Math.round(p * 1000) / 1000,
    confidence: Math.round(confidence * 1000) / 1000,
    action,
    vetoReason,
    reasonsAr,
    dominantExpert,
  };
}

export interface LearnFromTradeInput {
  botId: string;
  store: LearningStore;
  /** سياق القرار عند الدخول (من سجل القرارات) */
  entryDecision: {
    regime: string;
    features: FeatureVector;
    votes: Record<ExpertId, number>;
    weights: Record<ExpertId, number>;
    olrX: FeatureVector;
    dominantExpert: ExpertId | null;
  };
  direction: "LONG" | "SHORT";
  pnlPct: number;
  entryAtrPct: number;
  /** عدد الصفقات المغلقة سابقاً في نمط الدخول */
  samplesInRegime: number;
}

/**
 * التعلم من صفقة مغلقة: تحديث أوزان الخبراء + نموذج OLR + تسجيل الخطأ عند الخسارة الواضحة.
 * كل تحديث مرتبط بسياق الدخول الموثوق (بدون أي بيانات مستقبلية).
 */
export async function learnFromClosedTrade(input: LearnFromTradeInput): Promise<{ reward: number; mistakeAdded: boolean }> {
  const { store, botId, entryDecision, direction, pnlPct, entryAtrPct, samplesInRegime } = input;
  const reward = Math.max(R_CLAMP_MIN, Math.min(R_CLAMP_MAX, rMultiple(pnlPct, entryAtrPct)));
  const y: 0 | 1 = reward > 0 ? 1 : 0;

  // 1) تحديث أوزان الخبراء لنمط الدخول
  const storedWeights = await store.loadWeights(botId);
  const currentWeights = ensureWeightsComplete(storedWeights, entryDecision.regime);
  const nextWeights = updateWeights({
    regime: entryDecision.regime,
    weights: currentWeights,
    votes: entryDecision.votes,
    direction,
    reward,
    samples: samplesInRegime,
  });
  await store.saveWeights(botId, {
    ...storedWeights,
    [entryDecision.regime]: nextWeights,
  });

  // 2) تحديث نموذج OLR بميزات الدخول
  const olr = (await store.loadModel(botId)) ?? initialOlrState();
  const nextOlr = olrUpdate(olr, entryDecision.olrX, y, reward);
  await store.saveModel(botId, nextOlr);

  // 3) تسجيل الخطأ عند خسارة واضحة (R ≤ -0.3)
  let mistakeAdded = false;
  if (reward <= -0.3) {
    const mistake: MistakeLike = {
      regime: entryDecision.regime,
      direction,
      features: entryDecision.olrX,
      rMultiple: Math.round(reward * 1000) / 1000,
      pnlPct: Math.round(pnlPct * 100) / 100,
      expertId: entryDecision.dominantExpert,
      lesson: buildLessonAr({
        regimeLabelAr: REGIME_LABELS_AR[entryDecision.regime as keyof typeof REGIME_LABELS_AR] ?? entryDecision.regime,
        direction,
        rMultiple: reward,
        expertId: entryDecision.dominantExpert,
        expertLabelAr: entryDecision.dominantExpert ? EXPERT_LABELS_AR[entryDecision.dominantExpert] : undefined,
      }),
      falsePositives: 0,
      checks: 0,
      active: true,
    };
    await store.saveMistake(botId, mistake);
    // فرض السقوف على الذاكرة
    const all = await store.loadMistakes(botId);
    const capped = enforceMistakeCaps(all);
    const byId = new Map(capped.map((m) => [m.id ?? "", m]));
    for (const m of all) {
      if (m.id && !byId.has(m.id) && m.active) {
        await store.updateMistake(botId, m.id, { active: false });
      }
    }
    mistakeAdded = true;
  }

  return { reward, mistakeAdded };
}

type MistakeLike = {
  regime: string;
  direction: "LONG" | "SHORT";
  features: FeatureVector;
  rMultiple: number;
  pnlPct: number;
  expertId: ExpertId | null;
  lesson: string;
  falsePositives: number;
  checks: number;
  active: boolean;
};
