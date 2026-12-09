import type { Candle } from "../../types";
import { evaluateGenomeOnCandles, type GenomeBacktestConfig, type GenomeBacktestMetrics } from "./backtest";
import { runGenomeSearch } from "./search";
import type { MultiObjectiveScore } from "./multiobjective";

export interface GenomeWalkForwardOptions {
  folds?: number;
  initialTrainFraction?: number;
  populationSize: number;
  generations: number;
  seed: number;
  minTrades?: number;
  mutationRate?: number;
  crossoverRate?: number;
  eliteCount?: number;
  tournamentSize?: number;
  backtest?: GenomeBacktestConfig;
}

export interface GenomeWalkForwardFold {
  fold: number;
  seed: number;
  trainFrom: number;
  trainTo: number;
  testFrom: number;
  testTo: number;
  selectedGenomeId: string;
  trainFitness: number;
  trainObjectives: MultiObjectiveScore;
  trainingTradeFloorMet: boolean;
  train: GenomeBacktestMetrics;
  oos: GenomeBacktestMetrics;
}

export interface GenomeWalkForwardResult {
  folds: GenomeWalkForwardFold[];
  aggregate: {
    folds: number;
    oosMeanReturnPct: number;
    oosMeanDrawdownPct: number;
    positiveFolds: number;
    consistencyPct: number;
    combinedOOSReturnPct: number;
    worstFoldReturnPct: number;
    worstFoldDrawdownPct: number;
    totalOosTrades: number;
    benchmarkMeanReturnPct: number;
    benchmarkCombinedReturnPct: number;
    benchmarkOutperformanceFolds: number;
    trainingTradeFloorMetFolds: number;
  };
  candlesUsed: number;
}

/**
 * Nested chronological search: each fold evolves only on its past training slice.
 * The selected genome is frozen before OOS evaluation; pre-test candles are warm-up only.
 */
export function runGenomeWalkForwardOnCandles(
  candles: Candle[],
  options: GenomeWalkForwardOptions,
): GenomeWalkForwardResult {
  const folds = options.folds ?? 3;
  const trainFraction = options.initialTrainFraction ?? 0.5;
  if (!Number.isInteger(folds) || folds < 2 || folds > 5) {
    throw new RangeError("folds must be an integer between 2 and 5");
  }
  if (!Number.isFinite(trainFraction) || trainFraction < 0.4 || trainFraction > 0.8) {
    throw new RangeError("initialTrainFraction must be between 0.4 and 0.8");
  }
  if (!Number.isFinite(options.seed)) throw new RangeError("seed must be finite");
  if (!Number.isInteger(options.populationSize) || options.populationSize < 4 || options.populationSize > 500) {
    throw new RangeError("populationSize must be an integer between 4 and 500");
  }
  if (!Number.isInteger(options.generations) || options.generations < 1 || options.generations > 100) {
    throw new RangeError("generations must be an integer between 1 and 100");
  }
  if (candles.length < 100) throw new RangeError("at least 100 candles are required for genetic walk-forward");

  const initialTrainSize = Math.floor(candles.length * trainFraction);
  const testBars = candles.length - initialTrainSize;
  const foldSize = Math.floor(testBars / folds);
  if (initialTrainSize < 30 || foldSize < 20) {
    throw new RangeError("not enough candles to create chronological training and OOS folds");
  }

  const foldsResults: GenomeWalkForwardFold[] = [];
  for (let foldIndex = 0; foldIndex < folds; foldIndex++) {
    const testStart = initialTrainSize + foldIndex * foldSize;
    const testEnd = foldIndex === folds - 1 ? candles.length : initialTrainSize + (foldIndex + 1) * foldSize;
    const trainSlice = candles.slice(0, testStart);
    const oosWarmupSlice = candles.slice(0, testEnd);
    const foldSeed = options.seed + foldIndex;

    const search = runGenomeSearch(trainSlice, {
      populationSize: options.populationSize,
      generations: options.generations,
      seed: foldSeed,
      minTrades: options.minTrades,
      mutationRate: options.mutationRate,
      crossoverRate: options.crossoverRate,
      eliteCount: options.eliteCount,
      tournamentSize: options.tournamentSize,
      backtest: options.backtest,
    });

    // No evolutionary operation or model selection sees candles at/after testStart.
    const oos = evaluateGenomeOnCandles(search.evolution.best.genome, oosWarmupSlice, {
      ...options.backtest,
      evaluationStartIndex: testStart,
    });

    foldsResults.push({
      fold: foldIndex + 1,
      seed: foldSeed,
      trainFrom: trainSlice[0].t,
      trainTo: trainSlice[trainSlice.length - 1].t,
      testFrom: candles[testStart].t,
      testTo: candles[testEnd - 1].t,
      selectedGenomeId: search.evolution.best.genome.id,
      trainFitness: search.evolution.best.objectives.adjustedReturnPct,
      trainObjectives: search.evolution.best.objectives,
      trainingTradeFloorMet: search.evolution.best.objectives.trades >= (options.minTrades ?? 20),
      train: search.bestBacktest.metrics,
      oos: oos.metrics,
    });
  }

  const returns = foldsResults.map((fold) => fold.oos.returnPct);
  const drawdowns = foldsResults.map((fold) => fold.oos.maxDrawdownPct);
  const positiveFolds = returns.filter((value) => value > 0).length;
  const combined = foldsResults.reduce((equity, fold) => equity * (1 + fold.oos.returnPct / 100), 1) - 1;
  const benchmarkReturns = foldsResults.map((fold) => fold.oos.benchmarkPct);
  const benchmarkCombined = benchmarkReturns.reduce((equity, value) => equity * (1 + value / 100), 1) - 1;

  return {
    folds: foldsResults,
    aggregate: {
      folds,
      oosMeanReturnPct: returns.reduce((sum, value) => sum + value, 0) / folds,
      oosMeanDrawdownPct: drawdowns.reduce((sum, value) => sum + value, 0) / folds,
      positiveFolds,
      consistencyPct: (positiveFolds / folds) * 100,
      combinedOOSReturnPct: combined * 100,
      worstFoldReturnPct: Math.min(...returns),
      worstFoldDrawdownPct: Math.max(...drawdowns),
      totalOosTrades: foldsResults.reduce((sum, fold) => sum + fold.oos.trades, 0),
      benchmarkMeanReturnPct: benchmarkReturns.reduce((sum, value) => sum + value, 0) / folds,
      benchmarkCombinedReturnPct: benchmarkCombined * 100,
      benchmarkOutperformanceFolds: foldsResults.filter((fold) => fold.oos.returnPct > fold.oos.benchmarkPct).length,
      trainingTradeFloorMetFolds: foldsResults.filter((fold) => fold.trainingTradeFloorMet).length,
    },
    candlesUsed: candles.length,
  };
}
