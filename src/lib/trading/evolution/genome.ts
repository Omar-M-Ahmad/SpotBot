import { ema, rsi, sma } from "../../indicators";
import type { Candle, Signal } from "../../types";
import { getMarketSession, inferCandleIntervalMs } from "./marketContext";

/**
 * Safe, deterministic genetic-programming substrate for Spot strategy research.
 * The DSL is data only: it cannot execute JavaScript, access the network, or read
 * candles after the current index.
 */

export type FeatureKey =
  | "close_vs_sma"
  | "close_vs_ema"
  | "rsi"
  | "momentum"
  | "volatility"
  | "range_position"
  | "utc_hour" | "weekday_utc" | "month_utc"
  | "sydney_session" | "asia_session" | "london_session" | "new_york_session" | "london_ny_overlap";

export type CompareOperator = "lt" | "lte" | "gt" | "gte";

export interface PredicateNode {
  kind: "predicate";
  feature: FeatureKey;
  period: number;
  operator: CompareOperator;
  threshold: number;
}

export interface AndNode {
  kind: "and";
  left: RuleNode;
  right: RuleNode;
}

export interface OrNode {
  kind: "or";
  left: RuleNode;
  right: RuleNode;
}

export interface NotNode {
  kind: "not";
  child: RuleNode;
}

export type RuleNode = PredicateNode | AndNode | OrNode | NotNode;

export interface StrategyGenome {
  version: 1;
  id: string;
  buyRule: RuleNode;
  sellRule: RuleNode;
  parentIds: string[];
}

export interface EvolutionOptions {
  generations: number;
  eliteCount?: number;
  mutationRate?: number;
  crossoverRate?: number;
  tournamentSize?: number;
  seed: number;
}

export interface GenerationSummary {
  generation: number;
  bestFitness: number;
  meanFitness: number;
  uniqueGenomes: number;
}

export interface EvolutionResult {
  best: { genome: StrategyGenome; fitness: number };
  population: { genome: StrategyGenome; fitness: number }[];
  history: GenerationSummary[];
}

const FEATURES: FeatureKey[] = [
  "close_vs_sma",
  "close_vs_ema",
  "rsi",
  "momentum",
  "volatility",
  "range_position", "utc_hour", "weekday_utc", "month_utc", "sydney_session", "asia_session", "london_session", "new_york_session", "london_ny_overlap",
];
const TIME_FEATURES: FeatureKey[] = ["utc_hour","weekday_utc","month_utc","sydney_session","asia_session","london_session","new_york_session","london_ny_overlap"];
const OPERATORS: CompareOperator[] = ["lt", "lte", "gt", "gte"];
const MAX_RULE_DEPTH = 4;
const MIN_PERIOD = 5;
const MAX_PERIOD = 60;

class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    // Mulberry32: deterministic across supported JS runtimes.
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)];
  }
}

function hash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function genomeFingerprint(buyRule: RuleNode, sellRule: RuleNode): string {
  return JSON.stringify({ version: 1, buyRule, sellRule });
}

export function createGenome(
  buyRule: RuleNode,
  sellRule: RuleNode,
  parentIds: string[] = [],
): StrategyGenome {
  const errors = validateRule(buyRule).concat(validateRule(sellRule));
  if (errors.length > 0) throw new RangeError(errors.join("; "));
  const canonical = genomeFingerprint(buyRule, sellRule);
  return {
    version: 1,
    id: `gp_${hash(canonical)}`,
    buyRule,
    sellRule,
    parentIds: [...new Set(parentIds)].slice(0, 2),
  };
}

export function validateRule(rule: unknown): string[] {
  const errors: string[] = [];

  const visit = (node: unknown, depth: number): void => {
    if (depth > MAX_RULE_DEPTH) {
      errors.push("rule depth exceeds the safe limit");
      return;
    }
    if (!node || typeof node !== "object") {
      errors.push("rule node must be an object");
      return;
    }

    const candidate = node as Record<string, unknown>;
    if (candidate.kind === "predicate") {
      if (!FEATURES.includes(candidate.feature as FeatureKey)) errors.push("unknown feature");
      if (!Number.isInteger(candidate.period) || Number(candidate.period) < MIN_PERIOD || Number(candidate.period) > MAX_PERIOD) {
        errors.push("period must be an integer in the supported range");
      }
      if (!OPERATORS.includes(candidate.operator as CompareOperator)) errors.push("unknown comparison operator");
      if (typeof candidate.threshold !== "number" || !Number.isFinite(candidate.threshold)) {
        errors.push("threshold must be finite");
      } else {
        const bounds = thresholdBounds(candidate.feature as FeatureKey);
        if (!bounds || candidate.threshold < bounds[0] || candidate.threshold > bounds[1]) {
          errors.push("threshold is outside the feature's safe range");
        }
      }
      return;
    }

    if (candidate.kind === "not") {
      visit(candidate.child, depth + 1);
      return;
    }
    if (candidate.kind === "and" || candidate.kind === "or") {
      visit(candidate.left, depth + 1);
      visit(candidate.right, depth + 1);
      return;
    }
    errors.push("unsupported rule node");
  };

  visit(rule, 1);
  return errors;
}

function thresholdBounds(feature: FeatureKey): [number, number] | null {
  switch (feature) {
    case "close_vs_sma":
    case "close_vs_ema":
    case "momentum":
      return [-20, 20];
    case "rsi":
      return [0, 100];
    case "volatility":
      return [0, 20];
    case "range_position":
    case "sydney_session":
    case "asia_session":
    case "london_session":
    case "new_york_session":
    case "london_ny_overlap": return [0, 1];
    case "utc_hour": return [0, 24];
    case "weekday_utc": return [0, 6];
    case "month_utc": return [1, 12];
    default:
      return null;
  }
}

function randomPredicate(rng: SeededRandom): PredicateNode {
  const feature = rng.next()<0.25 ? rng.pick(TIME_FEATURES) : rng.pick(FEATURES.filter(x=>!TIME_FEATURES.includes(x)));
  const bounds = thresholdBounds(feature) as [number, number];
  const threshold = Math.round((bounds[0] + rng.next() * (bounds[1] - bounds[0])) * 1000) / 1000;
  return {
    kind: "predicate",
    feature,
    period: TIME_FEATURES.includes(feature) ? MIN_PERIOD : rng.int(MIN_PERIOD, MAX_PERIOD),
    operator: rng.pick(OPERATORS),
    threshold,
  };
}

function randomRule(rng: SeededRandom, depth = 1): RuleNode {
  if (depth >= 3 || rng.next() < 0.48) return randomPredicate(rng);
  const kind = rng.next();
  if (kind < 0.18) return { kind: "not", child: randomRule(rng, depth + 1) };
  const left = randomRule(rng, depth + 1);
  const right = randomRule(rng, depth + 1);
  return { kind: kind < 0.59 ? "and" : "or", left, right };
}

export function generateInitialPopulation(size: number, seed: number): StrategyGenome[] {
  if (!Number.isInteger(size) || size < 2 || size > 10_000) {
    throw new RangeError("population size must be an integer between 2 and 10000");
  }
  if (!Number.isFinite(seed)) throw new RangeError("seed must be finite");

  const rng = new SeededRandom(seed);
  const population: StrategyGenome[] = [];
  const seen = new Set<string>();
  let attempts = 0;
  const maxAttempts = size * 100;

  while (population.length < size && attempts < maxAttempts) {
    attempts++;
    const genome = createGenome(randomRule(rng), randomRule(rng));
    if (seen.has(genome.id)) continue;
    seen.add(genome.id);
    population.push(genome);
  }

  if (population.length !== size) {
    throw new Error("could not generate the requested number of unique genomes");
  }
  return population;
}

function cloneRule(rule: RuleNode): RuleNode {
  return JSON.parse(JSON.stringify(rule)) as RuleNode;
}

interface PredicatePath {
  path: ("left" | "right" | "child")[];
  node: PredicateNode;
}

function predicatePaths(rule: RuleNode, path: ("left" | "right" | "child")[] = []): PredicatePath[] {
  if (rule.kind === "predicate") return [{ path, node: rule }];
  if (rule.kind === "not") return predicatePaths(rule.child, [...path, "child"]);
  return [
    ...predicatePaths(rule.left, [...path, "left"]),
    ...predicatePaths(rule.right, [...path, "right"]),
  ];
}

function replaceAtPath(rule: RuleNode, path: ("left" | "right" | "child")[], replacement: RuleNode): RuleNode {
  if (path.length === 0) return replacement;
  const [head, ...tail] = path;
  if (rule.kind === "not" && head === "child") {
    return { ...rule, child: replaceAtPath(rule.child, tail, replacement) };
  }
  if ((rule.kind === "and" || rule.kind === "or") && (head === "left" || head === "right")) {
    return {
      ...rule,
      [head]: replaceAtPath(rule[head], tail, replacement),
    };
  }
  throw new RangeError("invalid mutation path");
}

function mutateRule(rule: RuleNode, rng: SeededRandom): RuleNode {
  if (rng.next() < 0.25) return randomRule(rng);
  const leaves = predicatePaths(rule);
  if (leaves.length === 0) return randomPredicate(rng);
  const target = rng.pick(leaves);
  const next = { ...target.node };
  const field = rng.int(0, 3);

  if (field === 0) {
    const alternatives = FEATURES.filter((feature) => feature !== next.feature);
    next.feature = rng.pick(alternatives);
    next.period = TIME_FEATURES.includes(next.feature) ? MIN_PERIOD : rng.int(MIN_PERIOD, MAX_PERIOD);
    const bounds = thresholdBounds(next.feature) as [number, number];
    next.threshold = Math.round((bounds[0] + rng.next() * (bounds[1] - bounds[0])) * 1000) / 1000;
  } else if (field === 1) {
    next.operator = rng.pick(OPERATORS.filter((operator) => operator !== next.operator));
  } else if (field === 2) {
    if (TIME_FEATURES.includes(next.feature)) {
      const bounds = thresholdBounds(next.feature) as [number, number];
      next.threshold = Math.round((bounds[0] + rng.next() * (bounds[1] - bounds[0])) * 1000) / 1000;
    } else {
      next.period = rng.int(MIN_PERIOD, MAX_PERIOD);
    }
  } else {
    const bounds = thresholdBounds(next.feature) as [number, number];
    next.threshold = Math.round((bounds[0] + rng.next() * (bounds[1] - bounds[0])) * 1000) / 1000;
  }

  return replaceAtPath(cloneRule(rule), target.path, next);
}

export function mutateGenome(parent: StrategyGenome, seed: number): StrategyGenome {
  const rng = new SeededRandom(seed);
  const mutateBuy = rng.next() < 0.5;
  const buyRule = mutateBuy ? mutateRule(parent.buyRule, rng) : cloneRule(parent.buyRule);
  const sellRule = mutateBuy ? cloneRule(parent.sellRule) : mutateRule(parent.sellRule, rng);
  return createGenome(buyRule, sellRule, [parent.id]);
}

export function crossoverGenomes(
  first: StrategyGenome,
  second: StrategyGenome,
  seed: number,
): StrategyGenome {
  const rng = new SeededRandom(seed);
  const swapBuy = rng.next() < 0.5;
  return createGenome(
    swapBuy ? cloneRule(second.buyRule) : cloneRule(first.buyRule),
    swapBuy ? cloneRule(first.sellRule) : cloneRule(second.sellRule),
    [first.id, second.id],
  );
}

export type FeatureResolver = (feature: FeatureKey, period: number) => number | null;

export function evaluateRule(rule: RuleNode, resolve: FeatureResolver): boolean {
  if (rule.kind === "predicate") {
    const value = resolve(rule.feature, rule.period);
    if (value == null || !Number.isFinite(value)) return false;
    switch (rule.operator) {
      case "lt": return value < rule.threshold;
      case "lte": return value <= rule.threshold;
      case "gt": return value > rule.threshold;
      case "gte": return value >= rule.threshold;
    }
  }
  if (rule.kind === "not") return !evaluateRule(rule.child, resolve);
  if (rule.kind === "and") return evaluateRule(rule.left, resolve) && evaluateRule(rule.right, resolve);
  return evaluateRule(rule.left, resolve) || evaluateRule(rule.right, resolve);
}

const temporalSeriesCache = new WeakMap<Candle[], Map<FeatureKey, (number | null)[]>>();

function buildTemporalFeatureSeries(candles: Candle[], feature: FeatureKey): (number | null)[] {
  let cached = temporalSeriesCache.get(candles);
  if (!cached) {
    const intervalMs = inferCandleIntervalMs(candles.map((c) => c.t));
    const series = new Map<FeatureKey, (number | null)[]>(
      TIME_FEATURES.map((key) => [key, [] as (number | null)[]]),
    );
    for (const candle of candles) {
      const decisionTime = candle.t + intervalMs;
      const date = new Date(decisionTime);
      const session = getMarketSession(decisionTime);
      series.get("utc_hour")!.push(date.getUTCHours() + date.getUTCMinutes() / 60);
      series.get("weekday_utc")!.push(date.getUTCDay());
      series.get("month_utc")!.push(date.getUTCMonth() + 1);
      series.get("sydney_session")!.push(session.sydney ? 1 : 0);
      series.get("asia_session")!.push(session.asia ? 1 : 0);
      series.get("london_session")!.push(session.london ? 1 : 0);
      series.get("new_york_session")!.push(session.newYork ? 1 : 0);
      series.get("london_ny_overlap")!.push(session.overlap ? 1 : 0);
    }
    cached = series;
    temporalSeriesCache.set(candles, cached);
  }
  const result = cached.get(feature);
  if (!result) throw new RangeError("unknown temporal feature");
  return result;
}

function buildFeatureSeries(candles: Candle[], feature: FeatureKey, period: number): (number | null)[] {
  const closes = candles.map((c) => c.c);
  if (TIME_FEATURES.includes(feature)) return buildTemporalFeatureSeries(candles, feature);
  if (feature === "close_vs_sma" || feature === "close_vs_ema") {
    const averages = feature === "close_vs_sma" ? sma(closes, period) : ema(closes, period);
    return closes.map((close, i) => {
      const average = averages[i];
      return average != null && average > 0 ? ((close / average) - 1) * 100 : null;
    });
  }
  if (feature === "rsi") return rsi(closes, period);
  if (feature === "momentum") {
    return closes.map((close, i) => i >= period && closes[i - period] > 0
      ? ((close / closes[i - period]) - 1) * 100
      : null);
  }
  if (feature === "volatility") {
    return closes.map((_, i) => {
      if (i < period) return null;
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) {
        if (closes[j - 1] <= 0) return null;
        sum += Math.abs((closes[j] / closes[j - 1]) - 1) * 100;
      }
      return sum / period;
    });
  }
  return candles.map((candle, i) => {
    if (i < period - 1) return null;
    let highest = Number.NEGATIVE_INFINITY;
    let lowest = Number.POSITIVE_INFINITY;
    for (let j = i - period + 1; j <= i; j++) {
      highest = Math.max(highest, candles[j].h);
      lowest = Math.min(lowest, candles[j].l);
    }
    return highest > lowest ? (candle.c - lowest) / (highest - lowest) : null;
  });
}

export interface GenomeSignals {
  signals: (Signal | null)[];
  buyCount: number;
  sellCount: number;
}

/**
 * Computes each signal from data available at that candle index only.
 * Each predicate uses its own period; fills belong on the next candle open.
 */
export function computeGenomeSignals(genome: StrategyGenome, candles: Candle[]): GenomeSignals {
  const errors = validateRule(genome.buyRule).concat(validateRule(genome.sellRule));
  if (genome.version !== 1 || errors.length > 0) throw new RangeError("invalid strategy genome");
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!Number.isFinite(c.t) || !Number.isFinite(c.o) || !Number.isFinite(c.h) ||
        !Number.isFinite(c.l) || !Number.isFinite(c.c) || !Number.isFinite(c.v) ||
        c.l <= 0 || c.h < c.l || c.o < c.l || c.o > c.h ||
        c.c < c.l || c.c > c.h || c.v < 0 ||
        (i > 0 && c.t <= candles[i - 1].t)) {
      throw new RangeError("candles contain invalid or non-chronological OHLCV values");
    }
  }

  const predicates = [...predicatePaths(genome.buyRule), ...predicatePaths(genome.sellRule)];
  const cache = new Map<string, (number | null)[]>();
  for (const { node } of predicates) {
    const key = `${node.feature}:${node.period}`;
    if (!cache.has(key)) cache.set(key, buildFeatureSeries(candles, node.feature, node.period));
  }

  let currentIndex = 0;
  const resolve: FeatureResolver = (feature, period) => cache.get(`${feature}:${period}`)?.[currentIndex] ?? null;
  const signals: (Signal | null)[] = new Array(candles.length).fill(null);
  let buyCount = 0;
  let sellCount = 0;
  for (currentIndex = 0; currentIndex < candles.length; currentIndex++) {
    const buy = evaluateRule(genome.buyRule, resolve);
    const sell = evaluateRule(genome.sellRule, resolve);
    if (buy === sell) continue;
    signals[currentIndex] = buy ? "BUY" : "SELL";
    if (buy) buyCount++;
    else sellCount++;
  }
  return { signals, buyCount, sellCount };
}

function evaluatePopulation(
  population: StrategyGenome[],
  evaluate: (genome: StrategyGenome) => number,
): { genome: StrategyGenome; fitness: number }[] {
  return population.map((genome) => {
    let fitness = Number.NEGATIVE_INFINITY;
    try {
      const value = evaluate(genome);
      if (Number.isFinite(value)) fitness = value;
    } catch {
      fitness = Number.NEGATIVE_INFINITY;
    }
    return { genome, fitness };
  }).sort((a, b) => b.fitness - a.fitness || a.genome.id.localeCompare(b.genome.id));
}

function tournament(
  population: { genome: StrategyGenome; fitness: number }[],
  rng: SeededRandom,
  size: number,
): StrategyGenome {
  let best = population[rng.int(0, population.length - 1)];
  for (let i = 1; i < size; i++) {
    const candidate = population[rng.int(0, population.length - 1)];
    if (candidate.fitness > best.fitness) best = candidate;
  }
  return best.genome;
}

/**
 * Runs a deterministic genetic-programming loop over a caller-supplied,
 * explicitly defined fitness function. This module does not claim profitability.
 */
export function evolveStrategies(
  initialPopulation: StrategyGenome[],
  evaluate: (genome: StrategyGenome) => number,
  options: EvolutionOptions,
): EvolutionResult {
  if (initialPopulation.length < 2) throw new RangeError("at least two genomes are required");
  if (!Number.isInteger(options.generations) || options.generations < 1 || options.generations > 500) {
    throw new RangeError("generations must be an integer between 1 and 500");
  }
  if (!Number.isFinite(options.seed)) throw new RangeError("seed must be finite");

  const populationSize = initialPopulation.length;
  const eliteCount = options.eliteCount ?? Math.ceil(populationSize * 0.1);
  const mutationRate = options.mutationRate ?? 0.7;
  const crossoverRate = options.crossoverRate ?? 0.8;
  const tournamentSize = options.tournamentSize ?? 3;
  if (!Number.isInteger(eliteCount) || eliteCount < 1 || eliteCount >= populationSize) {
    throw new RangeError("eliteCount must be an integer between 1 and population size - 1");
  }
  if (!Number.isInteger(tournamentSize) || tournamentSize < 2 || tournamentSize > populationSize) {
    throw new RangeError("tournamentSize must be an integer between 2 and population size");
  }
  if (![mutationRate, crossoverRate].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError("mutation and crossover rates must be within [0,1]");
  }

  const rng = new SeededRandom(options.seed);
  let scored = evaluatePopulation(initialPopulation, evaluate);
  const history: GenerationSummary[] = [];

  const summarize = (generation: number, current: typeof scored): void => {
    const finite = current.map((item) => item.fitness).filter(Number.isFinite);
    history.push({
      generation,
      bestFitness: current[0]?.fitness ?? Number.NEGATIVE_INFINITY,
      meanFitness: finite.length > 0 ? finite.reduce((a, b) => a + b, 0) / finite.length : Number.NEGATIVE_INFINITY,
      uniqueGenomes: new Set(current.map((item) => item.genome.id)).size,
    });
  };
  summarize(0, scored);

  for (let generation = 1; generation <= options.generations; generation++) {
    const next: StrategyGenome[] = scored.slice(0, eliteCount).map((item) => item.genome);
    const seen = new Set(next.map((genome) => genome.id));
    let attempts = 0;

    while (next.length < populationSize && attempts < populationSize * 100) {
      attempts++;
      const first = tournament(scored, rng, tournamentSize);
      const second = tournament(scored, rng, tournamentSize);
      let child = rng.next() < crossoverRate
        ? crossoverGenomes(first, second, rng.int(0, 0x7fffffff))
        : createGenome(cloneRule(first.buyRule), cloneRule(first.sellRule), [first.id]);
      if (rng.next() < mutationRate) child = mutateGenome(child, rng.int(0, 0x7fffffff));
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      next.push(child);
    }

    // In the unlikely event of a saturated search space, retain valid duplicates
    // rather than hanging or returning a population with an unexpected size.
    while (next.length < populationSize) {
      const parent = tournament(scored, rng, tournamentSize);
      next.push(mutateGenome(parent, rng.int(0, 0x7fffffff)));
    }

    scored = evaluatePopulation(next, evaluate);
    summarize(generation, scored);
  }

  return { best: scored[0], population: scored, history };
}


/** Number of atomic predicates in both entry and exit rules. */
export function countGenomePredicates(genome: StrategyGenome): number {
  const count = (node: RuleNode): number => {
    if (node.kind === "predicate") return 1;
    if (node.kind === "not") return count(node.child);
    return count(node.left) + count(node.right);
  };
  return count(genome.buyRule) + count(genome.sellRule);
}
