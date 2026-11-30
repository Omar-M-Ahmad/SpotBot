import { NextRequest, NextResponse } from "next/server";
import { updateBotConfig } from "@/lib/botEngine";
import { botConfigSchema, guardMutation, safeJson } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "bot_config", { maxRequests: 15 });
  if (denied) return denied;
  try {
    const parsed = botConfigSchema.safeParse(await safeJson(req));
    if (!parsed.success) {
      return NextResponse.json({ error: "معطيات إعداد غير صالحة" }, { status: 400 });
    }
    const state = await updateBotConfig(parsed.data);
    return NextResponse.json(state);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل حفظ الإعدادات" },
      { status: 400 },
    );
  }
}
