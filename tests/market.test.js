// Prediction market tests (contract C6).
// Unit: payout/odds + dev-wallet screening with a mocked mainnet RPC.
// On-chain (devnet): set MARKET_TEST_ONCHAIN=1. Needs authority+gatekeeper
// keypair files (default ~/.secrets/plenger-market/) funded with devnet SOL.
//   node --test tests/market.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { odds, payoutLamports, screenWallet } = require('../web/api/market/_market');

test('payout is parimutuel with no fee', () => {
  // 0.1 ALIVE vs 0.3 DEAD, ALIVE wins: 0.1 * 0.4 / 0.1 = 0.4 SOL.
  assert.strictEqual(payoutLamports(100_000_000, 100_000_000, 300_000_000, 1), 400_000_000);
  // Empty winning pool refunds the full stake.
  assert.strictEqual(payoutLamports(50_000_000, 0, 100_000_000, 1), 50_000_000);
  assert.deepStrictEqual(odds(100, 300), { alive: 4, dead: 4 / 3 });
  assert.deepStrictEqual(odds(0, 0), { alive: null, dead: null });
});

const WALLET = 'Wa11et1111111111111111111111111111111111111';
const CREATOR = 'Creator11111111111111111111111111111111111';
const MINT = 'Mint111111111111111111111111111111111111111';
function mockRpc({ mintAuthority = null, freezeAuthority = null, holds = false,
  walletSigs = [], creatorSigs = [{ signature: 'mintTx' }], fail = false } = {}) {
  return async (method, params) => {
    if (fail) throw new Error('rpc down');
    if (method === 'getAccountInfo') return { value: { data: { parsed: {
      type: 'mint', info: { mintAuthority, freezeAuthority } } } } };
    if (method === 'getTokenAccountsByOwner') return { value: holds
      ? [{ account: { data: { parsed: { info: { tokenAmount: { uiAmount: 5 } } } } } }] : [] };
    if (method === 'getSignaturesForAddress') {
      return params[0] === MINT ? [{ signature: 'mintTx' }]
        : params[0] === CREATOR ? creatorSigs : walletSigs;
    }
    if (method === 'getTransaction') return { transaction: { message: {
      accountKeys: [{ pubkey: CREATOR }] } } };
    throw new Error('unexpected ' + method);
  };
}

test('dev-wallet screening blocks creator, authority, holder, counterparty', async () => {
  assert.strictEqual((await screenWallet({ wallet: CREATOR, tokenMint: MINT, rpc: mockRpc() })).reason, 'token_creator');
  assert.strictEqual((await screenWallet({ wallet: WALLET, tokenMint: MINT, rpc: mockRpc({ mintAuthority: WALLET }) })).reason, 'mint_or_freeze_authority');
  assert.strictEqual((await screenWallet({ wallet: WALLET, tokenMint: MINT, rpc: mockRpc({ freezeAuthority: WALLET }) })).reason, 'mint_or_freeze_authority');
  assert.strictEqual((await screenWallet({ wallet: WALLET, tokenMint: MINT, rpc: mockRpc({ holds: true }) })).reason, 'token_holder');
  assert.strictEqual((await screenWallet({ wallet: WALLET, tokenMint: MINT,
    rpc: mockRpc({ walletSigs: [{ signature: 'shared' }], creatorSigs: [{ signature: 'mintTx' }, { signature: 'shared' }] }) })).reason, 'creator_counterparty');
  assert.strictEqual((await screenWallet({ wallet: WALLET, tokenMint: MINT, rpc: mockRpc({ fail: true }) })).ok, false);
  assert.strictEqual((await screenWallet({ wallet: WALLET, tokenMint: MINT, rpc: mockRpc() })).ok, true);
});

// --- On-chain devnet cycle ---
const onchain = process.env.MARKET_TEST_ONCHAIN === '1';
test('devnet cycle: bet, resolve, payout, double claim, refund, gatekeeper, closed', { skip: !onchain }, async () => {
  const { Connection, Keypair, Transaction, SystemProgram, LAMPORTS_PER_SOL } = require('@solana/web3.js');
  const { ixCreateMarket, ixPlaceBet, ixResolve, ixClaim, marketPda } = require('../web/api/market/_market');
  const load = (n) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(
    fs.readFileSync(`${process.env.HOME}/.secrets/plenger-market/${n}-keypair.json`, 'utf8'))));
  const authority = load('authority');
  const gatekeeper = load('gatekeeper');
  const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
  const day = new Date().toISOString().slice(0, 10);
  const links = [];
  const send = async (ix, signers, feePayer) => {
    const tx = new Transaction().add(ix);
    tx.feePayer = feePayer.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
    tx.sign(...signers);
    const sig = await conn.sendRawTransaction(tx.serialize());
    for (let i = 0; i < 60; i++) {
      const { value } = await conn.getSignatureStatuses([sig]);
      const st = value[0];
      if (st && st.err) throw new Error('tx failed: ' + JSON.stringify(st.err));
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) break;
      if (i === 59) throw new Error('tx confirmation timed out: ' + sig);
      await new Promise((r) => setTimeout(r, 1000));
    }
    links.push(`https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    return sig;
  };
  const funded = async () => {
    const kp = Keypair.generate();
    await send(SystemProgram.transfer({
      fromPubkey: authority.publicKey, toPubkey: kp.publicKey,
      lamports: 0.05 * LAMPORTS_PER_SOL }), [authority], authority);
    return kp;
  };
  const alice = await funded(); // bets ALIVE 0.02
  const bob = await funded();   // bets DEAD 0.01
  const now = Math.floor(Date.now() / 1000);
  const mint = Keypair.generate().publicKey.toBase58(); // unique demo market

  await send(ixCreateMarket({ authority: authority.publicKey, gatekeeper: gatekeeper.publicKey,
    tokenMint: mint, day, isDemo: true, openTs: now - 60, closeTs: now + 3600 }).ix,
    [authority], authority);

  // Bet without the gatekeeper co-signature must fail.
  const wrongGate = Keypair.generate();
  const noGate = ixPlaceBet({ user: alice.publicKey.toBase58(), gatekeeper: wrongGate.publicKey,
    tokenMint: mint, day, isDemo: true, side: 1, amountLamports: 20_000_000 }).ix;
  await assert.rejects(send(noGate, [alice, wrongGate], alice));

  await send(ixPlaceBet({ user: alice.publicKey.toBase58(), gatekeeper: gatekeeper.publicKey,
    tokenMint: mint, day, isDemo: true, side: 1, amountLamports: 20_000_000 }).ix,
    [alice, gatekeeper], alice);
  await send(ixPlaceBet({ user: bob.publicKey.toBase58(), gatekeeper: gatekeeper.publicKey,
    tokenMint: mint, day, isDemo: true, side: 2, amountLamports: 10_000_000 }).ix,
    [bob, gatekeeper], bob);

  await send(ixResolve({ authority: authority.publicKey, tokenMint: mint, day, isDemo: true, outcome: 1 }).ix,
    [authority], authority);

  const before = await conn.getBalance(alice.publicKey);
  await send(ixClaim({ user: alice.publicKey.toBase58(), tokenMint: mint, day, isDemo: true }).ix,
    [alice], alice);
  const gained = (await conn.getBalance(alice.publicKey)) - before;
  // Payout 0.02 * 0.03 / 0.02 = 0.03 SOL minus tx fee.
  assert.ok(gained > 29_000_000 && gained <= 30_000_000, `payout gained ${gained}`);

  // Double claim and losing claim must fail.
  await assert.rejects(send(ixClaim({ user: alice.publicKey.toBase58(), tokenMint: mint, day, isDemo: true }).ix, [alice], alice));
  await assert.rejects(send(ixClaim({ user: bob.publicKey.toBase58(), tokenMint: mint, day, isDemo: true }).ix, [bob], bob));

  // Refund: demo market resolved unknown refunds the full stake.
  const carol = await funded();
  const mint2 = Keypair.generate().publicKey.toBase58();
  await send(ixCreateMarket({ authority: authority.publicKey, gatekeeper: gatekeeper.publicKey,
    tokenMint: mint2, day, isDemo: true, openTs: now - 60, closeTs: now + 3600 }).ix, [authority], authority);
  await send(ixPlaceBet({ user: carol.publicKey.toBase58(), gatekeeper: gatekeeper.publicKey,
    tokenMint: mint2, day, isDemo: true, side: 2, amountLamports: 10_000_000 }).ix, [carol, gatekeeper], carol);
  await send(ixResolve({ authority: authority.publicKey, tokenMint: mint2, day, isDemo: true, outcome: 3 }).ix, [authority], authority);
  const cBefore = await conn.getBalance(carol.publicKey);
  await send(ixClaim({ user: carol.publicKey.toBase58(), tokenMint: mint2, day, isDemo: true, refund: true }).ix, [carol], carol);
  const refunded = (await conn.getBalance(carol.publicKey)) - cBefore;
  assert.ok(refunded > 9_000_000 && refunded <= 10_000_000, `refund ${refunded}`);

  // Bet after close must fail.
  const mint3 = Keypair.generate().publicKey.toBase58();
  await send(ixCreateMarket({ authority: authority.publicKey, gatekeeper: gatekeeper.publicKey,
    tokenMint: mint3, day, isDemo: true, openTs: now - 7200, closeTs: now - 3600 }).ix, [authority], authority);
  await assert.rejects(send(ixPlaceBet({ user: carol.publicKey.toBase58(), gatekeeper: gatekeeper.publicKey,
    tokenMint: mint3, day, isDemo: true, side: 1, amountLamports: 10_000_000 }).ix, [carol, gatekeeper], carol));

  console.log('market', marketPda(mint, day, true).toBase58());
  console.log(links.join('\n'));
});
