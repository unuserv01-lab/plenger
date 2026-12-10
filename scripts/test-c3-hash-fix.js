#!/usr/bin/env node
/**
 * test-c3-hash-fix.js — Uji regresi perbaikan bug C3 gladi bersih 10 Des 2026.
 *
 * Bug: hash memo on-chain != submission_hash di file prediksi, dan file
 * prediksi di main tetap commitment_tx/hash null setelah commit CONFIRMED.
 *
 * Akar masalah (terbukti di sini dengan data ASLI gladi bersih):
 *   1. run-models.js menulis submitted_at ISO +07:00 (WIB); PostgREST
 *      mengembalikan timestamptz sebagai UTC +00:00. String berbeda
 *      untuk instan yang sama -> submissionHash() berbeda.
 *   2. commit-solana.js hanya backfill file lokal bila submission._file
 *      ada — bila sumbernya Supabase, backfill dilewati total.
 *
 * Perbaikan yang diuji:
 *   1. canonicalSubmission() menormalisasi submitted_at ke UTC +00:00
 *      sebelum hashing (scripts/lib/common.js) — submitted_at TETAP
 *      masuk hash (kontrak C3 §1), hanya representasinya dikanonisasi.
 *   2. updateLocalPredictionFiles() memperbarui file per-model +
 *      gabungan lokal apa pun sumber prediksinya (scripts/commit-solana.js).
 *
 * Jalankan: node scripts/test-c3-hash-fix.js (exit 0 = semua lolos).
 * Data fixture = submisi ASLI gladi bersih 10 Des 2026 dari main
 * (data/predictions-2026-12-10-*.json) + hash memo on-chain yang
 * terverifikasi via RPC devnet.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  submissionHash,
  canonicalJson,
  sha256Hex,
  normalizeSubmittedAt,
} = require('./lib/common');
const { updateLocalPredictionFiles } = require('./commit-solana');

// --- Data ASLI gladi bersih 10 Des 2026 (dari main) ----------------------
const TOKENS = [
  {
    token_mint: 'FhaTiSJufDgVXb9r7E3Vi3cdUdSEQP3FhjMdXtb93XA',
    pool_address: 'D1JF42rGFCQQJ5J1gqDCViqSzfuuhySFAemJ84yeSUCj',
    alive: true,
    confidence: 0.68,
  },
  {
    token_mint: '4eLWGnxWosGAKhnB6jGHpBStJMTq3YktL5z9hGPUKJ1u',
    pool_address: '7EWDpxomjo52sezhevxemKQkLPbU5RiZP9aUxVyXHm5J',
    alive: true,
    confidence: 0.56,
  },
  {
    token_mint: 'DYMub9JqsUoELY1J1RbKdouyyJ6z1CtqRxBLuFxdpump',
    pool_address: 'CwwvsfwDiDHDnbYC4SeUfX7vt41pqbppceUjUhyqsChb',
    alive: false,
    confidence: 0.35,
  },
];

const GEMINI = {
  season: 0,
  day: '2026-12-10',
  model_id: 'gemini-3.8-flash',
  predictions: TOKENS,
  submitted_at: '2026-12-10T10:32:04.729+07:00', // seperti ditulis run-models.js
};
const GEMINI_ONCHAIN = '0abbac7f0ebc3b24fe39e6556d706ed9476a322c11232504afe4b91a8f93d5fe';
const GEMINI_FILE_DRIFTED = '8abb7fb4631aaa3506ceeea220437240180c0b5a38d4d9d78ccda5462004dee6';

const FLINT = {
  season: 0,
  day: '2026-12-10',
  model_id: 'recursive/flint-v1.1:free',
  predictions: TOKENS.map((p, i) => ({ ...p, alive: true, confidence: [0.95, 0.85, 0.75][i] })),
  submitted_at: '2026-12-10T10:34:23.972+07:00',
};
const FLINT_ONCHAIN = 'dbe44e5df35666141b4577c3e3e1c235f346b9e2b3ef30fd1b1ae9a9a81de25e';
const FLINT_FILE_DRIFTED = 'c64a2024fedc52fac8312e714435a5e3ec8f4effcd5380dcb7a531d060841f5c';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  OK: ${name}`);
}

// --- 1. Normalisasi submitted_at ------------------------------------------
check('normalizeSubmittedAt WIB -> UTC +00:00', () => {
  assert.equal(
    normalizeSubmittedAt('2026-12-10T10:32:04.729+07:00'),
    '2026-12-10T03:32:04.729+00:00'
  );
  assert.equal(
    normalizeSubmittedAt('2026-12-10T03:32:04.729+00:00'),
    '2026-12-10T03:32:04.729+00:00'
  );
  assert.equal(
    normalizeSubmittedAt('2026-12-10T03:32:04.729Z'),
    '2026-12-10T03:32:04.729+00:00'
  );
  assert.equal(normalizeSubmittedAt(null), null);
  assert.equal(normalizeSubmittedAt('bukan-tanggal'), 'bukan-tanggal');
});

// --- 2. Hash identik dari sumber mana pun + sama dengan on-chain ----------
for (const [label, sub, onchain] of [
  ['Gemini', GEMINI, GEMINI_ONCHAIN],
  ['Flint', FLINT, FLINT_ONCHAIN],
]) {
  check(`submissionHash ${label} identik WIB/UTC/Z dan = hash on-chain`, () => {
    // Bentuk UTC seperti yang dikembalikan PostgREST dari Supabase.
    const utcPlus = new Date(sub.submitted_at).toISOString().replace('Z', '+00:00');
    const z = new Date(sub.submitted_at).toISOString();
    assert.equal(submissionHash(sub), onchain); // sumber file lokal (WIB)
    assert.equal(submissionHash({ ...sub, submitted_at: utcPlus }), onchain); // sumber Supabase
    assert.equal(submissionHash({ ...sub, submitted_at: z }), onchain);
  });
}

// --- 3. Bukti drift perilaku LAMA (tanpa normalisasi) ----------------------
check('perilaku lama (tanpa normalisasi) menghasilkan hash drifted di file', () => {
  // Hash dari canonical JSON mentah dengan string WIB apa adanya —
  // persis yang dihitung kode sebelum perbaikan.
  const rawOld = (sub) =>
    sha256Hex(
      canonicalJson({
        season: sub.season,
        day: sub.day,
        model_id: sub.model_id,
        predictions: [...sub.predictions]
          .map((p) => ({
            token_mint: p.token_mint,
            pool_address: p.pool_address,
            alive: p.alive,
            confidence: p.confidence,
          }))
          .sort((a, b) => (a.token_mint < b.token_mint ? -1 : 1)),
        submitted_at: sub.submitted_at,
      })
    );
  assert.equal(rawOld(GEMINI), GEMINI_FILE_DRIFTED);
  assert.equal(rawOld(FLINT), FLINT_FILE_DRIFTED);
  assert.notEqual(GEMINI_FILE_DRIFTED, GEMINI_ONCHAIN);
  assert.notEqual(FLINT_FILE_DRIFTED, FLINT_ONCHAIN);
});

// --- 4. Backfill file lokal (simulasi sumber Supabase: tanpa _file) --------
check('backfill memperbarui file per-model + gabungan, model lain utuh', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plenger-c3-test-'));
  try {
    const perModel = (modelId) => ({
      season: 0,
      day: '2026-12-10',
      model_id: modelId,
      predictions: TOKENS,
      submitted_at: '2026-12-10T10:32:04.729+07:00',
      commitment_tx: null,
      commitment_hash: null,
    });
    fs.writeFileSync(
      path.join(dir, 'predictions-2026-12-10-gemini-3.8-flash.json'),
      JSON.stringify(perModel('gemini-3.8-flash'), null, 2)
    );
    fs.writeFileSync(
      path.join(dir, 'predictions-2026-12-10-recursive-flint-v1.1-free.json'),
      JSON.stringify(perModel('recursive/flint-v1.1:free'), null, 2)
    );
    fs.writeFileSync(
      path.join(dir, 'predictions-2026-12-10.json'),
      JSON.stringify(
        {
          day: '2026-12-10',
          season: 0,
          models: [
            { model_id: 'gemini-3.8-flash', commitment_tx: null, commitment_hash: null },
            { model_id: 'recursive/flint-v1.1:free', commitment_tx: null, commitment_hash: null },
          ],
        },
        null,
        2
      )
    );
    updateLocalPredictionFiles('2026-12-10', 'gemini-3.8-flash', 'TX_GEMINI', GEMINI_ONCHAIN, dir);

    const geminiFile = JSON.parse(
      fs.readFileSync(path.join(dir, 'predictions-2026-12-10-gemini-3.8-flash.json'), 'utf8')
    );
    assert.equal(geminiFile.commitment_tx, 'TX_GEMINI');
    assert.equal(geminiFile.commitment_hash, GEMINI_ONCHAIN);
    const flintFile = JSON.parse(
      fs.readFileSync(path.join(dir, 'predictions-2026-12-10-recursive-flint-v1.1-free.json'), 'utf8')
    );
    assert.equal(flintFile.commitment_tx, null); // model lain tidak tersentuh
    assert.equal(flintFile.commitment_hash, null);
    const combined = JSON.parse(fs.readFileSync(path.join(dir, 'predictions-2026-12-10.json'), 'utf8'));
    const entry = combined.models.find((m) => m.model_id === 'gemini-3.8-flash');
    assert.equal(entry.commitment_tx, 'TX_GEMINI');
    assert.equal(entry.commitment_hash, GEMINI_ONCHAIN);
    const other = combined.models.find((m) => m.model_id === 'recursive/flint-v1.1:free');
    assert.equal(other.commitment_tx, null);

    // Kasus gagal (tx null, hash tetap tercatat — C3).
    updateLocalPredictionFiles('2026-12-10', 'recursive/flint-v1.1:free', null, FLINT_ONCHAIN, dir);
    const flintAfter = JSON.parse(
      fs.readFileSync(path.join(dir, 'predictions-2026-12-10-recursive-flint-v1.1-free.json'), 'utf8')
    );
    assert.equal(flintAfter.commitment_tx, null);
    assert.equal(flintAfter.commitment_hash, FLINT_ONCHAIN);

    // File tidak ada -> tidak melempar.
    updateLocalPredictionFiles('2026-12-11', 'gemini-3.8-flash', 'TX', 'HASH', dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\nSemua ${passed} uji lolos.`);
