# Plenger — Catatan Integrasi H2+H3 (Koordinator, 9 Des 2026)

H2 (WP2: runner + commit) dan H3 (WP3: evaluasi + skor; WP4: UI) selesai
10 Des 2026 (target Tuan: H2+H3 selesai besok). Dokumen ini mencatat
perbaikan antarmuka + keputusan koordinator yang dibuat saat integrasi.
Kontrak C1–C5 TIDAK berubah.

## 1. File gabungan `data/predictions-<day>.json` (baru)

`run-models.js` sebelumnya hanya menulis file per model
(`predictions-<day>-<slug>.json`), sementara `score.js` (mode file lokal)
dan `build-web-data.js` membaca SATU file gabungan
(`predictions-<day>.json`, bentuk `{day, season, models:[...]}`).
Perbaikan koordinator:
- `run-models.js` kini juga menulis `data/predictions-<day>.json`
  (bentuk `{day, season: 0, models: [{model_id, model_display,
  predictions, commitment_tx, commitment_hash, submission_hash}]}`)
  setelah semua model selesai.
- `commit-solana.js` kini memperbarui entri model yang sama di file
  gabungan saat mengisi `commitment_tx`/`commitment_hash`
  (selain file per model).
- Uji integrasi 9 Des 2026 (artefak dry-run 10 Des, outcome sintetis):
  `score.js` membaca file gabungan → Flint mean_brier 0.2625 /
  rug 0 / accuracy 0.666667 (cocok hitungan tangan); `build-web-data.js`
  → challenge 2026-12-10 status `evaluated`, 3 token, 1 model, 3 outcome.

## 2. Cron runner digeser: 05:00 → 04:00 UTC (11:00 WIB)

`run-models.yml` sebelumnya jalan TEPAT di deadline 12:00 WIB (C2).
Bila antrean GitHub Actions terlambat, runner menolak submisinya sendiri.
Digeser ke 04:00 UTC = 11:00 WIB: satu jam ruang untuk latensi model
(Gemini ~99 dtk) + commit devnet + antrean. Bukan perubahan kontrak —
jendela C2 tetap 09:00–12:00 WIB; runner hanya mulai lebih awal di dalamnya.

## 3. Workflow commit data kembali ke main

`fetch-tokens.yml` dan `run-models.yml` kini meng-commit `data/*.json`
kembali ke main (seperti `evaluate.yml`): `build-web-data.js` HANYA
membaca file lokal (tidak punya mode Supabase), jadi tanpa commit ini
workflow evaluate besok tidak akan menemukan token/prediksi hari itu.
`run-models.yml` memakai `if: always()` agar prediksi tetap tersimpan
walau commit devnet gagal (status `failed` + hash tetap tercatat, C3).

## 4. Status dry-run 10 Des 2026 (jujur)

- Flint ✅ live (3 prediksi, hash terverifikasi dihitung ulang).
  Gemma ❌ 429 persisten, Gemini ❌ 503 "high demand" (malam itu).
  Flint butuh `max_tokens` 8000 (5.010 reasoning token).
- Commit devnet GAGAL karena keypair saldo 0 SOL — faucet RPC devnet
  tutup (410); pendanaan harus lewat https://faucet.solana.com
  (butuh browser). Hash tetap tercatat, status `failed` (C3).
- Supabase upsert BELUM teruji live (service key tidak ada di VM).
- Evaluator BELUM teruji data nyata (baru fixture).

## 5. Kalender (rekomendasi — keputusan di tangan Tuan)

Prinsip Tuan 9 Des 2026: jangan mepet deadline; minimal SEHARI sebelum
submit sebagai ruang evaluasi + debug. Dampaknya: 15 Des = hari buffer
penuh; evaluasi terakhir yang menggerbang submit harus mendarat 14 Des
pagi (siklus 13 Des). Siklus yang dihitung: 11, 12, 13 Des → terevaluasi
12, 13, 14 Des (3 siklus = target MVP). 14 Des: video + evaluasi/debug
— TIDAK ada siklus baru sebagai gerbang (paling banter pending; lebih
baik tidak dibuka). 15 Des: buffer + submit malam. Start 11 Des menjadi
SYARAT MVP (start 12 Des hanya memberi 2 siklus terevaluasi sebelum
14 Des pagi). Ritme harian beku: buka 09:00, tutup 12:00 (runner mulai
11:00), evaluasi D+1 09:00.
