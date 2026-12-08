import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const args: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) {
  if (!process.argv[i].startsWith("--")) continue;
  const key = process.argv[i].slice(2);
  const value = process.argv[i + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for --${key}`);
  args[key] = value;
  i++;
}

const symbol = (args.symbol ?? "BTCUSDT").toUpperCase();
const interval = args.interval ?? "1h";
const years = Number(args.years ?? 5);
const output = resolve(args.output ?? `data/${symbol}_${interval}.csv`);
const validIntervals = /^(1|3|5|15|30)m$|^(1|2|4|6|8|12)h$|^(1|3)d$|^1w$|^1M$/;
if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error("Invalid Binance symbol");
if (!validIntervals.test(interval)) throw new Error("Unsupported Binance kline interval");
if (!Number.isFinite(years) || years <= 0 || years > 10) throw new Error("years must be between 0 and 10");

const endTime = Date.now();
let cursor = endTime - years * 365.25 * 24 * 60 * 60 * 1_000;
const rows: string[] = ["timestamp,open,high,low,close,volume"];
let pages = 0;
while (cursor < endTime) {
  const url = new URL("https://api.binance.com/api/v3/klines");
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("interval", interval);
  url.searchParams.set("startTime", String(Math.floor(cursor)));
  url.searchParams.set("endTime", String(endTime));
  url.searchParams.set("limit", "1000");

  let response: Response | undefined;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (response.ok) break;
      if (response.status !== 429 && response.status < 500) {
        throw new Error(`Binance API returned HTTP ${response.status}: ${await response.text()}`);
      }
    } catch (error) {
      if (attempt === 4) throw error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 1_000));
  }
  if (!response?.ok) throw new Error("Binance historical data request failed after retries");
  const batch = await response.json() as unknown[][];
  if (batch.length === 0) break;
  for (const kline of batch) {
    rows.push([kline[0], kline[1], kline[2], kline[3], kline[4], kline[5]].join(","));
  }
  pages++;
  const nextCursor = Number(batch[batch.length - 1][0]) + 1;
  if (!Number.isFinite(nextCursor) || nextCursor <= cursor) throw new Error("Binance pagination did not advance");
  cursor = nextCursor;
  console.log(`Downloaded page ${pages}; candles=${rows.length - 1}`);
  if (batch.length < 1_000) break;
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
}

if (rows.length < 101) throw new Error("Binance returned fewer than 100 candles; refusing to write an incomplete dataset");
await mkdir(dirname(output), { recursive: true });
await writeFile(output, rows.join("\n") + "\n", "utf8");
console.log(`Saved ${rows.length - 1} ${symbol} ${interval} candles to ${output}`);
