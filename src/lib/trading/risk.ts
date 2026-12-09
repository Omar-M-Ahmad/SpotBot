// ===== محرك إدارة المخاطر — سلطة النقض المطلقة =====
// لا يمكن لأي خوارزمية تعلم تجاوز هذه الحدود إطلاقاً.
// التركيز: سبوت فقط — بلا رافعة مالية أو عقود مستقبلية أو بيع مفتوح.

import { db } from "@/lib/db";
import type { Interval } from "../types";

export const KILL_SWITCH_KEY = "kill_switch";

export const RISK_LIMITS = {
  maxDailyLossPct: 5,
  maxDrawdownPct: 20,
  staleCandleMultiplier: 3,
  maxSinglePositionPct: 25,
  maxPositionLossPct: 3,
} as const;

export interface RiskFlags {
  killSwitch: boolean;
  staleData: boolean;
  dailyLossBreached: boolean;
  drawdownBreached: boolean;
  positionLossBreached: boolean;
  balanceInvalid: boolean;
  detailsAr: string[];
}

export interface RiskContextInput {
  botId: string;
  interval: Interval;
  lastClosedCandleTime: number;
  serverNow?: number;
  initialCapital: number;
  balanceQuote: number;
  positionQty: number;
  equity: number;
  dailyPnlToday: number;
  dailyStartEquity: number;
  peakEquity: number;
  positionUnrealizedPnl: number;
  positionCostBasis: number;
}

const INTERVAL_MS: Record<Interval, number> = {
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export async function isKillSwitchOn(): Promise<boolean> {
  const row = await db.systemState.findUnique({ where: { id: KILL_SWITCH_KEY } });
  return row?.value === "ON";
}

export async function setKillSwitch(on: boolean): Promise<void> {
  await db.systemState.upsert({
    where: { id: KILL_SWITCH_KEY },
    create: { id: KILL_SWITCH_KEY, value: on ? "ON" : "OFF" },
    update: { value: on ? "ON" : "OFF" },
  });
}

/**
 * الفحص الشامل قبل أي قرار تداول.
 * أي قيمة مالية غير منتهية أو خارج المجال المقبول تمنع التداول (fail closed).
 */
export async function assessRisk(input: RiskContextInput): Promise<RiskFlags> {
  const now = input.serverNow ?? Date.now();
  const detailsAr: string[] = [];
  const flags: RiskFlags = {
    killSwitch: false,
    staleData: false,
    dailyLossBreached: false,
    drawdownBreached: false,
    positionLossBreached: false,
    balanceInvalid: false,
    detailsAr,
  };

  // 1) مفتاح الإيقاف الطارئ
  flags.killSwitch = await isKillSwitchOn();
  if (flags.killSwitch) detailsAr.push("مفتاح الإيقاف الطارئ مفعل — كل التداول موقوف");

  // 2) تحقق صارم من جميع مدخلات المحفظة والوقت قبل استخدام أي منها في الحسابات.
  const invalidFields: string[] = [];
  const requireFinite = (name: string, value: number, predicate: (n: number) => boolean) => {
    if (!Number.isFinite(value) || !predicate(value)) invalidFields.push(name);
  };

  requireFinite("رأس المال الابتدائي", input.initialCapital, (n) => n > 0);
  requireFinite("الرصيد النقدي", input.balanceQuote, (n) => n >= 0);
  requireFinite("كمية المركز", input.positionQty, (n) => n >= 0);
  requireFinite("قيمة المحفظة", input.equity, (n) => n >= 0);
  requireFinite("صافي ربح/خسارة اليوم", input.dailyPnlToday, () => true);
  requireFinite("قيمة المحفظة عند بداية اليوم", input.dailyStartEquity, n => n>0);
  requireFinite("قمة قيمة المحفظة", input.peakEquity, (n) => n >= 0);
  requireFinite("صافي الربح/الخسارة العائم للمركز", input.positionUnrealizedPnl, () => true);
  requireFinite("تكلفة المركز", input.positionCostBasis, (n) => n >= 0);
  if (input.positionQty > 0 && input.positionCostBasis <= 0) invalidFields.push("تكلفة مركز مفتوح");
  requireFinite("وقت آخر شمعة مغلقة", input.lastClosedCandleTime, (n) => n >= 0);
  requireFinite("وقت الخادم", now, (n) => n >= 0);

  if (invalidFields.length > 0) {
    flags.balanceInvalid = true;
    detailsAr.push(`قيم محفظة أو وقت غير صالحة: ${invalidFields.join("، ")} — تم منع التداول وقائياً`);
  }

  // 3) حداثة بيانات السوق. نرفض أيضاً الطوابع الزمنية المستقبلية غير المعقولة.
  const intervalMs = INTERVAL_MS[input.interval];
  if (!intervalMs || !Number.isFinite(intervalMs) || !Number.isFinite(now) ||
      !Number.isFinite(input.lastClosedCandleTime)) {
    flags.staleData = true;
    detailsAr.push("تعذر التحقق من حداثة بيانات السوق — تم منع التداول");
  } else {
    const candleAge = now - input.lastClosedCandleTime;
    if (candleAge < -60_000) {
      flags.staleData = true;
      detailsAr.push("توقيت آخر شمعة يقع في المستقبل — تم منع التداول");
    } else if (candleAge > intervalMs * RISK_LIMITS.staleCandleMultiplier) {
      flags.staleData = true;
      detailsAr.push(
        `البيانات متقادمة: آخر شمعة مغلقة عمرها ${Math.round(candleAge / 60_000)} دقيقة — تعليق وقائي`,
      );
    }
  }

  // 4) الخسارة اليومية القصوى — لا نحسبها إذا كان رأس المال غير صالح.
  if(Number.isFinite(input.dailyStartEquity)&&input.dailyStartEquity>0&&Number.isFinite(input.dailyPnlToday)){
    const dailyLossLimit=input.dailyStartEquity*(RISK_LIMITS.maxDailyLossPct/100);
    if(input.dailyPnlToday<=-dailyLossLimit){flags.dailyLossBreached=true;detailsAr.push(`صافي خسارة اليوم ${input.dailyPnlToday.toFixed(2)}$ تجاوز الحد (${RISK_LIMITS.maxDailyLossPct}% من قيمة المحفظة عند بداية اليوم)`);}
  }

  // 5) وقف خسارة للمركز المفتوح محسوب على صافي القيمة العائمة بعد رسوم الدخول.
  if (input.positionCostBasis > 0 && Number.isFinite(input.positionUnrealizedPnl)) {
    const positionLossLimit = input.positionCostBasis * (RISK_LIMITS.maxPositionLossPct / 100);
    if (input.positionUnrealizedPnl <= -positionLossLimit) {
      flags.positionLossBreached = true;
      detailsAr.push(`خسارة المركز المفتوح تجاوزت ${RISK_LIMITS.maxPositionLossPct}% من تكلفة الدخول؛ يلزم خروج وقائي`);
    }
  }

  // 6) احتساب التراجع حتى عند وصول equity إلى صفر (تراجع 100%).
  if (Number.isFinite(input.peakEquity) && input.peakEquity > 0 &&
      Number.isFinite(input.equity) && input.equity >= 0) {
    const ddPct = ((input.peakEquity - input.equity) / input.peakEquity) * 100;
    if (ddPct >= RISK_LIMITS.maxDrawdownPct) {
      flags.drawdownBreached = true;
      detailsAr.push(`التراجع التراكمي ${ddPct.toFixed(1)}% تجاوز الحد (${RISK_LIMITS.maxDrawdownPct}%)`);
    }
  }

  return flags;
}

/** هل أي من الأعلام الحرجة مفعّل؟ */
export function anyCriticalFlag(flags: RiskFlags): boolean {
  return flags.killSwitch || flags.staleData || flags.dailyLossBreached || flags.drawdownBreached || flags.positionLossBreached || flags.balanceInvalid;
}
