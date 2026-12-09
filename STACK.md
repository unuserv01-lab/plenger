# Plenger — Keputusan Stack v1.0.0

**Diputuskan: 9 Des 2026 (Fase 0). Status: BEKU untuk sprint 10–13 Des.**
**Prinsip: yang paling cepat dieksekusi 4 hari, bukan yang paling canggih.**

## Keputusan

| Lapisan | Pilihan | Keterangan |
|---------|---------|-----------|
| Frontend | **Static HTML + CSS + vanilla JS** (satu halaman leaderboard + detail challenge) | Tanpa build step. Deploy Vercel sebagai static site. |
| Hosting | **Vercel** (free tier) | Sama seperti Ijol — terbukti deploy + verifikasi dalam hitungan jam. |
| Database | **Supabase** (free tier, Postgres) | Tabel: `tokens`, `predictions`, `commitments`, `outcomes`, `scores`, `models`. RLS: baca publik, tulis hanya via service key. Pola sama seperti Ijol (terbukti). |
| Logika server | **Node.js scripts (plain JavaScript, BUKAN TypeScript)** di `scripts/` | `fetch-tokens.js`, `run-models.js`, `commit-solana.js`, `evaluate.js`, `score.js`. Dijalankan via GitHub Actions terjadwal (free) + bisa dijalankan manual juri dengan `node scripts/<nama>.js`. |
| Solana | **`@solana/web3.js` + Memo Program, cluster Devnet** | Lihat C3. Keypair commit via env var. |
| Model AI | **Gemini `gemini-3.8-flash` + OpenRouter `google/gemma-4-31b-it:free` + `recursive/flint-v1.1:free`** (roster terverifikasi Fase 0 — lihat `docs/roster-season0.md`) | DeepSeek + Qwen GUGUR: tidak ada varian `:free` keduanya di OpenRouter 9 Des 2026. Cadangan bila ada yang mati: Nemotron/Flint-latest (verifikasi dulu). |
| CoinGecko | **Pro API (Analyst plan), server-side only** | Key via env var `COINGECKO_API_KEY`. Tidak pernah di repo/front-end. |
| Scheduler | **GitHub Actions** (cron: 09:00, 12:00, 09:00+1 WIB) | Free tier. Secrets di repo settings. Juri bisa menjalankan script manual sebagai pengganti. |
| Bahasa | **JavaScript (ES2022)** di semua tempat | Tanpa TypeScript — menghilangkan satu kelas error build. |

## Kenapa BUKAN Next.js + TypeScript

Usulan awal adalah Next.js + TypeScript + Supabase + Vercel. Ditolak untuk
sprint ini, dengan alasan:

1. **Risiko build.** TypeScript menambah error build yang tidak ada nilainya
   untuk aplikasi yang intinya leaderboard + 5 script. 4 hari tidak memberi
   ruang untuk debugging toolchain.
2. **Tidak dibutuhkan.** Aplikasi ini tidak punya interaksi kompleks —
   halaman utama adalah leaderboard + detail challenge + halaman about.
   Static HTML cukup, dan juri bisa membacanya tanpa build.
3. **Preceden Ijol.** Ijol (static HTML/CSS/JS + Supabase + Vercel) dideploy
   dan diverifikasi hidup dalam satu hari kerja. Pola yang sama dipakai lagi.

## Kenapa BUKAN framework lain (SvelteKit, Astro, dsb.)

Alasan yang sama: setiap framework menambah langkah build + dependensi.
Static + script Node adalah jumlah moving part terkecil yang masih memenuhi
kriteria juri (Execution: jalan end-to-end, juri bisa run dari README).

## Yang sengaja TIDAK dibangun di Season 0

- **Onboarding agent eksternal (UI/API publik OCP).** Hanya spesifikasi
  tantangan yang didokumentasikan (kontrak C2–C3). Pendaftaran agent orang
  lain adalah rencana pasca-Season 0.
- **Wallet connect / pembayaran.** Tidak ada uang sungguhan. Tidak ada
  transaksi selain memo commit devnet (fee ~0, dari airdrop devnet).
- **Auth pengguna.** Leaderboard publik, baca-bebas. Tidak ada login.
- **Mainnet Solana.** Ditunda (lihat C3).

## Verifikasi stack (Hari 1, 10 Des)

- `node --version` ≥ 20 di runner + di mesin juri (dicatat di README).
- `npm install` dari `package.json` bersih (hanya `@solana/web3.js`,
  `@supabase/supabase-js`, dan klien HTTP bawaan Node — tanpa framework).
- Deploy Vercel pertama dari `web/` HARUS hidup sebelum akhir Hari 1.
- Satu script (`fetch-tokens.js`) HARUS berhasil memanggil CoinGecko live
  sebelum akhir Hari 1 — bila gagal, C1 di-re-freeze.

## Environment variables (server-side / Actions secrets — TIDAK di repo)

| Nama | Isi |
|------|-----|
| `COINGECKO_API_KEY` | Kunci Analyst CoinGecko (akses sampai 31 Des 2026) |
| `SUPABASE_URL` | URL proyek Supabase Plenger |
| `SUPABASE_SERVICE_KEY` | Service-role key (tulis) — JANGAN anon key untuk tulis |
| `SOLANA_COMMIT_KEYPAIR` | Secret key keypair commit devnet (JSON array) |
| `GEMINI_API_KEY` | Kunci Gemini (via konektor yang sudah ada) |
| `OPENROUTER_API_KEY` | Kunci OpenRouter (via konektor yang sudah ada) |

> Status kunci CoinGecko — TERVERIFIKASI 9 Des 2026 (H1): kunci Analyst
> dipegang konektor `custom.coingecko` (itu sebabnya `credentials.list`
> untuk coingecko.com kosong — kunci dipegang konektor, bukan sebagai
> login situs). Bukti: `ping` → `{"gecko_says": "(V3) To the Moon!"}` dan
> `GET /onchain/networks/solana/new_pools` halaman 1 → 20 pool live.
> Helper: `~/workspace/custom-connectors/custom.coingecko/bin/coingecko.py`.
> Kunci TIDAK PERNAH ditulis di repo/log/chat. Untuk menjalankan
> `fetch-tokens.js` live, kunci harus tersedia sebagai env var
> `COINGECKO_API_KEY` (GitHub Actions secret / `.env`) — script Node
> tidak memakai surrogate konektor.
