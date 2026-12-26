# Decisions

Choices made where the build prompt was silent, unclear or impractical. The safer option was taken.

## Strategy
- A level is used only if untouched before the sweep.
- Level kinds are opening range, previous day, swing and equal highs/lows. Score weights are listed in [docs/STRATEGY.md](docs/STRATEGY.md).
- T3 is the nearest opposing level beyond 2R, otherwise 3R.
- Default minimum turnover is ₹5 crore.
- A stock that looks circuit-locked is excluded by a heuristic, because free data carries no circuit flag.

## Orders and paper fills
- Only the stop and the next target rest at the broker at any time.
- In paper, the next target becomes active from the following candle.
- Exit orders in paper fill at once, with slippage.
- Under 5 shares there is a single 2R exit instead of three parts.
- The replay date cannot be changed while positions are open.

## AI review
- An AI rejection blocks only automation. In approval mode it is shown on the slip and you decide.
- With no DeepSeek key, a fixed rules review is used and labelled RULES.

## Backtest
- It runs the same desk code as replay, with its own minimum score.
- A run is labelled IN-SAMPLE when you already tested overlapping dates with different settings, else OUT-OF-SAMPLE.
- Test fixtures and synthetic data never count in statistics.

## Engineering
- Plain threads run the replay and market loops, so APScheduler was not added.
- TypeScript 5.9 is used instead of 7, for tool compatibility.
- `run.py` serves a production build with `vite preview`, not the dev server.
- Angel's SDK logs request headers and login details on errors, and its socket skips TLS verification. Its logging is silenced and verification is kept on.
- Prices are rounded with NSE tick bands.

## Added after the first handover (requested)
- The desk members were renamed to say what they do, and moved into a left-to-right flow above the river.
- News is scored by a word list, not AI, with a default weight of 10 points. Only headlines older than the clock on screen are used.
- "Dummy trades" are a separate Demo Momentum strategy rather than loosened 1992 Sweep rules, so real results stay honest.
- Demo trades reuse the test-fixture flag: excluded from statistics and the live lock count, and blocked from any broker.
- Demo trading has looser limits (5 open, 40 a day, 5% daily loss, no cooldown).
