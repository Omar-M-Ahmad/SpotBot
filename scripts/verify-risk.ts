import { db } from "../src/lib/db";
import { assessRisk, anyCriticalFlag, type RiskContextInput } from "../src/lib/trading/risk";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail: string): void {
  if (ok) {
    passed++;
    console.log(`PASS — ${name} (${detail})`);
  } else {
    failed++;
    console.error(`FAIL — ${name} (${detail})`);
  }
}

const now = 1_800_000_000_000;
const base: RiskContextInput = {
  botId: "risk-verification",
  interval: "1h",
  lastClosedCandleTime: now - 60 * 60_000,
  serverNow: now,
  initialCapital: 10_000,
  balanceQuote: 8_000,
  positionQty: 0.02,
  equity: 10_000,
  dailyPnlToday:0,
  dailyStartEquity:10_000,
  peakEquity:10_000,
  positionUnrealizedPnl:0,
  positionCostBasis:1_000,
};

const original = Object.getOwnPropertyDescriptor(db.systemState, "findUnique");
Object.defineProperty(db.systemState, "findUnique", {
  configurable: true,
  value: async () => null,
});

try {
  console.log("\n=== Risk engine fail-closed regression tests ===");

  const healthy = await assessRisk(base);
  check("Valid portfolio and fresh candle are accepted", !anyCriticalFlag(healthy), "no critical flags");

  const nanEquity = await assessRisk({ ...base, equity: Number.NaN });
  check("NaN equity blocks trading", nanEquity.balanceInvalid, "equity=NaN");

  const infiniteEquity = await assessRisk({ ...base, equity: Number.POSITIVE_INFINITY });
  check("Infinite equity blocks trading", infiniteEquity.balanceInvalid, "equity=Infinity");

  const invalidPosition = await assessRisk({ ...base, positionQty: Number.NaN });
  check("Non-finite position quantity blocks trading", invalidPosition.balanceInvalid, "positionQty=NaN");

  const negativePosition = await assessRisk({ ...base, positionQty: -0.01 });
  check("Negative position quantity blocks trading", negativePosition.balanceInvalid, "positionQty<0");

  const negativeCash = await assessRisk({ ...base, balanceQuote: -1 });
  check("Negative quote balance blocks trading", negativeCash.balanceInvalid, "balanceQuote<0");

  const invalidCapital = await assessRisk({ ...base, initialCapital: 0 });
  check("Zero initial capital blocks trading", invalidCapital.balanceInvalid, "initialCapital=0");

  const invalidDailyPnl=await assessRisk({...base,dailyPnlToday:Number.NaN});
  check("Non-finite daily PnL blocks trading",invalidDailyPnl.balanceInvalid,"dailyPnlToday=NaN");
  const floatingLoss=await assessRisk({...base,dailyPnlToday:-501});
  check("Daily loss limit includes mark-to-market losses",floatingLoss.dailyLossBreached,"daily equity loss=-5.01%");
  const dailyLimit=await assessRisk({...base,dailyPnlToday:-500});
  check("Daily loss threshold is inclusive at 5% of day-start equity",dailyLimit.dailyLossBreached,"daily equity loss=-5.00%");
  const invalidBaseline=await assessRisk({...base,dailyStartEquity:0});
  check("Invalid day-start equity blocks trading",invalidBaseline.balanceInvalid,"dailyStartEquity=0");

  const futureCandle = await assessRisk({ ...base, lastClosedCandleTime: now + 120_000 });
  check("Future candle timestamp blocks trading", futureCandle.staleData, "timestamp is 2 minutes ahead");

  const staleCandle = await assessRisk({ ...base, lastClosedCandleTime: now - 4 * 60 * 60_000 });
  check("Stale candle blocks trading", staleCandle.staleData, "candle age exceeds 3 intervals");

  const belowDrawdown = await assessRisk({ ...base, equity: 8_001, peakEquity: 10_000 });
  check("Drawdown below the 20% threshold does not suspend trading", !belowDrawdown.drawdownBreached, "drawdown=19.99%");
  const exactDrawdown = await assessRisk({ ...base, equity: 8_000, peakEquity: 10_000 });
  check("Drawdown threshold is inclusive at 20%", exactDrawdown.drawdownBreached, "drawdown=20.00%");

  const zeroEquity = await assessRisk({ ...base, equity: 0, peakEquity: 10_000 });
  check("Zero equity triggers the drawdown limit", zeroEquity.drawdownBreached, "drawdown=100%");

  const belowPositionStop = await assessRisk({ ...base, positionUnrealizedPnl: -29.99 });
  check("Position loss below the 3% stop threshold is allowed", !belowPositionStop.positionLossBreached, "loss=2.999%");
  const exactPositionStop = await assessRisk({ ...base, positionUnrealizedPnl: -30 });
  check("Position stop threshold is inclusive at 3%", exactPositionStop.positionLossBreached, "loss=3.00%");
  const invalidPositionCost = await assessRisk({ ...base, positionCostBasis: 0 });
  check("Open position without a valid cost basis blocks trading", invalidPositionCost.balanceInvalid, "positionCostBasis=0");

  const invalidPeak = await assessRisk({ ...base, peakEquity: Number.NaN });
  check("Non-finite peak equity blocks trading", invalidPeak.balanceInvalid, "peakEquity=NaN");
} finally {
  if (original) Object.defineProperty(db.systemState, "findUnique", original);
  else Reflect.deleteProperty(db.systemState, "findUnique");
}

console.log(`\nRisk checks: ${passed} passed / ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
