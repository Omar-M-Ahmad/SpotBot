export interface PboCscvResult {
  pbo: number;
  splits: number;
  strategyCount: number;
  sliceCount: number;
  meanOosRankPct: number;
  logits: number[];
}

/** Combinatorial Symmetric Cross-Validation over a frozen strategy return matrix.
 * Rows are strategies; columns are equal-length chronological slices.
 * The candidate set must be frozen before this calculation.
 */
export function calculatePboCscv(
  returnsByStrategy: number[][],
  maxSplits = 2_000,
): PboCscvResult {
  if (!Number.isInteger(maxSplits) || maxSplits < 1) throw new RangeError("maxSplits must be positive");
  const strategies = returnsByStrategy.length;
  const slices = returnsByStrategy[0]?.length ?? 0;
  if (strategies < 2 || slices < 4 || slices % 2 !== 0) {
    throw new RangeError("PBO requires at least two strategies and an even number of at least four slices");
  }
  if (returnsByStrategy.some((row) => row.length !== slices || row.some((v) => !Number.isFinite(v) || v <= -100))) {
    throw new RangeError("return matrix must be rectangular with finite simple returns greater than -100%");
  }

  const half = slices / 2;
  const combinations: number[][] = [];
  const build = (start: number, chosen: number[]): void => {
    if (chosen.length === half) {
      if (chosen[0] !== 0) return; // each split and its complement are the same partition
      combinations.push([...chosen]);
      return;
    }
    for (let i = start; i <= slices - (half - chosen.length); i++) {
      chosen.push(i);
      build(i + 1, chosen);
      chosen.pop();
    }
  };
  build(0, []);
  if (combinations.length > maxSplits) {
    throw new RangeError(`CSCV requires ${combinations.length} splits; maxSplits is ${maxSplits}`);
  }

  const sharpe = (values: number[]): number => {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length - 1);
    return variance <= 1e-18 ? (mean > 0 ? 1e6 : mean < 0 ? -1e6 : 0) : mean / Math.sqrt(variance);
  };
  const logits: number[] = [];
  let rankSum = 0;
  for (const inSample of combinations) {
    const inSet = new Set(inSample);
    const outSample = Array.from({ length: slices }, (_, i) => i).filter((i) => !inSet.has(i));
    const inScores = returnsByStrategy.map((row) => sharpe(inSample.map((i) => row[i])));
    let winner = 0;
    for (let i = 1; i < strategies; i++) if (inScores[i] > inScores[winner]) winner = i;
    const outScores = returnsByStrategy.map((row) => sharpe(outSample.map((i) => row[i])));
    const selected = outScores[winner];
    const less = outScores.filter((value) => value < selected).length;
    const equal = outScores.filter((value) => value === selected).length;
    const rankPct = (less + equal / 2 + 0.5) / strategies;
    const bounded = Math.min(1 - 1e-12, Math.max(1e-12, rankPct));
    const logit = Math.log(bounded / (1 - bounded));
    logits.push(logit);
    rankSum += rankPct;
  }
  return {
    pbo: logits.filter((value) => value < 0).length / logits.length,
    splits: logits.length,
    strategyCount: strategies,
    sliceCount: slices,
    meanOosRankPct: rankSum / logits.length,
    logits,
  };
}

function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

// Peter Acklam's inverse-normal approximation.
function inverseNormalCdf(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError("probability must be between zero and one");
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const low = 0.02425;
  const high = 1 - low;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > high) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export interface DeflatedSharpeResult {
  sharpe: number;
  benchmarkSharpe: number;
  deflatedSharpeRatio: number;
  expectedMaxSharpe: number;
  observations: number;
  trials: number;
  skewness: number;
  kurtosis: number;
}

/** DSR uses per-period simple returns; do not mix frequencies or annualize only one input. */
export function calculateDeflatedSharpeRatio(
  returns: number[],
  trials: number,
  benchmarkSharpe = 0,
): DeflatedSharpeResult {
  if (!Number.isInteger(trials) || trials < 1) throw new RangeError("trials must be a positive integer");
  if (!Number.isFinite(benchmarkSharpe)) throw new RangeError("benchmarkSharpe must be finite");
  if (returns.length < 3 || returns.some((value) => !Number.isFinite(value))) {
    throw new RangeError("DSR requires at least three finite periodic returns");
  }
  const n = returns.length;
  const mean = returns.reduce((sum, value) => sum + value, 0) / n;
  const centered = returns.map((value) => value - mean);
  const m2 = centered.reduce((sum, value) => sum + value ** 2, 0) / n;
  if (m2 <= 1e-24) {
    return { sharpe: 0, benchmarkSharpe, deflatedSharpeRatio: 0.5, expectedMaxSharpe: benchmarkSharpe, observations: n, trials, skewness: 0, kurtosis: 3 };
  }
  const sigma = Math.sqrt(m2);
  const sharpe = mean / sigma;
  const skewness = centered.reduce((sum, value) => sum + (value / sigma) ** 3, 0) / n;
  const kurtosis = centered.reduce((sum, value) => sum + (value / sigma) ** 4, 0) / n;
  const varianceSharpe = Math.max(1e-16, (1 - skewness * sharpe + ((kurtosis - 1) / 4) * sharpe ** 2) / (n - 1));
  const euler = 0.5772156649015329;
  const trialsSafe = Math.max(1, trials);
  const expectedMax = trialsSafe === 1
    ? benchmarkSharpe
    : benchmarkSharpe + Math.sqrt(varianceSharpe) * (
      (1 - euler) * inverseNormalCdf(1 - 1 / trialsSafe) +
      euler * inverseNormalCdf(1 - 1 / (trialsSafe * Math.E))
    );
  const z = (sharpe - expectedMax) / Math.sqrt(varianceSharpe);
  return {
    sharpe,
    benchmarkSharpe,
    deflatedSharpeRatio: normalCdf(z),
    expectedMaxSharpe: expectedMax,
    observations: n,
    trials,
    skewness,
    kurtosis,
  };
}

export interface BootstrapMeanResult {
  mean: number;
  lower95: number;
  upper95: number;
  blockLength: number;
  replications: number;
}

/** Circular moving-block bootstrap; deterministic seed and preserves short-range dependence. */
export function blockBootstrapMeanConfidenceInterval(
  returns: number[],
  options: { blockLength?: number; replications?: number; seed?: number } = {},
): BootstrapMeanResult {
  const blockLength = options.blockLength ?? 24;
  const replications = options.replications ?? 1_000;
  const seed = options.seed ?? 20261209;
  if (returns.length < 10 || returns.some((value) => !Number.isFinite(value))) {
    throw new RangeError("bootstrap requires at least ten finite returns");
  }
  if (!Number.isInteger(blockLength) || blockLength < 1 || blockLength > returns.length) {
    throw new RangeError("blockLength must be between one and the sample length");
  }
  if (!Number.isInteger(replications) || replications < 100 || replications > 50_000) {
    throw new RangeError("replications must be between 100 and 50000");
  }
  if (!Number.isFinite(seed)) throw new RangeError("seed must be finite");
  let state = seed >>> 0;
  const random = (max: number): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 0x1_0000_0000) * max);
  };
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const samples: number[] = [];
  for (let b = 0; b < replications; b++) {
    let sum = 0;
    let count = 0;
    while (count < returns.length) {
      const start = random(returns.length);
      for (let j = 0; j < blockLength && count < returns.length; j++, count++) {
        sum += returns[(start + j) % returns.length];
      }
    }
    samples.push(sum / returns.length);
  }
  samples.sort((a, b) => a - b);
  return {
    mean,
    lower95: samples[Math.floor(0.025 * (samples.length - 1))],
    upper95: samples[Math.floor(0.975 * (samples.length - 1))],
    blockLength,
    replications,
  };
}
