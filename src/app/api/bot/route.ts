import { NextResponse } from "next/server";
import { getBotState } from "@/lib/botEngine";

export const dynamic = "force-dynamic";

export async function GET() {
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
