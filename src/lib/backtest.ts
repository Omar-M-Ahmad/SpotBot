// ===== محرك الاختبار الرجعي v2 — تنفيذ واقعي بدون تحيز مستقبلي =====
// الإصلاحات الجوهرية (حسب المتطلبات):
// 1) إلغاء التحيز المستقبلي: إشارة الشمعة المغلقة i تُنفَّذ على افتتاح الشمعة i+1.
// 2) الرسوم داخل الميزانية دائماً (نفس رياضيات الأوامر المستخدمة في المحاكاة الحية).
// 3) تتبع MFE/MAE و R-multiple لكل صفقة.
// 4) وضع تكيفي اختياري (خبراء + تعلم) في بيئة معزولة لا تلمس حالة التعلم الحية.
// كل الأرقام محسوبة فعلياً — بدون تجميل أو أرقام مصطنعة.

import { getKlines, intervalInfo } from "./market";
import { atr } from "./indicators";
import { defaultParams, getStrategy } from "./strategies";
import { planBuy, planSell, rMultiple, excursion, calculateRoundTripPnl } from "./trading/orderMath";
import { getHistoricalCandles } from "./trading/marketHistory";
import { createMemoryLearningStore } from "./trading/learning/store";
import { decideAdaptive, learnFromClosedTrade, ENSEMBLE_THRESHOLD } from "./trading/learning/pipeline";
import type {
  BacktestInput,
  BacktestMetrics,
  BacktestResult,
  Candle,
  ChartMarker,
  EquityPoint,
  TradeRecord,
} from "./types";

const MAX_EQUITY_POINTS = 360;
const SHADOW_OUTCOME_DELAY = 8;

interface VetoShadow {
  vetoIdx: number;
  vetoPrice: number;
  matchedIds: string[];
}

interface SimPosition {
  qty: number;
  avgEntry: number;
  entryFee: number;
  entryExecIdx: number;
  entryDecision: {
    regime: string;
    votes: Record<string, number>;
    weights: Record<string, number>;
    olrX: number[];
    dominantExpert: string | null;
  } | null;
  regime: string | null;
  entryAtrPct: number;
}

export async function runBacktest(input: BacktestInput): Promise<BacktestResult> {
  const symbol = input.symbol.toUpperCase();
  const interval = input.interval;
  const initialCapital = input.initialCapital ?? 10_000;
  const quoteOrderUsd = input.quoteOrderUsd ?? 2_000;
  const feeRate = input.feeRate ?? 0.001;
  const slippageRate = input.slippageRate ?? 0.0005;
  const useAdaptive = input.useAdaptive === true;

  if (!Number.isFinite(initialCapital) || initialCapital <= 0 ||
      !Number.isFinite(quoteOrderUsd) || quoteOrderUsd <= 0 ||
      !Number.isFinite(feeRate) || feeRate < 0 || feeRate >= 1 ||
      !Number.isFinite(slippageRate) || slippageRate < 0 || slippageRate >= 1) {
    throw new RangeError("إعدادات رأس المال أو الرسوم أو الانزلاق غير صالحة للاختبار الرجعي");
  }

  const strategy = getStrategy(input.strategyId);
  const params: Record<string, number> = { ...defaultParams(strategy), ...(input.params ?? {}) };

  // البيانات: أكثر من 1000 شمعة → خدمة التاريخ الموسع (ترقيم + تحقق + تخزين)
  const requested = Math.min(Math.max(input.limit ?? 1000, 100), 20_000);
  let candles: Candle[];
  let quality: BacktestResult["quality"] = undefined;
  if (requested > 1000) {
    const hist = await getHistoricalCandles(symbol, interval, requested);
    candles = hist.candles;
    quality = hist.quality;
  } else {
    const fetched = await getKlines(symbol, interval, requested);
    candles = fetched.slice(0, -1); // استبعاد الشمعة قيد التكوين
  }
  if (candles.length < 100) {
    throw new Error("عدد الشموع غير كافٍ لإجراء اختبار موثوق");
  }

  const atrSeries = atr(candles, 14);

  // إشارات الاستراتيجية الكلاسيكية (تحسب على الشموع المغلقة فقط)
  const classicResult = useAdaptive ? null : strategy.compute(candles, params);
  const classicSignals: (string | null)[] = classicResult?.signals ?? [];
  const overlays = classicResult?.overlays ?? [];

  // بيئة تعلم معزولة تماماً عن الحالة الحية
  const store = createMemoryLearningStore();
  const BOT_ID = "research";

  let cash = initialCapital;
  const sim = { pos: null as SimPosition | null };
  let peak = initialCapital;
  let maxDrawdown = 0;
  let prevEquity = initialCapital;

  const equitySeries: EquityPoint[] = [];
  const trades: TradeRecord[] = [];
  const markers: ChartMarker[] = [];
  const vetoedSignals: NonNullable<BacktestResult["vetoedSignals"]> = [];
  const vetoShadows: VetoShadow[] = [];

  let grossWin = 0;
  let grossLoss = 0;
  let wins = 0;
  let losses = 0;
  let bestPct = -Infinity;
  let worstPct = Infinity;
  let holdSum = 0;
  let inMarketCandles = 0;
  let retSum = 0;
  let retSqSum = 0;
  let downsideSqSum = 0;
  let retCount = 0;
  let totalFees = 0;
  let rSum = 0;
  let rCount = 0;
  let mfeSum = 0;
  let maeSum = 0;
  const outcomes: number[] = []; // 1 ربح / 0 خسارة — لآخر 20 صفقة
  const regimeTradeCounts = new Map<string, number>();

  // الإشارة المعلقة: تُحسب من شمعة مغلقة وتُنفَّذ على افتتاح الشمعة التالية
  let pendingAction: "BUY" | "SELL" | null = null;
  let pendingAdaptive: { decision: Awaited<ReturnType<typeof decideAdaptive>> } | null = null;

  const rollingWinRate = (): number => {
    const last = outcomes.slice(-20);
    return last.length > 0 ? last.reduce((a, b) => a + b, 0) / last.length : 0.55;
  };

  const execBuy = (i: number, decision: Awaited<ReturnType<typeof decideAdaptive>> | null): void => {
    const c = candles[i];
    const plan = planBuy({ cash, orderUsd: quoteOrderUsd, price: c.o, feeRate, slippageRate });
    if (!plan.ok) return;
    cash -= plan.totalDebit;
    totalFees += plan.fee;
    const atrNow = atrSeries[i];
    sim.pos = {
      qty: plan.qty,
      avgEntry: plan.execPrice,
      entryFee: plan.fee,
      entryExecIdx: i,
      entryDecision: decision
        ? {
            regime: decision.regime,
            votes: decision.votes,
            weights: decision.weights,
            olrX: [...decision.olrFeatures],
            dominantExpert: decision.dominantExpert,
          }
        : null,
      regime: decision?.regime ?? null,
      entryAtrPct: atrNow != null && c.c > 0 ? (atrNow / c.c) * 100 : 0,
    };
    trades.push({
      t: c.t,
      side: "BUY",
      price: plan.execPrice,
      qty: plan.qty,
      quoteAmount: plan.notional,
      fee: plan.fee,
      pnl: null,
      pnlPct: null,
      equityAfter: cash + plan.qty * c.c,
      reason: decision ? `دخول تكيفي: ${decision.regimeLabelAr}` : strategy.buyReasonAr,
      candleTime: c.t,
    });
    markers.push({ t: c.t, side: "BUY", price: c.l });
  };

  const execSell = async (i: number): Promise<void> => {
    if (!sim.pos) return;
    const c = candles[i];
    const plan = planSell({ qty: sim.pos.qty, price: c.o, feeRate, slippageRate });
    const accounting = calculateRoundTripPnl({
      qty: sim.pos.qty,
      entryPrice: sim.pos.avgEntry,
      entryFee: sim.pos.entryFee,
      exitNetProceeds: plan.netProceeds,
    });
    const pnl = accounting.netPnl;
    const pnlPct = accounting.pnlPct;
    cash += plan.netProceeds;
    totalFees += plan.fee;
    const ex = excursion(candles, sim.pos.entryExecIdx, i + 1, sim.pos.avgEntry, "LONG");
    mfeSum += ex.mfePct;
    maeSum += ex.maePct;
    const r = rMultiple(pnlPct, sim.pos.entryAtrPct);
    rSum += r;
    rCount += 1;
    trades.push({
      t: c.t,
      side: "SELL",
      price: plan.execPrice,
      qty: sim.pos.qty,
      quoteAmount: plan.notional,
      fee: plan.fee,
      pnl,
      pnlPct,
      equityAfter: cash,
      reason: sim.pos.entryDecision
        ? `خروج تكيفي (نمط الدخول: ${sim.pos.regime ?? "—"})`
        : strategy.sellReasonAr,
      candleTime: c.t,
    });
    markers.push({ t: c.t, side: "SELL", price: c.h });
    if (pnl >= 0) {
      wins++;
      grossWin += pnl;
    } else {
      losses++;
      grossLoss += -pnl;
    }
    outcomes.push(pnl >= 0 ? 1 : 0);
    if (pnlPct > bestPct) bestPct = pnlPct;
    if (pnlPct < worstPct) worstPct = pnlPct;
    holdSum += i - sim.pos.entryExecIdx;

    // التعلم المعزول: تحديث الأوزان والنموذج من سياق الدخول الموثق
    if (sim.pos.entryDecision && useAdaptive) {
      const regime = sim.pos.entryDecision.regime;
      const samplesInRegime = (regimeTradeCounts.get(regime) ?? 0) + 1;
      regimeTradeCounts.set(regime, samplesInRegime);
      await learnFromClosedTrade({
        botId: BOT_ID,
        store,
        entryDecision: {
          regime,
          features: [...sim.pos.entryDecision.olrX],
          votes: sim.pos.entryDecision.votes as never,
          weights: sim.pos.entryDecision.weights as never,
          olrX: [...sim.pos.entryDecision.olrX],
          dominantExpert: sim.pos.entryDecision.dominantExpert as never,
        },
        direction: "LONG",
        pnlPct,
        entryAtrPct: sim.pos.entryAtrPct,
        samplesInRegime,
      });
    }

    sim.pos = null;
  };

  for (let i = 0; i < candles.length; i++) {
    // 0) تنفيذ الإشارة المعلقة على افتتاح الشمعة الحالية (إزالة التحيز المستقبلي)
    if (pendingAction === "BUY" && !sim.pos) {
      execBuy(i, pendingAdaptive?.decision ?? null);
    } else if (pendingAction === "SELL" && sim.pos) {
      await execSell(i);
    }
    pendingAction = null;
    pendingAdaptive = null;

    // 1) تقييم الشمعة المغلقة الحالية — الإشارة تنتظر افتتاح الشمعة التالية
    if (useAdaptive) {
      const prefix = candles.slice(0, i + 1);
      if (prefix.length >= 60) {
        const decision = await decideAdaptive({
          botId: BOT_ID,
          closed: prefix,
          gateBase: 0.55,
          inPosition: sim.pos != null,
          rollingWinRate: rollingWinRate(),
          store,
        });
        if (decision.action === "BUY") {
          pendingAction = "BUY";
          pendingAdaptive = { decision };
        } else if (decision.action === "SELL") {
          pendingAction = "SELL";
        } else if (decision.action === "VETO") {
          vetoShadows.push({
            vetoIdx: i,
            vetoPrice: candles[i].c,
            matchedIds: [...decision.matchedMistakeIds],
          });
        }
      }
    } else {
      const sig = classicSignals[i];
      if (sig === "BUY") pendingAction = "BUY";
      else if (sig === "SELL") pendingAction = "SELL";
    }

    // 2) تقييم نتائج الرفض الافتراضية (شفافية: هل كان الرفض صائباً فعلاً؟)
    for (let vi = vetoShadows.length - 1; vi >= 0; vi--) {
      const vs = vetoShadows[vi];
      if (i >= vs.vetoIdx + SHADOW_OUTCOME_DELAY) {
        const outcomePct = ((candles[i].c - vs.vetoPrice) / vs.vetoPrice) * 100;
        vetoedSignals.push({
          t: candles[vs.vetoIdx].t,
          price: vs.vetoPrice,
          outcomePct8: Math.round(outcomePct * 100) / 100,
        });
        if (vs.matchedIds.length > 0) {
          const wasWinner = outcomePct >= 1.5;
          const records = await store.loadMistakes(BOT_ID);
          const byId = new Map(records.map((record) => [record.id ?? "", record]));
          for (const id of vs.matchedIds) {
            const record = byId.get(id);
            if (!record) continue;
            const checks = record.checks + 1;
            const falsePositives = record.falsePositives + (wasWinner ? 1 : 0);
            await store.updateMistake(BOT_ID, id, {
              checks,
              falsePositives,
              active: checks >= 10 && falsePositives / checks > 0.4 ? false : record.active,
            });
          }
        }
        vetoShadows.splice(vi, 1);
      }
    }

    // 3) حقوق الملكية والإحصاءات
    const equity = cash + (sim.pos ? sim.pos.qty * candles[i].c : 0);
    equitySeries.push({ t: candles[i].t, equity, price: candles[i].c });
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (sim.pos) inMarketCandles++;
    const r = prevEquity > 0 ? equity / prevEquity - 1 : 0;
    retSum += r;
    retSqSum += r * r;
    if (r < 0) downsideSqSum += r * r;
    retCount++;
    prevEquity = equity;
  }

  // إغلاق المركز المفتوح في نهاية البيانات بسعر الإغلاق الأخير (شفافية التقييم)
  if (sim.pos) {
    const lastIdx = candles.length - 1;
    const c = candles[lastIdx];
    const plan = planSell({ qty: sim.pos.qty, price: c.c, feeRate, slippageRate });
    const accounting = calculateRoundTripPnl({
      qty: sim.pos.qty,
      entryPrice: sim.pos.avgEntry,
      entryFee: sim.pos.entryFee,
      exitNetProceeds: plan.netProceeds,
    });
    const pnl = accounting.netPnl;
    const pnlPct = accounting.pnlPct;
    cash += plan.netProceeds;
    totalFees += plan.fee;
    trades.push({
      t: c.t,
      side: "SELL",
      price: plan.execPrice,
      qty: sim.pos.qty,
      quoteAmount: plan.notional,
      fee: plan.fee,
      pnl,
      pnlPct,
      equityAfter: cash,
      reason: "إغلاق إجباري نهاية البيانات (مركز مفتوح)",
      candleTime: c.t,
    });
    if (pnl >= 0) {
      wins++;
      grossWin += pnl;
    } else {
      losses++;
      grossLoss += -pnl;
    }
    outcomes.push(pnl >= 0 ? 1 : 0);
    if (pnlPct > bestPct) bestPct = pnlPct;
    if (pnlPct < worstPct) worstPct = pnlPct;
    holdSum += lastIdx - sim.pos.entryExecIdx;
    const finalExcursion = excursion(candles, sim.pos.entryExecIdx, candles.length, sim.pos.avgEntry, "LONG");
    mfeSum += finalExcursion.mfePct;
    maeSum += finalExcursion.maePct;
    const r = rMultiple(pnlPct, sim.pos.entryAtrPct);
    rSum += r;
    rCount += 1;
    if (sim.pos.entryDecision && useAdaptive) {
      const regime = sim.pos.entryDecision.regime;
      const samplesInRegime = (regimeTradeCounts.get(regime) ?? 0) + 1;
      regimeTradeCounts.set(regime, samplesInRegime);
      await learnFromClosedTrade({
        botId: BOT_ID,
        store,
        entryDecision: {
          regime,
          features: [...sim.pos.entryDecision.olrX],
          votes: sim.pos.entryDecision.votes as never,
          weights: sim.pos.entryDecision.weights as never,
          olrX: [...sim.pos.entryDecision.olrX],
          dominantExpert: sim.pos.entryDecision.dominantExpert as never,
        },
        direction: "LONG",
        pnlPct,
        entryAtrPct: sim.pos.entryAtrPct,
        samplesInRegime,
      });
    }
    const lastEquityPoint = equitySeries[equitySeries.length - 1];
    if (lastEquityPoint) lastEquityPoint.equity = cash;
    sim.pos = null;
  }

  const finalEquity = cash;
  if (peak > 0) maxDrawdown = Math.max(maxDrawdown, ((peak - finalEquity) / peak) * 100);
  const netProfit = finalEquity - initialCapital;
  const returnPct = (netProfit / initialCapital) * 100;
  const firstClose = candles[0].c;
  const lastClose = candles[candles.length - 1].c;
  const buyHoldReturnPct = ((lastClose - firstClose) / firstClose) * 100;

  const totalTrades = trades.filter((t) => t.side === "SELL").length;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const profitFactor =
    totalTrades > 0 ? (grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 999 : null) : null;

  const meanReturn = retCount > 0 ? retSum / retCount : 0;
  const variance = retCount > 0 ? retSqSum / retCount - meanReturn * meanReturn : 0;
  const stdReturn = Math.sqrt(Math.max(variance, 0));
  const downsideStd = retCount > 0 ? Math.sqrt(downsideSqSum / retCount) : 0;
  const perYear = intervalInfo(interval).perYear;
  const sharpe = stdReturn > 0 ? (meanReturn / stdReturn) * Math.sqrt(perYear) : null;
  const sortino = downsideStd > 0 ? (meanReturn / downsideStd) * Math.sqrt(perYear) : null;

  const avgWinPct =
    wins > 0
      ? trades.filter((t) => t.side === "SELL" && (t.pnlPct ?? 0) >= 0).reduce((a, t) => a + (t.pnlPct ?? 0), 0) / wins
      : 0;
  const avgLossPct =
    losses > 0
      ? trades.filter((t) => t.side === "SELL" && (t.pnlPct ?? 0) < 0).reduce((a, t) => a + (t.pnlPct ?? 0), 0) / losses
      : 0;
  const expectancyPct = (winRate / 100) * avgWinPct + (1 - winRate / 100) * avgLossPct;

  const step = Math.max(1, Math.ceil(equitySeries.length / MAX_EQUITY_POINTS));
  const equityCurve = equitySeries.filter((_, i) => i % step === 0 || i === equitySeries.length - 1);

  const metrics: BacktestMetrics = {
    initialCapital,
    finalEquity,
    netProfit,
    returnPct,
    buyHoldReturnPct,
    trades: totalTrades,
    wins,
    losses,
    winRate,
    profitFactor,
    maxDrawdownPct: maxDrawdown,
    sharpe,
    avgWinPct,
    avgLossPct,
    expectancyPct,
    bestTradePct: totalTrades > 0 && bestPct !== -Infinity ? bestPct : null,
    worstTradePct: totalTrades > 0 && worstPct !== Infinity ? worstPct : null,
    totalFees,
    exposurePct: (inMarketCandles / candles.length) * 100,
    avgHoldCandles: totalTrades > 0 ? holdSum / totalTrades : 0,
    returnVsBuyHold: returnPct - buyHoldReturnPct,
    sortino,
    avgMfePct: rCount > 0 ? mfeSum / rCount : undefined,
    avgMaePct: rCount > 0 ? maeSum / rCount : undefined,
    avgRMultiple: rCount > 0 ? rSum / rCount : undefined,
  };

  void ENSEMBLE_THRESHOLD;

  return {
    symbol,
    interval,
    strategyId: useAdaptive ? "adaptive_ensemble" : strategy.id,
    strategyNameAr: useAdaptive ? "المجمع التكيفي (خبراء + تعلم)" : strategy.nameAr,
    params,
    from: candles[0].t,
    to: candles[candles.length - 1].t,
    candlesUsed: candles.length,
    metrics,
    equityCurve,
    trades,
    overlays,
    candles,
    markers,
    executionModelAr: "تنفيذ على افتتاح الشمعة التالية للإشارة (بدون تحيز مستقبلي) + رسوم داخل الميزانية",
    quality,
    vetoedSignals: vetoedSignals.length > 0 ? vetoedSignals : undefined,
  };
}
