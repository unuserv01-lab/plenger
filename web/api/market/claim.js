// POST /api/market/claim — return an unsigned claim/refund transaction.
// Body: { wallet, token_mint, day, is_demo, refund?: boolean }
'use strict';
const { PublicKey } = require('@solana/web3.js');
const { ApiError, handler } = require('../_lib');
const { connection, ixClaim, decodeMarket, decodePosition, payoutLamports, buildTx } = require('./_market');

module.exports = handler('POST', async (req) => {
  const { wallet, token_mint, day, is_demo, refund } = req.body || {};
  if (!wallet || !token_mint || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) {
    throw new ApiError(400, 'wallet, token_mint and day (YYYY-MM-DD) are required.');
  }
  try { new PublicKey(wallet); new PublicKey(token_mint); }
  catch { throw new ApiError(400, 'Invalid wallet or token_mint.'); }
  const isDemo = is_demo === true;
  const { market, position, ix } = ixClaim({
    user: wallet, tokenMint: token_mint, day, isDemo, refund: refund === true,
  });
  const conn = connection();
  const [mInfo, pInfo] = await Promise.all([
    conn.getAccountInfo(market), conn.getAccountInfo(position)]);
  if (!mInfo) throw new ApiError(404, 'Market account not found.');
  if (!pInfo) throw new ApiError(404, 'No position for this wallet in this market.');
  const state = decodeMarket(mInfo.data);
  const pos = decodePosition(pInfo.data);
  if (pos.claimed) throw new ApiError(409, 'Already claimed.');
  let expected = null;
  if (state.resolved) {
    expected = (state.outcome === 3 || (pos.side === 'alive') !== (state.outcome === 1))
      ? (state.outcome === 3 ? pos.amount_lamports : 0)
      : payoutLamports(pos.amount_lamports, state.pool_alive_lamports, state.pool_dead_lamports, state.outcome);
  }
  const transaction = await buildTx({ feePayer: wallet, ix });
  return {
    transaction, market: market.toBase58(), position: position.toBase58(),
    resolved: state.resolved, expected_lamports: expected,
    note: 'Sign and send on Solana devnet. Devnet SOL has no monetary value.',
  };
});
