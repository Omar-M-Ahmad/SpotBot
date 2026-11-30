// ===== محرك إدارة المخاطر — سلطة النقض المطلقة =====
// لا يمكن لأي خوارزمية تعلم تجاوز هذه الحدود إطلاقاً (متطلب صريح).
// التركيز: سبوت فقط — بلا رافعة مالية أو عقود مستقبلية أو بيع مفتوح.

import { db } from "@/lib/db";
import type { Interval } from "../types";

export const KILL_SWITCH_KEY = "kill_switch";

export const RISK_LIMITS = {
  /** أقصى خسارة يومية كنسبة من رأس المال قبل التعليق التلقائي */
  maxDailyLossPct: 5,
  /** أقصى تراجع تراكمي للحقائب قبل التعليق التلقائي */
  maxDrawdownPct: 20,
  /** أقصى عمر مسموح لشمعة مغلقة قبل اعتبار البيانات متقادمة (مضاعفات مدة الشمعة) */
  staleCandleMultiplier: 3,
  /** أقصى تعرض: نسبة رأس المال المخصص لأمر واحد (سبوت: لا مركزان متزامنان أصلاً) */
  maxSinglePositionPct: 100,
} as const;

export interface RiskFlags {
  killSwitch: boolean;
  staleData: boolean;
  dailyLossBreached: boolean;
  drawdownBreached: boolean;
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
  /** خسارة اليوم المحققة (قيمتها السالبة = خسارة) */
  realizedPnlToday: number;
  /** أقصى equity تاريخي من اللقطات */
  peakEquity: number;
}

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
 * الفحص الشامل قبل أي قرار تداول — يعيد الأعلام بأسباب عربية واضحة.
 * أي علم = منع التداول. هذا الفحص لا يقبل التجاوز من أي طبقة أخرى.
 */
export async function assessRisk(input: RiskContextInput): Promise<RiskFlags> {
  const now = input.serverNow ?? Date.now();
  const detailsAr: string[] = [];
  const flags: RiskFlags = {
    killSwitch: false,
    staleData: false,
    dailyLossBreached: false,
    drawdownBreached: false,
    balanceInvalid: false,
    detailsAr,
  };

  // 1) مفتاح الإيقاف الطارئ
  flags.killSwitch = await isKillSwitchOn();
  if (flags.killSwitch) detailsAr.push("مفتاح الإيقاف الطارئ مفعل — كل التداول موقوف");

  // 2) البيانات المتقادمة: عمر آخر شمعة مغلقة
  const intervalInfo = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000 }[
    input.interval
  ];
  const candleAge = now - input.lastClosedCandleTime;
  if (candleAge > intervalInfo * RISK_LIMITS.staleCandleMultiplier) {
    flags.staleData = true;
    detailsAr.push(
      `البيانات متقادمة: آخر شمعة مغلقة عمرها ${Math.round(candleAge / 60_000)} دقيقة — تعليق وقائي`,
    );
  }

  // 3) الخسارة اليومية القصوى
  const dailyLossLimit = input.initialCapital * (RISK_LIMITS.maxDailyLossPct / 100);
  if (input.realizedPnlToday <= -dailyLossLimit) {
    flags.dailyLossBreached = true;
    detailsAr.push(
      `خسارة اليوم ${input.realizedPnlToday.toFixed(2)}$ تجاوزت الحد (${RISK_LIMITS.maxDailyLossPct}% من رأس المال)`,
    );
  }

  // 4) أقصى تراجع تراكمي
  if (input.peakEquity > 0 && input.equity > 0) {
    const ddPct = ((input.peakEquity - input.equity) / input.peakEquity) * 100;
    if (ddPct >= RISK_LIMITS.maxDrawdownPct) {
      flags.drawdownBreached = true;
      detailsAr.push(`التراجع التراكمي ${ddPct.toFixed(1)}% تجاوز الحد (${RISK_LIMITS.maxDrawdownPct}%)`);
    }
  }

  // 5) صحة الرصيد: لا يُسمح برصيد سالب أو غير منطقي
  if (input.balanceQuote < 0 || !Number.isFinite(input.balanceQuote) || input.equity < 0) {
    flags.balanceInvalid = true;
    detailsAr.push("حالة رصيد غير صالحة — توقيف وتدقيق يدوي مطلوب");
  }

  return flags;
}

/** هل أي من الأعلام الحرجة مفعّل؟ */
export function anyCriticalFlag(flags: RiskFlags): boolean {
  return flags.killSwitch || flags.staleData || flags.dailyLossBreached || flags.drawdownBreached || flags.balanceInvalid;
}
