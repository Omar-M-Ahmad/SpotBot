import { allocateEntryFee, applySpotRulesToBuy, applySpotRulesToSell, calculateRoundTripPnl, planBuy, planSell } from "../src/lib/trading/orderMath";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed++;
    console.log(`PASS — ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`FAIL — ${name}${detail ? ` (${detail})` : ""}`);
  }
}

function validBuy(result: ReturnType<typeof planBuy>): boolean {
  return result.ok &&
    Number.isFinite(result.qty) && result.qty > 0 &&
    Number.isFinite(result.execPrice) && result.execPrice > 0 &&
    Number.isFinite(result.notional) && result.notional > 0 &&
    Number.isFinite(result.fee) && result.fee >= 0 &&
    Number.isFinite(result.totalDebit) && result.totalDebit >= 0;
}

function validSell(result: ReturnType<typeof planSell>): boolean {
  return result.ok &&
    Number.isFinite(result.execPrice) && result.execPrice > 0 &&
    Number.isFinite(result.notional) && result.notional > 0 &&
    Number.isFinite(result.fee) && result.fee >= 0 &&
    Number.isFinite(result.netProceeds) && result.netProceeds >= 0;
}

console.log("\n=== Order math: numeric boundaries and accounting invariants ===");

const normalBuy = planBuy({
  cash: 1_000, orderUsd: 250, price: 50_000, feeRate: 0.001, slippageRate: 0.0005,
});
check("Normal buy produces finite positive execution values", validBuy(normalBuy));
check("Buy debit never exceeds requested budget", normalBuy.totalDebit <= 250 + 1e-9);

const filters = { tickSize: 0.01, stepSize: 0.001, minQty: 0.001, maxQty: 100, minNotional: 10, maxNotional: 0 };
const filteredBuy = applySpotRulesToBuy(normalBuy, filters, 0.001, 250);
check("BUY rounds price up and quantity down to exchange increments",
  filteredBuy.ok && Math.abs(filteredBuy.execPrice / filters.tickSize - Math.round(filteredBuy.execPrice / filters.tickSize)) < 1e-8 &&
  Math.abs(filteredBuy.qty / filters.stepSize - Math.round(filteredBuy.qty / filters.stepSize)) < 1e-8);
check("BUY remains inside the requested cash budget", filteredBuy.ok && filteredBuy.totalDebit <= 250 + 1e-9);



const overflowBuy = planBuy({
  cash: 1_000, orderUsd: 250, price: Number.MAX_VALUE, feeRate: 0.001, slippageRate: 0.9,
});
check("Buy rejects overflowed execution price", !overflowBuy.ok);

const underflowBuy = planBuy({
  cash: 1_000, orderUsd: 250, price: Number.MIN_VALUE, feeRate: 0.001, slippageRate: 0,
});
check("Buy rejects an unrepresentable infinite quantity", !underflowBuy.ok);

const normalSell = planSell({ qty: 0.01, price: 50_000, feeRate: 0.001, slippageRate: 0.0005 });
check("Normal sell produces finite positive proceeds", validSell(normalSell));

const filteredSell = applySpotRulesToSell(normalSell, filters);
check("SELL rounds price and quantity down to exchange increments",
  filteredSell.ok && Math.abs(filteredSell.execPrice / filters.tickSize - Math.round(filteredSell.execPrice / filters.tickSize)) < 1e-8 &&
  Math.abs(filteredSell.qty / filters.stepSize - Math.round(filteredSell.qty / filters.stepSize)) < 1e-8);
check("SELL rejects notional below Binance minimum",
  !applySpotRulesToSell(planSell({ qty: 0.00001, price: 50_000, feeRate: 0.001, slippageRate: 0 }), filters).ok);
const cappedFilters = { ...filters, maxNotional: 100 };
check("BUY rejects an order above Binance market maxNotional",
  !applySpotRulesToBuy(normalBuy, cappedFilters, 0.001, 250).ok);
const overflowSell = planSell({
  qty: Number.MAX_VALUE, price: 2, feeRate: 0.001, slippageRate: 0,
});
check("Sell rejects overflowed notional/proceeds", !overflowSell.ok);

let pnlOverflowRejected = false;
try {
  calculateRoundTripPnl({
    qty: Number.MAX_VALUE, entryPrice: 2, entryFee: 0, exitNetProceeds: 1,
  });
} catch (error) {
  pnlOverflowRejected = error instanceof RangeError;
}
check("Round-trip PnL rejects overflowed notional", pnlOverflowRejected);

let invariantFailures = 0;
let seed = 0x5eed1234;
const random = (): number => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
  return seed / 0x1_0000_0000;
};
for (let i = 0; i < 10_000; i++) {
  const cash = 20 + random() * 100_000;
  const requested = 10 + random() * cash;
  const price = 0.01 + random() * 1_000_000;
  const feeRate = random() * 0.02;
  const slippageRate = random() * 0.01;
  const buy = planBuy({ cash, orderUsd: requested, price, feeRate, slippageRate, minNotional: 1 });
  if (buy.ok && (!validBuy(buy) || buy.totalDebit > Math.min(cash, requested) + 1e-7)) {
    invariantFailures++;
  }
}
check("10,000 deterministic buy cases preserve finite values and budget", invariantFailures === 0, `violations=${invariantFailures}`);

const firstFeeSlice = allocateEntryFee({ totalEntryFee: 1, originalQty: 10, soldQty: 4 });
const finalFeeSlice = allocateEntryFee({ totalEntryFee: 1, originalQty: 10, soldQty: 6 });
check("Partial exits allocate the original entry fee exactly once",
  Math.abs(firstFeeSlice + finalFeeSlice - 1) < 1e-12);
let invalidFeeAllocationRejected = false;
try { allocateEntryFee({ totalEntryFee: 1, originalQty: 10, soldQty: 11 }); }
catch (error) { invalidFeeAllocationRejected = error instanceof RangeError; }
check("Entry fee allocation rejects exits beyond the original quantity", invalidFeeAllocationRejected);

console.log(`\nOrder math checks: ${passed} passed / ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
