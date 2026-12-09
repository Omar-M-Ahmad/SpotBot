# SpotBot — product roadmap and acceptance gates

## Product objective

Deliver a reliable Binance Spot trading system that can research strategies reproducibly, reject weak strategies, execute only under explicit risk limits, and remain observable and recoverable during exchange/network failures. Profitability is a hypothesis to validate, never a software acceptance claim.

## Current state (2026-12-09)

- Core Spot execution, order-budget, kill-switch and market-price safety fixes are merged in the first delivery stage.
- Session/DST handling and live-entry news blackout safeguards are merged.
- Sniper V12 is isolated as a research-only engine in `research/sniper-full-engine`; PR #11 is open and must not be merged until the research validation gates pass.
- A five-year BTCUSDT 1h diagnostic across all sessions was negative (-8.94%, versus +3.54% buy-and-hold).
- A same-period New York + London/New York overlap comparison was positive (+7.72%, 8.81% max drawdown, PF 1.12), but it is a single-symbol, single-timeframe historical result and not proof of an edge.
- Research limitations remain explicit: estimated OHLCV Delta/CVD, no verified historical news calendar, no genuine order-book absorption, no partial TP fills, and no nine-timeframe Pine parity.

## Delivery stages

### Stage 1 — execution and safety foundation
Acceptance: order arithmetic, budget limits, kill switch atomicity, fail-closed market price handling, regression coverage. Status: merged.

### Stage 2 — market sessions and news controls
Acceptance: IANA/DST-aware sessions; high-impact news blackout blocks new entries while allowing exits; historical reports disclose missing event data. Status: merged.

### Stage 3 — Sniper research engine
Acceptance: deterministic feature pipeline, confirmed pivots, structure/FVG/liquidity logic, explicit estimated-volume provenance, Spot-only simulator, costs, session/regime reports and regression tests. Status: implemented on research branch; PR #11 open; not production-approved.

### Stage 4 — robustness across resolutions and symbols
Run identical documented defaults and cost assumptions on BTCUSDT, ETHUSDT and SOLUSDT at 15m and 5m. For each dataset, retain both all-session baseline and New York + overlap policy. Use checksum-verified Binance Spot archives and publish raw JSON reports. Do not tune parameters per symbol or timeframe.
Acceptance:
- all six datasets download and pass integrity checks;
- deterministic code tests pass;
- all reports include exact date range, candle count, fees, slippage, trades, return, buy-and-hold, drawdown, Sharpe, PF and exposure;
- compare consistency across symbols and resolutions, not only aggregate return.

### Stage 5 — walk-forward and untouched out-of-sample validation
Use rolling folds: 12 months prior history, 3 months validation/embargo, then 3 months OOS; advance by 3 months. Keep the current defaults fixed during this diagnostic. The validation window is not used to tune in this first pass.
Acceptance:
- at least two complete OOS folds per asset/resolution;
- report every fold, positive-fold ratio, average and chained return, drawdown, PF, Sharpe and trade count;
- reject results that depend on one fold, one symbol or one resolution;
- preserve a final untouched forward-data period for later confirmation.

### Stage 6 — strategy refinement and ablation
Only after Stages 4–5: test one hypothesis at a time (session filter, ORB, structure, FVG, volume proxy, regime filter). Use predeclared experiments and keep rejected runs. No broad parameter search on the OOS sample. Address range-regime losses and trading-cost sensitivity.

### Stage 7 — data and indicator fidelity
Improve exact lower-timeframe ORB aggregation, test candle-boundary/session semantics, compare matching closed-candle outputs against the Pine source, and add true trade-derived Delta only if a reliable trades feed is available. Order-book claims require sequenced depth data. Historical news filtering requires a point-in-time event calendar. Never label candle-shape estimates as true order flow.

### Stage 8 — paper trading and operational hardening
Run the accepted candidate in shadow/paper mode with finalized candles only. Record signal time, intended order, simulated/actual fill, spread, slippage, fees, latency, rejected orders, reconnects and risk events. Exercise kill switch, daily loss limits, stale data, rate limits, duplicate orders and process restarts.

Acceptance: a predeclared observation period, reconciled balances/trades, no unresolved critical execution or risk defects, and live-vs-simulated slippage within declared tolerances.

### Stage 9 — controlled live rollout
Only after all prior gates: limited capital, explicit symbol allowlist, conservative exposure, hard daily/weekly loss limits, independent kill switch, alerts, audit trail, rollback and operator runbook. Increase capital only after stable monitored evidence. No automatic promotion based only on backtest metrics.

### Stage 10 — integrated product release
Package configuration/secrets safely, migrations and deployment, dashboard/health monitoring, strategy/version registry, reproducible reports, backup/recovery, incident handling, documentation and release checklist. Keep research, paper and live modes isolated.

## Global release gates

1. No lookahead, repainting, future-candle stop sizing, or candle-return omissions.
2. Same data and assumptions for fair baseline comparisons; all fees and slippage included.
3. Out-of-sample evidence across multiple assets and resolutions; preserve negative results.
4. Risk/execution tests pass independently of strategy tests.
5. Paper-trading evidence and operational recovery tests pass before any live rollout.
6. No claim of guaranteed profit or exact Pine parity where implementation/data do not support it.
