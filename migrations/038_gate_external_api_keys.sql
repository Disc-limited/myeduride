-- ==============================================================================
-- Migration 038: External Gate Management API Keys, Request Logs & Webhooks
-- Enables Super Admin to issue school-scoped API keys (mrd_live_* / mrd_test_*)
-- so external platforms (ERPs, turnstiles, biometric terminals, portals) can
-- consume MyEduRide Gate Management via /api/v1/gate/* using existing Gate Credit Units.
-- ==============================================================================

-- 1. Scoped API Keys (raw key is NEVER stored — only SHA-256 hash + display prefix)
CREATE TABLE IF NOT EXISTS public.gate_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  environment TEXT NOT NULL DEFAULT 'live' CHECK (environment IN ('live', 'test')),
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY[
    'gate:status:read',
    'gate:scan',
    'gate:visitors:read',
    'gate:visitors:write',
    'gate:logs:read',
    'gate:roster:read'
  ],
  allowed_ips TEXT[] NOT NULL DEFAULT '{}',
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  webhook_url TEXT,
  webhook_secret TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  total_requests BIGINT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gate_api_keys_school_id ON public.gate_api_keys (school_id);
CREATE INDEX IF NOT EXISTS idx_gate_api_keys_key_hash ON public.gate_api_keys (key_hash);
CREATE INDEX IF NOT EXISTS idx_gate_api_keys_active ON public.gate_api_keys (is_active, school_id);

-- 2. API Request Audit & Metering Logs
CREATE TABLE IF NOT EXISTS public.gate_api_request_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id UUID REFERENCES public.gate_api_keys(id) ON DELETE SET NULL,
  school_id UUID REFERENCES public.schools(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  ip_address TEXT,
  user_agent TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gate_api_logs_key_created ON public.gate_api_request_logs (api_key_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gate_api_logs_school_created ON public.gate_api_request_logs (school_id, created_at DESC);

-- 3. Outbound Webhook Delivery Audit Trail
CREATE TABLE IF NOT EXISTS public.gate_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id UUID REFERENCES public.gate_api_keys(id) ON DELETE CASCADE,
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  webhook_url TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_status INTEGER,
  response_body TEXT,
  latency_ms INTEGER,
  delivered BOOLEAN NOT NULL DEFAULT FALSE,
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gate_webhook_deliveries_key ON public.gate_webhook_deliveries (api_key_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gate_webhook_deliveries_school ON public.gate_webhook_deliveries (school_id, created_at DESC);

-- 4. Enable RLS (accessed exclusively by backend service role)
ALTER TABLE public.gate_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gate_api_request_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gate_webhook_deliveries ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'gate_api_keys' AND policyname = 'Service role full access gate_api_keys'
  ) THEN
    CREATE POLICY "Service role full access gate_api_keys" ON public.gate_api_keys FOR ALL USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'gate_api_request_logs' AND policyname = 'Service role full access gate_api_request_logs'
  ) THEN
    CREATE POLICY "Service role full access gate_api_request_logs" ON public.gate_api_request_logs FOR ALL USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'gate_webhook_deliveries' AND policyname = 'Service role full access gate_webhook_deliveries'
  ) THEN
    CREATE POLICY "Service role full access gate_webhook_deliveries" ON public.gate_webhook_deliveries FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
