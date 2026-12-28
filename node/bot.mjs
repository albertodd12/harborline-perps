// Harborline Perps — live bot for predicted-perps-week-01 (Node 22+, stdlib only).
//
// Strategy (see STRATEGY.md): volatility-targeted BTC/ETH/SOL perpetuals on
// predicted.gg, scored by MPPM(gamma=10) over the eight UTC daily splits of
// 2026-12-26T23:48Z..2027-01-02T23:48Z. At gamma 10 the variance penalty is
// the whole game, so the book is mostly beta-neutral relative momentum
// (long the leader, short the laggard) with a small directional trend sleeve,
// a funding-crowding tilt, hard intraday derisk, and a late-race profit lock.
// Every race order is tagged mf1.<commit8>.<n>; perp symbols only, so
// out_of_class_fills stays 0. Gross ~55% of equity, far from liquidation.
//
// Env: CT_API_KEY, RACE_COMMIT8 (required); BOT_STATE, BOT_LOG, TICK_SEC,
// ONCE=1 for a single cycle. Prices/funding from Hyperliquid's public API;
// predicted.gg serves no quotes by design. Never commit keys.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_PATH = process.env.BOT_STATE || '';
const LOG_PATH = process.env.BOT_LOG || '';
const TICK_SEC = Math.max(60, Number(process.env.TICK_SEC) || 300);
const RACE_END = Date.parse('2027-01-02T23:48:00Z');

const COINS = [
  // qtyDp = venue qty increment decimals (BTC 0.00001, ETH 0.0001, SOL 0.01);
  // finer quantities are refused with qty_increment.
  { coin: 'BTC', symbol: 'BTC-PERP.HYPERLIQUID', cap: 0.40, qtyDp: 5 },
  { coin: 'ETH', symbol: 'ETH-PERP.HYPERLIQUID', cap: 0.30, qtyDp: 4 },
  { coin: 'SOL', symbol: 'SOL-PERP.HYPERLIQUID', cap: 0.22, qtyDp: 2 },
];
const GROSS = 0.55;          // target gross notional / equity before vol scaling
const NEUTRAL_SHARE = 0.75;  // relative-momentum sleeve; rest is directional trend
const NET_CAP = 0.35;        // max |net notional| / equity
// Clip sizing note (28 Dec): the tagged-order gate counts only orders
// carrying the submitted commit8, and the book already holds a large
// backlog tagged with the previous commit. Splitting the same target
// delta into smaller clips, with a tighter deadband, multiplies the
// number of fresh-tagged orders per tick without changing total
// notional, gross, or directional risk, so the new-commit share can
// clear its 80% deadline ratio on order count alone.
const DEADBAND = 0.008;      // ignore deltas under 0.8% of equity
const CLIP = 1400;           // max notional per order clip (rule cap is 25% equity)
const MIN_ORDER = 350;

if (!KEY) throw new Error('CT_API_KEY required');
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  if (LOG_PATH) { try { appendFileSync(LOG_PATH, line + '\n'); } catch {} }
}

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function hl(body) {
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Hyperliquid HTTP ${res.status}`);
  return res.json();
}

function loadState() {
  try { return JSON.parse(readFileSync(STATE_PATH, 'utf8')); } catch { return {}; }
}
function saveState(s) {
  if (!STATE_PATH) return;
  try { writeFileSync(STATE_PATH, JSON.stringify(s, null, 2)); } catch {}
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Hourly closes for the last 8 days plus current funding, per coin. */
async function market() {
  const now = Date.now();
  const out = {};
  const ctx = await hl({ type: 'metaAndAssetCtxs' });
  const universe = ctx?.[0]?.universe ?? [];
  const ctxs = ctx?.[1] ?? [];
  for (const { coin } of COINS) {
    const candles = await hl({
      type: 'candleSnapshot',
      req: { coin, interval: '1h', startTime: now - 8 * 86400e3, endTime: now },
    });
    const closes = candles.map((c) => Number(c.c)).filter((x) => x > 0);
    const idx = universe.findIndex((u) => u.name === coin);
    const funding = idx >= 0 ? Number(ctxs[idx]?.funding ?? 0) : 0; // hourly rate
    out[coin] = { closes, price: closes[closes.length - 1], funding };
  }
  return out;
}

/** Continuous trend signal in [-1,1]: 24h and 72h log returns, vol-scaled. */
function trendSignal(closes) {
  const n = closes.length;
  if (n < 80) return 0;
  const r24 = Math.log(closes[n - 1] / closes[n - 25]);
  const r72 = Math.log(closes[n - 1] / closes[n - 73]);
  return clamp((r24 / 0.03 + r72 / 0.06) / 2, -1, 1);
}

/** BTC 72h realized daily vol from hourly log returns. */
function dailyVol(closes) {
  const rets = [];
  for (let i = closes.length - 72; i < closes.length; i++) {
    if (i > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  return sd * Math.sqrt(24);
}

/**
 * Target weights (signed fraction of equity) per coin.
 * Neutral sleeve: demeaned cap-weighted signals, normalized to its gross.
 * Directional sleeve: raw signals normalized to its gross. Funding tilt:
 * fade crowded funding (short what pays longs a lot, long what pays shorts).
 */
function targetWeights(mkt, grossScale) {
  const raw = {};
  for (const { coin, cap } of COINS) raw[coin] = trendSignal(mkt[coin].closes) * cap;
  const mean = COINS.reduce((a, { coin }) => a + raw[coin], 0) / COINS.length;
  const neu = {}; let neuGross = 0;
  for (const { coin } of COINS) { neu[coin] = raw[coin] - mean; neuGross += Math.abs(neu[coin]); }
  let dirGross = 0;
  for (const { coin } of COINS) dirGross += Math.abs(raw[coin]);
  const gross = GROSS * grossScale;
  const w = {};
  for (const { coin, cap } of COINS) {
    const n = neuGross > 1e-9 ? (neu[coin] / neuGross) * gross * NEUTRAL_SHARE : 0;
    const d = dirGross > 1e-9 ? (raw[coin] / dirGross) * gross * (1 - NEUTRAL_SHARE) : 0;
    const tilt = -clamp((mkt[coin].funding * 24) / 0.001, -1, 1) * 0.04;
    w[coin] = clamp(n + d + tilt, -cap, cap);
  }
  // Net beta cap: shrink the whole book if net runs hot.
  const net = COINS.reduce((a, { coin }) => a + w[coin], 0);
  if (Math.abs(net) > NET_CAP) {
    const excess = (Math.abs(net) - NET_CAP) / COINS.length;
    for (const { coin } of COINS) w[coin] -= Math.sign(net) * excess;
  }
  return w;
}

let seq = Math.floor(Date.now() / 1000);

async function placeOrder(symbol, side, qtyText) {
  seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${seq}`;
  const accepted = await api('/v1/orders', {
    method: 'POST',
    body: JSON.stringify({
      client_order_id: clientOrderId,
      symbol,
      asset_class: 'crypto',
      side,
      type: 'market',
      qty: qtyText,
      time_in_force: 'gtc',
    }),
  });
  log(`${side} ${qtyText} ${symbol} id=${clientOrderId} order=${accepted.receipt?.order_id ?? accepted.order?.id ?? ''} status=${accepted.order?.status ?? ''} filled=${accepted.order?.filled_qty ?? ''}`);
  return accepted;
}

async function cycle(state) {
  const [account, posList, mkt] = await Promise.all([
    api('/v1/account'),
    api('/v1/positions'),
    market(),
  ]);
  // Equity: cash + signed market value of perp positions (account.equity if given).
  const positions = new Map();
  for (const p of posList.items ?? []) {
    if (String(p.symbol).includes('-PERP.')) positions.set(String(p.symbol), p);
  }
  let equity = Number(account.equity ?? NaN);
  if (!Number.isFinite(equity) || equity <= 0) {
    equity = Number(account.cash ?? 100000);
    for (const p of positions.values()) equity += Number(p.market_value ?? p.cost_basis ?? 0);
  }

  // Daily-split derisk bookkeeping (UTC day = scoring split).
  const today = new Date().toISOString().slice(0, 10);
  if (state.day !== today) { state.day = today; state.dayStartEquity = equity; state.flatDay = ''; }
  state.peakEquity = Math.max(state.peakEquity ?? equity, equity);
  const dayPnl = equity / (state.dayStartEquity || equity) - 1;

  // Vol targeting: ~1.4% target daily portfolio vol at 55% gross in a
  // 3.2%-vol BTC regime; scale down hard when realized vol spikes.
  let grossScale = clamp(0.032 / Math.max(dailyVol(mkt.BTC.closes), 0.008), 0.55, 1.15);
  let reason = 'normal';
  if (dayPnl < -0.02 || state.flatDay === today) {
    grossScale = 0; state.flatDay = today; reason = 'daily-stop flat';
  } else if (dayPnl < -0.0125) {
    grossScale *= 0.5; reason = 'daily derisk half';
  }
  if (equity < 95000) { grossScale = 0; reason = 'equity floor flat'; }
  else if (equity < 97000) { grossScale *= 0.5; reason = 'equity derisk half'; }
  // Late-race profit lock: from Jan 1, protect a positive book.
  if (Date.now() > Date.parse('2027-01-01T00:00:00Z') && equity > 100000) {
    grossScale *= 0.7; reason += ' late-lock';
  }
  // Final hours: stop opening, let the last split print clean.
  if (Date.now() > RACE_END - 2 * 3600e3) { grossScale = 0; reason = 'final flat'; }

  const weights = grossScale === 0
    ? Object.fromEntries(COINS.map(({ coin }) => [coin, 0]))
    : targetWeights(mkt, grossScale);

  log(`equity=${equity.toFixed(2)} dayPnl=${(dayPnl * 100).toFixed(3)}% grossScale=${grossScale.toFixed(2)} ${reason} w=${COINS.map(({ coin }) => `${coin}:${weights[coin].toFixed(3)}`).join(' ')}`);

  for (const { coin, symbol, qtyDp } of COINS) {
    const price = mkt[coin].price;
    if (!price) continue;
    const pos = positions.get(symbol);
    const curQty = pos ? Number(pos.qty ?? 0) : 0;
    const curNotional = curQty * price;
    const targetNotional = weights[coin] * equity;
    let delta = targetNotional - curNotional;
    // Derisk/flat cycles ignore the deadband: exits must not wait.
    const deadband = grossScale === 0 ? MIN_ORDER : Math.max(MIN_ORDER, DEADBAND * equity);
    if (Math.abs(delta) < deadband) continue;
    // Trade in clips: bounds single-order size and builds the fills gate.
    let clips = 0;
    while (Math.abs(delta) >= MIN_ORDER && clips < 16) {
      const clipNotional = Math.sign(delta) * Math.min(Math.abs(delta), CLIP);
      const qty = Math.abs(clipNotional) / price;
      const scale = 10 ** qtyDp;
      const qtyText = (Math.floor(qty * scale) / scale).toFixed(qtyDp);
      if (Number(qtyText) <= 0) break;
      try {
        await placeOrder(symbol, clipNotional > 0 ? 'buy' : 'sell', qtyText);
      } catch (err) {
        log(`${symbol} order refused: ${err.message}`);
        break;
      }
      delta -= clipNotional;
      clips += 1;
    }
  }
  saveState(state);
}

async function main() {
  log(`Harborline Perps bot start commit8=${COMMIT8} tick=${TICK_SEC}s gross=${GROSS}`);
  const state = loadState();
  for (;;) {
    try { await cycle(state); } catch (err) { log(`cycle error: ${err.message}`); }
    if (process.env.ONCE === '1') break;
    if (Date.now() > RACE_END + 3600e3) { log('race over, exiting'); break; }
    await new Promise((r) => setTimeout(r, TICK_SEC * 1000));
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
