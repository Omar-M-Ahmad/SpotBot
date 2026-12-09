import {
  createIdempotencyKey,
  isTerminalOrderStatus,
  transitionOrder,
  type OrderLifecycleState,
} from "../src/lib/trading/orderLifecycle";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean): void {
  if (ok) { passed++; console.log(`PASS — ${name}`); }
  else { failed++; console.error(`FAIL — ${name}`); }
}
function state(overrides: Partial<OrderLifecycleState> = {}): OrderLifecycleState {
  return { status: "NEW", originalQty: 2, executedQty: 0, averageFillPrice: null, ...overrides };
}

const key = createIdempotencyKey({ botId: "main", symbol: "BTCUSDT", side: "BUY", candleTime: 1_800_000_000 });
check("Idempotency key is deterministic", key === createIdempotencyKey({ botId: "main", symbol: "BTCUSDT", side: "BUY", candleTime: 1_800_000_000 }));
check("Different candle produces a different key", key !== createIdempotencyKey({ botId: "main", symbol: "BTCUSDT", side: "BUY", candleTime: 1_800_000_001 }));
check("Invalid idempotency input is rejected", (() => { try { createIdempotencyKey({ botId: " ", symbol: "BTC/USDT", side: "BUY", candleTime: -1 }); return false; } catch { return true; } })());

const accepted = transitionOrder(state(), "ACCEPTED", { executedQty: 0, averageFillPrice: null });
check("NEW can be accepted", accepted.allowed && accepted.state.status === "ACCEPTED");
const partial = transitionOrder(state({ status: "ACCEPTED" }), "PARTIALLY_FILLED", { executedQty: 0.5, averageFillPrice: 100 });
check("Accepted order can be partially filled", partial.allowed && partial.state.executedQty === 0.5);
check("Partial fill can advance to full fill", partial.allowed && transitionOrder(partial.state, "FILLED", { executedQty: 2, averageFillPrice: 101 }).allowed);
check("Partial fill cannot regress", partial.allowed && !transitionOrder(partial.state, "PARTIALLY_FILLED", { executedQty: 0.4, averageFillPrice: 100 }).allowed);
check("Fill cannot exceed original quantity", !transitionOrder(state({ status: "ACCEPTED" }), "FILLED", { executedQty: 2.1, averageFillPrice: 100 }).allowed);
check("FILLED requires exact original quantity", !transitionOrder(state({ status: "ACCEPTED" }), "FILLED", { executedQty: 1.9, averageFillPrice: 100 }).allowed);
check("Fill requires a valid average price", !transitionOrder(state({ status: "ACCEPTED" }), "PARTIALLY_FILLED", { executedQty: 0.5, averageFillPrice: 0 }).allowed);
check("Cancel-pending can still receive a late fill", transitionOrder(state({ status: "CANCEL_PENDING", executedQty: 0.5, averageFillPrice: 100 }), "FILLED", { executedQty: 2, averageFillPrice: 101 }).allowed);
check("Timeout is reconciliable, not terminal", !isTerminalOrderStatus("TIMED_OUT") && transitionOrder(state({ status: "TIMED_OUT" }), "FILLED", { executedQty: 2, averageFillPrice: 100 }).allowed);
check("Terminal canceled order cannot transition", isTerminalOrderStatus("CANCELED") && !transitionOrder(state({ status: "CANCELED" }), "FILLED", { executedQty: 2, averageFillPrice: 100 }).allowed);
check("Rejected order cannot transition to accepted", !transitionOrder(state({ status: "REJECTED" }), "ACCEPTED", { executedQty: 0, averageFillPrice: null }).allowed);

console.log(`\nOrder lifecycle checks: ${passed} passed / ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
