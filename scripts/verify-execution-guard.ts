import { evaluateSpotBuyGuard, isKillSwitchActive } from "../src/lib/trading/executionGuard";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean): void {
  if (condition) {
    passed++;
    console.log(`PASS — ${name}`);
  } else {
    failed++;
    console.error(`FAIL — ${name}`);
  }
}

const killSwitchOn = await isKillSwitchActive({
  systemState: { findUnique: async () => ({ value: "ON" }) },
});
check("Emergency stop blocks execution at the transaction boundary", killSwitchOn);

const killSwitchOff = await isKillSwitchActive({
  systemState: { findUnique: async () => ({ value: "OFF" }) },
});
check("Execution is not blocked when emergency stop is OFF", !killSwitchOff);

const missingKillSwitch = await isKillSwitchActive({
  systemState: { findUnique: async () => null },
});
check("Missing emergency-stop record defaults to not active", !missingKillSwitch);

const base = {
  cash: 8_000,
  equity: 10_000,
  requestedQuote: 2_000,
  feeRate: 0.001,
  positionQty: 0,
  positionValue: 0,
};

const allowed = evaluateSpotBuyGuard(base);
check("Normal order within 25% equity cap is allowed", allowed.allowed);
check("Maximum quote budget is capped at 25% of equity", allowed.maxQuoteBudget === 2_500);

const oversized = evaluateSpotBuyGuard({ ...base, requestedQuote: 2_501 });
check("Order above exposure cap is rejected", !oversized.allowed);
check("Rejected order explains the exposure cap", oversized.reason?.includes("exposure cap") === true);

const insufficientCash = evaluateSpotBuyGuard({ ...base, cash: 1_000, requestedQuote: 1_001 });
check("Order above available quote balance is rejected", !insufficientCash.allowed);

const openPosition = evaluateSpotBuyGuard({ ...base, positionQty: 0.01, positionValue: 500 });
check("Second Spot position is rejected", !openPosition.allowed);

const nan = evaluateSpotBuyGuard({ ...base, equity: Number.NaN });
check("NaN equity fails closed", !nan.allowed);

const infinity = evaluateSpotBuyGuard({ ...base, requestedQuote: Number.POSITIVE_INFINITY });
check("Infinite order budget fails closed", !infinity.allowed);

const negativeFee = evaluateSpotBuyGuard({ ...base, feeRate: -0.001 });
check("Negative fee rate fails closed", !negativeFee.allowed);

const invalidFee = evaluateSpotBuyGuard({ ...base, feeRate: 1 });
check("Fee rate at or above 100% fails closed", !invalidFee.allowed);

console.log(`\nExecution guard checks: ${passed} passed / ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
