import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runBacktest } from "@/lib/backtest";
import { STRATEGY_CATALOG } from "@/lib/strategies";
import { backtestSchema, guardMutation, guardRead, safeJson } from "@/lib/security/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "backtest", { maxRequests: 8 });
  if (denied) return denied;
  try {
    const parsed = backtestSchema.safeParse(await safeJson(req));
    if (!parsed.success) {
      return NextResponse.json({ error: "معطيات غير صالحة" }, { status: 400 });
    }
    const result = await runBacktest(parsed.data);

    try {
      await db.backtestRun.create({
        data: {
          symbol: result.symbol,
          interval: result.interval,
          strategyId: result.strategyId,
          paramsJson: JSON.stringify(result.params),
          initialCapital: result.metrics.initialCapital,
          feeRate: parsed.data.feeRate ?? 0.001,
          slippageRate: parsed.data.slippageRate ?? 0.0005,
          candlesUsed: result.candlesUsed,
          fromTime: Math.floor(result.from / 1000),
          toTime: Math.floor(result.to / 1000),
          returnPct: result.metrics.returnPct,
          metricsJson: JSON.stringify(result.metrics),
        },
      });
    } catch {
      // حفظ السجل لا يجب أن يفشل العملية
    }

    return NextResponse.json({ result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل تشغيل الاختبار الرجعي" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  const denied = await guardRead(req, "backtest_history");
  if (denied) return denied;
  try {
    const runs = await db.backtestRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    return NextResponse.json({
      runs: runs.map((r) => ({
        id: r.id,
        symbol: r.symbol,
        interval: r.interval,
        strategyId: r.strategyId,
        initialCapital: r.initialCapital,
        candlesUsed: r.candlesUsed,
        fromTime: r.fromTime * 1000,
        toTime: r.toTime * 1000,
        returnPct: r.returnPct,
        createdAt: r.createdAt.getTime(),
      })),
      catalog: STRATEGY_CATALOG,
    });
  } catch {
    return NextResponse.json({ runs: [], catalog: STRATEGY_CATALOG });
  }
}
