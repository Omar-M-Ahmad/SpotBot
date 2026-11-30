// ===== نقطة تثبيت الخادم — تشغيل المجدول الخلفي عند إقلاع Next.js =====
// هذا ما يجعل الروبوت مستقلاً عن المتصفح تماماً (متطلب المرحلة 6).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("./lib/scheduler");
    startScheduler();
  }
}
