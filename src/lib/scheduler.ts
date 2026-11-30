// ===== المجدول الخلفي المستقل — التداول لا يعتمد على المتصفح إطلاقاً =====
// يعمل داخل عملية خادم Next.js: يفحص كل 20 ثانية وينفذ خطوة الروبوت إن كان يعمل.
// الاسترداد الآمن: الحالة كلها في قاعدة البيانات — إعادة تشغيل العملية لا تضيع شيئاً.

import { botTick } from "./botEngine";
import { logAudit } from "./security/guard";

const TICK_INTERVAL_MS = 20_000;

const g = globalThis as unknown as { __spotbotSchedulerStarted?: boolean };

export function startScheduler(): void {
  if (g.__spotbotSchedulerStarted) return;
  g.__spotbotSchedulerStarted = true;

  const loop = async (): Promise<void> => {
    try {
      await botTick();
    } catch (err) {
      // أخطاء الشبكة/البيانات لا توقف المجدول — تُسجل وتُعاد المحاولة في الدورة التالية
      await logAudit("scheduler", "tick_error", String(err).slice(0, 200)).catch(() => undefined);
    }
  };

  setInterval(() => void loop(), TICK_INTERVAL_MS);
  // خطوة أولى فورية لاسترداد أي عمل معلق بعد إعادة التشغيل
  void loop();
  console.log("[SpotBot] المجدول الخلفي المستقل يعمل كل 20 ثانية");
}
