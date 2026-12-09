import { getSymbolTradingRules } from "../src/lib/market";

async function main(): Promise<void> {
  const rules = await getSymbolTradingRules("BTCUSDT");
  const valid = rules.symbol === "BTCUSDT" &&
    Number.isFinite(rules.tickSize) && rules.tickSize > 0 &&
    Number.isFinite(rules.stepSize) && rules.stepSize > 0 &&
    Number.isFinite(rules.minQty) && rules.minQty >= 0 &&
    Number.isFinite(rules.maxQty) && rules.maxQty > 0 &&
    Number.isFinite(rules.minNotional) && rules.minNotional >= 0 &&
    Number.isFinite(rules.maxNotional) && rules.maxNotional >= 0;
  if (!valid) throw new Error(`Invalid Binance Spot filters: ${JSON.stringify(rules)}`);
  console.log("PASS — Binance Spot BTCUSDT trading filters loaded");
  console.log(JSON.stringify(rules, null, 2));
}

await main();
