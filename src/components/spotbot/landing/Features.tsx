"use client";

import { useRef } from "react";
import type { MouseEvent } from "react";
import { motion, type Variants } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { Bot, BrainCircuit, Cpu, Database, LineChart, ShieldCheck } from "lucide-react";

interface FeatureItem {
  icon: LucideIcon;
  title: string;
  desc: string;
}

const FEATURES: FeatureItem[] = [
  {
    icon: Database,
    title: "بيانات حقيقية 100%",
    desc: "شموع وأسعار مباشرة من Binance Public API، بدون محاكاة سعرية أو أرقام مولدة.",
  },
  {
    icon: ShieldCheck,
    title: "اختبار رجعي صادق",
    desc: "كل اختبار يطبق رسوم 0.1% وانزلاق 0.05% على كل أمر، ويعرض منهجية التنفيذ كاملة أمامك.",
  },
  {
    icon: Cpu,
    title: "4 استراتيجيات قابلة للضبط",
    desc: "تقاطع المتوسطات، ارتداد RSI، زخم MACD، وارتداد بولينجر — كلها بمعاملات مفتوحة للتعديل.",
  },
  {
    icon: Bot,
    title: "روبوت مباشر شفاف",
    desc: "يقيّم الإشارات على الشموع المغلقة وينفذ بسعر السوق اللحظي، ويسجل كل صفقة بالوقت والسبب.",
  },
  {
    icon: BrainCircuit,
    title: "تحليل بالذكاء الاصطناعي",
    desc: "قراءة تحليلية متوازنة لنتائج كل اختبار تُجريه، بلا مبالغة ولا وعود أرباح.",
  },
  {
    icon: LineChart,
    title: "مقاييس احترافية",
    desc: "معامل الربح، أقصى تراجع، نسبة شارب، والتعرض للسوق — بنفس معايير المنصات المحترفة.",
  },
];

const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 28 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: "easeOut" } },
};

/** بطاقة مميزة بميل ثلاثي الأبعاد يتبع مؤشر الفأرة (حد أقصى ~7 درجات) */
function TiltCard({ icon: Icon, title, desc }: FeatureItem) {
  const boundsRef = useRef<HTMLDivElement | null>(null);
  const tiltRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const bounds = boundsRef.current;
    const tilt = tiltRef.current;
    if (!bounds || !tilt) return;
    const rect = bounds.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      tilt.style.transform = `rotateY(${(px * -14).toFixed(2)}deg) rotateX(${(py * 14).toFixed(2)}deg)`;
    });
  };

  const handleLeave = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (tiltRef.current) {
      tiltRef.current.style.transform = "rotateY(0deg) rotateX(0deg)";
    }
  };

  return (
    <motion.div variants={item} className="perspective-800">
      <div
        ref={boundsRef}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        className="h-full rounded-2xl border border-border/60 bg-card/50 p-6 transition-colors duration-300 hover:border-primary/40"
      >
        <div
          ref={tiltRef}
          className="preserve-3d"
          style={{
            transform: "rotateY(0deg) rotateX(0deg)",
            transition: "transform 0.25s ease-out",
            willChange: "transform",
          }}
        >
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="mb-2 text-base font-bold text-foreground">{title}</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">{desc}</p>
        </div>
      </div>
    </motion.div>
  );
}

export function Features() {
  return (
    <section id="features" className="scroll-mt-20 py-20">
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
            لماذا SpotBot
          </motion.span>
          <motion.h2 variants={item} className="mt-4 text-center text-2xl font-bold md:text-4xl">
            قوة حقيقية تثبت نفسها بالأرقام
          </motion.h2>
          <motion.p
            variants={item}
            className="mt-3 max-w-2xl text-center leading-relaxed text-muted-foreground"
          >
            لا رسوم متحركة مضللة ولا أرقام وهمية: كل ما تراه محسوب على بيانات سوق فعلية وبمنهجية
            تنفيذ معلنة بالكامل.
          </motion.p>

          <div className="mt-10 grid w-full grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <TiltCard key={f.title} icon={f.icon} title={f.title} desc={f.desc} />
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
