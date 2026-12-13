-- Plenger — Skema Supabase (Hari 1 / WP1)
-- Mengikuti docs/schema.md dan kontrak beku C1–C5 v1.0.0 (9 Des 2026).
-- RLS: baca publik untuk leaderboard; tulis HANYA via service_role key
-- (runner / GitHub Actions). TIDAK ADA kebijakan INSERT/UPDATE/DELETE
-- untuk anon/authenticated — service_role bypass RLS.
-- Cara pakai: jalankan file ini di Supabase SQL Editor (atau psql).
-- Idempotent: CREATE TABLE IF NOT EXISTS + ON CONFLICT DO NOTHING di seed.

-- ---------------------------------------------------------------------------
-- models — roster peserta (lihat docs/roster-season0.md; kontrak C2)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.models (
  model_id      text PRIMARY KEY,
  model_display text NOT NULL,
  model_kind    text NOT NULL DEFAULT 'llm',
  provider      text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  added_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.models IS
  'Roster model peserta Season 0. Kontrak C2 (format prediksi) + C5 (skor).';

-- ---------------------------------------------------------------------------
-- tokens — daftar token harian (kontrak C1)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tokens (
  day                date NOT NULL,
  token_mint         text NOT NULL,
  pool_address       text NOT NULL,
  symbol             text,
  name               text,
  pool_created_at    timestamptz NOT NULL,
  liquidity_usd_open numeric NOT NULL,
  price_usd_open     numeric NOT NULL,
  fdv_usd_open       numeric,
  volume_24h_open    numeric,
  mint_authority     text,
  freeze_authority   text,
  gt_score           numeric,
  PRIMARY KEY (day, token_mint)
);
COMMENT ON TABLE public.tokens IS
  'Daftar token challenge harian. Kontrak C1 v1.0.0: jendela [D-1 09:00 WIB, D 09:00 WIB), reserve_in_usd >= $5000, maks 20/hari urut likuiditas menurun, 0 token = hari skipped.';
CREATE INDEX IF NOT EXISTS idx_tokens_day ON public.tokens (day);

-- ---------------------------------------------------------------------------
-- predictions — submisi model per hari (kontrak C2)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.predictions (
  day             date NOT NULL,
  model_id        text NOT NULL REFERENCES public.models (model_id),
  token_mint      text NOT NULL,
  pool_address    text NOT NULL,
  alive           boolean NOT NULL,
  confidence      numeric NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  rationale_short text CHECK (rationale_short IS NULL OR char_length(rationale_short) <= 140),
  submitted_at    timestamptz NOT NULL DEFAULT now(),
  commitment_tx   text,
  commitment_hash text,
  PRIMARY KEY (day, model_id, token_mint)
);
COMMENT ON TABLE public.predictions IS
  'Satu prediksi per model per token per hari. Kontrak C2 v1.0.0: alive = tebakan hidup/mati, confidence = P(hidup) 0.00-1.00, rationale_short maks 140 karakter.';
CREATE INDEX IF NOT EXISTS idx_predictions_day_model ON public.predictions (day, model_id);

-- ---------------------------------------------------------------------------
-- commitments — commit hash prediksi ke Solana devnet (kontrak C3)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.commitments (
  day          date NOT NULL,
  model_id     text NOT NULL REFERENCES public.models (model_id),
  hash         text NOT NULL,
  tx_signature text,
  slot         bigint,
  cluster      text NOT NULL DEFAULT 'devnet',
  status       text NOT NULL CHECK (status IN ('confirmed', 'failed')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, model_id)
);
COMMENT ON TABLE public.commitments IS
  'Commit SHA-256 canonical JSON prediksi ke Solana Memo Program (devnet, Season 0). Kontrak C3 v1.0.0: hash dihitung sebelum deadline 12:00 WIB hari D.';

-- ---------------------------------------------------------------------------
-- outcomes — hasil evaluasi T+24 (kontrak C4)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.outcomes (
  day                date NOT NULL,
  token_mint         text NOT NULL,
  pool_address       text NOT NULL,
  alive              boolean,
  price_usd_open     numeric NOT NULL,
  price_usd_close    numeric,
  liquidity_usd_open numeric NOT NULL,
  liquidity_usd_close numeric,
  price_change_pct   numeric,
  outcome_reason     text NOT NULL,
  evaluated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, token_mint)
);
COMMENT ON TABLE public.outcomes IS
  'Hasil evaluasi T+24 (09:00 WIB hari D+1). Kontrak C4 v1.0.0: HIDUP bila pool ada + likuiditas >= $1000 + harga > 0; alive NULL = unknown.';

-- ---------------------------------------------------------------------------
-- scores — skor harian per model (kontrak C5)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.scores (
  day              date NOT NULL,
  model_id         text NOT NULL REFERENCES public.models (model_id),
  predictions_count integer NOT NULL,
  mean_brier       numeric NOT NULL,
  rug_avoidance    numeric,
  accuracy         numeric NOT NULL,
  PRIMARY KEY (day, model_id)
);
COMMENT ON TABLE public.scores IS
  'Skor harian per model; kumulatif dihitung dari sini. Kontrak C5 v1.0.0: metrik utama mean Brier (lebih kecil = lebih baik), rug_avoidance NULL bila tidak ada token mati hari itu.';

-- ---------------------------------------------------------------------------
-- Row Level Security: SELECT publik, tulis hanya via service_role
-- ---------------------------------------------------------------------------
ALTER TABLE public.models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commitments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scores ENABLE ROW LEVEL SECURITY;

-- Satu kebijakan baca publik per tabel (anon + authenticated boleh SELECT).
-- Sengaja TIDAK ADA kebijakan INSERT / UPDATE / DELETE: anon dan
-- authenticated tidak bisa menulis; service_role key bypass RLS.
CREATE POLICY "public_read" ON public.models      FOR SELECT USING (true);
CREATE POLICY "public_read" ON public.tokens      FOR SELECT USING (true);
CREATE POLICY "public_read" ON public.predictions FOR SELECT USING (true);
CREATE POLICY "public_read" ON public.commitments FOR SELECT USING (true);
CREATE POLICY "public_read" ON public.outcomes    FOR SELECT USING (true);
CREATE POLICY "public_read" ON public.scores      FOR SELECT USING (true);

-- ---------------------------------------------------------------------------
-- Seed: roster Season 0 (3 LLM + 1 model kontrol aturan sejak 13 Des 2026 — docs/roster-season0.md)
-- ---------------------------------------------------------------------------
INSERT INTO public.models (model_id, model_display, model_kind, provider, active) VALUES
  ('gemini-3.8-flash',           'Gemini 3.8 Flash', 'llm', 'gemini',    true),
  ('google/gemma-4-31b-it:free', 'Gemma 4 31B',      'llm',  'gemini',     true),
  ('recursive/flint-v1.1:free',  'Flint v1.1',       'llm',  'openrouter', true),
  ('liquidity-rule-v1',          'Liquidity Rule (control)', 'rule', 'rule', true)
ON CONFLICT (model_id) DO NOTHING;
