/**
 * Deterministic Spot order lifecycle rules.
 *
 * This module is intentionally exchange-agnostic and side-effect free. It is
 * the validation boundary used by the execution layer before persisting order
 * state or reconciling exchange responses.
 */
export const ORDER_STATUSES = [
  "NEW",
  "ACCEPTED",
  "PARTIALLY_FILLED",
  "FILLED",
  "CANCEL_PENDING",
  "CANCELED",
  "REJECTED",
  "EXPIRED",
  "TIMED_OUT",
  "UNKNOWN",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderLifecycleState {
  status: OrderStatus;
  originalQty: number;
  executedQty: number;
  averageFillPrice: number | null;
}

export interface OrderTransitionResult {
  allowed: boolean;
  state: OrderLifecycleState;
  reason?: string;
}

const TERMINAL_STATUSES = new Set<OrderStatus>([
  "FILLED",
  "CANCELED",
  "REJECTED",
  "EXPIRED",
]);

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ["ACCEPTED", "REJECTED", "EXPIRED", "TIMED_OUT", "UNKNOWN"],
  ACCEPTED: ["PARTIALLY_FILLED", "FILLED", "CANCEL_PENDING", "CANCELED", "REJECTED", "EXPIRED", "TIMED_OUT", "UNKNOWN"],
  PARTIALLY_FILLED: ["PARTIALLY_FILLED", "FILLED", "CANCEL_PENDING", "CANCELED", "EXPIRED", "TIMED_OUT", "UNKNOWN"],
  CANCEL_PENDING: ["PARTIALLY_FILLED", "FILLED", "CANCELED", "UNKNOWN"],
  // A timeout is not proof that the exchange rejected or canceled the order.
  TIMED_OUT: ["ACCEPTED", "PARTIALLY_FILLED", "FILLED", "CANCELED", "REJECTED", "EXPIRED", "UNKNOWN"],
  // UNKNOWN can only be resolved by authoritative reconciliation.
  UNKNOWN: ["ACCEPTED", "PARTIALLY_FILLED", "FILLED", "CANCELED", "REJECTED", "EXPIRED"],
  FILLED: [],
  CANCELED: [],
  REJECTED: [],
  EXPIRED: [],
};

export function createIdempotencyKey(input: {
  botId: string;
  symbol: string;
  side: "BUY" | "SELL";
  candleTime: number;
}): string {
  const { botId, symbol, side, candleTime } = input;
  if (!botId.trim() || !/^[A-Z0-9]{2,30}$/.test(symbol) ||
      !Number.isSafeInteger(candleTime) || candleTime < 0) {
    throw new Error("Invalid idempotency-key input");
  }
  return [botId, symbol, side, candleTime].map(encodeURIComponent).join(":");
}

export function transitionOrder(
  current: OrderLifecycleState,
  nextStatus: OrderStatus,
  update: { executedQty: number; averageFillPrice: number | null },
): OrderTransitionResult {
  const reject = (reason: string): OrderTransitionResult => ({
    allowed: false,
    state: current,
    reason,
  });

  if (!ORDER_STATUSES.includes(current.status) || !ORDER_STATUSES.includes(nextStatus)) {
    return reject("Unknown order status");
  }
  if (!Number.isFinite(current.originalQty) || current.originalQty <= 0 ||
      !Number.isFinite(current.executedQty) || current.executedQty < 0 ||
      current.executedQty > current.originalQty) {
    return reject("Current order quantities are invalid");
  }
  if (current.executedQty > 0 &&
      (current.averageFillPrice == null || !Number.isFinite(current.averageFillPrice) || current.averageFillPrice <= 0)) {
    return reject("Current executed quantity requires a positive average fill price");
  }
  if (current.executedQty === 0 && current.averageFillPrice != null) {
    return reject("Unfilled order cannot have an average fill price");
  }
  if (!Number.isFinite(update.executedQty) || update.executedQty < current.executedQty ||
      update.executedQty > current.originalQty) {
    return reject("Executed quantity must be finite, monotonic, and not exceed original quantity");
  }
  if (update.executedQty > 0 &&
      (update.averageFillPrice == null || !Number.isFinite(update.averageFillPrice) || update.averageFillPrice <= 0)) {
    return reject("A positive executed quantity requires a positive average fill price");
  }
  if (update.executedQty === 0 && update.averageFillPrice != null &&
      (!Number.isFinite(update.averageFillPrice) || update.averageFillPrice <= 0)) {
    return reject("Average fill price must be null or positive");
  }
  if (TERMINAL_STATUSES.has(current.status)) {
    return reject("Terminal order status cannot transition");
  }
  if (!TRANSITIONS[current.status].includes(nextStatus)) {
    return reject(`Illegal order transition: ${current.status} -> ${nextStatus}`);
  }
  if (nextStatus === "PARTIALLY_FILLED" &&
      !(update.executedQty > 0 && update.executedQty < current.originalQty)) {
    return reject("PARTIALLY_FILLED requires executed quantity between zero and original quantity");
  }
  if (nextStatus === "FILLED" && update.executedQty !== current.originalQty) {
    return reject("FILLED requires executed quantity to equal original quantity");
  }
  if (nextStatus === "CANCELED" && update.executedQty >= current.originalQty) {
    return reject("A fully executed order must be FILLED, not CANCELED");
  }

  return {
    allowed: true,
    state: {
      status: nextStatus,
      originalQty: current.originalQty,
      executedQty: update.executedQty,
      averageFillPrice: update.executedQty > 0 ? update.averageFillPrice : null,
    },
  };
}

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}
