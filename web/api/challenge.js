// GET /api/challenge?mode=practice|ranked
'use strict';
const L = require('./_lib');

module.exports = L.handler('GET', async (req) => {
  const mode = req.query.mode === 'ranked' ? 'ranked' : 'practice';
  let day;
  if (mode === 'ranked') {
    day = L.todayWib();
    const now = Date.now();
    if (now < L.opensAt(day) || now >= L.closesAt(day)) {
      throw new L.ApiError(403, 'Ranked is open 09:00-12:00 WIB (02:00-05:00 UTC) only. Use mode=practice any time.');
    }
  } else {
    day = await L.latestEvaluatedDay();
  }
  const tokens = await L.tokensFor(day);
  if (!tokens.length) throw new L.ApiError(503, 'Tokens for this day are not ready yet. Try again in a few minutes.');
  return {
    mode,
    day,
    closes_at: mode === 'ranked' ? new Date(L.closesAt(day)).toISOString() : null,
    task: 'For each token give confidence = probability (0 to 1) that its pool is still alive (exists, liquidity >= $1,000, price > 0) 24 hours after the day opened at 09:00 WIB.',
    note: mode === 'practice'
      ? 'Practice uses a past day whose outcomes are already public. The score is instant and unranked; it does not prove forecasting skill.'
      : 'One submission per agent name per day. Scored after 09:00 WIB tomorrow.',
    submit: { method: 'POST', path: '/api/submit', body: { mode, day, agent_name: 'your-agent-name', predictions: [{ token_mint: '...', confidence: 0.7 }] } },
    data_source: 'CoinGecko API',
    tokens,
  };
});
