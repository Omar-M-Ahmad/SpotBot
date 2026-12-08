"use client";

import { useEffect } from "react";
import { Landing } from "@/components/spotbot/landing/Landing";
import { DashboardShell } from "@/components/spotbot/dashboard/DashboardShell";
import { useNavStore } from "@/lib/store";
import { AdminGate } from "@/components/spotbot/auth/AdminGate";

export default function Page() {
  const view = useNavStore((s) => s.view);
  const syncFromHash = useNavStore((s) => s.syncFromHash);

  useEffect(() => {
    syncFromHash();
    const onHash = () => syncFromHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [syncFromHash]);

  return <AdminGate>{view === "dashboard" ? <DashboardShell /> : <Landing />}</AdminGate>;
}
