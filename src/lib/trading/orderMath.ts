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
    return { notional: 0, fee: 0, netProceeds: 0, execPrice: 0, ok: false, rejectReason: "مدخلات أمر غير صالحة" };
  }
  if (!(qty > 0) || !(price > 0)) {
    return { notional: 0, fee: 0, netProceeds: 0, execPrice: price, ok: false, rejectReason: "لا يوجد مركز" };
  }
  const execPrice = price * (1 - slippageRate);
  const notional = qty * execPrice;
  const fee = notional * feeRate;
  const netProceeds = notional - fee;
  if (![execPrice, notional, fee, netProceeds].every(Number.isFinite) ||
      execPrice <= 0 || notional <= 0 || fee < 0 || netProceeds < 0) {
    return { notional: 0, fee: 0, netProceeds: 0, execPrice: 0, ok: false, rejectReason: "نتائج حساب أمر البيع خارج النطاق العددي" };
  }
  return { notional, fee, netProceeds, execPrice, ok: true };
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
