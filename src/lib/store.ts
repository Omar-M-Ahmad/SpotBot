// ===== مخزن التنقل (SPA داخل المسار / مع مزامنة الهاش) =====

import { create } from "zustand";

export type AppView = "landing" | "dashboard";
export type DashboardTab =
  | "overview"
  | "market"
  | "backtest"
  | "live"
  | "history"
  | "intelligence"
  | "research";

interface NavState {
  view: AppView;
  tab: DashboardTab;
  goLanding: () => void;
  goDashboard: (tab?: DashboardTab) => void;
  setTab: (tab: DashboardTab) => void;
  syncFromHash: () => void;
}

const VALID_TABS: DashboardTab[] = [
  "overview",
  "market",
  "backtest",
  "live",
  "history",
  "intelligence",
  "research",
];

function parseHash(): { view: AppView; tab: DashboardTab } {
  if (typeof window === "undefined") return { view: "landing", tab: "overview" };
  const h = window.location.hash.replace(/^#\/?/, "");
  if (h.startsWith("dashboard")) {
    const parts = h.split("/");
    const maybe = parts[1] as DashboardTab | undefined;
    return { view: "dashboard", tab: maybe && VALID_TABS.includes(maybe) ? maybe : "overview" };
  }
  return { view: "landing", tab: "overview" };
}

function writeHash(view: AppView, tab: DashboardTab) {
  if (typeof window === "undefined") return;
  const target = view === "dashboard" ? `#/dashboard/${tab}` : "#/";
  if (window.location.hash !== target) {
    window.history.replaceState(null, "", target);
  }
}

export const useNavStore = create<NavState>((set) => ({
  view: "landing",
  tab: "overview",
  goLanding: () => {
    writeHash("landing", "overview");
    set({ view: "landing" });
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  },
  goDashboard: (tab?: DashboardTab) => {
    const next = tab ?? "overview";
    writeHash("dashboard", next);
    set({ view: "dashboard", tab: next });
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  },
  setTab: (tab: DashboardTab) => {
    writeHash("dashboard", tab);
    set({ tab });
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  },
  syncFromHash: () => {
    const { view, tab } = parseHash();
    set({ view, tab });
  },
}));
