import type { Candle } from "../../types";
import { evaluateGenomeOnCandles, type GenomeBacktestConfig, type GenomeBacktestResult } from "./backtest";
import { evolveStrategies, generateInitialPopulation, type EvolutionOptions, type EvolutionResult } from "./genome";

export interface GenomeSearchOptions extends EvolutionOptions {
  populationSize: number;
  backtest?: GenomeBacktestConfig;
}

export interface GenomeSearchResult {
  evolution: EvolutionResult;
  bestBacktest: GenomeBacktestResult;
}

/** Runs a reproducible evolutionary search against a supplied historical candle set. */
export function runGenomeSearch(candles: Candle[], options: GenomeSearchOptions): GenomeSearchResult {
  const initial = generateInitialPopulation(options.populationSize, options.seed);
  const evaluate = (genome: EvolutionResult["best"]["genome"]): number =>
    evaluateGenomeOnCandles(genome, candles, options.backtest).fitness;

  const evolution = evolveStrategies(initial, evaluate, options);
  const bestBacktest = evaluateGenomeOnCandles(evolution.best.genome, candles, options.backtest);
  return { evolution, bestBacktest };
}
