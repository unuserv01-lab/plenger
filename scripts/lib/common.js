#!/usr/bin/env node
/**
 * lib/common.js — Plenger: helper bersama semua script (H2/H3).
 *
 * Canonical JSON + SHA-256 HARUS identik di run-models.js, commit-solana.js,
 * dan siapa pun yang memverifikasi (kontrak C3 v1.0.0, BEKU):
 *   - Objek submisi yang di-hash: {season, day, model_id, predictions[],
 *     submitted_at} — predictions diurutkan token_mint ascending, tiap
 *     prediksi HANYA berisi {token_mint, pool_address, alive, confidence}.
 *   - rationale_short TIDAK masuk hash (C3 hanya menyebut 4 field di atas;
 *     rationale adalah tampilan saja). model_display/model_kind juga TIDAK
 *     masuk hash. submitted_at adalah waktu runner mengirim (ditulis ISO
 *     +07:00 oleh run-models.js) — TAPI sebelum hashing ia dinormalisasi
 *     ke UTC format +00:00 (lihat normalizeSubmittedAt): PostgREST
 *     mengembalikan timestamptz sebagai UTC, dan tanpa normalisasi string
 *     yang berbeda untuk instan yang sama menghasilkan hash yang berbeda
 *     (bug gladi bersih 10 Des 2026: hash memo on-chain != submission_hash
 *     di file). submitted_at TETAP masuk hash (kontrak C3 §1) — yang
 *     dikanonisasi hanya representasi stringnya.
 *   - Serialisasi: key diurutkan alfabetis rekursif, tanpa spasi/newline
 *     (canonical JSON, RFC 8785-style). Hash: SHA-256 hex lowercase.
 *
 * JANGAN ubah fungsi ini tanpa re-freeze C3 — hash lama tidak akan cocok.
 */

'use strict';

const crypto = require('node:crypto');

const WIB_OFFSET_MINUTES = 7 * 60; // WIB = UTC+7

/** Hari ini dalam WIB, format YYYY-MM-DD. */
function todayWib() {
  const wib = new Date(Date.now() + WIB_OFFSET_MINUTES * 60 * 1000);
  return wib.toISOString().slice(0, 10);
}

/**
 * Hari challenge terbaru yang sudah lewat T+24 (09:00 WIB hari D+1), untuk
 * default evaluate/score. Tahan cron GitHub yang telat melewati tengah
 * malam: run yang baru jalan 01:00 WIB tetap menilai hari yang benar.
 */
function latestEvaluableDay(nowMs = Date.now()) {
  // 09:00 WIB = 02:00 UTC: geser 2 jam, lalu ambil tanggal "kemarin".
  return new Date(nowMs - (2 + 24) * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Jendela challenge C1 untuk hari D: [D-1 09:00 WIB, D 09:00 WIB).
 * 09:00 WIB = 02:00 UTC.
 */
function challengeWindow(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`Format hari tidak valid: "${day}" (pakai YYYY-MM-DD)`);
  const [, y, mo, d] = m.map(Number);
  return {
    start: new Date(Date.UTC(y, mo - 1, d - 1, 2, 0, 0)),
    end: new Date(Date.UTC(y, mo - 1, d, 2, 0, 0)),
  };
}

/** Waktu sekarang ISO dengan offset WIB (+07:00). */
function nowWibIso() {
  const wib = new Date(Date.now() + WIB_OFFSET_MINUTES * 60 * 1000);
  return wib.toISOString().replace('Z', '+07:00');
}

/**
 * Canonical JSON: key objek diurutkan alfabetis secara rekursif,
 * array mempertahankan urutan, tanpa spasi/newline.
 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return (
    '{' +
    keys
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k]))
      .join(',') +
    '}'
  );
}

/** SHA-256 hex lowercase dari string UTF-8. */
function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

/**
 * Normalisasi submitted_at ke satu representasi kanonis (UTC, format
 * +00:00) sebelum hashing. `new Date()` mem-parse ISO dengan offset
 * apa pun (+07:00, +00:00, Z) ke instan yang sama; toISOString()
 * menulisnya kembali sebagai UTC. Tanpa ini, string yang berbeda untuk
 * instan yang sama menghasilkan hash yang berbeda (bug gladi bersih
 * 10 Des 2026). Nilai tak dikenal/kosong dikembalikan apa adanya.
 */
function normalizeSubmittedAt(value) {
  if (typeof value !== 'string' || value === '') return value;
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return value;
  return d.toISOString().replace('Z', '+00:00');
}

/**
 * Objek submisi yang di-hash (C3): hanya field yang tercantum di kontrak.
 * @param {object} submission — objek C2 lengkap (boleh berisi field lain)
 * @returns {object} objek hashable
 */
function canonicalSubmission(submission) {
  const predictions = (submission.predictions || [])
    .map((p) => ({
      token_mint: p.token_mint,
      pool_address: p.pool_address,
      alive: p.alive,
      confidence: p.confidence,
    }))
    .sort((a, b) => (a.token_mint < b.token_mint ? -1 : a.token_mint > b.token_mint ? 1 : 0));
  return {
    season: submission.season,
    day: submission.day,
    model_id: submission.model_id,
    predictions,
    submitted_at: normalizeSubmittedAt(submission.submitted_at),
  };
}

/** SHA-256 hash dari satu submisi C2 (sesuai C3). */
function submissionHash(submission) {
  return sha256Hex(canonicalJson(canonicalSubmission(submission)));
}

/** Memo devnet untuk satu submisi (C3): PLENGER:S0:<day>:<model>:<hash>. */
function memoText(day, modelId, hash) {
  return `PLENGER:S0:${day}:${modelId}:${hash}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  WIB_OFFSET_MINUTES,
  todayWib,
  latestEvaluableDay,
  challengeWindow,
  nowWibIso,
  canonicalJson,
  sha256Hex,
  normalizeSubmittedAt,
  canonicalSubmission,
  submissionHash,
  memoText,
  sleep,
};
