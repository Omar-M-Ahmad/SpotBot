"use client";

import { motion, type Variants } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { FlaskConical, Play, Target } from "lucide-react";

interface Step {
  num: string;
  icon: LucideIcon;
  title: string;
  desc: string;
}

const STEPS: Step[] = [
  {
    num: "01",
    icon: Target,
    title: "اختر الزوج والاستراتيجية",
    desc: "12 زوج سبوت حقيقي و4 استراتيجيات مع معاملات قابلة للضبط بالكامل.",
  },
  {
    num: "02",
    icon: FlaskConical,
    title: "اختبر قبل الالتزام",
    desc: "شغّل الاختبار الرجعي على حتى 1000 شمعة حقيقية واقرأ المقاييس وقراءة الذكاء الاصطناعي.",
  },
  {
    num: "03",
    icon: Play,
    title: "شغّل الروبوت وراقبه لحظياً",
    desc: "تنفيذ ورقي بسعر السوق الحقيقي مع سجل كامل لكل صفقة ولقطات قيمة كل دقيقة.",
  },
];

const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 26 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: "easeOut" } },
};

export function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-20 py-20">
      <div className="mx-auto max-w-7xl px-4">
        <motion.div
          variants={stagger}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.2 }}
          className="flex flex-col items-center"
        >
          <span className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            الرحلة
          </span>
          <motion.h2 variants={item} className="mt-4 text-center text-2xl font-bold md:text-4xl">
            كيف يعمل SpotBot؟
          </motion.h2>
          <motion.p
            variants={item}
            className="mt-3 max-w-2xl text-center leading-relaxed text-muted-foreground"
          >
            ثلاث خطوات من الاختيار إلى المراقبة اللحظية — كلها داخل المتصفح وبأسعار السوق الحقيقية.
          </motion.p>

          <div className="mt-10 grid w-full gap-4 md:grid-cols-3">
            {STEPS.map((step) => (
              <motion.div
                key={step.num}
                variants={item}
                className="glass-card relative overflow-hidden rounded-2xl p-6"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="num text-gradient text-4xl font-bold">{step.num}</span>
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <step.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                </div>
                <h3 className="mt-4 text-base font-bold text-foreground">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.desc}</p>
              </motion.div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
