#!/usr/bin/env node
/**
 * commit-solana.js — Plenger Hari 2 (kontrak C3 v1.0.0, BEKU)
 *
 * Meng-commit hash submisi model hari D ke Solana Devnet: satu transaksi
 * memo per model ke Memo Program, memakai @solana/web3.js.
 *
 * Memo (C3): `PLENGER:S0:<day>:<model_id>:<hash-hex>` (maks 566 byte).
 * Hash = SHA-256 canonical JSON submisi C2 (lib/common.js — JANGAN tulis
 * ulang canonicalisasi di sini). Cluster: devnet
 * (https://api.devnet.solana.com, konfirmasi 'confirmed').
 *
 * Bila transaksi gagal setelah retry 3x (jeda 30 dtk): status `failed`,
 * hash TETAP tercatat (C3) — submisi tidak diubah untuk "memperbaiki" commit.
 *
 * Keypair penanda tangan (hanya membayar fee devnet, BUKAN wallet hadiah):
 *   1. env SOLANA_COMMIT_KEYPAIR (JSON array secret key), atau
 *   2. --keypair <path>, atau
 *   3. ~/.secrets/plenger-devnet-keypair.json (default --generate-keypair).
 * JANGAN PERNAH log / mencetak secret keypair — hanya public key.
 *
 * Sumber prediksi (berurutan):
 *   1. --fixture-predictions <dir> (file data/predictions-<day>-*.json lokal)
 *   2. Supabase REST tabel `predictions` (bila SUPABASE_URL + SUPABASE_SERVICE_KEY ada)
 *   3. data/predictions-<day>-*.json (file lokal hasil run-models.js)
 *
 * Hasil: tabel `commitments` (+ update predictions.commitment_tx/hash) bila
 * service key ada; kalau tidak, data/commitments-<day>.json + update file
 * JSON prediksi lokal.
 *
 * Penggunaan:
 *   node scripts/commit-solana.js [--day YYYY-MM-DD] [--model <model_id>]
 *     [--generate-keypair <path>] [--airdrop] [--keypair <path>]
 *     [--fixture-predictions <dir>] [--out <path>]
 *
 * Node.js >= 20, plain JavaScript. Dependensi: @solana/web3.js.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  LAMPORTS_PER_SOL,
} = require('@solana/web3.js');
const {
  todayWib,
  nowWibIso,
  submissionHash,
  memoText,
  sleep,
} = require('./lib/common');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DEFAULT_KEYPAIR_PATH = path.join(os.homedir(), '.secrets', 'plenger-devnet-keypair.json');
const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const CLUSTER = 'devnet';
const RPC_URL = 'https://api.devnet.solana.com';
const MAX_RETRIES = 3; // retry 3x setelah percobaan pertama (C3)
const RETRY_DELAY_MS = 30_000;
const AIRDROP_SOL = 1;

// ---------------------------------------------------------------------------
// Argumen CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = {
    day: null,
    model: null,
    generateKeypair: null,
    airdrop: false,
    keypair: null,
    fixturePredictions: null,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--day' && argv[i + 1]) args.day = argv[++i];
    else if (a === '--model' && argv[i + 1]) args.model = argv[++i];
    else if (a === '--generate-keypair') {
      args.generateKeypair = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : DEFAULT_KEYPAIR_PATH;
    }
    else if (a === '--airdrop') args.airdrop = true;
    else if (a === '--keypair' && argv[i + 1]) args.keypair = argv[++i];
    else if (a === '--fixture-predictions' && argv[i + 1]) args.fixturePredictions = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Penggunaan: node scripts/commit-solana.js [--day YYYY-MM-DD] [--model <model_id>] [--generate-keypair [path]] [--airdrop] [--keypair <path>] [--fixture-predictions <dir>] [--out <path>]\n' +
        '  --day                 Hari challenge (default: hari ini WIB)\n' +
        '  --model               Hanya commit model ini (default: semua model hari itu)\n' +
        '  --generate-keypair    Buat keypair devnet baru, simpan secret JSON ke path\n' +
        `                        (default: ${DEFAULT_KEYPAIR_PATH}); cetak HANYA public key\n` +
        '  --airdrop             Minta airdrop devnet 1 SOL ke keypair\n' +
        '  --keypair             Path file secret JSON keypair (bila env SOLANA_COMMIT_KEYPAIR tidak ada)\n' +
        '  --fixture-predictions Direktori berisi file predictions-<day>-*.json lokal\n' +
        '  --out                 Path file JSON commitments (default: data/commitments-<day>.json)'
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
// Keypair (JANGAN PERNAH log secret)
// ---------------------------------------------------------------------------
function generateKeypair(outPath) {
  const kp = Keypair.generate();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(Array.from(kp.secretKey)) + '\n', { mode: 0o600 });
  fs.chmodSync(outPath, 0o600);
  console.log(`Keypair devnet baru dibuat: ${outPath} (mode 0600)`);
  console.log(`Public key: ${kp.publicKey.toBase58()}`);
  console.log('Secret key HANYA tersimpan di file di atas — jangan pernah dibagikan / di-commit.');
  return kp;
}

function loadKeypair(args) {
  if (process.env.SOLANA_COMMIT_KEYPAIR) {
    const secret = JSON.parse(process.env.SOLANA_COMMIT_KEYPAIR);
    return Keypair.fromSecretKey(Uint8Array.from(secret));
  }
  const kpPath = args.keypair || DEFAULT_KEYPAIR_PATH;
  if (!fs.existsSync(kpPath)) {
    throw new Error(
      `Keypair tidak ditemukan: env SOLANA_COMMIT_KEYPAIR tidak diset dan file ${kpPath} tidak ada. ` +
      `Buat dulu: node scripts/commit-solana.js --generate-keypair`
    );
  }
  const secret = JSON.parse(fs.readFileSync(kpPath, 'utf8'));
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

// ---------------------------------------------------------------------------
// Muat prediksi hari itu
// ---------------------------------------------------------------------------
function readLocalPredictionFiles(dir, day, modelFilter) {
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.startsWith(`predictions-${day}-`) && f.endsWith('.json'))
    : [];
  const submissions = [];
  for (const f of files) {
    const sub = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (modelFilter && sub.model_id !== modelFilter) continue;
    submissions.push({ ...sub, _file: path.join(dir, f) });
  }
  return submissions;
}

async function loadPredictionsFromSupabase(day, modelFilter) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null;
  let endpoint =
    `${url.replace(/\/$/, '')}/rest/v1/predictions` +
    `?day=eq.${day}&select=day,model_id,token_mint,pool_address,alive,confidence,` +
    `rationale_short,submitted_at&order=model_id.asc,token_mint.asc`;
  if (modelFilter) endpoint += `&model_id=eq.${encodeURIComponent(modelFilter)}`;
  const res = await fetch(endpoint, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Baca Supabase tabel predictions gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return [];
  // Kelompokkan baris per model -> satu objek submisi C2 per model.
  const byModel = new Map();
  for (const r of rows) {
    if (!byModel.has(r.model_id)) {
      byModel.set(r.model_id, {
        season: 0,
        day: r.day,
        model_id: r.model_id,
        predictions: [],
        submitted_at: r.submitted_at,
      });
    }
    const sub = byModel.get(r.model_id);
    sub.predictions.push({
      token_mint: r.token_mint,
      pool_address: r.pool_address,
      alive: r.alive,
      confidence: Number(r.confidence),
      rationale_short: r.rationale_short,
    });
    if (r.submitted_at && (!sub.submitted_at || r.submitted_at < sub.submitted_at)) {
      sub.submitted_at = r.submitted_at;
    }
  }
  return [...byModel.values()];
}

async function loadPredictions(args, day) {
  if (args.fixturePredictions) {
    const subs = readLocalPredictionFiles(args.fixturePredictions, day, args.model);
    console.log(`Prediksi dari fixture: ${subs.length} model (${args.fixturePredictions})`);
    return subs;
  }
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    try {
      const subs = await loadPredictionsFromSupabase(day, args.model);
      if (subs && subs.length > 0) {
        console.log(`Prediksi dari Supabase: ${subs.length} model (hari ${day})`);
        return subs;
      }
      console.log('Supabase tabel predictions kosong untuk hari ini — jatuh ke file lokal.');
    } catch (err) {
      console.error(`Peringatan: ${err.message} — jatuh ke file lokal.`);
    }
  } else {
    console.log('SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — baca prediksi dari file lokal.');
  }
  const subs = readLocalPredictionFiles(DATA_DIR, day, args.model);
  if (subs.length === 0) {
    throw new Error(
      `Prediksi hari ${day} tidak ditemukan (Supabase kosong/tidak ada dan tidak ada file data/predictions-${day}-*.json). ` +
      `Jalankan dulu: node scripts/run-models.js --day ${day}`
    );
  }
  console.log(`Prediksi dari file lokal: ${subs.length} model (${DATA_DIR})`);
  return subs;
}

// ---------------------------------------------------------------------------
// Simpan hasil commit
// ---------------------------------------------------------------------------
async function saveCommitments(records, day, outPath) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (url && serviceKey) {
    const rows = records.map((r) => ({
      day: r.day,
      model_id: r.model_id,
      hash: r.hash,
      tx_signature: r.tx_signature,
      slot: r.slot,
      cluster: r.cluster,
      status: r.status,
      submitted_at: r.submitted_at,
    }));
    const endpoint = `${url.replace(/\/$/, '')}/rest/v1/commitments?on_conflict=day,model_id`;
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
      throw new Error(`Upsert Supabase commitments gagal: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
    console.log(`Upsert Supabase OK: ${rows.length} baris ke tabel commitments.`);
    // Update predictions.commitment_tx/hash per model (semua baris token model itu).
    for (const r of records) {
      const patch = `${url.replace(/\/$/, '')}/rest/v1/predictions?day=eq.${r.day}&model_id=eq.${encodeURIComponent(r.model_id)}`;
      const pres = await fetch(patch, {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ commitment_tx: r.tx_signature, commitment_hash: r.hash }),
      });
      if (!pres.ok) {
        const body = await pres.text().catch(() => '');
        throw new Error(`Update predictions ${r.model_id} gagal: HTTP ${pres.status} ${body.slice(0, 200)}`);
      }
    }
    console.log('Update predictions.commitment_tx/hash OK (Supabase).');
  } else {
    console.log('SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).');
  }
  const out = outPath || path.join(DATA_DIR, `commitments-${day}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ day, cluster: CLUSTER, commitments: records }, null, 2) + '\n', 'utf8');
  console.log(`Commitments ditulis ke: ${out}`);
}

// Perbarui file JSON prediksi lokal dengan tx + hash setelah commit.
// WAJIB jalan apa pun sumber prediksinya (Supabase ATAU file lokal):
// file gabungan data/predictions-<day>.json + file per-model adalah yang
// didorong workflow ke main dan dibaca evaluate/build-web-data — bila
// sumbernya Supabase, submission._file tidak ada sehingga backfill lama
// (hanya _file) dilewati dan file di main tetap commitment_tx/hash null
// (bug gladi bersih 10 Des 2026: commit 2/2 CONFIRMED tapi file prediksi
// di main tetap null). Best-effort: file yang tidak ada dilewati (log),
// tidak pernah melempar — catatan resmi tetap di Supabase dan file
// commitments-<day>.json. Param dataDir hanya untuk testing.
function updateLocalPredictionFiles(day, modelId, txSignature, hash, dataDir) {
  const dir = dataDir || DATA_DIR;
  // File per-model: dicari berdasarkan model_id DI DALAM file (bukan
  // nama file) — nama file memakai slug yang tidak direplikasi di sini.
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith(`predictions-${day}-`) || !f.endsWith('.json')) continue;
      const p = path.join(dir, f);
      try {
        const data = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (data.model_id !== modelId) continue;
        data.commitment_tx = txSignature;
        data.commitment_hash = hash;
        fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n', 'utf8');
        console.log(`  File prediksi diperbarui: ${p}`);
      } catch (err) {
        console.error(`  Peringatan: gagal memperbarui ${p}: ${err.message}`);
      }
    }
  }
  // File gabungan harian.
  const combinedPath = path.join(dir, `predictions-${day}.json`);
  if (fs.existsSync(combinedPath)) {
    try {
      const combined = JSON.parse(fs.readFileSync(combinedPath, 'utf8'));
      const entry = (combined.models || []).find((m) => m.model_id === modelId);
      if (entry) {
        entry.commitment_tx = txSignature;
        entry.commitment_hash = hash;
        fs.writeFileSync(combinedPath, JSON.stringify(combined, null, 2) + '\n', 'utf8');
        console.log(`  File gabungan diperbarui: ${combinedPath}`);
      }
    } catch (err) {
      console.error(`  Peringatan: gagal memperbarui ${combinedPath}: ${err.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Kirim transaksi memo (retry 3x, jeda 30 dtk — C3)
// ---------------------------------------------------------------------------
async function sendMemoTx(connection, keypair, memo) {
  const ix = new TransactionInstruction({
    keys: [],
    programId: MEMO_PROGRAM_ID,
    data: Buffer.from(memo, 'utf8'),
  });
  const tx = new Transaction().add(ix);
  tx.feePayer = keypair.publicKey;
  let lastError = null;
  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    try {
      const signature = await connection.sendTransaction(tx, [keypair], {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
      });
      const conf = await connection.confirmTransaction(signature, 'confirmed');
      if (conf.value.err) throw new Error(`Transaksi dikonfirmasi dengan error: ${JSON.stringify(conf.value.err)}`);
      let slot = null;
      try {
        const parsed = await connection.getTransaction(signature, { commitment: 'confirmed' });
        slot = parsed?.slot ?? null;
      } catch {
        slot = null; // slot opsional — tx tetap sah bila signature terkonfirmasi
      }
      return { signature, slot };
    } catch (err) {
      lastError = err;
      if (attempt <= MAX_RETRIES) {
        console.error(`  Percobaan ${attempt} gagal (${err.message}); retry ${attempt}/${MAX_RETRIES} setelah ${RETRY_DELAY_MS / 1000} dtk ...`);
        await sleep(RETRY_DELAY_MS);
      }
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const day = args.day || todayWib();

  let keypair;
  if (args.generateKeypair) {
    keypair = generateKeypair(args.generateKeypair);
  } else {
    keypair = loadKeypair(args);
  }
  console.log(`Keypair commit (public key): ${keypair.publicKey.toBase58()}`);

  const connection = new Connection(RPC_URL, 'confirmed');
  if (args.airdrop) {
    console.log(`Meminta airdrop devnet ${AIRDROP_SOL} SOL ...`);
    try {
      const sig = await connection.requestAirdrop(keypair.publicKey, AIRDROP_SOL * LAMPORTS_PER_SOL);
      await connection.confirmTransaction(sig, 'confirmed');
      const balance = await connection.getBalance(keypair.publicKey);
      console.log(`Airdrop OK: ${AIRDROP_SOL} SOL (tx ${sig}); saldo sekarang ${(balance / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
      console.log(`  https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    } catch (err) {
      console.error(`Airdrop gagal: ${err.message} (airdrop devnet dibatasi — coba lagi nanti; commit tetap bisa jalan bila saldo cukup)`);
      if (!args.generateKeypair) process.exit(1);
    }
  }

  // Bila dipanggil HANYA untuk setup keypair (tanpa --day/--model/
  // --fixture-predictions eksplisit), selesai — tanpa commit.
  const setupOnly = args.generateKeypair && !args.day && !args.model && !args.fixturePredictions;
  if (setupOnly) {
    console.log('Keypair siap. Jalankan commit dengan: node scripts/commit-solana.js --day <YYYY-MM-DD> [--airdrop]');
    return;
  }

  // Commit yang sudah terkonfirmasi tidak dikirim ulang: memo pertama adalah
  // bukti waktunya, run kedua akan menimpanya dengan cap waktu lebih baru.
  // Run ulang parsial (13 Des 2026): hanya model yang belum terkonfirmasi
  // yang di-commit; record lama dipertahankan dan digabung, tidak dihapus.
  const done = path.join(DATA_DIR, `commitments-${day}.json`);
  let existingRecords = [];
  if (!args.out && !args.model && !args.fixturePredictions && fs.existsSync(done)) {
    existingRecords = JSON.parse(fs.readFileSync(done, 'utf8')).commitments || [];
  }
  const confirmedIds = new Set(
    existingRecords.filter((r) => r.status === 'confirmed').map((r) => r.model_id)
  );

  let submissions = await loadPredictions(args, day);
  if (confirmedIds.size > 0) {
    const before = submissions.length;
    submissions = submissions.filter((sub) => !confirmedIds.has(sub.model_id));
    console.log(`Sudah terkonfirmasi sebelumnya: ${[...confirmedIds].join(', ')} — dilewati (${before} -> ${submissions.length} model untuk di-commit).`);
    if (submissions.length === 0) {
      console.log('Semua model yang ada sudah terkonfirmasi — tidak di-commit ulang.');
      return;
    }
  }
  const records = [];
  for (const sub of submissions) {
    const hash = submissionHash(sub);
    const memo = memoText(day, sub.model_id, hash);
    console.log(`\n[${sub.model_id}] hash ${hash}`);
    console.log(`  memo: ${memo}`);
    try {
      const { signature, slot } = await sendMemoTx(connection, keypair, memo);
      console.log(`  CONFIRMED: tx ${signature} (slot ${slot ?? 'n/a'})`);
      console.log(`  https://explorer.solana.com/tx/${signature}?cluster=devnet`);
      records.push({
        day,
        model_id: sub.model_id,
        hash,
        tx_signature: signature,
        slot,
        cluster: CLUSTER,
        status: 'confirmed',
        submitted_at: nowWibIso(),
      });
      updateLocalPredictionFiles(day, sub.model_id, signature, hash);
    } catch (err) {
      console.error(`  GAGAL setelah ${1 + MAX_RETRIES} percobaan: ${err.message}`);
      console.error('  Status dicatat failed — hash TETAP tercatat (C3); submisi tidak diubah.');
      records.push({
        day,
        model_id: sub.model_id,
        hash,
        tx_signature: null,
        slot: null,
        cluster: CLUSTER,
        status: 'failed',
        submitted_at: nowWibIso(),
      });
      updateLocalPredictionFiles(day, sub.model_id, null, hash);
    }
  }

  const mergedRecords = [
    ...existingRecords.filter((r) => !records.some((n) => n.model_id === r.model_id)),
    ...records,
  ];
  await saveCommitments(mergedRecords, day, args.out);
  const okCount = records.filter((r) => r.status === 'confirmed').length;
  console.log(`\nRingkasan commit hari ${day}: ${okCount}/${records.length} terkonfirmasi di devnet.`);
  for (const r of records) {
    console.log(`  - ${r.model_id}: ${r.status}${r.tx_signature ? ` ${r.tx_signature}` : ''}`);
  }
  if (okCount === 0) {
    console.error('SEMUA commit gagal (exit 1) — hash tetap tercatat di file commitments.');
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { updateLocalPredictionFiles };
