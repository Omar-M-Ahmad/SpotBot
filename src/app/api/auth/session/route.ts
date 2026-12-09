import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.ADMIN_TOKEN;
  const configured = Boolean(secret && (process.env.NODE_ENV !== "production" || Buffer.byteLength(secret, "utf8") >= 32));
  return NextResponse.json(
    { authenticated: configured && isAdminAuthenticated(req) },
    { headers: { "cache-control": "no-store, max-age=0" } },
  );
}
