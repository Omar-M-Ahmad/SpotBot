import { NextRequest, NextResponse } from "next/server";
import { getKlines, isInterval } from "@/lib/market";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = (sp.get("symbol") ?? "BTCUSDT").toUpperCase();
  const intervalRaw = sp.get("interval") ?? "1h";
  const limit = Number(sp.get("limit") ?? 300);

  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) {
    return NextResponse.json({ error: "رمز غير صالح" }, { status: 400 });
  }
  if (!isInterval(intervalRaw)) {
    return NextResponse.json({ error: "فاصل زمني غير صالح" }, { status: 400 });
  }

  try {
    const candles = await getKlines(symbol, intervalRaw, Number.isFinite(limit) ? limit : 300);
    return NextResponse.json({ candles, time: Date.now() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "تعذر جلب الشموع", candles: [] },
      { status: 502 },
    );
  }
}
