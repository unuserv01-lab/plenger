# fetch-tokens.js — Catatan (Plenger Hari 1, kontrak C1 v1.1.0)

> **12 Des 2026 — v1.1.0:** sumber daftar token sekarang
> `GET /onchain/pools/megafilter` (lihat `contracts/C1-tokens.md`). Retry
> mencakup 408 dan timeout 30 dtk, `--max-pages` default 25. Catatan
> `new_pools` di bawah adalah riwayat v1.0.0. Megafilter **belum** diuji
> live saat ditulis. Uji lewat workflow `fetch-tokens` dengan `dry_run`.

Script: `scripts/fetch-tokens.js` — Node.js ≥ 20, plain JavaScript,
hanya `fetch` bawaan Node (tanpa dependensi tambahan).
Mengambil pool baru Solana dari CoinGecko Pro API (`GET
/onchain/networks/solana/new_pools`), menyaring sesuai C1, menyimpan
daftar token challenge hari D ke file JSON dan (bila env Supabase ada)
upsert ke tabel `tokens`.

## Cara pakai

```bash
# Live (butuh COINGECKO_API_KEY)
node scripts/fetch-tokens.js --day 2026-12-10

# Uji dengan fixture (tanpa kunci API)
node scripts/fetch-tokens.js --fixture scripts/fixtures/new-pools-sample.json --day 2026-12-10

# Opsi lain
node scripts/fetch-tokens.js --day 2026-12-10 --out data/tokens-2026-12-10.json --max-pages 1500
```

Argumen:

| Argumen | Default | Keterangan |
|---------|---------|-----------|
| `--day YYYY-MM-DD` | hari ini WIB (Asia/Jakarta) | Hari challenge D |
| `--fixture <path>` | — | Mode uji: baca respons dari file lokal, tanpa kunci API, satu halaman (tanpa paginasi) supaya deterministik |
| `--out <path>` | `data/tokens-<day>.json` | File JSON hasil |
| `--max-pages N` | 1500 | Batas halaman new_pools yang dipindai; pemindaian berhenti lebih awal bila `pool_created_at` sudah lebih tua dari awal jendela |

## Env vars (server-side saja — JANGAN pernah di-log nilainya)

| Nama | Wajib? | Keterangan |
|------|--------|-----------|
| `COINGECKO_API_KEY` | Ya, kecuali mode `--fixture` | Kunci CoinGecko Pro (Analyst). Bila tidak diset, script berhenti dengan pesan `COINGECKO_API_KEY tidak diset` (nilai kunci tidak pernah dicetak). |
| `SUPABASE_URL` | Tidak | Bila ada bersama `SUPABASE_SERVICE_KEY`, token di-upsert ke tabel `tokens` via REST (`on_conflict=day,token_mint`). Bila tidak ada, hanya file JSON lokal yang ditulis. |
| `SUPABASE_SERVICE_KEY` | Tidak | Service-role key (tulis). Bukan anon key. |

## Logika (C1 persis)

- Jendela challenge: `[D-1 09:00 WIB, D 09:00 WIB)` berdasarkan
  `pool_created_at` (09:00 WIB = 02:00 UTC).
- Filter: `reserve_in_usd >= $5.000`; dedupe per pool address; urut
  likuiditas menurun; maks 20 token.
- Simbol token: diambil dari `attributes.name` dengan split `' / '`
  (bagian pertama, mis. `"RedGirl$ / SOL"` → `"RedGirl$"`).
  TIDAK ada panggilan endpoint token terpisah di H1.
- `token_mint`: dari `relationships.base_token.data.id` tanpa prefix
  `solana_`. `mint_authority` / `freeze_authority` / `gt_score`:
  `null` bila tidak tersedia di respons new_pools — tidak dikarang.
- 0 token lolos → `status: 'skipped'`, BUKAN error (exit 0).
- API gagal → retry 2x dengan backoff 1 dtk lalu 3 dtk (hanya pada
  429 / 5xx / galat jaringan), lalu exit 1 dengan pesan error jelas.
  Error lain (mis. 401) langsung gagal tanpa retry.

## Pemindaian live — laju pool baru SANGAT tinggi

Verifikasi live koordinator 9 Des 2026: halaman 1 (20 pool) hanya
mencakup 87 detik (11:13:30–11:14:57Z), ≈ 14 pool/menit → jendela
24 jam ≈ **~1000 halaman**. Karena itu script TIDAK membatasi
paginasi ke 5 halaman: pemindaian jalan sampai `pool_created_at` <
awal jendela ATAU `--max-pages` (default 1500), dengan log progres
tiap 50 halaman (halaman ke-N, `pool_created_at` tertua sejauh ini,
jumlah lolos filter sejauh ini).

Estimasi biaya: **~1000 panggilan/hari**, dalam batas Analyst
(500/menit), durasi **~3–5 menit**. Ini yang membuat C1 tetap
dipatuhi tanpa re-freeze. Bila pemindaian terbukti terlalu lambat
di praktik, ajukan re-freeze (mis. persempit jendela) — jangan ubah
kontrak sendiri.

Filter likuiditas live terkonfirmasi bekerja: 4 dari 20 pool halaman 1
lolos ≥ $5.000 (likuiditas tertinggi 74.483, 31.907, 7.361, 6.294).

## Output JSON

```json
{
  "day": "2026-12-10",
  "status": "open",
  "fetched_count": 8,
  "filtered_count": 4,
  "pages_scanned": 1,
  "scan_seconds": 0,
  "discarded": { "too_old": 1, "too_new": 1, "low_liquidity": 1, "duplicate": 1, "invalid": 0 },
  "window": { "start_wib": "2026-12-09T02:00:00.000Z", "end_wib": "2026-12-10T02:00:00.000Z" },
  "tokens": [ { "day": "...", "token_mint": "...", "pool_address": "...", "symbol": "...", "name": "...", "pool_created_at": "...", "liquidity_usd_open": 0, "price_usd_open": 0, "fdv_usd_open": 0, "volume_24h_open": 0, "mint_authority": null, "freeze_authority": null, "gt_score": null } ]
}
```

Ringkasan yang sama juga dicetak ke stdout (hari, jumlah diambil,
jumlah lolos, halaman dipindai, durasi pindai, daftar token ringkas:
simbol, 8 karakter pertama mint, likuiditas).

## Cara uji fixture

```bash
node --check scripts/fetch-tokens.js
node scripts/fetch-tokens.js --fixture scripts/fixtures/new-pools-sample.json --day 2026-12-10 --out /tmp/plenger-test-tokens.json
```

Fixture (`scripts/fixtures/new-pools-sample.json`): 8 pool untuk hari
uji 2026-12-10 (jendela 2026-12-09 09:00 WIB s.d. 2026-12-10 09:00 WIB):
4 di dalam jendela dengan likuiditas ≥ $5.000, 1 terlalu tua
(2026-12-08), 1 likuiditas $3.200 (< $5.000), 1 duplikat alamat pool,
1 tepat di batas akhir jendela (2026-12-10 02:00:00Z = 09:00 WIB,
di luar jendela karena jendela ujung-atas eksklusif).

## Status verifikasi C1

- **SUDAH teruji dengan fixture** (10 Des 2026, Node v24.22.1):
  `node --check` lolos; uji fixture menghasilkan `status: open`,
  `fetched_count: 8`, `filtered_count: 4`, `pages_scanned: 1`,
  `scan_seconds: 0`, terbuang: terlalu tua 1, terlalu baru 1,
  likuiditas rendah 1, duplikat 1, tidak valid 0. Token lolos:
  MOONCAT ($120.000), SOLPEPE ($45.000), LONGTAIL ($8.200),
  MINLIQ ($5.100) — urut likuiditas menurun, simbol diekstrak dari
  `name` dengan benar.
- **Kunci CoinGecko SUDAH terverifikasi (koreksi 9 Des 2026 ~18:20 WIB):**
  kunci Analyst dipegang konektor `custom.coingecko` (bukan sebagai login
  situs — itu sebabnya `credentials.list` untuk coingecko.com kosong).
  Koordinator membuktikan lewat helper konektor:
  `ping` → `{"gecko_says": "(V3) To the Moon!"}` dan
  `GET /onchain/networks/solana/new_pools` halaman 1 → 20 pool live.
  Bentuk respons live cocok dengan yang dipakai script ini (termasuk
  `name` berbentuk `"SYMBOL / SOL"` dan dex mis. `pump-fun`).
- **Script teruji dengan data live (tanpa kunci di env):** koordinator
  menjalankan script ini dengan mode `--fixture` memakai respons live
  halaman 1 yang diambil lewat helper konektor — hasil: `status: open`,
  `fetched_count: 20`, `filtered_count: 4` (GTA6 $74.483, PQM $31.907,
  lptp $7.361, lptp $6.294; 16 terbuang karena likuiditas < $5.000).
  Logika parsing + filter C1 terbukti bekerja pada data sungguhan.
- **BELUM live end-to-end dari script ini:** panggilan HTTP langsung +
  paginasi penuh (~1000 halaman) + upsert Supabase belum dijalankan —
  butuh `COINGECKO_API_KEY` di env (GitHub Actions secret / `.env`,
  JANGAN commit) dan proyek Supabase. **Jangan klaim live sebelum
  uji itu selesai.**
- Skema Supabase (`supabase/schema.sql`): 6 tabel + RLS + seed
  roster Season 0 sudah ditulis; belum dieksekusi di proyek Supabase
  (proyek Supabase Plenger belum dibuat/dikonfirmasi) — jalankan file
  itu di SQL Editor saat proyek siap.
- `npm install` bersih (51 paket, Node v24.22.1).
