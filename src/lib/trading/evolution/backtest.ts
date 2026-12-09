import { computeGenomeSignals, type StrategyGenome } from "./genome";
import { calculateRoundTripPnl, planBuy, planSell } from "../orderMath";
import type { Candle } from "../../types";
import { inferCandleIntervalMs, isNewsBlackout, isSessionAllowed, type MarketSession, type ScheduledNewsEvent } from "./marketContext";

export interface GenomeBacktestConfig {
  initialCapital?: number;
  quoteOrderUsd?: number;
  feeRate?: number;
  slippageRate?: number;
  /** Score only candles from this index onward; earlier candles are indicator warm-up only. */
  evaluationStartIndex?: number;
  /** Require this many complete candles in a position before a signal may exit it. */
  minHoldCandles?: number;
  /** Block new entries for this many candles after a completed exit. */
  cooldownCandles?: number;
  maxSinglePositionPct?: number;
  allowedSessions?: MarketSession[];
  newsEvents?: ScheduledNewsEvent[];
  newsBlackoutBeforeMinutes?: number;
  newsBlackoutAfterMinutes?: number;
}

export interface GenomeTrade {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  entryFee: number;
  exitFee: number;
  netPnl: number;
  pnlPct: number;
}

export interface GenomeBacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  returnPct: number;
  maxDrawdownPct: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number | null;
  totalFees: number;
  exposurePct: number;
  benchmarkPct: number;
}

export interface GenomeBacktestResult {
  genomeId: string;
  metrics: GenomeBacktestMetrics;
  trades: GenomeTrade[];
  /** Close-to-close portfolio returns in percent, one value per evaluated candle. */
  periodReturnsPct: number[];
  fitness: number;
  executionModel: "closed-candle signal, next-candle open fill";
}

interface Position {
  qty: number;
  entryPrice: number;
  entryFee: number;
  entryTime: number;
  entryIndex: number;
}

export function evaluateGenomeOnCandles(
  genome: StrategyGenome,
  candles: Candle[],
  config: GenomeBacktestConfig = {},
): GenomeBacktestResult {
  const initialCapital = config.initialCapital ?? 10_000;
  const quoteOrderUsd = config.quoteOrderUsd ?? 2_000;
  const feeRate = config.feeRate ?? 0.001;
  const slippageRate = config.slippageRate ?? 0.0005;
  const minHoldCandles = config.minHoldCandles ?? 0;
  const cooldownCandles = config.cooldownCandles ?? 0;
  const maxSinglePositionPct=config.maxSinglePositionPct??25;
  const newsBlackoutBeforeMinutes=config.newsBlackoutBeforeMinutes??30;
  const newsBlackoutAfterMinutes=config.newsBlackoutAfterMinutes??30;

  if (![initialCapital, quoteOrderUsd, feeRate, slippageRate].every(Number.isFinite) ||
      initialCapital <= 0 || quoteOrderUsd <= 0 ||
      feeRate < 0 || feeRate >= 1 || slippageRate < 0 || slippageRate >= 1 ||
      !Number.isInteger(minHoldCandles) || minHoldCandles < 0 || minHoldCandles > 10_000 ||
      !Number.isInteger(cooldownCandles) || cooldownCandles < 0 || cooldownCandles > 10_000 ||
      !Number.isFinite(maxSinglePositionPct)||maxSinglePositionPct<=0||maxSinglePositionPct>100||
      !Number.isFinite(newsBlackoutBeforeMinutes)||newsBlackoutBeforeMinutes<0||newsBlackoutBeforeMinutes>1440||
      !Number.isFinite(newsBlackoutAfterMinutes)||newsBlackoutAfterMinutes<0||newsBlackoutAfterMinutes>1440) {
    throw new RangeError("invalid genome backtest capital, order size, fee or slippage");
  }
  if (candles.length < 30) throw new RangeError("at least 30 closed candles are required");

  const { signals } = computeGenomeSignals(genome, candles);
  const candleIntervalMs=inferCandleIntervalMs(candles.map(c=>c.t));
  let cash = initialCapital;
  let position: Position | null = null;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let totalFees = 0;
  let exposureCandles = 0;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  const trades: GenomeTrade[] = [];
  const periodReturnsPct: number[] = [];
  let previousEquity = initialCapital;
  let lastPeriodStartEquity = initialCapital;
  let nextAllowedEntryIndex = 1;

  const closePosition = (candle: Candle): void => {
    if (!position) return;
    const sell = planSell({
      qty: position.qty,
      price: candle.o,
      feeRate,
      slippageRate,
    });
    if (!sell.ok) return;
    const pnl = calculateRoundTripPnl({
      qty: position.qty,
      entryPrice: position.entryPrice,
      entryFee: position.entryFee,
      exitNetProceeds: sell.netProceeds,
    });
    cash += sell.netProceeds;
    totalFees += sell.fee;
    trades.push({
      entryTime: position.entryTime,
      exitTime: candle.t,
      entryPrice: position.entryPrice,
      exitPrice: sell.execPrice,
      qty: position.qty,
      entryFee: position.entryFee,
      exitFee: sell.fee,
      netPnl: pnl.netPnl,
      pnlPct: pnl.pnlPct,
    });
    if (pnl.netPnl > 0) {
      wins++;
      grossWin += pnl.netPnl;
    } else {
      losses++;
      grossLoss += Math.abs(pnl.netPnl);
    }
    position = null;
  };

  const evaluationStartIndex = Math.max(
    1,
    Math.min(candles.length - 1, Math.floor(config.evaluationStartIndex ?? 1)),
  );

  // Signal at candle i-1 is filled at candle i open: no same-candle or future fill.
  // Earlier candles are indicator warm-up only and do not affect OOS portfolio accounting.
  for (let i = evaluationStartIndex; i < candles.length; i++) {
    const candle = candles[i];
    lastPeriodStartEquity = previousEquity;
    const action = signals[i - 1];

    if(action==="BUY"&&!position&&i>=nextAllowedEntryIndex&&i+minHoldCandles<candles.length){
      const entryAllowed=isSessionAllowed(candle.t,config.allowedSessions)&&!isNewsBlackout(candle.t,candle.t+candleIntervalMs,config.newsEvents??[],newsBlackoutBeforeMinutes,newsBlackoutAfterMinutes);
      const exposureBudget=cash*(maxSinglePositionPct/100),exposureAllowed=quoteOrderUsd<=Math.min(cash,exposureBudget)+1e-9;
      if(entryAllowed&&exposureAllowed){const buy=planBuy({cash,orderUsd:quoteOrderUsd,price:candle.o,feeRate,slippageRate});if(buy.ok){cash-=buy.totalDebit;totalFees+=buy.fee;position={qty:buy.qty,entryPrice:buy.execPrice,entryFee:buy.fee,entryTime:candle.t,entryIndex:i};}}
    }else if(action==="SELL"&&position&&i-position.entryIndex>=minHoldCandles){closePosition(candle);if(!position)nextAllowedEntryIndex=i+cooldownCandles+1;}

    const equity = cash + (position ? position.qty * candle.c : 0);
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0) {
      maxDrawdownPct = Math.max(maxDrawdownPct, ((peakEquity - equity) / peakEquity) * 100);
    }
    if (position) exposureCandles++;
    periodReturnsPct.push(previousEquity > 0 ? ((equity / previousEquity) - 1) * 100 : 0);
    previousEquity = equity;
  }

  // Mark any open position to the final close and include its exit fee.
  if (position) {
    const last = candles[candles.length - 1];
    const sell = planSell({
      qty: position.qty,
      price: last.c,
      feeRate,
      slippageRate,
    });
    if (sell.ok) {
      const pnl = calculateRoundTripPnl({
        qty: position.qty,
        entryPrice: position.entryPrice,
        entryFee: position.entryFee,
        exitNetProceeds: sell.netProceeds,
      });
      cash += sell.netProceeds;
      totalFees += sell.fee;
      trades.push({
        entryTime: position.entryTime,
        exitTime: last.t,
        entryPrice: position.entryPrice,
        exitPrice: sell.execPrice,
        qty: position.qty,
        entryFee: position.entryFee,
        exitFee: sell.fee,
        netPnl: pnl.netPnl,
        pnlPct: pnl.pnlPct,
      });
      if (pnl.netPnl > 0) {
        wins++;
        grossWin += pnl.netPnl;
      } else {
        losses++;
        grossLoss += Math.abs(pnl.netPnl);
      }
      position = null;
    }
  }

  const finalEquity = cash;
  if (periodReturnsPct.length > 0 && lastPeriodStartEquity > 0) {
    periodReturnsPct[periodReturnsPct.length - 1] = ((finalEquity / lastPeriodStartEquity) - 1) * 100;
  }
  if (peakEquity > 0) {
    maxDrawdownPct = Math.max(maxDrawdownPct, ((peakEquity - finalEquity) / peakEquity) * 100);
  }
  const tradeCount = trades.length;
  const returnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : null;
  const metrics: GenomeBacktestMetrics = {
    initialCapital,
    finalEquity,
    returnPct,
    maxDrawdownPct,
    trades: tradeCount,
    wins,
    losses,
    winRatePct: tradeCount > 0 ? (wins / tradeCount) * 100 : 0,
    profitFactor,
    totalFees,
    exposurePct: (exposureCandles / Math.max(1, candles.length - evaluationStartIndex)) * 100,
    benchmarkPct: candles[evaluationStartIndex].o > 0
      ? ((candles[candles.length - 1].c / candles[evaluationStartIndex].o) - 1) * 100
      : 0,
  };

  // Preliminary scalar ranking only. Robust multi-objective selection belongs to phase 3.
  const pfBonus = profitFactor == null ? 0 : Math.min(profitFactor, 3) * 0.25;
  const lowSamplePenalty = tradeCount === 0 ? 100 : tradeCount < 5 ? (5 - tradeCount) * 2 : 0;
  const fitness = tradeCount === 0
    ? -100
    : returnPct - 1.25 * maxDrawdownPct + pfBonus - lowSamplePenalty;

  return {
    genomeId: genome.id,
    metrics,
    trades,
    periodReturnsPct,
    fitness,
    executionModel: "closed-candle signal, next-candle open fill",
  };
}
