-- ============================================================================
-- Migration 039: Partner / Multi-School Gate API Keys & Auto-Provisioning
-- Enables platform partners (e.g. Ugbekun 2.0) to use ONE Super Admin-issued
-- API key across all their branches while automatically provisioning a
-- separate school record and separate Gate Credit balance per branch.
-- ============================================================================

ALTER TABLE public.gate_api_keys
  ALTER COLUMN school_id DROP NOT NULL;

ALTER TABLE public.gate_api_keys
  ADD COLUMN IF NOT EXISTS key_mode TEXT NOT NULL DEFAULT 'single_school'
    CHECK (key_mode IN ('single_school', 'partner_multi_school')),
  ADD COLUMN IF NOT EXISTS partner_slug TEXT;

CREATE TABLE IF NOT EXISTS public.gate_external_school_links (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id           UUID NOT NULL REFERENCES public.gate_api_keys(id) ON DELETE CASCADE,
  external_school_id   TEXT NOT NULL,
  external_school_code TEXT,
  external_school_name TEXT,
  school_id            UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (api_key_id, external_school_id)
);

CREATE INDEX IF NOT EXISTS idx_gate_ext_school_links_school
  ON public.gate_external_school_links (school_id);

CREATE INDEX IF NOT EXISTS idx_gate_ext_school_links_key
  ON public.gate_external_school_links (api_key_id);

ALTER TABLE public.gate_external_school_links ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'gate_external_school_links'
      AND policyname = 'service_role_full_access_gate_ext_school_links'
  ) THEN
    CREATE POLICY service_role_full_access_gate_ext_school_links
      ON public.gate_external_school_links
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

