// Shared helpers for the external-agent API (Vercel functions, rooted at web/).
// canonical()/hashing MUST stay identical to scripts/lib/common.js (contract C3).
'use strict';
const crypto = require('node:crypto');
const { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } = require('@solana/web3.js');

const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const HOUR = 3_600_000;

const canonical = (v) => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
};
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

// Day D: opens 09:00 WIB (02:00 UTC), closes 12:00 WIB (05:00 UTC).
const todayWib = (now = Date.now()) => new Date(now + 7 * HOUR).toISOString().slice(0, 10);
const opensAt = (day) => Date.parse(`${day}T02:00:00Z`);
const closesAt = (day) => Date.parse(`${day}T05:00:00Z`);

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function db(path, { method = 'GET', body, prefer } = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new ApiError(503, 'Database is not configured on the server.');
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 409) throw new ApiError(409, 'duplicate');
  if (!res.ok) {
    console.error('db error', res.status, (await res.text()).slice(0, 200));
    throw new ApiError(502, 'Database request failed.');
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function tokensFor(day) {
  const rows = await db(`tokens?day=eq.${day}&select=token_mint,pool_address,symbol,pool_created_at,liquidity_usd_open,price_usd_open,volume_24h_open&order=liquidity_usd_open.desc`);
  return rows.map((t) => ({
    token_mint: t.token_mint,
    pool_address: t.pool_address,
    symbol: t.symbol,
    liquidity_usd: Number(t.liquidity_usd_open),
    price_usd: Number(t.price_usd_open),
    volume_24h_usd: t.volume_24h_open === null ? null : Number(t.volume_24h_open),
    pool_age_hours: Math.max(0, Math.round((opensAt(day) - Date.parse(t.pool_created_at)) / HOUR * 10) / 10),
  }));
}

async function outcomesFor(day) {
  const rows = await db(`outcomes?day=eq.${day}&select=token_mint,alive`);
  return new Map(rows.filter((o) => o.alive !== null).map((o) => [o.token_mint, o.alive]));
}

async function latestEvaluatedDay() {
  const rows = await db('outcomes?alive=not.is.null&select=day&order=day.desc&limit=1');
  if (!rows.length) throw new ApiError(503, 'No evaluated day yet.');
  return rows[0].day;
}

// Same definitions as contract C5 (scripts/score.js).
function score(predictions, outcomes) {
  let n = 0, sum = 0, correct = 0, dead = 0, deadCaught = 0;
  for (const p of predictions) {
    if (!outcomes.has(p.token_mint)) continue;
    const alive = outcomes.get(p.token_mint);
    n++;
    sum += (p.confidence - (alive ? 1 : 0)) ** 2;
    if ((p.confidence >= 0.5) === alive) correct++;
    if (!alive) { dead++; if (p.confidence < 0.5) deadCaught++; }
  }
  const r = (x) => Math.round(x * 1e6) / 1e6;
  return n ? { tokens_scored: n, mean_brier: r(sum / n), accuracy: r(correct / n), rug_avoidance: dead ? r(deadCaught / dead) : null } : null;
}

// Control rule frozen 13 Dec 2026 (scripts/run-models.js).
const liquidityRule = (tokens) => tokens.map((t) => ({
  token_mint: t.token_mint,
  confidence: t.liquidity_usd >= 50_000 ? 0.85 : t.liquidity_usd >= 15_000 ? 0.65 : 0.35,
}));

// Writes a memo on Solana devnet with the API's own keypair (never the house commit key).
async function commitMemo(memo) {
  const secret = process.env.SOLANA_API_KEYPAIR;
  if (!secret) return null;
  const signer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
  const connection = new Connection(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed');
  const tx = new Transaction().add(new TransactionInstruction({
    keys: [], programId: new PublicKey(MEMO_PROGRAM_ID), data: Buffer.from(memo, 'utf8'),
  }));
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(signer);
  const signature = await connection.sendRawTransaction(tx.serialize());
  for (let i = 0; i < 30; i++) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const s = value[0];
    if (s && s.err) throw new Error('memo transaction failed');
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) {
      return { signature, explorer: `https://explorer.solana.com/tx/${signature}?cluster=devnet` };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('memo confirmation timed out');
}

const handler = (method, fn) => async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== method) return res.status(405).json({ error: `Use ${method}.` });
  try {
    return res.status(200).json(await fn(req));
  } catch (err) {
    if (!(err instanceof ApiError)) console.error(err);
    return res.status(err.status || 500).json({ error: err instanceof ApiError ? err.message : 'Internal error.' });
  }
};

module.exports = {
  ApiError, canonical, sha256, todayWib, opensAt, closesAt, db, tokensFor, outcomesFor,
  latestEvaluatedDay, score, liquidityRule, commitMemo, handler,
};
