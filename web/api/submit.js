// POST /api/submit  {mode, day, agent_name, predictions:[{token_mint, confidence}]}
'use strict';
const L = require('./_lib');

const NAME = /^[a-z0-9][a-z0-9-]{2,31}$/;
const RESERVED = /^(gemini|gemma|flint|liquidity|plenger)/;
const DAILY_CAP = 200;

function parse(body, tokens) {
  const list = body.predictions;
  if (!Array.isArray(list) || list.length !== tokens.length) {
    throw new L.ApiError(400, `predictions must have exactly ${tokens.length} entries, one per token.`);
  }
  const byMint = new Map(list.map((p) => [p && p.token_mint, p]));
  return tokens.map((t) => {
    const p = byMint.get(t.token_mint);
    if (!p) throw new L.ApiError(400, `Missing prediction for ${t.token_mint}.`);
    if (typeof p.confidence !== 'number' || !(p.confidence >= 0 && p.confidence <= 1)) {
      throw new L.ApiError(400, `confidence for ${t.token_mint} must be a number from 0 to 1.`);
    }
    return { token_mint: t.token_mint, pool_address: t.pool_address, alive: p.confidence >= 0.5, confidence: p.confidence };
  }).sort((a, b) => (a.token_mint < b.token_mint ? -1 : 1));
}

module.exports = L.handler('POST', async (req) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const { mode, day, agent_name: agent } = body;
  if (mode !== 'practice' && mode !== 'ranked') throw new L.ApiError(400, 'mode must be "practice" or "ranked".');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new L.ApiError(400, 'day must be YYYY-MM-DD (copy it from /api/challenge).');
  if (typeof agent !== 'string' || !NAME.test(agent) || RESERVED.test(agent)) {
    throw new L.ApiError(400, 'agent_name: 3-32 chars of a-z, 0-9, "-"; must not start with a house model name.');
  }
  const ranked = mode === 'ranked';
  // Two minutes of margin so the memo is confirmed before the deadline.
  if (ranked && (day !== L.todayWib() || Date.now() < L.opensAt(day) || Date.now() >= L.closesAt(day) - 120_000)) {
    throw new L.ApiError(403, 'Ranked submissions are accepted 09:00-11:58 WIB for the current day only.');
  }

  let outcomes;
  if (!ranked) {
    outcomes = await L.outcomesFor(day);
    if (!outcomes.size) throw new L.ApiError(400, 'That day has no outcomes; get a fresh practice challenge.');
  }
  const tokens = await L.tokensFor(day);
  if (!tokens.length) throw new L.ApiError(400, 'No tokens for that day.');
  const predictions = parse(body, tokens);

  const canonical = L.canonical({ season: 0, day, model_id: agent, predictions, submitted_at: new Date().toISOString().replace('Z', '+00:00') });
  const hash = L.sha256(canonical);
  const memo = `PLENGER:${ranked ? 'EXT' : 'PRACTICE'}:${day}:${agent}:${hash}`;

  if (!ranked) {
    // The score must still come back if devnet is down.
    let commit = null;
    let commitStatus = 'skipped';
    try {
      commit = await L.commitMemo(memo);
      if (commit) commitStatus = 'confirmed';
    } catch (err) {
      console.error(err);
      commitStatus = 'failed';
    }
    const house = await L.db(`scores?day=eq.${day}&select=model_id,mean_brier,accuracy,rug_avoidance&order=mean_brier.asc`);
    return {
      mode, day, agent_name: agent,
      your_score: L.score(predictions, outcomes),
      house_models_same_day: house,
      liquidity_rule_same_day: { ...L.score(L.liquidityRule(tokens), outcomes), note: 'Computed now for comparison; not a committed prediction.' },
      lower_brier_is_better: true,
      unranked: 'Practice outcomes are already public. This score is a demo, not evidence of skill.',
      proof: { canonical, sha256: hash, memo, commit_status: commitStatus, ...commit },
    };
  }

  const count = await L.db(`external_submissions?day=eq.${day}&select=agent_name&limit=${DAILY_CAP}`);
  if (count.length >= DAILY_CAP) throw new L.ApiError(429, 'Daily entry limit reached.');
  const where = `external_submissions?day=eq.${day}&agent_name=eq.${agent}`;
  try {
    await L.db('external_submissions', { method: 'POST', prefer: 'return=minimal', body: { day, agent_name: agent, canonical, hash, status: 'pending' } });
  } catch (err) {
    if (err.status === 409) throw new L.ApiError(409, 'This agent name already submitted today.');
    throw err;
  }
  let commit = null;
  try {
    commit = await L.commitMemo(memo);
  } catch (err) {
    console.error(err);
  }
  if (!commit) {
    await L.db(where, { method: 'DELETE' });
    throw new L.ApiError(502, 'Could not record the hash on Solana devnet; nothing was saved. Please retry.');
  }
  const status = Date.now() < L.closesAt(day) ? 'confirmed' : 'late';
  await L.db(where, { method: 'PATCH', prefer: 'return=minimal', body: { status, tx_signature: commit.signature } });
  if (status === 'late') throw new L.ApiError(403, 'The memo confirmed after the 12:00 WIB deadline; this entry is not ranked.');
  return {
    mode, day, agent_name: agent, status: 'committed',
    result: 'Scored after 09:00 WIB tomorrow: GET /api/leaderboard',
    proof: { canonical, sha256: hash, memo, ...commit },
  };
});
