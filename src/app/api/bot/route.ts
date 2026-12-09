import { NextRequest, NextResponse } from "next/server";
import { getBotState } from "@/lib/botEngine";
import { guardRead } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = await guardRead(req, "bot_state");
  if (denied) return denied;
  try {
    const state = await getBotState();
    return NextResponse.json(state);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "تعذر جلب حالة الروبوت" },
      { status: 500 },
    );
  }
}
