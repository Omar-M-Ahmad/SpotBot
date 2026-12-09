import { calculateRoundTripPnl } from "../src/lib/trading/orderMath";
import { buildParamGrid, simulate } from "../src/lib/trading/walkforward";
import { getStrategy, STRATEGIES } from "../src/lib/strategies";
import type { Candle } from "../src/lib/types";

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

function candlesForCross(): Candle[] {
  const closes: number[] = [];
  for (let i = 0; i < 220; i++) {
    let close: number;
    if (i < 50) close = 100;
    else if (i < 100) close = 100 + (i - 50) * 1.5;
    else if (i < 170) close = 175 - (i - 100) * 1.3;
    else close = 84 + (i - 170) * 0.8;
    closes.push(close);
  }
  return closes.map((close, i) => {
    const open = i === 0 ? close : closes[i - 1];
    return {
      t: 1_700_000_000_000 + i * 3_600_000,
      o: open,
      h: Math.max(open, close) * 1.002,
      l: Math.min(open, close) * 0.998,
      c: close,
      v: 1_000,
    };
  });
}

console.log("\n=== Walk-Forward research regression tests ===");

for (const strategy of STRATEGIES) {
  const grid = buildParamGrid(strategy.id);
  const keys = new Set(grid.map((item) => JSON.stringify(item)));
  const valid = grid.length > 0 && grid.length <= 24 && keys.size === grid.length &&
    grid.every((candidate) => strategy.params.every((definition) => {
      const value = candidate[definition.key];
      return Number.isFinite(value) && value >= definition.min && value <= definition.max;
    }));
  check(`Parameter grid bounds and uniqueness: ${strategy.id}`, valid, `candidates=${grid.length}`);
}

{
  const data = candlesForCross();
  const strategy = getStrategy("ema_cross");
  const params = { fast: 3, slow: 10 };
  const fullSignals = strategy.compute(data, params).signals;
  const prefixLength = 120;
  const prefixSignals = strategy.compute(data.slice(0, prefixLength), params).signals;
  check(
    "Signal at a fixed timestamp is invariant to future candles",
    fullSignals[prefixLength - 1] === prefixSignals[prefixLength - 1],
    `signal=${String(prefixSignals[prefixLength - 1])}`,
  );

  const result = simulate(data, "ema_cross", params, {
    initialCapital: 10_000,
    quoteOrderUsd: 2_000,
    feeRate: 0.001,
    slippageRate: 0.0005,
    periodsPerYear: 8_760,
  });
  const buy = result.trades.find((trade) => trade.side === "BUY");
  const sell = result.trades.find((trade) => trade.side === "SELL" && buy && trade.t > buy.t);
  const buyIndex = buy ? data.findIndex((candle) => candle.t === buy.t) : -1;
  const signalIndex = buy ? fullSignals.findIndex((signal, index) => signal === "BUY" && data[index + 1]?.t === buy.t) : -1;

  check(
    "Walk-Forward executes a closed-candle signal on the next candle open",
    Boolean(buy && buyIndex > 0 && signalIndex === buyIndex - 1),
    `signalIndex=${signalIndex}, fillIndex=${buyIndex}`,
  );

  if (buy && sell) {
    const expected = calculateRoundTripPnl({
      qty: buy.qty,
      entryPrice: buy.price,
      entryFee: buy.fee,
      exitNetProceeds: sell.quoteAmount - sell.fee,
    });
    check(
      "Closed-trade PnL includes both entry and exit fees",
      Math.abs((sell.pnl ?? Number.NaN) - expected.netPnl) < 1e-8 &&
        Math.abs((sell.pnlPct ?? Number.NaN) - expected.pnlPct) < 1e-8,
      `reported=${sell.pnl?.toFixed(8)}, expected=${expected.netPnl.toFixed(8)}`,
    );
  } else {
    check("Closed-trade PnL includes both entry and exit fees", false, "synthetic series did not produce a round trip");
  }

  const summedFees = result.trades.reduce((sum, trade) => sum + trade.fee, 0);
  check(
    "Walk-Forward total fees reconcile to every recorded fill",
    Math.abs(result.metrics.totalFees - summedFees) < 1e-8,
    `metric=${result.metrics.totalFees.toFixed(8)}, fills=${summedFees.toFixed(8)}`,
  );
}

{
  let rejected = false;
  try {
    simulate(candlesForCross(), "ema_cross", { fast: 3, slow: 10 }, {
      initialCapital: 10_000,
      quoteOrderUsd: 2_000,
      feeRate: -0.01,
      slippageRate: 0.0005,
      periodsPerYear: 8_760,
    });
  } catch (error) {
    rejected = error instanceof RangeError;
  }
  check("Invalid research fee assumptions are rejected", rejected, "negative fee rate rejected");
}

console.log(`\nResearch checks: ${passed} passed / ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
