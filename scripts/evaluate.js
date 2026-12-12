#!/usr/bin/env node
/**
 * evaluate.js — Plenger Hari 3 (kontrak C4 v1.0.0, BEKU)
 *
 * Mengevaluasi token challenge hari D di T+24 (09:00 WIB hari D+1):
 * untuk tiap token, baca pool-nya di CoinGecko Pro API
 * (GET /onchain/networks/solana/pools/{pool_address}) dan terapkan
 * definisi HIDUP/MATI C4:
 *   HIDUP bila pool ada + likuiditas (reserve USD) >= $1.000 + harga > 0.
 *   Selain itu MATI. Data hilang = unknown (null), dikeluarkan dari skor.
 *
 * outcome_reason (beku):
 *   alive / dead_liquidity / dead_price / dead_pool_gone /
 *   unknown_api_error / unknown_pool_not_found / unknown_empty_response
 *
 * Aturan dead_pool_gone vs unknown_pool_not_found (keputusan H3, dicatat
 * di docs/evaluate-notes.md — C4 menyebut keduanya tanpa membedakan):
 * pool 404 di CoinGecko LALU token-nya juga 404 di
 * GET /onchain/networks/solana/tokens/{token_address} = pool benar-benar
 * hilang (dead_pool_gone). Bila token masih ada tapi pool 404 = data
 * tidak konsisten, jangan hukum model: unknown_pool_not_found.
 *
 * Retry: 3x (total 4 percobaan) jeda 5 menit (300.000 ms) untuk galat
 * retryable (408 / 429 / 5xx / timeout / jaringan / respons kosong) sebelum
 * menyatakan unknown. Di mode fixture, jeda boleh dipersingkat via
 * env EVAL_RETRY_DELAY_MS (untuk testing saja).
 *
 * Env vars (server-side saja, JANGAN pernah di-log nilainya):
 *   COINGECKO_API_KEY   — wajib, kecuali mode --fixture
 *   SUPABASE_URL + SUPABASE_SERVICE_KEY — opsional; bila ada, token
 *     dimuat dari tabel `tokens` dan outcome di-upsert ke tabel
 *     `outcomes` via REST Supabase; bila tidak ada, hanya file JSON lokal.
 *   EVAL_RETRY_DELAY_MS — opsional, override jeda retry (ms, testing).
 *
 * Penggunaan:
 *   node scripts/evaluate.js [--day YYYY-MM-DD] [--fixture <path>] [--out <path>]
 *
 * Node.js >= 20, plain JavaScript, hanya fetch bawaan Node.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { latestEvaluableDay, nowWibIso, sleep } = require('./lib/common');

const API_BASE = 'https://pro-api.coingecko.com/api/v3';
const POOL_PATH = (poolAddress) =>
  `/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}`;
const TOKEN_PATH = (tokenMint) =>
  `/onchain/networks/solana/tokens/${encodeURIComponent(tokenMint)}`;
const MIN_LIQUIDITY_ALIVE_USD = 1000; // C4 beku
const MAX_RETRIES = 3; // total percobaan = 1 + 3 retry (C4: "retry 3x")
const DEFAULT_RETRY_DELAY_MS = 5 * 60 * 1000; // 5 menit (C4 beku)

// ---------------------------------------------------------------------------
// Argumen CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { day: null, fixture: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--day' && argv[i + 1]) args.day = argv[++i];
    else if (a === '--fixture' && argv[i + 1]) args.fixture = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Penggunaan: node scripts/evaluate.js [--day YYYY-MM-DD] [--fixture <path>] [--out <path>]\n' +
        '  --day       Hari challenge yang DIEVALUASI (default: hari terakhir yang sudah lewat T+24)\n' +
        '  --fixture   Jalankan dengan file fixture lokal (tanpa kunci API)\n' +
        '  --out       Path file JSON hasil (default: data/outcomes-<day>.json)'
      );
      process.exit(0);
    } else {
      console.error(`Argumen tidak dikenal: ${a}`);
      process.exit(2);
    }
  }
  if (args.day && !/^\d{4}-\d{2}-\d{2}$/.test(args.day)) {
    console.error(`Format --day tidak valid: "${args.day}" (pakai YYYY-MM-DD)`);
    process.exit(2);
  }
  return args;
}

function retryDelayMs() {
  const override = Number(process.env.EVAL_RETRY_DELAY_MS);
  if (Number.isFinite(override) && override >= 0) return override;
  return DEFAULT_RETRY_DELAY_MS;
}

/** Bulatkan ke 6 desimal (deterministik untuk perbandingan uji). */
function round6(n) {
  return Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : null;
}

// ---------------------------------------------------------------------------
// Muat token hari D
// ---------------------------------------------------------------------------
async function loadTokensFromSupabase(day) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null;
  const endpoint =
    `${url.replace(/\/$/, '')}/rest/v1/tokens?day=eq.${day}` +
    '&select=day,token_mint,pool_address,symbol,name,pool_created_at,' +
    'liquidity_usd_open,price_usd_open,fdv_usd_open,volume_24h_open,' +
    'mint_authority,freeze_authority,gt_score&order=liquidity_usd_open.desc';
  const res = await fetch(endpoint, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Muat token dari Supabase gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  return res.json();
}

function loadTokensFromFile(day) {
  const filePath = path.join('data', `tokens-${day}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `File token hari ${day} tidak ditemukan: ${filePath} ` +
      `(jalankan dulu scripts/fetch-tokens.js --day ${day} atau set SUPABASE_URL + SUPABASE_SERVICE_KEY)`
    );
  }
  const json = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(json.tokens)) {
    throw new Error(`File ${filePath} tidak berisi array \`tokens\``);
  }
  return json.tokens;
}

// ---------------------------------------------------------------------------
// Ambil keadaan pool dari CoinGecko (live)
// ---------------------------------------------------------------------------
/**
 * GET pool. Kembalikan { kind: 'ok', price, liquidity, volume } atau
 * { kind: 'not_found' | 'api_error' | 'empty_response' }.
 * 401/403 (kunci salah) dilempar — itu galat konfigurasi, bukan data hilang.
 * Retry HANYA untuk 429 / 5xx / galat jaringan / respons kosong.
 */
async function fetchPoolLive(apiKey, poolAddress) {
  const url = `${API_BASE}${POOL_PATH(poolAddress)}`;
  let lastError = null;
  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'x-cg-pro-api-key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`CoinGecko HTTP ${res.status} ${res.statusText} (periksa kunci API)`);
      }
      if (res.status === 404) return { kind: 'not_found' };
      if (res.status === 408 || res.status === 429 || res.status >= 500) {
        throw Object.assign(
          new Error(`CoinGecko HTTP ${res.status} ${res.statusText}`),
          { retryable: true }
        );
      }
      if (!res.ok) {
        throw new Error(`CoinGecko HTTP ${res.status} ${res.statusText}`);
      }
      const json = await res.json();
      const attrs = json && json.data && json.data.attributes;
      if (!attrs || typeof attrs !== 'object') {
        throw Object.assign(new Error('Respons CoinGecko kosong / tanpa attributes'), {
          retryable: true,
          emptyResponse: true,
        });
      }
      return {
        kind: 'ok',
        price: attrs.base_token_price_usd != null ? Number(attrs.base_token_price_usd) : null,
        liquidity: attrs.reserve_in_usd != null ? Number(attrs.reserve_in_usd) : null,
        volume: attrs.volume_usd && attrs.volume_usd.h24 != null ? Number(attrs.volume_usd.h24) : null,
      };
    } catch (err) {
      lastError = err;
      const retryable = err.retryable === true || err instanceof TypeError || err.name === 'TimeoutError';
      if (retryable && attempt <= MAX_RETRIES) {
        const delay = retryDelayMs();
        console.error(
          `  pool ${poolAddress.slice(0, 8)}… percobaan ${attempt} gagal (${err.message}); ` +
          `retry ${attempt}/${MAX_RETRIES} setelah ${delay} ms ...`
        );
        await sleep(delay);
      } else if (err.emptyResponse) {
        return { kind: 'empty_response' };
      } else if (retryable) {
        return { kind: 'api_error', message: err.message };
      } else {
        throw err;
      }
    }
  }
  return { kind: 'api_error', message: lastError ? lastError.message : 'gagal tanpa pesan' };
}

/**
 * Cek keberadaan token (tiebreaker pool 404): true bila token masih ada
 * (HTTP 200 + data), false bila 404, null bila galat lain (tak bisa diputuskan).
 */
async function tokenExistsLive(apiKey, tokenMint) {
  const url = `${API_BASE}${TOKEN_PATH(tokenMint)}`;
  try {
    const res = await fetch(url, {
      headers: { 'x-cg-pro-api-key': apiKey, accept: 'application/json' },
    });
    if (res.status === 404) return false;
    if (!res.ok) return null;
    const json = await res.json();
    return !!(json && json.data);
  } catch (err) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Keadaan pool dari fixture
// ---------------------------------------------------------------------------
/**
 * Fixture: { day, tokens: [...], pools: { <pool_address>:
 *   { price_usd, liquidity_usd, volume_24h? }
 *   | { error: 'pool_not_found' | 'pool_gone' | 'api_error' | 'empty_response' }
 *   | null  (= respons kosong)
 * } }
 * Alamat pool yang tidak ada di `pools` = dianggap pool_not_found.
 */
function poolStateFromFixture(fixturePools, poolAddress) {
  if (!Object.prototype.hasOwnProperty.call(fixturePools, poolAddress)) {
    return { kind: 'not_found' };
  }
  const state = fixturePools[poolAddress];
  if (state === null || state === undefined) return { kind: 'empty_response' };
  if (state.error === 'pool_not_found') return { kind: 'not_found' };
  if (state.error === 'pool_gone') return { kind: 'pool_gone' };
  if (state.error === 'api_error') return { kind: 'api_error' };
  if (state.error === 'empty_response') return { kind: 'empty_response' };
  return {
    kind: 'ok',
    price: state.price_usd != null ? Number(state.price_usd) : null,
    liquidity: state.liquidity_usd != null ? Number(state.liquidity_usd) : null,
    volume: state.volume_24h != null ? Number(state.volume_24h) : null,
  };
}

// ---------------------------------------------------------------------------
// Klasifikasi C4
// ---------------------------------------------------------------------------
/**
 * @param {object} token — token C1 (punya price_usd_open, liquidity_usd_open)
 * @param {object} pool — keadaan pool { kind, price?, liquidity?, volume? }
 * @param {boolean|null} tokenExists — hasil tiebreaker (hanya relevan bila kind not_found)
 * @returns outcome C4
 */
function classify(token, pool, tokenExists) {
  const open = Number(token.price_usd_open);
  const openOk = Number.isFinite(open) && open > 0;
  const base = {
    day: token.day,
    token_mint: token.token_mint,
    pool_address: token.pool_address,
    price_usd_open: token.price_usd_open,
    liquidity_usd_open: token.liquidity_usd_open,
  };
  const priceChange = (close) =>
    openOk && Number.isFinite(close)
      ? round6(((close - open) / open) * 100)
      : null;

  if (pool.kind === 'ok') {
    const price = Number.isFinite(pool.price) ? pool.price : null;
    const liq = Number.isFinite(pool.liquidity) ? pool.liquidity : null;
    if (liq === null || liq < MIN_LIQUIDITY_ALIVE_USD) {
      return {
        ...base, alive: false, price_usd_close: price, liquidity_usd_close: liq,
        price_change_pct: priceChange(price), outcome_reason: 'dead_liquidity',
      };
    }
    if (!(price > 0)) {
      return {
        ...base, alive: false, price_usd_close: price, liquidity_usd_close: liq,
        price_change_pct: priceChange(price), outcome_reason: 'dead_price',
      };
    }
    return {
      ...base, alive: true, price_usd_close: price, liquidity_usd_close: liq,
      price_change_pct: priceChange(price), outcome_reason: 'alive',
    };
  }
  if (pool.kind === 'pool_gone') {
    return {
      ...base, alive: false, price_usd_close: null, liquidity_usd_close: null,
      price_change_pct: null, outcome_reason: 'dead_pool_gone',
    };
  }
  if (pool.kind === 'not_found') {
    // Tiebreaker: token juga hilang = pool benar-benar gone (MATI);
    // token masih ada = data tak konsisten (unknown); tak bisa diputuskan = unknown.
    if (tokenExists === false) {
      return {
        ...base, alive: false, price_usd_close: null, liquidity_usd_close: null,
        price_change_pct: null, outcome_reason: 'dead_pool_gone',
      };
    }
    return {
      ...base, alive: null, price_usd_close: null, liquidity_usd_close: null,
      price_change_pct: null, outcome_reason: 'unknown_pool_not_found',
    };
  }
  if (pool.kind === 'empty_response') {
    return {
      ...base, alive: null, price_usd_close: null, liquidity_usd_close: null,
      price_change_pct: null, outcome_reason: 'unknown_empty_response',
    };
  }
  return {
    ...base, alive: null, price_usd_close: null, liquidity_usd_close: null,
    price_change_pct: null, outcome_reason: 'unknown_api_error',
  };
}

// ---------------------------------------------------------------------------
// Simpan ke Supabase (opsional, via REST + service_role key)
// ---------------------------------------------------------------------------
async function upsertToSupabase(outcomes) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) {
    console.log('SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).');
    return false;
  }
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/outcomes?on_conflict=day,token_mint`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify(outcomes),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Upsert Supabase gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  console.log(`Upsert Supabase OK: ${outcomes.length} baris ke tabel outcomes.`);
  return true;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const day = args.day || latestEvaluableDay();
  const outPath = args.out || path.join('data', `outcomes-${day}.json`);
  const evaluatedAt = nowWibIso();

  let tokens;
  let fixturePools = null;
  let source;
  if (args.fixture) {
    const raw = fs.readFileSync(args.fixture, 'utf8');
    const json = JSON.parse(raw);
    if (!Array.isArray(json.tokens)) {
      throw new Error(`Fixture tidak berisi array \`tokens\`: ${args.fixture}`);
    }
    if (json.day && json.day !== day) {
      console.error(`Peringatan: fixture day ${json.day} != --day ${day}; memakai --day ${day}.`);
    }
    tokens = json.tokens.map((t) => ({ day, ...t }));
    fixturePools = json.pools || {};
    source = 'fixture';
    console.log(`Mode fixture: ${tokens.length} token dari ${args.fixture}`);
  } else {
    const apiKey = process.env.COINGECKO_API_KEY;
    if (!apiKey) {
      console.error('Error: COINGECKO_API_KEY tidak diset. Set env var tersebut atau jalankan dengan --fixture.');
      process.exit(1);
    }
    // Supabase kosong untuk hari itu (array []) -> jatuh ke file lokal; bila
    // file juga tidak ada, gagal dengan jelas (jangan tulis evaluasi 0 token).
    const rows = await loadTokensFromSupabase(day);
    tokens = rows && rows.length > 0 ? rows : loadTokensFromFile(day);
    source = 'coingecko-live';
    console.log(`Mode live: ${tokens.length} token hari ${day} (CoinGecko Pro API)`);
    // Simpan apiKey untuk pemakaian di bawah tanpa pernah me-log nilainya.
    globalThis.__plengerApiKey = apiKey;
  }

  const outcomes = [];
  for (const token of tokens) {
    const label = token.symbol || token.name || token.token_mint.slice(0, 8);
    let pool;
    let tokenExists = null;
    if (source === 'fixture') {
      pool = poolStateFromFixture(fixturePools, token.pool_address);
      // Mode fixture: 'pool_gone' vs 'pool_not_found' ditulis eksplisit di
      // fixture ({error:'pool_gone'} / {error:'pool_not_found'}) — tidak
      // ada tiebreaker token di mode fixture.
    } else {
      pool = await fetchPoolLive(globalThis.__plengerApiKey, token.pool_address);
      if (pool.kind === 'not_found' && token.token_mint) {
        tokenExists = await tokenExistsLive(globalThis.__plengerApiKey, token.token_mint);
      }
    }
    const outcome = { ...classify(token, pool, tokenExists), evaluated_at: evaluatedAt };
    outcomes.push(outcome);
    const status =
      outcome.alive === true ? 'HIDUP' : outcome.alive === false ? 'MATI ' : 'UNKNOWN';
    console.log(`  ${status} ${label} | ${outcome.outcome_reason}` +
      (outcome.price_usd_close != null ? ` | harga tutup ${outcome.price_usd_close}` : '') +
      (outcome.liquidity_usd_close != null ? ` | likuiditas tutup $${outcome.liquidity_usd_close}` : '') +
      (outcome.price_change_pct != null ? ` | perubahan ${outcome.price_change_pct}%` : ''));
  }

  const counts = {
    alive: outcomes.filter((o) => o.alive === true).length,
    dead: outcomes.filter((o) => o.alive === false).length,
    unknown: outcomes.filter((o) => o.alive === null).length,
  };

  const result = {
    day,
    evaluated_at: evaluatedAt,
    source,
    tokens_evaluated: outcomes.length,
    alive: counts.alive,
    dead: counts.dead,
    unknown: counts.unknown,
    outcomes,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n', 'utf8');

  // Upsert Supabase bila env tersedia (gagal upsert = error, tapi file
  // JSON lokal sudah tersimpan).
  try {
    if (outcomes.length > 0) await upsertToSupabase(outcomes);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  console.log(`Hari: ${day} | HIDUP ${counts.alive} | MATI ${counts.dead} | UNKNOWN ${counts.unknown} | total ${outcomes.length}`);
  console.log(`Hasil ditulis ke: ${outPath}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
