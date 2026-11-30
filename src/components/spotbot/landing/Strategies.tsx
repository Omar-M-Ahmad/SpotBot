"use client";

import { motion, type Variants } from "framer-motion";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { STRATEGY_CATALOG } from "@/lib/strategies";
import { useNavStore } from "@/lib/store";

const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.1 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 26 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: "easeOut" } },
};

export function Strategies() {
  const goDashboard = useNavStore((s) => s.goDashboard);

  return (
    <section id="strategies" className="scroll-mt-20 py-20">
      <div className="mx-auto max-w-7xl px-4">
        <motion.div
          variants={stagger}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.2 }}
          className="flex flex-col items-center"
        >
          <motion.span
            variants={item}
            className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
          >
            المحرك
          </motion.span>
          <motion.h2 variants={item} className="mt-4 text-center text-2xl font-bold md:text-4xl">
            أربع استراتيجيات حقيقية المبنية
          </motion.h2>
          <motion.p
            variants={item}
            className="mt-3 max-w-2xl text-center leading-relaxed text-muted-foreground"
          >
            كل استراتيجية مبنية على حسابات مؤشرات فنية فعلية — عرض المعاملات مفتوح في مختبر
            الاختبار.
          </motion.p>

          <div className="mt-10 grid w-full gap-4 lg:grid-cols-2">
            {STRATEGY_CATALOG.map((s) => (
              <motion.div
                key={s.id}
                variants={item}
                className="glass-card flex flex-col gap-4 rounded-2xl p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-foreground">{s.nameAr}</h3>
                    <span className="num mt-1 block text-xs text-muted-foreground">{s.nameEn}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goDashboard("backtest")}
                  >
                    جرّبه في المختبر
                  </Button>
                </div>

                <p className="text-sm leading-relaxed text-muted-foreground">{s.descAr}</p>

                <div className="flex flex-wrap items-center gap-2">
                  <SlidersHorizontal
                    className="h-3.5 w-3.5 shrink-0 text-primary/70"
                    aria-hidden="true"
                  />
                  {s.params.map((p) => (
                    <span
                      key={p.key}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background/60 px-2 py-1 text-[11px] text-muted-foreground"
                    >
                      {p.label}
                      <span className="num font-bold text-foreground">{p.default}</span>
                    </span>
                  ))}
                </div>
              </motion.div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
