# Sniper Trader V12.1 Pro — Source Audit and SpotBot Research Specification

## Status

Source received and statically reviewed on 2026-12-09. This document records what the Pine Script actually computes and the constraints required before implementing a SpotBot research strategy.

This is a source-code audit, not a claim that the TradingView indicator has been independently backtested or that its signals are profitable.

## 1. Actual signal architecture

### Market structure
- Uses confirmed pivot highs/lows via `ta.pivothigh/ta.pivotlow`.
- A close crossing the last stored pivot is classified as BOS or CHoCH according to the stored directional state.
- The pivot is only knowable after its right-side confirmation bars. The event timestamp for research must therefore be the confirmation candle, never the historical pivot candle.

### Liquidity
- Equal highs/lows compare the latest confirmed pivot against the previous pivot using an ATR-scaled tolerance.
- Only the most recent pair is retained as an active EQH/EQL level; this is not a full liquidity-cluster model.
- Sweep flags are derived from wick/close relationships around that level.

### FVG
- Bullish gap: current low above high[2]. Bearish gap: current high below low[2].
- Optional filters use the middle candle's volume ratio, ATR-scaled gap size, and the middle candle's Delta sign.
- A zone is removed after price crosses its midpoint, not necessarily after a full fill. This lifecycle must be explicit in SpotBot.

### Volume Delta and CVD
- Wick-weighted Delta allocates candle volume using candle geometry. The alternate mode assigns volume by candle direction.
- Neither method observes aggressor-side trades. These values must be named estimated candle delta / estimated CVD, not true order flow or exchange CVD.
- CVD resets at the configured session/day boundary. Divergence compares current cumulative values with values sampled at confirmed price pivots.

### Divergence and absorption zones
- Fast and structural pivots feed exhaustion and absorption-style divergence predicates.
- The so-called passive absorption predicates infer a possible response from price/CVD relationships; no order-book depth, resting limit orders, or executed-trade aggressor classification is present.
- Zones are created from the signal candle's body/wick range and later accumulate estimated Delta while price overlaps them.
- Bounce and breaker signals are separate paths.

### VWAP and moving averages
- VWAP is a volume-weighted running mean with weighted variance bands and selectable anchor.
- Drift classification combines price vs VWAP, VWAP slope over an approximate 15-minute lookback, and price displacement over an approximate one-hour lookback.
- The 10/20/210 moving-average defaults are display overlays; they are not all direct entry gates.

### MTF momentum
- Nine timeframes are scored using close relative to EMA(9), with weights totaling 100.
- The current higher-timeframe candle can change before it closes. `lookahead_off` does not make an unfinished HTF candle final. Research must use only the last completed HTF candle.

### ORB and sessions
- ORB windows are configured for the crypto reset, NY open, and afternoon window.
- The implementation requests a 1-minute expression with `request.security`. On chart timeframes above one minute, this is not a reliable aggregation of every 1-minute intrabar. SpotBot must aggregate all eligible lower-timeframe bars or derive the range from a validated source.
- Session windows are timezone-dependent analytical windows, not universal crypto market opens.

### Entry score and trade management
- Bounce and breakout entries receive a 0–5 integer score from five binary confluence groups. A+ is a threshold label, not a probability or statistical confidence.
- Targets are ATR multiples and the stop is placed beyond the signal zone. TP1 can move the stop to entry.
- The Pine drawing engine marks targets as touched but does not reduce position quantity at TP1/TP2. It is not a complete partial-fill portfolio simulator.
- The script can emit short-side alerts. SpotBot is Spot-only: bearish setups must map to sell/exit/avoid-buy decisions, never to opening a borrowed short position.

## 2. Material correctness risks to address

1. **Estimated Delta mislabeled as institutional flow:** preserve provenance in all types, metrics, UI, and reports.
2. **Pivot confirmation timing:** record signal availability at the confirmation bar; never backdate a trade to the pivot bar.
3. **Unconfirmed HTF state:** only closed HTF bars may enter a historical or live decision.
4. **ORB lower-timeframe aggregation:** aggregate all 1m bars in the opening window; do not trust a single lower-timeframe `security` sample.
5. **Realtime candle instability:** evaluate strategy entries only from finalized candles. Add explicit tests that changing an unfinished candle cannot alter already-emitted historical decisions.
6. **Absorption claims:** rename as price/CVD absorption proxy unless trade and order-book data are introduced. Even trade prints alone do not prove resting liquidity.
7. **No partial target accounting:** define whether targets are full exit, scaled exits, or diagnostic levels. Backtest actual quantities and fees.
8. **Spot directionality:** no short opening; translate bearish conditions into risk-off or inventory-reduction behavior.
9. **FVG lifecycle:** specify midpoint mitigation versus full fill and test both as separate hypotheses.
10. **Confluence calibration:** retain raw factor flags and score components; do not interpret the score as win probability.

## 3. SpotBot implementation boundary

The existing SpotBot uses TypeScript, shared `Candle` types, a closed-candle strategy interface, and next-candle-open backtest fills. The new research engine should be isolated from the current live bot until it passes unit tests and historical diagnostics.

Proposed modules:
- `src/lib/research/sniper/market-structure.ts`: confirmed pivots, BOS/CHoCH, EQH/EQL and sweep state.
- `src/lib/research/sniper/fvg.ts`: three-candle gaps, filters, mitigation lifecycle.
- `src/lib/research/sniper/volume-delta.ts`: explicitly estimated OHLCV delta/CVD with reset policy and provenance.
- `src/lib/research/sniper/vwap.ts`: anchored VWAP, weighted variance and drift features.
- `src/lib/research/sniper/mtf.ts`: completed higher-timeframe aggregation and momentum state.
- `src/lib/research/sniper/orb.ts`: exact session-window aggregation with timezone-aware boundaries.
- `src/lib/research/sniper/confluence.ts`: transparent 5-factor score and raw flags.
- `src/lib/research/sniper/strategy.ts`: Spot-only entry/exit mapping and parameter validation.

No module should access exchange APIs, database state, or UI state. Each should be a deterministic pure calculation over supplied candles/features.

## 4. Validation sequence

1. Unit-test each primitive independently using hand-constructed candles and edge cases.
2. Add chronology, confirmation-time, no-lookahead, no-repainting, and deterministic replay tests.
3. Compare indicator outputs against Pine on fixed, closed-candle fixtures where semantics match.
4. Test each feature family alone before combinations.
5. Run walk-forward experiments with next-candle-open fills, fees, slippage, exposure constraints, and Spot-only accounting.
6. Report results by market regime, session, and volatility bucket; retain rejected/ablation results.
7. Keep the existing untouched forward-data collection separate. Do not tune on its results.

## 5. Required data levels

| Feature | Minimum data | What can honestly be claimed |
|---|---|---|
| Structure, EQH/EQL, FVG, MA | Closed OHLCV | Price-structure proxy |
| VWAP | OHLCV with volume | Candle-based VWAP approximation |
| Wick-weighted Delta/CVD | OHLCV | Estimated candle Delta/CVD only |
| Aggressor Delta/CVD | Timestamped trades with maker/taker side | Trade-derived order-flow estimate |
| Absorption proxy | Trades + price response | Possible absorption, not proof of resting walls |
| Order-book imbalance | Sequenced depth snapshots/diffs | Visible-book imbalance, subject to feed limits |

## 6. Explicit non-goals

- No claim that the indicator is institutional-grade.
- No direct Pine-to-TypeScript translation without correcting the risks above.
- No short selling in SpotBot.
- No use of unclosed higher-timeframe candles.
- No tuning on the final forward test.
- No production/live trading enablement from this research branch.

## Acceptance gate

The source audit is complete. Implementation can proceed feature-family by feature-family only after the pure calculation contracts and fixtures are defined. A passing test suite proves implementation consistency, not profitability.
