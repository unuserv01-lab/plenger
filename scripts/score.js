#!/usr/bin/env node
/**
 * score.js — Plenger Hari 3 (kontrak C5 v1.0.0, BEKU)
 *
 * Menghitung skor harian per model dari prediksi (C2) + outcome (C4)
 * hari D, lalu membangun ulang web/data/leaderboard.json (kumulatif).
 *
 * Aturan C5:
 *   - Token unknown (alive null) dikeluarkan dari SEMUA perhitungan.
 *   - Brier per prediksi = (confidence - outcome)^2, outcome 1 = hidup.
 *   - rug_avoidance = token MATI yang diprediksi mati (confidence < 0.50)
 *     / semua token MATI; null bila tidak ada token mati hari itu.
 *   - accuracy = prediksi benar / semua prediksi; benar = (conf >= 0.50
 *     dan hidup) ATAU (conf < 0.50 dan mati).
 *   - Leaderboard kumulatif memakai JUMLAH Brier individual (bukan
 *     rata-rata dari rata-rata harian): tiap scores-<day>.json menyimpan
 *     sum_brier + brier_count (+ dead_correct/dead_total/correct_count)
 *     sebagai field tambahan; mean kumulatif = total sum / total count.
 *   - Urut: mean_brier naik, tiebreak rug_avoidance turun, accuracy
 *     turun, predictions_total turun.
 *   - Syarat tampil: model punya minimal 1 hari skor.
 *
 * Sumber data (urutan prioritas):
 *   1. --fixture-dir <dir>: <dir>/predictions-<day>.json +
 *      <dir>/outcomes-<day>.json (tanpa Supabase, tanpa API).
 *   2. Supabase (bila SUPABASE_URL + SUPABASE_SERVICE_KEY ada): tabel
 *      predictions, outcomes, models (untuk model_display).
 *   3. File lokal: data/predictions-<day>.json + data/outcomes-<day>.json.
 *
 * Format predictions-<day>.json (ditulis run-models.js, WP2 — bila
 * bentuknya berubah, sesuaikan parser `normalizePredictions` di bawah):
 *   { day, season, predictions: [{ model_id, token_mint, pool_address,
 *     alive, confidence, rationale_short?, submitted_at? }] }
 * Parser juga menerima: array baris langsung, atau
 * { models: [{ model_id, predictions: [...] }] }.
 *
 * Leaderboard dibangun ulang dari SEMUA data/scores-*.json di --data-dir
 * (default data/) — jadi skor kumulatif selalu konsisten dengan file
 * harian, tanpa perlu tabel kumulatif terpisah.
 *
 * Env vars (server-side saja, JANGAN pernah di-log nilainya):
 *   SUPABASE_URL + SUPABASE_SERVICE_KEY — opsional; bila ada, skor
 *     di-upsert ke tabel `scores` dan model_display dibaca dari tabel
 *     `models`; bila tidak ada, hanya file JSON lokal.
 *
 * Penggunaan:
 *   node scripts/score.js [--day YYYY-MM-DD] [--fixture-dir <dir>]
 *     [--out <path>] [--data-dir <dir>] [--web-data-dir <dir>]
 *
 * Node.js >= 20, plain JavaScript, hanya fetch bawaan Node.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { todayWib, nowWibIso } = require('./lib/common');

// Roster Season 0 (docs/roster-season0.md, BEKU) — dipakai sebagai
// model_display bila tabel `models` Supabase tidak tersedia.
const ROSTER_DISPLAY = {
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'google/gemma-4-31b-it:free': 'Gemma 4 31B',
  'recursive/flint-v1.1:free': 'Flint v1.1',
};

// ---------------------------------------------------------------------------
// Argumen CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = {
    day: null, fixtureDir: null, out: null,
    dataDir: 'data', webDataDir: path.join('web', 'data'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--day' && argv[i + 1]) args.day = argv[++i];
    else if (a === '--fixture-dir' && argv[i + 1]) args.fixtureDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (a === '--web-data-dir' && argv[i + 1]) args.webDataDir = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Penggunaan: node scripts/score.js [--day YYYY-MM-DD] [--fixture-dir <dir>] [--out <path>] [--data-dir <dir>] [--web-data-dir <dir>]\n' +
        '  --day          Hari challenge yang dinilai (default: kemarin WIB)\n' +
        '  --fixture-dir  Direktori berisi predictions-<day>.json + outcomes-<day>.json lokal\n' +
        '  --out          Path file skor harian (default: data/scores-<day>.json)\n' +
        '  --data-dir     Direktori data harian untuk leaderboard kumulatif (default: data)\n' +
        '  --web-data-dir Direktori web/data untuk leaderboard.json (default: web/data)'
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

/** Kemarin dalam WIB, format YYYY-MM-DD (skor jalan D+1 09:00 WIB). */
function yesterdayWib() {
  const today = todayWib();
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Bulatkan ke 6 desimal (deterministik untuk perbandingan uji). */
function round6(n) {
  return n === null || n === undefined ? null : Math.round(n * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------
// Muat data
// ---------------------------------------------------------------------------
function supabaseEnv() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  return url && serviceKey ? { url, serviceKey } : null;
}

async function supabaseGet(sb, table, query) {
  const endpoint = `${sb.url.replace(/\/$/, '')}/rest/v1/${table}?${query}`;
  const res = await fetch(endpoint, {
    headers: { apikey: sb.serviceKey, Authorization: `Bearer ${sb.serviceKey}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Baca Supabase ${table} gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * Normalisasi prediksi ke baris datar:
 * [{ model_id, token_mint, confidence, alive? }]
 * Menerima: array baris | { predictions: [...] } |
 * { models: [{ model_id, predictions: [...] }] }.
 */
function normalizePredictions(json, sourceLabel) {
  let rows = [];
  if (Array.isArray(json)) {
    rows = json;
  } else if (Array.isArray(json.predictions)) {
    rows = json.predictions;
  } else if (Array.isArray(json.models)) {
    for (const m of json.models) {
      for (const p of m.predictions || []) {
        rows.push({ model_id: m.model_id, ...p });
      }
    }
  } else {
    throw new Error(`Format prediksi tidak dikenal di ${sourceLabel}`);
  }
  return rows
    .map((p) => ({
      model_id: p.model_id,
      token_mint: p.token_mint,
      confidence: Number(p.confidence),
    }))
    .filter((p) => p.model_id && p.token_mint && Number.isFinite(p.confidence));
}

/** Normalisasi outcome ke map token_mint -> alive (true/false/null). */
function normalizeOutcomes(json, sourceLabel) {
  const list = Array.isArray(json) ? json : json.outcomes;
  if (!Array.isArray(list)) {
    throw new Error(`Format outcome tidak dikenal di ${sourceLabel}`);
  }
  const map = new Map();
  for (const o of list) {
    if (o.token_mint) map.set(o.token_mint, o.alive === null ? null : !!o.alive);
  }
  return map;
}

function readJsonFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File ${label} tidak ditemukan: ${filePath}`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// ---------------------------------------------------------------------------
// Hitung skor harian (C5)
// ---------------------------------------------------------------------------
function scoreDay(predictionRows, outcomeMap) {
  const perModel = new Map();
  let excludedUnknown = 0;
  let excludedNoOutcome = 0;

  for (const p of predictionRows) {
    if (!outcomeMap.has(p.token_mint)) {
      excludedNoOutcome++;
      continue;
    }
    const alive = outcomeMap.get(p.token_mint);
    if (alive === null) {
      excludedUnknown++;
      continue;
    }
    const outcome = alive ? 1 : 0;
    const brier = (p.confidence - outcome) ** 2;
    const predictedAlive = p.confidence >= 0.5;
    const correct = predictedAlive === alive;

    if (!perModel.has(p.model_id)) {
      perModel.set(p.model_id, {
        sum_brier: 0, count: 0, dead_total: 0, dead_correct: 0, correct: 0,
      });
    }
    const acc = perModel.get(p.model_id);
    acc.sum_brier += brier;
    acc.count += 1;
    if (!alive) {
      acc.dead_total += 1;
      if (!predictedAlive) acc.dead_correct += 1;
    }
    if (correct) acc.correct += 1;
  }

  const models = [...perModel.entries()].map(([modelId, acc]) => ({
    model_id: modelId,
    predictions_count: acc.count,
    mean_brier: round6(acc.sum_brier / acc.count),
    rug_avoidance: acc.dead_total > 0 ? round6(acc.dead_correct / acc.dead_total) : null,
    accuracy: round6(acc.correct / acc.count),
    // Field tambahan (file saja, BUKAN kolom tabel scores) — agregasi
    // kumulatif HARUS memakai jumlah ini, bukan rata-rata harian.
    sum_brier: round6(acc.sum_brier),
    brier_count: acc.count,
    dead_correct: acc.dead_correct,
    dead_total: acc.dead_total,
    correct_count: acc.correct,
  }));

  return { models, excludedUnknown, excludedNoOutcome };
}

// ---------------------------------------------------------------------------
// Leaderboard kumulatif (C5) — dari semua data/scores-*.json
// ---------------------------------------------------------------------------
function loadAllDailyScores(dataDir) {
  const days = [];
  if (!fs.existsSync(dataDir)) return days;
  for (const file of fs.readdirSync(dataDir)) {
    const m = /^scores-(\d{4}-\d{2}-\d{2})\.json$/.exec(file);
    if (!m) continue;
    try {
      const json = JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
      if (Array.isArray(json.models)) days.push({ day: m[1], models: json.models });
    } catch (err) {
      console.error(`Peringatan: abaikan ${file} (JSON rusak: ${err.message})`);
    }
  }
  return days.sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** Hari challenge yang sudah ada tokennya tapi belum terevaluasi. */
function findNextChallengeDay(dataDir, scoredDays) {
  const tokenDays = [];
  if (fs.existsSync(dataDir)) {
    for (const file of fs.readdirSync(dataDir)) {
      const m = /^tokens-(\d{4}-\d{2}-\d{2})\.json$/.exec(file);
      if (m) tokenDays.push(m[1]);
    }
  }
  const pending = tokenDays
    .filter((d) => !scoredDays.has(d))
    .sort();
  return pending.length > 0 ? pending[pending.length - 1] : null;
}

function buildLeaderboard(dailyScores, nextChallengeDay, modelDisplay) {
  const perModel = new Map();
  const scoredDays = new Set();

  for (const { day, models } of dailyScores) {
    if (models.length === 0) continue;
    scoredDays.add(day);
    for (const s of models) {
      if (!perModel.has(s.model_id)) {
        perModel.set(s.model_id, {
          days_played: 0, predictions_total: 0,
          sum_brier: 0, count: 0,
          dead_correct: 0, dead_total: 0, correct: 0,
        });
      }
      const acc = perModel.get(s.model_id);
      acc.days_played += 1;
      acc.predictions_total += s.predictions_count;
      // Agregasi dari jumlah individual — JANGAN rata-rata dari mean harian.
      acc.sum_brier += s.sum_brier != null ? s.sum_brier : s.mean_brier * s.predictions_count;
      acc.count += s.brier_count != null ? s.brier_count : s.predictions_count;
      acc.dead_correct += s.dead_correct || 0;
      acc.dead_total += s.dead_total || 0;
      acc.correct += s.correct_count || 0;
    }
  }

  const models = [...perModel.entries()].map(([modelId, acc]) => ({
    model_id: modelId,
    model_display: modelDisplay[modelId] || ROSTER_DISPLAY[modelId] || modelId,
    days_played: acc.days_played,
    predictions_total: acc.predictions_total,
    mean_brier: round6(acc.sum_brier / acc.count),
    rug_avoidance: acc.dead_total > 0 ? round6(acc.dead_correct / acc.dead_total) : null,
    accuracy: round6(acc.correct / acc.predictions_total),
  }));

  // Urut C5: mean_brier naik, rug_avoidance turun, accuracy turun,
  // predictions_total turun. null rug_avoidance = paling bawah.
  models.sort((a, b) => {
    if (a.mean_brier !== b.mean_brier) return a.mean_brier - b.mean_brier;
    const ra = a.rug_avoidance === null ? -1 : a.rug_avoidance;
    const rb = b.rug_avoidance === null ? -1 : b.rug_avoidance;
    if (ra !== rb) return rb - ra;
    if (a.accuracy !== b.accuracy) return b.accuracy - a.accuracy;
    return b.predictions_total - a.predictions_total;
  });

  return {
    cycles_evaluated: scoredDays.size,
    next_challenge_day: nextChallengeDay,
    models,
    updated_at: nowWibIso(),
  };
}

// ---------------------------------------------------------------------------
// Simpan ke Supabase (opsional)
// ---------------------------------------------------------------------------
async function upsertScoresToSupabase(sb, day, models) {
  const rows = models.map((m) => ({
    day,
    model_id: m.model_id,
    predictions_count: m.predictions_count,
    mean_brier: m.mean_brier,
    rug_avoidance: m.rug_avoidance,
    accuracy: m.accuracy,
  }));
  const endpoint = `${sb.url.replace(/\/$/, '')}/rest/v1/scores?on_conflict=day,model_id`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: sb.serviceKey,
      Authorization: `Bearer ${sb.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Upsert Supabase gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  console.log(`Upsert Supabase OK: ${rows.length} baris ke tabel scores.`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const day = args.day || yesterdayWib();
  const outPath = args.out || path.join(args.dataDir, `scores-${day}.json`);
  const computedAt = nowWibIso();
  const sb = supabaseEnv();

  let predictionRows;
  let outcomeMap;
  let modelDisplay = {};
  let source;

  if (args.fixtureDir) {
    const predFile = path.join(args.fixtureDir, `predictions-${day}.json`);
    const outcFile = path.join(args.fixtureDir, `outcomes-${day}.json`);
    predictionRows = normalizePredictions(readJsonFile(predFile, 'prediksi'), predFile);
    outcomeMap = normalizeOutcomes(readJsonFile(outcFile, 'outcome'), outcFile);
    source = `fixture-dir ${args.fixtureDir}`;
    console.log(`Mode fixture-dir: ${predictionRows.length} prediksi, ${outcomeMap.size} outcome hari ${day}`);
  } else if (sb) {
    const preds = await supabaseGet(sb, 'predictions',
      `day=eq.${day}&select=model_id,token_mint,confidence&order=model_id,token_mint`);
    const outcomes = await supabaseGet(sb, 'outcomes',
      `day=eq.${day}&select=token_mint,alive`);
    const models = await supabaseGet(sb, 'models', 'select=model_id,model_display');
    for (const m of models) modelDisplay[m.model_id] = m.model_display;
    predictionRows = normalizePredictions(preds, 'Supabase predictions');
    outcomeMap = normalizeOutcomes(outcomes, 'Supabase outcomes');
    source = 'supabase';
    console.log(`Mode Supabase: ${predictionRows.length} prediksi, ${outcomeMap.size} outcome hari ${day}`);
  } else {
    const predFile = path.join(args.dataDir, `predictions-${day}.json`);
    const outcFile = path.join(args.dataDir, `outcomes-${day}.json`);
    predictionRows = normalizePredictions(readJsonFile(predFile, 'prediksi'), predFile);
    outcomeMap = normalizeOutcomes(readJsonFile(outcFile, 'outcome'), outcFile);
    source = `file lokal ${args.dataDir}`;
    console.log(`Mode file lokal: ${predictionRows.length} prediksi, ${outcomeMap.size} outcome hari ${day}`);
  }

  const { models, excludedUnknown, excludedNoOutcome } = scoreDay(predictionRows, outcomeMap);

  const result = {
    day,
    computed_at: computedAt,
    source,
    excluded_unknown: excludedUnknown,
    excluded_no_outcome: excludedNoOutcome,
    models: models.map((m) => ({ ...m, model_display: modelDisplay[m.model_id] || ROSTER_DISPLAY[m.model_id] || m.model_id })),
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n', 'utf8');

  if (models.length === 0) {
    console.log(
      `Hari ${day}: TIDAK ADA skor ditulis — semua prediksi dikeluarkan ` +
      `(unknown ${excludedUnknown}, tanpa outcome ${excludedNoOutcome}). Leaderboard tidak berubah.`
    );
  } else {
    console.log(`Hari ${day}: ${models.length} model dinilai ` +
      `(dikeluarkan: unknown ${excludedUnknown}, tanpa outcome ${excludedNoOutcome})`);
    for (const m of models) {
      console.log(
        `  - ${m.model_id} | n=${m.predictions_count} | mean_brier=${m.mean_brier} | ` +
        `rug_avoidance=${m.rug_avoidance === null ? 'null' : m.rug_avoidance} | accuracy=${m.accuracy}`
      );
    }
    // Upsert Supabase bila env tersedia (gagal upsert = error, tapi file
    // JSON lokal sudah tersimpan).
    if (sb) {
      try {
        await upsertScoresToSupabase(sb, day, models);
      } catch (err) {
        console.error(`Error: ${err.message}`);
        process.exit(1);
      }
    } else {
      console.log('SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).');
    }
  }
  console.log(`Skor harian ditulis ke: ${outPath}`);

  // Bangun ulang leaderboard kumulatif dari semua scores-*.json.
  const dailyScores = loadAllDailyScores(args.dataDir);
  const scoredDays = new Set(dailyScores.filter((d) => d.models.length > 0).map((d) => d.day));
  let nextChallengeDay = findNextChallengeDay(args.dataDir, scoredDays);
  if (sb) {
    try {
      const tokenDays = await supabaseGet(sb, 'tokens', 'select=day&order=day.desc&limit=50');
      const pending = tokenDays.map((r) => r.day).filter((d) => !scoredDays.has(d)).sort();
      if (pending.length > 0) {
        const latest = pending[pending.length - 1];
        if (!nextChallengeDay || latest > nextChallengeDay) nextChallengeDay = latest;
      }
    } catch (err) {
      console.error(`Peringatan: next_challenge_day dari Supabase gagal (${err.message}) — memakai file lokal saja.`);
    }
  }
  const leaderboard = buildLeaderboard(dailyScores, nextChallengeDay, modelDisplay);
  const lbPath = path.join(args.webDataDir, 'leaderboard.json');
  fs.mkdirSync(args.webDataDir, { recursive: true });
  fs.writeFileSync(lbPath, JSON.stringify(leaderboard, null, 2) + '\n', 'utf8');
  console.log(
    `Leaderboard: ${leaderboard.cycles_evaluated} siklus terevaluasi, ` +
    `${leaderboard.models.length} model, next_challenge_day=${leaderboard.next_challenge_day} -> ${lbPath}`
  );
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
