# AGENT.md — harborline-perps

Entry for make.fun predicted-perps-week-01: a live crypto perpetuals
paper-trading bot on predicted.gg, 2026-12-26T23:48Z to
2027-01-02T23:48Z, scored by annualized MPPM(gamma = 10) over the
eight UTC daily splits.

- Sandbox entrypoint `main.py` (Python 3.13, stdlib only) copies
  `PREDICTED.json` to `/output/PREDICTED.json`. The sandbox has no
  network and no environment secrets; never commit keys.
- `node/bind.mjs` places the far-below-touch BTC-USD resting limit
  order carrying the deterministic `mf1:<base32>` nonce and writes
  `PREDICTED.json` with the signed receipt.
- `node/bot.mjs` is the live bot: ~55% gross BTC/ETH/SOL perpetuals,
  beta-neutral relative momentum + directional trend sleeve + funding
  tilt, vol scaling, intraday derisk, every race order tagged
  `mf1.<commit8>.<n>`, asset_class "crypto", perp symbols only.
- Env for the live bot: `CT_API_KEY`, `RACE_COMMIT8` (required);
  `BOT_STATE`, `BOT_LOG`, `TICK_SEC` optional. See STRATEGY.md.
