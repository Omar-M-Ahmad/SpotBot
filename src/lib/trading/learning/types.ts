// ===== أنواع محرك التعلم التكيفي =====
import type { Regime } from "../regime";

/** أصوات الخبراء الأربعة — حالة مستمرة مشتقة من الشموع المغلقة فقط */
export type ExpertId = "ema_cross" | "rsi_reversion" | "macd_momentum" | "bbands_reversion";

export const EXPERT_IDS: ExpertId[] = ["ema_cross", "rsi_reversion", "macd_momentum", "bbands_reversion"];

export const EXPERT_LABELS_AR: Record<ExpertId, string> = {
  ema_cross: "خبير الاتجاه (EMA)",
  rsi_reversion: "خبير الارتداد (RSI)",
  macd_momentum: "خبير الزخم (MACD)",
  bbands_reversion: "خبير النطاقات (BB)",
};

/** أوزان الخبراء لكل نمط سوق */
export type WeightsByRegime = Record<string, Record<ExpertId, number>>;

/** متجه ميزات القرار (8 أبعاد، البعد 0 انحياز) — نفس بنية OLR */
export type FeatureVector = number[];

export interface MistakeRecord {
  id?: string;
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
  createdAt?: number;
}

export interface OlrState {
  weights: FeatureVector;
  gradSq: FeatureVector;
  updates: number;
}

/** نتيجة قرار كاملة قابلة للتدقيق (لا صندوق أسود) */
export interface Decision {
  candleTime: number;
  regime: string;
  regimeLabelAr: string;
  features: Record<string, number>;
  olrFeatures: FeatureVector;
  matchedMistakeIds: string[];
  votes: Record<ExpertId, number>;
  weights: Record<ExpertId, number>;
  ensembleScore: number;
  olrP: number;
  confidence: number;
  action: "BUY" | "SELL" | "HOLD" | "VETO";
  vetoReason?: string;
  reasonsAr: string[];
  dominantExpert: ExpertId | null;
}

/** واجهة التخزين — نسخة حية (Prisma) ونسخة معزولة للبحوث (ذاكرة) */
export interface LearningStore {
  loadWeights(botId: string): Promise<WeightsByRegime>;
  saveWeights(botId: string, weights: WeightsByRegime): Promise<void>;
  loadModel(botId: string): Promise<OlrState | null>;
  saveModel(botId: string, state: OlrState): Promise<void>;
  loadMistakes(botId: string): Promise<MistakeRecord[]>;
  saveMistake(botId: string, mistake: MistakeRecord): Promise<void>;
  updateMistake(botId: string, id: string, patch: Partial<MistakeRecord>): Promise<void>;
}
