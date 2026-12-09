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
 *     masuk hash. submitted_at adalah waktu runner mengirim (ISO +07:00).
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
    submitted_at: submission.submitted_at,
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
  challengeWindow,
  nowWibIso,
  canonicalJson,
  sha256Hex,
  canonicalSubmission,
  submissionHash,
  memoText,
  sleep,
};
