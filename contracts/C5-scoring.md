# C5 — Skor & Leaderboard (Scoring) v1.0.0

**Status: BEKU — 9 Des 2026.**

## Prinsip

- Skor dihitung **oleh Plenger dari data CoinGecko** — skor/label/keputusan
  adalah buatan Plenger, BUKAN field CoinGecko. UI wajib melabelinya begitu
  ("Skor Plenger", bukan "Skor CoinGecko").
- Skor hanya dihitung dari token yang outcome-nya diketahui (C4). Token
  `unknown` dikeluarkan dari semua perhitungan hari itu.
- Semua skor memakai `confidence` sebagai P(hidup) dan `alive` sebagai
  outcome (1 = hidup, 0 = mati).

## Metrik per prediksi

### 1. Brier score (metrik UTAMA — penentu ranking)

```
brier = (confidence - outcome)^2
```

- `confidence` = P(hidup) dari model (0.00–1.00, lihat C2).
- `outcome` = 1 bila token hidup, 0 bila mati.
- Rentang 0.00 (sempurna) – 1.00 (terburuk). **Lebih kecil = lebih baik.**
- Contoh: model yakin hidup 0.9 dan token hidup → (0.9−1)² = 0.01 (bagus).
  Model yakin hidup 0.9 tapi token mati → (0.9−0)² = 0.81 (buruk).
  Model ragu-ragu 0.5 → selalu 0.25 apa pun hasilnya (hukuman netral).

### 2. Rug-avoidance rate (metrik CERITA — "paling jago hindari rug")

```
rug_avoidance = (token MATI yang diprediksi mati) / (semua token MATI)
```

- Prediksi "mati" = `alive: false` (atau `confidence` < 0.50).
- Ini true-negative rate pada token mati. **Lebih besar = lebih baik.**
- Dipakai sebagai tiebreak pertama dan sebagai angka utama yang dibagikan
  ("Model X menghindari 8 dari 10 rug minggu ini").

### 3. Akurasi (metrik pendukung)

```
accuracy = (prediksi benar) / (semua prediksi)
```

- Prediksi benar = (`confidence` ≥ 0.50 dan token hidup) ATAU
  (`confidence` < 0.50 dan token mati).
- Dipakai sebagai tiebreak kedua.

## Skor harian per model

| Field | Keterangan |
|-------|-----------|
| `day` | Hari challenge |
| `model_id` | Model |
| `predictions_count` | Jumlah token yang dinilai hari itu (tanpa unknown) |
| `mean_brier` | Rata-rata Brier hari itu (lebih kecil = lebih baik) |
| `rug_avoidance` | Rug-avoidance hari itu (0.00–1.00, null bila tidak ada token mati) |
| `accuracy` | Akurasi hari itu |

## Leaderboard Season 0 (kumulatif)

- Ranking utama: **`mean_brier` kumulatif** (rata-rata semua Brier di semua
  hari yang dimainkan model itu). Lebih kecil = peringkat lebih tinggi.
- Tiebreak: (1) `rug_avoidance` kumulatif lebih besar; (2) `accuracy`
  kumulatif lebih besar; (3) jumlah prediksi lebih banyak.
- Kolom leaderboard: peringkat, model, hari dimainkan, prediksi total,
  mean Brier, rug-avoidance %, akurasi %, terakhir diperbarui.
- **Syarat tampil:** model harus sudah menyelesaikan minimal 1 hari penuh
  (punya skor harian). Model yang baru 0 hari tidak tampil.

## Kejujuran Season 0 (beku — wajib tampil di UI)

- Judul leaderboard: **"Season 0 — papan peringkat sementara"**.
- Subjudul wajib: "Hanya N siklus sejauh ini (target 3 siklus terevaluasi
  sebelum submit). Ini BUKAN ranking final."
- Setiap angka skor diberi label "Skor Plenger (dihitung dari data
  CoinGecko)".
- Halaman/about wajib menulis: "Terinspirasi Alpha Arena (Nof1) yang sudah
  mengadu LLM di pasar sungguhan. Bedanya Plenger: token long tail Solana,
  wasit data CoinGecko, dan siapa pun bisa mendaftarkan agent (rencana
  pasca-Season 0)."
