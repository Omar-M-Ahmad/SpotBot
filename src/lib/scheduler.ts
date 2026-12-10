// ===== المجدول الخلفي المستقل — التداول لا يعتمد على المتصفح إطلاقاً =====
// يعمل داخل عملية خادم Next.js: يفحص حالة الروبوت كل 20 ثانية.
// لا يستهلك Binance API أثناء التوقف؛ ينفذ tick فقط عندما تكون الحالة RUNNING.
// الاسترداد الآمن: الحالة كلها في قاعدة البيانات — إعادة تشغيل العملية لا تضيع شيئاً.

import { db } from "./db";
import { botTick } from "./botEngine";
import { logAudit } from "./security/guard";

const TICK_INTERVAL_MS = 20_000;

const g = globalThis as unknown as { __spotbotSchedulerStarted?: boolean };

export function startScheduler(): void {
  if (g.__spotbotSchedulerStarted) return;
  g.__spotbotSchedulerStarted = true;

  const loop = async (): Promise<void> => {
    try {
      const config = await db.botConfig.findUnique({
        where: { id: "main" },
        select: { status: true },
      });

      // دع أول دورة تنشئ الإعداد الافتراضي إن كانت قاعدة البيانات جديدة.
      // بعد ذلك، لا تستدعِ محرك السوق ما دام الروبوت متوقفاً.
      if (config && config.status !== "RUNNING") return;
      await botTick();
    } catch (err) {
      // أخطاء قاعدة البيانات/الشبكة لا توقف المجدول — تُعاد المحاولة في الدورة التالية.
      await logAudit("scheduler", "tick_error", String(err).slice(0, 200)).catch(() => undefined);
    }
  };

  setInterval(() => void loop(), TICK_INTERVAL_MS);
  // خطوة أولى فورية لاسترداد أي عمل معلق بعد إعادة التشغيل.
  void loop();
  console.log("[SpotBot] المجدول الخلفي يعمل كل 20 ثانية؛ يتخطى دورات التداول عند STOPPED");
}
