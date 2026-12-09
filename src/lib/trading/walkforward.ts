// ===== محرك الأبحاث: تحليل Walk-Forward بمنهجية زمنية صارمة =====
// يمنع صرامة: التحيز المستقبلي، تسرب البيانات، والاختيار على نفس عينة الاختبار.
// المنهجية: تقسيم زمني — التدريب على الماضي فقط، والتقييم خارج العينة (OOS) على المستقبل.

import { getHistoricalCandles } from "./marketHistory";
import { intervalInfo } from "../market";
import { planBuy, planSell, calculateRoundTripPnl } from "./orderMath";
import { atr } from "../indicators";
import { defaultParams, getStrategy } from "../strategies";
import { db } from "@/lib/db";
import type { Candle, Interval, TradeRecord } from "../types";

export interface WalkForwardInput {
  symbol: string;
  interval: Interval;
  strategyId: string;
  totalCandles?: number;
  folds?: number;
  initialCapital?: number;
  quoteOrderUsd?: number;
  feeRate?: number;
  slippageRate?: number;
}

export interface FoldResult {
  fold: number;
  trainFrom: number;
  trainTo: number;
  testFrom: number;
  testTo: number;
  bestParams: Record<string, number>;
  trainScore: number;
  train: { returnPct: number; maxDrawdownPct: number; trades: number; sharpe: number | null };
  oos: {
    returnPct: number;
    maxDrawdownPct: number;
    trades: number;
    winRate: number;
    profitFactor: number | null;
    sharpe: number | null;
    totalFees: number;
    benchmarkPct: number;
  };
}

export interface WalkForwardAggregate {
  folds: number;
  oosMeanReturnPct: number;
  oosMeanDrawdownPct: number;
  positiveFolds: number;
  consistencyPct: number;
  combinedOOSReturnPct: number;
  worstFoldReturnPct: number;
  worstFoldDrawdownPct: number;
  totalOosTrades: number;
  noteAr: string;
}

export interface WalkForwardResult {
  symbol: string;
  interval: Interval;
  strategyId: string;
  strategyNameAr: string;
  foldsResults: FoldResult[];
  aggregate: WalkForwardAggregate;
  candlesUsed: number;
  dataQuality: { missingCandles: number; duplicatesRemoved: number; invalidRemoved: number };
}

/** شبكة معاملات صغيرة ومنضبطة (3 نقاط لكل معامل، بسقف 24 توليفة موزعة على الشبكة الكاملة). */
export function buildParamGrid(strategyId: string): Record<string, number>[] {
  const strategy = getStrategy(strategyId);
  const base = defaultParams(strategy);
  const perParam: Record<string, number[]> = {};
  for (const def of strategy.params) {
    const v = base[def.key];
    const lo = Math.max(def.min, Math.round((v * 0.7) / def.step) * def.step);
    const hi = Math.min(def.max, Math.round((v * 1.4) / def.step) * def.step);
    const uniq = [...new Set([lo, v, hi])].filter((x) => x >= def.min && x <= def.max);
    perParam[def.key] = uniq;
  }
  const keys = Object.keys(perParam);
  let combos: Record<string, number>[] = [{}];
  for (const k of keys) {
    const next: Record<string, number>[] = [];
    for (const combo of combos) {
      for (const v of perParam[k]) next.push({ ...combo, [k]: v });
    }
    combos = next;
  }
  if (combos.length <= 24) return combos;
  return Array.from({ length: 24 }, (_, i) => combos[Math.round(i * (combos.length - 1) / 23)]);
}

/** درجة قوية: عائد معدلاً بالتراجع مع عقوبة قلة الصفقات (لا تحسين على العائد وحده) */
function robustScore(returnPct: number, maxDDPct: number, trades: number): number {
  return returnPct - 0.5 * maxDDPct + (trades >= 5 ? 0 : -10);
}

/** محاكي مدمج بنفس نموذج التنفيذ v2: إشارة الشمعة i → تنفيذ على افتتاح i+1 */
export interface WalkForwardSimulationOptions {
  initialCapital: number;
  quoteOrderUsd: number;
  feeRate: number;
  slippageRate: number;
  periodsPerYear: number;
  evaluationStartIndex?: number;
}

export function simulate(
  candles: Candle[],
  strategyId: string,
  params: Record<string, number>,
  opts: WalkForwardSimulationOptions,
): { metrics: { returnPct: number; maxDrawdownPct: number; trades: number; winRate: number; profitFactor: number | null; sharpe: number | null; totalFees: number; benchmarkPct: number }; trades: TradeRecord[] } {
  if (![opts.initialCapital, opts.quoteOrderUsd, opts.feeRate, opts.slippageRate, opts.periodsPerYear].every(Number.isFinite) ||
      opts.initialCapital <= 0 || opts.quoteOrderUsd <= 0 || opts.feeRate < 0 || opts.feeRate >= 1 ||
      opts.slippageRate < 0 || opts.slippageRate >= 1 || opts.periodsPerYear <= 0) {
    throw new RangeError("إعدادات محاكاة Walk-Forward غير صالحة");
  }
  const strategy = getStrategy(strategyId);
  const { signals } = strategy.compute(candles, params);
  const atrSeries = atr(candles, 14);

  let cash = opts.initialCapital;
  let qty = 0;
  let avgEntry = 0;
  let entryFee = 0;
  let entryIdx = -1;
  let entryAtrPct = 0;
  let peak = opts.initialCapital;
  let maxDD = 0;
  let prevEquity = opts.initialCapital;
  let retSum = 0;
  let retSqSum = 0;
  let retCount = 0;
  let totalFees = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let wins = 0;
  let holdSum = 0;
  const startIndex = Math.max(0, Math.min(opts.evaluationStartIndex ?? 0, candles.length));
  let pending: "BUY" | "SELL" | null = startIndex > 0
    ? signals[startIndex - 1] === "BUY" ? "BUY" : signals[startIndex - 1] === "SELL" ? "SELL" : null
    : null;
  const trades: TradeRecord[] = [];

  const execBuy = (i: number): void => {
    const c = candles[i];
    const plan = planBuy({ cash, orderUsd: opts.quoteOrderUsd, price: c.o, feeRate: opts.feeRate, slippageRate: opts.slippageRate });
    if (!plan.ok) return;
    cash -= plan.totalDebit;
    totalFees += plan.fee;
    qty = plan.qty;
    avgEntry = plan.execPrice;
    entryFee = plan.fee;
    entryIdx = i;
    const a = atrSeries[i];
    entryAtrPct = a != null && c.c > 0 ? (a / c.c) * 100 : 0;
    trades.push({ t: c.t, side: "BUY", price: plan.execPrice, qty: plan.qty, quoteAmount: plan.notional, fee: plan.fee, pnl: null, pnlPct: null, equityAfter: cash + qty * c.c, reason: strategy.buyReasonAr, candleTime: c.t });
  };
  const execSell = (i: number): void => {
    if (qty <= 0) return;
    const c = candles[i];
    const plan = planSell({ qty, price: c.o, feeRate: opts.feeRate, slippageRate: opts.slippageRate });
    const accounting = calculateRoundTripPnl({ qty, entryPrice: avgEntry, entryFee, exitNetProceeds: plan.netProceeds });
    const pnl = accounting.netPnl;
    const pnlPct = accounting.pnlPct;
    cash += plan.netProceeds;
    totalFees += plan.fee;
    if (pnl >= 0) { wins += 1; grossWin += pnl; } else { grossLoss += -pnl; }
    if (entryIdx >= 0) holdSum += i - entryIdx;
    trades.push({ t: c.t, side: "SELL", price: plan.execPrice, qty, quoteAmount: plan.notional, fee: plan.fee, pnl, pnlPct, equityAfter: cash, reason: strategy.sellReasonAr, candleTime: c.t });
    qty = 0;
    avgEntry = 0;
    entryFee = 0;
    entryIdx = -1;
  };

  for (let i = startIndex; i < candles.length; i++) {
    if (pending === "BUY" && qty === 0) execBuy(i);
    else if (pending === "SELL" && qty > 0) execSell(i);
    pending = null;
    const sig = signals[i];
    if (sig === "BUY") pending = "BUY";
    else if (sig === "SELL") pending = "SELL";
    const equity = cash + qty * candles[i].c;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    const r = prevEquity > 0 ? equity / prevEquity - 1 : 0;
    retSum += r;
    retSqSum += r * r;
    retCount++;
    prevEquity = equity;
  }
  if (qty > 0) {
    // إغلاق إجباري بنهاية القطاع: يدخل في الصفقات والرسوم ومعدل الفوز والتراجع.
    const lastIdx = candles.length - 1;
    const c = candles[lastIdx];
    const preLiquidationEquity = cash + qty * c.c;
    const plan = planSell({ qty, price: c.c, feeRate: opts.feeRate, slippageRate: opts.slippageRate });
    const accounting = calculateRoundTripPnl({ qty, entryPrice: avgEntry, entryFee, exitNetProceeds: plan.netProceeds });
    const pnl = accounting.netPnl;
    const pnlPct = accounting.pnlPct;
    cash += plan.netProceeds;
    totalFees += plan.fee;
    if (pnl >= 0) { wins += 1; grossWin += pnl; } else { grossLoss += -pnl; }
    if (entryIdx >= 0) holdSum += lastIdx - entryIdx;
    trades.push({
      t: c.t, side: "SELL", price: plan.execPrice, qty, quoteAmount: plan.notional,
      fee: plan.fee, pnl, pnlPct, equityAfter: cash,
      reason: "إغلاق إجباري نهاية قطاع الاختبار (مع الرسوم والانزلاق)", candleTime: c.t,
    });
    const liquidationReturn = preLiquidationEquity > 0 ? cash / preLiquidationEquity - 1 : 0;
    retSum += liquidationReturn;
    retSqSum += liquidationReturn * liquidationReturn;
    retCount++;
    const dd = peak > 0 ? ((peak - cash) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    qty = 0;
    avgEntry = 0;
    entryFee = 0;
    entryIdx = -1;
  }
  const finalEquity = cash;
  const netProfit = finalEquity - opts.initialCapital;
  const returnPct = (netProfit / opts.initialCapital) * 100;
  const sellTrades = trades.filter((t) => t.side === "SELL").length;
  const winRate = sellTrades > 0 ? (wins / sellTrades) * 100 : 0;
  const profitFactor = sellTrades > 0 ? (grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 999 : null) : null;
  const mean = retCount > 0 ? retSum / retCount : 0;
  const std = retCount > 0 ? Math.sqrt(Math.max(retSqSum / retCount - mean * mean, 0)) : 0;
  const benchmarkStart = candles[Math.min(startIndex, Math.max(0, candles.length - 1))]?.c ?? candles[0]?.c ?? 0;
  const benchmarkPct = candles.length > startIndex && benchmarkStart > 0
    ? ((candles[candles.length - 1].c - benchmarkStart) / benchmarkStart) * 100 : 0;
  return {
    metrics: {
      returnPct,
      maxDrawdownPct: maxDD,
      trades: sellTrades,
      winRate,
      profitFactor,
      sharpe: std > 0 ? (mean / std) * Math.sqrt(opts.periodsPerYear) : null,
      totalFees,
      benchmarkPct,
    },
    trades,
  };
}

/**
 * تشغيل تحليل Walk-Forward كامل وتخزين النتيجة في ExperimentRun.
 * كل انقسام: التحسين على بيانات التدريب فقط ← ثم تقييم مُجمَّد خارج العينة.
 */
export async function runWalkForward(input: WalkForwardInput): Promise<WalkForwardResult> {
  const symbol = input.symbol.toUpperCase();
  const interval = input.interval;
  const folds = Math.max(2, Math.min(input.folds ?? 3, 5));
  const totalCandles = Math.max(2000, Math.min(input.totalCandles ?? 4000, 15000));
  const opts = {
    initialCapital: input.initialCapital ?? 10_000,
    quoteOrderUsd: input.quoteOrderUsd ?? 2_000,
    feeRate: input.feeRate ?? 0.001,
    slippageRate: input.slippageRate ?? 0.0005,
  };

  const strategy = getStrategy(input.strategyId);
  const { candles, quality } = await getHistoricalCandles(symbol, interval, totalCandles);

  // أول نصف البيانات على الأقل تدريب تاريخي؛ لا تُستخدم بيانات الاختبار في أول Fold.
  const initialTrainSize = Math.max(150, Math.floor(candles.length * 0.5));
  const testBars = candles.length - initialTrainSize;
  const foldSize = Math.floor(testBars / folds);
  if (foldSize < 50) throw new Error("بيانات Walk-Forward غير كافية لتكوين طيات اختبار مستقلة.");
  const grid = buildParamGrid(input.strategyId);
  const foldsResults: FoldResult[] = [];
  const periodsPerYear = intervalInfo(interval).perYear;

  for (let k = 0; k < folds; k++) {
    const testStart = initialTrainSize + k * foldSize;
    const testEnd = k === folds - 1 ? candles.length : initialTrainSize + (k + 1) * foldSize;
    const trainSlice = candles.slice(0, testStart);
    const oosWarmupSlice = candles.slice(0, testEnd);

    let bestParams = defaultParams(strategy);
    let bestScore = -Infinity;
    let bestTrainMetrics: ReturnType<typeof simulate>["metrics"] | null = null;
    for (const combo of grid) {
      const sim = simulate(trainSlice, input.strategyId, combo, { ...opts, periodsPerYear });
      const score = robustScore(sim.metrics.returnPct, sim.metrics.maxDrawdownPct, sim.metrics.trades);
      if (score > bestScore) {
        bestScore = score;
        bestParams = combo;
        bestTrainMetrics = sim.metrics;
      }
    }

    // مؤشرات OOS تُسخّن على التاريخ السابق، لكن المحاسبة تبدأ عند testStart فقط.
    const oosSim = simulate(oosWarmupSlice, input.strategyId, bestParams, {
      ...opts, periodsPerYear, evaluationStartIndex: testStart,
    });
    foldsResults.push({
      fold: k + 1,
      trainFrom: trainSlice[0].t,
      trainTo: trainSlice[trainSlice.length - 1].t,
      testFrom: candles[testStart].t,
      testTo: candles[testEnd - 1].t,
      bestParams,
      trainScore: Number.isFinite(bestScore) ? Math.round(bestScore * 100) / 100 : 0,
      train: {
        returnPct: Math.round((bestTrainMetrics?.returnPct ?? 0) * 100) / 100,
        maxDrawdownPct: Math.round((bestTrainMetrics?.maxDrawdownPct ?? 0) * 100) / 100,
        trades: bestTrainMetrics?.trades ?? 0,
        sharpe: bestTrainMetrics?.sharpe != null ? Math.round(bestTrainMetrics.sharpe * 100) / 100 : null,
      },
      oos: {
        returnPct: Math.round(oosSim.metrics.returnPct * 100) / 100,
        maxDrawdownPct: Math.round(oosSim.metrics.maxDrawdownPct * 100) / 100,
        trades: oosSim.metrics.trades,
        winRate: Math.round(oosSim.metrics.winRate * 10) / 10,
        profitFactor: oosSim.metrics.profitFactor != null ? Math.round(oosSim.metrics.profitFactor * 100) / 100 : null,
        sharpe: oosSim.metrics.sharpe != null ? Math.round(oosSim.metrics.sharpe * 100) / 100 : null,
        totalFees: Math.round(oosSim.metrics.totalFees * 100) / 100,
        benchmarkPct: Math.round(oosSim.metrics.benchmarkPct * 100) / 100,
      },
    });
  }

  const oosReturns = foldsResults.map((f) => f.oos.returnPct);
  const oosDDs = foldsResults.map((f) => f.oos.maxDrawdownPct);
  const positive = oosReturns.filter((r) => r > 0).length;
  // العائد المجمّع خارج العينة: مضاعفة رأس المال عبر القطاعات بالتتابع
  const combined = foldsResults.reduce((acc, f) => acc * (1 + f.oos.returnPct / 100), 1) - 1;

  const aggregate: WalkForwardAggregate = {
    folds,
    oosMeanReturnPct: Math.round((oosReturns.reduce((a, b) => a + b, 0) / folds) * 100) / 100,
    oosMeanDrawdownPct: Math.round((oosDDs.reduce((a, b) => a + b, 0) / folds) * 100) / 100,
    positiveFolds: positive,
    consistencyPct: Math.round((positive / folds) * 1000) / 10,
    combinedOOSReturnPct: Math.round(combined * 1000) / 10,
    worstFoldReturnPct: Math.round(Math.min(...oosReturns) * 100) / 100,
    worstFoldDrawdownPct: Math.round(Math.max(...oosDDs) * 100) / 100,
    totalOosTrades: foldsResults.reduce((sum, fold) => sum + fold.oos.trades, 0),
    noteAr:
      "النتائج خارج العينة (OOS) حُسبت على قطاعات لم ترها مرحلة التحسين إطلاقاً — بهذه الطريقة فقط يُقاس الأداء الحقيقي المتوقع.",
  };

  const result: WalkForwardResult = {
    symbol,
    interval,
    strategyId: strategy.id,
    strategyNameAr: strategy.nameAr,
    foldsResults,
    aggregate,
    candlesUsed: candles.length,
    dataQuality: {
      missingCandles: quality.missingCandles,
      duplicatesRemoved: quality.duplicatesRemoved,
      invalidRemoved: quality.invalidRemoved,
    },
  };

  // تخزين التجربة (قابل للتكرار والمراجعة)
  await db.experimentRun.create({
    data: {
      symbol,
      interval,
      strategyId: strategy.id,
      kind: "walk_forward",
      foldsJson: JSON.stringify(foldsResults),
      aggregateJson: JSON.stringify(aggregate),
      status: "DONE",
    },
  });

  return result;
}

export async function listExperiments(limit = 10) {
  const rows = await db.experimentRun.findMany({ orderBy: { createdAt: "desc" }, take: limit });
  return rows.map((r) => {
    let folds: unknown = null;
    let aggregate: unknown = null;
    try {
      folds = JSON.parse(r.foldsJson);
      aggregate = JSON.parse(r.aggregateJson);
    } catch {
      folds = null;
    }
    return {
      id: r.id,
      symbol: r.symbol,
      interval: r.interval,
      strategyId: r.strategyId,
      kind: r.kind,
      folds,
      aggregate,
      createdAt: r.createdAt.getTime(),
    };
  });
}
