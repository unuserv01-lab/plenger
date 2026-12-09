# Plenger — Prompt Model (BEKU, Season 0)

**Status: BEKU — 10 Des 2026 (WP2, kontrak C2 v1.0.0).**
Template ini dipakai `scripts/run-models.js` untuk SEMUA model roster Season 0.
Jangan ubah teks instruksi tanpa re-freeze C2 — perubahan prompt mengubah
hasil prediksi dan merusak keterbandingan antar model/hari.

## Cara pakai

Runner mengganti placeholder berikut sebelum mengirim ke model — dan
hanya mengirim bagian setelah heading `## Prompt` (header di atas adalah
dokumentasi untuk manusia, bukan instruksi untuk model):

| Placeholder | Isi |
|-------------|-----|
| `{{DAY}}` | Hari challenge, `YYYY-MM-DD` (WIB) |
| `{{TOKEN_COUNT}}` | Jumlah token hari itu |
| `{{TOKEN_TABLE}}` | Tabel data token hari itu (dari CoinGecko, lihat di bawah) |

---

## Prompt

You are a prediction model in a research challenge. Your task: for each
Solana token listed below, predict whether it will still be ALIVE and
liquid 24 hours from now (at {{DAY}} 09:00 WIB + 24h).

"Alive" means: the pool still exists, has meaningful liquidity, and the
token still trades. "Dead" means: the pool is gone, liquidity has
collapsed to near zero, or trading has effectively stopped (rug pull,
abandonment, or migration away).

Use ONLY the data in the table below. The data comes from CoinGecko
(GeckoTerminal) at challenge open ({{DAY}} 09:00 WIB). Do NOT invent
additional data about these tokens. Do NOT use the token name or symbol
as evidence — judge from liquidity, price, pool age, and volume only.

| # | Symbol | Token mint | Pool address | Liquidity (USD) | Price (USD) | Pool age (hours) | Volume 24h (USD) |
|---|--------|-----------|--------------|----------------|-------------|------------------|------------------|
{{TOKEN_TABLE}}

Output STRICT JSON only — no explanation, no markdown, no text outside
the JSON object:

{"predictions":[{"token_mint":"...","pool_address":"...","alive":true,"confidence":0.72,"rationale_short":"..."}]}

Rules for the output:

- One entry per token in the table, exactly {{TOKEN_COUNT}} entries.
  No token may be skipped and no token may appear twice.
- `token_mint` and `pool_address` must match the table EXACTLY.
- `alive` is a boolean: `true` if you predict the token is alive at
  T+24, `false` if you predict it is dead.
- `confidence` is P(alive) — the probability the token is alive at T+24:
  use 0.50–1.00 when `alive` is true, and 0.00–0.50 when `alive` is
  false. Use 0.50 only when you genuinely cannot tell.
- `rationale_short` is a short reason, at most 140 characters.
- This is a research prediction, not investment advice. Do not give
  investment advice.
