import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type { Candle } from "../src/lib/types";
import { evaluateGenomeOnCandles } from "../src/lib/trading/evolution/backtest";
import { inferCandleIntervalMs, parseNewsEventsCsv, type MarketSession } from "../src/lib/trading/evolution/marketContext";
import { countGenomePredicates } from "../src/lib/trading/evolution/genome";
import { runGenomeSearch } from "../src/lib/trading/evolution/search";
import { runGenomeWalkForwardOnCandles } from "../src/lib/trading/evolution/walkforward";
import {
  blockBootstrapMeanConfidenceInterval,
  calculateDeflatedSharpeRatio,
  calculatePboCscv,
} from "../src/lib/trading/evolution/statistics";

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 2; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for --${key}`);
    args[key] = value;
    i++;
  }
  return args;
}

function timestamp(value: string): number {
  const numeric = Number(value);
  const parsed = Number.isFinite(numeric) ? numeric : Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid candle timestamp: ${value}`);
  if (parsed >= 100_000_000_000_000) return Math.floor(parsed / 1_000);
  return parsed > 0 && parsed < 100_000_000_000 ? parsed * 1_000 : parsed;
}

function parseCandles(csv: string): Candle[] {
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (lines.length < 101) throw new Error("CSV must contain a header and at least 100 candles");
  const headers = lines[0].split(",").map((value) => value.trim().toLowerCase().replace(/^"|"$/g, ""));
  const index = (names: string[]): number => headers.findIndex((header) => names.includes(header));
  const columns = {
    t: index(["t", "time", "timestamp", "open_time", "opentime", "date"]),
    o: index(["o", "open"]), h: index(["h", "high"]), l: index(["l", "low"]),
    c: index(["c", "close"]), v: index(["v", "volume", "vol"]),
  };
  if (Object.values(columns).some((column) => column < 0)) {
    throw new Error("CSV requires timestamp/open/high/low/close/volume columns");
  }
  const candles = lines.slice(1).filter((line) => line.trim().length > 0).map((line, rowIndex) => {
    const cells = line.split(",").map((value) => value.trim().replace(/^"|"$/g, ""));
    const number = (column: number): number => Number(cells[column]);
    const candle: Candle = {
      t: timestamp(cells[columns.t]), o: number(columns.o), h: number(columns.h),
      l: number(columns.l), c: number(columns.c), v: number(columns.v),
    };
    if (![candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite) ||
        candle.o <= 0 || candle.h <= 0 || candle.l <= 0 || candle.c <= 0 || candle.v < 0 ||
        candle.h < Math.max(candle.o, candle.c) || candle.l > Math.min(candle.o, candle.c) ||
        candle.h < candle.l) {
      throw new Error(`Invalid OHLCV values on CSV row ${rowIndex + 2}`);
    }
    return candle;
  });
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].t <= candles[i - 1].t) throw new Error(`Candles must be strictly chronological; row ${i + 2}`);
  }
  return candles;
}

function aggregateUtcDailyReturnsPct(returnsPct:number[],times:number[]):number[]{
 if(returnsPct.length!==times.length)throw Error("Daily return timestamps do not align");
 const daily=new Map<number,{factor:number;bars:number}>();
 for(let i=0;i<returnsPct.length;i++){const day=Math.floor(times[i]/86400000),row=daily.get(day)??{factor:1,bars:0};row.factor*=1+returnsPct[i]/100;row.bars++;daily.set(day,row);}
 return [...daily.entries()].sort((a,b)=>a[0]-b[0]).filter(([,v])=>v.bars===24).map(([,v])=>(v.factor-1)*100);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  if (!args.input) {
    throw new Error("Usage: bun run research:evolution --input data/BTCUSDT_1h.csv [--population 64] [--generations 8] [--seed 20261209]");
  }
  const input = resolve(args.input);
  const raw = await readFile(input);
  const candles = parseCandles(raw.toString("utf8"));
  const populationSize = Number(args.population ?? 64);
  const generations = Number(args.generations ?? 8);
  const seed = Number(args.seed ?? 20261209);
  const minTrades = Number(args["min-trades"] ?? 20);
  const feeRate = Number(args.fee ?? 0.001);
  const slippageRate = Number(args.slippage ?? 0.0005);
  const minHoldCandles = Number(args["min-hold"] ?? 6);
  const cooldownCandles = Number(args.cooldown ?? 6);
  const holdoutFraction=Number(args["holdout-fraction"]??0.2);
  const sessionArg=(args["session-filter"]??"all") as "all"|MarketSession;
  if(!["all","sydney","asia","london","new_york","overlap"].includes(sessionArg))throw Error("--session-filter must be all, sydney, asia, london, new_york, or overlap");
  const newsBefore=Number(args["news-before-minutes"]??30),newsAfter=Number(args["news-after-minutes"]??30);
  if(![newsBefore,newsAfter].every(Number.isFinite)||newsBefore<0||newsBefore>1440||newsAfter<0||newsAfter>1440)throw Error("News blackout windows must be between 0 and 1440 minutes");
  if (!args.events && args["allow-missing-news-calendar"] !== "true") {
    throw new Error("A timestamped historical news calendar is required. Supply --events path.csv with --news-calendar-source, --news-calendar-from and --news-calendar-to, or explicitly pass --allow-missing-news-calendar true for an unfiltered exploratory run.");
  }
  const newsEvents=args.events?parseNewsEventsCsv(await readFile(resolve(args.events),"utf8")):[];
  if (args.events && newsEvents.length === 0) throw new Error("News calendar contains no events; verify the file and date coverage before research.");
  let newsCalendarMetadata: { source: string; from: number; to: number } | null = null;
  if (args.events) {
    const source = args["news-calendar-source"]?.trim();
    const fromText = args["news-calendar-from"] ?? "";
    const toText = args["news-calendar-to"] ?? "";
    const hasExplicitZone = (value: string) => /(Z|[+-]\\d{2}:?\\d{2})$/i.test(value);
    if (!source || !fromText || !toText || !hasExplicitZone(fromText) || !hasExplicitZone(toText)) {
      throw new Error("News calendar requires --news-calendar-source and explicit-offset --news-calendar-from/--news-calendar-to timestamps.");
    }
    const from = Date.parse(fromText);
    const to = Date.parse(toText);
    const candleIntervalMs = inferCandleIntervalMs(candles.map((candle) => candle.t));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from ||
        from > candles[0].t || to < candles[candles.length - 1].t + candleIntervalMs) {
      throw new Error("Declared news-calendar coverage must span the complete candle history, including the final candle interval.");
    }
    newsCalendarMetadata = { source, from, to };
  }
  if (!Number.isFinite(holdoutFraction) || holdoutFraction < 0.1 || holdoutFraction > 0.3) {
    throw new Error("--holdout-fraction must be between 0.1 and 0.3");
  }
  const holdoutStart = Math.floor(candles.length * (1 - holdoutFraction));
  if (holdoutStart < 1_000 || candles.length - holdoutStart < 500) {
    throw new Error("Development and diagnostic holdout must each contain enough candles");
  }
  const development = candles.slice(0, holdoutStart);
  const backtest={initialCapital:10000,quoteOrderUsd:2000,feeRate,slippageRate,minHoldCandles,cooldownCandles,maxSinglePositionPct:25,
    allowedSessions:sessionArg==="all"?undefined:[sessionArg],newsEvents,newsBlackoutBeforeMinutes:newsBefore,newsBlackoutAfterMinutes:newsAfter};

  // Development-only chronological validation. The final diagnostic segment is excluded.
  const nestedWalkForward = runGenomeWalkForwardOnCandles(development, {
    folds: 4, initialTrainFraction: 0.5, populationSize: Math.min(populationSize, 32),
    generations: Math.min(generations, 4), seed, minTrades, backtest,
  });

  // Freeze one candidate after development search; no holdout candle is used for selection.
  const search = runGenomeSearch(development, {
    populationSize, generations, seed, minTrades, backtest,
  });
  const selected = search.evolution.best.genome;
  const holdout = evaluateGenomeOnCandles(selected, candles, {
    ...backtest, evaluationStartIndex: holdoutStart,
  });
  const noPatienceControl=evaluateGenomeOnCandles(selected,candles,{...backtest,evaluationStartIndex:holdoutStart,minHoldCandles:0,cooldownCandles:0});

  // CSCV is calculated on a frozen finalist pool and equal contiguous development slices.
  // Because these finalists were evolved using the full development period, this is a
  // conditional diagnostic, not an unbiased estimate of the entire adaptive search process.
  const finalistPool = search.evolution.population;
  const sliceCount = 8;
  const sliceSize = Math.floor(development.length / sliceCount);
  const candidateReturns = finalistPool.map((individual) => {
    const row: number[] = [];
    for (let slice = 0; slice < sliceCount; slice++) {
      const start = slice * sliceSize;
      const end = slice === sliceCount - 1 ? development.length : (slice + 1) * sliceSize;
      const prefix = development.slice(0, end);
      const result = evaluateGenomeOnCandles(individual.genome, prefix, {
        ...backtest, evaluationStartIndex: start,
      });
      row.push(result.metrics.returnPct);
    }
    return row;
  });
  const pbo = calculatePboCscv(candidateReturns);
  const dailyReturnsPct=aggregateUtcDailyReturnsPct(holdout.periodReturnsPct,candles.slice(holdoutStart).map(c=>c.t));
  const dsr = calculateDeflatedSharpeRatio(
    dailyReturnsPct.map((value) => value / 100),
    Math.max(1, search.trialsEvaluated),
    0,
  );
  const bootstrap = blockBootstrapMeanConfidenceInterval(
    dailyReturnsPct,
    { blockLength: 3, replications: 2_000, seed },
  );

  const report = {
    schemaVersion: 2,
    engine: "SpotBot NSGA-II statistical validation",
    createdAt: new Date().toISOString(),
    source: {
      file: basename(input), sha256: createHash("sha256").update(raw).digest("hex"),
      candles: candles.length, from: candles[0].t, to: candles[candles.length - 1].t,
    },
    config: {
      populationSize, generations, seed, minTrades, feeRate, slippageRate,
      minHoldCandles,cooldownCandles,holdoutFraction,pboSlices:sliceCount,sessionFilter:sessionArg,maxSinglePositionPct:25,
      newsEventsLoaded:newsEvents.length,newsBlackoutBeforeMinutes:newsBefore,newsBlackoutAfterMinutes:newsAfter,
      newsCalendar:newsCalendarMetadata ? { source:newsCalendarMetadata.source, coverageFrom:newsCalendarMetadata.from, coverageTo:newsCalendarMetadata.to, declaredCoverage:"covers all candles and the final candle interval; source completeness remains externally auditable" } : null,
      newsCalendarCoverage:args.events?"user-supplied timestamped calendar with declared full-range coverage":"EXPLICITLY_DISABLED_FOR_EXPLORATORY_RUN",
      missingNewsCalendarOverride:args["allow-missing-news-calendar"] === "true",
    },
    development: {
      from: development[0].t, to: development[development.length - 1].t,
      nestedWalkForward,
      search: {
        trialsEvaluated: search.trialsEvaluated,
        paretoFrontSize: search.evolution.paretoFront.length,
        selectedGenomeId: selected.id,
        selectedPredicateCount: countGenomePredicates(selected),
        selectedTrainMetrics: search.bestBacktest.metrics,
      },
      pbo: {
        ...pbo,
        candidatePool: "final evolved population",
        interpretation: "Conditional PBO on a frozen finalist pool. The pool was evolved on the full development period, so this is not an unbiased estimate of the complete adaptive search process.",
      },
    },
    historicalDiagnosticHoldout: {
      from: candles[holdoutStart].t, to: candles[candles.length - 1].t,
      candles: candles.length - holdoutStart,
      classification: "NOT_PRISTINE: this historical dataset and its aggregate results were inspected in prior research. Do not treat this as a confirmatory final test.",
      selectedStrategy: {
        genomeId: selected.id, predicateCount: countGenomePredicates(selected),
        metrics: holdout.metrics, periodObservations: dailyReturnsPct.length, period: "complete UTC calendar days, compounded from hourly portfolio returns",
        dsr,
        threeDayBlockBootstrapMeanDailyReturnPct: bootstrap,
      },
      sameGenomeWithoutPatienceControl: {
        metrics: noPatienceControl.metrics,
        minHoldCandles: 0, cooldownCandles: 0,
      },
    },
    acceptance: {
      statisticalImplementation: "implemented",
      cscvPbo: "computed conditionally on frozen finalists; full-search unbiased PBO remains limited",
      deflatedSharpe: "computed using complete UTC calendar-day portfolio returns and unique evaluated genome count",
      finalUntouchedHoldout: "NOT_AVAILABLE; requires future candles collected after the research cutoff and frozen before inspection",
      tradingApproval: false,
    },
    interpretation: "Research diagnostics only. Neither a positive DSR nor a low PBO proves future profitability. The historical holdout is diagnostic, not pristine.",
  };
  const output = resolve(args.output ?? "reports/genetic-statistical-validation.json");
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`Statistical research complete: ${candles.length} candles; development=${development.length}; diagnostic holdout=${candles.length - holdoutStart}`);
  console.log(`PBO (conditional finalist pool): ${(pbo.pbo * 100).toFixed(2)}% across ${pbo.splits} CSCV splits`);
  console.log(`DSR probability (daily returns): ${(dsr.deflatedSharpeRatio * 100).toFixed(2)}%; trials=${dsr.trials}; daily observations=${dsr.observations}`);
  console.log(`Diagnostic holdout return: ${holdout.metrics.returnPct.toFixed(3)}%; trades=${holdout.metrics.trades}; max DD=${holdout.metrics.maxDrawdownPct.toFixed(3)}%`);
  console.log(`Daily mean-return CI (3-day blocks): [${bootstrap.lower95.toFixed(6)}%, ${bootstrap.upper95.toFixed(6)}%]`);
  console.log(`Session filter: ${sessionArg}; high-impact events loaded: ${newsEvents.length}; blackout=${newsBefore}m before / ${newsAfter}m after`);
  if(!args.events)console.log("WARNING: NEWS FILTER DISABLED BY EXPLICIT OVERRIDE; results are not news-adjusted.");
  console.log(`Patience profile: hold ${minHoldCandles} candles; cooldown ${cooldownCandles} candles`);
  console.log(`Same genome without patience: return=${noPatienceControl.metrics.returnPct.toFixed(3)}%, trades=${noPatienceControl.metrics.trades}, max DD=${noPatienceControl.metrics.maxDrawdownPct.toFixed(3)}%`);
  console.log(`Selected genome complexity: ${countGenomePredicates(selected)} predicates; training trades=${search.bestBacktest.metrics.trades}`);
  console.log("Final untouched holdout: NOT AVAILABLE — requires future data beyond the inspected historical sample.");
  console.log(`Report: ${output}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
