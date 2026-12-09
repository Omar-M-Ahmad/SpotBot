// ===== طبقة الأمان: تحقق صارم + حد معدل + حماية المصدر + سجل تدقيق =====

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { TRADING_SYMBOLS } from "../market";

const INTERVALS = ["5m", "15m", "1h", "4h", "1d"] as const;

// ---------- مخططات التحقق الصارمة (zod) ----------

export const backtestSchema = z.object({
  symbol: z.string().regex(/^[A-Z]{2,10}USDT$/).refine((s) => (TRADING_SYMBOLS as readonly string[]).includes(s), "رمز غير مدعوم"),
  interval: z.enum(INTERVALS),
  strategyId: z.enum(["ema_cross", "rsi_reversion", "macd_momentum", "bbands_reversion"]),
  params: z.record(z.string(), z.number().finite().min(0).max(500)).optional(),
  initialCapital: z.number().finite().min(100).max(10_000_000).optional(),
  quoteOrderUsd: z.number().finite().min(10).max(1_000_000).optional(),
  feeRate: z.number().finite().min(0).max(0.02).optional(),
  slippageRate: z.number().finite().min(0).max(0.02).optional(),
  limit: z.number().int().min(100).max(20_000).optional(),
  useAdaptive: z.boolean().optional(),
});

export const walkForwardSchema = z.object({
  symbol: z.string().regex(/^[A-Z]{2,10}USDT$/).refine((s) => (TRADING_SYMBOLS as readonly string[]).includes(s), "رمز غير مدعوم"),
  interval: z.enum(INTERVALS),
  strategyId: z.enum(["ema_cross", "rsi_reversion", "macd_momentum", "bbands_reversion"]),
  totalCandles: z.number().int().min(2000).max(15_000).optional(),
  folds: z.number().int().min(2).max(5).optional(),
  initialCapital: z.number().finite().min(100).max(10_000_000).optional(),
  quoteOrderUsd: z.number().finite().min(10).max(1_000_000).optional(),
  feeRate: z.number().finite().min(0).max(0.02).optional(),
  slippageRate: z.number().finite().min(0).max(0.02).optional(),
});

export const botConfigSchema = z.object({
  symbol: z.string().regex(/^[A-Z]{2,10}USDT$/).refine((s) => (TRADING_SYMBOLS as readonly string[]).includes(s), "رمز غير مدعوم").optional(),
  interval: z.enum(INTERVALS).optional(),
  strategyId: z.enum(["ema_cross", "rsi_reversion", "macd_momentum", "bbands_reversion"]).optional(),
  mode: z.enum(["strategy", "adaptive"]).optional(),
  gateBase: z.number().finite().min(0.5).max(0.85).optional(),
  params: z.record(z.string(), z.number().finite().min(0).max(500)).optional(),
  quoteOrderUsd: z.number().finite().min(10).max(1_000_000).optional(),
  initialCapital: z.number().finite().min(100).max(10_000_000).optional(),
});

export const resetSchema = z.object({
  initialCapital: z.number().finite().min(100).max(10_000_000).optional(),
});

export const killSwitchSchema = z.object({
  on: z.boolean(),
  reason: z.string().max(300).optional(),
});

// ---------- حد المعدل (نافذة منزلقة في الذاكرة) ----------

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = buckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0];
    buckets.set(key, bucket);
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)) };
  }
  bucket.timestamps.push(now);
  buckets.set(key, bucket);
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) {
      if (b.timestamps.every((t) => now - t > windowMs)) buckets.delete(k);
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function clientIp(req: Request): string {
  // لا نثق بترويسات الوكيل إلا خلف منصة نعرف أنها تضبطها.
  if (process.env.VERCEL === "1") {
    const forwarded = req.headers.get("x-forwarded-for");
    const realIp = req.headers.get("x-real-ip");
    const candidate = forwarded?.split(",")[0]?.trim() || realIp?.trim();
    if (candidate && candidate.length <= 64) return candidate;
  }
  return process.env.NODE_ENV === "development" ? "local" : "untrusted-proxy";
}

// ---------- مصادقة الإدارة ----------

export const ADMIN_SESSION_COOKIE = "spotbot_admin";
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60;

function constantTimeMatch(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return candidateBytes.length === expectedBytes.length && timingSafeEqual(candidateBytes, expectedBytes);
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function verifyAdminToken(candidate: string | null | undefined): boolean {
  const expected = process.env.ADMIN_TOKEN;
  return Boolean(expected && candidate && constantTimeMatch(candidate, expected));
}

/** إصدار جلسة موقعة قصيرة العمر؛ لا نضع كلمة مرور الإدارة نفسها داخل الكوكي. */
export function createAdminSessionToken(now = Date.now()): string {
  const secret = process.env.ADMIN_TOKEN;
  if (!secret) throw new Error("ADMIN_TOKEN is not configured");
  const expiresAt = Math.floor(now / 1000) + ADMIN_SESSION_TTL_SECONDS;
  const nonce = randomBytes(16).toString("base64url");
  const payload = `${expiresAt}.${nonce}`;
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyAdminSessionToken(token: string | null | undefined, now = Date.now()): boolean {
  const secret = process.env.ADMIN_TOKEN;
  if (!secret || !token) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiresAtRaw, nonce, signature] = parts;
  if (!/^\d+$/.test(expiresAtRaw) || !/^[A-Za-z0-9_-]{20,30}$/.test(nonce) || !signature) return false;

  const expiresAt = Number(expiresAtRaw);
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds ||
      expiresAt > nowSeconds + ADMIN_SESSION_TTL_SECONDS + 60) return false;

  const payload = `${expiresAtRaw}.${nonce}`;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  return constantTimeMatch(signature, expected);
}

export function isAdminAuthenticated(req: Request): boolean {
  const headerToken = req.headers.get("x-admin-token");
  if (headerToken && verifyAdminToken(headerToken)) return true;
  return verifyAdminSessionToken(readCookie(req, ADMIN_SESSION_COOKIE));
}

async function requireAdmin(req: Request, routeKey: string): Promise<NextResponse | null> {
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken || (process.env.NODE_ENV === "production" && Buffer.byteLength(adminToken, "utf8") < 32)) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "إعداد مصادقة الإدارة غير مكتمل على الخادم" },
        { status: 503 },
      );
    }
    return null;
  }

  if (!isAdminAuthenticated(req)) {
    await logAudit("security", "admin_token_rejected", routeKey);
    return NextResponse.json({ error: "يتطلب هذا الإجراء تسجيل دخول الإدارة" }, { status: 401 });
  }

  return null;
}

// ---------- حماية عمليات التعديل ----------

/**
 * حماية موحدة لعمليات التعديل: مصادقة الإدارة + حد المعدل + حماية CSRF.
 * في الإنتاج، غياب ADMIN_TOKEN أو كونه أقصر من 32 بايت يمنع العمليات افتراضياً.
 */
export async function guardMutation(
  req: Request,
  routeKey: string,
  opts?: { maxRequests?: number; windowMs?: number },
): Promise<NextResponse | null> {
  const maxRequests = opts?.maxRequests ?? 12;
  const windowMs = opts?.windowMs ?? 60_000;

  const rl = rateLimit(`${routeKey}:${clientIp(req)}`, maxRequests, windowMs);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `تجاوزت حد الطلبات المسموح — أعد المحاولة بعد ${rl.retryAfterSec} ثانية` },
      { status: 429, headers: { "retry-after": String(rl.retryAfterSec) } },
    );
  }

  const origin = req.headers.get("origin");
  const secFetchSite = req.headers.get("sec-fetch-site");
  let originMismatch = false;
  if (origin) {
    try {
      originMismatch = new URL(origin).origin !== new URL(req.url).origin;
    } catch {
      originMismatch = true;
    }
  }
  if (secFetchSite === "cross-site" || originMismatch) {
    await logAudit("security", "cross_site_rejected", routeKey);
    return NextResponse.json({ error: "طلب من مصدر غير مصرح" }, { status: 403 });
  }

  return requireAdmin(req, routeKey);
}

/** حماية بيانات الإدارة المقروءة (GET) مع حد معدل منفصل. */
export async function guardRead(
  req: Request,
  routeKey: string,
  opts?: { maxRequests?: number; windowMs?: number },
): Promise<NextResponse | null> {
  const rl = rateLimit(`read:${routeKey}:${clientIp(req)}`, opts?.maxRequests ?? 60, opts?.windowMs ?? 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `تجاوزت حد الطلبات المسموح — أعد المحاولة بعد ${rl.retryAfterSec} ثانية` },
      { status: 429, headers: { "retry-after": String(rl.retryAfterSec) } },
    );
  }
  return requireAdmin(req, routeKey);
}

/** استخراج آمن لجسم الطلب مع رسالة خطأ موحدة */
export async function safeJson(req: Request): Promise<unknown | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** سجل التدقيق — كل عملية حساسة تُسجل (لا تُسجل قيم حساسة أبداً) */
export async function logAudit(actor: string, action: string, detail?: string): Promise<void> {
  try {
    await db.auditLog.create({ data: { actor, action, detail: detail?.slice(0, 500) } });
  } catch {
    // التدقيق لا يجب أن يكسر المسار الأساسي
  }
}
