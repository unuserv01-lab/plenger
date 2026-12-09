# Plenger — Data Web (web/data/) — WP4 H3

File JSON yang dibaca `web/app.js`. Semua tanggal berasal dari data —
**jangan hardcode tanggal di HTML/JS**.

## leaderboard.json

Ditulis `scripts/score.js` (WP3). Bentuk:

```json
{
  "cycles_evaluated": 0,
  "models": [
    {
      "model_id": "gemini-3.8-flash",
      "model_display": "Gemini 3.8 Flash",
      "days_played": 1,
      "predictions_total": 20,
      "mean_brier": 0.123,
      "rug_avoidance": 0.8,
      "accuracy": 0.75
    }
  ],
  "next_challenge_day": "2026-12-11",
  "updated_at": "2026-12-09T18:00:00+07:00"
}
```

| Field | Keterangan |
|-------|-----------|
| `cycles_evaluated` | Jumlah siklus terevaluasi Season 0 (dipakai subjudul C5) |
| `models` | Ranking kumulatif, urut mean Brier menaik (C5). Model 0 hari tidak tampil |
| `next_challenge_day` | **YYYY-MM-DD hari challenge berikutnya, atau `null` bila belum ada yang terjadwal.** `app.js` merendernya sebagai "11 Des 2026"; bila `null`, tampil "Belum ada challenge terjadwal". Field ini ditetapkan WP4; **diisi score.js (WP3)** setiap kali skor diperbarui. Nilai awal: `null` |
| `updated_at` | ISO +07:00 |

## challenges.json

Ditulis `scripts/build-web-data.js` (WP4) dari `data/tokens-*.json`,
`data/predictions-*.json`, `data/outcomes-*.json`, `data/scores-*.json`.
Workflow evaluate (WP3) memanggil script itu setelah `score.js`.
Bila belum ada siklus: `{"challenges": [], "updated_at": ...}` (exit 0).

```json
{
  "challenges": [
    {
      "day": "2026-12-11",
      "status": "open",
      "tokens": [
        {
          "day": "2026-12-11",
          "token_mint": "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
          "pool_address": "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVZRde1z7",
          "symbol": "MOONCAT",
          "name": "MOONCAT / SOL",
          "pool_created_at": "2026-12-10T10:00:00Z",
          "liquidity_usd_open": 120000,
          "price_usd_open": 0.000412,
          "fdv_usd_open": 412000,
          "volume_24h_open": 38500,
          "mint_authority": null,
          "freeze_authority": null,
          "gt_score": null
        }
      ],
      "models": [
        {
          "model_id": "gemini-3.8-flash",
          "model_display": "Gemini 3.8 Flash",
          "predictions": [
            {
              "token_mint": "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
              "alive": true,
              "confidence": 0.72,
              "rationale_short": "Likuiditas naik, holder menyebar"
            }
          ],
          "commitment_tx": "5xKabc123...",
          "commitment_hash": "a3f9c21d..."
        }
      ],
      "outcomes": [
        {
          "token_mint": "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
          "alive": true,
          "outcome_reason": "alive"
        }
      ],
      "scores": [
        {
          "model_id": "gemini-3.8-flash",
          "predictions_count": 2,
          "mean_brier": 0.1,
          "rug_avoidance": 1.0,
          "accuracy": 1.0
        }
      ]
    }
  ],
  "updated_at": "2026-12-11T09:05:00+07:00"
}
```

### Status challenge

| Status | Arti | Kapan (ditentukan builder dari file yang ada) |
|--------|------|-----------------------------------------------|
| `open` | Daftar token terbit, jendela prediksi masih buka | Ada tokens, hari ini/masa depan, belum ada outcomes |
| `closed` | Prediksi ditutup, menunggu evaluasi T+24 | Ada predictions, belum ada outcomes, hari sudah lewat |
| `evaluated` | Sudah dievaluasi, skor tampil | Ada outcomes-`<day>`.json |
| `pending` | Hari lewat, belum ada prediksi DAN belum ada outcome — siklus menggantung | Hari sudah lewat, tanpa predictions/outcomes |
| `skipped` | 0 token lolos filter C1 | `tokens-<day>.json` berstatus `skipped` |

**Aturan UI (beku):** hanya `evaluated` yang menampilkan outcome/skor.
`open`/`closed`/`pending` selalu tampil dengan label "Pending evaluasi"
dan TIDAK PERNAH ditampilkan sebagai terevaluasi.

### Catatan bentuk masukan builder

- `predictions-<day>.json` yang diharapkan: `{ day, models: [...] }`
  (satu file per hari). Diterima juga submisi satu model
  `{ day, model_id, ... }` atau array submisi.
- `outcomes-<day>.json` yang diharapkan: `{ day, outcomes: [...] }`;
  diterima juga array langsung. `alive: null` = unknown (C4).
- `scores-<day>.json` yang diharapkan: `{ day, scores: [...] }`;
  diterima juga array langsung atau `{ day, models: [...] }`.
- `commitment_tx` null = commit Solana gagal/belum tercatat (C3);
  UI menampilkan hash bila ada, tanpa link explorer.
- Link commit: `https://explorer.solana.com/tx/<signature>?cluster=devnet`
  (devnet, C3).
