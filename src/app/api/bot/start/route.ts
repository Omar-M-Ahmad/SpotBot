import { NextRequest, NextResponse } from "next/server";
import { startBot } from "@/lib/botEngine";
import { guardMutation } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "bot_start");
  if (denied) return denied;
  try {
    const state = await startBot();
    return NextResponse.json(state);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل تشغيل الروبوت" },
      { status: 500 },
    );
  }
}
