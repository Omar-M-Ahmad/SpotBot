"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Bot,
  Brain,
  CandlestickChart,
  FlaskConical,
  History,
  LayoutDashboard,
  Loader2,
  LogOut,
  Microscope,
  ShieldAlert,
  ShieldOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { LogoWordmark } from "@/components/spotbot/Logo";
import { OverviewTab } from "@/components/spotbot/dashboard/OverviewTab";
import { MarketTab } from "@/components/spotbot/dashboard/MarketTab";
import { BacktestTab } from "@/components/spotbot/dashboard/BacktestTab";
import { LiveBotTab } from "@/components/spotbot/dashboard/LiveBotTab";
import { IntelligenceTab } from "@/components/spotbot/dashboard/IntelligenceTab";
import { ResearchTab } from "@/components/spotbot/dashboard/ResearchTab";
import { HistoryTab } from "@/components/spotbot/dashboard/HistoryTab";
import { useBotState } from "@/hooks/useBotState";
import { useNavStore, type DashboardTab } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { BotState, BotTickResult } from "@/lib/types";

// ===== سياق حالة الروبوت المشترك (نسخة واحدة فقط من الاستطلاع الدوري) =====
interface BotContextValue {
  state: BotState | null;
  loading: boolean;
  actions: string[];
  refresh: () => Promise<void>;
  apply: (s: BotState | BotTickResult) => void;
}

const BotStateContext = createContext<BotContextValue>({
  state: null,
  loading: true,
  actions: [],
  refresh: async () => {},
  apply: () => {},
});

export function useBot() {
  return useContext(BotStateContext);
}

const TABS: { id: DashboardTab; label: string; icon: typeof Bot }[] = [
  { id: "overview", label: "نظرة عامة", icon: LayoutDashboard },
  { id: "market", label: "السوق المباشر", icon: CandlestickChart },
  { id: "backtest", label: "مختبر الاختبار", icon: FlaskConical },
  { id: "live", label: "الروبوت المباشر", icon: Bot },
  { id: "intelligence", label: "الذكاء التكيفي", icon: Brain },
  { id: "research", label: "الأبحاث", icon: Microscope },
  { id: "history", label: "سجل الصفقات", icon: History },
];

function BotStatusChip() {
  const { state } = useBot();
  const running = state?.status === "RUNNING";
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold",
        running
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
          : "border-border bg-muted/60 text-muted-foreground",
      )}
      aria-live="polite"
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          running ? "bg-emerald-400 animate-pulse-dot" : "bg-muted-foreground",
        )}
      />
      {running ? "الروبوت يعمل" : "الروبوت متوقف"}
    </span>
  );
}

export function DashboardShell() {
  const tab = useNavStore((s) => s.tab);
  const setTab = useNavStore((s) => s.setTab);
  const goLanding = useNavStore((s) => s.goLanding);
  const bot = useBotState({ intervalMs: 15_000, autoTick: true });

  // ===== مفتاح الإيقاف الطارئ (استطلاع كل 30 ثانية) =====
  const [killSwitch, setKillSwitch] = useState(false);
  const [killBusy, setKillBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const res = await fetch("/api/risk", { cache: "no-store", signal: ac.signal });
        const json = await res.json();
        if (!res.ok) return;
        if (alive) setKillSwitch(Boolean(json.killSwitch));
      } catch {
        // تجاهل أخطاء الاستطلاع الدوري
      }
    };
    void load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
      ac.abort();
    };
  }, []);

  const setKillSwitchState = async (on: boolean) => {
    setKillBusy(true);
    try {
      const res = await fetch("/api/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "فشل تغيير مفتاح الإيقاف");
      setKillSwitch(Boolean(json.killSwitch));
      if (json.state) bot.apply(json.state as BotState | BotTickResult);
      toast.success(
        on ? "تم تفعيل مفتاح الإيقاف الطارئ — كل التداول موقوف" : "تم إلغاء تفعيل مفتاح الإيقاف الطارئ",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "فشل تغيير مفتاح الإيقاف");
    } finally {
      setKillBusy(false);
    }
  };

  return (
    <BotStateContext.Provider value={bot}>
      <div className="min-h-screen flex flex-col bg-background grid-bg">
        {/* الترويسة */}
        <header className="sticky top-0 z-40 border-b border-border/60 bg-background/85 backdrop-blur-xl">
          <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-3 px-4">
            <button onClick={goLanding} className="flex items-center gap-2" aria-label="العودة للصفحة الرئيسية">
              <LogoWordmark markClassName="h-7 w-7" />
            </button>
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted-foreground md:block">لوحة التحكم</span>
              {killSwitch ? (
                <button
                  onClick={() => void setKillSwitchState(false)}
                  disabled={killBusy}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 text-[11px] font-bold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-60"
                  title="إلغاء تفعيل مفتاح الإيقاف الطارئ"
                >
                  {killBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldAlert className="h-4 w-4" />
                  )}
                  الإيقاف مفعّل
                </button>
              ) : (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <button
                      disabled={killBusy}
                      className="flex h-9 items-center gap-1.5 rounded-lg border border-border/70 px-2.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60"
                      title="مفتاح الإيقاف الطارئ"
                      aria-label="مفتاح الإيقاف الطارئ"
                    >
                      <ShieldAlert className="h-4 w-4 text-rose-400" />
                      <span className="hidden md:inline">مفتاح الإيقاف الطارئ</span>
                    </button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle className="flex items-center gap-2">
                        <ShieldAlert className="h-5 w-5 text-rose-400" />
                        تفعيل مفتاح الإيقاف الطارئ؟
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        مفتاح الإيقاف الطارئ — سيوقف كل التداول فوراً ولا يمكن تشغيل الروبوت حتى إلغاء التفعيل.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>تراجع</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => void setKillSwitchState(true)}
                        className="bg-rose-600 text-white hover:bg-rose-500"
                      >
                        تفعيل الإيقاف
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
              <BotStatusChip />
              <button
                onClick={goLanding}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                aria-label="خروج للصفحة الرئيسية"
                title="خروج للصفحة الرئيسية"
              >
                <LogOut className="h-4 w-4 rotate-180" />
              </button>
            </div>
          </div>
        </header>

        {/* لافتة الإيقاف الطارئ */}
        {killSwitch && (
          <div role="alert" className="border-b border-rose-500/30 bg-rose-500/10">
            <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-2 text-sm font-bold text-rose-300">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                مفتاح الإيقاف الطارئ مفعل — كل التداول موقوف
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={killBusy}
                onClick={() => void setKillSwitchState(false)}
                className="gap-2 border-rose-500/40 bg-transparent text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
              >
                {killBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldOff className="h-4 w-4" />}
                إلغاء التفعيل
              </Button>
            </div>
          </div>
        )}

        <div className="mx-auto flex w-full max-w-7xl flex-1">
          {/* الشريط الجانبي (سطح المكتب) */}
          <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-60 shrink-0 flex-col gap-1 border-e border-border/60 p-3 lg:flex">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all",
                  tab === t.id
                    ? "bg-primary/12 text-primary shadow-[inset_0_0_0_1px_oklch(0.63_0.19_252/25%)]"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <t.icon className="h-4.5 w-4.5" aria-hidden="true" />
                {t.label}
              </button>
            ))}
            <div className="mt-auto rounded-xl border border-border/50 bg-card/50 p-3 text-[10px] leading-relaxed text-muted-foreground">
              <p className="font-semibold text-foreground/80">شفافية كاملة</p>
              <p className="mt-1">
                بيانات شموع وأسعار حقيقية من Binance Public API. التنفيذ محاكاة ورقية برسوم 0.1% وانزلاق 0.05%.
              </p>
            </div>
          </aside>

          {/* المحتوى */}
          <main className="min-w-0 flex-1 px-4 pb-24 pt-5 md:px-6 lg:pb-8">
            {tab === "overview" && <OverviewTab />}
            {tab === "market" && <MarketTab />}
            {tab === "backtest" && <BacktestTab />}
            {tab === "live" && <LiveBotTab />}
            {tab === "intelligence" && <IntelligenceTab />}
            {tab === "research" && <ResearchTab />}
            {tab === "history" && <HistoryTab />}
          </main>
        </div>

        {/* شريط التنقل السفلي (هاتف) */}
        <nav
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border/60 bg-background/90 backdrop-blur-xl lg:hidden"
          aria-label="تنقل لوحة التحكم"
        >
          <div className="mx-auto grid max-w-lg grid-cols-7 pb-[env(safe-area-inset-bottom)]">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={cn(
                  "flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-medium transition-colors",
                  tab === t.id ? "text-primary" : "text-muted-foreground",
                )}
              >
                <t.icon className="h-5 w-5" aria-hidden="true" />
                <span className="leading-none">{t.label}</span>
              </button>
            ))}
          </div>
        </nav>

        {/* التذييل */}
        <footer className="mt-auto border-t border-border/60 bg-card/40 px-4 py-4 pb-24 lg:pb-4">
          <div className="mx-auto max-w-7xl text-center text-[11px] leading-relaxed text-muted-foreground">
            SpotBot — محاكاة تداول ورقية على أسعار سوق حقيقية من Binance Public API. ليست نصيحة استثمارية، والأداء
            السابق لا يضمن النتائج المستقبلية.
          </div>
        </footer>
      </div>
    </BotStateContext.Provider>
  );
}
