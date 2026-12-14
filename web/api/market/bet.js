// POST /api/market/bet — screen the wallet on mainnet, then return a
// place_bet transaction co-signed by the gatekeeper for the user to sign.
// Body: { wallet, token_mint, day, side: "alive"|"dead", amount_sol, is_demo }
'use strict';
const { PublicKey } = require('@solana/web3.js');
const { ApiError, handler, db, opensAt, closesAt } = require('../_lib');
const { SIDE, MAX_STAKE_LAMPORTS, connection, marketPda, decodeMarket,
  ixPlaceBet, keypairFromEnv, buildTx, screenWallet, odds } = require('./_market');

async function poolLiquidityUsd(poolAddress) {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new ApiError(503, 'Liquidity check is not configured on the server.');
  const res = await fetch(
    `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${poolAddress}`,
    { headers: { 'x-cg-pro-api-key': key, accept: 'application/json' } });
  if (!res.ok) throw new ApiError(502, 'Liquidity check failed; bet rejected.');
  const json = await res.json();
  const reserve = Number(json.data && json.data.attributes && json.data.attributes.reserve_in_usd);
  if (!Number.isFinite(reserve)) throw new ApiError(502, 'Liquidity check failed; bet rejected.');
  return reserve;
}

module.exports = handler('POST', async (req) => {
  const { wallet, token_mint, day, side, amount_sol, is_demo } = req.body || {};
  if (!wallet || !token_mint || !/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !SIDE[side]) {
    throw new ApiError(400, 'wallet, token_mint, day (YYYY-MM-DD) and side (alive|dead) are required.');
  }
  try { new PublicKey(wallet); new PublicKey(token_mint); }
  catch { throw new ApiError(400, 'Invalid wallet or token_mint.'); }
  const amountLamports = Math.round(Number(amount_sol) * 1e9);
  if (!(amountLamports > 0) || amountLamports > MAX_STAKE_LAMPORTS) {
    throw new ApiError(400, 'amount_sol must be > 0 and <= 0.1 (devnet SOL).');
  }
  const isDemo = is_demo === true;
  const now = Date.now();
  if (!isDemo && (now < opensAt(day) || now >= closesAt(day))) {
    throw new ApiError(409, 'Market is closed. Betting runs 09:00-12:00 WIB on the challenge day.');
  }
  const gatekeeper = keypairFromEnv('MARKET_GATEKEEPER_KEYPAIR');
  if (!gatekeeper) throw new ApiError(503, 'Market gatekeeper is not configured on the server.');

  const rows = await db(`tokens?day=eq.${day}&token_mint=eq.${token_mint}&select=pool_address,symbol`);
  if (!rows.length) throw new ApiError(404, 'Token is not in that day\'s challenge list.');
  if (!isDemo) {
    const liquidity = await poolLiquidityUsd(rows[0].pool_address);
    if (liquidity < 1000) {
      throw new ApiError(409, 'Token pool is already below $1,000 liquidity; bet rejected.');
    }
  }
  const screen = await screenWallet({ wallet, tokenMint: token_mint });
  if (!screen.ok) {
    throw new ApiError(403, `Wallet rejected by dev-wallet screening (${screen.reason}).`);
  }

  const market = marketPda(token_mint, day, isDemo);
  const info = await connection().getAccountInfo(market);
  if (!info) throw new ApiError(409, 'Market account is not created yet for this token.');
  const state = decodeMarket(info.data);

  const { position, ix } = ixPlaceBet({
    user: wallet, gatekeeper: gatekeeper.publicKey, tokenMint: token_mint,
    day, isDemo, side: SIDE[side], amountLamports,
  });
  const transaction = await buildTx({ feePayer: wallet, ix, partialSigners: [gatekeeper] });

  // Cache only; on-chain state is the source of truth.
  try {
    await db('bets', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: {
      day, token_mint, wallet, side, amount_lamports: amountLamports,
      is_demo: isDemo, market: market.toBase58(), status: 'pending_signature',
    } });
  } catch (err) { console.error('bets cache insert failed', err.message); }

  return {
    transaction, // base64, gatekeeper co-signed; user signs and sends on devnet
    market: market.toBase58(), position: position.toBase58(),
    pool_alive_lamports: state.pool_alive_lamports,
    pool_dead_lamports: state.pool_dead_lamports,
    odds: odds(state.pool_alive_lamports, state.pool_dead_lamports),
    note: 'Devnet SOL has no monetary value. One position per wallet per market, max 0.1 SOL.',
  };
});
