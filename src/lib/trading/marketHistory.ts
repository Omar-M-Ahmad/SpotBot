// ===== خدمة البيانات التاريخية للبحوث (سنوات متعددة) =====
// جلب بترقيم صفحات + تحقق صارم من الجودة + تخزين مؤقت في قاعدة البيانات لإعادة الاستخدام.
// توثيق كامل لجودة البيانات: فجوات، تكرارات، شموع غير مغلقة.

import { db } from "@/lib/db";
import type { Candle, Interval } from "../types";
import { intervalInfo } from "../market";

const BINANCE_HOSTS = [
  "https://api.binance.com",
  "https://data-api.binance.vision",
  "https://api-gcp.binance.com",
];

export interface HistoryQuality {
  requestedCandles: number;
  receivedCandles: number;
  missingCandles: number;
  duplicatesRemoved: number;
  invalidRemoved: number;
  from: number | null;
  to: number | null;
  source: string;
  validated: boolean;
}

async function fetchKlinesPage(symbol: string, interval: Interval, startTime?: number, endTime?: number): Promise<(string | number)[][]> {
  let lastErr: unknown = null;
  for (const host of BINANCE_HOSTS) {
    try {
      const params = new URLSearchParams({ symbol, interval, limit: "1000" });
      if (startTime != null) params.set("startTime", String(startTime));
      if (endTime != null) params.set("endTime", String(endTime));
      const res = await fetch(`${host}/api/v3/klines?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as (string | number)[][];
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`تعذر جلب البيانات التاريخية من Binance: ${String(lastErr)}`);
}

function parseKline(k: (string | number)[]): Candle | null {
  const t = Number(k[0]);
  const o = Number(k[1]);
  const h = Number(k[2]);
  const l = Number(k[3]);
  const c = Number(k[4]);
  const v = Number(k[5]);
  if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c) || !Number.isFinite(v)) return null;
  if (t < 0 || o <= 0 || h <= 0 || l <= 0 || c <= 0 || v < 0) return null;
  if (!(h >= l) || !(h >= o) || !(h >= c) || !(l <= o) || !(l <= c)) return null;
  return { t, o, h, l, c, v };
}

/** قراءة الشموع المخزنة من قاعدة البيانات ضمن نطاق زمني */
async function readCached(symbol: string, interval: Interval, fromMs: number, toMs: number): Promise<Candle[]> {
  const rows = await db.candleChunk.findMany({
    where: { symbol, interval, openTime: { gte: Math.floor(fromMs / 1000), lte: Math.floor(toMs / 1000) } },
    orderBy: { openTime: "asc" },
  });
  return rows.map((r) => ({ t: r.openTime * 1000, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }));
}

async function storeCandles(symbol: string, interval: Interval, candles: Candle[]): Promise<void> {
  const ops = candles.map((c) =>
    db.candleChunk.upsert({
      where: { symbol_interval_openTime: { symbol, interval, openTime: Math.floor(c.t / 1000) } },
      create: { symbol, interval, openTime: Math.floor(c.t / 1000), o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, source: "binance" },
      update: { o: c.o, h: c.h, l: c.l, c: c.c, v: c.v },
    }),
  );
  // دفعات لتجنب تجاوز حدود SQLite
  for (let i = 0; i < ops.length; i += 200) {
    await Promise.all(ops.slice(i, i + 200));
  }
}

/**
 * جلب تاريخ شموع مغلفة ومُتحقق منه — يدعم آلاف الشموع عبر الترقيم.
 * - يعيد آخر `totalCandles` شمعة مغلقة فقط (تُستبعد الشمعة قيد التكوين).
 * - يخزن في CandleChunk ويقرأ من الذاكرة عند التوفر.
 */
export async function getHistoricalCandles(
  symbol: string,
  interval: Interval,
  totalCandles: number,
  opts?: { forceRefresh?: boolean },
): Promise<{ candles: Candle[]; quality: HistoryQuality }> {
  const sym = symbol.toUpperCase();
  const iv = intervalInfo(interval);
  const requested = Math.max(100, Math.min(Math.floor(totalCandles), 20_000));
  const stepMs = iv.ms;

  // تقدير النطاق الزمني المطلوب (بهامش 10% للفجوات)
  const now = Date.now();
  const spanMs = requested * stepMs * 1.1;
  const fromMs = now - spanMs;

  const quality: HistoryQuality = {
    requestedCandles: requested,
    receivedCandles: 0,
    missingCandles: 0,
    duplicatesRemoved: 0,
    invalidRemoved: 0,
    from: null,
    to: null,
    source: "binance+cache",
    validated: false,
  };

  // 1) الذاكرة المحلية
  const cached = opts?.forceRefresh ? [] : await readCached(sym, interval, fromMs, now);
  const expectedLatestClosedOpen = Math.floor(now / stepMs) * stepMs - stepMs;
  const cachedLatestOpen = cached[cached.length - 1]?.t ?? 0;
  const trailingCacheIsStale = cachedLatestOpen < expectedLatestClosedOpen;
  const needFetch = opts?.forceRefresh === true || cached.length < requested || trailingCacheIsStale;

  if (needFetch) {
    // 2) جلب بترقيم صفحات رجوعاً من الوقت الحالي
    const collected: Candle[] = [];
    let endTime: number | undefined = undefined;
    for (let pages = 0; pages < Math.ceil(requested / 1000) + 2; pages++) {
      const raw = await fetchKlinesPage(sym, interval, undefined, endTime);
      if (!Array.isArray(raw) || raw.length === 0) break;
      const parsed: Candle[] = [];
      for (const k of raw) {
        const c = parseKline(k);
        if (c) parsed.push(c);
        else quality.invalidRemoved += 1;
      }
      collected.unshift(...parsed);
      const oldest = parsed[0]?.t;
      if (oldest == null || collected.length >= requested + 5) break;
      endTime = oldest - 1;
    }

    // استبعاد الشمعة قيد التكوين (الأحدث غير المغلقة)
    const lastOpen = collected.length ? collected[collected.length - 1].t : 0;
    const closedCollected = lastOpen + stepMs > now ? collected.slice(0, -1) : collected;

    // 3) كشف التكرارات والفرز
    const seen = new Map<number, Candle>();
    for (const c of closedCollected) {
      if (seen.has(c.t)) {
        quality.duplicatesRemoved += 1;
        continue;
      }
      seen.set(c.t, c);
    }
    const sorted = [...seen.values()].sort((a, b) => a.t - b.t);

    // 4) التخزين وإعادة القراءة من القاعدة
    if (sorted.length > 0) {
      await storeCandles(sym, interval, sorted);
    }
  }

  // 5) القراءة النهائية من القاعدة + التحقق من الفجوات
  const final = await readCached(sym, interval, fromMs, now);
  const trimmed = final.slice(-requested);

  const expected = trimmed.length > 1 ? Math.floor((trimmed[trimmed.length - 1].t - trimmed[0].t) / stepMs) + 1 : trimmed.length;
  quality.receivedCandles = trimmed.length;
  quality.missingCandles = Math.max(0, expected - trimmed.length);
  quality.from = trimmed[0]?.t ?? null;
  quality.to = trimmed[trimmed.length - 1]?.t ?? null;
  quality.validated = trimmed.length === requested && quality.missingCandles === 0 && quality.invalidRemoved === 0;

  if (trimmed.length < 100) {
    throw new Error("البيانات التاريخية غير كافية للتحليل الموثوق (أقل من 100 شمعة مغلقة)");
  }
  if (!quality.validated) {
    throw new Error(
      `فشل تحقق جودة البيانات التاريخية: استُلمت ${trimmed.length}/${requested} شمعة، ${quality.missingCandles} فجوات، ${quality.invalidRemoved} قيم غير صالحة. لم يبدأ الاختبار.`,
    );
  }
  return { candles: trimmed, quality };
}
