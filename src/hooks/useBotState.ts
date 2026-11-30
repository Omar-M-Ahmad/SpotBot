"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BotState, BotTickResult } from "@/lib/types";

interface UseBotStateOptions {
  intervalMs?: number;
  /** تشغيل خطوة المحاكاة تلقائياً أثناء التحديث (عندما يعمل الروبوت) */
  autoTick?: boolean;
}

/** حالة الروبوت المباشر مع تحديث دوري وخطوات محاكاة تلقائية */
export function useBotState({ intervalMs = 15_000, autoTick = true }: UseBotStateOptions = {}) {
  const [state, setState] = useState<BotState | null>(null);
  const [actions, setActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<"RUNNING" | "STOPPED">("STOPPED");
  const busyRef = useRef(false);

  const apply = useCallback((s: BotTickResult | BotState) => {
    setState(s);
    statusRef.current = s.status;
    if ("actions" in s && s.actions && s.actions.length > 0) {
      setActions(s.actions);
    }
    setLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const running = statusRef.current === "RUNNING";
      const res = await fetch("/api/bot" + (running && autoTick ? "/tick" : ""), {
        method: running && autoTick ? "POST" : "GET",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "خطأ في حالة الروبوت");
      apply(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطأ غير معروف");
      setLoading(false);
    } finally {
      busyRef.current = false;
    }
  }, [apply, autoTick]);

  useEffect(() => {
    let alive = true;
    const run = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (alive) void refresh();
    };
    run();
    const id = setInterval(run, intervalMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [refresh, intervalMs]);

  return { state, actions, loading, error, refresh, apply, setActions };
}
