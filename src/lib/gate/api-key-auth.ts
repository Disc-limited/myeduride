import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';

export const GATE_API_SCOPES = [
  'gate:status:read',
  'gate:scan',
  'gate:visitors:read',
  'gate:visitors:write',
  'gate:logs:read',
  'gate:roster:read',
  'gate:roster:write',
  'gate:webhooks:manage',
] as const;

export type GateApiScope = (typeof GATE_API_SCOPES)[number];

export interface GateApiKeyRecord {
  id: string;
  school_id: string | null;
  key_mode?: 'single_school' | 'partner_multi_school';
  partner_slug?: string | null;
  name: string;
  description?: string | null;
  environment: 'live' | 'test';
  key_prefix: string;
  scopes: string[];
  allowed_ips: string[];
  rate_limit_per_min: number;
  webhook_url?: string | null;
  webhook_secret?: string | null;
  is_active: boolean;
  expires_at?: string | null;
  last_used_at?: string | null;
  total_requests?: number;
}

export interface GateApiAuthContext {
  ok: true;
  key: GateApiKeyRecord;
  schoolId: string;
  requestId: string;
  startTime: number;
  rateLimit: {
    limit: number;
    remaining: number;
    resetUnix: number;
  };
  ipAddress: string;
  userAgent: string;
}

export interface GateApiAuthFailure {
  ok: false;
  response: NextResponse;
}

export type GateApiAuthResult = GateApiAuthContext | GateApiAuthFailure;

// In-memory sliding-window rate limiter per API key ID
const rateWindowStore = new Map<string, { count: number; windowStart: number }>();

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim()).digest('hex');
}

export function generateGateApiKey(environment: 'live' | 'test' = 'live'): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const token = crypto.randomBytes(24).toString('hex'); // 48 hex chars (192 bits entropy)
  const prefixTag = environment === 'test' ? 'mrd_test_' : 'mrd_live_';
  const rawKey = `${prefixTag}${token}`;
  const keyPrefix = rawKey.slice(0, 15); // e.g. mrd_live_8f3a1c
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString('hex')}`;
}

export function createRequestId(): string {
  return `req_${crypto.randomBytes(8).toString('hex')}`;
}

function extractRawApiKey(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const xApiKey = (request.headers.get('x-api-key') || '').trim();
  if (xApiKey) return xApiKey;
  return null;
}

function extractClientIp(request: NextRequest): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

function checkRateLimit(keyId: string, limitPerMin: number) {
  const now = Date.now();
  const windowMs = 60_000;
  const current = rateWindowStore.get(keyId);

  if (!current || now - current.windowStart >= windowMs) {
    rateWindowStore.set(keyId, { count: 1, windowStart: now });
    return {
      allowed: true,
      limit: limitPerMin,
      remaining: Math.max(0, limitPerMin - 1),
      resetUnix: Math.ceil((now + windowMs) / 1000),
      retryAfterSec: 0,
    };
  }

  if (current.count >= limitPerMin) {
    const retryAfterSec = Math.max(1, Math.ceil((current.windowStart + windowMs - now) / 1000));
    return {
      allowed: false,
      limit: limitPerMin,
      remaining: 0,
      resetUnix: Math.ceil((current.windowStart + windowMs) / 1000),
      retryAfterSec,
    };
  }

  current.count += 1;
  return {
    allowed: true,
    limit: limitPerMin,
    remaining: Math.max(0, limitPerMin - current.count),
    resetUnix: Math.ceil((current.windowStart + windowMs) / 1000),
    retryAfterSec: 0,
  };
}

export function gateApiJson(
  ctx: Pick<GateApiAuthContext, 'requestId' | 'rateLimit'>,
  data: unknown,
  status = 200
): NextResponse {
  return NextResponse.json(
    {
      success: status >= 200 && status < 300,
      request_id: ctx.requestId,
      timestamp: new Date().toISOString(),
      data,
    },
    {
      status,
      headers: {
        'X-Request-Id': ctx.requestId,
        'X-RateLimit-Limit': String(ctx.rateLimit.limit),
        'X-RateLimit-Remaining': String(ctx.rateLimit.remaining),
        'X-RateLimit-Reset': String(ctx.rateLimit.resetUnix),
        'Cache-Control': 'no-store',
      },
    }
  );
}

export function gateApiError(
  requestId: string,
  code: string,
  message: string,
  status = 400,
  extra?: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      request_id: requestId,
      timestamp: new Date().toISOString(),
      error: {
        code,
        message,
        ...(extra || {}),
      },
    },
    {
      status,
      headers: {
        'X-Request-Id': requestId,
        'Cache-Control': 'no-store',
        ...(extraHeaders || {}),
      },
    }
  );
}

export function logGateApiRequest(
  ctx: GateApiAuthContext,
  request: NextRequest,
  statusCode: number,
  errorCode?: string | null
) {
  const latencyMs = Math.max(0, Date.now() - ctx.startTime);
  const supabase = getAdminClient();
  void Promise.resolve(
    supabase.from('gate_api_request_logs').insert({
      api_key_id: ctx.key.id,
      school_id: ctx.schoolId,
      request_id: ctx.requestId,
      method: request.method,
      path: request.nextUrl.pathname,
      status_code: statusCode,
      latency_ms: latencyMs,
      ip_address: ctx.ipAddress,
      user_agent: ctx.userAgent.slice(0, 250),
      error_code: errorCode || null,
    })
  ).catch(() => {});
}

/**
 * Authenticates an external request to /api/v1/gate/* using a Super-Admin-issued API key.
 * Enforces key hash verification, active status, expiration, optional IP allowlist,
 * granular scope authorization, and per-key rate limiting.
 */
export async function authenticateGateApiKey(
  request: NextRequest,
  requiredScope: GateApiScope
): Promise<GateApiAuthResult> {
  const startTime = Date.now();
  const requestId = createRequestId();
  const ipAddress = extractClientIp(request);
  const userAgent = request.headers.get('user-agent') || '';

  const rawKey = extractRawApiKey(request);
  if (!rawKey) {
    return {
      ok: false,
      response: gateApiError(
        requestId,
        'missing_api_key',
        'API key required. Pass Authorization: Bearer mrd_live_... or X-API-Key header.',
        401
      ),
    };
  }

  if (!rawKey.startsWith('mrd_live_') && !rawKey.startsWith('mrd_test_')) {
    return {
      ok: false,
      response: gateApiError(
        requestId,
        'invalid_api_key_format',
        'Invalid API key format. Expected mrd_live_* or mrd_test_* key.',
        401
      ),
    };
  }

  const keyHash = hashApiKey(rawKey);
  const supabase = getAdminClient();

  const { data: keyRow, error } = await supabase
    .from('gate_api_keys')
    .select(
      'id, school_id, key_mode, partner_slug, name, description, environment, key_prefix, key_hash, scopes, allowed_ips, rate_limit_per_min, webhook_url, webhook_secret, is_active, expires_at, last_used_at, total_requests'
    )
    .eq('key_hash', keyHash)
    .maybeSingle();

  if (error || !keyRow) {
    return {
      ok: false,
      response: gateApiError(requestId, 'invalid_api_key', 'API key is invalid or unrecognized.', 401),
    };
  }

  // Constant-time hash verification
  const storedBuf = Buffer.from(String(keyRow.key_hash || ''), 'utf8');
  const candidateBuf = Buffer.from(keyHash, 'utf8');
  if (storedBuf.length !== candidateBuf.length || !crypto.timingSafeEqual(storedBuf, candidateBuf)) {
    return {
      ok: false,
      response: gateApiError(requestId, 'invalid_api_key', 'API key is invalid.', 401),
    };
  }

  if (!keyRow.is_active) {
    return {
      ok: false,
      response: gateApiError(requestId, 'api_key_revoked', 'This API key has been revoked or disabled.', 401),
    };
  }

  if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
    return {
      ok: false,
      response: gateApiError(requestId, 'api_key_expired', 'This API key has expired.', 401),
    };
  }

  // Optional IP allowlist check
  const allowedIps: string[] = Array.isArray(keyRow.allowed_ips) ? keyRow.allowed_ips.filter(Boolean) : [];
  if (allowedIps.length > 0 && !allowedIps.includes('*') && !allowedIps.includes(ipAddress)) {
    return {
      ok: false,
      response: gateApiError(
        requestId,
        'ip_not_allowed',
        `Request IP (${ipAddress}) is not in this API key's allowlist.`,
        403
      ),
    };
  }

  // Scope check
  const scopes: string[] = Array.isArray(keyRow.scopes) ? keyRow.scopes : [];
  if (!scopes.includes(requiredScope) && !scopes.includes('*')) {
    return {
      ok: false,
      response: gateApiError(
        requestId,
        'insufficient_scope',
        `This API key lacks the required scope "${requiredScope}".`,
        403,
        { required_scope: requiredScope, granted_scopes: scopes }
      ),
    };
  }

  // Rate limit check
  const limitPerMin = Math.max(10, Number(keyRow.rate_limit_per_min || 120));
  const rl = checkRateLimit(keyRow.id, limitPerMin);
  if (!rl.allowed) {
    return {
      ok: false,
      response: gateApiError(
        requestId,
        'rate_limit_exceeded',
        `Rate limit of ${limitPerMin} requests/minute exceeded. Retry after ${rl.retryAfterSec}s.`,
        429,
        { retry_after_seconds: rl.retryAfterSec },
        {
          'Retry-After': String(rl.retryAfterSec),
          'X-RateLimit-Limit': String(rl.limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(rl.resetUnix),
        }
      ),
    };
  }

  // Resolve effective schoolId (single-school key OR partner multi-school auto-provisioning)
  const keyMode: 'single_school' | 'partner_multi_school' =
    keyRow.key_mode === 'partner_multi_school' || !keyRow.school_id
      ? 'partner_multi_school'
      : 'single_school';

  let resolvedSchoolId: string = keyRow.school_id || '';

  if (keyMode === 'partner_multi_school') {
    const extSchoolId = (request.headers.get('x-external-school-id') || '').trim();
    const extSchoolName = (request.headers.get('x-external-school-name') || '').trim();
    const extSchoolCode = (request.headers.get('x-external-school-code') || '').trim();
    const extSchoolAddress = (request.headers.get('x-external-school-address') || '').trim();

    if (!extSchoolId) {
      return {
        ok: false,
        response: gateApiError(
          requestId,
          'missing_external_school_id',
          'Partner multi-school API keys require the X-External-School-Id header identifying the branch/school.',
          400
        ),
      };
    }

    const { data: existingLink } = await supabase
      .from('gate_external_school_links')
      .select('school_id')
      .eq('api_key_id', keyRow.id)
      .eq('external_school_id', extSchoolId)
      .maybeSingle();

    if (existingLink?.school_id) {
      resolvedSchoolId = existingLink.school_id;
    } else {
      // Auto-provision a dedicated MyEduRide school record with its own Gate Credit balance
      const schoolDisplayName =
        extSchoolName ||
        (extSchoolCode ? `${keyRow.name} — ${extSchoolCode}` : `${keyRow.name} (${extSchoolId})`);

      const { data: newSchool, error: schoolErr } = await supabase
        .from('schools')
        .insert({
          name: schoolDisplayName,
          address: extSchoolAddress || null,
          location_address: extSchoolAddress || null,
          approval_status: 'approved',
          setup_completed: true,
        })
        .select('id')
        .single();

      if (schoolErr || !newSchool?.id) {
        return {
          ok: false,
          response: gateApiError(
            requestId,
            'school_auto_provision_failed',
            schoolErr?.message || 'Failed to auto-provision external school in MyEduRide.',
            500
          ),
        };
      }

      const { error: linkErr } = await supabase.from('gate_external_school_links').insert({
        api_key_id: keyRow.id,
        external_school_id: extSchoolId,
        external_school_code: extSchoolCode || null,
        external_school_name: schoolDisplayName,
        school_id: newSchool.id,
      });

      if (linkErr) {
        // Race-condition safety: if another concurrent request created the link first, reuse it
        const { data: racedLink } = await supabase
          .from('gate_external_school_links')
          .select('school_id')
          .eq('api_key_id', keyRow.id)
          .eq('external_school_id', extSchoolId)
          .maybeSingle();
        if (racedLink?.school_id) {
          resolvedSchoolId = racedLink.school_id;
        } else {
          resolvedSchoolId = newSchool.id;
        }
      } else {
        resolvedSchoolId = newSchool.id;
      }
    }
  }

  // Update last_used_at & total_requests non-blockingly
  void Promise.resolve(
    supabase
      .from('gate_api_keys')
      .update({
        last_used_at: new Date().toISOString(),
        total_requests: Number(keyRow.total_requests || 0) + 1,
      })
      .eq('id', keyRow.id)
  ).catch(() => {});

  const record: GateApiKeyRecord = {
    id: keyRow.id,
    school_id: keyRow.school_id || null,
    key_mode: keyMode,
    partner_slug: keyRow.partner_slug || null,
    name: keyRow.name,
    description: keyRow.description,
    environment: keyRow.environment === 'test' ? 'test' : 'live',
    key_prefix: keyRow.key_prefix,
    scopes,
    allowed_ips: allowedIps,
    rate_limit_per_min: limitPerMin,
    webhook_url: keyRow.webhook_url,
    webhook_secret: keyRow.webhook_secret,
    is_active: keyRow.is_active,
    expires_at: keyRow.expires_at,
    last_used_at: keyRow.last_used_at,
    total_requests: Number(keyRow.total_requests || 0) + 1,
  };

  return {
    ok: true,
    key: record,
    schoolId: resolvedSchoolId,
    requestId,
    startTime,
    rateLimit: {
      limit: rl.limit,
      remaining: rl.remaining,
      resetUnix: rl.resetUnix,
    },
    ipAddress,
    userAgent,
  };
}
