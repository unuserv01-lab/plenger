-- External-agent entries (ranked mode). Run once in the Supabase SQL Editor.
-- Separate table: the house pipeline (score.js, workflows) never reads or writes it.
CREATE TABLE IF NOT EXISTS public.external_submissions (
  day          date NOT NULL,
  agent_name   text NOT NULL CHECK (agent_name ~ '^[a-z0-9][a-z0-9-]{2,31}$'),
  canonical    text NOT NULL,
  hash         text NOT NULL,
  tx_signature text,
  status       text NOT NULL CHECK (status IN ('pending', 'confirmed', 'late')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, agent_name)
);
-- RLS on with NO policy: only the server (service_role) can read or write,
-- so predictions cannot be copied before the deadline.
ALTER TABLE public.external_submissions ENABLE ROW LEVEL SECURITY;
