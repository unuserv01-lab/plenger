// GET /api/market/list?day=YYYY-MM-DD&demo=1&wallet=... — pools, odds, positions.
// On-chain state is the source of truth; the bets table is only a cache.
'use strict';
const { handler, tokensFor, latestEvaluatedDay, todayWib, outcomesFor } = require('../_lib');
const { connection, marketPda, positionPda, decodeMarket, decodePosition, odds } = require('./_market');

module.exports = handler('GET', async (req) => {
  const isDemo = req.query.demo === '1' || req.query.demo === 'true';
  const day = req.query.day || (isDemo ? await latestEvaluatedDay() : todayWib());
  const wallet = req.query.wallet || null;
  const tokens = await tokensFor(day);
  const outcomes = isDemo ? await outcomesFor(day) : new Map();
  const conn = connection();
  const markets = [];
  for (const t of tokens) {
    const market = marketPda(t.token_mint, day, isDemo);
    const info = await conn.getAccountInfo(market);
    const state = info ? decodeMarket(info.data) : null;
    let position = null;
    if (wallet && state) {
      const pInfo = await conn.getAccountInfo(positionPda(market, wallet));
      if (pInfo) position = decodePosition(pInfo.data);
    }
    markets.push({
      token_mint: t.token_mint, pool_address: t.pool_address, symbol: t.symbol,
      liquidity_usd_open: t.liquidity_usd,
      market: market.toBase58(), created: Boolean(state), is_demo: isDemo,
      pool_alive_lamports: state ? state.pool_alive_lamports : 0,
      pool_dead_lamports: state ? state.pool_dead_lamports : 0,
      odds: state ? odds(state.pool_alive_lamports, state.pool_dead_lamports) : { alive: null, dead: null },
      resolved: state ? state.resolved : false,
      outcome: state && state.resolved
        ? (state.outcome === 1 ? 'alive' : state.outcome === 2 ? 'dead' : 'unknown') : null,
      open_ts: state ? state.open_ts : null, close_ts: state ? state.close_ts : null,
      ...(isDemo ? { public_outcome: outcomes.has(t.token_mint)
        ? (outcomes.get(t.token_mint) ? 'alive' : 'dead') : 'unknown' } : {}),
      position,
    });
  }
  return {
    day, is_demo: isDemo, markets,
    ...(isDemo ? { note: 'DEMO markets use an already-evaluated day. The outcome is already public.' } : {}),
  };
});
