"use client";

import { useRef } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { motion, type Variants } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Gauge,
  Layers,
  LayoutDashboard,
  Percent,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNavStore } from "@/lib/store";

const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.08 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 26 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: "easeOut" } },
};

const sceneItem: Variants = {
  hidden: { opacity: 0, scale: 0.92 },
  show: { opacity: 1, scale: 1, transition: { duration: 0.9, delay: 0.25, ease: "easeOut" } },
};

interface CubeFace {
  base: string;
  tint: string;
  transform: string;
}

/** وجوه المكعب الستة — نصف طول المكعب 80px (جوال) و 96px (شاشات متوسطة فأكثر) */
const CUBE_FACES: CubeFace[] = [
  { base: "BTC", tint: "text-cyan-300", transform: "translateZ(var(--cube-half))" },
  { base: "ETH", tint: "text-blue-300", transform: "rotateY(180deg) translateZ(var(--cube-half))" },
  { base: "SOL", tint: "text-sky-300", transform: "rotateY(90deg) translateZ(var(--cube-half))" },
  { base: "BNB", tint: "text-blue-400", transform: "rotateY(-90deg) translateZ(var(--cube-half))" },
  { base: "XRP", tint: "text-cyan-200", transform: "rotateX(90deg) translateZ(var(--cube-half))" },
  { base: "ADA", tint: "text-indigo-300", transform: "rotateX(-90deg) translateZ(var(--cube-half))" },
];

interface FloatChip {
  icon: LucideIcon;
  content: ReactNode;
  position: string;
  visibility: string;
  delay: string;
}

const FLOAT_CHIPS: FloatChip[] = [
  {
    icon: TrendingUp,
    content: (
      <>
        EMA <span className="num">9/21</span> — تقاطع صعودي
      </>
    ),
    position: "start-0 top-6",
    visibility: "hidden sm:flex",
    delay: "0s",
  },
  {
    icon: TrendingDown,
    content: (
      <>
        RSI <span className="num">14</span> — <span className="num">31.5</span>
      </>
    ),
    position: "end-0 top-24",
    visibility: "hidden sm:flex",
    delay: "1.4s",
  },
  {
    icon: Zap,
    content: <>MACD زخم إيجابي</>,
    position: "start-6 bottom-8",
    visibility: "hidden md:flex",
    delay: "2.6s",
  },
];

const TRUST_ITEMS: { icon: LucideIcon; content: ReactNode }[] = [
  {
    icon: Percent,
    content: (
      <>
        رسوم <span className="num font-medium">0.1%</span> مطبقة فعلياً
      </>
    ),
  },
  {
    icon: Gauge,
    content: (
      <>
        انزلاق <span className="num font-medium">0.05%</span> محاكى
      </>
    ),
  },
  {
    icon: Layers,
    content: (
      <>
        <span className="num font-medium">12</span> زوج سبوت حقيقي
      </>
    ),
  },
];

const SCENE_BASE_STYLE: CSSProperties = {
  transform: "rotateY(0deg) rotateX(0deg)",
  transition: "transform 0.2s ease-out",
  willChange: "transform",
};

export function Hero3D() {
  const goDashboard = useNavStore((s) => s.goDashboard);
  const sectionRef = useRef<HTMLElement | null>(null);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  /** بارالاكس الفأرة: تحديث مباشر للـ transform عبر ref بدون أي حالة React */
  const handleMouseMove = (e: MouseEvent<HTMLElement>) => {
    const section = sectionRef.current;
    const scene = sceneRef.current;
    if (!section || !scene) return;
    const rect = section.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      scene.style.transform = `rotateY(${(x * 10).toFixed(2)}deg) rotateX(${(-y * 8).toFixed(2)}deg)`;
    });
  };

  const handleMouseLeave = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sceneRef.current) {
      sceneRef.current.style.transform = "rotateY(0deg) rotateX(0deg)";
    }
  };

  const scrollToTransparency = () => {
    document.querySelector("#transparency")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section
      ref={sectionRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="relative flex min-h-[92svh] items-center overflow-hidden pt-16"
    >
      {/* طبقات الخلفية */}
      <div aria-hidden="true" className="grid-bg absolute inset-0 opacity-60" />
      <div
        aria-hidden="true"
        className="absolute -top-40 start-1/4 h-96 w-96 rounded-full bg-primary/25 blur-[120px]"
      />
      <div
        aria-hidden="true"
        className="absolute bottom-0 end-10 h-80 w-80 rounded-full bg-cyan-500/15 blur-[100px]"
      />
      <div aria-hidden="true" className="floor-3d absolute inset-x-0 bottom-[-40px] h-72" />

      <div className="relative z-10 mx-auto grid w-full max-w-7xl items-center gap-12 px-4 py-16 lg:grid-cols-2">
        {/* عمود النص */}
        <motion.div variants={stagger} initial="hidden" animate="show" className="flex flex-col items-start gap-6">
          <motion.div
            variants={item}
            className="glass-card inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs text-muted-foreground"
          >
            <span aria-hidden="true" className="animate-pulse-dot h-2 w-2 rounded-full bg-emerald-400" />
            <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            محرك تداول فوري — بيانات Binance الحقيقية
          </motion.div>

          <motion.h1 variants={item} className="text-4xl font-bold leading-tight md:text-6xl">
            <span className="block">
              <span className="text-gradient">Spot</span>
              <span className="text-foreground">Bot</span>
            </span>
            <span className="mt-2 block text-2xl font-semibold md:text-3xl">
              بوت التداول الفوري الذكي
            </span>
          </motion.h1>

          <motion.p
            variants={item}
            className="max-w-xl leading-relaxed text-muted-foreground"
          >
            استراتيجيات تحليل فني حقيقية، اختبار رجعي شفاف على شموع Binance الفعلية برسوم
            وانزلاق واقعي، وروبوت مباشر يعرض كل قراره ولحظة تنفيذه — بدون أي أرقام مُصطنعة.
          </motion.p>

          <motion.div variants={item} className="flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              className="glow-blue h-12 px-7 text-base"
              onClick={() => goDashboard("overview")}
            >
              <LayoutDashboard className="h-5 w-5" aria-hidden="true" />
              دخول لوحة التحكم
            </Button>
            <Button
              variant="outline"
              size="lg"
              className="h-12 px-7 text-base"
              onClick={scrollToTransparency}
            >
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              شاهد الاختبار الشفاف
            </Button>
          </motion.div>

          <motion.div
            variants={item}
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground"
          >
            {TRUST_ITEMS.map((t, i) => (
              <span key={i} className="inline-flex items-center gap-1.5">
                <t.icon className="h-3.5 w-3.5 text-primary/80" aria-hidden="true" />
                {t.content}
              </span>
            ))}
          </motion.div>
        </motion.div>

        {/* عمود المشهد ثلاثي الأبعاد */}
        <motion.div
          variants={sceneItem}
          initial="hidden"
          animate="show"
          className="perspective-1200 relative mx-auto h-[300px] w-full max-w-[420px] md:h-[380px]"
        >
          <div ref={sceneRef} style={SCENE_BASE_STYLE} className="preserve-3d h-full w-full">
            {/* توهج مركزي خلف المكعب */}
            <div
              aria-hidden="true"
              className="absolute top-1/2 left-1/2 h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/30 blur-3xl md:h-72 md:w-72"
            />

            {/* حلقة مدارية 1 */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="preserve-3d [transform:rotateX(70deg)]">
                <div className="animate-orbit h-[300px] w-[300px] rounded-full border border-primary/20 md:h-[340px] md:w-[340px]" />
              </div>
            </div>

            {/* حلقة مدارية 2 (عكسية) */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="preserve-3d [transform:rotateX(70deg)]">
                <div className="animate-orbit-reverse h-[300px] w-[300px] rounded-full border border-cyan-400/20 md:h-[420px] md:w-[420px]" />
              </div>
            </div>

            {/* المكعب الزجاجي */}
            <div className="absolute top-1/2 left-1/2 [--cube-half:80px] md:[--cube-half:96px] -translate-x-1/2 -translate-y-1/2">
              <div className="animate-cube-spin preserve-3d h-40 w-40 md:h-48 md:w-48">
                {CUBE_FACES.map((face) => (
                  <div
                    key={face.base}
                    className="absolute inset-0 flex flex-col items-center justify-center gap-1 border border-primary/40 bg-white/[0.04] shadow-[inset_0_0_36px_rgba(59,130,246,0.14)] backdrop-blur-sm"
                    style={{ transform: face.transform }}
                  >
                    <span className={`num text-xl font-bold ${face.tint}`}>{face.base}</span>
                    <span className="num text-[10px] text-muted-foreground">USDT</span>
                  </div>
                ))}
              </div>
            </div>

            {/* شرائح عائمة حول المكعب */}
            {FLOAT_CHIPS.map((chip, i) => (
              <div
                key={i}
                aria-hidden="true"
                style={{ animationDelay: chip.delay }}
                className={`glass-card animate-float-y absolute items-center gap-2 rounded-xl px-3 py-2 text-xs text-muted-foreground ${chip.position} ${chip.visibility}`}
              >
                <chip.icon className="h-3.5 w-3.5 text-primary" />
                <span>{chip.content}</span>
              </div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
