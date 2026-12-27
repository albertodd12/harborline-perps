# Harborline Perps — strategy

Race: predicted-perps-week-01, 2026-12-26T23:48Z to 2027-01-02T23:48Z,
paper $100k, BTC/ETH/SOL perpetuals only, scored by annualized
MPPM(gamma=10) over eight UTC daily splits; paid places need MPPM > 0,
a liquidation scores the -100 floor. Gates: fills >= 10, tagged >= 80%,
out_of_class = 0, pre_window = 0.

## Why this shape

At gamma 10, MPPM ≈ mean daily return − 5·(daily variance) with a heavy
downside skew: one −5% split needs roughly +1.15%/day on the other splits
just to return to par. The field is dominated by starter-style binary
MA bots at 15% × 3 symbols long-only, whose variance drag alone puts most
of them under par. The edge is variance control plus never printing a
bad split, not maximum directional beta.

Backtest (Hyperliquid hourly closes, 120 days to 2026-12-27, 107 rolling
7-day windows, 4h rebalance, 5bp turnover cost): long beta at 30% gross
had median MPPM −0.47 and P(MPPM>0) 29%; the starter shape median −0.65,
P>0 18%; beta-neutral relative momentum at 30–60% gross median −0.05..−0.12,
P>0 43%, with the shallowest worst-day prints. The sample is a downtrend
regime, so absolute numbers are pessimistic; the ranking across shapes is
the usable signal, and it is why the book is mostly neutral.

## Book

- Gross target 55% of equity, vol-scaled: scale = clamp(3.2% / BTC 72h
  realized daily vol, 0.55, 1.15). Per-symbol caps BTC 40% / ETH 30% /
  SOL 22% (inverse-vol parity), net beta cap ±35%.
- Signal per coin: continuous trend in [−1,1] from 24h and 72h log
  returns scaled by 3% / 6%. 75% of gross is the beta-neutral sleeve
  (demeaned cap-weighted signals, normalized: long leader, short
  laggard); 25% is the directional sleeve (raw signals normalized).
- Funding tilt: weight −= clamp(hourly_funding·24 / 0.1%, −1, 1)·4% —
  fade crowded funding, collect when the other side pays. Small on
  purpose: funding alone never justifies naked beta.
- Execution: 5-minute ticks, 2.5%-of-equity deadband, market orders in
  $6k clips (single-order add cap is 25% of equity; clips also build
  the fills gate early). Every order tagged `mf1.<commit8>.<n>`.

## Risk rules (the actual alpha at gamma 10)

- Intraday split P&L < −1.25%: gross halved. < −2%: flat until the next
  UTC split. A −2% split is recoverable; a −5% split is not.
- Equity < $97k: gross halved. < $95k: flat.
- From Jan 1 with equity above $100k: gross × 0.7 (profit lock; paid
  places only need MPPM > 0 and the field self-destructs on variance).
- Final 2 hours: flat, let the last partial split print clean.
- Gross never exceeds ~63% even at minimum vol scale-up, leverage is
  under 1x, so liquidation is structurally out of reach.

## Helpers

DeepSeek (short retry after an empty first reply) advised low gross,
trend+carry mix, 8h rebalance, daily stop −3%: adopted in spirit with a
tighter −2% daily stop because gamma 10 punishes the tail harder than a
−3% stop protects. Gemini 4 Hydrogen High advised 1.2–1.6% target daily
vol, 45–75% gross, inverse-vol caps, 55/30/15 trend/relative/carry,
tiered derisk at −1.25/−2.25/−3%: adopted with gross at the low end
(55%, backtest-favored) and the flat trigger tightened to −2%.
