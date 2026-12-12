# C1 — Daftar Token Harian (Token List) v1.3.0

**Status: BEKU — re-freeze v1.3.0, 12 Des 2026 (v1.0.0: 9 Des 2026).**

## Perubahan v1.3.0 (menggantikan aturan urutan dan filter di bawah)

| Aturan | Nilai beku |
|--------|-----------|
| Likuiditas pool | $5.000 sampai $5.000.000 |
| Volume 24 jam | ≥ $10.000 |
| Transaksi 24 jam | ≥ 100 |
| Urutan, maks 20 | volume 24 jam, tertinggi dulu |

- **Alasan:** dry run v1.2.0 didominasi token baru yang meniru nama koin
  besar dengan likuiditas ratusan juta sampai miliaran dolar.
- Batasan: volume bisa dimanipulasi (wash trading); filter ini tidak
  menjamin semua token tiruan terbuang.

## Perubahan v1.2.0 (dicatat terbuka)

- **Token harus baru, bukan hanya pool-nya:** token ditolak bila salah satu
  dari 20 pool teratasnya dibuat sebelum awal jendela, atau bila data
  pool-nya tidak tersedia. Cek:
  `GET /onchain/networks/solana/tokens/{mint}/pools`.
- **Alasan:** dry run v1.1.0 menghasilkan pool baru milik koin besar.
- Batasan: hanya pool yang dikembalikan halaman pertama yang diperiksa.

## Perubahan v1.1.0 (dicatat terbuka)

- **Endpoint daftar token:** `new_pools` diganti Megafilter.
- **Alasan:** jendela 24 jam butuh ~1000 halaman `new_pools`; run
  `fetch-tokens` 12 Des 2026 gagal (HTTP 408).
- **Dedupe:** selain per pool address, juga per token mint (pool paling
  likuid yang dipakai), karena tabel `tokens` berkunci `(day, token_mint)`.
- **Token tanpa mint atau tanpa harga > 0 dibuang.**
- **Tidak berubah:** jendela WIB, ambang $5.000, maks 20, urutan likuiditas.
- **Siklus 10 Des** dibuat di bawah v1.0.0 (hanya halaman 1 `new_pools`,
  3 token), bukan pemindaian jendela penuh.

## Sumber data

- **CoinGecko Pro API (Analyst plan)**, base URL `https://pro-api.coingecko.com/api/v3`,
  header `x-cg-pro-api-key`. Kunci HANYA server-side (environment variable
  `COINGECKO_API_KEY`). Tidak pernah di repo/front-end/log/chat.
- Endpoint utama: `GET /onchain/pools/megafilter` dengan `networks=solana`,
  `reserve_in_usd_min=5000`, `pool_created_hour_min/max` (mencakup jendela
  WIB), `sort=reserve_in_usd_desc`. Jendela persis disaring ulang di runner.
- Endpoint pendukung (enrichment + evaluasi): `GET /onchain/networks/solana/pools/{pool_address}`
  dan `GET /onchain/networks/solana/tokens/{token_address}`.
- **Catatan verifikasi:** endpoint di atas adalah yang direncanakan dari dokumentasi
  CoinGecko. Saat build Hari 1 (10 Des), runner HARUS memverifikasi respons live-nya.
  Bila endpoint/field berbeda dari yang direncanakan, C1 di-re-freeze (naik versi)
  SEBELUM kode lain bergantung padanya.

## Definisi "token baru"

Token masuk daftar challenge hari D bila SEMUA kondisi ini terpenuhi:

1. Pool-nya pertama kali terlihat di Solana dalam **24 jam terakhir** sebelum
   challenge dibuka (09:00 WIB hari D) — field `pool_created_at` dalam rentang
   [D-1 09:00 WIB, D 09:00 WIB).
2. Pool tersebut **belum pernah** masuk challenge Plenger di hari sebelumnya
   (cek tabel `tokens.challenged_days`).
3. Token memiliki alamat mint Solana yang valid dan data pool bisa dibaca
   (nama/symbol boleh kosong — tidak menggugurkan).

## Filter likuiditas minimum (anti-manipulasi)

Harga token ilikuid gampang dimanipulasi, jadi filter ini WAJIB:

| Filter | Nilai beku | Alasan |
|--------|-----------|--------|
| Likuiditas pool saat buka (reserve USD) | **≥ $5.000** | Di bawah ini harga terlalu gampang digerakkan satu transaksi |
| Likuiditas pool saat buka (reserve USD) | **≤ $5.000.000** (v1.3.0) | Di atas ini, untuk token < 24 jam, praktis pasti palsu |
| Mint authority / freeze authority | **dicatat, tidak digugurkan** | Transparansi saja; pencabutan authority bukan syarat Season 0 (terlalu ketat untuk long tail) |
| GT Score / `good_gt_score` | **dicatat bila tersedia** | Bukan filter Season 0 |

## Ukuran daftar harian

- **Maksimal 20 token per hari**, diurutkan dari volume 24 jam tertinggi (v1.3.0).
  Batas ini supaya tugas tiap model tetap terbatas dan biaya API kecil.
- **Minimal 3 token** untuk membuka challenge hari itu.
  - Bila token lolos filter hanya 1–2, challenge tetap jalan dengan yang ada
    (dicatat di log hari itu).
  - Bila 0 token lolos, hari itu **dilewati (skipped)** dan dicatat — bukan error.

## Field per token (disimpan di `tokens`)

| Field | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date (YYYY-MM-DD, WIB) | Hari challenge |
| `token_mint` | string | Alamat mint Solana |
| `pool_address` | string | Alamat pool |
| `symbol` | string \| null | Simbol token |
| `name` | string \| null | Nama token |
| `pool_created_at` | timestamp | Waktu pool pertama terlihat |
| `liquidity_usd_open` | number | Reserve USD saat challenge dibuka |
| `price_usd_open` | number | Harga USD saat challenge dibuka |
| `fdv_usd_open` | number \| null | Fully diluted valuation saat buka |
| `volume_24h_open` | number \| null | Volume 24 jam saat buka |
| `mint_authority` | string \| null | Alamat mint authority (bila ada) |
| `freeze_authority` | string \| null | Alamat freeze authority (bila ada) |
| `gt_score` | number \| null | GT Score bila tersedia |

## Jadwal harian (WIB)

| Waktu | Kejadian |
|-------|----------|
| 09:00 | Challenge hari D dibuka; daftar token diambil dari CoinGecko dan dibekukan |
| 09:00–12:00 | Jendela prediksi (lihat C2) |
| 12:00 | Prediksi ditutup; commit Solana harus sudah tercatat (lihat C3) |
| D+1 09:00 | Evaluasi T+24 (lihat C4) |
