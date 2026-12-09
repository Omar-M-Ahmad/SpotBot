import type { Candle } from "../../types";
import { evaluateGenomeOnCandles, type GenomeBacktestConfig, type GenomeBacktestResult } from "./backtest";
import {
  evolveStrategiesMultiObjective,
  type MultiObjectiveEvolutionResult,
  type MultiObjectiveScore,
} from "./multiobjective";
import { countGenomePredicates, generateInitialPopulation, type EvolutionOptions, type StrategyGenome } from "./genome";

export interface GenomeSearchOptions extends EvolutionOptions {
  populationSize: number;
  backtest?: GenomeBacktestConfig;
  minTrades?: number;
}

export interface GenomeSearchResult {
  evolution: MultiObjectiveEvolutionResult;
  bestBacktest: GenomeBacktestResult;
  trialsEvaluated: number;
}

/** Reproducible NSGA-II search; the scalar fitness is only a deterministic compatibility rank. */
export function runGenomeSearch(candles: Candle[], options: GenomeSearchOptions): GenomeSearchResult {
  const initial = generateInitialPopulation(options.populationSize, options.seed);
  const minTrades = options.minTrades ?? 20;
  if (!Number.isInteger(minTrades) || minTrades < 1 || minTrades > 100) {
    throw new RangeError("minTrades must be an integer between 1 and 100");
  }
  const scoreCache = new Map<string, MultiObjectiveScore>();
  const evaluate = (genome: StrategyGenome): MultiObjectiveScore => {
    const cached = scoreCache.get(genome.id);
    if (cached) return cached;
    const metrics = evaluateGenomeOnCandles(genome, candles, options.backtest).metrics;
    const adjustedReturnPct = metrics.trades >= minTrades
      ? metrics.returnPct
      : -1_000 + metrics.trades + metrics.returnPct / 1_000;
    const objectives: MultiObjectiveScore = {
      adjustedReturnPct,
      returnPct: metrics.returnPct,
      maxDrawdownPct: metrics.maxDrawdownPct,
      profitFactor: metrics.profitFactor == null
        ? (metrics.wins > 0 && metrics.losses === 0 ? 5 : 0)
        : Math.min(metrics.profitFactor, 5),
      trades: metrics.trades,
      exposurePct: metrics.exposurePct,
      complexity: countGenomePredicates(genome),
    };
    scoreCache.set(genome.id, objectives);
    return objectives;
  };
  const evolution = evolveStrategiesMultiObjective(initial, evaluate, options);
  const bestBacktest = evaluateGenomeOnCandles(evolution.best.genome, candles, options.backtest);
  return { evolution, bestBacktest, trialsEvaluated: scoreCache.size };
}
