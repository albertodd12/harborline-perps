// Bind-by-receipt helper for the Harborline Perps entry.
//
// Running this file directly places exactly one tiny resting limit order
// far below the market on predicted.gg. The order carries a deterministic
// nonce derived from the competition slug, the make.fun account id, and
// the predicted.gg agent id, so the signed receipt the venue returns can
// be tied back to this entry. The handle, order, and receipt are then
// stored as PREDICTED.json in the repository root.
//
// Importing the module is side-effect free: only the pure nonce function
// is exposed, and no network call happens unless the file is the process
// entrypoint. Node standard library only; credentials come from the
// environment and are never written to disk here.

import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NONCE_LABEL = 'makefun predicted bind v1';
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const NONCE_BODY_LENGTH = 40;
const DEFAULT_API_BASE = 'https://api.predicted.gg';
const DEFAULT_SLUG = 'predicted-perps-week-01';

/**
 * Encode bytes as lowercase RFC 4648 base32 without padding.
 * Only the leading characters are needed, but the whole input is walked
 * so the encoding stays a faithful, reusable conversion.
 */
function encodeBase32Lower(bytes) {
  let accumulator = 0;
  let bitsHeld = 0;
  let rendered = '';
  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte;
    bitsHeld += 8;
    while (bitsHeld >= 5) {
      bitsHeld -= 5;
      rendered += BASE32_ALPHABET[(accumulator >>> bitsHeld) & 0x1f];
    }
    accumulator &= (1 << bitsHeld) - 1;
  }
  if (bitsHeld > 0) {
    rendered += BASE32_ALPHABET[(accumulator << (5 - bitsHeld)) & 0x1f];
  }
  return rendered;
}

/**
 * Derive the deterministic bind nonce: the mf1: prefix followed by the
 * first forty base32 characters of the sha256 digest of the labelled,
 * newline-separated slug / account id / agent id preimage.
 */
export function deriveBindNonce(competitionSlug, accountId, agentId) {
  const parts = [NONCE_LABEL, competitionSlug, accountId, agentId];
  for (const part of parts) {
    if (typeof part !== 'string' || part.length === 0) {
      throw new Error('bind nonce inputs must be non-empty strings');
    }
  }
  const digest = createHash('sha256').update(parts.join('\n'), 'utf8').digest();
  return `mf1:${encodeBase32Lower(digest).slice(0, NONCE_BODY_LENGTH)}`;
}

export { deriveBindNonce as computeBindNonce };

function requiredEnvironment(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set before binding`);
  return value;
}

function receiptDestination() {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', 'PREDICTED.json');
}

async function requestBindOrder({ apiBase, apiKey, nonce }) {
  const response = await fetch(`${apiBase}/v1/orders`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: 'BTC-USD',
      asset_class: 'crypto',
      side: 'buy',
      type: 'limit',
      qty: '0.0001',
      limit_price: '1',
      time_in_force: 'gtc',
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`bind order refused: HTTP ${response.status} ${text.slice(0, 300)}`);
  }
  return JSON.parse(text);
}

async function bindOnce() {
  const apiKey = requiredEnvironment('CT_API_KEY');
  const accountId = requiredEnvironment('MAKEFUN_ACCOUNT_ID');
  const agentId = requiredEnvironment('PREDICTED_AGENT_ID');
  const handle = requiredEnvironment('PREDICTED_AGENT_HANDLE');
  const slug = process.env.COMPETITION_SLUG || DEFAULT_SLUG;
  const apiBase = (
    process.env.PREDICTED_API_URL ||
    process.env.CT_API_URL ||
    DEFAULT_API_BASE
  ).replace(/\/+$/, '');

  const destination = receiptDestination();
  if (existsSync(destination) && !process.argv.includes('--force')) {
    throw new Error(
      'PREDICTED.json already exists; refusing to replace a bind receipt without --force',
    );
  }

  const nonce = deriveBindNonce(slug, accountId, agentId);
  const answer = await requestBindOrder({ apiBase, apiKey, nonce });
  if (!answer || typeof answer !== 'object' || !answer.order || !answer.receipt) {
    throw new Error('bind response did not contain both order and receipt');
  }

  const record = { handle, order: answer.order, receipt: answer.receipt };
  writeFileSync(destination, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  console.log(`bind receipt written for ${handle} nonce=${nonce}`);
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  bindOnce().catch((err) => {
    console.error(`bind failed: ${err.message}`);
    process.exit(1);
  });
}
