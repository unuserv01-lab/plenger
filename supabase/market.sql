-- Prediction market bets cache (contract C6). Run once in the Supabase SQL Editor.
-- Cache only: on-chain market/position accounts are the source of truth.
CREATE TABLE IF NOT EXISTS public.bets (
  day            date NOT NULL,
  token_mint     text NOT NULL,
  wallet         text NOT NULL,
  side           text NOT NULL CHECK (side IN ('alive', 'dead')),
  amount_lamports bigint NOT NULL CHECK (amount_lamports > 0 AND amount_lamports <= 100000000),
  is_demo        boolean NOT NULL DEFAULT false,
  market         text NOT NULL,
  status         text NOT NULL DEFAULT 'pending_signature',
  tx_signature   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, token_mint, wallet, is_demo)
);
-- RLS on with NO policy: only the server (service_role) can read or write.
ALTER TABLE public.bets ENABLE ROW LEVEL SECURITY;
