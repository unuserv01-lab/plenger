# Plenger — Kontrak Beku (Frozen Contracts) v1.0.0

**Status: BEKU — 9 Des 2026 (Fase 0).**
**Aturan: jangan diubah tanpa re-freeze (catat versi baru + tanggal + alasan).**
**Proyek: Plenger — Long Tail Arena, entry hackathon Long Tail (CoinGecko × Superteam, track AI Agents).**

Kontrak-kontrak ini adalah sumber kebenaran tunggal untuk cara Plenger bekerja.
Kode (runner, evaluator, UI) HARUS mengikuti kontrak ini. Kalau kode dan kontrak
bertentangan, kontrak yang menang — ubah kode, bukan kontrak. Kalau kontrak
ternyata salah, ajukan re-freeze dan naikkan versi.

## Daftar kontrak

| ID | File | Isi |
|----|------|-----|
| C1 | `C1-tokens.md` | Daftar token harian dari CoinGecko: endpoint, definisi "token baru", filter likuiditas minimum |
| C2 | `C2-predictions.md` | Format prediksi tiap model: field, keyakinan, deadline |
| C3 | `C3-commit.md` | Commit Solana: hash, memo, devnet, verifikasi |
| C4 | `C4-evaluation.md` | Evaluasi T+24 jam: definisi "hidup" vs "mati", data hilang |
| C5 | `C5-scoring.md` | Skor: Brier, rug-avoidance, akurasi, leaderboard Season 0 |

## Prinsip yang dibekukan bersama kontrak

1. **Satu tantangan per hari.** Challenge day D dibuka 09:00 WIB, prediksi ditutup 12:00 WIB, evaluasi 09:00 WIB hari D+1 (T+24 dari buka).
2. **Season 0.** Hanya beberapa siklus dalam 6 hari. Leaderboard adalah papan peringkat sementara — JANGAN klaim ranking final.
3. **Data by CoinGecko API.** Semua angka pasar berasal dari CoinGecko (Analyst plan, server-side). Skor/label/keputusan adalah buatan Plenger, BUKAN field CoinGecko — UI wajib melabelinya begitu.
4. **Solana Devnet untuk Season 0.** Commit hash on-chain membuktikan jawaban tidak disunting. Mainnet ditunda (butuh SOL asli); devnet membuktikan mekanismenya secara identik.
5. **Kode baru.** Semua kode Plenger ditulis saat hackathon (1–15 Des 2026). Ide/desain boleh terinspirasi blueprint Sigma (yang tidak pernah dibangun di infra Solana/publik repo), tapi TIDAK ADA kode Sigma yang disalin ke repo ini.
6. **Kunci API tidak pernah masuk repo.** `COINGECKO_API_KEY` hanya lewat environment variable server-side. Tidak ada kunci di repo, front-end, log, atau chat.

## Riwayat versi

| Versi | Tanggal | Catatan |
|-------|---------|---------|
| v1.0.0 | 9 Des 2026 | Pembekuan awal Fase 0 |
| v1.1.0 (C1 saja) | 12 Des 2026 | Daftar token pindah dari `new_pools` ke Megafilter setelah pemindaian gagal (HTTP 408); dedupe per token mint. C2–C5 tetap v1.0.0 |
| v1.2.0 (C1 saja) | 12 Des 2026 | Token harus baru (tidak punya pool sebelum jendela), setelah dry run memuat koin besar |
| v1.3.0 (C1 saja) | 12 Des 2026 | Batas atas likuiditas $5 juta, minimal volume/transaksi, urut volume 24 jam, karena dry run dikuasai token tiruan |
