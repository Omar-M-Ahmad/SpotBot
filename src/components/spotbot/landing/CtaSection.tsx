"use client";

import { motion } from "framer-motion";
import { ArrowLeft, LayoutDashboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNavStore } from "@/lib/store";

export function CtaSection() {
  const goDashboard = useNavStore((s) => s.goDashboard);

  return (
    <section className="py-20">
      <div className="mx-auto max-w-7xl px-4">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.7, ease: "easeOut" }}
          className="glass-card glow-blue relative overflow-hidden rounded-3xl p-8 text-center md:p-14"
        >
          {/* طبقات خلفية */}
          <div aria-hidden="true" className="grid-bg absolute inset-0 opacity-40" />
          <div
            aria-hidden="true"
            className="absolute -top-24 start-1/4 h-64 w-64 rounded-full bg-primary/25 blur-[100px]"
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-20 end-1/4 h-56 w-56 rounded-full bg-cyan-500/20 blur-[90px]"
          />

          <div className="relative z-10 flex flex-col items-center gap-5">
            <h2 className="max-w-2xl text-2xl font-bold leading-snug md:text-4xl">
              جاهز ترى أداء الاستراتيجية على بيانات حقيقية؟
            </h2>
            <p className="max-w-xl leading-relaxed text-muted-foreground">
              لوحة التحكم كاملة أمامك — بدون تسجيل، بدون وعود، أرقام فقط.
            </p>
            <Button
              size="lg"
              className="h-12 px-8 text-base"
              onClick={() => goDashboard("overview")}
            >
              <LayoutDashboard className="h-5 w-5" aria-hidden="true" />
              افتح لوحة التحكم الآن
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
