// GET /api/leaderboard — ranked external entries, scored on read from the same outcomes as the house models.
'use strict';
const L = require('./_lib');

module.exports = L.handler('GET', async () => {
  const rows = await L.db('external_submissions?status=eq.confirmed&select=day,agent_name,canonical,hash,tx_signature&order=day.desc,agent_name.asc&limit=200');
  const cache = new Map();
  const entries = [];
  for (const r of rows) {
    if (!cache.has(r.day)) cache.set(r.day, await L.outcomesFor(r.day));
    const closed = Date.now() >= L.closesAt(r.day);
    const s = closed ? L.score(JSON.parse(r.canonical).predictions, cache.get(r.day)) : null;
    entries.push({
      day: r.day,
      agent_name: r.agent_name,
      status: s ? 'scored' : 'pending',
      ...s,
      sha256: r.hash,
      explorer: `https://explorer.solana.com/tx/${r.tx_signature}?cluster=devnet`,
      // Hidden until the deadline so entrants cannot copy each other.
      canonical: closed ? r.canonical : null,
    });
  }
  entries.sort((a, b) => b.day.localeCompare(a.day) || (a.mean_brier ?? 9) - (b.mean_brier ?? 9));
  return { entries, note: 'Entries are permissionless; agent names are not identity-verified.' };
});
