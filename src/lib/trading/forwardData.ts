import { createHash } from "node:crypto";

export interface ForwardManifest {
  schemaVersion: number;
  source: string;
  symbol: string;
  interval: string;
  frozenCutoffUtc: string;
  collectedAtUtc: string;
  firstCandleOpenTimeUtc: string | null;
  lastCandleOpenTimeUtc: string | null;
  candleCount: number;
  sha256: string;
}

export interface ForwardDatasetValidation {
  ok: boolean;
  errors: string[];
  candleCount: number;
  firstTimestamp: number | null;
  lastTimestamp: number | null;
  sha256: string;
}

const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
  "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000,
};

export function validateForwardDataset(csv: string, manifest: ForwardManifest): ForwardDatasetValidation {
  const errors: string[] = [];
  const intervalMs = INTERVAL_MS[manifest.interval];
  const cutoff = Date.parse(manifest.frozenCutoffUtc);
  const collectedAt = Date.parse(manifest.collectedAtUtc);
  const actualHash = createHash("sha256").update(csv).digest("hex");
  const lines = csv.trimEnd().split(/\r?\n/);
  const header = "timestamp,open,high,low,close,volume";

  if (manifest.schemaVersion !== 1) errors.push("Unsupported manifest schema version");
  if (manifest.source !== "Binance Spot REST API /api/v3/klines") errors.push("Unexpected market data source");
  if (!/^[A-Z0-9]{5,20}$/.test(manifest.symbol)) errors.push("Invalid symbol");
  if (!intervalMs) errors.push("Unsupported interval");
  if (!Number.isFinite(cutoff) || !Number.isFinite(collectedAt) || collectedAt <= cutoff) errors.push("Invalid frozen cutoff or collection timestamp");
  if (lines[0] !== header) errors.push("Unexpected CSV header");
  if (!/^[a-f0-9]{64}$/.test(manifest.sha256) || actualHash !== manifest.sha256) errors.push("CSV SHA-256 does not match manifest");

  const rows = lines.slice(1).filter(Boolean);
  if (rows.length !== manifest.candleCount) errors.push("Manifest candle count mismatch");
  let previous = -1;
  let first: number | null = null;
  let last: number | null = null;

  for (let index = 0; index < rows.length; index++) {
    const cells = rows[index].split(",");
    if (cells.length !== 6) { errors.push(`Malformed CSV row ${index + 2}`); continue; }
    const timestamp = Number(cells[0]);
    const [open, high, low, close, volume] = cells.slice(1).map(Number);
    if (!Number.isSafeInteger(timestamp) || ![open, high, low, close, volume].every(Number.isFinite) ||
        open <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close) ||
        low <= 0 || close <= 0 || volume < 0) {
      errors.push(`Invalid OHLCV values at row ${index + 2}`); continue;
    }
    if (timestamp < cutoff) errors.push(`Candle before frozen cutoff at row ${index + 2}`);
    if (intervalMs && timestamp % intervalMs !== 0) errors.push(`Misaligned candle timestamp at row ${index + 2}`);
    if (previous >= 0 && intervalMs && timestamp !== previous + intervalMs) errors.push(`Candle gap or ordering error at row ${index + 2}`);
    if (Number.isFinite(collectedAt) && intervalMs && timestamp + intervalMs > collectedAt) errors.push(`Unclosed candle at row ${index + 2}`);
    if (first === null) first = timestamp;
    last = timestamp;
    previous = timestamp;
  }

  const firstIso = first === null ? null : new Date(first).toISOString();
  const lastIso = last === null ? null : new Date(last).toISOString();
  if (firstIso !== manifest.firstCandleOpenTimeUtc) errors.push("Manifest first candle timestamp mismatch");
  if (lastIso !== manifest.lastCandleOpenTimeUtc) errors.push("Manifest last candle timestamp mismatch");
  return { ok: errors.length === 0, errors: [...new Set(errors)], candleCount: rows.length,
    firstTimestamp: first, lastTimestamp: last, sha256: actualHash };
}
