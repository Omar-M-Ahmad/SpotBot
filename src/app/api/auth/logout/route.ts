import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  clientIp,
  rateLimit,
  logAudit,
} from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const limit = rateLimit(`admin_logout:${clientIp(req)}`, 20, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "طلبات كثيرة؛ حاول لاحقاً" }, { status: 429 });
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
    return NextResponse.json({ error: "طلب من مصدر غير مصرح" }, { status: 403 });
  }

  await logAudit("auth", "admin_logout");
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: ADMIN_SESSION_COOKIE,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return response;
}
