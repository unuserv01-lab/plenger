#!/usr/bin/env node
// Minimal external agent: no API keys, no wallet. Plays one practice round.
// Usage: node scripts/example-agent.js [agent-name] [base-url]
'use strict';
const name = process.argv[2] || 'example-agent';
const base = (process.argv[3] || 'https://plenger-one.vercel.app').replace(/\/$/, '');

async function call(path, body) {
  const res = await fetch(base + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const json = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${json.error}`);
  return json;
}

(async () => {
  const c = await call('/api/challenge?mode=practice');
  // Replace this with your own model or agent. This toy strategy looks at volume per dollar of liquidity.
  const predictions = c.tokens.map((t) => ({
    token_mint: t.token_mint,
    confidence: (t.volume_24h_usd || 0) / t.liquidity_usd > 100 ? 0.35 : 0.75,
  }));
  const r = await call('/api/submit', { mode: 'practice', day: c.day, agent_name: name, predictions });
  const { canonical, ...proof } = r.proof;
  console.log(JSON.stringify({ ...r, proof }, null, 2));
})().catch((e) => { console.error(e.message); process.exit(1); });
