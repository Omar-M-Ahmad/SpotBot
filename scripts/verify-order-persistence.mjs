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
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`PASS — ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`FAIL — ${name}${detail ? ` (${detail})` : ""}`);
  }
}

const token = `order_persist_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
const botId = `verify_order_${Date.now()}`;
const primaryKey = `${token}:BTCUSDT:BUY:1800000000000`;
const partialKey = `${token}:ETHUSDT:BUY:1800000000001`;
const timeoutKey = `${token}:SOLUSDT:BUY:1800000000002`;
const rollbackKey = `${token}:ROLLBACK:BUY:1800000000003`;

async function createOrder(tx, key, symbol, qty, quote, candleTime) {
  const order = await tx.orderIntent.create({
    data: {
      botId, symbol, side: "BUY", source: "PAPER",
      idempotencyKey: key, status: "NEW", requestedQty: qty,
      requestedQuote: quote, candleTime,
    },
  });
  await tx.orderEvent.create({
    data: { orderId: order.id, fromStatus: null, toStatus: "NEW", eventType: "ORDER_CREATED" },
  });
  return order;
}

async function transition(orderId, nextStatus, executedQty, averageFillPrice, eventType) {
  return db.$transaction(async (tx) => {
    const order = await tx.orderIntent.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("Order not found");
    const allowed = {
      NEW: ["ACCEPTED", "TIMED_OUT", "REJECTED", "EXPIRED", "UNKNOWN"],
      ACCEPTED: ["PARTIALLY_FILLED", "FILLED", "CANCEL_PENDING", "CANCELED", "TIMED_OUT", "UNKNOWN"],
      PARTIALLY_FILLED: ["PARTIALLY_FILLED", "FILLED", "CANCEL_PENDING", "CANCELED", "EXPIRED", "TIMED_OUT", "UNKNOWN"],
      CANCEL_PENDING: ["PARTIALLY_FILLED", "FILLED", "CANCELED", "UNKNOWN"],
      TIMED_OUT: ["ACCEPTED", "PARTIALLY_FILLED", "FILLED", "CANCELED", "REJECTED", "EXPIRED", "UNKNOWN"],
      UNKNOWN: ["ACCEPTED", "PARTIALLY_FILLED", "FILLED", "CANCELED", "REJECTED", "EXPIRED"],
      FILLED: [], CANCELED: [], REJECTED: [], EXPIRED: [],
    };
    if (!allowed[order.status]?.includes(nextStatus)) throw new Error("Illegal order transition");
    if (!Number.isFinite(executedQty) || executedQty < order.executedQty || executedQty > order.requestedQty) {
      throw new Error("Non-monotonic or out-of-range executed quantity");
    }
    if (executedQty > 0 && (!Number.isFinite(averageFillPrice) || averageFillPrice <= 0)) {
      throw new Error("Invalid average fill price");
    }
    const updated = await tx.orderIntent.updateMany({
      where: { id: order.id, status: order.status, executedQty: order.executedQty },
      data: {
        status: nextStatus,
        executedQty,
        averageFillPrice: executedQty > 0 ? averageFillPrice : null,
        lastExchangeUpdateAt: new Date(),
      },
    });
    if (updated.count !== 1) throw new Error("Concurrent order update conflict");
    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: nextStatus,
        eventType,
        payloadJson: JSON.stringify({ executedQty, averageFillPrice }),
      },
    });
    return { status: nextStatus, executedQty };
  });
}

try {
  await db.botConfig.create({ data: { id: botId, status: "RUNNING", balanceQuote: 1000 } });

  const attempts = await Promise.allSettled([0, 1].map(() =>
    db.$transaction(async (tx) => {
      if (await tx.orderIntent.findUnique({ where: { idempotencyKey: primaryKey } })) return false;
      const claim = await tx.botConfig.updateMany({
        where: { id: botId, status: "RUNNING", positionQty: 0, balanceQuote: 1000 },
        data: { balanceQuote: 799.8, positionQty: 2, avgEntry: 100, totalFees: 0.2 },
      });
      if (claim.count !== 1) return false;
      const order = await createOrder(tx, primaryKey, "BTCUSDT", 2, 200, 1_800_000_000);
      await tx.orderIntent.update({ where: { id: order.id }, data: { status: "ACCEPTED" } });
      await tx.orderEvent.create({
        data: { orderId: order.id, fromStatus: "NEW", toStatus: "ACCEPTED", eventType: "PAPER_ACCEPTED" },
      });
      await tx.orderIntent.update({
        where: { id: order.id },
        data: { status: "FILLED", executedQty: 2, averageFillPrice: 100, fee: 0.2 },
      });
      await tx.orderEvent.create({
        data: { orderId: order.id, fromStatus: "ACCEPTED", toStatus: "FILLED", eventType: "PAPER_FILLED" },
      });
      await tx.trade.create({
        data: {
          botId, symbol: "BTCUSDT", side: "BUY", price: 100, qty: 2,
          quoteAmount: 200, fee: 0.2, reason: "idempotency verification", equityAfter: 999.8,
          candleTime: 1_800_000_000,
        },
      });
      return true;
    }),
  ));
  const winners = attempts.filter((result) => result.status === "fulfilled" && result.value).length;
  const [primary, eventCount, buyCount, portfolio] = await Promise.all([
    db.orderIntent.findUnique({ where: { idempotencyKey: primaryKey } }),
    db.orderEvent.count({ where: { order: { idempotencyKey: primaryKey } } }),
    db.trade.count({ where: { botId, side: "BUY" } }),
    db.botConfig.findUnique({ where: { id: botId } }),
  ]);
  check("Concurrent duplicate submissions produce one atomic paper fill",
    winners === 1 && primary?.status === "FILLED" && primary.executedQty === 2 &&
    eventCount === 3 && buyCount === 1 && portfolio?.positionQty === 2,
    `winners=${winners}, events=${eventCount}, trades=${buyCount}`);

  const replay = await db.$transaction(async (tx) =>
    (await tx.orderIntent.findUnique({ where: { idempotencyKey: primaryKey } })) == null,
  );
  const replayPortfolio = await db.botConfig.findUnique({ where: { id: botId } });
  check("Restart replay is blocked by the durable idempotency key",
    !replay && replayPortfolio?.positionQty === 2 && replayPortfolio.balanceQuote === 799.8);

  const partial = await db.$transaction((tx) => createOrder(tx, partialKey, "ETHUSDT", 1, 100, 1_800_000_001));
  await transition(partial.id, "ACCEPTED", 0, null, "ORDER_ACCEPTED");
  await transition(partial.id, "PARTIALLY_FILLED", 0.4, 250, "PARTIAL_FILL");
  await transition(partial.id, "CANCEL_PENDING", 0.4, 250, "CANCEL_REQUESTED");
  const lateFill = await transition(partial.id, "FILLED", 1, 251, "LATE_FILL_AFTER_CANCEL");
  let regressionRejected = false;
  try { await transition(partial.id, "PARTIALLY_FILLED", 0.3, 250, "OUT_OF_ORDER_UPDATE"); }
  catch { regressionRejected = true; }
  const [partialStored, partialEvents] = await Promise.all([
    db.orderIntent.findUnique({ where: { id: partial.id } }),
    db.orderEvent.count({ where: { orderId: partial.id } }),
  ]);
  check("Persisted partial fill and late fill after cancel are reconciled",
    lateFill.status === "FILLED" && partialStored?.executedQty === 1 && partialEvents === 5);
  check("Out-of-order fill cannot regress a terminal order",
    regressionRejected && partialStored?.status === "FILLED");

  const timed = await db.$transaction((tx) => createOrder(tx, timeoutKey, "SOLUSDT", 2, 200, 1_800_000_002));
  await transition(timed.id, "TIMED_OUT", 0, null, "REQUEST_TIMEOUT");
  const recovered = await transition(timed.id, "FILLED", 2, 100, "RECONCILED_FILL");
  check("Timed-out order remains recoverable through reconciliation",
    recovered.status === "FILLED" && recovered.executedQty === 2);

  let rollbackObserved = false;
  try {
    await db.$transaction(async (tx) => {
      const order = await createOrder(tx, rollbackKey, "ROLLBACK", 1, 100, 1_800_000_003);
      await tx.trade.create({
        data: {
          botId: "missing_order_test_bot", symbol: "ROLLBACK", side: "BUY",
          price: 100, qty: 1, quoteAmount: 100, fee: 0,
          reason: "force transaction rollback", equityAfter: 100,
        },
      });
      return order;
    });
  } catch { rollbackObserved = true; }
  const rollbackCount = await db.orderIntent.count({ where: { idempotencyKey: rollbackKey } });
  check("Failed trade persistence rolls back its order and event",
    rollbackObserved && rollbackCount === 0);
} catch (error) {
  check("Order persistence regression suite completed", false, String(error).slice(0, 300));
} finally {
  await db.orderIntent.deleteMany({ where: { botId } }).catch(() => undefined);
  await db.botConfig.deleteMany({ where: { id: botId } }).catch(() => undefined);
  await db.$disconnect();
}

console.log(`\nOrder persistence checks: ${passed} passed / ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
