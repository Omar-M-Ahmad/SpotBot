import { NextRequest, NextResponse } from "next/server";
import { runWalkForward, listExperiments } from "@/lib/trading/walkforward";
import { walkForwardSchema, guardMutation, guardRead, safeJson } from "@/lib/security/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "walkforward", { maxRequests: 4 });
  if (denied) return denied;
  try {
    const parsed = walkForwardSchema.safeParse(await safeJson(req));
    if (!parsed.success) {
      return NextResponse.json({ error: "معطيات غير صالحة" }, { status: 400 });
    }
    const result = await runWalkForward(parsed.data);
    return NextResponse.json({ result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل تشغيل تحليل Walk-Forward" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  const denied = await guardRead(req, "walkforward_history");
  if (denied) return denied;
  try {
    const experiments = await listExperiments(10);
    return NextResponse.json({ experiments });
  } catch {
    return NextResponse.json({ experiments: [] });
  }
}
