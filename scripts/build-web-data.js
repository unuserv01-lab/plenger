#!/usr/bin/env node
/**
 * build-web-data.js — Plenger WP4 (H3).
 *
 * Membaca file JSON lokal per hari di data/ lalu menulis
 * web/data/challenges.json untuk dirender web/app.js.
 *
 * Masukan (semua opsional kecuali tokens bila ada siklus):
 *   data/tokens-YYYY-MM-DD.json      — dari fetch-tokens.js (C1):
 *     { day, status: "open"|"skipped", tokens: [ { token_mint,
 *       pool_address, symbol, name, pool_created_at, liquidity_usd_open,
 *       price_usd_open, fdv_usd_open, volume_24h_open, mint_authority,
 *       freeze_authority, gt_score } ] }
 *   data/predictions-YYYY-MM-DD.json — dari run-models.js (C2+C3), SATU
 *     file per hari, bentuk yang diharapkan:
 *     { day, models: [ { model_id, model_display, predictions: [
 *         { token_mint, pool_address, alive, confidence,
 *           rationale_short } ],
 *         commitment_tx, commitment_hash } ] }
 *     (Diterima juga: satu file per model { day, model_id, ... } atau
 *     array langsung berisi submisi model.)
 *   data/outcomes-YYYY-MM-DD.json    — dari evaluate.js (C4):
 *     { day, outcomes: [ { token_mint, pool_address, alive,
 *       price_usd_close, liquidity_usd_close, price_change_pct,
 *       outcome_reason, evaluated_at } ] }
 *     (Diterima juga array langsung berisi outcome.)
 *   data/scores-YYYY-MM-DD.json      — dari score.js (C5):
 *     { day, scores: [ { model_id, predictions_count, mean_brier,
 *       rug_avoidance, accuracy } ] }
 *     (Diterima juga array langsung, atau { day, models: [...] }.)
 *
 * Keluaran: web/data/challenges.json
 *   { "challenges": [ { "day",
 *       "status": "open"|"closed"|"evaluated"|"pending"|"skipped",
 *       "tokens": [ {...field C1...} ],
 *       "models": [ { "model_id", "model_display",
 *         "predictions": [ { "token_mint", "alive", "confidence",
 *           "rationale_short" } ],
 *         "commitment_tx", "commitment_hash" } ],
 *       "outcomes": [ { "token_mint", "alive", "outcome_reason" } ],
 *       "scores": [ { "model_id", "predictions_count", "mean_brier",
 *         "rug_avoidance", "accuracy" } ] } ],
 *     "updated_at": ISO+07:00 }
 *
 * Status per hari (ditentukan dari file yang ada):
 *   skipped   — tokens-<day>.json berstatus "skipped" (0 token lolos C1)
 *   evaluated — ada outcomes-<day>.json
 *   closed    — ada predictions, belum ada outcomes, hari sudah lewat
 *   open      — ada tokens, hari ini/masa depan, belum ada outcomes
 *   pending   — hari sudah lewat, belum ada outcomes DAN belum ada
 *               prediksi (siklus menggantung; JANGAN tampilkan sebagai
 *               terevaluasi di UI)
 *
 * Bila belum ada siklus sama sekali (data/ kosong): exit 0 dengan
 * {"challenges": [], "updated_at": ...} — workflow evaluate (WP3)
 * memanggil script ini setelah score.js, jadi script HARUS jalan
 * dengan data kosong.
 *
 * Penggunaan:
 *   node scripts/build-web-data.js [--day YYYY-MM-DD] [--out <path>]
 *   --day  : hanya bangun challenge untuk hari itu (tetap menulis file
 *            lengkap bila ada hari lain; bila hari itu belum ada file
 *            tokens, challenge tidak ditambahkan)
 *   --out  : path keluaran (default: web/data/challenges.json)
 *
 * Node.js >= 20, tanpa dependensi.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const WIB_OFFSET_MINUTES = 7 * 60; // WIB = UTC+7

// ---------------------------------------------------------------------------
// Argumen CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { day: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--day' && argv[i + 1]) args.day = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Penggunaan: node scripts/build-web-data.js [--day YYYY-MM-DD] [--out <path>]\n' +
          '  --day  Hanya bangun challenge untuk hari itu (opsional).\n' +
          '  --out  Path keluaran (default: web/data/challenges.json).\n' +
          'Bila data/ kosong: menulis {"challenges": [], ...} dan exit 0.'
      );
      process.exit(0);
    } else {
      console.error(`Argumen tidak dikenal: ${a}`);
      process.exit(1);
    }
  }
  if (args.day && !/^\d{4}-\d{2}-\d{2}$/.test(args.day)) {
    console.error(`--day harus format YYYY-MM-DD, dapat "${args.day}"`);
    process.exit(1);
  }
  return args;
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
/** Hari ini dalam WIB, format YYYY-MM-DD. */
function todayWib() {
  const wib = new Date(Date.now() + WIB_OFFSET_MINUTES * 60 * 1000);
  return wib.toISOString().slice(0, 10);
}

/** Waktu sekarang ISO dengan offset WIB (+07:00). */
function nowWibIso() {
  const wib = new Date(Date.now() + WIB_OFFSET_MINUTES * 60 * 1000);
  return wib.toISOString().replace('Z', '+07:00');
}

/** Baca JSON bila file ada; null bila tidak ada. Error parse = fatal. */
function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`Gagal parse JSON ${filePath}: ${err.message}`);
  }
}

/** Daftar hari (YYYY-MM-DD) dari file data/<prefix>-*.json. */
function listDays(dataDir, prefix) {
  if (!fs.existsSync(dataDir)) return [];
  const days = [];
  for (const name of fs.readdirSync(dataDir)) {
    const m = new RegExp(`^${prefix}-(\\d{4}-\\d{2}-\\d{2})\\.json$`).exec(name);
    if (m) days.push(m[1]);
  }
  return days.sort();
}

/**
 * Normalisasi prediksi per hari ke array model:
 *   [{ model_id, model_display, predictions, commitment_tx, commitment_hash }]
 * Bentuk masukan yang diterima:
 *   { models: [...] } | { model_id, ... } (satu model) | [ {...}, ... ]
 */
function normalizeModels(raw, day) {
  if (raw === null) return [];
  let list = null;
  if (Array.isArray(raw)) list = raw;
  else if (Array.isArray(raw.models)) list = raw.models;
  else if (typeof raw.model_id === 'string') list = [raw];
  else {
    throw new Error(`Bentuk predictions-${day}.json tidak dikenali (butuh {models:[...]} atau submisi satu model)`);
  }
  return list.map((m) => ({
    model_id: m.model_id != null ? String(m.model_id) : null,
    model_display: m.model_display != null ? String(m.model_display) : (m.model_id != null ? String(m.model_id) : null),
    predictions: (Array.isArray(m.predictions) ? m.predictions : []).map((p) => ({
      token_mint: p.token_mint != null ? String(p.token_mint) : null,
      alive: p.alive === true,
      confidence: typeof p.confidence === 'number' ? p.confidence : null,
      rationale_short:
        typeof p.rationale_short === 'string' ? p.rationale_short.slice(0, 140) : null,
    })),
    commitment_tx: m.commitment_tx != null ? String(m.commitment_tx) : null,
    commitment_hash: m.commitment_hash != null ? String(m.commitment_hash) : null,
  }));
}

/**
 * Normalisasi outcome per hari ke array:
 *   [{ token_mint, alive, outcome_reason }]
 * Bentuk masukan: { outcomes: [...] } | [ {...}, ... ]
 * alive null = unknown (C4) — dipertahankan sebagai null.
 */
function normalizeOutcomes(raw, day) {
  if (raw === null) return [];
  let list = null;
  if (Array.isArray(raw)) list = raw;
  else if (Array.isArray(raw.outcomes)) list = raw.outcomes;
  else {
    throw new Error(`Bentuk outcomes-${day}.json tidak dikenali (butuh {outcomes:[...]} atau array)`);
  }
  return list.map((o) => ({
    token_mint: o.token_mint != null ? String(o.token_mint) : null,
    alive: o.alive === true ? true : o.alive === false ? false : null,
    outcome_reason: o.outcome_reason != null ? String(o.outcome_reason) : null,
  }));
}

/**
 * Normalisasi skor harian per hari ke array:
 *   [{ model_id, predictions_count, mean_brier, rug_avoidance, accuracy }]
 * Bentuk masukan: { scores: [...] } | { models: [...] } | [ {...}, ... ]
 */
function normalizeScores(raw, day) {
  if (raw === null) return [];
  let list = null;
  if (Array.isArray(raw)) list = raw;
  else if (Array.isArray(raw.scores)) list = raw.scores;
  else if (Array.isArray(raw.models)) list = raw.models;
  else {
    throw new Error(`Bentuk scores-${day}.json tidak dikenali (butuh {scores:[...]} atau array)`);
  }
  return list.map((s) => ({
    model_id: s.model_id != null ? String(s.model_id) : null,
    predictions_count: typeof s.predictions_count === 'number' ? s.predictions_count : null,
    mean_brier: typeof s.mean_brier === 'number' ? s.mean_brier : null,
    rug_avoidance: typeof s.rug_avoidance === 'number' ? s.rug_avoidance : null,
    accuracy: typeof s.accuracy === 'number' ? s.accuracy : null,
  }));
}

/** Token C1: hanya field kontrak, buang field internal fetch-tokens. */
function normalizeTokens(rawTokens) {
  return (Array.isArray(rawTokens) ? rawTokens : []).map((t) => ({
    day: t.day != null ? String(t.day) : null,
    token_mint: t.token_mint != null ? String(t.token_mint) : null,
    pool_address: t.pool_address != null ? String(t.pool_address) : null,
    symbol: t.symbol != null ? String(t.symbol) : null,
    name: t.name != null ? String(t.name) : null,
    pool_created_at: t.pool_created_at != null ? String(t.pool_created_at) : null,
    liquidity_usd_open: typeof t.liquidity_usd_open === 'number' ? t.liquidity_usd_open : null,
    price_usd_open: typeof t.price_usd_open === 'number' ? t.price_usd_open : null,
    fdv_usd_open: typeof t.fdv_usd_open === 'number' ? t.fdv_usd_open : null,
    volume_24h_open: typeof t.volume_24h_open === 'number' ? t.volume_24h_open : null,
    mint_authority: t.mint_authority != null ? String(t.mint_authority) : null,
    freeze_authority: t.freeze_authority != null ? String(t.freeze_authority) : null,
    gt_score: typeof t.gt_score === 'number' ? t.gt_score : null,
  }));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(__dirname, '..');
  const dataDir = path.join(root, 'data');
  const outPath = args.out
    ? path.resolve(args.out)
    : path.join(root, 'web', 'data', 'challenges.json');

  const today = todayWib();
  let days = listDays(dataDir, 'tokens');
  if (args.day) days = days.filter((d) => d === args.day);

  const challenges = [];
  for (const day of days) {
    const tokensRaw = readJsonIfExists(path.join(dataDir, `tokens-${day}.json`));
    if (!tokensRaw) continue; // hari tanpa tokens = bukan siklus
    const tokens = normalizeTokens(tokensRaw.tokens);
    const models = normalizeModels(
      readJsonIfExists(path.join(dataDir, `predictions-${day}.json`)),
      day
    );
    const outcomes = normalizeOutcomes(
      readJsonIfExists(path.join(dataDir, `outcomes-${day}.json`)),
      day
    );
    const scores = normalizeScores(
      readJsonIfExists(path.join(dataDir, `scores-${day}.json`)),
      day
    );

    let status;
    if (tokensRaw.status === 'skipped' || tokens.length === 0) {
      status = 'skipped';
    } else if (outcomes.length > 0) {
      status = 'evaluated';
    } else if (day < today && models.length > 0) {
      status = 'closed';
    } else if (day < today) {
      status = 'pending';
    } else {
      status = 'open';
    }

    challenges.push({ day, status, tokens, models, outcomes, scores });
  }

  challenges.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  const result = { challenges, updated_at: nowWibIso() };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n', 'utf8');

  const counts = {};
  for (const c of challenges) counts[c.status] = (counts[c.status] || 0) + 1;
  console.log(`Hari: ${today} (WIB) | Siklus dibangun: ${challenges.length}`);
  if (challenges.length > 0) {
    console.log(
      `Status: ${Object.entries(counts)
        .map(([s, n]) => `${s} ${n}`)
        .join(', ')}`
    );
    for (const c of challenges) {
      console.log(
        `  - ${c.day} | ${c.status} | token ${c.tokens.length} | model ${c.models.length} | outcome ${c.outcomes.length}`
      );
    }
  } else {
    console.log('Belum ada siklus — challenges.json kosong (bukan error).');
  }
  console.log(`Hasil ditulis ke: ${outPath}`);
}

main();
