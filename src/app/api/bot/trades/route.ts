import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { guardRead } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = await guardRead(req, "bot_trades");
  if (denied) return denied;
  try {
    const trades = await db.trade.findMany({
      orderBy: { createdAt: "desc" },
      take: 300,
    });
    const sells = trades.filter((t) => t.side === "SELL");
    const wins = sells.filter((t) => (t.pnl ?? 0) >= 0).length;
    const realizedPnl = sells.reduce((a, t) => a + (t.pnl ?? 0), 0);
    const totalFees = trades.reduce((a, t) => a + t.fee, 0);
    return NextResponse.json({
      trades: trades.map((t) => ({
        id: t.id,
        t: t.createdAt.getTime(),
        side: t.side,
        price: t.price,
        qty: t.qty,
        quoteAmount: t.quoteAmount,
        fee: t.fee,
        pnl: t.pnl,
        pnlPct: t.pnlPct,
        reason: t.reason,
        equityAfter: t.equityAfter,
      })),
      summary: {
        total: trades.length,
        closedTrades: sells.length,
        wins,
        winRate: sells.length > 0 ? (wins / sells.length) * 100 : 0,
        realizedPnl,
        totalFees,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "تعذر جلب السجل" },
      { status: 500 },
    );
  }
}
