import {
  crossoverGenomes,
  mutateGenome,
  type EvolutionOptions,
  type StrategyGenome,
} from "./genome";

export interface MultiObjectiveScore {
  adjustedReturnPct: number;
  returnPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  trades: number;
  exposurePct: number;
  complexity: number;
}

export interface MultiObjectiveIndividual {
  genome: StrategyGenome;
  fitness: number;
  objectives: MultiObjectiveScore;
  rank: number;
  crowdingDistance: number;
}

export interface MultiObjectiveEvolutionResult {
  best: MultiObjectiveIndividual;
  population: MultiObjectiveIndividual[];
  paretoFront: MultiObjectiveIndividual[];
  history: {
    generation: number;
    bestFitness: number;
    meanFitness: number;
    uniqueGenomes: number;
    paretoFrontSize: number;
  }[];
}

export interface MultiObjectiveOptions extends EvolutionOptions {
  eliteCount?: number;
}

type Evaluator = (genome: StrategyGenome) => MultiObjectiveScore;

class Random {
  private state: number;
  constructor(seed: number) { this.state = seed >>> 0; }
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
}

const OBJECTIVES: (keyof MultiObjectiveScore)[] = [
  "adjustedReturnPct",
  "returnPct",
  "maxDrawdownPct",
  "profitFactor",
  "trades",
  "exposurePct",
  "complexity",
];

function values(item: MultiObjectiveIndividual): number[] {
  const o = item.objectives;
  return [o.adjustedReturnPct, o.returnPct, -o.maxDrawdownPct, o.profitFactor, -o.trades, -o.exposurePct, -o.complexity];
}

function dominates(a: MultiObjectiveIndividual, b: MultiObjectiveIndividual): boolean {
  const av = values(a);
  const bv = values(b);
  let strictlyBetter = false;
  for (let i = 0; i < av.length; i++) {
    if (av[i] < bv[i]) return false;
    if (av[i] > bv[i]) strictlyBetter = true;
  }
  return strictlyBetter;
}

function rankAndCrowding(items: MultiObjectiveIndividual[]): MultiObjectiveIndividual[][] {
  const dominated = new Map<MultiObjectiveIndividual, MultiObjectiveIndividual[]>();
  const dominationCount = new Map<MultiObjectiveIndividual, number>();
  const fronts: MultiObjectiveIndividual[][] = [[]];

  for (const item of items) {
    const list: MultiObjectiveIndividual[] = [];
    let count = 0;
    for (const other of items) {
      if (item === other) continue;
      if (dominates(item, other)) list.push(other);
      else if (dominates(other, item)) count++;
    }
    dominated.set(item, list);
    dominationCount.set(item, count);
    if (count === 0) {
      item.rank = 0;
      fronts[0].push(item);
    }
  }

  let index = 0;
  while (fronts[index]?.length) {
    const next: MultiObjectiveIndividual[] = [];
    for (const item of fronts[index]) {
      for (const other of dominated.get(item) ?? []) {
        const count = (dominationCount.get(other) ?? 0) - 1;
        dominationCount.set(other, count);
        if (count === 0) {
          other.rank = index + 1;
          next.push(other);
        }
      }
    }
    if (next.length) fronts.push(next);
    index++;
  }

  for (const front of fronts) {
    for (const item of front) item.crowdingDistance = 0;
    if (front.length <= 2) {
      for (const item of front) item.crowdingDistance = Number.POSITIVE_INFINITY;
      continue;
    }
    for (let objective = 0; objective < OBJECTIVES.length; objective++) {
      const sorted = [...front].sort((a, b) => values(a)[objective] - values(b)[objective]);
      const min = values(sorted[0])[objective];
      const max = values(sorted[sorted.length - 1])[objective];
      if (max === min) continue;
      sorted[0].crowdingDistance = Number.POSITIVE_INFINITY;
      sorted[sorted.length - 1].crowdingDistance = Number.POSITIVE_INFINITY;
      for (let i = 1; i < sorted.length - 1; i++) {
        if (!Number.isFinite(sorted[i].crowdingDistance)) continue;
        const previous = values(sorted[i - 1])[objective];
        const next = values(sorted[i + 1])[objective];
        sorted[i].crowdingDistance += (next - previous) / (max - min);
      }
    }
  }
  return fronts;
}

function compare(a: MultiObjectiveIndividual, b: MultiObjectiveIndividual): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.crowdingDistance !== b.crowdingDistance) return b.crowdingDistance - a.crowdingDistance;
  return a.genome.id.localeCompare(b.genome.id);
}

function scorePopulation(population: StrategyGenome[], evaluate: Evaluator): MultiObjectiveIndividual[] {
  const scored = population.map((genome): MultiObjectiveIndividual => {
    let objectives: MultiObjectiveScore = {
      adjustedReturnPct: -1_000_000,
      returnPct: -1_000_000,
      maxDrawdownPct: 100,
      profitFactor: 0,
      trades: 0,
      exposurePct: 100,
      complexity: Number.MAX_SAFE_INTEGER,
    };
    try {
      const result = evaluate(genome);
      const numbers = Object.values(result);
      if (numbers.every(Number.isFinite) && result.maxDrawdownPct >= 0 &&
          result.trades >= 0 && result.exposurePct >= 0 && result.exposurePct <= 100 && result.complexity >= 0) {
        objectives = result;
      }
    } catch {
      // Invalid candidates remain dominated and cannot win.
    }
    return { genome, objectives, fitness: 0, rank: Number.MAX_SAFE_INTEGER, crowdingDistance: 0 };
  });
  const fronts = rankAndCrowding(scored);
  for (const item of scored) {
    const crowding = Number.isFinite(item.crowdingDistance) ? Math.min(item.crowdingDistance, 1_000) : 1_000;
    item.fitness = -item.rank + crowding / 1_000_000;
  }
  return fronts.flat().sort(compare);
}

/** NSGA-II style selection: Pareto rank first, crowding distance second. */
export function evolveStrategiesMultiObjective(
  initialPopulation: StrategyGenome[],
  evaluate: Evaluator,
  options: MultiObjectiveOptions,
): MultiObjectiveEvolutionResult {
  if (initialPopulation.length < 4) throw new RangeError("at least four genomes are required");
  if (!Number.isInteger(options.generations) || options.generations < 1 || options.generations > 500) {
    throw new RangeError("generations must be an integer between 1 and 500");
  }
  if (!Number.isFinite(options.seed)) throw new RangeError("seed must be finite");
  const size = initialPopulation.length;
  const eliteCount = options.eliteCount ?? Math.max(1, Math.ceil(size * 0.1));
  const mutationRate = options.mutationRate ?? 0.7;
  const crossoverRate = options.crossoverRate ?? 0.8;
  const tournamentSize = options.tournamentSize ?? 3;
  if (!Number.isInteger(eliteCount) || eliteCount < 1 || eliteCount >= size) {
    throw new RangeError("eliteCount must be between 1 and population size - 1");
  }
  if (!Number.isInteger(tournamentSize) || tournamentSize < 2 || tournamentSize > size) {
    throw new RangeError("tournamentSize must be between 2 and population size");
  }
  if (![mutationRate, crossoverRate].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError("mutation and crossover rates must be within [0,1]");
  }

  const rng = new Random(options.seed);
  let scored = scorePopulation(initialPopulation, evaluate);
  const history: MultiObjectiveEvolutionResult["history"] = [];
  const summarize = (generation: number): void => {
    const finite = scored.map((item) => item.fitness).filter(Number.isFinite);
    history.push({
      generation,
      bestFitness: scored[0]?.fitness ?? Number.NEGATIVE_INFINITY,
      meanFitness: finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : Number.NEGATIVE_INFINITY,
      uniqueGenomes: new Set(scored.map((item) => item.genome.id)).size,
      paretoFrontSize: scored.filter((item) => item.rank === 0).length,
    });
  };
  summarize(0);

  const tournament = (): StrategyGenome => {
    let best = scored[rng.int(0, scored.length - 1)];
    for (let i = 1; i < tournamentSize; i++) {
      const candidate = scored[rng.int(0, scored.length - 1)];
      if (compare(candidate, best) < 0) best = candidate;
    }
    return best.genome;
  };

  for (let generation = 1; generation <= options.generations; generation++) {
    const next = scored.slice(0, eliteCount).map((item) => item.genome);
    const seen = new Set(scored.map((item) => item.genome.id));
    let attempts = 0;
    while (next.length < size && attempts < size * 100) {
      attempts++;
      const first = tournament();
      const second = tournament();
      let child = rng.next() < crossoverRate
        ? crossoverGenomes(first, second, rng.int(0, 0x7fffffff))
        : first;
      if (rng.next() < mutationRate) child = mutateGenome(child, rng.int(0, 0x7fffffff));
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      next.push(child);
    }
    while (next.length < size) next.push(mutateGenome(tournament(), rng.int(0, 0x7fffffff)));
    const combined = scorePopulation([...scored.map((item) => item.genome), ...next], evaluate);
    scored = combined.slice(0, size);
    summarize(generation);
  }

  const paretoFront = scored.filter((item) => item.rank === 0);
  const best = [...paretoFront].sort((a, b) =>
    b.objectives.adjustedReturnPct - a.objectives.adjustedReturnPct ||
    a.objectives.maxDrawdownPct - b.objectives.maxDrawdownPct ||
    b.objectives.profitFactor - a.objectives.profitFactor ||
    b.objectives.trades - a.objectives.trades ||
    a.genome.id.localeCompare(b.genome.id)
  )[0] ?? scored[0];
  return { best, population: scored, paretoFront, history };
}
