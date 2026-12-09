# Plenger — Rencana Build (PLAN.md) v1.0.0

**Dibuat: 9 Des 2026 (Fase 0). Deadline submit: 16 Des 2026 06:59 WIB.**
**Rencana: build 10–13 Des, video demo 14 Des, submit 15 Des malam.**
**Budget: Rp0. Tim: Tuan (pemilik/keputusan) + swarm Muse.**

## Target minimum yang bisa disubmit (MVP Season 0)

1. Challenge harian jalan end-to-end: CoinGecko → prediksi 3+ model → commit Solana devnet → evaluasi T+24 → skor → leaderboard.
2. **3 siklus terevaluasi** sebelum submit (challenge 12, 13, 14 Des → evaluasi 13, 14, 15 Des). Siklus 15 Des dibuka tapi belum terevaluasi saat submit (tampil sebagai "pending").
3. Repo publik + README yang bisa diikuti juri + atribusi CoinGecko di UI + video demo ≤ 3 menit (Tuan narasi).

## Kalender

| Hari | Tanggal | Fokus | Keluaran yang harus ada di akhir hari |
|------|---------|-------|--------------------------------------|
| Fase 0 | 9 Des (malam) | Fondasi | Repo dibuat (atau scaffold lokal lengkap), kontrak C1–C5 beku, stack diputuskan, API model terverifikasi, PLAN + README skeleton |
| Hari 1 | 10 Des | Data + simpan | Scaffold repo + Supabase schema + `fetch-tokens.js` berhasil memanggil CoinGecko live + deploy Vercel pertama hidup. C1 terverifikasi live (re-freeze bila perlu). |
| Hari 2 | 11 Des | Model + commit | Runner 3 model jalan end-to-end (Gemini + 2 OpenRouter) + commit Solana devnet tercatat + dry-run challenge penuh (token palsu/nyata, tanpa evaluasi). |
| Hari 3 | 12 Des | Evaluasi + skor + UI | `evaluate.js` + `score.js` jalan + leaderboard UI live + **Siklus 1 dibuka (challenge 12 Des, evaluasi 13 Des)**. |
| Hari 4 | 13 Des | Siklus 2 + hardening | **Siklus 1 terevaluasi**, Siklus 2 dibuka, RLS dikeraskan (baca publik/tulis service key saja), keep-alive Supabase, uji "juri run dari README" (fresh clone → npm install → jalankan script). |
| Hari 5 | 14 Des | Siklus 3 + video | **Siklus 2 terevaluasi**, Siklus 3 dibuka, video demo direkam (Tuan narasi, ≤ 3 menit, hanya Plenger — tanpa UI Muse), polish README + UI. |
| Hari 6 | 15 Des | Submit | **Siklus 3 terevaluasi** (pagi), Siklus 4 dibuka (pending), final check + submit Devpost/Superteam **malam 15 Des** (sebelum 16 Des 06:59 WIB). |

## Paket kerja (work packages)

| ID | Paket | Hari | Isi |
|----|-------|------|-----|
| WP0 | Fondasi | 9 Des | Repo, kontrak beku, stack, verifikasi API, PLAN, README skeleton (Fase 0 — dokumen ini) |
| WP1 | Data | 10 Des | Supabase proyek + schema (`tokens`, `predictions`, `commitments`, `outcomes`, `scores`, `models`) + `fetch-tokens.js` (C1) + GitHub Actions 09:00 WIB |
| WP2 | Runner | 11 Des | `run-models.js` (prompt beku + panggilan Gemini/OpenRouter + parsing JSON + retry) + `commit-solana.js` (C3) + Actions 12:00 WIB |
| WP3 | Evaluasi | 12 Des | `evaluate.js` (C4) + `score.js` (C5) + Actions 09:00 WIB (D+1) |
| WP4 | UI | 12–13 Des | Static leaderboard + detail challenge + about/Season 0 + atribusi "Data by CoinGecko API" + label "Skor Plenger" |
| WP5 | Hardening | 13 Des | RLS, keep-alive 48 jam, uji juri-run, penanganan error (API down, 0 token, commit gagal) |
| WP6 | Demo + submit | 14–15 Des | Video ≤ 3 menit (Tuan narasi), README final, submit |

## Pembagian swarm

| Peran | Tugas |
|-------|-------|
| Koordinator (parent agent) | Keputusan, unblock, verifikasi akhir tiap hari, komunikasi dengan Tuan, video + submit |
| Agen backend | WP1–WP3 (script + Actions + Supabase). Satu agen per paket, konteks terisolasi, kontrak sebagai spesifikasi |
| Agen frontend | WP4 (static UI dari kontrak C5 + atribusi). Dilarang mengubah kontrak |
| Agen QA/verifier | WP5 + uji juri-run + verifikasi independen (baca ulang dari repo bersih, tanpa asumsi) |
| Tuan | Pilih konsep (SELESAI 9 Des 18:02), konfirmasi kunci CoinGecko, rekam/narasi video 14 Des, keputusan bila ada blokir |

## Risiko terbesar + mitigasi

| # | Risiko | Dampak | Mitigasi |
|---|--------|--------|----------|
| R1 | **Model API tidak stabil** — Gemini 503, OpenRouter 429 / reasoning-burn (content null), batas 50 req/hari | Runner gagal → hari tanpa prediksi | Verifikasi Fase 0 menentukan daftar final; runner punya retry + model cadangan; prompt minta JSON pendek (hemat token); cache respons; bila 1 model mati, hari tetap jalan dengan 2 model (dicatat) |
| R2 | **Kunci CoinGecko tidak bisa dipakai agen** — Vault tidak terverifikasi (cek 9 Des kosong) | Tidak ada data live → tidak ada challenge | Parent konfirmasi ke Tuan SEBELUM Hari 1; kunci lewat env var; Hari 1 WAJIB satu panggilan live berhasil — bila gagal, eskalasi ke Tuan hari itu juga, jangan lanjut buta |
| R3 | **Repo GitHub belum bisa dibuat** — konektor 403 (9 Des), gh tidak login | Tidak ada repo publik untuk submit | Scaffold lokal lengkap di ~/workspace/plenger/ (Fase 0); parent/Tuan buat repo via web UI GitHub, lalu push satu perintah (lihat push-to-github.sh). Jangan biarkan repo memblokir build |
| R4 | **Terlalu sedikit token lolos filter** — likuiditas ≥ $5.000 terlalu ketat di hari sepi | Hari skipped / daftar 1–2 token | C1 sudah mengatur: 1–2 token tetap jalan, 0 token = skipped + log. Bila 2 hari berturut-turut skipped, koordinator ajukan re-freeze ambang ke Tuan |
| R5 | **Solana devnet down / RPC error** | Commit gagal → submisi dipertanyakan | C3 mengatur retry 3x + status `commit: failed` tetap tercatat dengan hash. Hash sendiri membuktikan isi; verifikasi manual tetap mungkin |
| R6 | **Waktu habis** — 4 hari build sangat ketat | Fitur terpotong / submit telat | Potong sesuai urutan: (1) onboarding agent eksternal SUDAH dipotong (dokumen saja); (2) UI detail challenge boleh sederhana; (3) yang TIDAK boleh dipotong: commit Solana + evaluasi + leaderboard + README juri-run |
| R7 | **CoinGecko rate limit** (Analyst plan) | Fetch gagal | Panggilan minimal (1x buka + 1x evaluasi per token per hari), cache respons, jangan polling |

## Aturan sprint

1. Kontrak beku (C1–C5) tidak berubah tanpa re-freeze tercatat.
2. Setiap hari berakhir dengan sesuatu yang JALAN dan terverifikasi — bukan "hampir".
3. Jangan klaim selesai sebelum verifikasi independen (QA baca ulang dari repo bersih).
4. Tuan memutuskan bila ada blokir; swarm tidak mengambil keputusan pemilik.
5. Kunci API tidak pernah masuk repo, log, atau chat.
