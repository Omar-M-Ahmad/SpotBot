import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const SYMBOL = (process.env.FORWARD_SYMBOL ?? "BTCUSDT").toUpperCase();
const INTERVAL = process.env.FORWARD_INTERVAL ?? "1h";
const CUTOFF = Date.parse(process.env.FORWARD_CUTOFF ?? "2026-12-01T00:00:00.000Z");
const OUTPUT = resolve(process.env.FORWARD_OUTPUT ?? "data/forward/BTCUSDT_1h.csv");
const MANIFEST = resolve(process.env.FORWARD_MANIFEST ?? "data/forward/manifest.json");
const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
  "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000,
};
const intervalMs = INTERVAL_MS[INTERVAL];
if (!/^[A-Z0-9]{5,20}$/.test(SYMBOL) || !intervalMs || !Number.isFinite(CUTOFF)) {
  throw new Error("Invalid forward-collection configuration");
}

const header = "timestamp,open,high,low,close,volume";
await mkdir(dirname(OUTPUT), { recursive: true });
let existing = "";
try {
  existing = await readFile(OUTPUT, "utf8");
} catch {
  existing = header + "\n";
}
const lines = existing.trim().split(/\r?\n/);
if (lines[0] !== header) throw new Error("Unexpected forward dataset header");
const rows = new Map<number, string>();
let previous = -1;
for (const line of lines.slice(1)) {
  if (!line) continue;
  const cells = line.split(",");
  if (cells.length !== 6) throw new Error("Malformed existing forward candle");
  const timestamp = Number(cells[0]);
  const values = cells.slice(1).map(Number);
  if (!Number.isSafeInteger(timestamp) || !values.every(Number.isFinite) ||
      values[0] <= 0 || values[1] < Math.max(values[0], values[3], values[4]) ||
      values[2] > Math.min(values[0], values[1], values[4]) || values[3] < 0 || values[4] < 0) {
    throw new Error("Invalid existing OHLCV candle");
  }
  if (timestamp <= previous || rows.has(timestamp)) throw new Error("Duplicate or unordered forward candle");
  if (previous >= 0 && timestamp !== previous + intervalMs) {
    throw new Error(`Gap in existing forward dataset: ${previous} -> ${timestamp}`);
  }
  rows.set(timestamp, line);
  previous = timestamp;
}

const now = Date.now();
const startTime = previous >= 0 ? previous + intervalMs : CUTOFF;
const endTime = now - intervalMs;
if (startTime <= endTime) {
  const url = new URL("https://api.binance.com/api/v3/klines");
  url.searchParams.set("symbol", SYMBOL);
  url.searchParams.set("interval", INTERVAL);
  url.searchParams.set("startTime", String(startTime));
  url.searchParams.set("endTime", String(endTime));
  url.searchParams.set("limit", "1000");
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Binance Spot API returned HTTP ${response.status}`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error("Unexpected Binance kline response");

  for (const item of payload) {
    if (!Array.isArray(item) || item.length < 7) throw new Error("Malformed Binance kline payload");
    const timestamp = Number(item[0]);
    const values = item.slice(1, 6).map(Number);
    const closeTime = Number(item[6]);
    if (!Number.isSafeInteger(timestamp) || !Number.isFinite(closeTime) ||
        closeTime >= now || !values.every(Number.isFinite) ||
        values[0] <= 0 || values[1] < Math.max(values[0], values[3], values[4]) ||
        values[2] > Math.min(values[0], values[1], values[4]) || values[3] < 0 || values[4] < 0) {
      throw new Error("Invalid or still-open Binance Spot candle");
    }
    if (timestamp < CUTOFF) throw new Error("Binance returned a candle before the frozen forward cutoff");
    if (rows.has(timestamp)) continue;
    if (previous >= 0 && timestamp !== previous + intervalMs) {
      throw new Error(`Forward collection gap detected: expected ${previous + intervalMs}, got ${timestamp}`);
    }
    const row = [timestamp, ...values].join(",");
    rows.set(timestamp, row);
    previous = timestamp;
  }
}

const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
const csv = header + "\n" + (ordered.length ? ordered.join("\n") + "\n" : "");
const sha256 = createHash("sha256").update(csv).digest("hex");
await writeFile(OUTPUT, csv, "utf8");
const manifest = {
  schemaVersion: 1,
  source: "Binance Spot REST API /api/v3/klines",
  symbol: SYMBOL,
  interval: INTERVAL,
  frozenCutoffUtc: new Date(CUTOFF).toISOString(),
  collectedAtUtc: new Date().toISOString(),
  firstCandleOpenTimeUtc: ordered.length ? new Date(Number(ordered[0].split(",")[0])).toISOString() : null,
  lastCandleOpenTimeUtc: ordered.length ? new Date(Number(ordered[ordered.length - 1].split(",")[0])).toISOString() : null,
  candleCount: ordered.length,
  sha256,
};
await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(JSON.stringify(manifest, null, 2));
