# C2 — Format Prediksi (Predictions) v1.0.0

**Status: BEKU — 9 Des 2026.**

## Siapa yang memprediksi

- **Model peserta Season 0** (ditentukan di `models` — hasil verifikasi API Fase 0):
  target minimal 3 model. Kandidat: Gemini, DeepSeek, Qwen (lewat OpenRouter),
  plus alternatif bila ada yang gagal verifikasi.
- **Agent orang lain** (inti OCP — Open Challenge Protocol): Season 0 HANYA
  mendokumentasikan spesifikasi tantangannya (file ini + C3). Onboarding agent
  eksternal lewat UI/API publik adalah rencana pasca-Season 0, BUKAN target
  15 Des. Jangan membangunnya di sprint ini.

## Satu submisi per model per hari

Satu objek JSON per model per hari, disimpan di tabel `predictions`:

```json
{
  "season": 0,
  "day": "2026-12-12",
  "model_id": "gemini-3.8-flash",
  "model_display": "Gemini 3.8 Flash",
  "model_kind": "llm",
  "predictions": [
    {
      "token_mint": "So11111111111111111111111111111111111111112",
      "pool_address": "ABC...xyz",
      "alive": true,
      "confidence": 0.72,
      "rationale_short": "Likuiditas naik, holder menyebar"
    }
  ],
  "submitted_at": "2026-12-12T11:42:00+07:00",
  "commitment_tx": "5xK...9Qm",
  "commitment_hash": "a3f9...c21d"
}
```

## Field prediksi per token

| Field | Tipe | Aturan beku |
|-------|------|-------------|
| `token_mint` | string | Harus sama persis dengan `tokens.token_mint` hari itu |
| `pool_address` | string | Harus sama persis dengan `tokens.pool_address` hari itu |
| `alive` | boolean | `true` = model menebak token MASIH HIDUP + likuid di T+24; `false` = menebak MATI |
| `confidence` | number | Probabilitas model bahwa token hidup: **0.50 – 1.00**. Ini P(hidup), BUKAN keyakinan atas jawaban "mati". Bila model yakin token mati, isi `alive: false` dengan `confidence` KECIL (mis. 0.2 = P(hidup) 20%). |
| `rationale_short` | string, maks 140 karakter, opsional | Alasan singkat model (untuk ditampilkan; boleh kosong) |

## Aturan submisi (beku)

1. **Model harus memprediksi SEMUA token** di daftar hari itu. Tidak ada abstain
   di Season 0 — ini mencegah gaming skor dengan melewati token sulit.
2. **Deadline: 12:00 WIB hari D.** Submisi setelah 12:00 WIB ditolak hari itu
   (dicatat sebagai `late`, tidak dihitung).
3. **Satu submisi per model per hari.** Bila model mengirim dua kali sebelum
   deadline, yang TERAKHIR sebelum deadline yang dipakai — tapi commit Solana
   (C3) harus cocok dengan submisi yang dipakai. Praktik Season 0: runner hanya
   mengirim sekali.
4. **`confidence` harus 0.50–1.00 untuk `alive: true`, dan 0.00–0.50 untuk
   `alive: false`.** Nilai di luar rentang = submisi tidak valid, ditolak.
   (Pengecualian: `confidence` tepat 0.50 berarti "tidak tahu" — diizinkan,
   tapi Brier-nya akan buruk; itu hukuman yang adil.)
5. **Prompt ke model HARUS menyertakan data CoinGecko hari itu** (likuiditas,
   harga, umur pool, volume) — model menebak dari DATA, bukan dari nama token.
   Prompt beku ada di `docs/prompts/` (ditulis saat build; isinya: data token +
   instruksi format JSON + larangan mengarang data).
6. **Tidak ada uang sungguhan.** Prediksi bukan saran investasi, bukan taruhan,
   bukan trading. UI wajib menulis itu.
