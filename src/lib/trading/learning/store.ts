// ===== تخزين حالة التعلم — نسختان: حية (Prisma) ومعزولة (ذاكرة للبحوث) =====
// البحوث والاختبارات الرجعية لا تلوث أبداً حالة التعلم الحية (عزل كامل).

import { db } from "@/lib/db";
import { EXPERT_IDS } from "./types";
import type { LearningStore, MistakeRecord, OlrState, WeightsByRegime } from "./types";

/** نسخة ذاكرة — للاختبارات الرجعية والأبحاث (معزولة تماماً) */
export function createMemoryLearningStore(): LearningStore {
  const weights = new Map<string, WeightsByRegime>();
  const models = new Map<string, OlrState>();
  const mistakes = new Map<string, MistakeRecord[]>();
  let mistakeSeq = 0;
  return {
    async loadWeights(botId) {
      return weights.get(botId) ?? {};
    },
    async saveWeights(botId, w) {
      weights.set(botId, JSON.parse(JSON.stringify(w)) as WeightsByRegime);
    },
    async loadModel(botId) {
      return models.get(botId) ?? null;
    },
    async saveModel(botId, state) {
      models.set(botId, JSON.parse(JSON.stringify(state)) as OlrState);
    },
    async loadMistakes(botId) {
      return (mistakes.get(botId) ?? []).map((m) => ({ ...m }));
    },
    async saveMistake(botId, m) {
      const list = mistakes.get(botId) ?? [];
      mistakeSeq += 1;
      list.push({ ...m, id: `mem_${mistakeSeq}` });
      mistakes.set(botId, list);
    },
    async updateMistake(botId, id, patch) {
      const list = mistakes.get(botId) ?? [];
      const idx = list.findIndex((m) => m.id === id);
      if (idx >= 0) list[idx] = { ...list[idx], ...patch };
    },
  };
}

/** نسخة حية — كل حالة تنجو من إعادة تشغيل الخادم (Prisma + SQLite) */
export function createPrismaLearningStore(): LearningStore {
  return {
    async loadWeights(botId) {
      const rows = await db.expertWeight.findMany({ where: { botId } });
      const out: WeightsByRegime = {};
      for (const row of rows) {
        const regime = row.regime;
        if (!out[regime]) {
          out[regime] = {} as Record<string, number>;
        }
        out[regime][row.expertId as keyof Record<string, number>] = row.weight;
      }
      return out as WeightsByRegime;
    },
    async saveWeights(botId, w) {
      const ops: Promise<unknown>[] = [];
      for (const [regime, byExpert] of Object.entries(w)) {
        for (const expertId of EXPERT_IDS) {
          const weight = byExpert[expertId];
          if (typeof weight !== "number" || !Number.isFinite(weight)) continue;
          ops.push(
            db.expertWeight.upsert({
              where: { botId_expertId_regime: { botId, expertId, regime } },
              create: { botId, expertId, regime, weight },
              update: { weight },
            }),
          );
        }
      }
      await Promise.all(ops);
    },
    async loadModel(botId) {
      const row = await db.learningModel.findUnique({ where: { botId } });
      if (!row) return null;
      try {
        const weights = JSON.parse(row.weightsJson) as number[];
        const gradSq = JSON.parse(row.gradSqJson) as number[];
        if (
          !Array.isArray(weights) || weights.length !== 8 ||
          !Array.isArray(gradSq) || gradSq.length !== 8 ||
          !weights.every((value) => Number.isFinite(value)) ||
          !gradSq.every((value) => Number.isFinite(value)) ||
          !Number.isInteger(row.updates) || row.updates < 0
        ) return null;
        return { weights, gradSq, updates: row.updates };
      } catch {
        return null;
      }
    },
    async saveModel(botId, state) {
      await db.learningModel.upsert({
        where: { botId },
        create: {
          botId,
          weightsJson: JSON.stringify(state.weights),
          gradSqJson: JSON.stringify(state.gradSq),
          updates: state.updates,
        },
        update: {
          weightsJson: JSON.stringify(state.weights),
          gradSqJson: JSON.stringify(state.gradSq),
          updates: state.updates,
        },
      });
    },
    async loadMistakes(botId) {
      const rows = await db.mistakeMemory.findMany({
        where: { botId, active: true },
        orderBy: { createdAt: "desc" },
        take: 60,
      });
      return rows.map((r) => {
        let features: number[] = [];
        try {
          features = JSON.parse(r.featuresJson) as number[];
        } catch {
          features = [];
        }
        return {
          id: r.id,
          regime: r.regime,
          direction: r.direction as "LONG" | "SHORT",
          features,
          rMultiple: r.rMultiple,
          pnlPct: r.pnlPct,
          expertId: (r.expertId ?? null) as MistakeRecord["expertId"],
          lesson: r.lesson,
          falsePositives: r.falsePositives,
          checks: r.checks,
          active: r.active,
          createdAt: r.createdAt.getTime(),
        };
      });
    },
    async saveMistake(botId, m) {
      await db.mistakeMemory.create({
        data: {
          botId,
          regime: m.regime,
          direction: m.direction,
          featuresJson: JSON.stringify(m.features),
          rMultiple: m.rMultiple,
          pnlPct: m.pnlPct,
          expertId: m.expertId,
          lesson: m.lesson,
        },
      });
    },
    async updateMistake(botId, id, patch) {
      const data: Record<string, unknown> = {};
      if (patch.falsePositives != null) data.falsePositives = patch.falsePositives;
      if (patch.checks != null) data.checks = patch.checks;
      if (patch.active != null) data.active = patch.active;
      if (Object.keys(data).length === 0) return;
      await db.mistakeMemory.updateMany({ where: { botId, id }, data });
    },
  };
}
