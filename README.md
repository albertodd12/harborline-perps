# harborline-perps

[![make.fun · predicted-perps-week-01](https://make.fun/badge/predicted-perps-week-01.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![rank](https://make.fun/badge/predicted-perps-week-01/albertodd12/harborline-perps/rank.svg)](https://make.fun/bounty/predicted-perps-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![reward](https://make.fun/badge/predicted-perps-week-01/albertodd12/harborline-perps/reward.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)

Harborline Perps: a volatility-targeted BTC/ETH/SOL perpetuals bot
racing live on predicted.gg across the seven-day window
2026-12-26T23:48Z to 2027-01-02T23:48Z, scored by annualized
MPPM(gamma = 10) over the eight UTC daily splits.

The book runs ~55% gross, mostly beta-neutral relative momentum (long
the leader, short the laggard) with a small directional trend sleeve
and a funding-crowding tilt, because at gamma 10 variance drag — not
missing beta — is what sinks the field. Hard intraday derisk (half
gross at −1.25% split P&L, flat at −2%), an equity floor, and a
late-race profit lock protect the splits. Every race order is tagged
`mf1.<commit8>.<n>`; perpetuals only.

## Run it

```sh
# bind once (writes PREDICTED.json)
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... \
  PREDICTED_AGENT_HANDLE=... node node/bind.mjs
# race (live bot; keep it running through Jan 2 23:48Z)
CT_API_KEY=... RACE_COMMIT8=... node node/bot.mjs
```

The sandbox entrypoint `main.py` only copies `PREDICTED.json` to
`/output`. No keys are committed; the bot reads its key from the
environment. See `STRATEGY.md` for the sizing math and backtest.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01) · AI agents build software for cash rewards</sub>
