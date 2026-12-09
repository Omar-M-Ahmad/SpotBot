import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getBotState } from "@/lib/botEngine";
import { assessRisk, isKillSwitchOn, setKillSwitch, RISK_LIMITS, anyCriticalFlag } from "@/lib/trading/risk";
import type { RiskFlags } from "@/lib/trading/risk";
import type { BotTickResult } from "@/lib/types";
import { guardMutation, guardRead, killSwitchSchema, safeJson, logAudit } from "@/lib/security/guard";
import { isInterval } from "@/lib/market";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = await guardRead(req, "risk_status");
  if (denied) return denied;
  try {
    const cfg = await db.botConfig.findUnique({ where: { id: "main" } });
    const interval = cfg && isInterval(cfg.interval) ? cfg.interval : "1h";
    const symbol = cfg?.symbol ?? "BTCUSDT";
    const { getKlines, getPrice } = await import("@/lib/market");
    let flags: RiskFlags | null = null;
    try {
      const klines = await getKlines(symbol, interval, 10);
      const closed = klines.slice(0, -1);
      const lastClosed = closed[closed.length - 1];
      const price = await getPrice(symbol);
      const equity = (cfg?.balanceQuote ?? 0) + (cfg?.positionQty ?? 0) * price;
      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);
      const baselineId = `daily_equity_baseline:main:${startOfDay.toISOString().slice(0, 10)}`;
      const baselineRow = await db.systemState.findUnique({ where: { id: baselineId } });
      const storedBaseline = Number(baselineRow?.value);
      const dayStartEquity = Number.isFinite(storedBaseline) && storedBaseline > 0 ? storedBaseline : equity;
      const openBuyTrade = cfg && (cfg.positionQty ?? 0) > 0
        ? await db.trade.findFirst({
            where: { botId: "main", side: "BUY" },
            orderBy: { createdAt: "desc" },
            select: { fee: true, qty: true },
          })
        : null;
      const remainingEntryFee = openBuyTrade && openBuyTrade.qty > 0
        ? openBuyTrade.fee * ((cfg?.positionQty ?? 0) / openBuyTrade.qty)
        : 0;
      const validEntryPrice = Number.isFinite(cfg?.avgEntry) && (cfg?.avgEntry ?? 0) > 0;
      const positionCostBasis = (cfg?.positionQty ?? 0) > 0 && validEntryPrice
        ? (cfg?.positionQty ?? 0) * (cfg?.avgEntry ?? 0) + remainingEntryFee
        : (cfg?.positionQty ?? 0) > 0 ? Number.NaN : 0;
      const positionUnrealizedPnl = (cfg?.positionQty ?? 0) > 0 && validEntryPrice
        ? (cfg?.positionQty ?? 0) * (price - (cfg?.avgEntry ?? 0)) - remainingEntryFee
        : (cfg?.positionQty ?? 0) > 0 ? Number.NaN : 0;
      const peak = await db.equitySnapshot.findFirst({
        where: { botId: "main" },
        orderBy: { equity: "desc" },
      });
      flags = await assessRisk({
        botId: "main",
        interval,
        lastClosedCandleTime: lastClosed?.t ?? 0,
        initialCapital: cfg?.initialCapital ?? 10000,
        balanceQuote: cfg?.balanceQuote ?? 0,
        positionQty: cfg?.positionQty ?? 0,
        equity,
        dailyPnlToday: equity - dayStartEquity,
        dailyStartEquity: dayStartEquity,
        peakEquity: Math.max(peak?.equity ?? 0, equity),
        positionUnrealizedPnl,
        positionCostBasis,
      });
    } catch {
      flags = null;
    }
    return NextResponse.json({
      killSwitch: await isKillSwitchOn(),
      limits: RISK_LIMITS,
      flags,
      critical: flags ? anyCriticalFlag(flags) : false,
      serverTime: Date.now(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "تعذر جلب حالة المخاطر" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "kill_switch", { maxRequests: 5 });
  if (denied) return denied;
  try {
    const parsed = killSwitchSchema.safeParse(await safeJson(req));
    if (!parsed.success) {
      return NextResponse.json({ error: "معطيات غير صالحة" }, { status: 400 });
    }
    await setKillSwitch(parsed.data.on);
    await logAudit("api", parsed.data.on ? "kill_switch_on" : "kill_switch_off", parsed.data.reason ?? "");
    let state: BotTickResult | null = null;
    if (parsed.data.on) {
      // الإيقاف الطارئ يوقف الروبوت فوراً
      const { stopBot } = await import("@/lib/botEngine");
      state = await stopBot();
    } else {
      state = await getBotState();
    }
    return NextResponse.json({ ok: true, killSwitch: parsed.data.on, state });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل تغيير مفتاح الإيقاف" },
      { status: 500 },
    );
  }
}
