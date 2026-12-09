# C4 — Evaluasi T+24 Jam (Evaluation) v1.0.0

**Status: BEKU — 9 Des 2026.**

## Kapan dan dari mana

- Evaluasi jalan **09:00 WIB hari D+1** — tepat 24 jam setelah challenge
  hari D dibuka (T+24).
- Data diambil dari CoinGecko Pro API yang sama seperti C1 (server-side):
  `GET /onchain/networks/solana/pools/{pool_address}` per token, dilengkapi
  `GET /onchain/networks/solana/tokens/{token_address}` bila perlu.
- Field yang dibaca saat evaluasi: `price_usd`, `liquidity_usd` (reserve),
  `volume_24h`, dan status keberadaan pool/token (masih ada / hilang).

## Definisi "HIDUP" vs "MATI" (beku)

Token dinyatakan **HIDUP** (`alive: true`) di T+24 bila SEMUA kondisi ini
terpenuhi:

| # | Kondisi | Ambang beku |
|---|---------|-------------|
| 1 | Pool masih ada dan bisa dibaca di CoinGecko | ya |
| 2 | Likuiditas pool (reserve USD) | **≥ $1.000** |
| 3 | Harga USD | **> 0** (masih ada harga) |

Token dinyatakan **MATI** (`alive: false`) bila SATU SAJA kondisi di atas gagal:
pool hilang/tidak terbaca, likuiditas < $1.000, atau harga 0/tidak ada.

**Yang sengaja TIDAK dipakai sebagai syarat hidup/mati:**
- Performa harga (naik/turun berapa %). Token boleh turun 90% dan tetap
  "hidup" — tantangan ini soal bertahan + likuid, bukan soal cuan.
  Harga hanya dicatat sebagai data, bukan penentu hidup/mati.
- Volume 24 jam. Volume dicatat, tapi volume 0 saja tidak membunuh token
  selama likuiditas masih ≥ $1.000.

**Kenapa ambang mati ($1.000) lebih rendah dari ambang masuk ($5.000 di C1)?**
Karena token long tail wajar menyusut dalam 24 jam. Ambang mati yang sama
dengan ambang masuk akan menghukum penyusutan normal sebagai "rug".
$1.000 adalah garis "masih ada yang peduli" vs "sudah ditinggalkan".

## Data hilang (beku)

Bila data CoinGecko untuk sebuah token TIDAK tersedia saat evaluasi
(API error, pool tidak ditemukan, respons kosong):

- Outcome token itu = **`unknown` (null)** — BUKAN hidup, BUKAN mati.
- Token itu **dikeluarkan dari skor hari itu** untuk SEMUA model
  (tidak menghukum model atas kegagalan data).
- Alasan dicatat di `outcomes.outcome_reason` (mis. `api_error`,
  `pool_not_found`, `empty_response`).
- Evaluator retry 3x (jeda 5 menit) sebelum menyatakan unknown.

## Record hasil (disimpan di `outcomes`)

| Field | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date | Hari challenge yang dievaluasi |
| `token_mint` | string | Sama seperti C1 |
| `pool_address` | string | Sama seperti C1 |
| `alive` | boolean \| null | `true`/`false`/`null` (unknown) |
| `price_usd_open` | number | Dari C1 |
| `price_usd_close` | number \| null | Harga di T+24 |
| `liquidity_usd_open` | number | Dari C1 |
| `liquidity_usd_close` | number \| null | Likuiditas di T+24 |
| `price_change_pct` | number \| null | (close-open)/open × 100 — data saja |
| `outcome_reason` | string | `alive` / `dead_liquidity` / `dead_price` / `dead_pool_gone` / `unknown_api_error` / dst. |
| `evaluated_at` | timestamp | Waktu evaluasi |
