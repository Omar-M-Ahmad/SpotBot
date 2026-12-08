"use client";

import { FormEvent, ReactNode, useEffect, useState } from "react";

type AuthState = "checking" | "locked" | "authenticated";

export function AdminGate({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>("checking");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (active) setAuth(data.authenticated === true ? "authenticated" : "locked");
      })
      .catch(() => {
        if (active) setAuth("locked");
      });
    return () => {
      active = false;
    };
  }, []);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "تعذر تسجيل الدخول");
      setToken("");
      setAuth("authenticated");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تسجيل الدخول");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setAuth("locked");
  }

  if (auth === "checking") {
    return (
      <main className="grid min-h-screen place-items-center bg-background text-foreground">
        <p className="text-sm text-muted-foreground">التحقق من جلسة الإدارة…</p>
      </main>
    );
  }

  if (auth === "locked") {
    return (
      <main className="grid min-h-screen place-items-center bg-background px-4 text-foreground">
        <form onSubmit={login} className="w-full max-w-sm space-y-5 rounded-2xl border border-white/10 bg-card p-6 shadow-2xl">
          <div className="space-y-2 text-center">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-primary/15 text-primary">SB</div>
            <h1 className="text-xl font-semibold">تسجيل دخول الإدارة</h1>
            <p className="text-sm text-muted-foreground">أدخل رمز الإدارة للوصول إلى لوحة SpotBot.</p>
          </div>
          <label className="block space-y-2">
            <span className="text-sm font-medium">رمز الإدارة</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              minLength={32}
              value={token}
              onChange={(event) => setToken(event.target.value)}
              className="w-full rounded-lg border border-white/15 bg-background px-3 py-3 text-left outline-none focus:border-primary"
              dir="ltr"
              placeholder="ADMIN_TOKEN"
            />
          </label>
          {error ? <p role="alert" className="text-sm text-red-400">{error}</p> : null}
          <button
            type="submit"
            disabled={busy || token.length < 32}
            className="w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "جارٍ التحقق…" : "دخول"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <>
      {children}
      <button
        type="button"
        onClick={logout}
        className="fixed left-4 top-4 z-[100] rounded-lg border border-white/15 bg-card/90 px-3 py-2 text-xs text-foreground shadow-lg backdrop-blur"
      >
        تسجيل الخروج
      </button>
    </>
  );
}
