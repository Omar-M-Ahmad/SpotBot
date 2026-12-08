import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  clientIp,
  createAdminSessionToken,
  rateLimit,
  verifyAdminToken,
  logAudit,
} from "@/lib/security/guard";

export const dynamic = "force-dynamic";

const loginSchema = z.object({ token: z.string().min(32).max(512) });

export async function POST(req: NextRequest) {
  const secret = process.env.ADMIN_TOKEN;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    return NextResponse.json(
      { error: "إعداد ADMIN_TOKEN غير مكتمل؛ يجب أن يكون سراً عشوائياً بطول 32 بايت على الأقل" },
      { status: 503 },
    );
  }

  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 2_000) {
    return NextResponse.json({ error: "حجم طلب تسجيل الدخول غير صالح" }, { status: 413 });
  }

  const limit = rateLimit(`admin_login:${clientIp(req)}`, 5, 15 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "محاولات تسجيل دخول كثيرة؛ حاول لاحقاً" },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSec) } },
    );
  }

  const origin = req.headers.get("origin");
  const fetchSite = req.headers.get("sec-fetch-site");
  let invalidOrigin = fetchSite === "cross-site";
  if (origin) {
    try {
      invalidOrigin ||= new URL(origin).origin !== new URL(req.url).origin;
    } catch {
      invalidOrigin = true;
    }
  }
  if (invalidOrigin) {
    return NextResponse.json({ error: "طلب تسجيل دخول من مصدر غير مصرح" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success || !verifyAdminToken(parsed.data?.token)) {
    await logAudit("auth", "admin_login_failed");
    return NextResponse.json({ error: "رمز الإدارة غير صحيح" }, { status: 401 });
  }

  await logAudit("auth", "admin_login_success");
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: ADMIN_SESSION_COOKIE,
    value: createAdminSessionToken(),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  });
  return response;
}
