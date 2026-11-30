import { NextRequest, NextResponse } from "next/server";
import { resetBot } from "@/lib/botEngine";
import { guardMutation, resetSchema, safeJson } from "@/lib/security/guard";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "bot_reset", { maxRequests: 4 });
  if (denied) return denied;
  try {
    let initialCapital: number | undefined;
    const body = (await safeJson(req)) as { initialCapital?: number } | null;
    const parsed = resetSchema.safeParse(body ?? {});
    if (parsed.success) initialCapital = parsed.data.initialCapital;
    const state = await resetBot(initialCapital);
    return NextResponse.json(state);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل إعادة التعيين" },
      { status: 500 },
    );
  }
}
