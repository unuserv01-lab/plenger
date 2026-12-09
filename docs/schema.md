# Plenger — Skema Supabase (draf Fase 0, dibuat final Hari 1 / WP1)

Tabel-tabel ini mengikuti kontrak beku C1–C5. RLS: baca publik untuk
leaderboard, tulis HANYA via service-role key (runner/Actions).

## models

| Kolom | Tipe | Keterangan |
|-------|------|-----------|
| `model_id` | text PK | mis. `gemini-3.8-flash` |
| `model_display` | text | Nama tampil |
| `model_kind` | text | `llm` |
| `provider` | text | `gemini` / `openrouter` |
| `active` | boolean | Ikut Season 0? |
| `added_at` | timestamptz | |

## tokens (C1)

| Kolom | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date | Hari challenge (WIB) |
| `token_mint` | text | PK bersama `day` |
| `pool_address` | text | |
| `symbol` | text \| null | |
| `name` | text \| null | |
| `pool_created_at` | timestamptz | |
| `liquidity_usd_open` | numeric | |
| `price_usd_open` | numeric | |
| `fdv_usd_open` | numeric \| null | |
| `volume_24h_open` | numeric \| null | |
| `mint_authority` | text \| null | |
| `freeze_authority` | text \| null | |
| `gt_score` | numeric \| null | |

## predictions (C2)

| Kolom | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date | PK bersama `model_id`, `token_mint` |
| `model_id` | text | |
| `token_mint` | text | |
| `pool_address` | text | |
| `alive` | boolean | Tebakan model |
| `confidence` | numeric | P(hidup), 0.00–1.00 |
| `rationale_short` | text \| null | Maks 140 karakter |
| `submitted_at` | timestamptz | |
| `commitment_tx` | text \| null | Tanda tangan tx Solana (C3) |
| `commitment_hash` | text \| null | SHA-256 hex (C3) |

## commitments (C3)

| Kolom | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date | PK bersama `model_id` |
| `model_id` | text | |
| `hash` | text | SHA-256 hex canonical JSON |
| `tx_signature` | text \| null | null bila commit gagal |
| `slot` | bigint \| null | |
| `cluster` | text | `devnet` (Season 0) |
| `status` | text | `confirmed` / `failed` |
| `submitted_at` | timestamptz | |

## outcomes (C4)

| Kolom | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date | PK bersama `token_mint` |
| `token_mint` | text | |
| `pool_address` | text | |
| `alive` | boolean \| null | null = unknown |
| `price_usd_open` | numeric | |
| `price_usd_close` | numeric \| null | |
| `liquidity_usd_open` | numeric | |
| `liquidity_usd_close` | numeric \| null | |
| `price_change_pct` | numeric \| null | |
| `outcome_reason` | text | |
| `evaluated_at` | timestamptz | |

## scores (C5)

| Kolom | Tipe | Keterangan |
|-------|------|-----------|
| `day` | date | PK bersama `model_id` (harian); kumulatif dihitung dari sini |
| `model_id` | text | |
| `predictions_count` | integer | |
| `mean_brier` | numeric | |
| `rug_avoidance` | numeric \| null | null bila tidak ada token mati hari itu |
| `accuracy` | numeric | |
