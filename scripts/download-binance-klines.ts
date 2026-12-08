import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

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
const validIntervals = /^(1|3|5|15|30)m$|^(1|2|4|6|8|12)h$|^(1|3)d$|^1w$|^1mo$/;
if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error("Invalid Binance symbol");
if (!validIntervals.test(interval)) throw new Error("Unsupported Binance archive interval");
if (!Number.isFinite(years) || years <= 0 || years > 10) throw new Error("years must be between 0 and 10");

const now = new Date();
const endMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const start = new Date(endMonth);
start.setUTCFullYear(start.getUTCFullYear() - Math.ceil(years));
const temp = await mkdtemp(join(tmpdir(), "spotbot-binance-"));
const rows = new Map<number, string>();
let downloaded = 0;

try {
  for (const month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
       month < endMonth;
       month.setUTCMonth(month.getUTCMonth() + 1)) {
    const year = month.getUTCFullYear();
    const monthNumber = String(month.getUTCMonth() + 1).padStart(2, "0");
    const fileName = `${symbol}-${interval}-${year}-${monthNumber}.zip`;
    const base = `https://data.binance.vision/data/spot/monthly/klines/${symbol}/${interval}/${fileName}`;
    const response = await fetch(base, { signal: AbortSignal.timeout(60_000) });
    if (response.status === 404) {
      console.log(`Archive not published; skipped ${fileName}`);
      continue;
    }
    if (!response.ok) throw new Error(`Binance archive returned HTTP ${response.status} for ${fileName}`);
    const zip = Buffer.from(await response.arrayBuffer());
    const checksumResponse = await fetch(`${base}.CHECKSUM`, { signal: AbortSignal.timeout(30_000) });
    if (!checksumResponse.ok) throw new Error(`Could not retrieve checksum for ${fileName}`);
    const expectedHash = (await checksumResponse.text()).trim().split(/\s+/)[0].toLowerCase();
    const actualHash = createHash("sha256").update(zip).digest("hex");
    if (actualHash !== expectedHash) throw new Error(`Checksum mismatch for ${fileName}`);

    const zipPath = join(temp, fileName);
    await writeFile(zipPath, zip);
    const csv = execFileSync("unzip", ["-p", zipPath], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    for (const line of csv.trim().split(/\r?\n/)) {
      if (!line) continue;
      const cells = line.split(",");
      if (cells.length < 6) throw new Error(`Malformed kline row in ${fileName}`);
      let openTime = Number(cells[0]);
      if (!Number.isFinite(openTime)) throw new Error(`Invalid timestamp in ${fileName}`);
      // Binance Spot archives use microseconds from 2025-01-01 onward.
      if (openTime >= 100_000_000_000_000) openTime = Math.floor(openTime / 1_000);
      else if (openTime < 100_000_000_000) openTime *= 1_000;
      const values = cells.slice(1, 6).map((value) => value.trim());
      if (!values.every((value) => Number.isFinite(Number(value)))) {
        throw new Error(`Invalid OHLCV data in ${fileName}`);
      }
      rows.set(openTime, [openTime, ...values].join(","));
    }
    downloaded++;
    console.log(`Verified ${fileName}; accumulated candles=${rows.size}`);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
if (ordered.length < 100) throw new Error("Fewer than 100 verified Binance Spot candles were downloaded");
await mkdir(dirname(output), { recursive: true });
await writeFile(output, ["timestamp,open,high,low,close,volume", ...ordered].join("\n") + "\n", "utf8");
console.log(`Saved ${ordered.length} verified ${symbol} Spot ${interval} candles from ${downloaded} monthly archives to ${output}`);
