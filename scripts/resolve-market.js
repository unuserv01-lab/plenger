#!/usr/bin/env node
// Manual market admin (contract C6, devnet only). Run by the team, never by cron.
//   node scripts/resolve-market.js --create  --day 2026-12-15 [--demo]
//   node scripts/resolve-market.js --resolve --day 2026-12-15 [--demo]
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY,
//      MARKET_AUTHORITY_KEYPAIR (JSON array) or MARKET_AUTHORITY_KEYPAIR_FILE,
//      MARKET_GATEKEEPER_PUBKEY (for --create; secret stays on the server only)
'use strict';
const fs = require('node:fs');
const { Connection, Keypair, PublicKey, Transaction } = require('@solana/web3.js');
const { ixCreateMarket, ixResolve, marketPda } = require('../web/api/market/_market');
const { opensAt, closesAt } = require('../web/api/_lib');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const day = value('--day');
const isDemo = flag('--demo');
if (!day || (!flag('--create') && !flag('--resolve'))) {
  console.error('Usage: resolve-market.js (--create|--resolve) --day YYYY-MM-DD [--demo]');
  process.exit(1);
}

function authority() {
  if (process.env.MARKET_AUTHORITY_KEYPAIR) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.MARKET_AUTHORITY_KEYPAIR)));
  }
  const file = process.env.MARKET_AUTHORITY_KEYPAIR_FILE
    || `${process.env.HOME}/.secrets/plenger-market/authority-keypair.json`;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8'))));
}

async function db(path) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_KEY not set');
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`supabase ${res.status}`);
  return res.json();
}

(async () => {
  const conn = new Connection(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed');
  const auth = authority();
  const tokens = await db(`tokens?day=eq.${day}&select=token_mint,symbol`);
  if (!tokens.length) throw new Error(`no tokens for ${day}`);
  const outcomes = flag('--resolve')
    ? new Map((await db(`outcomes?day=eq.${day}&select=token_mint,alive`))
        .map((o) => [o.token_mint, o.alive]))
    : new Map();

  for (const t of tokens) {
    const market = marketPda(t.token_mint, day, isDemo);
    const exists = await conn.getAccountInfo(market);
    let ix;
    if (flag('--create')) {
      if (exists) { console.log(t.symbol, 'market exists, skip'); continue; }
      const gatekeeper = process.env.MARKET_GATEKEEPER_PUBKEY;
      if (!gatekeeper) throw new Error('MARKET_GATEKEEPER_PUBKEY not set');
      const now = Math.floor(Date.now() / 1000);
      ({ ix } = ixCreateMarket({
        authority: auth.publicKey, gatekeeper: new PublicKey(gatekeeper),
        tokenMint: t.token_mint, day, isDemo,
        openTs: isDemo ? now - 60 : Math.floor(opensAt(day) / 1000),
        closeTs: isDemo ? now + 7 * 24 * 3600 : Math.floor(closesAt(day) / 1000),
      }));
    } else {
      if (!exists) { console.log(t.symbol, 'no market, skip'); continue; }
      if (!outcomes.has(t.token_mint)) { console.log(t.symbol, 'no outcome yet, skip'); continue; }
      const alive = outcomes.get(t.token_mint);
      ({ ix } = ixResolve({
        authority: auth.publicKey, tokenMint: t.token_mint, day, isDemo,
        outcome: alive === null ? 3 : alive ? 1 : 2,
      }));
    }
    const tx = new Transaction().add(ix);
    tx.feePayer = auth.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
    tx.sign(auth);
    const sig = await conn.sendRawTransaction(tx.serialize());
    for (let i = 0; i < 60; i++) {
      const { value } = await conn.getSignatureStatuses([sig]);
      const st = value[0];
      if (st && st.err) throw new Error('tx failed: ' + JSON.stringify(st.err));
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) break;
      if (i === 59) throw new Error('tx confirmation timed out: ' + sig);
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log(t.symbol, market.toBase58(),
      `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
