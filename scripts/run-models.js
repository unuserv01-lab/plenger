#!/usr/bin/env node
/**
 * run-models.js — Plenger Hari 2 (kontrak C2 v1.0.0 + C3 v1.0.0, BEKU)
 *
 * Menjalankan prediksi model roster Season 0 untuk hari D: menyusun prompt
 * dari template beku (docs/prompts/run-models-prompt.md) + data token
 * CoinGecko hari itu, memanggil API model, memvalidasi jawaban secara ketat,
 * lalu menyimpan satu submisi per model.
 *
 * Roster (docs/roster-season0.md; perubahan 13 Des 2026 dicatat di sana):
 *   - gemini-3.8-flash            (Gemini API, timeout 180 dtk)
 *   - google/gemma-4-31b-it:free  (model sama, kini via Gemini API sebagai
 *                                  gemma-4-31b-it — OpenRouter 429 berulang;
 *                                  timeout 300 dtk)
 *   - recursive/flint-v1.1:free  (OpenRouter, batch 5 token/panggilan,
 *                                  reasoning effort rendah, timeout 600 dtk)
 *   - liquidity-rule-v1           (model kontrol aturan likuiditas, tanpa API;
 *                                  ditambah 13 Des 2026 sebelum token 14 Des)
 *
 * Model yang gagal = gagal hari itu
 * (log jelas, lanjut ke model lain). Bila SEMUA model gagal: exit 1.
 *
 * Deadline C2: submisi setelah 12:00 WIB hari D ditolak (kecuali --allow-late,
 * hanya untuk testing). commitment_tx / commitment_hash diisi null dulu —
 * diisi scripts/commit-solana.js. Hash submisi (C3) dihitung via
 * lib/common.js dan dicatat di field `submission_hash` pada file JSON.
 *
 * Sumber token (berurutan):
 *   1. --fixture-tokens <path> (JSON token lokal, tanpa Supabase)
 *   2. Supabase REST tabel `tokens` (bila SUPABASE_URL + SUPABASE_SERVICE_KEY ada)
 *   3. data/tokens-<day>.json (file lokal hasil fetch-tokens.js)
 *   Error bila ketiganya tidak ada / kosong.
 *
 * Env vars (server-side saja, JANGAN pernah di-log nilainya):
 *   GEMINI_API_KEY, OPENROUTER_API_KEY
 *   SUPABASE_URL + SUPABASE_SERVICE_KEY — opsional; bila ada, prediksi
 *     di-upsert ke tabel `predictions` (satu baris per token, C2/schema.md);
 *     bila tidak ada, hanya file JSON lokal yang ditulis.
 *
 * Penggunaan:
 *   node scripts/run-models.js [--day YYYY-MM-DD] [--fixture-tokens <path>]
 *     [--responses-dir <dir>] [--out <path>] [--allow-late]
 *
 *   --responses-dir  Pakai balasan model yang sudah ditangkap (file
 *     <model-sanitized>.json berisi {"raw": "..."} atau teks mentah),
 *     tanpa panggilan API live — untuk dry-run / testing.
 *
 * Node.js >= 20, plain JavaScript, hanya fetch bawaan Node.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  todayWib,
  nowWibIso,
  submissionHash,
  sleep,
} = require('./lib/common');

const PROMPT_PATH = path.join(__dirname, '..', 'docs', 'prompts', 'run-models-prompt.md');
const DATA_DIR = path.join(__dirname, '..', 'data');

// Roster Season 0 (BEKU — docs/roster-season0.md).
const ROSTER = [
  {
    model_id: 'gemini-3.8-flash',
    model_display: 'Gemini 3.8 Flash',
    model_kind: 'llm',
    provider: 'gemini',
    timeout_ms: 180_000,
  },
  {
    // model_id dipertahankan dari roster awal supaya riwayat tetap satu
    // identitas; yang berubah hanya jalurnya (OpenRouter -> Gemini API,
    // 13 Des 2026, karena OpenRouter membalas HTTP 429 berulang).
    model_id: 'google/gemma-4-31b-it:free',
    api_model_id: 'gemma-4-31b-it',
    model_display: 'Gemma 4 31B IT',
    model_kind: 'llm',
    provider: 'gemini',
    timeout_ms: 300_000,
  },
  {
    model_id: 'recursive/flint-v1.1:free',
    model_display: 'Flint v1.1',
    model_kind: 'llm',
    provider: 'openrouter',
    timeout_ms: 600_000,
    batch_size: 5,
    reasoning_effort: 'low',
  },
  {
    // Model kontrol (13 Des 2026, sebelum token 14 Des tiba): aturan
    // likuiditas tetap, bukan LLM. Pembanding jujur — apakah LLM bisa
    // mengalahkan aturan sederhana? Ambang dikunci di rulePredictions().
    model_id: 'liquidity-rule-v1',
    model_display: 'Liquidity Rule (control)',
    model_kind: 'rule',
    provider: 'rule',
    timeout_ms: 0,
  },
];

const MAX_RETRIES = 2; // total percobaan = 1 + 2 retry
const RETRY_DELAYS_MS = [5000, 15000];
const DEADLINE_HOUR_WIB = 12; // C2: prediksi ditutup 12:00 WIB hari D
const RATIONALE_MAX = 140;

// ---------------------------------------------------------------------------
// Argumen CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { day: null, fixtureTokens: null, responsesDir: null, out: null, allowLate: false, only: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--day' && argv[i + 1]) args.day = argv[++i];
    else if (a === '--fixture-tokens' && argv[i + 1]) args.fixtureTokens = argv[++i];
    else if (a === '--responses-dir' && argv[i + 1]) args.responsesDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--allow-late') args.allowLate = true;
    else if (a === '--only' && argv[i + 1]) args.only = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Penggunaan: node scripts/run-models.js [--day YYYY-MM-DD] [--fixture-tokens <path>] [--responses-dir <dir>] [--out <path>] [--allow-late]\n' +
        '  --day            Hari challenge (default: hari ini WIB)\n' +
        '  --fixture-tokens Pakai JSON token lokal, tanpa Supabase\n' +
        '  --responses-dir  Pakai balasan model yang sudah ditangkap, tanpa panggilan API live\n' +
        '  --out            Path file JSON hasil (default: data/predictions-<day>-<model>.json per model)\n' +
        '                   Bila --out dipakai dengan beberapa model, dipakai sebagai direktori tujuan.\n' +
        '  --allow-late     Hanya untuk testing: izinkan jalan setelah 12:00 WIB hari D (C2)\n' +
        '  --only           Hanya jalankan model_id ini (testing/perbaikan)'
      );
      process.exit(0);
    } else {
      console.error(`Argumen tidak dikenal: ${a}`);
      process.exit(2);
    }
  }
  return args;
}

/** Nama file yang aman untuk model_id (dipakai di nama file + --responses-dir). */
function modelFileSlug(modelId) {
  return modelId.replace(/[^A-Za-z0-9._-]+/g, '-');
}

/** Deadline C2: 12:00 WIB hari D = 05:00 UTC hari D. */
function deadlineUtc(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`Format --day tidak valid: "${day}" (pakai YYYY-MM-DD)`);
  const [, y, mo, d] = m.map(Number);
  return new Date(Date.UTC(y, mo - 1, d, DEADLINE_HOUR_WIB - 7, 0, 0));
}

// ---------------------------------------------------------------------------
// Muat token hari itu
// ---------------------------------------------------------------------------
function tokensFromJson(json, sourceLabel) {
  const list = Array.isArray(json) ? json : json.tokens;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(`Tidak ada token di ${sourceLabel}`);
  }
  return list;
}

async function loadTokensFromSupabase(day) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null; // pemanggil jatuh ke file lokal
  const endpoint =
    `${url.replace(/\/$/, '')}/rest/v1/tokens` +
    `?day=eq.${day}&select=token_mint,pool_address,symbol,name,pool_created_at,` +
    `liquidity_usd_open,price_usd_open,fdv_usd_open,volume_24h_open,` +
    `mint_authority,freeze_authority,gt_score&order=liquidity_usd_open.desc`;
  const res = await fetch(endpoint, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Baca Supabase tabel tokens gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return [];
  return rows;
}

async function loadTokens(args, day) {
  if (args.fixtureTokens) {
    const json = JSON.parse(fs.readFileSync(args.fixtureTokens, 'utf8'));
    const tokens = tokensFromJson(json, args.fixtureTokens);
    console.log(`Token dari fixture: ${tokens.length} token (${args.fixtureTokens})`);
    return tokens;
  }
  // Supabase dulu bila env ada; bila gagal baca, jatuh ke file lokal.
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    try {
      const rows = await loadTokensFromSupabase(day);
      if (rows && rows.length > 0) {
        console.log(`Token dari Supabase: ${rows.length} token (hari ${day})`);
        return rows;
      }
      console.log('Supabase tabel tokens kosong untuk hari ini — jatuh ke file lokal.');
    } catch (err) {
      console.error(`Peringatan: ${err.message} — jatuh ke file lokal.`);
    }
  } else {
    console.log('SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — baca token dari file lokal.');
  }
  const localPath = path.join(DATA_DIR, `tokens-${day}.json`);
  if (!fs.existsSync(localPath)) {
    throw new Error(
      `Token hari ${day} tidak ditemukan: Supabase tidak tersedia/kosong dan file ${localPath} tidak ada. ` +
      `Jalankan dulu: node scripts/fetch-tokens.js --day ${day}`
    );
  }
  const json = JSON.parse(fs.readFileSync(localPath, 'utf8'));
  const tokens = tokensFromJson(json, localPath);
  console.log(`Token dari file lokal: ${tokens.length} token (${localPath})`);
  return tokens;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------
function fmtNum(v) {
  if (v === null || v === undefined || v === '') return 'n/a';
  const n = Number(v);
  if (!Number.isFinite(n)) return 'n/a';
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

function poolAgeHours(poolCreatedAt, nowMs) {
  const t = new Date(poolCreatedAt).getTime();
  if (!Number.isFinite(t)) return 'n/a';
  return Math.max(0, (nowMs - t) / 3_600_000).toFixed(1);
}

function buildPrompt(template, day, tokens) {
  const nowMs = Date.now();
  const rows = tokens.map((t, i) => {
    const cells = [
      String(i + 1),
      t.symbol || t.name || '(tanpa nama)',
      t.token_mint || '',
      t.pool_address || '',
      fmtNum(t.liquidity_usd_open),
      fmtNum(t.price_usd_open),
      poolAgeHours(t.pool_created_at, nowMs),
      fmtNum(t.volume_24h_open),
    ];
    return `| ${cells.join(' | ')} |`;
  });
  const filled = template
    .replaceAll('{{DAY}}', day)
    .replaceAll('{{TOKEN_COUNT}}', String(tokens.length))
    .replaceAll('{{TOKEN_TABLE}}', rows.join('\n'));
  // Kirim HANYA bagian "## Prompt" ke model — header file (status BEKU,
  // tabel placeholder) adalah dokumentasi untuk manusia, bukan instruksi.
  const marker = '## Prompt';
  const idx = filled.indexOf(marker);
  return idx === -1 ? filled : filled.slice(idx);
}

// ---------------------------------------------------------------------------
// Panggilan API model (dengan retry + timeout; JANGAN PERNAH log kunci)
// ---------------------------------------------------------------------------
async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(prompt, model) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY tidak diset');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.api_model_id || model.model_id}:generateContent`;
  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json' },
  });
  let lastError = null;
  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    try {
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body,
      }, model.timeout_ms);
      if (res.status === 429 || res.status >= 500) {
        throw Object.assign(new Error(`Gemini HTTP ${res.status} ${res.statusText}`), { retryable: true });
      }
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status} ${res.statusText}`);
      const json = await res.json();
      // Gemma via Gemini API menyertakan part `thought: true` (penalaran
      // internal) sebelum jawaban; hanya part non-thought yang jawaban.
      const text = json.candidates?.[0]?.content?.parts
        ?.filter((part) => !part.thought)
        .map((part) => part.text || '').join('') || '';
      if (!text) throw new Error('Gemini mengembalikan balasan kosong (tanpa teks)');
      return text;
    } catch (err) {
      lastError = err;
      const retryable = err.retryable === true || err.name === 'AbortError' || err instanceof TypeError;
      if (retryable && attempt <= MAX_RETRIES) {
        const delay = RETRY_DELAYS_MS[attempt - 1];
        console.error(`  [${model.model_id}] percobaan ${attempt} gagal (${err.message}); retry ${attempt}/${MAX_RETRIES} setelah ${delay} ms ...`);
        await sleep(delay);
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

async function callOpenRouter(prompt, model) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY tidak diset');
  const url = 'https://openrouter.ai/api/v1/chat/completions';
  const body = JSON.stringify({
    model: model.model_id,
    messages: [{ role: 'user', content: prompt }],
    // Batas output besar: model reasoning (mis. Flint) bisa menghabiskan
    // ~5.000 token untuk reasoning sebelum menulis jawaban — max_tokens
    // 1.000 dan 4.000 DUA-DUANYA gagal dengan content null (finish_reason
    // "length"; verifikasi live 9 Des 2026); 8.000 berhasil (5.010 token
    // reasoning + jawaban JSON). 8000 aman untuk JSON prediksi <= 20 token.
    max_tokens: 8000,
    // Flint: reasoning effort rendah + reasoning tidak dikembalikan,
    // supaya token output tidak habis untuk penalaran (balasan kosong
    // 13 Des 2026). Hanya dikirim bila roster memintanya.
    ...(model.reasoning_effort
      ? { reasoning: { effort: model.reasoning_effort, exclude: true } }
      : {}),
  });
  let lastError = null;
  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    try {
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body,
      }, model.timeout_ms);
      if (res.status === 429 || res.status >= 500) {
        throw Object.assign(new Error(`OpenRouter HTTP ${res.status} ${res.statusText}`), { retryable: true });
      }
      if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status} ${res.statusText}`);
      const json = await res.json();
      const text = json.choices?.[0]?.message?.content || '';
      if (!text) throw new Error('OpenRouter mengembalikan balasan kosong (tanpa content)');
      return text;
    } catch (err) {
      lastError = err;
      const retryable = err.retryable === true || err.name === 'AbortError' || err instanceof TypeError;
      if (retryable && attempt <= MAX_RETRIES) {
        const delay = RETRY_DELAYS_MS[attempt - 1];
        console.error(`  [${model.model_id}] percobaan ${attempt} gagal (${err.message}); retry ${attempt}/${MAX_RETRIES} setelah ${delay} ms ...`);
        await sleep(delay);
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

/**
 * Model kontrol aturan likuiditas (dikunci 13 Des 2026, sebelum token
 * 14 Des): P(alive) hanya dari likuiditas pembuka.
 *   >= $50.000        -> 0.85 (alive)
 *   $15.000–$49.999   -> 0.65 (alive)
 *   <  $15.000        -> 0.35 (dead)
 */
function rulePredictions(tokens) {
  return tokens.map((t) => {
    const liq = Number(t.liquidity_usd_open);
    const confidence = !Number.isFinite(liq) || liq < 15_000 ? 0.35 : liq >= 50_000 ? 0.85 : 0.65;
    return {
      token_mint: t.token_mint,
      pool_address: t.pool_address,
      alive: confidence >= 0.5,
      confidence,
      rationale_short: `Rule: opening liquidity $${Number.isFinite(liq) ? Math.round(liq) : 'n/a'} -> P(alive)=${confidence.toFixed(2)}`,
    };
  });
}

async function callModel(prompt, model) {
  if (model.provider === 'gemini') return callGemini(prompt, model);
  if (model.provider === 'openrouter') return callOpenRouter(prompt, model);
  throw new Error(`Provider tidak dikenal: ${model.provider}`);
}

// ---------------------------------------------------------------------------
// Parsing + validasi ketat (C2)
// ---------------------------------------------------------------------------
function extractJson(raw) {
  let text = String(raw).trim();
  // Toleransi pagar ```json ... ```
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) text = fenced[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Balasan model bukan JSON (tidak ada objek {...})');
  }
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Validasi submisi model terhadap daftar token hari itu (C2).
 * @returns {Array} predictions yang sudah dinormalisasi (urutan daftar token)
 */
function validatePredictions(parsed, tokens) {
  if (!parsed || !Array.isArray(parsed.predictions)) {
    throw new Error('JSON model tidak berisi array `predictions`');
  }
  const list = parsed.predictions;
  if (list.length !== tokens.length) {
    throw new Error(
      `Jumlah prediksi ${list.length} != jumlah token hari itu ${tokens.length} (C2: model harus memprediksi SEMUA token)`
    );
  }
  const byMint = new Map(tokens.map((t) => [t.token_mint, t]));
  const seen = new Set();
  const normalized = [];
  for (const p of list) {
    if (typeof p !== 'object' || p === null) throw new Error('Entri prediksi bukan objek');
    if (!p.token_mint || typeof p.token_mint !== 'string') {
      throw new Error('Entri prediksi tanpa `token_mint`');
    }
    if (seen.has(p.token_mint)) throw new Error(`Token ${p.token_mint} diprediksi dua kali`);
    seen.add(p.token_mint);
    const token = byMint.get(p.token_mint);
    if (!token) throw new Error(`token_mint tidak ada di daftar hari itu: ${p.token_mint}`);
    if (p.pool_address !== token.pool_address) {
      throw new Error(`pool_address tidak cocok untuk ${p.token_mint}: "${p.pool_address}" != "${token.pool_address}"`);
    }
    if (typeof p.alive !== 'boolean') {
      throw new Error(`alive bukan boolean untuk ${p.token_mint}: ${JSON.stringify(p.alive)}`);
    }
    const conf = Number(p.confidence);
    if (!Number.isFinite(conf)) {
      throw new Error(`confidence bukan angka untuk ${p.token_mint}: ${JSON.stringify(p.confidence)}`);
    }
    if (p.alive && (conf < 0.5 || conf > 1.0)) {
      throw new Error(`confidence ${conf} di luar 0.50–1.00 untuk alive=true (${p.token_mint})`);
    }
    if (!p.alive && (conf < 0.0 || conf > 0.5)) {
      throw new Error(`confidence ${conf} di luar 0.00–0.50 untuk alive=false (${p.token_mint})`);
    }
    let rationale = null;
    if (p.rationale_short !== undefined && p.rationale_short !== null && p.rationale_short !== '') {
      if (typeof p.rationale_short !== 'string') {
        throw new Error(`rationale_short bukan string untuk ${p.token_mint}`);
      }
      if (p.rationale_short.length > RATIONALE_MAX) {
        throw new Error(`rationale_short ${p.rationale_short.length} karakter > ${RATIONALE_MAX} untuk ${p.token_mint}`);
      }
      rationale = p.rationale_short;
    }
    normalized.push({
      token_mint: p.token_mint,
      pool_address: p.pool_address,
      alive: p.alive,
      confidence: conf,
      rationale_short: rationale,
    });
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Simpan ke Supabase (opsional, via REST + service_role key)
// ---------------------------------------------------------------------------
async function upsertPredictionsToSupabase(submission, model) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) {
    console.log('  SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).');
    return false;
  }
  // Baris model harus ada dulu (predictions.model_id adalah FK ke models);
  // model kontrol baru ditambah 13 Des 2026 belum ada di seed Supabase.
  const modelRes = await fetch(`${url.replace(/\/$/, '')}/rest/v1/models?on_conflict=model_id`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify([{
      model_id: submission.model_id,
      model_display: submission.model_display,
      model_kind: submission.model_kind,
      provider: model ? model.provider : 'unknown',
      active: true,
    }]),
  });
  if (!modelRes.ok) {
    const body = await modelRes.text().catch(() => '');
    throw new Error(`Upsert Supabase tabel models gagal: HTTP ${modelRes.status} ${body.slice(0, 200)}`);
  }
  const rows = submission.predictions.map((p) => ({
    day: submission.day,
    model_id: submission.model_id,
    token_mint: p.token_mint,
    pool_address: p.pool_address,
    alive: p.alive,
    confidence: p.confidence,
    rationale_short: p.rationale_short,
    submitted_at: submission.submitted_at,
    commitment_tx: null,
    commitment_hash: null,
  }));
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/predictions?on_conflict=day,model_id,token_mint`;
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
  console.log(`  Upsert Supabase OK: ${rows.length} baris ke tabel predictions.`);
  return true;
}

// ---------------------------------------------------------------------------
// Balasan yang sudah ditangkap (--responses-dir, tanpa API live)
// ---------------------------------------------------------------------------
function readCapturedResponse(responsesDir, model) {
  const slug = modelFileSlug(model.model_id);
  const candidates = [
    path.join(responsesDir, `${slug}.json`),
    path.join(responsesDir, `${slug}.txt`),
    path.join(responsesDir, `${model.model_id}.json`),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (file.endsWith('.json')) {
      try {
        const parsed = JSON.parse(content);
        if (typeof parsed.raw === 'string') return parsed.raw;
        if (typeof parsed.text === 'string') return parsed.text;
        if (typeof parsed.content === 'string') return parsed.content;
        // File JSON yang ISINYA sudah JSON prediksi model.
        if (Array.isArray(parsed.predictions)) return content;
      } catch {
        return content; // bukan JSON wrapper — perlakukan sebagai teks mentah
      }
    }
    return content;
  }
  throw new Error(`Tidak ada balasan tertangkap untuk ${model.model_id} di ${responsesDir} (dicari: ${slug}.json/.txt)`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const day = args.day || todayWib();

  // Deadline C2 (default: tolak bila sudah lewat 12:00 WIB hari D).
  const deadline = deadlineUtc(day);
  if (!args.allowLate && Date.now() > deadline.getTime()) {
    console.error(
      `Error: sudah lewat deadline C2 (12:00 WIB hari ${day}). ` +
      `Submisi hari itu ditolak. Pakai --allow-late hanya untuk testing.`
    );
    process.exit(1);
  }
  if (args.allowLate) console.log('PERINGATAN: --allow-late aktif (hanya untuk testing) — deadline C2 dilewati.');

  // Prediksi yang sudah tersimpan tidak boleh ditimpa oleh run kedua.
  // Run ulang parsial (13 Des 2026): model yang sudah ada di file gabungan
  // dilewati persis apa adanya, hanya model roster yang belum ada yang
  // dijalankan, lalu hasilnya digabung. Tidak ada prediksi lama yang dihapus.
  const existing = path.join(DATA_DIR, `predictions-${day}.json`);
  let existingModels = [];
  if (!args.out && fs.existsSync(existing)) {
    existingModels = JSON.parse(fs.readFileSync(existing, 'utf8')).models || [];
  }
  const existingIds = new Set(existingModels.map((m) => m.model_id));
  let rosterToRun = ROSTER.filter((m) => !existingIds.has(m.model_id));
  if (args.only) {
    rosterToRun = rosterToRun.filter((m) => m.model_id === args.only);
    if (rosterToRun.length === 0) {
      console.log(`--only ${args.only}: model tidak ada di roster atau sudah ada di file hari ${day} — tidak dijalankan.`);
      return;
    }
  }
  if (existingModels.length > 0 && rosterToRun.length === 0) {
    console.log(`${existing} sudah berisi semua model roster — prediksi hari ${day} tidak dijalankan ulang.`);
    return;
  }
  if (existingModels.length > 0) {
    console.log(`Run ulang parsial hari ${day}: sudah ada ${[...existingIds].join(', ')}; menjalankan ${rosterToRun.map((m) => m.model_id).join(', ')}.`);
  }

  const tokens = await loadTokens(args, day);
  const template = fs.readFileSync(PROMPT_PATH, 'utf8');
  const prompt = buildPrompt(template, day, tokens);
  console.log(`Hari: ${day} | Token: ${tokens.length} | Model roster: ${ROSTER.length}`);
  if (args.responsesDir) console.log(`Mode --responses-dir: ${args.responsesDir} (tanpa panggilan API live)`);

  const results = [];
  const submissions = []; // submisi lengkap model yang berhasil (untuk file gabungan harian)
  for (const model of rosterToRun) {
    const slug = modelFileSlug(model.model_id);
    console.log(`\n[${model.model_id}] mulai...`);
    const startMs = Date.now();
    try {
      let predictions;
      if (model.provider === 'rule') {
        predictions = validatePredictions({ predictions: rulePredictions(tokens) }, tokens);
        console.log('  Model kontrol aturan likuiditas (tanpa panggilan API)');
      } else if (args.responsesDir) {
        const raw = readCapturedResponse(args.responsesDir, model);
        console.log(`  Balasan dibaca dari ${args.responsesDir}/${slug}.json (tanpa API live)`);
        predictions = validatePredictions(extractJson(raw), tokens);
      } else if (model.batch_size && tokens.length > model.batch_size) {
        // Flint (13 Des 2026): 5 token per panggilan supaya reasoning
        // tidak menghabiskan output; tiap batch divalidasi ketat, satu
        // batch gagal = model gagal hari itu (tanpa prediksi parsial).
        predictions = [];
        for (let i = 0; i < tokens.length; i += model.batch_size) {
          const chunk = tokens.slice(i, i + model.batch_size);
          console.log(`  Batch ${i / model.batch_size + 1}/${Math.ceil(tokens.length / model.batch_size)}: ${chunk.length} token...`);
          const raw = await callModel(buildPrompt(template, day, chunk), model);
          predictions.push(...validatePredictions(extractJson(raw), chunk));
        }
        // Urutan akhir mengikuti daftar token hari itu.
        const order = new Map(tokens.map((t, idx) => [t.token_mint, idx]));
        predictions.sort((a, b) => order.get(a.token_mint) - order.get(b.token_mint));
      } else {
        const raw = await callModel(prompt, model);
        predictions = validatePredictions(extractJson(raw), tokens);
      }
      const submittedAt = nowWibIso();
      const submission = {
        season: 0,
        day,
        model_id: model.model_id,
        model_display: model.model_display,
        model_kind: model.model_kind,
        predictions,
        submitted_at: submittedAt,
        commitment_tx: null,
        commitment_hash: null,
      };
      // Hash C3 dihitung sekarang (diisi ke commitment_hash oleh commit-solana.js).
      submission.submission_hash = submissionHash(submission);
      const outPath = args.out
        ? (fs.existsSync(args.out) && fs.statSync(args.out).isDirectory()
          ? path.join(args.out, `predictions-${day}-${slug}.json`)
          : path.join(args.out, `predictions-${day}-${slug}.json`))
        : path.join(DATA_DIR, `predictions-${day}-${slug}.json`);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(submission, null, 2) + '\n', 'utf8');

      try {
        await upsertPredictionsToSupabase(submission, model);
      } catch (err) {
        console.error(`  Error: ${err.message}`);
        process.exit(1);
      }

      const secs = ((Date.now() - startMs) / 1000).toFixed(1);
      const aliveCount = predictions.filter((p) => p.alive).length;
      console.log(`  OK: ${predictions.length} prediksi (${aliveCount} alive, ${predictions.length - aliveCount} dead) dalam ${secs} dtk`);
      console.log(`  submission_hash: ${submission.submission_hash}`);
      console.log(`  Hasil ditulis ke: ${outPath}`);
      results.push({ model_id: model.model_id, ok: true, count: predictions.length, hash: submission.submission_hash });
      submissions.push(submission);
    } catch (err) {
      console.error(`  GAGAL: ${model.model_id}: ${err.message}`);
      console.error(`  Model ${model.model_id} gagal hari ini — lanjut ke model lain.`);
      results.push({ model_id: model.model_id, ok: false, error: err.message });
    }
  }

  // File gabungan harian — dibaca score.js (mode file lokal) dan
  // build-web-data.js: {day, season, models:[{model_id, model_display,
  // predictions, commitment_tx, commitment_hash, submission_hash}]}.
  // commitment_tx/hash masih null di sini; commit-solana.js yang
  // mengisinya. submission_hash sudah terisi (hash C3).
  if (submissions.length > 0) {
    const combinedPath = args.out
      ? path.join(args.out, `predictions-${day}.json`)
      : path.join(DATA_DIR, `predictions-${day}.json`);
    const combined = {
      day,
      season: 0,
      models: [
        ...existingModels,
        ...submissions.map((s) => ({
          model_id: s.model_id,
          model_display: s.model_display,
          model_kind: s.model_kind,
          predictions: s.predictions,
          commitment_tx: s.commitment_tx,
          commitment_hash: s.commitment_hash,
          submission_hash: s.submission_hash,
        })),
      ],
    };
    fs.mkdirSync(path.dirname(combinedPath), { recursive: true });
    fs.writeFileSync(combinedPath, JSON.stringify(combined, null, 2) + '\n', 'utf8');
    console.log(`File gabungan ditulis ke: ${combinedPath}`);
  }

  const okCount = (args.only ? 0 : existingModels.length) + results.filter((r) => r.ok).length;
  const failCount = results.filter((r) => !r.ok).length;
  const rosterTotal = args.only ? 1 : ROSTER.length;
  console.log(`\nRingkasan hari ${day}: ${okCount}/${rosterTotal} model berhasil, ${failCount} gagal.`);
  for (const r of results) {
    console.log(`  - ${r.model_id}: ${r.ok ? `OK (${r.count} prediksi)` : `GAGAL (${r.error})`}`);
  }
  if (okCount === 0) {
    console.error('SEMUA model gagal — hari ini tidak ada submisi (exit 1).');
    process.exit(1);
  }
  if (failCount > 0) {
    console.log(`Hari tetap jalan dengan ${okCount} model (dicatat).`);
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
