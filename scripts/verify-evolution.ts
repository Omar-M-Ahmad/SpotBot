import {
  computeGenomeSignals,
  crossoverGenomes,
  countGenomePredicates,
  evolveStrategies,
  generateInitialPopulation,
  createGenome,
  mutateGenome,
  validateRule,
  type RuleNode,
} from "../src/lib/trading/evolution/genome";
import type { Candle } from "../src/lib/types";
import { evaluateGenomeOnCandles } from "../src/lib/trading/evolution/backtest";
import { runGenomeSearch } from "../src/lib/trading/evolution/search";
import { runGenomeWalkForwardOnCandles } from "../src/lib/trading/evolution/walkforward";
import { getMarketSession, isNewsBlackout, isSessionAllowed, parseNewsEventsCsv } from "../src/lib/trading/evolution/marketContext";
import { blockBootstrapMeanConfidenceInterval, calculateDeflatedSharpeRatio, calculatePboCscv } from "../src/lib/trading/evolution/statistics";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail: string): void {
  if (ok) {
    passed++;
    console.log(`PASS — ${name} (${detail})`);
  } else {
    failed++;
    console.error(`FAIL — ${name} (${detail})`);
  }
}

function synthCandles(count: number): Candle[] {
  let price = 100;
  let state = 123456;
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = (state / 0x1_0000_0000 - 0.5) * 0.018;
    const open = price;
    price = Math.max(1, price * (1 + 0.0004 + noise));
    const close = price;
    candles.push({
      t: 1_700_000_000_000 + i * 3_600_000,
      o: open,
      h: Math.max(open, close) * 1.003,
      l: Math.min(open, close) * 0.997,
      c: close,
      v: 1_000 + i,
    });
  }
  return candles;
}

console.log("\n=== Evolution engine: safe DSL and deterministic genetics ===");

const first = generateInitialPopulation(64, 20261208);
const repeated = generateInitialPopulation(64, 20261208);
check(
  "Seeded population is reproducible",
  first.map((g) => g.id).join(",") === repeated.map((g) => g.id).join(","),
  "same seed produces identical ordered genomes",
);
check(
  "Initial population has structural diversity",
  new Set(first.map((g) => g.id)).size === 64,
  "64 unique genomes out of 64",
);

const invalidRule = {
  kind: "predicate",
  feature: "arbitrary_code",
  period: 999,
  operator: "exec",
  threshold: Number.NaN,
} as unknown as RuleNode;
check(
  "DSL rejects unsupported operators, features and unsafe values",
  validateRule(invalidRule).length >= 4,
  "invalid feature / period / operator / threshold rejected",
);

const mutated = mutateGenome(first[0], 98765);
const crossed = crossoverGenomes(first[0], first[1], 54321);
check(
  "Mutation creates a valid descendant",
  validateRule(mutated.buyRule).length === 0 &&
    validateRule(mutated.sellRule).length === 0 &&
    mutated.parentIds.includes(first[0].id),
  `child=${mutated.id}`,
);
check(
  "Crossover preserves valid rules and both parent links",
  validateRule(crossed.buyRule).length === 0 &&
    validateRule(crossed.sellRule).length === 0 &&
    crossed.parentIds.length === 2,
  `parents=${crossed.parentIds.length}`,
);

const candles = synthCandles(260);
const candidate = first[7];
const full = computeGenomeSignals(candidate, candles);
const prefix = computeGenomeSignals(candidate, candles.slice(0, 190));
const prefixMatches = prefix.signals.every((signal, index) => signal === full.signals[index]);
check(
  "Appending future candles does not rewrite historical signals",
  prefixMatches,
  "190-candle prefix matches the same prefix of the 260-candle run",
);
check(
  "Signal counters reconcile with generated signals",
  full.buyCount === full.signals.filter((s) => s === "BUY").length &&
    full.sellCount === full.signals.filter((s) => s === "SELL").length,
  `BUY=${full.buyCount}, SELL=${full.sellCount}`,
);

let chronologyRejected = false;
try {
  computeGenomeSignals(candidate, [candles[0], candles[0]]);
} catch {
  chronologyRejected = true;
}
check("Duplicate/non-chronological candles are rejected", chronologyRejected, "strictly increasing timestamps required");

const baselineBacktest = evaluateGenomeOnCandles(candidate, candles, {
  initialCapital: 10_000,
  quoteOrderUsd: 2_000,
  feeRate: 0.001,
  slippageRate: 0.0005,
});
check(
  "Genome backtest returns finite, fee-aware portfolio metrics",
  Number.isFinite(baselineBacktest.metrics.finalEquity) &&
    Number.isFinite(baselineBacktest.metrics.maxDrawdownPct) &&
    baselineBacktest.metrics.totalFees >= 0 &&
    baselineBacktest.metrics.finalEquity >= 0,
  `return=${baselineBacktest.metrics.returnPct.toFixed(3)}%, fees=${baselineBacktest.metrics.totalFees.toFixed(4)}`,
);
check(
  "Genome backtest declares next-candle-open execution",
  baselineBacktest.executionModel === "closed-candle signal, next-candle open fill",
  baselineBacktest.executionModel,
);
const oosOnly = evaluateGenomeOnCandles(candidate, candles, { evaluationStartIndex: 190 });
check(
  "OOS evaluation excludes all pre-test portfolio trades",
  oosOnly.trades.every((trade) => trade.entryTime >= candles[190].t && trade.exitTime >= candles[190].t),
  `OOS trades=${oosOnly.trades.length}, start=${candles[190].t}`,
);

const fitness = (genome: (typeof first)[number]): number =>
  evaluateGenomeOnCandles(genome, candles).fitness;
const searchPopulation = first.slice(0, 24);
const options = {
  generations: 3,
  eliteCount: 3,
  mutationRate: 0.8,
  crossoverRate: 0.75,
  tournamentSize: 3,
  seed: 20261208,
};
const evolutionA = evolveStrategies(searchPopulation, fitness, options);
const evolutionB = evolveStrategies(searchPopulation, fitness, options);
check(
  "Evolution preserves population size and records each generation",
  evolutionA.population.length === 24 && evolutionA.history.length === 4,
  `population=${evolutionA.population.length}, generations=${evolutionA.history.length - 1}`,
);
check(
  "Evolution is deterministic for a fixed seed",
  evolutionA.population.map((x) => x.genome.id).join(",") ===
    evolutionB.population.map((x) => x.genome.id).join(",") &&
    evolutionA.best.fitness === evolutionB.best.fitness,
  "same initial population and seed produce identical result",
);
check(
  "Elite preservation does not reduce best fitness",
  evolutionA.history.every((item, index, history) =>
    index === 0 || item.bestFitness >= history[index - 1].bestFitness
  ),
  `initial=${evolutionA.history[0].bestFitness}, final=${evolutionA.history.at(-1)?.bestFitness}`,
);
check(
  "Final generation retains multiple distinct genomes",
  evolutionA.history.at(-1)!.uniqueGenomes >= 2,
  `unique=${evolutionA.history.at(-1)!.uniqueGenomes}`,
);

let invalidFitnessHandled = false;
const badFitness = evolveStrategies(first.slice(0, 8), () => Number.NaN, {
  generations: 1,
  seed: 17,
});
invalidFitnessHandled = badFitness.population.every((item) => item.fitness === Number.NEGATIVE_INFINITY);
check("Non-finite fitness cannot become a winner", invalidFitnessHandled, "NaN fitness mapped to negative infinity");

let invalidEvolutionConfigRejected = false;
try {
  evolveStrategies(searchPopulation, fitness, {
    generations: 1,
    seed: 1,
    eliteCount: Number.NaN,
  });
} catch {
  invalidEvolutionConfigRejected = true;
}
check("Invalid evolutionary parameters are rejected", invalidEvolutionConfigRejected, "NaN eliteCount rejected");

const integratedSearch = runGenomeSearch(candles, {
  populationSize: 16,
  generations: 2,
  seed: 71,
  backtest: { initialCapital: 5_000, quoteOrderUsd: 1_000 },
});
check(
  "End-to-end evolution search returns its best candidate and backtest",
  integratedSearch.bestBacktest.genomeId === integratedSearch.evolution.best.genome.id &&
    integratedSearch.evolution.population.length === 16 &&
    Number.isFinite(integratedSearch.bestBacktest.fitness),
  `best=${integratedSearch.bestBacktest.genomeId}, fitness=${integratedSearch.bestBacktest.fitness.toFixed(3)}`,
);

const multiA = runGenomeSearch(candles, {
  populationSize: 16,
  generations: 2,
  seed: 20261208,
  minTrades: 4,
  backtest: { initialCapital: 5_000, quoteOrderUsd: 1_000 },
});
const multiB = runGenomeSearch(candles, {
  populationSize: 16,
  generations: 2,
  seed: 20261208,
  minTrades: 4,
  backtest: { initialCapital: 5_000, quoteOrderUsd: 1_000 },
});

const wf = runGenomeWalkForwardOnCandles(candles, {
  folds: 2,
  initialTrainFraction: 0.5,
  populationSize: 8,
  generations: 1,
  seed: 909,
  backtest: { initialCapital: 5_000, quoteOrderUsd: 1_000 },
});
check(
  "Genetic walk-forward selects only on the past and evaluates later folds",
  wf.folds.length === 2 && wf.folds.every((fold) =>
    fold.trainTo < fold.testFrom &&
    fold.testFrom <= fold.testTo &&
    Number.isFinite(fold.trainFitness) &&
    Number.isFinite(fold.oos.returnPct)
  ),
  `folds=${wf.folds.length}, OOS trades=${wf.aggregate.totalOosTrades}`,
);
check(
  "Walk-forward aggregate reconciles fold counts and worst-case metrics",
  wf.aggregate.folds === 2 &&
    wf.aggregate.positiveFolds <= 2 &&
    wf.aggregate.worstFoldReturnPct === Math.min(...wf.folds.map((fold) => fold.oos.returnPct)) &&
    wf.aggregate.worstFoldDrawdownPct === Math.max(...wf.folds.map((fold) => fold.oos.maxDrawdownPct)),
  `positive folds=${wf.aggregate.positiveFolds}/2`,
);

check(
  "Walk-forward records the selected multi-objective training profile",
  wf.folds.every((fold) =>
    Number.isFinite(fold.trainObjectives.adjustedReturnPct) &&
    fold.trainObjectives.maxDrawdownPct >= 0 &&
    fold.trainObjectives.trades >= 0
  ),
  `folds=${wf.folds.length} include objective vectors`,
);

check(
  "Walk-forward compares every OOS fold with its buy-and-hold benchmark",
  Number.isFinite(wf.aggregate.benchmarkMeanReturnPct) &&
    Number.isFinite(wf.aggregate.benchmarkCombinedReturnPct) &&
    wf.aggregate.benchmarkOutperformanceFolds === wf.folds.filter((fold) => fold.oos.returnPct > fold.oos.benchmarkPct).length,
  `strategy beat benchmark in ${wf.aggregate.benchmarkOutperformanceFolds}/${wf.aggregate.folds} folds`,
);

check(
  "Multi-objective search explicitly penalizes genomes below the minimum training trade count",
  multiA.evolution.population.every((item) =>
    item.objectives.trades >= 4 || item.objectives.adjustedReturnPct < -900
  ),
  `trade-floor violations penalized; floor=4`,
);
check(
  "Walk-forward records whether each selected genome met the training sample floor",
  wf.folds.every((fold) => fold.trainingTradeFloorMet === (fold.trainObjectives.trades >= 20)) &&
    wf.aggregate.trainingTradeFloorMetFolds === wf.folds.filter((fold) => fold.trainingTradeFloorMet).length,
  `floor met in ${wf.aggregate.trainingTradeFloorMetFolds}/${wf.aggregate.folds} folds`,
);

check(
  "Multi-objective evolution produces a valid Pareto front",
  multiA.evolution.paretoFront.length > 0 &&
    multiA.evolution.paretoFront.every((item) => item.rank === 0) &&
    multiA.evolution.best.rank === 0,
  `front=${multiA.evolution.paretoFront.length}, population=${multiA.evolution.population.length}`,
);
check(
  "Multi-objective evolution is reproducible for a fixed seed",
  multiA.evolution.population.map((item) => item.genome.id).join(",") ===
    multiB.evolution.population.map((item) => item.genome.id).join(",") &&
    multiA.evolution.best.genome.id === multiB.evolution.best.genome.id,
  `best=${multiA.evolution.best.genome.id}`,
);


const statisticalReturns = [
  [0.04, 0.03, -0.01, -0.02, 0.02, 0.01],
  [0.01, 0.02, 0.03, 0.01, 0.02, 0.03],
  [-0.02, -0.01, 0.02, 0.04, -0.01, 0.03],
  [0.03, 0.01, 0.01, 0.02, 0.01, 0.02],
];
const pboA = calculatePboCscv(statisticalReturns);
const pboB = calculatePboCscv(statisticalReturns);
check(
  "CSCV enumerates unique complementary splits and returns bounded PBO",
  pboA.splits === 10 && pboA.pbo >= 0 && pboA.pbo <= 1 &&
    pboA.logits.length === pboA.splits,
  `splits=${pboA.splits}, PBO=${pboA.pbo.toFixed(3)}`,
);
check(
  "PBO calculation is deterministic",
  JSON.stringify(pboA) === JSON.stringify(pboB),
  "same frozen return matrix gives identical ranks and logits",
);
let invalidPboRejected = false;
try { calculatePboCscv([[1, 2, 3], [1, 2, 3]]); } catch { invalidPboRejected = true; }
check("PBO rejects invalid odd or undersized slice matrices", invalidPboRejected, "invalid CSCV matrix rejected");

const stableReturns = Array.from({ length: 500 }, (_, i) => 0.000005 + Math.sin(i * 0.37) * 0.0002);
const dsrOne = calculateDeflatedSharpeRatio(stableReturns, 1);
const dsrMany = calculateDeflatedSharpeRatio(stableReturns, 100);
check(
  "Deflated Sharpe is bounded and penalizes multiple trials",
  dsrOne.deflatedSharpeRatio > dsrMany.deflatedSharpeRatio &&
    dsrMany.deflatedSharpeRatio >= 0 && dsrMany.deflatedSharpeRatio <= 1 &&
    dsrMany.expectedMaxSharpe >= dsrOne.expectedMaxSharpe,
  `DSR one trial=${dsrOne.deflatedSharpeRatio.toFixed(4)}, 100 trials=${dsrMany.deflatedSharpeRatio.toFixed(4)}`,
);
let invalidDsrRejected = false;
try { calculateDeflatedSharpeRatio([0.1, Number.NaN, 0.2], 5); } catch { invalidDsrRejected = true; }
check("DSR rejects non-finite or insufficient observations", invalidDsrRejected, "invalid return sample rejected");

const bootstrapA = blockBootstrapMeanConfidenceInterval(stableReturns, { blockLength: 8, replications: 200, seed: 44 });
const bootstrapB = blockBootstrapMeanConfidenceInterval(stableReturns, { blockLength: 8, replications: 200, seed: 44 });
check(
  "Moving-block bootstrap confidence interval is deterministic and ordered",
  bootstrapA.lower95 <= bootstrapA.upper95 &&
    JSON.stringify(bootstrapA) === JSON.stringify(bootstrapB),
  `95% CI=[${bootstrapA.lower95.toFixed(6)}, ${bootstrapA.upper95.toFixed(6)}]`,
);
check(
  "Genome complexity counts atomic predicates",
  countGenomePredicates(first[0]) >= 2 && Number.isInteger(countGenomePredicates(first[0])),
  `predicates=${countGenomePredicates(first[0])}`,
);

const patienceBaseline = evaluateGenomeOnCandles(first[0], candles, {
  initialCapital: 5_000, quoteOrderUsd: 1_000,
});
const patientBacktest = evaluateGenomeOnCandles(first[0], candles, {
  initialCapital: 5_000, quoteOrderUsd: 1_000, minHoldCandles: 4, cooldownCandles: 3,
});
check(
  "Patient execution enforces minimum holding time and cooldown without changing return-series length",
  patientBacktest.trades.length <= patienceBaseline.trades.length &&
    patientBacktest.trades.every((trade) => trade.exitTime - trade.entryTime >= 4 * 3_600_000) &&
    patientBacktest.periodReturnsPct.length === candles.length - 1,
  `baseline trades=${patienceBaseline.trades.length}, patient trades=${patientBacktest.trades.length}`,
);


const winter=getMarketSession(Date.parse("2026-01-05T14:30:00Z")),summer=getMarketSession(Date.parse("2026-07-06T13:30:00Z"));
check("London/New York overlap is DST-aware",winter.overlap&&summer.overlap&&winter.londonHour===14.5&&winter.newYorkHour===9.5&&summer.londonHour===14.5&&summer.newYorkHour===9.5,"winter and summer overlap");
const sydneyOnly = Date.parse("2026-01-05T00:30:00Z");
const asiaOnly = Date.parse("2026-01-05T02:00:00Z");
check("Sydney session is detected in its local weekday window", getMarketSession(sydneyOnly).sydney, "Sydney local morning");
check("Tokyo/Asia session is detected independently", getMarketSession(asiaOnly).asia, "Tokyo local morning");
check("Session allowlists support Sydney and Asia independently", isSessionAllowed(sydneyOnly, ["sydney"]) && !isSessionAllowed(sydneyOnly, ["asia"]) && isSessionAllowed(asiaOnly, ["asia"]), "Sydney and Tokyo filters");
const sydneyWinter = getMarketSession(Date.parse("2026-01-05T00:00:00Z"));
const sydneySummer = getMarketSession(Date.parse("2026-07-06T00:00:00Z"));
check("Sydney session follows Australian daylight-saving transitions", sydneyWinter.sydneyHour === 11 && sydneySummer.sydneyHour === 10, "UTC-to-Sydney seasonal offset");
const londonOnly=Date.parse("2026-01-05T08:30:00Z");
check("Session allowlists distinguish London from New York",isSessionAllowed(londonOnly,["london"])&&!isSessionAllowed(londonOnly,["new_york"]),"London open, New York closed");
const news=parseNewsEventsCsv("timestamp_utc,impact,event\n2026-01-05T13:30:00Z,high,US CPI\n2026-01-07T15:00:00Z,low,Minor release");
let invalidEventRejected = false;
try {
  isNewsBlackout(Date.parse("2026-01-05T13:00:00Z"), Date.parse("2026-01-05T14:00:00Z"), [
    { timestamp: Number.NaN, impact: "high", event: "Broken event" },
  ]);
} catch {
  invalidEventRejected = true;
}
check("Malformed scheduled news fails closed instead of silently disabling the filter", invalidEventRejected, "invalid event rejected");
check("News calendar parser retains UTC timestamps and impact",news.length===2&&news[0].impact==="high"&&news[1].impact==="low","two parsed events");
check("High-impact event blackout intersects the correct hourly candle",isNewsBlackout(Date.parse("2026-01-05T13:00:00Z"),Date.parse("2026-01-05T14:00:00Z"),news)&&!isNewsBlackout(Date.parse("2026-01-05T14:00:00Z"),Date.parse("2026-01-05T15:00:00Z"),news),"30-minute pre/post window");
const electionNews=parseNewsEventsCsv("timestamp_utc,impact,event,before_minutes,after_minutes\n2026-11-03T00:00:00Z,high,US election,1440,2880");
check("Event-specific blackout windows can cover multi-day election uncertainty",isNewsBlackout(Date.parse("2026-11-02T12:00:00Z"),Date.parse("2026-11-02T13:00:00Z"),electionNews),"24h before / 48h after election window");
const temporalGenome=createGenome({kind:"predicate",feature:"london_ny_overlap",period:5,operator:"gte",threshold:0},{kind:"predicate",feature:"london_ny_overlap",period:5,operator:"lt",threshold:0});
const temporalSignals=computeGenomeSignals(temporalGenome,candles);
check("Genetic DSL evaluates session predicates",temporalSignals.buyCount>0&&temporalSignals.sellCount===0,`buy signals=${temporalSignals.buyCount}`);
const capBacktest=evaluateGenomeOnCandles(temporalGenome,candles,{initialCapital:5000,quoteOrderUsd:1000,maxSinglePositionPct:5});
check("Backtest rejects orders above the live-equivalent exposure cap",capBacktest.metrics.trades===0,`trades=${capBacktest.metrics.trades}`);
const noSession=evaluateGenomeOnCandles(temporalGenome,candles,{initialCapital:5000,quoteOrderUsd:1000,allowedSessions:[]});
check("Session allowlist blocks entries but preserves returns",noSession.metrics.trades===0&&noSession.periodReturnsPct.length===candles.length-1,`trades=${noSession.metrics.trades}`);

console.log(`\nEvolution checks: ${passed} passed / ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
