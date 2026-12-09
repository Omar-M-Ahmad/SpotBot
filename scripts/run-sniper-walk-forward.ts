import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { runSniperBacktest, validateCandles } from "../src/lib/research/sniper/engine";
import type { Candle } from "../src/lib/types";

const args: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) {
  if (!process.argv[i].startsWith("--")) continue;
  const key = process.argv[i].slice(2), value = process.argv[i + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for --${key}`);
  args[key] = value; i++;
}
const input = resolve(args.input ?? "data/BTCUSDT_15m.csv");
const output = resolve(args.output ?? "reports/sniper-walk-forward.json");
const symbol = (args.symbol ?? "BTCUSDT").toUpperCase();
const interval = args.interval ?? "15m";
const candleMinutes = interval === "5m" ? 5 : interval === "15m" ? 15 : interval === "30m" ? 30 : NaN;
const validSessions = ["sydney", "asia", "london", "new_york", "overlap", "off"] as const;
const allowedSessions = args.sessions ? args.sessions.split(",").map((x) => x.trim()) : [];
if (allowedSessions.some((x) => !validSessions.includes(x as typeof validSessions[number]))) throw new Error("Invalid --sessions allowlist");
if (!Number.isFinite(candleMinutes)) throw new Error("Walk-forward supports 5m, 15m, or 30m data");

const lines = (await readFile(input, "utf8")).trim().split(/\r?\n/);
const rows = lines[0].toLowerCase().includes("timestamp") ? lines.slice(1) : lines;
const candles: Candle[] = rows.filter(Boolean).map((line, index) => {
  const values = line.split(",").map(Number);
  if (values.length < 6 || !values.slice(0, 6).every(Number.isFinite)) throw new Error(`Invalid CSV row ${index + 2}`);
  let t = values[0]; if (t < 100_000_000_000) t *= 1000;
  return { t, o: values[1], h: values[2], l: values[3], c: values[4], v: values[5] };
});
validateCandles(candles);

function monthStart(timestamp: number): number {
  const d = new Date(timestamp);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}
function addMonths(timestamp: number, months: number): number {
  const d = new Date(timestamp);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
}
function lowerBound(timestamp: number): number {
  let lo = 0, hi = candles.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (candles[mid].t < timestamp) lo = mid + 1; else hi = mid; }
  return lo;
}

// Fixed defaults only: prior 12 months are the training history and the next 3
// months are a validation/embargo window. The following 3 months are untouched OOS.
const firstMonth = monthStart(candles[0].t);
const lastTimestamp = candles[candles.length - 1].t;
const folds: Array<Record<string, unknown>> = [];
for (let testStart = addMonths(firstMonth, 15), fold = 1; addMonths(testStart, 3) <= lastTimestamp + candleMinutes * 60_000; testStart = addMonths(testStart, 3), fold++) {
  const testEnd = addMonths(testStart, 3);
  const startIndex = lowerBound(testStart), endIndex = lowerBound(testEnd);
  if (endIndex - startIndex < 100) continue;
  const result = runSniperBacktest(candles, {
    candleMinutes,
    evaluationStartIndex: startIndex,
    evaluationEndIndex: endIndex,
    allowedSessions: allowedSessions as import("../src/lib/research/sniper/engine").SessionName[],
  });
  folds.push({
    fold,
    training: { from: new Date(addMonths(testStart, -15)).toISOString(), to: new Date(addMonths(testStart, -3)).toISOString(), months: 12 },
    validation: { from: new Date(addMonths(testStart, -3)).toISOString(), to: new Date(testStart).toISOString(), months: 3 },
    outOfSample: {
      from: new Date(result.dataFrom).toISOString(), to: new Date(result.dataTo).toISOString(),
      candles: endIndex - startIndex,
      returnPct: Number(result.returnPct.toFixed(4)),
      buyHoldReturnPct: Number(result.buyHoldReturnPct.toFixed(4)),
      maxDrawdownPct: Number(result.maxDrawdownPct.toFixed(4)),
      trades: result.trades.length,
      winRatePct: Number(result.winRatePct.toFixed(2)),
      profitFactor: result.profitFactor === null ? null : Number(result.profitFactor.toFixed(4)),
      sharpe: result.sharpe === null ? null : Number(result.sharpe.toFixed(4)),
      totalFees: Number(result.totalFees.toFixed(4)),
      exposurePct: Number(result.exposurePct.toFixed(2)),
    },
  });
}
if (folds.length < 2) throw new Error(`Need at least 2 complete 3-month OOS folds after 15 months of history; found ${folds.length}`);

const returns = folds.map((x) => Number((x.outOfSample as Record<string, number>).returnPct));
const compoundedReturnPct = (returns.reduce((equity, value) => equity * (1 + value / 100), 1) - 1) * 100;
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  symbol, market: "Binance Spot", interval,
  candleCount: candles.length,
  dataFrom: new Date(candles[0].t).toISOString(),
  dataTo: new Date(lastTimestamp).toISOString(),
  method: "Rolling walk-forward diagnostic: 12-month historical training window + 3-month validation/embargo + 3-month untouched OOS test; advance 3 months per fold.",
  parameterPolicy: "DEFAULT_SNIPER_CONFIG fixed across all folds; no optimization or parameter selection on any fold.",
  allowedSessions: allowedSessions.length ? allowedSessions : "ALL",
  sessionFilterSemantics: "Restricts new entries only; open positions remain managed outside allowed sessions.",
  warmupPolicy: "Features use all candles strictly before each OOS start; equity simulation and metrics begin at the OOS start and end at the OOS boundary.",
  initialCapitalPerFold: 10000,
  folds,
  summary: {
    foldCount: folds.length,
    positiveOosFolds: returns.filter((value) => value > 0).length,
    averageOosReturnPct: Number((returns.reduce((a, b) => a + b, 0) / returns.length).toFixed(4)),
    compoundedOosReturnPct: Number(compoundedReturnPct.toFixed(4)),
    note: "Compounded return is a chained diagnostic of independent fixed-capital folds, not a single continuous portfolio equity curve.",
  },
  limitations: [
    "No verified historical economic-news calendar is supplied; all folds are unfiltered for news.",
    "Estimated OHLCV Delta/CVD is not aggressor-side exchange order flow.",
    "This is a fixed-parameter walk-forward diagnostic, not machine-learning training and not evidence of future profitability.",
    "A minimum of two complete OOS folds is required; partial final folds are excluded.",
  ],
};
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify({
  report: output, symbol, interval, candles: candles.length, folds: folds.length,
  positiveOosFolds: report.summary.positiveOosFolds,
  averageOosReturnPct: report.summary.averageOosReturnPct,
  compoundedOosReturnPct: report.summary.compoundedOosReturnPct,
  results: folds.map((fold) => fold.outOfSample),
}, null, 2));
