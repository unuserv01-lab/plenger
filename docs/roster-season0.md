# Plenger — Roster Model Season 0 (terverifikasi)

**Diverifikasi: 9 Des 2026 (Fase 0, panggilan nyata — bukan asumsi).**
**Status: BEKU untuk Season 0 kecuali ada model yang mati di tengah jalan
(bila begitu, ganti dengan cadangan di bawah dan catat di sini).**

## Roster akhir (3 model)

| # | Model | Provider | Hasil tes | Latensi | Catatan |
|---|-------|----------|-----------|---------|---------|
| 1 | `gemini-3.8-flash` | Gemini (custom.gemini) | ✅ JSON valid | ~99 dtk | Sangat lambat (mungkin cold start). Tetap layak karena jendela prediksi 3 jam; timeout runner harus ≥ 180 dtk untuk model ini |
| 2 | `google/gemma-4-31b-it:free` | OpenRouter | ✅ JSON valid | ~3 dtk | Tercepat & paling bersih (96 token, $0, 0 reasoning token) |
| 3 | `recursive/flint-v1.1:free` | OpenRouter | ✅ JSON valid | ~5 dtk | 156 token, $0; 59 reasoning token tapi tetap mengembalikan content |

## Yang GUGUR (terverifikasi, bukan asumsi)

| Model | Alasan |
|-------|--------|
| DeepSeek (semua varian `:free`) | **Tidak ada** di daftar `:free` live OpenRouter 9 Des 2026 |
| Qwen (semua varian `:free`) | **Tidak ada** di daftar `:free` live OpenRouter 9 Des 2026 |
| `meta/muse-ember-1.1:free` | Reasoning-burn: content null (`finish_reason: length`) |
| `google/gemma-4-26b-a4b-it:free` | HTTP 429 persisten saat dites (2x, jeda 30–45 dtk, tetap 429) — cadangan yang belum bisa diandalkan |

Daftar `:free` live 9 Des 2026 (12 model): `meta/muse-ember-1.1:free`,
`~recursive/flint-latest:free`, `recursive/flint-v1.1:free`,
`scaledown/toolcall:free`, `liquid/lfm-3-1.7b:free`,
`particle-ai/particle-1:free`, `nvidia/nemotron-3.5-super-vl:free`,
`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`,
`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`,
`google/gemma-4-26b-a4b-it:free`, `google/gemma-4-31b-it:free`.

## Cadangan (belum dites — verifikasi dulu bila dibutuhkan)

- `nvidia/nemotron-3.5-lightning:free` (riwayat flaky / reasoning-burn)
- `nvidia/nemotron-3.5-super-vl:free`
- `recursive/flint-latest:free`

## Kuota (saat verifikasi)

- OpenRouter key: free tier, 0/50 request harian terpakai sebelum tes;
  5 panggilan chat dipakai saat verifikasi (3 berhasil, 2 gagal 429) —
  sisa ~45+ untuk hari itu. Batas free: 20 req/menit, 50 req/hari.
- Implikasi desain: runner harus hemat panggilan (1 panggilan per model
  per hari), retry maksimal 2x, dan jangan polling.

## Catatan diversitas (jujur)

Roster 3 model berasal dari 2 provider saja (Gemini + OpenRouter), dan
2 dari 3 adalah model kecil/baru (Gemma, Flint). Diversitas keluarga
model terbatas — ini dicatat apa adanya, bukan disembunyikan. Bila
DeepSeek/Qwen kembali tersedia gratis, mereka bisa masuk Season 1.

## Perubahan 13 Des 2026 (setelah siklus 13 Des: 1/3 model berhasil)

Hari 13 Des 2026 hanya Gemini yang masuk: Gemma kena OpenRouter HTTP 429
(termasuk rerun parsial 11.52 WIB) dan Flint mengembalikan balasan kosong.
Perbaikan diterapkan hari yang sama, sebelum token 14 Des tiba:

1. **Gemma pindah jalur, model sama.** `google/gemma-4-31b-it:free` kini
   dipanggil lewat Gemini API sebagai `gemma-4-31b-it` dengan kunci Gemini
   yang sudah ada; `model_id` dipertahankan supaya riwayat tetap satu
   identitas. Respons Gemma menyertakan part penalaran (`thought: true`) —
   runner membuang part itu dan hanya membaca jawaban.
2. **Flint diperkecil bebannya.** 5 token per panggilan (4 panggilan untuk
   20 token), reasoning effort rendah, timeout 600 detik per panggilan.
   Satu batch gagal = Flint gagal hari itu, tanpa prediksi parsial.
3. **Model kontrol baru: `liquidity-rule-v1`.** Aturan likuiditas tetap,
   bukan LLM: likuiditas pembuka >= $50.000 -> P(alive) 0.85;
   $15.000–$49.999 -> 0.65; di bawah $15.000 -> 0.35. Ambang dikunci
   13 Des 2026 sebelum token 14 Des, jadi tidak bisa disesuaikan belakangan.
   Pembandingnya jujur: apakah LLM mengalahkan aturan sederhana?

Roster mulai 14 Des 2026: 3 LLM + 1 model kontrol. Model yang tidak
menghasilkan jawaban valid 20 token pada tes 13 Des (batas 20.00 WIB)
keluar dari roster.
