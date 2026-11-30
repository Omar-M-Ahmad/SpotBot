import { NextRequest, NextResponse } from "next/server";
import { botTick } from "@/lib/botEngine";
import { guardMutation } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "bot_tick", { maxRequests: 30 });
  if (denied) return denied;
  try {
    const state = await botTick();
    return NextResponse.json(state);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل تنفيذ خطوة المحاكاة" },
      { status: 500 },
    );
  }
}
