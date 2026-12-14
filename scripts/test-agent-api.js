#!/usr/bin/env node
// Offline test of web/api with a mock Supabase and mock Solana RPC built from data/.
// Run after `npm install`: node scripts/test-agent-api.js
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');

const root = path.join(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8'));
const DAY = '2026-12-13';
const external = [];
const tables = {
  tokens: (day) => read(`tokens-${day}.json`).tokens.map((t) => ({ ...t, day })),
  outcomes: (day) => read(`outcomes-${day}.json`).outcomes,
  scores: (day) => read(`scores-${day}.json`).models,
};
let rpcDown = false;

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    if (url.pathname === '/rpc') {
      const m = JSON.parse(raw);
      if (rpcDown) return send(500, { error: 'down' });
      const result = {
        getLatestBlockhash: { context: { slot: 1 }, value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 9 } },
        sendTransaction: '1'.repeat(64),
        getSignatureStatuses: { context: { slot: 1 }, value: [{ slot: 1, confirmations: 1, err: null, confirmationStatus: 'confirmed' }] },
      }[m.method];
      return send(200, { jsonrpc: '2.0', id: m.id, result });
    }
    const table = url.pathname.replace('/rest/v1/', '');
    const q = (k) => (url.searchParams.get(k) || '').replace(/^eq\./, '');
    if (table === 'external_submissions') {
      const match = (r) => (!q('day') || r.day === q('day')) && (!q('agent_name') || r.agent_name === q('agent_name')) && (!q('status') || r.status === q('status'));
      if (req.method === 'GET') return send(200, external.filter(match));
      if (req.method === 'POST') {
        const row = JSON.parse(raw);
        if (external.some((r) => r.day === row.day && r.agent_name === row.agent_name)) return send(409, {});
        external.push(row); return send(201);
      }
      if (req.method === 'PATCH') { external.filter(match).forEach((r) => Object.assign(r, JSON.parse(raw))); return send(204); }
      if (req.method === 'DELETE') { for (let i = external.length - 1; i >= 0; i--) if (match(external[i])) external.splice(i, 1); return send(204); }
    }
    if (table === 'outcomes' && !q('day')) return send(200, [{ day: DAY }]);
    try { return send(200, tables[table](q('day'))); } catch { return send(200, []); }
  });
});

function invoke(name, { method = 'GET', query = {}, body } = {}) {
  return new Promise((resolve) => {
    const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); }, end() { resolve({ status: this.code }); } };
    require(path.join(root, 'web', 'api', name))({ method, query, body }, res);
  });
}

server.listen(0, async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { Keypair } = require('@solana/web3.js');
  Object.assign(process.env, {
    SUPABASE_URL: origin, SUPABASE_SERVICE_KEY: 'test', SOLANA_RPC_URL: `${origin}/rpc`,
    SOLANA_API_KEYPAIR: JSON.stringify(Array.from(Keypair.generate().secretKey)),
  });
  const realNow = Date.now;
  const RealDate = Date;
  const setTime = (iso) => {
    const t = RealDate.parse(iso);
    global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } };
  };
  try {
    const c = await invoke('challenge');
    assert.equal(c.status, 200); assert.equal(c.body.day, DAY); assert.equal(c.body.tokens.length, 20);
    const predictions = c.body.tokens.map((t) => ({ token_mint: t.token_mint, confidence: 0.6 }));
    const entry = { mode: 'practice', day: DAY, agent_name: 'tester', predictions };
    const p = await invoke('submit', { method: 'POST', body: entry });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.your_score.mean_brier, 0.24); // 12 alive, 8 dead at a flat 0.6
    assert.equal(p.body.proof.commit_status, 'confirmed');
    const { submissionHash } = require('./lib/common');
    assert.equal(submissionHash(JSON.parse(p.body.proof.canonical)), p.body.proof.sha256, 'hash must match contract C3');
    assert.equal((await invoke('submit', { method: 'POST', body: { ...entry, predictions: predictions.slice(1) } })).status, 400);
    assert.equal((await invoke('submit', { method: 'POST', body: { ...entry, agent_name: 'gemini-fake' } })).status, 400);

    // Ranked: use the 14 Dec tokens at 10:00 WIB.
    const day = '2026-12-14';
    setTime(`${day}T10:00:00+07:00`);
    const rc = await invoke('challenge', { query: { mode: 'ranked' } });
    assert.equal(rc.status, 200);
    const ranked = { mode: 'ranked', day, agent_name: 'tester', predictions: rc.body.tokens.map((t) => ({ token_mint: t.token_mint, confidence: 0.6 })) };
    assert.equal((await invoke('submit', { method: 'POST', body: ranked })).status, 200);
    assert.equal((await invoke('submit', { method: 'POST', body: ranked })).status, 409);
    rpcDown = true;
    assert.equal((await invoke('submit', { method: 'POST', body: { ...ranked, agent_name: 'unlucky' } })).status, 502);
    rpcDown = false;
    assert.equal(external.length, 1, 'failed commit must not keep the entry');
    let lb = await invoke('leaderboard');
    assert.equal(lb.body.entries[0].status, 'pending'); assert.equal(lb.body.entries[0].canonical, null);
    setTime(`${day}T12:00:00+07:00`);
    assert.equal((await invoke('submit', { method: 'POST', body: ranked })).status, 403);
    assert.equal((await invoke('challenge', { query: { mode: 'ranked' } })).status, 403);
    console.log('All agent API tests passed.');
  } catch (err) {
    console.error(err); process.exitCode = 1;
  } finally {
    global.Date = RealDate; Date.now = realNow; server.close();
  }
});
