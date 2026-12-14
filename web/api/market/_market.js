// Shared helpers for the Plenger prediction market (contract C6, devnet only).
'use strict';
const crypto = require('node:crypto');
const { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram } = require('@solana/web3.js');

const PROGRAM_ID = new PublicKey(process.env.MARKET_PROGRAM_ID || 'FZnxhGecp68K2iaRCBRXNtzpTYNtuX8bQS8AnM9w4ysj');
const DEVNET_RPC = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const MAINNET_RPC = process.env.SOLANA_MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com';
const MAX_STAKE_LAMPORTS = 100_000_000; // 0.1 SOL
const SIDE = { alive: 1, dead: 2 };

const connection = () => new Connection(DEVNET_RPC, 'confirmed');
const dayNumber = (day) => Number(day.replaceAll('-', ''));

function marketPda(tokenMint, day, isDemo) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from('market'), new PublicKey(tokenMint).toBuffer(),
     Buffer.from(new Uint32Array([dayNumber(day)]).buffer), Buffer.from([isDemo ? 1 : 0])],
    PROGRAM_ID)[0];
}
function positionPda(market, wallet) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from('position'), market.toBuffer(), new PublicKey(wallet).toBuffer()], PROGRAM_ID)[0];
}

const discriminator = (name) =>
  crypto.createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);

function ixCreateMarket({ authority, gatekeeper, tokenMint, day, isDemo, openTs, closeTs }) {
  const market = marketPda(tokenMint, day, isDemo);
  const data = Buffer.alloc(8 + 4 + 1 + 8 + 8);
  discriminator('create_market').copy(data, 0);
  data.writeUInt32LE(dayNumber(day), 8);
  data.writeUInt8(isDemo ? 1 : 0, 12);
  data.writeBigInt64LE(BigInt(openTs), 13);
  data.writeBigInt64LE(BigInt(closeTs), 21);
  return { market, ix: new TransactionInstruction({
    programId: PROGRAM_ID, data,
    keys: [
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: gatekeeper, isSigner: false, isWritable: false },
      { pubkey: new PublicKey(tokenMint), isSigner: false, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ] }) };
}

function ixPlaceBet({ user, gatekeeper, tokenMint, day, isDemo, side, amountLamports }) {
  const market = marketPda(tokenMint, day, isDemo);
  const position = positionPda(market, user);
  const data = Buffer.alloc(8 + 1 + 8);
  discriminator('place_bet').copy(data, 0);
  data.writeUInt8(side, 8);
  data.writeBigUInt64LE(BigInt(amountLamports), 9);
  return { market, position, ix: new TransactionInstruction({
    programId: PROGRAM_ID, data,
    keys: [
      { pubkey: new PublicKey(user), isSigner: true, isWritable: true },
      { pubkey: gatekeeper, isSigner: true, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ] }) };
}

function ixResolve({ authority, tokenMint, day, isDemo, outcome }) {
  const market = marketPda(tokenMint, day, isDemo);
  const data = Buffer.alloc(9);
  discriminator('resolve').copy(data, 0);
  data.writeUInt8(outcome, 8);
  return { market, ix: new TransactionInstruction({
    programId: PROGRAM_ID, data,
    keys: [
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
    ] }) };
}

function ixClaim({ user, tokenMint, day, isDemo, refund }) {
  const market = marketPda(tokenMint, day, isDemo);
  const position = positionPda(market, user);
  return { market, position, ix: new TransactionInstruction({
    programId: PROGRAM_ID, data: discriminator(refund ? 'refund_expired' : 'claim'),
    keys: [
      { pubkey: new PublicKey(user), isSigner: true, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
    ] }) };
}

// Borsh layout of Market (see programs/plenger-market/src/lib.rs).
function decodeMarket(buf) {
  if (!buf || buf.length < 144) return null;
  return {
    authority: new PublicKey(buf.subarray(8, 40)).toBase58(),
    gatekeeper: new PublicKey(buf.subarray(40, 72)).toBase58(),
    token_mint: new PublicKey(buf.subarray(72, 104)).toBase58(),
    day: buf.readUInt32LE(104),
    is_demo: buf[108] === 1,
    open_ts: Number(buf.readBigInt64LE(109)),
    close_ts: Number(buf.readBigInt64LE(117)),
    pool_alive_lamports: Number(buf.readBigUInt64LE(125)),
    pool_dead_lamports: Number(buf.readBigUInt64LE(133)),
    outcome: buf[141],
    resolved: buf[142] === 1,
  };
}
function decodePosition(buf) {
  if (!buf || buf.length < 83) return null;
  return {
    market: new PublicKey(buf.subarray(8, 40)).toBase58(),
    user: new PublicKey(buf.subarray(40, 72)).toBase58(),
    side: buf[72] === 1 ? 'alive' : 'dead',
    amount_lamports: Number(buf.readBigUInt64LE(73)),
    claimed: buf[81] === 1,
  };
}

// Parimutuel odds: total pool / side pool. null when the side pool is empty.
function odds(poolAlive, poolDead) {
  const total = poolAlive + poolDead;
  return {
    alive: poolAlive > 0 ? total / poolAlive : null,
    dead: poolDead > 0 ? total / poolDead : null,
  };
}
function payoutLamports(stake, poolAlive, poolDead, outcome) {
  const win = outcome === 1 ? BigInt(poolAlive) : BigInt(poolDead);
  if (win === 0n) return stake; // empty winning pool: full refund
  return Number((BigInt(stake) * (BigInt(poolAlive) + BigInt(poolDead))) / win);
}

function keypairFromEnv(name) {
  const raw = process.env[name];
  if (!raw) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
}

async function buildTx({ feePayer, ix, partialSigners = [] }) {
  const conn = connection();
  const tx = new Transaction().add(ix);
  tx.feePayer = new PublicKey(feePayer);
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  for (const signer of partialSigners) tx.partialSign(signer);
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

// --- Dev-wallet screening on MAINNET history. Any check failure rejects. ---
async function defaultRpc(method, params) {
  const res = await fetch(MAINNET_RPC, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`mainnet rpc http ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`mainnet rpc error: ${json.error.message || 'unknown'}`);
  return json.result;
}

async function screenWallet({ wallet, tokenMint, rpc = defaultRpc }) {
  try {
    const mintInfo = await rpc('getAccountInfo', [tokenMint, { encoding: 'jsonParsed' }]);
    const parsed = mintInfo && mintInfo.value && mintInfo.value.data && mintInfo.value.data.parsed;
    if (!parsed || parsed.type !== 'mint') return { ok: false, reason: 'mint_not_found' };
    const { mintAuthority, freezeAuthority } = parsed.info;
    if (wallet === mintAuthority || wallet === freezeAuthority) {
      return { ok: false, reason: 'mint_or_freeze_authority' };
    }
    const held = await rpc('getTokenAccountsByOwner',
      [wallet, { mint: tokenMint }, { encoding: 'jsonParsed' }]);
    const holds = (held.value || []).some((a) =>
      Number(a.account.data.parsed.info.tokenAmount.uiAmount || 0) > 0);
    if (holds) return { ok: false, reason: 'token_holder' };

    // Creator = signer of the oldest transaction touching the mint.
    let before;
    let oldest = null;
    for (let page = 0; page < 20; page++) {
      const sigs = await rpc('getSignaturesForAddress',
        [tokenMint, { limit: 1000, ...(before ? { before } : {}) }]);
      if (!sigs.length) break;
      oldest = sigs[sigs.length - 1];
      if (sigs.length < 1000) break;
      before = oldest.signature;
      if (page === 19) return { ok: false, reason: 'creator_history_too_deep' };
    }
    if (!oldest) return { ok: false, reason: 'mint_history_empty' };
    const mintTx = await rpc('getTransaction',
      [oldest.signature, { encoding: 'json', maxSupportedTransactionVersion: 0 }]);
    const keys = mintTx && mintTx.transaction && mintTx.transaction.message.accountKeys;
    if (!keys || !keys.length) return { ok: false, reason: 'mint_tx_unreadable' };
    const creator = typeof keys[0] === 'string' ? keys[0] : keys[0].pubkey;
    if (wallet === creator) return { ok: false, reason: 'token_creator' };

    // Direct counterparty: a transaction shared by wallet and creator
    // (other than the mint-creation transaction itself) rejects.
    const [walletSigs, creatorSigs] = await Promise.all([
      rpc('getSignaturesForAddress', [wallet, { limit: 1000 }]),
      rpc('getSignaturesForAddress', [creator, { limit: 1000 }]),
    ]);
    const creatorSet = new Set(creatorSigs.map((s) => s.signature));
    if (walletSigs.some((s) => s.signature !== oldest.signature && creatorSet.has(s.signature))) {
      return { ok: false, reason: 'creator_counterparty' };
    }
    return { ok: true, creator };
  } catch (err) {
    return { ok: false, reason: 'screening_failed', detail: String(err.message || err) };
  }
}

module.exports = {
  PROGRAM_ID, MAX_STAKE_LAMPORTS, SIDE, connection, dayNumber,
  marketPda, positionPda, ixCreateMarket, ixPlaceBet, ixResolve, ixClaim,
  decodeMarket, decodePosition, odds, payoutLamports, keypairFromEnv, buildTx,
  screenWallet,
};
