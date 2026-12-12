#!/usr/bin/env node
/**
 * fetch-tokens.js — Plenger Hari 1 (kontrak C1 v1.1.0, BEKU)
 *
 * Mengambil pool baru Solana dari CoinGecko Pro API (endpoint Megafilter,
 * GET /onchain/pools/megafilter), menyaringnya sesuai C1, dan menyimpan
 * daftar token challenge hari D.
 *
 * Jendela challenge: [D-1 09:00 WIB, D 09:00 WIB) berdasarkan
 * pool_created_at. Filter: reserve_in_usd >= $5.000. Dedupe per pool
 * address dan per token mint. Urut likuiditas menurun, maks 20 token.
 * 0 token lolos = hari "skipped", BUKAN error (exit 0).
 *
 * Megafilter menyaring likuiditas + umur pool dan mengurutkan di sisi
 * server, jadi cukup beberapa panggilan (bukan ~1000 halaman new_pools
 * seperti v1.0.0). Umur pool dihitung relatif terhadap SEKARANG, maka
 * jendela WIB yang persis tetap disaring ulang di sini.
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
const MEGAFILTER_PATH = '/onchain/pools/megafilter';
const DEFAULT_MAX_PAGES = 25; // 20 pool per halaman; biasanya selesai dalam 1-3 halaman
const MAX_TOKENS = 20;
const MIN_LIQUIDITY_USD = 5000;
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000, 60000]; // backoff (408/429/5xx/timeout/jaringan)
const MAX_RETRIES = RETRY_DELAYS_MS.length; // total percobaan = 1 + MAX_RETRIES
const REQUEST_TIMEOUT_MS = 30_000;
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
        `  --max-pages Batas halaman megafilter (default: ${DEFAULT_MAX_PAGES}); berhenti lebih awal\n` +
        '              bila sudah dapat 20 token atau halaman kosong'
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
 * URL megafilter untuk jendela challenge. pool_created_hour_* = umur pool
 * dalam jam relatif terhadap sekarang (boleh desimal); diberi kelonggaran
 * 0,1 jam karena jendela persis disaring lagi di filterPools().
 */
function megafilterUrl(window, page, nowMs = Date.now()) {
  const hoursSince = (date) => (nowMs - date.getTime()) / 3_600_000;
  const params = new URLSearchParams({
    networks: 'solana',
    reserve_in_usd_min: String(MIN_LIQUIDITY_USD),
    pool_created_hour_min: Math.max(0, hoursSince(window.end) - 0.1).toFixed(2),
    pool_created_hour_max: Math.max(0, hoursSince(window.start) + 0.1).toFixed(2),
    sort: 'reserve_in_usd_desc',
    page: String(page),
  });
  return `${API_BASE}${MEGAFILTER_PATH}?${params}`;
}

/**
 * GET satu halaman megafilter. Retry dengan backoff (RETRY_DELAYS_MS)
 * HANYA pada 408 / 429 / 5xx / timeout / galat jaringan. Error lain (mis.
 * 401 kunci salah, respons tak berbentuk) langsung dilempar.
 * TIDAK PERNAH me-log nilai kunci API.
 */
async function fetchPoolsPage(apiKey, window, page) {
  const url = megafilterUrl(window, page);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'x-cg-pro-api-key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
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
      if (!Array.isArray(json.data)) {
        throw new Error('Respons CoinGecko tidak berisi array `data`');
      }
      return json.data;
    } catch (err) {
      const retryable = err.retryable === true || err instanceof TypeError || err.name === 'TimeoutError';
      if (!retryable || attempt > MAX_RETRIES) {
        throw new Error(`${err.message} (halaman ${page}, percobaan ${attempt})`);
      }
      const delay = RETRY_DELAYS_MS[attempt - 1];
      console.error(
        `Percobaan ${attempt} halaman ${page} gagal (${err.message}); retry ${attempt}/${MAX_RETRIES} setelah ${delay} ms ...`
      );
      await sleep(delay);
    }
  }
}

/**
 * Ambil halaman megafilter (urut likuiditas menurun) sampai 20 token lolos
 * filter C1, halaman kosong, atau --max-pages. Kembalikan { pools, pagesScanned }.
 */
async function fetchAllPools(apiKey, window, maxPages) {
  const pools = [];
  let pagesScanned = 0;

  for (let page = 1; page <= maxPages; page++) {
    const pagePools = await fetchPoolsPage(apiKey, window, page);
    pagesScanned = page;
    if (pagePools.length === 0) break;
    pools.push(...pagePools);
    const passed = filterPools(pools, window).tokens.length;
    console.log(`Halaman ${page}: ${pagePools.length} pool, lolos filter sejauh ini ${passed}`);
    if (passed >= MAX_TOKENS) break;
  }
  // Solana selalu punya pool baru: 0 hasil mentah berarti query/API
  // bermasalah, jangan diam-diam dianggap hari "skipped".
  if (pools.length === 0) {
    throw new Error('Megafilter mengembalikan 0 pool — periksa parameter/API');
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
  const seenMint = new Set();
  const discarded = { too_old: 0, too_new: 0, low_liquidity: 0, duplicate: 0, invalid: 0 };

  // Likuiditas tertinggi dulu, supaya pool yang dipertahankan saat dedupe
  // token mint adalah yang paling likuid.
  const sorted = [...pools].sort(
    (a, b) => Number(b.attributes?.reserve_in_usd || 0) - Number(a.attributes?.reserve_in_usd || 0)
  );

  for (const pool of sorted) {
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

    // token_mint: relationships.base_token.data.id = "solana_<mint>"
    const baseTokenId = pool.relationships?.base_token?.data?.id || '';
    const tokenMint = baseTokenId.replace(/^solana_/, '') || null;

    // C1 §3: mint valid + data pool terbaca (harga dipakai evaluasi C4).
    if (!tokenMint || !(Number(attrs.base_token_price_usd) > 0)) { discarded.invalid++; continue; }
    // Kunci tabel tokens/predictions = (day, token_mint): satu token sekali.
    if (seenMint.has(tokenMint)) { discarded.duplicate++; continue; }
    seenPoolAddress.add(address);
    seenMint.add(tokenMint);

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
      // Tidak tersedia di respons pool — dicatat null, JANGAN diarang.
      mint_authority: null,
      freeze_authority: null,
      gt_score: null,
    });
  }

  // Sudah urut likuiditas menurun; maks 20 (C1).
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

  // C1: daftar hari D dibekukan sekali. Run kedua (mis. cron telat setelah
  // dipicu manual) tidak boleh menimpanya.
  if (!args.fixture && !args.out && fs.existsSync(outPath)) {
    console.log(`${outPath} sudah ada — daftar hari ${day} sudah beku, tidak diambil ulang.`);
    return;
  }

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
      console.error(`Error: gagal mengambil data CoinGecko: ${err.message}`);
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
