// ===== محرك الروبوت المباشر v2 (تداول ورقي على أسعار سوق حقيقية) =====
// التحسينات الجوهرية (حسب المتطلبات الهندسية):
// 1) الرسوم داخل الميزانية دائماً — لا رصيد سالب أبداً (نفس رياضيات الأوامر مع المحرك الرجعي).
// 2) وضع تكيفي: خبراء مرجّحون بالنمط + ثقة OLR + بوابة ثقة + ذاكرة أخطاء — كل قرار موثق.
// 3) محرك مخاطر بسلطة النقض: إيقاف طارئ، بيانات متقادمة، خسارة يومية، تراجع تراكمي، رصيد غير صالح.
// 4) منع التزامن: قفل داخلي يمنع تنفيذ خطوتين متوازيتين (واجهة + مجدول خلفي).
// 5) التعلم من الصفقات المغلقة يستمر عبر إعادة تشغيل الخادم (Prisma).
// 6) سجل تدقيق لكل عملية حساسة.

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getKlines, getPrice, getTickers, getSymbolTradingRules, isInterval, intervalInfo } from "./market";
import { defaultParams, getStrategy } from "./strategies";
import { planBuy, planSell, applySpotRulesToBuy, applySpotRulesToSell, excursion, rMultiple, calculateRoundTripPnl } from "./trading/orderMath";
import { assessRisk, anyCriticalFlag, isKillSwitchOn } from "./trading/risk";
import { evaluateSpotBuyGuard, isKillSwitchActive } from "./trading/executionGuard";
import { createPrismaLearningStore } from "./trading/learning/store";
import { decideAdaptive, learnFromClosedTrade } from "./trading/learning/pipeline";
import { logAudit } from "./security/guard";
import { createIdempotencyKey, transitionOrder, type OrderLifecycleState, type OrderStatus } from "./trading/orderLifecycle";
import type { BotState, BotTickResult, Interval, Signal } from "./types";

const BOT_ID = "main";
const SNAPSHOT_MIN_GAP_MS = 60_000;
const SHADOW_OUTCOME_DELAY = 8;

// قفل التزامن: خطوة واحدة في أي لحظة (يصمد أمام HMR عبر globalThis)
const g = globalThis as unknown as { __spotbotTicking?: boolean; __spotbotLearningStore?: ReturnType<typeof createPrismaLearningStore> };
const learningStore = g.__spotbotLearningStore ?? createPrismaLearningStore();
g.__spotbotLearningStore = learningStore;

async function ensureBot() {
  const existing = await db.botConfig.findUnique({ where: { id: BOT_ID } });
  if (existing) return existing;
  return db.botConfig.create({
    data: {
      id: BOT_ID,
      symbol: "BTCUSDT",
      interval: "1h",
      strategyId: "ema_cross",
      paramsJson: "{}",
      quoteOrderUsd: 2000,
      initialCapital: 10000,
      balanceQuote: 10000,
      status: "STOPPED",
    },
  });
}

function safeParseParams(json: string): Record<string, number> {
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** نسبة نجاح آخر 20 صفقة مغلقة (0..1) */
async function rollingWinRate(botId: string): Promise<number> {
  const sells = await db.trade.findMany({
    where: { botId, side: "SELL", isFinalExit: true },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { pnl: true },
  });
  if (sells.length === 0) return 0.55;
  const wins = sells.filter((s) => (s.pnl ?? 0) > 0).length;
  return wins / sells.length;
}

/** Persist one UTC-day equity reference; a concurrent tick never overwrites it. */
async function getDailyEquityBaseline(botId:string,currentEquity:number,startedAt:Date|null):Promise<number>{
 const start=new Date();start.setUTCHours(0,0,0,0);const id=`daily_equity_baseline:${botId}:${start.toISOString().slice(0,10)}`;
 const old=await db.systemState.findUnique({where:{id}});
 if(old){const n=Number(old.value);if(!Number.isFinite(n)||n<=0)throw Error("Invalid persisted daily equity baseline");return n;}
 let baseline=currentEquity;
 if(!startedAt||startedAt.getTime()<start.getTime()){const snap=await db.equitySnapshot.findFirst({where:{botId,createdAt:{lt:start}},orderBy:{createdAt:"desc"},select:{equity:true}});if(snap&&Number.isFinite(snap.equity)&&snap.equity>0)baseline=snap.equity;}
 if(!Number.isFinite(baseline)||baseline<=0)throw Error("Cannot establish daily equity baseline");
 try{await db.systemState.create({data:{id,value:String(baseline)}});return baseline;}
 catch{const raced=await db.systemState.findUnique({where:{id}});const n=Number(raced?.value);if(!Number.isFinite(n)||n<=0)throw Error("Could not persist daily equity baseline");return n;}
}

/** أقصى equity تاريخي من اللقطات */
async function peakEquity(botId: string, fallback: number): Promise<number> {
  const top = await db.equitySnapshot.findFirst({ where: { botId }, orderBy: { equity: "desc" } });
  return Math.max(top?.equity ?? 0, fallback);
}

async function toState(botId: string = BOT_ID, actions: string[] = []): Promise<BotTickResult> {
  const cfg = await ensureBot();
  void botId;
  const interval: Interval = isInterval(cfg.interval) ? cfg.interval : "1h";
  const strategy = getStrategy(cfg.strategyId);
  const storedParams = safeParseParams(cfg.paramsJson);
  const params = { ...defaultParams(strategy), ...storedParams };

  // Never fabricate a market price. Prefer a live price, then the latest
  // persisted market snapshot, then entry price for an open position; otherwise 0.
  let price = cfg.avgEntry > 0 ? cfg.avgEntry : 0;
  let changePercent24h = 0;
  let readout: BotState["readout"] = [];
  let lastSignal: Signal | null = null;

  try {
    price = await getPrice(cfg.symbol);
  } catch {
    const snapshot = await db.equitySnapshot.findFirst({
      where: { botId: cfg.id },
      orderBy: { createdAt: "desc" },
      select: { price: true },
    }).catch(() => null);
    if (snapshot && Number.isFinite(snapshot.price) && snapshot.price > 0) {
      price = snapshot.price;
    }
    actions.push("تعذر تحديث سعر السوق؛ تُعرض آخر قيمة محفوظة إن توفرت، ولم يُستخدم سعر افتراضي");
  }

  // Price, ticker statistics and candles are independent sources. A ticker
  // outage must not discard a successfully fetched live price.
  try {
    const tickers = await getTickers([cfg.symbol]);
    changePercent24h = tickers[0]?.changePercent ?? 0;
  } catch {
    // Keep the last known 24h change as neutral when ticker statistics fail.
  }

  try {
    const klines = await getKlines(cfg.symbol, interval, 160);
    const closed = klines.slice(0, -1);
    if (closed.length >= 30) {
      const res = strategy.compute(closed, params);
      readout = res.readout;
      lastSignal = res.lastSignal;
    }
  } catch {
    // Missing indicator data must not overwrite an independently valid price.
  }

  const positionValue = cfg.positionQty * price;
  const equity = cfg.balanceQuote + positionValue;

  const [trades, snapshots, killSwitch, openBuyTrade] = await Promise.all([
    db.trade.findMany({ where: { botId: cfg.id }, orderBy: { createdAt: "desc" }, take: 60 }),
    db.equitySnapshot.findMany({ where: { botId: cfg.id }, orderBy: { createdAt: "desc" }, take: 300 }),
    isKillSwitchOn(),
    cfg.positionQty > 0
      ? db.trade.findFirst({ where: { botId: cfg.id, side: "BUY" }, orderBy: { createdAt: "desc" } })
      : Promise.resolve(null),
  ]);
  // صافي الربح العائم يشمل رسوم الدخول المدفوعة بالفعل.
  const remainingEntryFee = openBuyTrade && openBuyTrade.qty > 0
    ? openBuyTrade.fee * (cfg.positionQty / openBuyTrade.qty)
    : 0;
  const unrealizedPnl = cfg.positionQty > 0
    ? cfg.positionQty * (price - cfg.avgEntry) - remainingEntryFee
    : 0;

  const [decisionsCount, mistakesCount] = await Promise.all([
    db.decisionLog.count({ where: { botId: cfg.id } }),
    db.mistakeMemory.count({ where: { botId: cfg.id, active: true } }),
  ]);

  return {
    status: cfg.status === "RUNNING" ? "RUNNING" : "STOPPED",
    symbol: cfg.symbol,
    interval,
    strategyId: cfg.strategyId,
    mode: cfg.mode === "adaptive" ? "adaptive" : "strategy",
    gateBase: cfg.gateBase,
    params,
    quoteOrderUsd: cfg.quoteOrderUsd,
    initialCapital: cfg.initialCapital,
    feeRate: cfg.feeRate,
    slippageRate: cfg.slippageRate,
    balanceQuote: cfg.balanceQuote,
    positionQty: cfg.positionQty,
    avgEntry: cfg.avgEntry,
    realizedPnl: cfg.realizedPnl,
    totalFees: cfg.totalFees,
    price,
    changePercent24h,
    equity,
    positionValue,
    unrealizedPnl,
    startedAt: cfg.startedAt ? cfg.startedAt.getTime() : null,
    lastCandleTime: cfg.lastCandleTime != null ? cfg.lastCandleTime * 1000 : null,
    readout,
    lastSignal,
    trades: trades.map((t) => ({
      id: t.id,
      t: t.createdAt.getTime(),
      side: t.side as "BUY" | "SELL",
      price: t.price,
      qty: t.qty,
      quoteAmount: t.quoteAmount,
      fee: t.fee,
      pnl: t.pnl,
      pnlPct: t.pnlPct,
      reason: t.reason,
      equityAfter: t.equityAfter,
      regime: t.regime,
      confidence: t.confidence,
      mfePct: t.mfePct,
      maePct: t.maePct,
    })),
    snapshots: snapshots
      .map((s) => ({ t: s.createdAt.getTime(), equity: s.equity, price: s.price }))
      .reverse(),
    serverTime: Date.now(),
    killSwitch,
    intelligence: { decisionsCount, activeMistakes: mistakesCount },
    actions,
  };
}


/** Persist the complete paper-order lifecycle and its audit trail atomically. */
async function persistPaperOrder(
  tx: Prisma.TransactionClient,
  args: {
    botId: string;
    symbol: string;
    side: "BUY" | "SELL";
    candleTime: number;
    idempotencyKey: string;
    qty: number;
    quote: number;
    price: number;
    fee: number;
  },
): Promise<void> {
  const order = await tx.orderIntent.create({
    data: {
      botId: args.botId,
      symbol: args.symbol,
      side: args.side,
      source: "PAPER",
      idempotencyKey: args.idempotencyKey,
      status: "NEW",
      requestedQty: args.qty,
      requestedQuote: args.quote,
      executedQty: 0,
      fee: 0,
      candleTime: args.candleTime,
    },
  });
  let state: OrderLifecycleState = {
    status: "NEW",
    originalQty: args.qty,
    executedQty: 0,
    averageFillPrice: null,
  };
  await tx.orderEvent.create({
    data: {
      orderId: order.id,
      fromStatus: null,
      toStatus: "NEW",
      eventType: "ORDER_CREATED",
      payloadJson: JSON.stringify({ source: "PAPER", idempotencyKey: args.idempotencyKey }),
    },
  });

  const steps: { status: OrderStatus; executedQty: number; averageFillPrice: number | null; eventType: string }[] = [
    { status: "ACCEPTED", executedQty: 0, averageFillPrice: null, eventType: "PAPER_ACCEPTED" },
    { status: "FILLED", executedQty: args.qty, averageFillPrice: args.price, eventType: "PAPER_FILLED" },
  ];
  for (const step of steps) {
    const transition = transitionOrder(state, step.status, {
      executedQty: step.executedQty,
      averageFillPrice: step.averageFillPrice,
    });
    if (!transition.allowed) throw new Error(transition.reason ?? "Invalid paper order transition");
    await tx.orderIntent.update({
      where: { id: order.id },
      data: {
        status: transition.state.status,
        executedQty: transition.state.executedQty,
        averageFillPrice: transition.state.averageFillPrice,
        fee: step.status === "FILLED" ? args.fee : 0,
      },
    });
    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        fromStatus: state.status,
        toStatus: transition.state.status,
        eventType: step.eventType,
        payloadJson: JSON.stringify({
          executedQty: transition.state.executedQty,
          averageFillPrice: transition.state.averageFillPrice,
          fee: step.status === "FILLED" ? args.fee : 0,
        }),
      },
    });
    state = transition.state;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return !!error && typeof error === "object" &&
    "code" in error && (error as { code?: unknown }).code === "P2002";
}

/** تنفيذ أمر شراء ورقي — الرسوم داخل الميزانية (الإصلاح الحرج) */
async function executeBuy(
  cfgId: string,
  symbol: string,
  livePrice: number,
  reason: string,
  candleTime: number | null,
  adaptive?: { regime: string; confidence: number; expertId: string | null; entryAtrPct: number; decisionId: string },
) {
  const cfg = await db.botConfig.findUnique({ where: { id: cfgId } });
  if (!cfg || cfg.positionQty > 0 || candleTime == null || !Number.isSafeInteger(candleTime)) return null;
  const idempotencyKey = createIdempotencyKey({ botId: cfgId, symbol: symbol.toUpperCase(), side: "BUY", candleTime });
  const equityNow = cfg.balanceQuote + cfg.positionQty * livePrice;
  const exposureGate = evaluateSpotBuyGuard({
    cash: cfg.balanceQuote,
    equity: equityNow,
    requestedQuote: cfg.quoteOrderUsd,
    feeRate: cfg.feeRate,
    positionQty: cfg.positionQty,
    positionValue: cfg.positionQty * livePrice,
  });
  if (!exposureGate.allowed) {
    await logAudit("risk", "buy_exposure_rejected", exposureGate.reason ?? "Spot buy rejected by exposure guard");
    return null;
  }
  // الرياضيات المصححة: الرسوم تُدفع من داخل الميزانية — totalDebit ≤ cash مضمون رياضياً
  let rules: Awaited<ReturnType<typeof getSymbolTradingRules>>;
  try {
    rules = await getSymbolTradingRules(symbol);
  } catch (error) {
    await logAudit("execution", "exchange_filters_unavailable", String(error).slice(0, 300));
    return null;
  }
  const rawPlan = planBuy({
    cash: cfg.balanceQuote,
    orderUsd: cfg.quoteOrderUsd,
    price: livePrice,
    feeRate: cfg.feeRate,
    slippageRate: cfg.slippageRate,
    minNotional: rules.minNotional,
  });
  if (!rawPlan.ok) return null;
  const plan = applySpotRulesToBuy(rawPlan, rules, cfg.feeRate, Math.min(cfg.balanceQuote, cfg.quoteOrderUsd));
  if (!plan.ok) {
    await logAudit("execution", "buy_exchange_filter_rejected", plan.rejectReason ?? "BUY rejected by exchange filters");
    return null;
  }

  // تحديث الرصيد والمركز وسجل الصفقة داخل معاملة واحدة، مع CAS لمنع الشراء المكرر
  // عبر أكثر من عملية Node.js أو أكثر من نسخة خادم.
  let committed = false;
  try {
    committed = await db.$transaction(async (tx) => {
      if (await tx.orderIntent.findUnique({ where: { idempotencyKey } })) return false;
      if (await isKillSwitchActive(tx)) return false;
      const claimed = await tx.botConfig.updateMany({
        where: {
          id: cfgId,
          status: "RUNNING",
          positionQty: 0,
          balanceQuote: cfg.balanceQuote,
        },
        data: {
          balanceQuote: cfg.balanceQuote - plan.totalDebit,
          positionQty: plan.qty,
          avgEntry: plan.execPrice,
          totalFees: cfg.totalFees + plan.fee,
          lastSnapshotAt: Math.floor(Date.now() / 1000),
        },
      });
      if (claimed.count !== 1) return false;
      await persistPaperOrder(tx, {
        botId: cfgId, symbol, side: "BUY", candleTime: Math.floor(candleTime / 1000),
        idempotencyKey, qty: plan.qty, quote: plan.notional,
        price: plan.execPrice, fee: plan.fee,
      });
      await tx.trade.create({
        data: {
          botId: cfgId,
          symbol,
          side: "BUY",
          price: plan.execPrice,
          qty: plan.qty,
          quoteAmount: plan.notional,
          fee: plan.fee,
          pnl: null,
          pnlPct: null,
          reason,
          equityAfter: cfg.balanceQuote - plan.totalDebit + plan.qty * plan.execPrice,
          candleTime: Math.floor(candleTime / 1000),
          regime: adaptive?.regime,
          confidence: adaptive?.confidence,
          expertId: adaptive?.expertId,
          entryAtrPct: adaptive?.entryAtrPct,
          entryDecisionId: adaptive?.decisionId,
        },
      });
      return true;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) return null;
    throw error;
  }
  if (!committed) return null;
  await logAudit("engine", "paper_buy", `${symbol} qty=${plan.qty.toFixed(6)} @${plan.execPrice.toFixed(2)} fee=${plan.fee.toFixed(2)}`);
  return { qty: plan.qty, price: plan.execPrice, fee: plan.fee };
}

/** تنفيذ أمر بيع ورقي + التعلم من النتيجة (الوضع التكيفي) */
async function executeSell(
  cfgId: string,
  symbol: string,
  livePrice: number,
  reason: string,
  candleTime: number | null,
  closedSinceEntry?: { t: number; h: number; l: number }[],
) {
  const cfg = await db.botConfig.findUnique({ where: { id: cfgId } });
  if (!cfg || cfg.positionQty <= 0 || candleTime == null || !Number.isSafeInteger(candleTime)) return null;
  const idempotencyKey = createIdempotencyKey({ botId: cfgId, symbol: symbol.toUpperCase(), side: "SELL", candleTime });
  let rules;
  try {
    rules = await getSymbolTradingRules(symbol);
  } catch (error) {
    await logAudit("execution", "exchange_filters_unavailable", String(error).slice(0, 300));
    return null;
  }
  const rawPlan = planSell({
    qty: cfg.positionQty,
    price: livePrice,
    feeRate: cfg.feeRate,
    slippageRate: cfg.slippageRate,
  });
  if (!rawPlan.ok) return null;
  const plan = applySpotRulesToSell(rawPlan, rules);
  if (!plan.ok) {
    await logAudit("execution", "sell_exchange_filter_rejected", plan.rejectReason ?? "SELL rejected by exchange filters");
    return null;
  }
  const remainingQtyRaw = cfg.positionQty - plan.qty;
  const remainingQty = remainingQtyRaw <= rules.stepSize * 1e-7 ? 0 : remainingQtyRaw;
  if (remainingQty < 0 || !Number.isFinite(remainingQty)) return null;

  // اربط الإغلاق بسجل قرار الدخول الخاص بالمركز المفتوح، لا بآخر BUY في السجل.
  const openBuyTrade = await db.trade.findFirst({
    where: { botId: cfgId, side: "BUY" },
    orderBy: { createdAt: "desc" },
  });
  const allocatedEntryFee = openBuyTrade && openBuyTrade.qty > 0
    ? openBuyTrade.fee * (plan.qty / openBuyTrade.qty)
    : 0;
  const accounting = calculateRoundTripPnl({
    qty: plan.qty,
    entryPrice: cfg.avgEntry,
    entryFee: allocatedEntryFee,
    exitNetProceeds: plan.netProceeds,
  });
  const pnl = accounting.netPnl;
  const pnlPct = accounting.pnlPct;
  const newBalance = cfg.balanceQuote + plan.netProceeds;
  const positionClosed = remainingQty === 0;
  const entryDecision = openBuyTrade?.entryDecisionId
    ? await db.decisionLog.findUnique({ where: { id: openBuyTrade.entryDecisionId } })
    : null;
  const parseVector = (value: string | null | undefined): number[] | null => {
    try {
      const parsed: unknown = JSON.parse(value ?? "null");
      return Array.isArray(parsed) && parsed.length === 8 &&
        parsed.every((item) => typeof item === "number" && Number.isFinite(item))
        ? parsed as number[] : null;
    } catch { return null; }
  };
  const parseNumericRecord = (value: string | null | undefined): Record<string, number> | null => {
    try {
      const parsed: unknown = JSON.parse(value ?? "null");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const entries = Object.entries(parsed);
      return entries.every(([, item]) => typeof item === "number" && Number.isFinite(item))
        ? parsed as Record<string, number> : null;
    } catch { return null; }
  };
  const entryOlrFeatures = parseVector(entryDecision?.olrFeaturesJson);
  const entryVotes = parseNumericRecord(entryDecision?.votesJson);
  const entryWeights = parseNumericRecord(entryDecision?.weightsJson);
  const entryRegime = openBuyTrade?.regime ?? entryDecision?.regime ?? null;
  const entryExpert = openBuyTrade?.expertId ?? entryDecision?.dominantExpert ?? null;

  // MFE/MAE من الشموع المغلقة منذ الدخول
  let mfePct: number | null = null;
  let maePct: number | null = null;
  if (closedSinceEntry && closedSinceEntry.length > 0 && cfg.avgEntry > 0) {
    const ex = excursion(closedSinceEntry, 0, closedSinceEntry.length, cfg.avgEntry, "LONG");
    mfePct = Math.round(ex.mfePct * 100) / 100;
    maePct = Math.round(ex.maePct * 100) / 100;
  }

  // إغلاق المركز وتسجيل البيع وتحديث المحفظة كوحدة ذرية؛ CAS يمنع إغلاق المركز مرتين.
  let committed = false;
  try {
    committed = await db.$transaction(async (tx) => {
      if (await tx.orderIntent.findUnique({ where: { idempotencyKey } })) return false;
      if (await isKillSwitchActive(tx)) return false;
      const claimed = await tx.botConfig.updateMany({
        where: {
          id: cfgId,
          status: "RUNNING",
          positionQty: cfg.positionQty,
          avgEntry: cfg.avgEntry,
          balanceQuote: cfg.balanceQuote,
        },
        data: {
          balanceQuote: newBalance,
          positionQty: remainingQty,
          avgEntry: positionClosed ? 0 : cfg.avgEntry,
          realizedPnl: cfg.realizedPnl + pnl,
          totalFees: cfg.totalFees + plan.fee,
          lastSnapshotAt: Math.floor(Date.now() / 1000),
        },
      });
      if (claimed.count !== 1) return false;
      await persistPaperOrder(tx, {
        botId: cfgId, symbol, side: "SELL", candleTime: Math.floor(candleTime / 1000),
        idempotencyKey, qty: plan.qty, quote: plan.notional,
        price: plan.execPrice, fee: plan.fee,
      });
      await tx.trade.create({
        data: {
          botId: cfgId,
          symbol,
          side: "SELL",
          price: plan.execPrice,
          qty: plan.qty,
          quoteAmount: plan.notional,
          fee: plan.fee,
          pnl,
          pnlPct,
          reason,
          equityAfter: newBalance + remainingQty * plan.execPrice,
          candleTime: Math.floor(candleTime / 1000),
          regime: entryRegime,
          confidence: openBuyTrade?.confidence ?? entryDecision?.confidence,
          expertId: entryExpert,
          entryDecisionId: openBuyTrade?.entryDecisionId,
          mfePct,
          maePct,
          isFinalExit: positionClosed,
        },
      });
      return true;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) return null;
    throw error;
  }
  if (!committed) return null;
  await logAudit("engine", "paper_sell", `${symbol} pnl=${pnl.toFixed(2)} (${pnlPct.toFixed(2)}%)`);

  // التعلم من متجه OLR الأصلي فقط. السجلات القديمة التي لا تحتويه لا تُدرّب بميزات مخمّنة.
  if (positionClosed && cfg.mode === "adaptive" && entryDecision && entryDecision.executed &&
      entryRegime && entryOlrFeatures && entryVotes && entryWeights) {
    try {
      const samplesInRegime = await db.trade.count({
        where: { botId: cfgId, side: "SELL", isFinalExit: true, regime: entryRegime },
      });
      await learnFromClosedTrade({
        botId: cfgId,
        store: learningStore,
        entryDecision: {
          regime: entryRegime,
          features: entryOlrFeatures,
          votes: entryVotes as never,
          weights: entryWeights as never,
          olrX: entryOlrFeatures,
          dominantExpert: entryExpert as never,
        },
        direction: "LONG",
        pnlPct,
        entryAtrPct: openBuyTrade?.entryAtrPct ?? 0,
        samplesInRegime,
      });
    } catch (err) {
      await logAudit("learning", "closed_trade_update_failed", String(err).slice(0, 300));
    }
  }

  return { pnl, pnlPct, price: plan.execPrice, fee: plan.fee, remainingQty };
}

async function maybeSnapshot(cfgId: string) {
  const cfg = await db.botConfig.findUnique({ where: { id: cfgId } });
  if (!cfg) return;
  const now = Date.now();
  const lastSnapMs = cfg.lastSnapshotAt != null ? cfg.lastSnapshotAt * 1000 : 0;
  if (now - lastSnapMs < SNAPSHOT_MIN_GAP_MS) return;
  let price = cfg.avgEntry;
  try {
    price = await getPrice(cfg.symbol);
  } catch {
    return;
  }
  const equity = cfg.balanceQuote + cfg.positionQty * price;
  await db.equitySnapshot.create({ data: { botId: cfgId, equity, price } });
  await db.botConfig.update({ where: { id: cfgId }, data: { lastSnapshotAt: Math.floor(now / 1000) } });
}

/** تقييم نتائج الرفض الافتراضية — هل كان منع الصفقة صائباً؟ (تتبع الإيجابيات الكاذبة) */
async function evaluatePendingVetoes(symbol: string, interval: Interval, latestCandleTime: number) {
  const ivMs = intervalInfo(interval).ms;
  const cutoff = latestCandleTime - SHADOW_OUTCOME_DELAY * ivMs;
  const pending = await db.decisionLog.findMany({
    where: { botId: BOT_ID, action: "VETO", candleTime: { lt: Math.floor(cutoff / 1000) } },
    orderBy: { createdAt: "asc" },
    take: 10,
  });
  if (pending.length === 0) return;
  const klines = await getKlines(symbol, interval, 120);
  const closed = klines.slice(0, -1);
  for (const v of pending) {
    const flags = safeParseFlags(v.riskFlagsJson);
    if (flags.resolved) continue;
    const vetoT = v.candleTime * 1000;
    const idx = closed.findIndex((c) => c.t >= vetoT + SHADOW_OUTCOME_DELAY * ivMs - ivMs / 2);
    const evalCandle = idx >= 0 ? closed[idx] : closed[closed.length - 1];
    // نحتاج سعر الرفض: مخزن في riskFlagsJson.vetoPrice
    const vetoPrice = typeof flags.vetoPrice === "number" ? flags.vetoPrice : null;
    if (evalCandle && vetoPrice && vetoPrice > 0) {
      const outcome = ((evalCandle.c - vetoPrice) / vetoPrice) * 100;
      const wasWinner = outcome >= 1.5; // كان الرفض سيعيق ربحاً واضحاً؟
      const matchedIds = Array.isArray(flags.matchedIds) ? (flags.matchedIds as string[]) : [];
      for (const id of matchedIds) {
        const rec = await db.mistakeMemory.findUnique({ where: { id } });
        if (!rec) continue;
        await db.mistakeMemory.update({
          where: { id },
          data: {
            checks: rec.checks + 1,
            falsePositives: wasWinner ? rec.falsePositives + 1 : rec.falsePositives,
            // إذا أثبتت الأنماط أنها إيجابيات كاذبة غالباً → تُعطّل (تعلّم أن الرفض كان خاطئاً)
            active: rec.checks + 1 >= 10 && (rec.falsePositives + (wasWinner ? 1 : 0)) / (rec.checks + 1) > 0.4 ? false : rec.active,
          },
        });
      }
    }
    flags.resolved = true;
    await db.decisionLog.update({
      where: { id: v.id },
      data: { riskFlagsJson: JSON.stringify(flags) },
    });
  }
}

function safeParseFlags(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** خطوة المحاكاة: تقييم آخر شمعة مغلقة والتنفيذ بسعر السوق اللحظي */
export async function botTick(): Promise<BotTickResult> {
  // قفل التزامن: لا خطوتان متوازيتان أبداً (واجهة + مجدول خلفي)
  if (g.__spotbotTicking) {
    return toState(BOT_ID, []);
  }
  g.__spotbotTicking = true;
  try {
    const cfg = await ensureBot();
    const interval: Interval = isInterval(cfg.interval) ? cfg.interval : "1h";
    const actions: string[] = [];

    // 0) مفتاح الإيقاف الطارئ — أعلى سلطة
    if (await isKillSwitchOn()) {
      if (cfg.status === "RUNNING") {
        await db.botConfig.update({ where: { id: cfg.id }, data: { status: "STOPPED", startedAt: null } });
        await logAudit("system", "kill_switch_stop", "تم إيقاف الروبوت قسراً بواسطة مفتاح الإيقاف الطارئ");
        actions.push("مفتاح الإيقاف الطارئ مفعل — تم إيقاف الروبوت");
      }
      return toState(BOT_ID, actions);
    }

    if (cfg.status === "RUNNING") {
      const klines = await getKlines(cfg.symbol, interval, 160);
      const closed = klines.slice(0, -1);
      const lastClosed = closed[closed.length - 1];

      if (lastClosed) {
        // 1) فحص محرك المخاطر — سلطة النقض المطلقة قبل أي قرار
        let priceNow: number;
        try {
          priceNow = await getPrice(cfg.symbol);
        } catch (error) {
          // لا تستخدم سعر الدخول أو الرصيد كبديل لسعر السوق؛ ذلك قد يخفي تراجعاً حقيقياً.
          actions.push("تعذر تحديث سعر السوق — تم تجاوز هذه الدورة دون أي قرار تداول");
          await logAudit("risk", "market_price_unavailable", String(error).slice(0, 300));
          return toState(BOT_ID, actions);
        }
        const equityNow = cfg.balanceQuote + cfg.positionQty * priceNow;
        const dayStartEquity=await getDailyEquityBaseline(cfg.id,equityNow,cfg.startedAt);
        const openBuyForRisk = cfg.positionQty > 0
          ? await db.trade.findFirst({
              where: { botId: cfg.id, side: "BUY" },
              orderBy: { createdAt: "desc" },
              select: { fee: true, qty: true },
            })
          : null;
        const remainingEntryFee = openBuyForRisk && openBuyForRisk.qty > 0
          ? openBuyForRisk.fee * (cfg.positionQty / openBuyForRisk.qty)
          : 0;
        const validEntryPrice = Number.isFinite(cfg.avgEntry) && cfg.avgEntry > 0;
        const positionCostBasis = cfg.positionQty > 0 && validEntryPrice
          ? cfg.positionQty * cfg.avgEntry + remainingEntryFee
          : cfg.positionQty > 0 ? Number.NaN : 0;
        const positionUnrealizedPnl = cfg.positionQty > 0 && validEntryPrice
          ? cfg.positionQty * (priceNow - cfg.avgEntry) - remainingEntryFee
          : cfg.positionQty > 0 ? Number.NaN : 0;
        const risk = await assessRisk({
          botId: cfg.id,
          interval,
          lastClosedCandleTime: lastClosed.t,
          initialCapital: cfg.initialCapital,
          balanceQuote: cfg.balanceQuote,
          positionQty: cfg.positionQty,
          equity: equityNow,
          dailyPnlToday: equityNow - dayStartEquity,
          dailyStartEquity: dayStartEquity,
          peakEquity: await peakEquity(cfg.id, equityNow),
          positionUnrealizedPnl,
          positionCostBasis,
        });

        const forcedExitRequired = risk.positionLossBreached || risk.dailyLossBreached || risk.drawdownBreached;
        if (forcedExitRequired && cfg.positionQty > 0 && !risk.killSwitch && !risk.balanceInvalid) {
          const exitKey = createIdempotencyKey({
            botId: cfg.id, symbol: cfg.symbol.toUpperCase(), side: "SELL", candleTime: lastClosed.t,
          });
          const priorExit = await db.orderIntent.findUnique({ where: { idempotencyKey: exitKey } });
          if (!priorExit) {
            const sinceEntry = closed.filter((c) => c.t > (cfg.lastCandleTime ?? 0) * 1000);
            const exitReason = risk.positionLossBreached
              ? "وقف خسارة المركز: تجاوز الحد الصافي 3%"
              : "خروج وقائي: تجاوز حد الخسارة اليومية أو التراجع";
            const forcedExit = await executeSell(cfg.id, cfg.symbol, priceNow, exitReason, lastClosed.t, sinceEntry);
            if (!forcedExit) {
              await db.botConfig.update({
                where: { id: cfg.id },
                data: { status: "STOPPED", startedAt: null },
              });
              await logAudit("risk", "forced_exit_failed", risk.detailsAr.join(" | "));
              actions.push("تعذر تنفيذ الخروج الوقائي؛ أوقف الروبوت لمنع أي دخول جديد");
              return toState(BOT_ID, actions);
            }
            await db.botConfig.update({
              where: { id: cfg.id },
              data: { lastCandleTime: Math.floor(lastClosed.t / 1000) },
            });
            actions.push(`خروج وقائي بسعر ${forcedExit.price.toFixed(2)}$؛ المتبقي ${forcedExit.remainingQty.toFixed(8)}`);
            if (forcedExit.remainingQty === 0 && (risk.dailyLossBreached || risk.drawdownBreached)) {
              await db.botConfig.update({
                where: { id: cfg.id },
                data: { status: "STOPPED", startedAt: null },
              });
              await logAudit("risk", "auto_suspend_after_liquidation", risk.detailsAr.join(" | "));
            }
            await maybeSnapshot(cfg.id);
            return toState(BOT_ID, actions);
          }
          // One SELL intent per symbol/side/closed candle. Retry residual quantity on the next candle.
          await db.botConfig.update({
            where: { id: cfg.id },
            data: { lastCandleTime: Math.floor(lastClosed.t / 1000) },
          });
          actions.push("تم تسجيل خروج وقائي لهذه الشمعة؛ ستتم مراجعة الكمية المتبقية مع الشمعة التالية");
          return toState(BOT_ID, actions);
        }

        if (anyCriticalFlag(risk)) {
          await db.botConfig.update({ where: { id: cfg.id }, data: { status: "STOPPED", startedAt: null } });
          await logAudit("risk", "auto_suspend", risk.detailsAr.join(" | "));
          actions.push(`تعليق وقائي من محرك المخاطر: ${risk.detailsAr[0] ?? "تجاوز حدود المخاطر"}`);
          return toState(BOT_ID, actions);
        }

        if (cfg.lastCandleTime !== Math.floor(lastClosed.t / 1000)) {
          const params = {
            ...defaultParams(getStrategy(cfg.strategyId)),
            ...safeParseParams(cfg.paramsJson),
          };

          if (cfg.mode === "adaptive") {
            // ---------- الوضع التكيفي: خبراء + ثقة + ذاكرة أخطاء ----------
            const decision = await decideAdaptive({
              botId: cfg.id,
              closed,
              gateBase: cfg.gateBase,
              inPosition: cfg.positionQty > 0,
              rollingWinRate: await rollingWinRate(cfg.id),
              store: learningStore,
            });

            // أنشئ سجل القرار أولاً حتى يرتبط به أمر الدخول بشكل صريح وقابل للتدقيق.
            const decisionLog = await db.decisionLog.create({
              data: {
                botId: cfg.id,
                symbol: cfg.symbol,
                candleTime: Math.floor(lastClosed.t / 1000),
                mode: "adaptive",
                regime: decision.regime,
                featuresJson: JSON.stringify(decision.features),
                olrFeaturesJson: JSON.stringify(decision.olrFeatures),
                votesJson: JSON.stringify(decision.votes),
                weightsJson: JSON.stringify(decision.weights),
                dominantExpert: decision.dominantExpert,
                ensembleScore: decision.ensembleScore,
                confidence: decision.confidence,
                olrP: decision.olrP,
                action: decision.action,
                vetoReason: decision.vetoReason,
                riskFlagsJson: JSON.stringify({
                  vetoPrice: decision.action === "VETO" ? closed[closed.length - 1].c : null,
                  matchedIds: decision.matchedMistakeIds,
                  resolved: false,
                }),
                executed: false,
              },
            });

            let executed = false;
            if (decision.action === "BUY" && cfg.positionQty === 0) {
              const livePrice = await getPrice(cfg.symbol);
              const atrPct = decision.features.atrPct ?? 0;
              const done = await executeBuy(cfg.id, cfg.symbol, livePrice, `دخول تكيفي: ${decision.regimeLabelAr}`, lastClosed.t, {
                regime: decision.regime,
                confidence: decision.confidence,
                expertId: decision.dominantExpert,
                entryAtrPct: atrPct,
                decisionId: decisionLog.id,
              });
              executed = done != null;
              actions.push(done ? `دخول تكيفي بسعر ${livePrice.toFixed(2)}$ (ثقة ${(decision.confidence * 100).toFixed(0)}%)` : "إشارة شراء تكيفية (رصيد غير كافٍ)");
            } else if (decision.action === "SELL" && cfg.positionQty > 0) {
              const livePrice = await getPrice(cfg.symbol);
              const sinceEntry = closed.filter((c) => c.t > (cfg.lastCandleTime ?? 0) * 1000);
              const done = await executeSell(cfg.id, cfg.symbol, livePrice, "إشارة خروج: انقلاب إجماع الخبراء", lastClosed.t, sinceEntry);
              executed = done != null;
              actions.push(done ? `خروج تكيفي بسعر ${livePrice.toFixed(2)}$ (نتيجة ${done?.pnlPct.toFixed(2)}%)` : "إشارة بيع (لا مركز)");
            } else if (decision.action === "VETO") {
              actions.push(`رفض وقائي من ذاكرة الأخطاء: ${decision.vetoReason ?? ""}`);
            }
            await db.decisionLog.update({ where: { id: decisionLog.id }, data: { executed } });
          } else {
            // ---------- الوضع الكلاسيكي: الاستراتيجية المنفردة ----------
            const strategy = getStrategy(cfg.strategyId);
            const res = strategy.compute(closed, params);
            const sig = res.signals[res.signals.length - 1] ?? null;

            if (sig === "BUY" && cfg.positionQty === 0) {
              const livePrice = await getPrice(cfg.symbol);
              const done = await executeBuy(cfg.id, cfg.symbol, livePrice, strategy.buyReasonAr, lastClosed.t);
              actions.push(done ? `تنفيذ شراء بسعر السوق ${livePrice.toFixed(2)}$` : "إشارة شراء (رصيد غير كافٍ)");
            } else if (sig === "SELL" && cfg.positionQty > 0) {
              const livePrice = await getPrice(cfg.symbol);
              const sinceEntry = closed.filter((c) => c.t > (cfg.lastCandleTime ?? 0) * 1000);
              const done = await executeSell(cfg.id, cfg.symbol, livePrice, strategy.sellReasonAr, lastClosed.t, sinceEntry);
              actions.push(done ? `تنفيذ بيع بسعر السوق ${livePrice.toFixed(2)}$ (نتيجة ${done?.pnlPct.toFixed(2)}%)` : "إشارة بيع (لا يوجد مركز)");
            }
          }

          await db.botConfig.update({ where: { id: cfg.id }, data: { lastCandleTime: Math.floor(lastClosed.t / 1000) } });

          // تقييم نتائج الرفض الافتراضية القديمة (تتبع الإيجابيات الكاذبة)
          await evaluatePendingVetoes(cfg.symbol, interval, lastClosed.t).catch(() => undefined);
        }
      }
      await maybeSnapshot(cfg.id);
    }

    return toState(BOT_ID, actions);
  } finally {
    g.__spotbotTicking = false;
  }
}

export async function getBotState(): Promise<BotTickResult> {
  return toState(BOT_ID, []);
}

export async function startBot(): Promise<BotTickResult> {
  const cfg = await ensureBot();
  const interval: Interval = isInterval(cfg.interval) ? cfg.interval : "1h";
  if (await isKillSwitchOn()) {
    return toState(BOT_ID, ["مرفوض: مفتاح الإيقاف الطارئ مفعل — ألغِ التفعيل أولاً"]);
  }
  if (cfg.status !== "RUNNING") {
    let lastCandleTime: number | null = null;
    try {
      const klines = await getKlines(cfg.symbol, interval, 10);
      const closed = klines.slice(0, -1);
      const lastT = closed[closed.length - 1]?.t;
      lastCandleTime = lastT != null ? Math.floor(lastT / 1000) : null;
    } catch {
      // نتجاهل ونعتمد القيمة المخزنة
    }
    await db.botConfig.update({
      where: { id: cfg.id },
      data: { status: "RUNNING", startedAt: new Date(), lastCandleTime },
    });
    await logAudit("api", "bot_start", `${cfg.symbol} mode=${cfg.mode}`);
    await maybeSnapshot(cfg.id);
  }
  return toState(BOT_ID, ["تم تشغيل الروبوت"]);
}

export async function stopBot(): Promise<BotTickResult> {
  const cfg = await ensureBot();
  if (cfg.status !== "STOPPED") {
    await db.botConfig.update({
      where: { id: cfg.id },
      data: { status: "STOPPED", startedAt: null },
    });
    await logAudit("api", "bot_stop", cfg.symbol);
  }
  return toState(BOT_ID, ["تم إيقاف الروبوت"]);
}

export interface BotConfigUpdate {
  symbol?: string;
  interval?: string;
  strategyId?: string;
  mode?: "strategy" | "adaptive";
  gateBase?: number;
  params?: Record<string, number>;
  quoteOrderUsd?: number;
  initialCapital?: number;
}

export async function updateBotConfig(update: BotConfigUpdate): Promise<BotTickResult> {
  const cfg = await ensureBot();
  if (cfg.status === "RUNNING") {
    throw new Error("أوقف الروبوت أولاً قبل تعديل الإعدادات");
  }
  const data: Record<string, unknown> = {};
  if (update.symbol) data.symbol = update.symbol.toUpperCase();
  if (update.interval && isInterval(update.interval)) data.interval = update.interval;
  if (update.strategyId) data.strategyId = update.strategyId;
  if (update.mode) data.mode = update.mode;
  if (update.gateBase != null) data.gateBase = update.gateBase;
  if (update.params) data.paramsJson = JSON.stringify(update.params);
  if (update.quoteOrderUsd != null) data.quoteOrderUsd = update.quoteOrderUsd;
  if (update.initialCapital != null) {
    data.initialCapital = update.initialCapital;
    data.balanceQuote = update.initialCapital;
    data.positionQty = 0;
    data.avgEntry = 0;
    data.realizedPnl = 0;
    data.totalFees = 0;
  }
  if (Object.keys(data).length > 0) {
    await db.botConfig.update({ where: { id: cfg.id }, data });
    await logAudit("api", "bot_config", JSON.stringify(Object.keys(data)));
  }
  return toState(BOT_ID, ["تم حفظ الإعدادات"]);
}

export async function resetBot(initialCapital?: number): Promise<BotTickResult> {
  const cfg = await ensureBot();
  const capital = initialCapital && initialCapital >= 100 ? initialCapital : cfg.initialCapital;
  await db.botConfig.update({
    where: { id: cfg.id },
    data: {
      status: "STOPPED",
      balanceQuote: capital,
      positionQty: 0,
      avgEntry: 0,
      realizedPnl: 0,
      totalFees: 0,
      initialCapital: capital,
      lastCandleTime: null,
      lastSnapshotAt: null,
      startedAt: null,
    },
  });
  await db.trade.deleteMany({ where: { botId: cfg.id } });
  await db.equitySnapshot.deleteMany({ where: { botId: cfg.id } });
  // ملاحظة: حالة التعلم (الأوزان، النموذج، ذاكرة الأخطاء) تبقى محفوظة عمداً —
  // إنها معرفة تراكمية لا تنتمي لدورة تداول واحدة (متطلب الاستمرارية).
  await logAudit("api", "bot_reset", `capital=${capital}`);
  return toState(BOT_ID, ["تمت إعادة التعيين (حالة التعلم محفوظة عمداً)"]);
}

/** تصدير داخلي للاستخدام في حساب R-multiple عند التعلم (قيمة ATR للدخول تُقرأ من صفقة الشراء) */
export { rMultiple };
