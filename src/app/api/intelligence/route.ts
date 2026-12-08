import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { detectRegime } from "@/lib/trading/regime";
import type { RegimeResult } from "@/lib/trading/regime";
import { createPrismaLearningStore } from "@/lib/trading/learning/store";
import { ensureWeightsComplete, INITIAL_WEIGHTS } from "@/lib/trading/learning/experts";
import { initialOlrState } from "@/lib/trading/learning/onlineLR";
import { getKlines, isInterval } from "@/lib/market";
import { guardRead } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = await guardRead(req, "intelligence");
  if (denied) return denied;
  try {
    const cfg = await db.botConfig.findUnique({ where: { id: "main" } });
    const interval = cfg && isInterval(cfg.interval) ? cfg.interval : "1h";
    const symbol = cfg?.symbol ?? "BTCUSDT";
    const botId = cfg?.id ?? "main";
    const store = createPrismaLearningStore();

    // نمط السوق الحالي من الشموع المغلقة الحقيقية
    let regime: RegimeResult | null = null;
    try {
      const klines = await getKlines(symbol, interval, 160);
      const closed = klines.slice(0, -1);
      if (closed.length >= 60) {
        regime = detectRegime(closed);
      }
    } catch {
      regime = null;
    }
    const currentRegime = regime?.regime ?? "SIDEWAYS";

    const [weightsRaw, olr, mistakes, decisions, learnStats, vetoStats] = await Promise.all([
      store.loadWeights(botId),
      store.loadModel(botId),
      db.mistakeMemory.findMany({ where: { botId, active: true }, orderBy: { createdAt: "desc" }, take: 12 }),
      db.decisionLog.findMany({ where: { botId }, orderBy: { createdAt: "desc" }, take: 20 }),
      db.trade.count({ where: { botId, side: "SELL" } }),
      db.decisionLog.count({ where: { botId, action: "VETO" } }),
    ]);

    const closedTradesWithMfe = await db.trade.findMany({
      where: { botId, side: "SELL", mfePct: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return NextResponse.json({
      regime: regime
        ? {
            regime: regime.regime,
            labelAr: regime.labelAr,
            features: regime.features,
            reasons: regime.reasons,
          }
        : null,
      weights: {
        current: ensureWeightsComplete(weightsRaw, currentRegime),
        learned: weightsRaw,
        initial: INITIAL_WEIGHTS,
      },
      olr: olr
        ? { updates: olr.updates, weights: olr.weights }
        : { updates: 0, weights: initialOlrState().weights },
      mistakes: mistakes.map((m) => {
        let features: number[] = [];
        try {
          features = JSON.parse(m.featuresJson) as number[];
        } catch {
          features = [];
        }
        return {
          id: m.id,
          regime: m.regime,
          direction: m.direction,
          rMultiple: m.rMultiple,
          pnlPct: m.pnlPct,
          lesson: m.lesson,
          falsePositives: m.falsePositives,
          checks: m.checks,
          createdAt: m.createdAt.getTime(),
        };
      }),
      decisions: decisions.map((d) => ({
        id: d.id,
        t: d.createdAt.getTime(),
        candleTime: d.candleTime * 1000,
        regime: d.regime,
        action: d.action,
        ensembleScore: d.ensembleScore,
        confidence: d.confidence,
        olrP: d.olrP,
        vetoReason: d.vetoReason,
        executed: d.executed,
      })),
      stats: {
        closedTrades: learnStats,
        activeMistakes: mistakes.length,
        vetoCount: vetoStats,
        avgMfePct:
          closedTradesWithMfe.length > 0
            ? closedTradesWithMfe.reduce((a, t) => a + (t.mfePct ?? 0), 0) / closedTradesWithMfe.length
            : null,
        avgMaePct:
          closedTradesWithMfe.length > 0
            ? closedTradesWithMfe.reduce((a, t) => a + (t.maePct ?? 0), 0) / closedTradesWithMfe.length
            : null,
      },
      serverTime: Date.now(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "تعذر جلب حالة الذكاء التكيفي" },
      { status: 500 },
    );
  }
}
