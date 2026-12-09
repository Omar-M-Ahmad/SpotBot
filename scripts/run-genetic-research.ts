import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type { Candle } from "../src/lib/types";
import { runGenomeWalkForwardOnCandles } from "../src/lib/trading/evolution/walkforward";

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
    o: index(["o", "open"]),
    h: index(["h", "high"]),
    l: index(["l", "low"]),
    c: index(["c", "close"]),
    v: index(["v", "volume", "vol"]),
  };
  if (Object.values(columns).some((column) => column < 0)) {
    throw new Error("CSV requires timestamp/open/high/low/close/volume columns");
  }
  return lines.slice(1).filter((line) => line.trim().length > 0).map((line, rowIndex) => {
    const cells = line.split(",").map((value) => value.trim().replace(/^"|"$/g, ""));
    const number = (column: number): number => Number(cells[column]);
    const candle: Candle = {
      t: timestamp(cells[columns.t]),
      o: number(columns.o),
      h: number(columns.h),
      l: number(columns.l),
      c: number(columns.c),
      v: number(columns.v),
    };
    if (![candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite)) {
      throw new Error(`Invalid OHLCV value on CSV row ${rowIndex + 2}`);
    }
    return candle;
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  if (!args.input) {
    throw new Error("Usage: bun run research:evolution --input data/BTCUSDT_1h.csv [--population 100] [--generations 10] [--folds 3] [--seed 20261208]");
  }
  const input = resolve(args.input);
  const raw = await readFile(input);
  const candles = parseCandles(raw.toString("utf8"));
  const populationSize = Number(args.population ?? 100);
  const generations = Number(args.generations ?? 10);
  const folds = Number(args.folds ?? 3);
  const seed = Number(args.seed ?? 20261208);
  const minTrades = Number(args["min-trades"] ?? 20);
  const feeRate = Number(args.fee ?? 0.001);
  const slippageRate = Number(args.slippage ?? 0.0005);
  const result = runGenomeWalkForwardOnCandles(candles, {
    folds,
    initialTrainFraction: 0.5,
    populationSize,
    generations,
    seed,
    minTrades,
    backtest: { initialCapital: 10_000, quoteOrderUsd: 2_000, feeRate, slippageRate },
  });
  const report = {
    schemaVersion: 1,
    engine: "SpotBot NSGA-II genetic walk-forward",
    createdAt: new Date().toISOString(),
    source: {
      file: basename(input),
      sha256: createHash("sha256").update(raw).digest("hex"),
      candles: candles.length,
      from: candles[0].t,
      to: candles[candles.length - 1].t,
    },
    config: { populationSize, generations, folds, seed, minTrades, feeRate, slippageRate },
    result,
    interpretation: "Research output only. OOS performance is historical and does not establish future profitability.",
  };
  const output = resolve(args.output ?? "reports/genetic-walkforward.json");
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`Research complete: ${candles.length} candles, ${folds} OOS folds`);
  console.log(`Mean OOS return: ${result.aggregate.oosMeanReturnPct.toFixed(3)}%`);
  console.log(`Worst OOS return: ${result.aggregate.worstFoldReturnPct.toFixed(3)}%`);
  console.log(`Positive folds: ${result.aggregate.positiveFolds}/${folds}`);
  console.log(`Benchmark mean return: ${result.aggregate.benchmarkMeanReturnPct.toFixed(3)}%`);
  console.log(`Strategy beat benchmark: ${result.aggregate.benchmarkOutperformanceFolds}/${folds} folds`);
  console.log(`Training trade floor met: ${result.aggregate.trainingTradeFloorMetFolds}/${folds} folds (minimum ${minTrades})`);
  console.log(`Report: ${output}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
