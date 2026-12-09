#!/usr/bin/env node
/**
 * fetch-tokens.js — Plenger Hari 1 (kontrak C1 v1.0.0, BEKU)
 *
 * Mengambil pool baru Solana dari CoinGecko Pro API (GeckoTerminal
 * new_pools), menyaringnya sesuai C1, dan menyimpan daftar token
 * challenge hari D.
 *
 * Jendela challenge: [D-1 09:00 WIB, D 09:00 WIB) berdasarkan
 * pool_created_at. Filter: reserve_in_usd >= $5.000. Dedupe per
 * pool address. Urut likuiditas menurun, maks 20 token.
 * 0 token lolos = hari "skipped", BUKAN error (exit 0).
 *
 * Paginasi (verifikasi live 9 Des 2026): laju pool baru Solana ~14/menit,
 * halaman 1 (20 pool) hanya mencakup 87 detik — jadi pemindaian jalan
 * sampai pool_created_at < awal jendela ATAU --max-pages (default 1500),
 * dengan log progres tiap 50 halaman. Estimasi ~1000 panggilan/hari,
 * dalam batas Analyst (500/menit), durasi ~3–5 menit.
 *
 * Env vars (server-side saja, JANGAN pernah di-log nilainya):
 *   COINGECKO_API_KEY   — wajib, kecuali mode --fixture
 *   SUPABASE_URL + SUPABASE_SERVICE_KEY — opsional; bila ada, upsert
 *     token ke tabel `tokens` via REST Supabase; bila tidak ada,
 *     hanya tulis file JSON lokal.
 *
 * Penggunaan:
 *   node scripts/fetch-tokens.js [--day YYYY-MM-DD] [--fixture <path>] [--out <path>]
 *
 * Node.js >= 20, plain JavaScript, hanya fetch bawaan Node.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const API_BASE = 'https://pro-api.coingecko.com/api/v3';
const NEW_POOLS_PATH = '/onchain/networks/solana/new_pools';
const DEFAULT_MAX_PAGES = 1500; // laju pool baru ~14/menit -> jendela 24 jam ≈ ~1000 halaman (verifikasi live 9 Des 2026)
const PROGRESS_EVERY_PAGES = 50;
const MAX_TOKENS = 20;
const MIN_LIQUIDITY_USD = 5000;
const MAX_RETRIES = 2; // total percobaan = 1 + 2 retry
const RETRY_DELAYS_MS = [1000, 3000]; // backoff retry ke-1, ke-2 (429/5xx)
const WIB_OFFSET_MINUTES = 7 * 60; // WIB = UTC+7

// ---------------------------------------------------------------------------
// Argumen CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { day: null, fixture: null, out: null, maxPages: DEFAULT_MAX_PAGES };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--day' && argv[i + 1]) args.day = argv[++i];
    else if (a === '--fixture' && argv[i + 1]) args.fixture = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--max-pages' && argv[i + 1]) {
      args.maxPages = Number(argv[++i]);
      if (!Number.isInteger(args.maxPages) || args.maxPages < 1) {
        console.error('--max-pages harus bilangan bulat >= 1');
        process.exit(2);
      }
    }
    else if (a === '--help' || a === '-h') {
      console.log(
        'Penggunaan: node scripts/fetch-tokens.js [--day YYYY-MM-DD] [--fixture <path>] [--out <path>] [--max-pages N]\n' +
        '  --day       Hari challenge (default: hari ini WIB)\n' +
        '  --fixture   Jalankan dengan file fixture lokal (tanpa kunci API, satu halaman)\n' +
        '  --out       Path file JSON hasil (default: data/tokens-<day>.json)\n' +
        `  --max-pages Batas halaman new_pools yang dipindai (default: ${DEFAULT_MAX_PAGES});\n` +
        '              pemindaian berhenti lebih awal bila pool_created_at sudah lebih tua dari jendela'
      );
      process.exit(0);
    } else {
      console.error(`Argumen tidak dikenal: ${a}`);
      process.exit(2);
    }
  }
  return args;
}

// ---------------------------------------------------------------------------
// Tanggal / jendela WIB
// ---------------------------------------------------------------------------
/** Hari ini dalam WIB, format YYYY-MM-DD. */
function todayWib() {
  const nowUtcMs = Date.now();
  const wib = new Date(nowUtcMs + WIB_OFFSET_MINUTES * 60 * 1000);
  return wib.toISOString().slice(0, 10);
}

/**
 * Jendela challenge C1 untuk hari D: [D-1 09:00 WIB, D 09:00 WIB).
 * 09:00 WIB = 02:00 UTC, jadi dihitung langsung dalam UTC.
 * @returns {{start: Date, end: Date}}
 */
function challengeWindow(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`Format --day tidak valid: "${day}" (pakai YYYY-MM-DD)`);
  const [, y, mo, d] = m.map(Number);
  return {
    start: new Date(Date.UTC(y, mo - 1, d - 1, 2, 0, 0)), // D-1 09:00 WIB
    end: new Date(Date.UTC(y, mo - 1, d, 2, 0, 0)),       // D 09:00 WIB
  };
}

// ---------------------------------------------------------------------------
// Pengambilan data CoinGecko (dengan retry)
// ---------------------------------------------------------------------------
async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * GET satu halaman new_pools. Retry 2x dengan backoff (1 dtk, 3 dtk)
 * HANYA pada 429 / 5xx / galat jaringan. Error lain (mis. 401 kunci
 * salah, 4xx lain, respons tak berbentuk) langsung dilempar tanpa retry.
 * TIDAK PERNAH me-log nilai kunci API.
 */
async function fetchNewPoolsPage(apiKey, page) {
  const url = `${API_BASE}${NEW_POOLS_PATH}?page=${page}`;
  let lastError = null;
  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'x-cg-pro-api-key': apiKey, accept: 'application/json' },
      });
      if (res.status === 429 || res.status >= 500) {
        throw Object.assign(
          new Error(`CoinGecko HTTP ${res.status} ${res.statusText}`),
          { retryable: true }
        );
      }
      if (!res.ok) {
        throw new Error(`CoinGecko HTTP ${res.status} ${res.statusText}`);
      }
      const json = await res.json();
      if (!Array.isArray(json.data)) {
        throw new Error('Respons CoinGecko tidak berisi array `data`');
      }
      return json.data;
    } catch (err) {
      lastError = err;
      const retryable = err.retryable === true || err instanceof TypeError; // TypeError = galat jaringan fetch
      if (retryable && attempt <= MAX_RETRIES) {
        const delay = RETRY_DELAYS_MS[attempt - 1];
        console.error(
          `Percobaan ${attempt} halaman ${page} gagal (${err.message}); retry ${attempt}/${MAX_RETRIES} setelah ${delay} ms ...`
        );
        await sleep(delay);
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

/**
 * Pindai semua halaman new_pools sampai pool_created_at lebih tua dari
 * awal jendela ATAU batas --max-pages tercapai. Laju pool baru Solana
 * sangat tinggi (~14/menit, verifikasi live 9 Des 2026: halaman 1 =
 * 20 pool hanya mencakup 87 detik), jadi jendela 24 jam ≈ ~1000 halaman.
 * Log progres tiap 50 halaman. Kembalikan { pools, pagesScanned }.
 */
async function fetchAllPools(apiKey, window, maxPages) {
  const pools = [];
  const seenAddresses = new Set();
  let passedSoFar = 0;
  let oldestSoFar = null;
  let pagesScanned = 0;

  for (let page = 1; page <= maxPages; page++) {
    const pagePools = await fetchNewPoolsPage(apiKey, page);
    pagesScanned = page;
    if (pagePools.length === 0) break;

    for (const p of pagePools) {
      const attrs = p.attributes || {};
      const createdAt = new Date(attrs.pool_created_at);
      if (Number.isFinite(createdAt.getTime())) {
        if (!oldestSoFar || createdAt < oldestSoFar) oldestSoFar = createdAt;
      }
      // Hitung lolos filter sejauh ini (jendela + likuiditas + dedupe),
      // sekadar untuk log progres — filter final tetap di filterPools().
      const liq = Number(attrs.reserve_in_usd);
      const addr = attrs.address || p.id;
      if (
        Number.isFinite(createdAt.getTime()) &&
        createdAt >= window.start && createdAt < window.end &&
        Number.isFinite(liq) && liq >= MIN_LIQUIDITY_USD &&
        addr && !seenAddresses.has(addr)
      ) {
        seenAddresses.add(addr);
        passedSoFar++;
      }
    }
    pools.push(...pagePools);

    if (page % PROGRESS_EVERY_PAGES === 0) {
      console.log(
        `Progres: halaman ${page}, pool_created_at tertua sejauh ini ` +
        `${oldestSoFar ? oldestSoFar.toISOString() : '(tidak diketahui)'}, ` +
        `lolos filter sejauh ini ${passedSoFar}`
      );
    }

    // new_pools terurut terbaru dulu: bila pool tertua halaman ini sudah
    // lebih tua dari awal jendela, tidak ada lagi pool dalam jendela.
    const oldestThisPage = pagePools
      .map((p) => new Date(p.attributes?.pool_created_at).getTime())
      .filter((t) => Number.isFinite(t));
    if (oldestThisPage.length > 0 && Math.max(...oldestThisPage) < window.start.getTime()) break;
  }
  return { pools, pagesScanned };
}

// ---------------------------------------------------------------------------
// Filter C1
// ---------------------------------------------------------------------------
/**
 * Terapkan filter C1 pada pool mentah.
 * @returns {{tokens: Array, discarded: {too_old: number, too_new: number, low_liquidity: number, duplicate: number, invalid: number}}}
 */
function filterPools(pools, window) {
  const tokens = [];
  const seenPoolAddress = new Set();
  const discarded = { too_old: 0, too_new: 0, low_liquidity: 0, duplicate: 0, invalid: 0 };

  for (const pool of pools) {
    const attrs = pool.attributes || {};
    const address = attrs.address || pool.id || null;
    const createdAt = new Date(attrs.pool_created_at);
    const liquidity = Number(attrs.reserve_in_usd);

    if (!address || !Number.isFinite(createdAt.getTime()) || !Number.isFinite(liquidity)) {
      discarded.invalid++;
      continue;
    }
    if (createdAt < window.start) { discarded.too_old++; continue; }
    if (createdAt >= window.end) { discarded.too_new++; continue; }
    if (liquidity < MIN_LIQUIDITY_USD) { discarded.low_liquidity++; continue; }
    if (seenPoolAddress.has(address)) { discarded.duplicate++; continue; }
    seenPoolAddress.add(address);

    // token_mint: relationships.base_token.data.id = "solana_<mint>"
    const baseTokenId = pool.relationships?.base_token?.data?.id || '';
    const tokenMint = baseTokenId.replace(/^solana_/, '') || null;

    tokens.push({
      // day diisi pemanggil
      token_mint: tokenMint,
      pool_address: address,
      // Simbol token (verifikasi live 9 Des 2026): attributes.name
      // berbentuk "SYMBOL / SOL" (mis. "RedGirl$ / SOL") — ambil bagian
      // pertama dari split ' / '. JANGAN panggil endpoint token terpisah
      // untuk H1. name tetap nama tampilan pool lengkap.
      symbol: attrs.name ? String(attrs.name).split(' / ')[0].trim() || null : null,
      name: attrs.name || null,
      pool_created_at: attrs.pool_created_at,
      liquidity_usd_open: liquidity,
      price_usd_open: attrs.base_token_price_usd != null ? Number(attrs.base_token_price_usd) : null,
      fdv_usd_open: attrs.fdv_usd != null ? Number(attrs.fdv_usd) : null,
      volume_24h_open: attrs.volume_usd?.h24 != null ? Number(attrs.volume_usd.h24) : null,
      // Tidak tersedia di new_pools — dicatat null, JANGAN diarang.
      mint_authority: null,
      freeze_authority: null,
      gt_score: null,
    });
  }

  // Urut likuiditas menurun, maks 20 (C1).
  tokens.sort((a, b) => b.liquidity_usd_open - a.liquidity_usd_open);
  return { tokens: tokens.slice(0, MAX_TOKENS), discarded };
}

// ---------------------------------------------------------------------------
// Simpan ke Supabase (opsional, via REST + service_role key)
// ---------------------------------------------------------------------------
async function upsertToSupabase(tokens, day) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) {
    console.log('SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).');
    return false;
  }
  const rows = tokens.map((t) => ({ day, ...t }));
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/tokens?on_conflict=day,token_mint`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Upsert Supabase gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  console.log(`Upsert Supabase OK: ${rows.length} baris ke tabel tokens.`);
  return true;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const day = args.day || todayWib();
  const window = challengeWindow(day);
  const outPath = args.out || path.join('data', `tokens-${day}.json`);

  let rawPools;
  let pagesScanned = 0;
  const scanStartMs = Date.now();
  if (args.fixture) {
    const raw = fs.readFileSync(args.fixture, 'utf8');
    const json = JSON.parse(raw);
    if (!Array.isArray(json.data)) {
      throw new Error(`Fixture tidak berisi array \`data\`: ${args.fixture}`);
    }
    rawPools = json.data;
    pagesScanned = 1; // mode fixture = satu halaman, tanpa paginasi
    console.log(`Mode fixture: ${rawPools.length} pool dari ${args.fixture}`);
  } else {
    const apiKey = process.env.COINGECKO_API_KEY;
    if (!apiKey) {
      console.error('Error: COINGECKO_API_KEY tidak diset. Set env var tersebut atau jalankan dengan --fixture.');
      process.exit(1);
    }
    try {
      const scanned = await fetchAllPools(apiKey, window, args.maxPages);
      rawPools = scanned.pools;
      pagesScanned = scanned.pagesScanned;
    } catch (err) {
      console.error(`Error: gagal mengambil data CoinGecko setelah ${1 + MAX_RETRIES} percobaan: ${err.message}`);
      process.exit(1);
    }
  }
  const scanSeconds = Number(((Date.now() - scanStartMs) / 1000).toFixed(1));

  const fetchedCount = rawPools.length;
  const { tokens, discarded } = filterPools(rawPools, window);
  const finalTokens = tokens.map((t) => ({ day, ...t }));
  const status = finalTokens.length === 0 ? 'skipped' : 'open';

  const result = {
    day,
    status,
    fetched_count: fetchedCount,
    filtered_count: finalTokens.length,
    pages_scanned: pagesScanned,
    scan_seconds: scanSeconds,
    discarded,
    window: {
      start_wib: window.start.toISOString(),
      end_wib: window.end.toISOString(),
    },
    tokens: finalTokens,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n', 'utf8');

  // Upsert Supabase bila env tersedia (gagal upsert = error, tapi file
  // JSON lokal sudah tersimpan).
  try {
    if (finalTokens.length > 0) await upsertToSupabase(finalTokens, day);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  // Ringkasan stdout.
  console.log(`Hari: ${day} (jendela ${window.start.toISOString()} s.d. ${window.end.toISOString()})`);
  console.log(`Status: ${status}`);
  console.log(`Pool diambil: ${fetchedCount} | Token lolos filter: ${finalTokens.length} | Halaman dipindai: ${pagesScanned} | Durasi pindai: ${scanSeconds} dtk`);
  console.log(
    `Terbuang: terlalu tua ${discarded.too_old}, terlalu baru ${discarded.too_new}, ` +
    `likuiditas < $${MIN_LIQUIDITY_USD} ada ${discarded.low_liquidity}, ` +
    `duplikat ${discarded.duplicate}, tidak valid ${discarded.invalid}`
  );
  if (finalTokens.length === 0) {
    console.log('Tidak ada token lolos — hari dilewati (skipped), bukan error.');
  } else {
    console.log('Token:');
    for (const t of finalTokens) {
      const mintShort = t.token_mint ? t.token_mint.slice(0, 8) : '(tanpa mint)';
      const label = t.symbol || t.name || '(tanpa nama)';
      console.log(`  - ${label} | mint ${mintShort} | likuiditas $${t.liquidity_usd_open.toLocaleString('en-US')}`);
    }
  }
  console.log(`Hasil ditulis ke: ${outPath}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
