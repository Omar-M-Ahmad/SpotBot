import { NextRequest, NextResponse } from "next/server";
import { getTickers, TRADING_SYMBOLS } from "@/lib/market";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const symbolsParam = req.nextUrl.searchParams.get("symbols");
  const symbols = symbolsParam
    ? symbolsParam
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 30)
    : [...TRADING_SYMBOLS];
  try {
    const tickers = await getTickers(symbols);
    return NextResponse.json({ tickers, time: Date.now() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "تعذر جلب بيانات السوق", tickers: [] },
      { status: 502 },
    );
  }
}
