"use client";

import { motion } from "framer-motion";
import { Info } from "lucide-react";
import { BacktestPanel } from "@/components/spotbot/shared/BacktestPanel";

export function Transparency() {
  return (
    <section id="transparency" className="scroll-mt-20 py-20">
      <div className="mx-auto max-w-7xl px-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="flex flex-col items-center"
        >
          <span className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            إثبات بالأدلة
          </span>
          <h2 className="mt-4 text-center text-2xl font-bold md:text-4xl">
            الاختبار الشفاف — شغّله بنفسك الآن
          </h2>
          <p className="mt-3 max-w-2xl text-center leading-relaxed text-muted-foreground">
            هذا ليس فيديو ولا أرقام مثبتة: الویدجت أدناه يشغّل الاستراتيجية على شموع Binance
            الحقيقية ويحسب كل شيء لحظياً — غيّر المعاملات وتحقق بنفسك.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 32 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.05 }}
          transition={{ duration: 0.7, delay: 0.15, ease: "easeOut" }}
          className="mx-auto mt-10 max-w-6xl"
        >
          <BacktestPanel />
        </motion.div>

        <div className="mx-auto mt-6 flex max-w-3xl items-center justify-center gap-2 text-center text-xs text-muted-foreground">
          <Info className="h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
          <p>
            جميع النتائج تاريخية من بيانات فعلية ولا تضمن الأداء المستقبلي — SpotBot منصة محاكاة
            ورقية وليست توصية استثمارية.
          </p>
        </div>
      </div>
    </section>
  );
}
