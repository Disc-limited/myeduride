-- Migration 037: Persistent per-user read/dismissal tracking for school_notices
-- Ensures marked-as-read or dismissed announcements NEVER reappear across logins, logouts, or devices.

CREATE TABLE IF NOT EXISTS public.school_notice_reads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  notice_id UUID NOT NULL REFERENCES public.school_notices(id) ON DELETE CASCADE,
  dismissed BOOLEAN NOT NULL DEFAULT TRUE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, notice_id)
);

CREATE INDEX IF NOT EXISTS idx_school_notice_reads_user_id
  ON public.school_notice_reads (user_id);

CREATE INDEX IF NOT EXISTS idx_school_notice_reads_notice_id
  ON public.school_notice_reads (notice_id);

ALTER TABLE public.school_notice_reads ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'school_notice_reads' AND policyname = 'Service role full access school_notice_reads'
  ) THEN
    CREATE POLICY "Service role full access school_notice_reads"
      ON public.school_notice_reads
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

