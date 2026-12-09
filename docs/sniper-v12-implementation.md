# Sniper V12 — integrated research implementation

## Scope and isolation

The Sniper engine is a deterministic research-only module under `src/lib/research/sniper`. It does not connect to exchange APIs, write database state, or alter the live strategy registry. The historical runner is `scripts/run-sniper-backtest.ts`; deterministic regressions run with `pnpm test:sniper`.

## Implemented feature families

1. **Market structure:** confirmed pivots, BOS/CHoCH direction state, ATR-tolerant EQH/EQL and wick-sweep/reclaim conditions. A pivot is made available only on its right-confirmation candle.
2. **FVG:** three-candle bullish/bearish gaps, ATR size filter, middle-candle volume-ratio filter, midpoint mitigation after the creation candle.
3. **Volume/CVD:** wick-weighted candle-volume Delta and daily-reset estimated CVD. Pivot divergence is calculated from this estimated series. It is not exchange aggressor-side Delta.
4. **VWAP/MA:** UTC-day candle VWAP with weighted ±2σ bands, plus EMA10/20/50/210 overlays.
5. **MTF:** this implementation currently uses a completed 4-hour EMA(9) context only. It deliberately does **not** claim parity with the Pine source's full nine-timeframe weighted momentum panel; that exact nine-timeframe weighting is a remaining parity item. An unfinished 4-hour bucket is never exposed to the lower-timeframe decision.
6. **Sessions/ORB:** IANA timezone session labels for Sydney, Tokyo, London, New York and their London/New York overlap. The New York 09:30–10:30 ORB is only evaluated when candle resolution is 30 minutes or lower. It is intentionally unavailable on 1-hour input.
7. **Confluence:** six visible binary groups — structure, liquidity sweep, FVG, estimated Delta/CVD divergence, VWAP+MA+MTF, and ORB breakout. The integer score is a rule count, not a probability. The six-factor score is a research adaptation, not a claim of exact Pine score parity.
8. **Spot strategy and risk:** long-only entries, bearish signal exits, 1% equity risk budget per trade, 20% maximum notional allocation, ATR-buffered structural stop (confirmed pivot low, falling back to the signal candle low), 2R target, next-candle-open fills, entry-candle stop checks, stop-first same-candle policy, fees and slippage on both sides. Entry records retain session, simple EMA-based regime label and confluence score; reports aggregate results by session and regime. An optional `allowedSessions` allowlist restricts new entries to selected sessions while leaving exits enabled.

## Explicit data limitations

- Estimated Delta is derived from candle geometry. It does not classify executed trades by aggressor side.
- CVD divergence is therefore a price/estimated-volume proxy.
- `priceRejectionProxy` is a wick/reclaim condition, not proof of passive absorption.
- True aggressor Delta requires timestamped trade data with maker/taker-side information. Order-book imbalance requires sequenced depth data. Neither is fabricated from OHLCV.
- News filtering is supported through supplied UTC blackout windows, but this repository does not yet contain a verified historical macroeconomic calendar. The included historical workflow reports an explicitly unfiltered diagnostic.
- 1-hour candles cannot reconstruct the 09:30 New York ORB. Use 5m/15m/30m source data to test ORB independently.
- The simulator exits the full position at stop, target, bearish signal or final close. It does not claim partial TP1/TP2/TP3 fills from TradingView drawings.

## Historical test policy

The CI workflow downloads checksum-verified Binance Spot BTCUSDT 1h monthly archives, runs the fixed default configuration once, and uploads a JSON report. No parameter search or optimization is performed in that workflow. It is a historical diagnostic, not an untouched forward test. Because no verified event calendar is supplied, it must not be described as news-filtered.

## Run locally

```bash
bun run scripts/download-binance-klines.ts --symbol BTCUSDT --interval 1h --years 5 --output data/BTCUSDT_1h.csv
pnpm test:sniper
bun run scripts/run-sniper-backtest.ts --input data/BTCUSDT_1h.csv --symbol BTCUSDT --interval 1h --output reports/sniper-btcusdt-1h.json
```

For ORB research, download 15m or 5m candles and pass the matching `--interval` value. The same OHLCV-derived Delta limitations still apply.

## Acceptance status

- [x] Integrated pure feature pipeline and Spot-only backtest.
- [x] Deterministic regression script added to CI.
- [x] Checksum-verified Binance Spot historical workflow and JSON artifact.
- [ ] CI typecheck/lint/regressions green on this PR.
- [ ] Historical workflow completes and its actual report is reviewed.
- [ ] Reliable point-in-time news calendar integrated and coverage verified.
- [ ] Trade-level CVD / order-book research added if required.
- [ ] Separate future forward-data collection; no historical tuning on it.

A passing code suite demonstrates internal consistency only. Strategy acceptance requires reviewing the historical report and then a genuinely untouched forward sample.
