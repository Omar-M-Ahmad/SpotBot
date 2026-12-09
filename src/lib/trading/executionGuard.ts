/**
 * Hard pre-trade exposure gate for Spot orders.
 * This module is pure: it can be tested without a database or exchange connection.
 * It deliberately rejects oversized requests instead of silently resizing them.
 */
export const EXECUTION_LIMITS = {
  maxSinglePositionPct: 25,
} as const;

export interface SpotBuyGuardInput {
  cash: number;
  equity: number;
  requestedQuote: number;
  feeRate: number;
  positionQty: number;
  positionValue: number;
}

export interface SpotBuyGuardResult {
  allowed: boolean;
  maxQuoteBudget: number;
  reason?: string;
}

export function evaluateSpotBuyGuard(input: SpotBuyGuardInput): SpotBuyGuardResult {
  const values = [
    input.cash,
    input.equity,
    input.requestedQuote,
    input.feeRate,
    input.positionQty,
    input.positionValue,
  ];
  if (!values.every(Number.isFinite)) {
    return { allowed: false, maxQuoteBudget: 0, reason: "Non-finite pre-trade value" };
  }
  if (
    input.cash <= 0 ||
    input.equity <= 0 ||
    input.requestedQuote <= 0 ||
    input.feeRate < 0 ||
    input.feeRate >= 1 ||
    input.positionQty < 0 ||
    input.positionValue < 0
  ) {
    return { allowed: false, maxQuoteBudget: 0, reason: "Invalid pre-trade input" };
  }
  if (input.positionQty > 0 || input.positionValue > 0) {
    return { allowed: false, maxQuoteBudget: 0, reason: "A Spot position is already open" };
  }

  // Budget includes entry fees. The cap is based on current marked-to-market equity.
  const exposureCap = input.equity * (EXECUTION_LIMITS.maxSinglePositionPct / 100);
  const maxQuoteBudget = Math.min(input.cash, exposureCap);
  if (input.requestedQuote > maxQuoteBudget + 1e-9) {
    return {
      allowed: false,
      maxQuoteBudget,
      reason: `Requested quote budget exceeds the ${EXECUTION_LIMITS.maxSinglePositionPct}% equity exposure cap`,
    };
  }
  return { allowed: true, maxQuoteBudget };
}


/**
 * Re-check the emergency stop from inside the same database transaction that
 * commits a paper fill. This closes the gap between the tick-level risk check
 * and the final portfolio mutation.
 */
export async function isKillSwitchActive(
  reader: {
    systemState: {
      findUnique(args: { where: { id: string } }): Promise<{ value: string } | null>;
    };
  },
): Promise<boolean> {
  const state = await reader.systemState.findUnique({ where: { id: "kill_switch" } });
  return state?.value === "ON";
}
