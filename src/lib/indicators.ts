// ===== مؤشرات التحليل الفني (حساب رياضي خالص — يعمل على الخادم والعميل) =====

export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  seed /= period;
  out[period - 1] = seed;
  let prev = seed;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** RSI بطريقة وايلدر */
export function rsi(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gainSum += d;
    else lossSum -= d;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const gain = d > 0 ? d : 0;
    const loss = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export interface MacdResult {
  macdLine: (number | null)[];
  signalLine: (number | null)[];
  hist: (number | null)[];
}

export function macd(values: number[], fast: number, slow: number, signalPeriod: number): MacdResult {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const macdLine: (number | null)[] = values.map((_, i) =>
    emaFast[i] != null && emaSlow[i] != null ? (emaFast[i] as number) - (emaSlow[i] as number) : null,
  );
  const firstIdx = macdLine.findIndex((v) => v != null);
  const signalLine: (number | null)[] = new Array(values.length).fill(null);
  if (firstIdx >= 0) {
    const dense = macdLine.slice(firstIdx) as number[];
    const sig = ema(dense, signalPeriod);
    for (let i = 0; i < sig.length; i++) signalLine[firstIdx + i] = sig[i];
  }
  const hist = macdLine.map((v, i) =>
    v != null && signalLine[i] != null ? v - (signalLine[i] as number) : null,
  );
  return { macdLine, signalLine, hist };
}

export interface BollingerResult {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
}

export function bollinger(values: number[], period: number, mult: number): BollingerResult {
  const middle = sma(values, period);
  const upper: (number | null)[] = new Array(values.length).fill(null);
  const lower: (number | null)[] = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const m = middle[i];
    if (m == null) continue;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - m;
      variance += d * d;
    }
    const sd = Math.sqrt(variance / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { upper, middle, lower };
}

// ---------- إضافات محرك الذكاء التكيفي (ATR / ADX / ER / Donchian / إحصاءات) ----------

/** متوسط المدى الحقيقي (Wilder) — يقيس التقلب الفعلي بما يشمل الفجوات السعرية */
export function atr(candles: { h: number; l: number; c: number }[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period + 1 || period <= 0) return out;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].h;
    const l = candles[i].l;
    const pc = candles[i - 1].c;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let acc = 0;
  for (let i = 0; i < period; i++) acc += trs[i];
  let prev = acc / period;
  out[period] = prev;
  for (let i = period; i < trs.length; i++) {
    prev = (prev * (period - 1) + trs[i]) / period;
    out[i + 1] = prev;
  }
  return out;
}

/** ADX (Wilder) — قوة الاتجاه بغض النظر عن اتجاهه */
export function adx(candles: { h: number; l: number; c: number }[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  const n = candles.length;
  if (n < period * 2 + 2 || period <= 0) return out;
  const plusDM: number[] = [0];
  const minusDM: number[] = [0];
  const tr: number[] = [0];
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
    tr.push(Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c)));
  }
  let trS = 0, pS = 0, mS = 0;
  for (let i = 1; i <= period; i++) { trS += tr[i]; pS += plusDM[i]; mS += minusDM[i]; }
  const dxs: { idx: number; dx: number }[] = [];
  let prevTr = trS, prevP = pS, prevM = mS;
  for (let i = period + 1; i < n; i++) {
    prevTr = prevTr - prevTr / period + tr[i];
    prevP = prevP - prevP / period + plusDM[i];
    prevM = prevM - prevM / period + minusDM[i];
    const pDI = prevTr > 0 ? (100 * prevP) / prevTr : 0;
    const mDI = prevTr > 0 ? (100 * prevM) / prevTr : 0;
    const denom = pDI + mDI;
    const dx = denom > 0 ? (100 * Math.abs(pDI - mDI)) / denom : 0;
    dxs.push({ idx: i, dx });
  }
  if (dxs.length < period) return out;
  let adxVal = 0;
  for (let i = 0; i < period; i++) adxVal += dxs[i].dx;
  adxVal /= period;
  out[dxs[period - 1].idx] = adxVal;
  for (let i = period; i < dxs.length; i++) {
    adxVal = (adxVal * (period - 1) + dxs[i].dx) / period;
    out[dxs[i].idx] = adxVal;
  }
  return out;
}

/** نسبة كاوفمان للكفاءة — قوة الاتجاه مقابل الضجيج [0..1] */
export function efficiencyRatio(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) {
    const change = Math.abs(values[i] - values[i - period]);
    let vol = 0;
    for (let j = i - period + 1; j <= i; j++) vol += Math.abs(values[j] - values[j - 1]);
    out[i] = vol > 0 ? change / vol : 0;
  }
  return out;
}

/** أعلى/أدنى نطاق دونشيانه (يستخدم الشموع السابقة فقط — بدون الشمعة الحالية) */
export function donchian(candles: { h: number; l: number }[], period: number): { high: (number | null)[]; low: (number | null)[] } {
  const high: (number | null)[] = new Array(candles.length).fill(null);
  const low: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = period; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period; j < i; j++) {
      if (candles[j].h > hi) hi = candles[j].h;
      if (candles[j].l < lo) lo = candles[j].l;
    }
    high[i] = hi;
    low[i] = lo;
  }
  return { high, low };
}

/** رتبة مئينية لقيمة ضمن نافذة تاريخية (لقياس موقع التقلب الحالي) */
export function percentileRank(values: (number | null)[], idx: number, window: number): number | null {
  const current = values[idx];
  if (current == null) return null;
  const start = Math.max(0, idx - window);
  const sample: number[] = [];
  for (let i = start; i < idx; i++) {
    const v = values[i];
    if (v != null) sample.push(v);
  }
  if (sample.length < 10) return null;
  let count = 0;
  for (const v of sample) if (v <= current) count++;
  return count / sample.length;
}

/** الانحراف المعياري المتحرك */
export function rollingStd(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  let sqSum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    sqSum += values[i] * values[i];
    if (i >= period) {
      sum -= values[i - period];
      sqSum -= values[i - period] * values[i - period];
    }
    if (i >= period - 1) {
      const mean = sum / period;
      out[i] = Math.sqrt(Math.max(sqSum / period - mean * mean, 0));
    }
  }
  return out;
}
