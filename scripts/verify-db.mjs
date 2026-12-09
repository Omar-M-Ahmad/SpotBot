import path from "node:path";
import { pathToFileURL } from "node:url";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";

const configuredUrl = process.env.DATABASE_URL || "file:../db/ci.db";
let databaseUrl = configuredUrl;
if (configuredUrl.startsWith("file:")) {
  const raw = configuredUrl.slice("file:".length);
  const queryIndex = raw.indexOf("?");
  const rawPath = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
  const query = queryIndex >= 0 ? raw.slice(queryIndex) : "";
  databaseUrl = `${pathToFileURL(path.resolve(process.cwd(), "prisma", rawPath)).href}${query}`;
}

const adapter = new PrismaBetterSqlite3({ url: databaseUrl }, { timestampFormat: "unixepoch-ms" });
const db = new PrismaClient({ adapter });
let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log(`  PASS — ${name} (${detail})`);
  } else {
    failed++;
    console.error(`  FAIL — ${name} (${detail})`);
  }
}

const botId = `verify_atomic_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;

try {
  console.log("\\n=== SQLite transaction safety ===");
  await db.botConfig.create({
    data: { id: botId, status: "RUNNING", balanceQuote: 10_000 },
  });

  const attempts = await Promise.allSettled([0, 1].map(() =>
    db.$transaction(async (tx) => {
      const claim = await tx.botConfig.updateMany({
        where: { id: botId, status: "RUNNING", positionQty: 0, balanceQuote: 10_000 },
        data: { balanceQuote: 8_999, positionQty: 10, avgEntry: 100, totalFees: 1 },
      });
      if (claim.count !== 1) return false;
      await tx.trade.create({
        data: {
          botId, symbol: "TESTUSDT", side: "BUY", price: 100, qty: 10,
          quoteAmount: 1_000, fee: 1, reason: "atomicity verification", equityAfter: 9_999,
        },
      });
      return true;
    }),
  ));

  const winners = attempts.filter((result) => result.status === "fulfilled" && result.value).length;
  const [state, buyCount] = await Promise.all([
    db.botConfig.findUnique({ where: { id: botId } }),
    db.trade.count({ where: { botId, side: "BUY" } }),
  ]);
  check(
    "Two concurrent fills create one BUY and one portfolio mutation",
    winners === 1 && buyCount === 1 && state?.positionQty === 10 && state.balanceQuote === 8_999,
    `committed=${winners}, buyRows=${buyCount}, rejected=${attempts.filter((x) => x.status === "rejected").length}`,
  );

  let rollbackObserved = false;
  try {
    await db.$transaction(async (tx) => {
      await tx.botConfig.update({ where: { id: botId }, data: { balanceQuote: 8_000 } });
      await tx.trade.create({
        data: {
          botId: "missing_verification_parent", symbol: "TESTUSDT", side: "BUY",
          price: 100, qty: 1, quoteAmount: 100, fee: 0, reason: "must rollback", equityAfter: 100,
        },
      });
    });
  } catch {
    rollbackObserved = true;
  }
  const afterRollback = await db.botConfig.findUnique({ where: { id: botId } });
  check(
    "Failed trade insert rolls back the portfolio update",
    rollbackObserved && afterRollback?.balanceQuote === 8_999,
    `rollback=${rollbackObserved}, balance=${afterRollback?.balanceQuote}`,
  );
} catch (error) {
  check("Database execution safety suite", false, String(error).slice(0, 200));
} finally {
  await db.botConfig.deleteMany({ where: { id: botId } }).catch(() => undefined);
  await db.$disconnect();
}

console.log(`\\n===== Database checks: ${passed} passed / ${failed} failed =====`);
process.exitCode = failed > 0 ? 1 : 0;
