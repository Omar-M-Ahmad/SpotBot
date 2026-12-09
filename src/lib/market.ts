// ===== طبقة بيانات السوق الحقيقية (Binance Public API) مع تخزين مؤقت =====
// لا توجد أي بيانات مُصطنعة هنا — كل الأسعار تأتي من Binance مباشرة.

import type { Candle, Interval, IntervalInfo, Ticker24h } from "./types";

const HOSTS = [
  "https://api.binance.com",
  "https://data-api.binance.vision",
  "https://api-gcp.binance.com",
  "https://api1.binance.com",
  "https://api2.binance.com",
];

interface CacheEntry {
  data: unknown;
  ts: number;
}

const cache = new Map<string, CacheEntry>();

async function binanceGet<T>(path: string, ttlMs: number): Promise<T> {
  const key = path;
  const cached = cache.get(key);
  const now = Date.now();
  if (cached && now - cached.ts < ttlMs) {
    return cached.data as T;
  }
  let lastError: unknown = null;
  for (const host of HOSTS) {
    try {
      const res = await fetch(`${host}${path}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(9000),
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as T;
      cache.set(key, { data: json, ts: now });
      return json;
    } catch (err) {
      lastError = err;
    }
  }
  // لا نُسمّي بيانات منتهية الصلاحية "سعراً مباشراً" عند تعذر جميع المضيفين.
  throw new Error(`تعذر تحديث بيانات السوق من Binance؛ لم تُستخدم ذاكرة قديمة: ${String(lastError)}`);
}

export const INTERVALS: IntervalInfo[] = [
  { id: "5m", label: "5 دقائق", ms: 5 * 60_000, perYear: 105_120 },
  { id: "15m", label: "15 دقيقة", ms: 15 * 60_000, perYear: 35_040 },
  { id: "1h", label: "ساعة واحدة", ms: 60 * 60_000, perYear: 8_760 },
  { id: "4h", label: "4 ساعات", ms: 4 * 60 * 60_000, perYear: 2_190 },
  { id: "1d", label: "يوم واحد", ms: 24 * 60 * 60_000, perYear: 365 },
];

export function isInterval(v: string): v is Interval {
  return INTERVALS.some((i) => i.id === v);
}

export function intervalInfo(id: string): IntervalInfo {
  return INTERVALS.find((i) => i.id === id) ?? INTERVALS[2];
}

/** شموع حقيقية (آخر شمعة قد تكون قيد التكوين) */
export async function getKlines(symbol: string, interval: Interval, limit: number): Promise<Candle[]> {
  const lim = Math.min(Math.max(Math.floor(limit), 50), 1000);
  const sym = symbol.toUpperCase();
  const raw = await binanceGet<(string | number)[][]>(
    `/api/v3/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&limit=${lim}`,
    30_000,
  );
  const candles = raw.map((k) => ({
    t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[5]),
  }));
  if (candles.some((c) =>
    !Number.isFinite(c.t) || !Number.isFinite(c.o) || !Number.isFinite(c.h) ||
    !Number.isFinite(c.l) || !Number.isFinite(c.c) || !Number.isFinite(c.v) ||
    c.t < 0 || c.o <= 0 || c.h <= 0 || c.l <= 0 || c.c <= 0 || c.v < 0 ||
    c.h < Math.max(c.o, c.c) || c.l > Math.min(c.o, c.c) || c.h < c.l
  )) throw new Error("أعادت Binance شموعاً غير صالحة؛ أُوقف التحليل الوقائي.");
  return candles;
}

interface RawTicker24h {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  quoteVolume: string;
}


export interface SymbolTradingRules {
  symbol: string;
  tickSize: number;
  stepSize: number;
  minQty: number;
  maxQty: number;
  minNotional: number;
  maxNotional: number;
}

interface ExchangeInfoFilter {
  filterType: string;
  tickSize?: string;
  stepSize?: string;
  minQty?: string;
  maxQty?: string;
  minNotional?: string;
  maxNotional?: string;
  applyToMarket?: boolean;
  applyMinToMarket?: boolean;
  applyMaxToMarket?: boolean;
}

interface ExchangeInfoSymbol {
  symbol: string;
  status: string;
  isSpotTradingAllowed?: boolean;
  filters: ExchangeInfoFilter[];
}

/** Fetch current Binance Spot filters; no guessed exchange increments are used. */
export async function getSymbolTradingRules(symbol: string): Promise<SymbolTradingRules> {
  const normalized = symbol.toUpperCase();
  const response = await binanceGet<{ symbols: ExchangeInfoSymbol[] }>(
    `/api/v3/exchangeInfo?symbol=${encodeURIComponent(normalized)}`,
    60 * 60_000,
  );
  const entry = response.symbols.find((item) => item.symbol === normalized);
  if (!entry || entry.status !== "TRADING" || entry.isSpotTradingAllowed === false) {
    throw new Error(`Binance Spot symbol is not tradable: ${normalized}`);
  }
  const price = entry.filters.find((item) => item.filterType === "PRICE_FILTER");
  const marketLot = entry.filters.find((item) => item.filterType === "MARKET_LOT_SIZE");
  const lot = entry.filters.find((item) => item.filterType === "LOT_SIZE");
  const notional = entry.filters.find((item) => item.filterType === "NOTIONAL" || item.filterType === "MIN_NOTIONAL");
  const stepSource = marketLot && Number(marketLot.stepSize) > 0 ? marketLot : lot;
  const tickSize = Number(price?.tickSize);
  const stepSize = Number(stepSource?.stepSize);
  const minQty = Number(stepSource?.minQty);
  const maxQty = Number(stepSource?.maxQty);
  const minAppliesToMarket = notional?.applyMinToMarket ?? notional?.applyToMarket ?? true;
  const maxAppliesToMarket = notional?.applyMaxToMarket ?? true;
  const minNotional = minAppliesToMarket ? Number(notional?.minNotional ?? 0) : 0;
  const maxNotional = maxAppliesToMarket ? Number(notional?.maxNotional ?? 0) : 0;
  if (![tickSize, stepSize, minQty, maxQty, minNotional, maxNotional].every(Number.isFinite) ||
      tickSize <= 0 || stepSize <= 0 || minQty < 0 || maxQty <= 0 || minNotional < 0 || maxNotional < 0) {
    throw new Error(`Binance returned invalid trading filters for ${normalized}`);
  }
  return { symbol: normalized, tickSize, stepSize, minQty, maxQty, minNotional, maxNotional };
}

/** ملخصات 24 ساعة حقيقية لعدة رموز */
export async function getTickers(symbols: string[]): Promise<Ticker24h[]> {
  const q = encodeURIComponent(JSON.stringify(symbols.map((s) => s.toUpperCase())));
  const raw = await binanceGet<RawTicker24h[]>(`/api/v3/ticker/24hr?symbols=${q}`, 15_000);
  return raw.map((t) => ({
    symbol: t.symbol,
    price: Number(t.lastPrice),
    changePercent: Number(t.priceChangePercent),
    highPrice: Number(t.highPrice),
    lowPrice: Number(t.lowPrice),
    quoteVolume: Number(t.quoteVolume),
  }));
}

/** السعر اللحظي الحقيقي */
export async function getPrice(symbol: string): Promise<number> {
  const raw = await binanceGet<{ symbol: string; price: string }>(
    `/api/v3/ticker/price?symbol=${encodeURIComponent(symbol.toUpperCase())}`,
    5_000,
  );
  const price = Number(raw.price);
  if (!(price > 0) || !Number.isFinite(price)) throw new Error("أعادت Binance سعراً غير صالح.");
  return price;
}

export async function isValidSymbol(symbol: string): Promise<boolean> {
  try {
    await getPrice(symbol);
    return true;
  } catch {
    return false;
  }
}

/** الأزواج المدعومة في المنصة (كلها حقيقية على Binance سبوت) */
export const TRADING_SYMBOLS = [
  "BTCUSDT",
  "ETHUSDT",
  "BNBUSDT",
  "SOLUSDT",
  "XRPUSDT",
  "ADAUSDT",
  "DOGEUSDT",
  "AVAXUSDT",
  "LINKUSDT",
  "LTCUSDT",
  "DOTUSDT",
  "TRXUSDT",
] as const;

export const SYMBOL_BASE_NAMES: Record<string, string> = {
  BTCUSDT: "بيتكوين",
  ETHUSDT: "إيثريوم",
  BNBUSDT: "بينانس كوين",
  SOLUSDT: "سولانا",
  XRPUSDT: "ريبل",
  ADAUSDT: "كاردانو",
  DOGEUSDT: "دوجكوين",
  AVAXUSDT: "أفالانش",
  LINKUSDT: "شينلينك",
  LTCUSDT: "لايتكوين",
  DOTUSDT: "بولكادوت",
  TRXUSDT: "ترون",
};
