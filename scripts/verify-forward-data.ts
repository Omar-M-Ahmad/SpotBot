import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateForwardDataset, type ForwardManifest } from "../src/lib/trading/forwardData";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean): void {
  if (condition) { passed++; console.log(`PASS — ${name}`); }
  else { failed++; console.error(`FAIL — ${name}`); }
}

const intervalMs = 3_600_000;
const cutoff = Date.parse("2026-12-01T00:00:00.000Z");
const collectedAt = cutoff + intervalMs * 4;
const rows = [0, 1, 2].map((i) => [cutoff + i * intervalMs, 100 + i, 105 + i, 99 + i, 103 + i, 12.5 + i].join(","));
const csv = "timestamp,open,high,low,close,volume\n" + rows.join("\n") + "\n";
const manifest: ForwardManifest = {
  schemaVersion: 1, source: "Binance Spot REST API /api/v3/klines", symbol: "BTCUSDT", interval: "1h",
  frozenCutoffUtc: new Date(cutoff).toISOString(), collectedAtUtc: new Date(collectedAt).toISOString(),
  firstCandleOpenTimeUtc: new Date(cutoff).toISOString(),
  lastCandleOpenTimeUtc: new Date(cutoff + 2 * intervalMs).toISOString(),
  candleCount: rows.length, sha256: createHash("sha256").update(csv).digest("hex"),
};

check("قبول ملف صحيح وبصمة SHA-256 مطابقة", validateForwardDataset(csv, manifest).ok);
check("رفض التلاعب بمحتوى CSV", !validateForwardDataset(csv.replace("100,105", "100,106"), manifest).ok);
const gapCsv = "timestamp,open,high,low,close,volume\n" + [rows[0], rows[2]].join("\n") + "\n";
check("رفض الفجوات الزمنية", !validateForwardDataset(gapCsv, { ...manifest, candleCount: 2,
  sha256: createHash("sha256").update(gapCsv).digest("hex") }).ok);
check("رفض الشمعة السابقة لتاريخ القطع", !validateForwardDataset(csv, {
  ...manifest, frozenCutoffUtc: new Date(cutoff + intervalMs).toISOString(),
}).ok);
check("رفض الشمعة غير المغلقة وقت الجمع", !validateForwardDataset(csv, {
  ...manifest, collectedAtUtc: new Date(cutoff + 2 * intervalMs + 1).toISOString(),
}).ok);

const directory = await mkdtemp(join(tmpdir(), "spotbot-forward-"));
try {
  const dataPath = join(directory, "BTCUSDT_1h.csv");
  const manifestPath = join(directory, "manifest.json");
  await writeFile(dataPath, csv);
  await writeFile(manifestPath, JSON.stringify(manifest));
  const loadedCsv = await readFile(dataPath, "utf8");
  const loadedManifest = JSON.parse(await readFile(manifestPath, "utf8")) as ForwardManifest;
  check("قراءة CSV وManifest من القرص", validateForwardDataset(loadedCsv, loadedManifest).ok);
} finally { await rm(directory, { recursive: true, force: true }); }

console.log(`\nForward data validation: ${passed} passed / ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
