# run-models.js + commit-solana.js — Catatan (Plenger Hari 2, WP2)

Script: `scripts/run-models.js`, `scripts/commit-solana.js` —
kontrak C2 + C3 v1.0.0 (BEKU). Prompt beku:
`docs/prompts/run-models-prompt.md`. Workflow:
`.github/workflows/fetch-tokens.yml`, `.github/workflows/run-models.yml`.

## Cara pakai

```bash
# Prediksi hari D (default: hari ini WIB; tolak bila lewat 12:00 WIB)
node scripts/run-models.js --day 2026-12-10

# Dry-run / testing dengan balasan model yang sudah ditangkap
node scripts/run-models.js --day 2026-12-10 --responses-dir data/responses-2026-12-10

# Commit hash ke Solana devnet
node scripts/commit-solana.js --day 2026-12-10

# Setup keypair devnet (sekali untuk Season 0)
node scripts/commit-solana.js --generate-keypair --airdrop
```

Argumen `run-models.js`: `--day`, `--fixture-tokens <path>`,
`--responses-dir <dir>`, `--out <path>`, `--allow-late` (testing saja).
Argumen `commit-solana.js`: `--day`, `--model`, `--generate-keypair [path]`,
`--airdrop`, `--keypair <path>`, `--fixture-predictions <dir>`, `--out <path>`.

## Env vars (server-side saja — JANGAN pernah di-log nilainya)

| Nama | Wajib? | Keterangan |
|------|--------|-----------|
| `GEMINI_API_KEY` | Ya (bila model Gemini jalan) | Kunci Gemini |
| `OPENROUTER_API_KEY` | Ya (bila model OpenRouter jalan) | Kunci OpenRouter |
| `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` | Tidak | Bila ada: token dibaca dari + prediksi/commitments di-upsert ke Supabase. Bila tidak ada: hanya file JSON lokal |
| `SOLANA_COMMIT_KEYPAIR` | Ya (untuk commit) | JSON array secret key; bila tidak ada, dipakai `--keypair` atau `~/.secrets/plenger-devnet-keypair.json` |

## Logika (C2 + C3 persis)

- Deadline C2: 12:00 WIB hari D (05:00 UTC). Tanpa `--allow-late`,
  runner menolak jalan bila sudah lewat deadline.
- Prompt: hanya bagian setelah heading `## Prompt` di template beku yang
  dikirim ke model; header file adalah dokumentasi manusia. Tabel token:
  symbol, mint lengkap, pool address lengkap, likuiditas USD, harga USD,
  umur pool (jam), volume 24h USD — semua dari CoinGecko hari itu.
- 1 panggilan per model per hari. Gemini: timeout 180 dtk, retry 2x khusus
  503. OpenRouter: timeout 120 dtk, retry 2x khusus 429/5xx,
  `max_tokens: 8000` (lihat "Pelajaran live" di bawah).
- Validasi ketat: SEMUA token tepat sekali, mint/pool cocok persis,
  `alive` boolean, confidence 0.50–1.00 bila alive true / 0.00–0.50 bila
  alive false, rationale ≤ 140 karakter. Model gagal = gagal hari itu,
  lanjut ke model lain; bila SEMUA gagal exit 1.
- Hash C3 dihitung via `scripts/lib/common.js` (`submissionHash` —
  canonical JSON tanpa `rationale_short`, tanpa `model_display`/`model_kind`).
  File prediksi mencatat hash di `submission_hash`; `commitment_tx` /
  `commitment_hash` tetap null sampai `commit-solana.js` mengisinya.
- Commit: 1 transaksi memo per model ke Memo Program
  (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) di devnet, isi memo
  `PLENGER:S0:<day>:<model_id>:<hash>`, konfirmasi `confirmed`.
  Retry 3x jeda 30 dtk; bila tetap gagal status `failed` + hash tetap
  tercatat (C3) — submisi tidak diubah.

## Dry-run H2 (9 Des 2026 malam, hari D = 2026-12-10)

### (a) Keypair devnet — LIVE (dibuat), airdrop GAGAL (faucet tutup)

- Keypair baru dibuat: `~/.secrets/plenger-devnet-keypair.json` (mode 0600).
- Public key: `H4NyQjkNyvTGQ37J1JiZ31biVkbwbM5UoA4sRZKVmeiK`
  (secret TIDAK PERNAH dicetak / di-log).
- Airdrop RPC 1 SOL gagal: `410 Gone — "The RPC faucet is closed on this
  cluster. Request test SOL at https://faucet.solana.com"`.
  Saldo terverifikasi 0 SOL (`getBalance` devnet).
- Upaya RPC alternatif (Ankr perlu API key; allthatnode/devnet.solana.com
  tanpa respons) TIDAK diulang — butuh approval yang tidak terjawab tepat
  waktu. **Butuh browser / parent: minta SOL di
  https://faucet.solana.com untuk public key di atas** (atau transfer
  devnet SOL dari keypair lain).

### (b) Token NYATA — LIVE (halaman 1), fixture 1 halaman

- `GET /onchain/networks/solana/new_pools` halaman 1 via helper konektor
  CoinGecko: 20 pool (dibuat 2026-12-09 11:55–11:56 UTC).
- `fetch-tokens.js --fixture ... --day 2026-12-10`: **3 token lolos**
  filter C1 (likuiditas ≥ $5.000; 17 terbuang karena likuiditas rendah):
  ALM ($17.964,98), RONDO ($13.149,85), $MFRG ($6.958,11).
  File: `data/tokens-2026-12-10.json` (status `open`).
- Catatan: ini fixture 1 halaman, BUKAN pemindaian penuh ~1000 halaman
  jendela 24 jam — daftar hari itu belum lengkap untuk Season 0 nyata.

### (c) Model LIVE — 1 dari 3 berhasil

| Model | Hasil live 9 Des 2026 malam | Bukti |
|-------|------------------------------|-------|
| `recursive/flint-v1.1:free` | ✅ BERHASIL — 3 prediksi (3 alive; confidence 0.95 / 0.85 / 0.75), JSON valid | `data/predictions-2026-12-10-recursive-flint-v1.1-free.json`, hash `2b15706826b91df0e93c3511d759445a34df99c5f8fdcdbafdf49118d0da9913` (terverifikasi: hitung ulang = sama) |
| `google/gemma-4-31b-it:free` | ❌ GAGAL — HTTP 429 ×3 + RemoteDisconnected ×1 (4 percobaan) | Provider-side 429; kuota akun masih 45/50 (`openrouter.py key`: free daily used 5/50). Bukan kuota akun. |
| `gemini-3.8-flash` | ❌ GAGAL — HTTP 503 "high demand" ×4 | Overload model malam ini; retry budget runner (1+2) terlampaui. |

- `run-models.js --day 2026-12-10 --responses-dir data/responses-2026-12-10`:
  ringkasan **1/3 model berhasil, exit 0** — hari tetap jalan dengan
  1 model (sesuai desain C2).
- Balasan mentah Flint tersimpan di
  `data/responses-2026-12-10/recursive-flint-v1.1-free.json` (+
  `.helper-output.txt` berisi output helper lengkap).

### (d) Commit Solana — LIVE (dikirim), GAGAL karena saldo 0 (bukan bug)

- `commit-solana.js --day 2026-12-10`: 1 model (Flint), hash
  `2b157068…a9913`, memo
  `PLENGER:S0:2026-12-10:recursive/flint-v1.1:free:2b157068…a9913`.
- 4 percobaan (1 + retry 3x, jeda 30 dtk) SEMUA gagal simulasi:
  "This account may not be used to pay transaction fees" (saldo 0 SOL).
- **Tidak ada tx signature** (tidak ada transaksi yang terkirim).
  Status tercatat `failed`, hash tetap tercatat — sesuai C3.
  File: `data/commitments-2026-12-10.json`; file prediksi diperbarui
  (`commitment_hash` = hash, `commitment_tx` = null).
- **Begitu keypair didanai devnet SOL, jalankan ulang
  `node scripts/commit-solana.js --day 2026-12-10`** — hash sama,
  commit akan terkonfirmasi dan `commitment_tx` terisi.

### (e) Supabase — SKIPPED (tanpa service key)

- `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` tidak ada di env VM ini,
  jadi semua upsert (tokens, predictions, commitments) dilewati —
  hanya file JSON lokal. **Butuh secret Actions + env lokal** (lihat bawah).
  Proyek Supabase "plenger" (ref `ltluzbuyhwzdklicwwgo`) tidak bisa
  diverifikasi dari sini tanpa service key.

## Pelajaran live (temuan H2 — penting untuk roster)

1. **Flint v1.1 adalah reasoning-burner.** `max_tokens` 1000 → 853 token
   reasoning, content null. 4000 → 3637 reasoning, content null.
   **8000 → 5010 reasoning + jawaban JSON valid** (total 6450 token,
   ~4 menit). `run-models.js` kini memakai `max_tokens: 8000` untuk
   OpenRouter. Risiko: bila reasoning Flint tumbuh lagi, 8000 pun bisa
   kurang — pantau di hari H2/H3; cadangan roster
   (`recursive/flint-latest:free`) belum dites.
2. **Gemma 4 31B :free kena 429 provider-side persisten** (3× 429 +
   1× RemoteDisconnected dalam ~30 menit), padahal kuota akun 45/50
   tersisa. Pola sama seperti `gemma-4-26b` di Fase 0. Bila berlanjut
   di hari Season 0, roster perlu cadangan.
3. **Gemini 3.8 Flash 503 "high demand" ×4 berturut-turut** malam ini —
   bukan sekali-dua kali. Runner (retry 2x khusus 503) akan menandai
   model gagal hari itu; jendela 09:00–12:00 WIB memberi ruang retry
   manual / cadangan bila perlu.
4. **Faucet RPC devnet TUTUP (410 Gone).** Airdrop via
   `requestAirdrop` tidak lagi berfungsi di `api.devnet.solana.com`.
   Faucet web (faucet.solana.com) butuh browser. Keypair Season 0 harus
   didanai sekali lewat jalur itu sebelum commit pertama bisa jalan.

## Uji validasi (sintetis, hari 2026-12-09 — file uji sudah dihapus)

- Respons JSON valid berpagar ```json → 3 prediksi ditulis, hash
  `ce87e27d…` terverifikasi sama bila dihitung ulang via `lib/common.js`.
- Respons dengan confidence 0.2 + alive=true → DITOLAK
  ("confidence 0.2 di luar 0.50–1.00 untuk alive=true").
- Model tanpa balasan → gagal, model lain tetap jalan, exit 0 (1/3).

## Secrets GitHub Actions yang masih kurang

(Nama saja — parent yang mengisi via Settings > Secrets and variables >
Actions; jangan pernah tulis nilainya di repo/chat.)

- `COINGECKO_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_KEY`
- `GEMINI_API_KEY`
- `OPENROUTER_API_KEY`
- `SOLANA_COMMIT_KEYPAIR` (JSON array secret key dari
  `~/.secrets/plenger-devnet-keypair.json` — SETELAH keypair didanai
  devnet SOL; jangan isi dari file lain)

## Catatan jadwal workflow

`run-models.yml` cron 05:00 UTC = 12:00 WIB TEPAT di deadline C2.
Bila antrean GitHub Actions terlambat, submisi bisa ditolak deadline
oleh runner sendiri. Pertimbangkan geser ke 04:00 UTC (11:00 WIB) —
lihat komentar di file workflow. (Tidak diubah sepihak; butuh
keputusan koordinator.)
