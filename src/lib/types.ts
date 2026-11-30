// ===== أنواع مشتركة بين الخادم والعميل (SpotBot) =====

export type Signal = "BUY" | "SELL";

/** شمعة سعرية حقيقية من Binance */
export interface Candle {
  t: number; // وقت الفتح (ms)
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** ملخص 24 ساعة حقيقي */
export interface Ticker24h {
  symbol: string;
  price: number;
  changePercent: number;
  highPrice: number;
  lowPrice: number;
  quoteVolume: number;
}

export type Interval = "5m" | "15m" | "1h" | "4h" | "1d";

export interface IntervalInfo {
  id: Interval;
  label: string;
  ms: number;
  perYear: number;
}

/** تعريف معامل استراتيجية (للعرض في الواجهة) */
export interface StrategyParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

/** خط مؤشر يرسم فوق الشموع */
export interface StrategyOverlay {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
}

/** قراءة لحظية لقيم المؤشرات (للعرض في لوحة الروبوت) */
export interface IndicatorReadout {
  label: string;
  value: string;
}

export interface StrategyComputeResult {
  signals: (Signal | null)[];
  overlays: StrategyOverlay[];
  readout: IndicatorReadout[];
  lastSignal: Signal | null;
}

export interface StrategyMeta {
  id: string;
  nameAr: string;
  nameEn: string;
  descAr: string;
  params: StrategyParamDef[];
}

export interface StrategyDef extends StrategyMeta {
  buyReasonAr: string;
  sellReasonAr: string;
  compute(candles: Candle[], params: Record<string, number>): StrategyComputeResult;
}

/** صفقة مسجلة (اختبار رجعي أو روبر مباشر) */
export interface TradeRecord {
  t: number;
  side: "BUY" | "SELL";
  price: number;
  qty: number;
  quoteAmount: number;
  fee: number;
  pnl: number | null;
  pnlPct: number | null;
  equityAfter: number;
  reason: string;
  candleTime?: number | null;
}

export interface EquityPoint {
  t: number;
  equity: number;
  price: number;
}

export interface ChartMarker {
  t: number;
  side: "BUY" | "SELL";
  price: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  returnPct: number;
  buyHoldReturnPct: number;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  sharpe: number | null;
  avgWinPct: number;
  avgLossPct: number;
  expectancyPct: number;
  bestTradePct: number | null;
  worstTradePct: number | null;
  totalFees: number;
  exposurePct: number;
  avgHoldCandles: number;
  returnVsBuyHold: number;
  /** نسبة Sortino (تقلب هابط فقط) — إضافة v2 */
  sortino?: number | null;
  /** متوسط أقصى تحرك مواتٍ % */
  avgMfePct?: number;
  /** متوسط أقصى تحرك معاكس % */
  avgMaePct?: number;
  /** متوسط R-multiple للصفقات */
  avgRMultiple?: number;
}

export interface BacktestResult {
  symbol: string;
  interval: Interval;
  strategyId: string;
  strategyNameAr: string;
  params: Record<string, number>;
  from: number;
  to: number;
  candlesUsed: number;
  metrics: BacktestMetrics;
  equityCurve: EquityPoint[];
  trades: TradeRecord[];
  overlays: StrategyOverlay[];
  candles: Candle[];
  markers: ChartMarker[];
  /** نموذج التنفيذ الموثق — إضافة v2 */
  executionModelAr?: string;
  /** تقرير جودة البيانات (للتاريخ الموسع) */
  quality?: {
    requestedCandles: number;
    receivedCandles: number;
    missingCandles: number;
    duplicatesRemoved: number;
    invalidRemoved: number;
    from: number | null;
    to: number | null;
    source: string;
    validated: boolean;
  };
  /** إشارات مرفوضة من ذاكرة الأخطاء + نتيجتها الافتراضية بعد 8 شموع (شفافية) */
  vetoedSignals?: { t: number; price: number; outcomePct8: number | null }[];
}

export interface BacktestInput {
  symbol: string;
  interval: Interval;
  strategyId: string;
  params?: Record<string, number>;
  initialCapital?: number;
  quoteOrderUsd?: number;
  feeRate?: number;
  slippageRate?: number;
  limit?: number;
  /** تشغيل المجمع التكيفي (خبراء + تعلم معزول) بدل الاستراتيجية المنفردة */
  useAdaptive?: boolean;
}

/** عرض حالة الروبوت المباشر */
export interface BotTradeView {
  id: string;
  t: number;
  side: "BUY" | "SELL";
  price: number;
  qty: number;
  quoteAmount: number;
  fee: number;
  pnl: number | null;
  pnlPct: number | null;
  reason: string;
  equityAfter: number;
  /** سياق القرار التكيفي (اختياري) */
  regime?: string | null;
  confidence?: number | null;
  mfePct?: number | null;
  maePct?: number | null;
}

export interface BotSnapshotView {
  t: number;
  equity: number;
  price: number;
}

export interface BotState {
  status: "RUNNING" | "STOPPED";
  symbol: string;
  interval: Interval;
  strategyId: string;
  /** وضع القرار: كلاسيكي أو تكيفي (خبراء + تعلم) */
  mode: "strategy" | "adaptive";
  /** بوابة الثقة في الوضع التكيفي */
  gateBase: number;
  params: Record<string, number>;
  quoteOrderUsd: number;
  initialCapital: number;
  feeRate: number;
  slippageRate: number;
  balanceQuote: number;
  positionQty: number;
  avgEntry: number;
  realizedPnl: number;
  totalFees: number;
  price: number;
  changePercent24h: number;
  equity: number;
  positionValue: number;
  unrealizedPnl: number;
  startedAt: number | null;
  lastCandleTime: number | null;
  readout: IndicatorReadout[];
  lastSignal: Signal | null;
  trades: BotTradeView[];
  snapshots: BotSnapshotView[];
  serverTime: number;
  /** مفتاح الإيقاف الطارئ */
  killSwitch: boolean;
  /** مؤشرات محرك الذكاء */
  intelligence: { decisionsCount: number; activeMistakes: number };
}

export interface BotTickResult extends BotState {
  actions: string[];
}

export interface SymbolInfo {
  symbol: string;
  base: string;
  nameAr: string;
}
