# Plenger — Catatan Evaluasi Harian (C4 + C5)

**Dibuat: 9 Des 2026 (H3, WP3). Kontrak C4–C5 v1.0.0 BEKU — tidak diubah.**

## Yang dibangun

| File | Isi |
|------|-----|
| `scripts/evaluate.js` | Evaluator T+24 (C4): baca pool tiap token di CoinGecko, klasifikasi HIDUP/MATI/unknown, tulis `data/outcomes-<day>.json` + upsert tabel `outcomes` bila service key ada |
| `scripts/score.js` | Skoring harian (C5) + rebuild `web/data/leaderboard.json` kumulatif; tulis `data/scores-<day>.json` + upsert tabel `scores` bila service key ada |
| `.github/workflows/evaluate.yml` | Cron 02:00 UTC (= 09:00 WIB D+1) + `workflow_dispatch` (input `day`): evaluate → score → build-web-data (WP4) → commit `data/*.json` + `web/data/*.json` ke main |
| `scripts/fixtures/evaluate-sample.json` | Fixture evaluasi hari 2026-12-10: 3 token (1 hidup, 1 mati likuiditas, 1 unknown) |
| `scripts/fixtures/score-sample.json` | Fixture prediksi hari 2026-12-10: 2 model × 3 token (1 token unknown → dikeluarkan) |

## Cara pakai

```bash
# Evaluasi (default --day = kemarin WIB; mode live butuh COINGECKO_API_KEY)
node scripts/evaluate.js --day 2026-12-10
node scripts/evaluate.js --day 2026-12-10 --fixture scripts/fixtures/evaluate-sample.json

# Skor (default --day = kemarin WIB; --fixture-dir berisi predictions-<day>.json + outcomes-<day>.json)
node scripts/score.js --day 2026-12-10 --fixture-dir data
```

Env (server-side saja, **JANGAN pernah di-log nilainya** — kedua script
hanya mencetak pesan "tidak diset" tanpa nilai):
`COINGECKO_API_KEY`, `SUPABASE_URL` + `SUPABASE_SERVICE_KEY`,
`EVAL_RETRY_DELAY_MS` (opsional, override jeda retry 5 menit — testing saja).

## Keputusan yang diambil di H3 (bukan di kontrak — dicatat di sini)

1. **`dead_pool_gone` vs `unknown_pool_not_found`.** C4 menyebut keduanya
   tanpa aturan pembeda. Aturan H3: pool 404 di
   `GET /onchain/networks/solana/pools/{pool}` LALU token-nya juga 404 di
   `GET /onchain/networks/solana/tokens/{mint}` = pool benar-benar hilang
   → `dead_pool_gone` (MATI). Bila token masih ada tapi pool 404 = data
   tidak konsisten → `unknown_pool_not_found` (unknown, jangan hukum
   model). Bila cek token gagal (5xx/jaringan) → unknown juga.
   Di mode fixture, keduanya ditulis eksplisit
   (`{error:"pool_gone"}` / `{error:"pool_not_found"}`).
2. **Prioritas alasan mati:** likuiditas dulu, lalu harga. Token dengan
   likuiditas < $1.000 DAN harga 0 → `dead_liquidity`.
3. **Retry = 3x setelah percobaan pertama** (total 4 percobaan), jeda
   5 menit, hanya untuk 429 / 5xx / galat jaringan / respons kosong.
   404 tidak di-retry (langsung tiebreaker token). 401/403 = galat
   konfigurasi → seluruh run gagal (exit 1), bukan unknown per token.
4. **Format `predictions-<day>.json`** (ditulis `run-models.js`, WP2):
   `{day, season, predictions: [{model_id, token_mint, pool_address,
   alive, confidence, ...}]}`. Parser `score.js` juga menerima array
   baris langsung dan `{models: [{model_id, predictions: [...]}]}`.
5. **Leaderboard kumulatif memakai jumlah Brier individual**, bukan
   rata-rata dari rata-rata harian: tiap `scores-<day>.json` menyimpan
   `sum_brier` + `brier_count` (+ `dead_correct`/`dead_total`/
   `correct_count`) sebagai field tambahan (file saja, bukan kolom tabel
   `scores`). Mean kumulatif = total sum / total count.
6. **`next_challenge_day`** = hari challenge terbaru yang sudah ada
   `data/tokens-<day>.json`-nya tapi belum punya skor; `null` bila
   tidak ada. Bila Supabase tersedia, hari token dari tabel `tokens`
   juga dipertimbangkan.
7. **Workflow memanggil `scripts/build-web-data.js` (WP4) dengan guard:**
   bila file belum ada saat workflow jalan, langkah itu dilewati dengan
   pesan (bukan gagal) — supaya evaluasi+skor tetap jalan sebelum WP4
   mendarat.

## CATATAN JUJUR — baca sebelum percaya hasil

1. **Evaluator BELUM teruji data nyata.** Semua uji di bawah memakai
   fixture. Yang SUDAH terverifikasi live (9 Des 2026, via helper
   konektor CoinGecko): `GET /onchain/networks/solana/pools/{address}`
   mengembalikan `data.attributes.base_token_price_usd` (string),
   `reserve_in_usd` (string), `volume_usd.h24`; alamat pool/token
   tak dikenal → HTTP 404. Tapi jalur live `evaluate.js` (fetch +
   retry + tiebreaker token) **belum pernah dieksekusi end-to-end**
   karena kunci CoinGecko dipegang konektor dan tidak tersedia sebagai
   env di shell ini — uji live pertama adalah Siklus 1 (12 Des).
2. **Supabase BELUM teruji.** `SUPABASE_URL`/`SUPABASE_SERVICE_KEY`
   tidak diset di shell ini, jadi semua uji hanya menulis file JSON
   lokal; jalur upsert REST (mengikuti pola `fetch-tokens.js` yang
   sama) belum dieksekusi terhadap proyek "plenger" yang sebenarnya.
3. **Vercel BELUM punya integrasi git.** Workflow di atas commit
   `data/*.json` + `web/data/*.json` ke `main`, tapi itu **TIDAK
   otomatis me-redeploy situs live** — deploy H1 memakai file inline
   manual dari `web/` (lihat `docs/deploy-notes.md`). Redeploy tetap
   manual (parent via konektor Vercel) sampai integrasi git
   disambungkan. Jangan klaim situs ikut ter-update otomatis.
4. **Workflow belum pernah jalan di GitHub Actions** (belum di-push —
   koordinator yang push). Validasi yang dilakukan: sintaks YAML lolos
   `yaml.safe_load`; langkah `npm ci` mengandalkan `package.json` +
   `package-lock.json` yang sudah ada di repo.

## Hitungan tangan — hari sampel 2026-12-10

### Evaluate (fixture `evaluate-sample.json`)

| Token | Buka | Tutup | Hasil | `price_change_pct` (tangan) |
|-------|------|-------|-------|------------------------------|
| MOONCAT | harga 0,000412; liq $120.000 | harga 0,0005; liq $95.000 | `alive` (liq ≥ $1.000, harga > 0) | (0,0005−0,000412)/0,000412×100 = **21,359223** |
| SOLPEPE | harga 0,0000231; liq $45.000 | harga 0,00001; liq $800 | `dead_liquidity` (liq < $1.000) | (0,00001−0,0000231)/0,0000231×100 = **−56,709957** |
| LONGTAIL | harga 0,0000082; liq $8.200 | API error | `unknown_api_error` (`alive: null`) | null |

### Score (fixture `score-sample.json`; LONGTAIL dikeluarkan — unknown)

Brier = (confidence − outcome)², outcome 1 = hidup, 0 = mati.
Prediksi "mati" = confidence < 0,50.

| Model | Brier per prediksi | mean_brier | rug_avoidance | accuracy |
|-------|--------------------|------------|---------------|----------|
| gemini-3.8-flash (0,9 hidup; 0,8 mati) | (0,9−1)² = 0,01 ; (0,8−0)² = 0,64 | (0,01+0,64)/2 = **0,325** | 0/1 = **0** (SOLPEPE diprediksi hidup) | 1/2 = **0,5** |
| google/gemma-4-31b-it:free (0,4 hidup; 0,2 mati) | (0,4−1)² = 0,36 ; (0,2−0)² = 0,04 | (0,36+0,04)/2 = **0,20** | 1/1 = **1** | 1/2 = **0,5** |

Leaderboard hari itu: Gemma #1 (0,20) di atas Gemini #2 (0,325).
`cycles_evaluated: 1`, `next_challenge_day: null` (satu-satunya hari
bertoken sudah terevaluasi).

## Bukti uji (perintah + output nyata, 9 Des 2026 ~18:46 WIB)

Uji dijalankan di `/tmp/plenger-test` (bukan repo `data/`, supaya repo
tetap bersih); asersi independen membandingkan output script dengan
angka hitungan tangan di atas — **SEMUA ASESI LULUS** (14/14).

```bash
$ node scripts/evaluate.js --day 2026-12-10 --fixture scripts/fixtures/evaluate-sample.json \
    --out /tmp/plenger-test/data/outcomes-2026-12-10.json
Mode fixture: 3 token dari scripts/fixtures/evaluate-sample.json
  HIDUP MOONCAT | alive | harga tutup 0.0005 | likuiditas tutup $95000 | perubahan 21.359223%
  MATI  SOLPEPE | dead_liquidity | harga tutup 0.00001 | likuiditas tutup $800 | perubahan -56.709957%
  UNKNOWN LONGTAIL | unknown_api_error
SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).
Hari: 2026-12-10 | HIDUP 1 | MATI 1 | UNKNOWN 1 | total 3

$ node scripts/score.js --day 2026-12-10 --fixture-dir /tmp/plenger-test/data \
    --out /tmp/plenger-test/data/scores-2026-12-10.json \
    --data-dir /tmp/plenger-test/data --web-data-dir /tmp/plenger-test/web-data
Mode fixture-dir: 6 prediksi, 3 outcome hari 2026-12-10
Hari 2026-12-10: 2 model dinilai (dikeluarkan: unknown 2, tanpa outcome 0)
  - gemini-3.8-flash | n=2 | mean_brier=0.325 | rug_avoidance=0 | accuracy=0.5
  - google/gemma-4-31b-it:free | n=2 | mean_brier=0.2 | rug_avoidance=1 | accuracy=0.5
SUPABASE_URL / SUPABASE_SERVICE_KEY tidak diset — lewati upsert Supabase (hanya file JSON lokal).
Leaderboard: 1 siklus terevaluasi, 2 model, next_challenge_day=null
```

Output script **sama persis** dengan hitungan tangan (21,359223;
−56,709957; mean Brier 0,325 / 0,20; rug 0 / 1; akurasi 0,5 / 0,5).

## Uji edge case (fixture di `/tmp/plenger-test/edge/`, tidak di repo)

| Kasus | Hari | Hasil script | Cocok tangan? |
|-------|------|--------------|---------------|
| Semua-mati (2 token: `dead_liquidity` + `dead_pool_gone`) | 2026-12-11 | Gemini mean 0,34 / rug 0,5 / acc 0,5; Gemma 0,125 / rug 1 / acc 1 | Ya. Brier Gemini (0,2−0)²=0,04 + (0,8−0)²=0,64 → 0,34; Gemma 0,16+0,09 → 0,125 |
| Tanpa token mati (2 hidup, harga turun tetap hidup) | 2026-12-12 | Gemini 0,085 / rug **null** / acc 1; Gemma 0,49 / rug **null** / acc 0 | Ya. `rug_avoidance: null` karena `dead_total = 0` |
| Semua-unknown (2 token `unknown_api_error` + `unknown_empty_response`) | 2026-12-13 | `TIDAK ADA skor ditulis — semua prediksi dikeluarkan (unknown 4)`; `scores-2026-12-13.json` berisi `models: []`; leaderboard **tidak berubah** (tetap 3 siklus) | Ya |
| Alasan lain (1 run) | 2026-12-14 | `dead_price` (harga 0, liq $5.000), `unknown_pool_not_found` (error eksplisit + alamat tak ada di fixture), `unknown_empty_response` (null) | Ya |

**Agregat kumulatif (bukti sum-based, bukan mean-of-means):** setelah
3 hari (10–12), Gemma: sum Brier 0,40+0,25+0,49 = 1,14 / 5 prediksi
= **0,228** — sedangkan rata-rata dari mean harian adalah
(0,20+0,125+0,49)/3 = 0,271667 (nilai ini TIDAK dipakai). Gemini:
1,50/6 = **0,25**; rug kumulatif Gemma 3/3 = 1, Gemini 1/3 =
0,333333; akurasi Gemma 3/5 = 0,6, Gemini 4/6 = 0,666667. Semua
cocok dengan output `leaderboard.json` uji. `next_challenge_day`
menjadi `2026-12-13` karena hari itu sudah ada tokennya tapi belum
terevaluasi (skor kosong tidak dihitung sebagai terevaluasi).

Validasi lain: `node --check` kedua script OK; workflow YAML lolos
`yaml.safe_load`; default `--day` = kemarin WIB (terverifikasi:
9 Des → 2026-12-08, dengan peringatan bila fixture day berbeda).
