"use client";

import { useState } from "react";
import type { MouseEvent } from "react";
import { LayoutDashboard, Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { LogoWordmark } from "@/components/spotbot/Logo";
import { useNavStore } from "@/lib/store";

interface NavLink {
  href: string;
  label: string;
}

const NAV_LINKS: NavLink[] = [
  { href: "#features", label: "المميزات" },
  { href: "#transparency", label: "الاختبار الشفاف" },
  { href: "#strategies", label: "الاستراتيجيات" },
  { href: "#how", label: "كيف يعمل" },
];

export function scrollToAnchor(hash: string): void {
  document.querySelector(hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function handleAnchorClick(e: MouseEvent<HTMLAnchorElement>, href: string): void {
  e.preventDefault();
  scrollToAnchor(href);
}

export function Nav() {
  const goLanding = useNavStore((s) => s.goLanding);
  const goDashboard = useNavStore((s) => s.goDashboard);
  const [open, setOpen] = useState(false);

  const openSheetLink = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    e.preventDefault();
    setOpen(false);
    scrollToAnchor(href);
  };

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4">
        {/* البداية: الشعار */}
        <button
          type="button"
          onClick={() => goLanding()}
          className="rounded-lg transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          aria-label="SpotBot — العودة إلى الصفحة الرئيسية"
        >
          <LogoWordmark />
        </button>

        {/* المنتصف: روابط الأقسام */}
        <nav className="hidden items-center gap-6 md:flex" aria-label="روابط الصفحة الرئيسية">
          {NAV_LINKS.map((link) => (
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

        {/* النهاية: دخول لوحة التحكم + قائمة الجوال */}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            className="hidden sm:inline-flex"
            onClick={() => goDashboard("overview")}
          >
            <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
            دخول لوحة التحكم
          </Button>

          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                aria-label="فتح قائمة التنقل"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 gap-0">
              <SheetHeader>
                <SheetTitle className="text-start">القائمة</SheetTitle>
                <SheetDescription className="text-start">
                  تنقّل بين أقسام الصفحة
                </SheetDescription>
              </SheetHeader>
              <nav className="flex flex-col gap-1 px-4" aria-label="قائمة الجوال">
                {NAV_LINKS.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    onClick={(e) => openSheetLink(e, link.href)}
                    className="rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {link.label}
                  </a>
                ))}
              </nav>
              <div className="mt-auto p-4">
                <Button
                  className="w-full"
                  onClick={() => {
                    setOpen(false);
                    goDashboard("overview");
                  }}
                >
                  <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                  دخول لوحة التحكم
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
