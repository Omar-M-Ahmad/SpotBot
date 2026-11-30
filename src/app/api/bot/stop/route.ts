import { NextRequest, NextResponse } from "next/server";
import { stopBot } from "@/lib/botEngine";
import { guardMutation } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "bot_stop");
  if (denied) return denied;
  try {
    const state = await stopBot();
    return NextResponse.json(state);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل إيقاف الروبوت" },
      { status: 500 },
    );
  }
}
