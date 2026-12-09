// ===== رياضيات الأوامر المشتركة (مصدر واحد للحقيقة بين المحاكاة الحية والاختبار الرجعي) =====
// الإصلاح الحرج: الرسوم تُحسب داخل الميزانية المتاحة بحيث لا يصبح الرصيد سالباً أبداً.
// المعادلة: إجمالي الخصم = الكمية × سعر التنفيذ (شامل الانزلاق) + الرسوم ≤ الرصيد المتاح.

export interface PlannedBuy {
  /** كمية الأصل المشتراة */
  qty: number;
  /** القيمة الاسمية للشراء (كمية × سعر التنفيذ) */
  notional: number;
  /** رسوم المنصة على الشراء */
  fee: number;
  /** إجمالي ما سيُخصم من الرصيد (notional + fee) */
  totalDebit: number;
  /** سعر التنفيذ بعد الانزلاق السلبي على المشتري */
  execPrice: number;
  /** هل خُطط الأمر بنجاح */
  ok: boolean;
  /** سبب الرفض إن وجد */
  rejectReason?: string;
}

export interface PlannedSell {
  /** كمية الأصل التي سيجري بيعها */
  qty: number;
  /** القيمة الاسمية للبيع (كمية × سعر التنفيذ) */
  notional: number;
  /** رسوم المنصة على البيع */
  fee: number;
  /** صافي ما سيُضاف إلى الرصيد (notional - fee) */
  netProceeds: number;
  /** سعر التنفيذ بعد الانزلاق السلبي على البائع */
  execPrice: number;
  ok: boolean;
  rejectReason?: string;
}

/**
 * تخطيط أمر شراء يضمن: notional + fee ≤ cash دائماً.
 * budget الفعلي = min(orderUsd, cash) ثم يُقسم على (1 + feeRate) بحيث تُدفع الرسوم من الداخل.
 */
export function planBuy(args: {
  cash: number;
  orderUsd: number;
  price: number;
  feeRate: number;
  slippageRate: number;
  minNotional?: number;
}): PlannedBuy {
  const { cash, orderUsd, price, feeRate, slippageRate } = args;
  const minNotional = args.minNotional ?? 10;
  if (![cash, orderUsd, price, feeRate, slippageRate, minNotional].every(Number.isFinite) ||
      feeRate < 0 || feeRate >= 1 || slippageRate < 0 || slippageRate >= 1 || minNotional < 0) {
    return { qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: 0, ok: false, rejectReason: "مدخلات أمر غير صالحة" };
  }
  if (!(price > 0) || !Number.isFinite(price)) {
    return { qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: 0, ok: false, rejectReason: "سعر غير صالح" };
  }
  if (!(cash > 0) || !(orderUsd > 0)) {
    return { qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: price, ok: false, rejectReason: "رصيد غير كافٍ" };
  }
  // الميزانية الكلية المسموحة = الأصغر بين حجم الأمر المطلوب والرصيد المتاح
  const budget = Math.min(orderUsd, cash);
  // القيمة الاسمية القصوى بحيث تُدفع الرسوم من الميزانية نفسها (الإصلاح: كانت الرسوم تُضاف فوق الميزانية)
  const notional = budget / (1 + feeRate);
  if (notional < minNotional) {
    return { qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: price, ok: false, rejectReason: "رصيد غير كافٍ" };
  }
  const execPrice = price * (1 + slippageRate);
  const qty = notional / execPrice;
  const fee = notional * feeRate;
  const totalDebit = notional + fee;

  // Finite inputs do not guarantee finite derived values (e.g. price near MAX_VALUE).
  if (![execPrice, qty, fee, totalDebit].every(Number.isFinite) ||
      execPrice <= 0 || qty <= 0 || fee < 0 || totalDebit <= 0) {
    return { qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: 0, ok: false, rejectReason: "نتائج حساب أمر الشراء خارج النطاق العددي" };
  }

  // Strict floating-point safety while preserving the requested order budget.
  if (totalDebit > cash + 1e-9) {
    const safeNotional = (budget / (1 + feeRate)) * 0.999;
    const safeQty = safeNotional / execPrice;
    const safeFee = safeNotional * feeRate;
    const safeDebit = safeNotional + safeFee;
    if (![safeNotional, safeQty, safeFee, safeDebit].every(Number.isFinite) ||
        safeNotional < minNotional || safeQty <= 0 || safeDebit > budget) {
      return { qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: 0, ok: false, rejectReason: "تعذر إنشاء أمر شراء ضمن حدود الرصيد" };
    }
    return {
      qty: safeQty,
      notional: safeNotional,
      fee: safeFee,
      totalDebit: safeDebit,
      execPrice,
      ok: true,
    };
  }
  return { qty, notional, fee, totalDebit, execPrice, ok: true };
}

/**
 * تخطيط أمر بيع للمركز الكامل: netProceeds = notional - fee.
 */
export function planSell(args: {
  qty: number;
  price: number;
  feeRate: number;
  slippageRate: number;
}): PlannedSell {
  const { qty, price, feeRate, slippageRate } = args;
  if (![qty, price, feeRate, slippageRate].every(Number.isFinite) ||
      feeRate < 0 || feeRate >= 1 || slippageRate < 0 || slippageRate >= 1) {
    return { qty: 0, notional: 0, fee: 0, netProceeds: 0, execPrice: 0, ok: false, rejectReason: "مدخلات أمر غير صالحة" };
  }
  if (!(qty > 0) || !(price > 0)) {
    return { qty: 0, notional: 0, fee: 0, netProceeds: 0, execPrice: price, ok: false, rejectReason: "لا يوجد مركز" };
  }
  const execPrice = price * (1 - slippageRate);
  const notional = qty * execPrice;
  const fee = notional * feeRate;
  const netProceeds = notional - fee;
  if (![execPrice, notional, fee, netProceeds].every(Number.isFinite) ||
      execPrice <= 0 || notional <= 0 || fee < 0 || netProceeds < 0) {
    return { qty: 0, notional: 0, fee: 0, netProceeds: 0, execPrice: 0, ok: false, rejectReason: "نتائج حساب أمر البيع خارج النطاق العددي" };
  }
  return { qty, notional, fee, netProceeds, execPrice, ok: true };
}


export interface SpotTradingRules {
  tickSize: number;
  stepSize: number;
  minQty: number;
  maxQty: number;
  minNotional: number;
  maxNotional: number;
}

function decimalPlaces(step: number): number {
  const text = step.toString().toLowerCase();
  if (text.includes("e-")) return Math.min(14, Number(text.split("e-")[1]) || 0);
  return Math.min(14, text.split(".")[1]?.length ?? 0);
}

function floorIncrement(value: number, increment: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(increment) || value < 0 || increment <= 0) return 0;
  const units = Math.floor(value / increment + 1e-10);
  return Number((units * increment).toFixed(decimalPlaces(increment)));
}

function ceilIncrement(value: number, increment: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(increment) || value <= 0 || increment <= 0) return 0;
  const units = Math.ceil(value / increment - 1e-10);
  return Number((units * increment).toFixed(decimalPlaces(increment)));
}

function validSpotRules(rules: SpotTradingRules): boolean {
  return [rules.tickSize, rules.stepSize, rules.minQty, rules.maxQty, rules.minNotional, rules.maxNotional].every(Number.isFinite) &&
    rules.tickSize > 0 && rules.stepSize > 0 && rules.minQty >= 0 &&
    rules.maxQty > 0 && rules.minNotional >= 0 && rules.maxNotional >= 0;
}

/** Apply Binance MARKET filters to a paper BUY without exceeding its planned debit. */
export function applySpotRulesToBuy(
  plan: PlannedBuy,
  rules: SpotTradingRules,
  feeRate: number,
  maxDebit: number,
): PlannedBuy {
  const reject = (reason: string): PlannedBuy => ({
    qty: 0, notional: 0, fee: 0, totalDebit: 0, execPrice: 0, ok: false, rejectReason: reason,
  });
  if (!plan.ok || !validSpotRules(rules) || !Number.isFinite(feeRate) || feeRate < 0 || feeRate >= 1 ||
      !Number.isFinite(maxDebit) || maxDebit <= 0) return reject("Invalid Spot trading rules or buy plan");
  const execPrice = ceilIncrement(plan.execPrice, rules.tickSize);
  const qty = floorIncrement(plan.qty, rules.stepSize);
  const notional = qty * execPrice;
  const fee = notional * feeRate;
  const totalDebit = notional + fee;
  if (![execPrice, qty, notional, fee, totalDebit].every(Number.isFinite) ||
      qty < rules.minQty || qty > rules.maxQty || notional < rules.minNotional ||
      (rules.maxNotional > 0 && notional > rules.maxNotional) || execPrice <= 0 || totalDebit > maxDebit + 1e-9) {
    return reject("BUY violates Binance tickSize, stepSize, minQty, maxQty, minNotional, or budget");
  }
  return { qty, notional, fee, totalDebit, execPrice, ok: true };
}

/** Apply Binance MARKET filters to a paper SELL; any residual remains in the position. */
export function applySpotRulesToSell(
  plan: PlannedSell,
  rules: SpotTradingRules,
): PlannedSell {
  const reject = (reason: string): PlannedSell => ({
    qty: 0, notional: 0, fee: 0, netProceeds: 0, execPrice: 0, ok: false, rejectReason: reason,
  });
  if (!plan.ok || !validSpotRules(rules)) return reject("Invalid Spot trading rules or sell plan");
  const execPrice = floorIncrement(plan.execPrice, rules.tickSize);
  const qty = floorIncrement(plan.qty, rules.stepSize);
  const notional = qty * execPrice;
  const feeRate = plan.notional > 0 ? plan.fee / plan.notional : 0;
  const fee = notional * feeRate;
  const netProceeds = notional - fee;
  if (![execPrice, qty, notional, fee, netProceeds].every(Number.isFinite) ||
      qty < rules.minQty || qty > rules.maxQty || notional < rules.minNotional ||
      (rules.maxNotional > 0 && notional > rules.maxNotional) || execPrice <= 0 || netProceeds < 0) {
    return reject("SELL violates Binance tickSize, stepSize, minQty, maxQty, or minNotional");
  }
  return { qty, notional, fee, netProceeds, execPrice, ok: true };
}

/**
 * محاسبة الصفقة المغلقة بعد احتساب رسوم الدخول والخروج.
 * exitNetProceeds يجب أن يكون صافي حصيلة البيع بعد رسوم الخروج.
 */
export function calculateRoundTripPnl(args: {
  qty: number;
  entryPrice: number;
  entryFee: number;
  exitNetProceeds: number;
}): { entryNotional: number; totalEntryCost: number; netPnl: number; pnlPct: number } {
  const { qty, entryPrice, entryFee, exitNetProceeds } = args;
  if (![qty, entryPrice, entryFee, exitNetProceeds].every(Number.isFinite) ||
      qty <= 0 || entryPrice <= 0 || entryFee < 0 || exitNetProceeds < 0) {
    throw new RangeError("بيانات محاسبة الصفقة غير صالحة");
  }
  const entryNotional = qty * entryPrice;
  const totalEntryCost = entryNotional + entryFee;
  const netPnl = exitNetProceeds - totalEntryCost;
  if (![entryNotional, totalEntryCost, netPnl].every(Number.isFinite)) {
    throw new RangeError("نتيجة محاسبة الصفقة خارج النطاق العددي");
  }
  return {
    entryNotional,
    totalEntryCost,
    netPnl,
    pnlPct: totalEntryCost > 0 ? (netPnl / totalEntryCost) * 100 : 0,
  };
}


/** Allocate the original entry fee pro rata across partial exits without double charging it. */
export function allocateEntryFee(args: {
  totalEntryFee: number;
  originalQty: number;
  soldQty: number;
}): number {
  const { totalEntryFee, originalQty, soldQty } = args;
  if (![totalEntryFee, originalQty, soldQty].every(Number.isFinite) ||
      totalEntryFee < 0 || originalQty <= 0 || soldQty <= 0 || soldQty > originalQty) {
    throw new RangeError("Invalid entry-fee allocation");
  }
  const allocation = totalEntryFee * (soldQty / originalQty);
  if (!Number.isFinite(allocation) || allocation < 0 || allocation > totalEntryFee + 1e-9) {
    throw new RangeError("Entry-fee allocation is outside the valid range");
  }
  return allocation;
}

/**
 * حساب R-multiple للصفقة: الربح النسبي مقيساً بوحدة مخاطر تعادل حركتي ATR.
 * تعريف موثق وقابل للتكرار: R = pnlPct / (2 × entryAtrPct).
 */
export function rMultiple(pnlPct: number, entryAtrPct: number): number {
  if (!(entryAtrPct > 0)) return 0;
  return pnlPct / (2 * entryAtrPct);
}

/**
 * حساب MFE/MAE من الشموع بين فهرس الدخول والخروج:
 * أقصى تحرك مواتٍ ومعاكس كنسبة من سعر الدخول.
 */
export function excursion(
  candles: { h: number; l: number }[],
  entryIdx: number,
  exitIdxExclusive: number,
  entryPrice: number,
  side: "LONG" | "SHORT",
): { mfePct: number; maePct: number } {
  let mfe = 0;
  let mae = 0;
  if (!(entryPrice > 0)) return { mfePct: 0, maePct: 0 };
  for (let i = entryIdx; i < Math.min(exitIdxExclusive, candles.length); i++) {
    const favorable = side === "LONG" ? candles[i].h : candles[i].l;
    const adverse = side === "LONG" ? candles[i].l : candles[i].h;
    const favPct = ((side === "LONG" ? favorable - entryPrice : entryPrice - favorable) / entryPrice) * 100;
    const advPct = ((side === "LONG" ? entryPrice - adverse : adverse - entryPrice) / entryPrice) * 100;
    if (favPct > mfe) mfe = favPct;
    if (advPct > mae) mae = advPct;
  }
  return { mfePct: mfe, maePct: mae };
}
