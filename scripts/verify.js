#!/usr/bin/env node
// Verify the house models' commitments. No API keys needed.
// For each commitment: recompute the SHA-256 from the prediction file, then read the devnet
// transaction and check the memo, the signer, and that the block time is before 12:00 WIB.
// Usage: node scripts/verify.js [YYYY-MM-DD]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { submissionHash, memoText } = require('./lib/common');

const DATA = path.join(__dirname, '..', 'data');
const WALLET = 'B9EU7yDtpo4pEAKy8Yn7dFPNQHVrnrhr6PYQAwGH2eee';
const RPC = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';

async function getTx(signature) {
  const res = await fetch(RPC, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }] }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

(async () => {
  const only = process.argv[2];
  let checked = 0, bad = 0;
  const files = fs.readdirSync(DATA).filter((f) => /^commitments-\d{4}-\d\d-\d\d\.json$/.test(f) && (!only || f.includes(only))).sort();
  for (const file of files) {
    const { day, commitments } = JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8'));
    const submissions = fs.readdirSync(DATA).filter((f) => f.startsWith(`predictions-${day}-`))
      .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')));
    for (const c of commitments) {
      checked++;
      const problems = [];
      const sub = submissions.find((s) => s.model_id === c.model_id);
      if (!sub || submissionHash(sub) !== c.hash) problems.push('hash does not match the prediction file');
      try {
        const tx = c.tx_signature && await getTx(c.tx_signature);
        if (!tx) problems.push('transaction not found on devnet');
        else {
          const memos = tx.transaction.message.instructions.filter((i) => i.program === 'spl-memo').map((i) => i.parsed);
          if (!memos.includes(memoText(day, c.model_id, c.hash))) problems.push('memo differs');
          if (!tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey === WALLET)) problems.push('signer is not the Plenger commit wallet');
          if (!(tx.blockTime * 1000 < Date.parse(`${day}T05:00:00Z`))) problems.push('block time is not before 12:00 WIB');
          if (tx.meta && tx.meta.err) problems.push('transaction failed');
        }
      } catch (err) {
        problems.push(`could not read devnet: ${err.message}`);
      }
      if (problems.length) bad++;
      console.log(`${problems.length ? 'FAIL' : 'OK  '} ${day} ${c.model_id}${problems.length ? ' - ' + problems.join('; ') : ''}`);
    }
  }
  console.log(`${checked - bad}/${checked} commitments verified.`);
  if (bad || !checked) process.exit(1);
})();
