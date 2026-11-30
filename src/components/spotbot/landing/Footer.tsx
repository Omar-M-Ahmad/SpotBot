"use client";

import type { MouseEvent } from "react";
import { Download } from "lucide-react";
import { LogoWordmark } from "@/components/spotbot/Logo";

const QUICK_LINKS: { href: string; label: string }[] = [
  { href: "#features", label: "المميزات" },
  { href: "#transparency", label: "الاختبار الشفاف" },
  { href: "#strategies", label: "الاستراتيجيات" },
  { href: "#how", label: "كيف يعمل" },
];

const SOURCE_CHIPS: string[] = ["Binance Public API", "Next.js 16", "مصدر مفتوح للمنهجية"];

function handleAnchorClick(e: MouseEvent<HTMLAnchorElement>, href: string): void {
  e.preventDefault();
  document.querySelector(href)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-auto border-t border-border/60 bg-card/40">
      <div className="mx-auto max-w-7xl px-4 py-10">
        <div className="grid gap-8 md:grid-cols-3">
          {/* العمود 1: الشعار والوصف */}
          <div className="flex flex-col items-start gap-3">
            <LogoWordmark />
            <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
              محرك تداول فوري بمحرك استراتيجيات حقيقي واختبار شفاف على بيانات Binance الفعلية.
            </p>
          </div>

          {/* العمود 2: روابط سريعة */}
          <div>
            <h3 className="mb-3 text-sm font-bold text-foreground">روابط سريعة</h3>
            <nav className="flex flex-col items-start gap-2" aria-label="روابط التذييل">
              {QUICK_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={(e) => handleAnchorClick(e, link.href)}
                  className="text-sm text-muted-foreground transition-colors hover:text-primary"
                >
                  {link.label}
                </a>
              ))}
            </nav>
          </div>

          {/* العمود 3: مصادر وشعارات */}
          <div>
            <h3 className="mb-3 text-sm font-bold text-foreground">مصادر وشعارات</h3>
            <div className="flex flex-wrap gap-2">
              {SOURCE_CHIPS.map((chip) => (
                <span
                  key={chip}
                  className="rounded-lg border border-border/60 bg-background/60 px-3 py-1.5 text-xs text-muted-foreground"
                >
                  {chip}
                </span>
              ))}
            </div>
            <a
              href="/spotbot-source.zip"
              download="spotbot-source.zip"
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              aria-label="تحميل الكود المصدري لـ SpotBot كملف مضغوط ZIP"
            >
              <Download className="size-4" aria-hidden="true" />
              تحميل الكود المصدري (ZIP)
            </a>
          </div>
        </div>

        {/* الشريط السفلي */}
        <div className="mt-8 flex flex-col items-start justify-between gap-2 border-t border-border/60 pt-6 text-[11px] text-muted-foreground md:flex-row md:items-center">
          <p>
            © <span className="num">{year}</span> SpotBot — جميع الحقوق محفوظة
          </p>
          <p>
            المحاكاة ورقية بالكامل على أسعار حقيقية — ليست نصيحة استثمارية. الأداء السابق لا يضمن
            النتائج المستقبلية.
          </p>
        </div>
      </div>
    </footer>
  );
}
