import { NextRequest, NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { getSessionFromRequest, sessionHasRole } from '@/lib/session';
import {
  GATE_API_SCOPES,
  generateGateApiKey,
  generateWebhookSecret,
} from '@/lib/gate/api-key-auth';
import { deliverSingleWebhook } from '@/lib/gate/webhook-dispatcher';

export const dynamic = 'force-dynamic';

function requireSuperAdmin(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !sessionHasRole(session, 'super_admin')) {
    return null;
  }
  return session;
}

/**
 * GET /api/super-admin/gate-api-keys
 * Super Admin ONLY: lists all issued Gate API keys, schools, recent request logs, and webhook deliveries.
 */
export async function GET(request: NextRequest) {
  const session = requireSuperAdmin(request);
  if (!session) {
    return NextResponse.json({ error: 'Super Admin access required' }, { status: 403 });
  }

  try {
    const supabase = getAdminClient();
    const { searchParams } = new URL(request.url);
    const schoolId = searchParams.get('school_id')?.trim() || '';

    let keysQuery = supabase
      .from('gate_api_keys')
      .select(
        'id, school_id, key_mode, partner_slug, name, description, environment, key_prefix, scopes, allowed_ips, rate_limit_per_min, webhook_url, webhook_secret, is_active, expires_at, last_used_at, total_requests, created_at, updated_at, revoked_at, school:schools(id, name)'
      )
      .order('created_at', { ascending: false });

    if (schoolId) {
      keysQuery = keysQuery.eq('school_id', schoolId);
    }

    const [keysRes, schoolsRes, logsRes, webhooksRes, linksRes] = await Promise.all([
      keysQuery,
      supabase.from('schools').select('id, name').order('name'),
      supabase
        .from('gate_api_request_logs')
        .select('id, api_key_id, school_id, request_id, method, path, status_code, latency_ms, ip_address, error_code, created_at')
        .order('created_at', { ascending: false })
        .limit(80),
      supabase
        .from('gate_webhook_deliveries')
        .select('id, api_key_id, school_id, event_type, webhook_url, response_status, latency_ms, delivered, attempts, created_at')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('gate_external_school_links')
        .select('api_key_id, school_id, external_school_id, external_school_name'),
    ]);

    if (keysRes.error) {
      return NextResponse.json(
        {
          error: keysRes.error.message,
          hint: 'Ensure migrations 038 and 039 have been applied.',
        },
        { status: 500 }
      );
    }

    const linkedCounts = new Map<string, number>();
    for (const row of linksRes.data || []) {
      linkedCounts.set(row.api_key_id, (linkedCounts.get(row.api_key_id) || 0) + 1);
    }

    return NextResponse.json({
      success: true,
      keys: (keysRes.data || []).map((k: any) => ({
        ...k,
        linked_schools_count: linkedCounts.get(k.id) || 0,
        school_name:
          k.key_mode === 'partner_multi_school' || !k.school_id
            ? `Partner Platform (${linkedCounts.get(k.id) || 0} auto-linked schools)`
            : Array.isArray(k.school)
              ? k.school[0]?.name
              : k.school?.name || 'School',
      })),
      schools: (schoolsRes.data || []).filter(
        (s: any) => s.id !== '00000000-0000-0000-0000-000000000001'
      ),
      request_logs: logsRes.data || [],
      webhook_deliveries: webhooksRes.data || [],
      available_scopes: GATE_API_SCOPES,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load API keys' }, { status: 500 });
  }
}

/**
 * POST /api/super-admin/gate-api-keys
 * Super Admin ONLY: generates a new school-scoped Gate API key (raw key returned ONCE).
 */
export async function POST(request: NextRequest) {
  const session = requireSuperAdmin(request);
  if (!session) {
    return NextResponse.json({ error: 'Super Admin access required' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const keyMode: 'single_school' | 'partner_multi_school' =
      body.key_mode === 'partner_multi_school' ? 'partner_multi_school' : 'single_school';
    const schoolId = keyMode === 'partner_multi_school' ? null : String(body.school_id || '').trim();
    const partnerSlug = body.partner_slug ? String(body.partner_slug).trim().toLowerCase() : null;
    const name = String(body.name || '').trim();
    const description = body.description ? String(body.description).trim() : null;
    const environment: 'live' | 'test' = body.environment === 'test' ? 'test' : 'live';
    const rateLimit = Math.min(1000, Math.max(10, Number(body.rate_limit_per_min || 120)));
    const webhookUrl = body.webhook_url ? String(body.webhook_url).trim() : null;
    const expiresAt = body.expires_at ? String(body.expires_at).trim() : null;

    if (!name || (keyMode === 'single_school' && !schoolId)) {
      return NextResponse.json(
        { error: keyMode === 'single_school' ? 'school_id and name are required' : 'name is required' },
        { status: 400 }
      );
    }

    if (webhookUrl && !webhookUrl.startsWith('https://') && !webhookUrl.startsWith('http://')) {
      return NextResponse.json({ error: 'webhook_url must start with https:// or http://' }, { status: 400 });
    }

    const requestedScopes: string[] = Array.isArray(body.scopes) && body.scopes.length > 0
      ? body.scopes.filter((s: string) => (GATE_API_SCOPES as readonly string[]).includes(s))
      : ['gate:status:read', 'gate:scan', 'gate:visitors:read', 'gate:visitors:write', 'gate:logs:read', 'gate:roster:read'];

    const allowedIps: string[] = Array.isArray(body.allowed_ips)
      ? body.allowed_ips.map((ip: string) => String(ip).trim()).filter(Boolean)
      : typeof body.allowed_ips === 'string'
        ? body.allowed_ips.split(',').map((ip: string) => ip.trim()).filter(Boolean)
        : [];

    const { rawKey, keyPrefix, keyHash } = generateGateApiKey(environment);
    const webhookSecret = generateWebhookSecret();

    const supabase = getAdminClient();
    const { data: created, error } = await supabase
      .from('gate_api_keys')
      .insert({
        school_id: schoolId,
        key_mode: keyMode,
        partner_slug: partnerSlug,
        name,
        description,
        environment,
        key_prefix: keyPrefix,
        key_hash: keyHash,
        scopes: requestedScopes,
        allowed_ips: allowedIps,
        rate_limit_per_min: rateLimit,
        webhook_url: webhookUrl,
        webhook_secret: webhookSecret,
        is_active: true,
        expires_at: expiresAt || null,
        created_by: session.user_id || null,
      })
      .select(
        'id, school_id, key_mode, partner_slug, name, description, environment, key_prefix, scopes, allowed_ips, rate_limit_per_min, webhook_url, webhook_secret, is_active, expires_at, created_at'
      )
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(
      {
        success: true,
        key: created,
        raw_key: rawKey, // Shown ONCE only
        webhook_secret: webhookSecret,
        notice: 'Copy and store this API key securely now. It will not be displayed again.',
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to create API key' }, { status: 500 });
  }
}

/**
 * PATCH /api/super-admin/gate-api-keys
 * Super Admin ONLY: toggle active, update scopes/webhook/rate limit, rotate key, or send test webhook.
 */
export async function PATCH(request: NextRequest) {
  const session = requireSuperAdmin(request);
  if (!session) {
    return NextResponse.json({ error: 'Super Admin access required' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const id = String(body.id || '').trim();
    if (!id) return NextResponse.json({ error: 'Key id is required' }, { status: 400 });

    const supabase = getAdminClient();
    const { data: existing, error: fetchErr } = await supabase
      .from('gate_api_keys')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: 'API key not found' }, { status: 404 });
    }

    if (body.action === 'test_webhook') {
      if (!existing.webhook_url) {
        return NextResponse.json({ error: 'No webhook_url configured on this API key' }, { status: 400 });
      }
      const delivery = await deliverSingleWebhook({
        apiKeyId: existing.id,
        schoolId: existing.school_id,
        webhookUrl: existing.webhook_url,
        webhookSecret: existing.webhook_secret || generateWebhookSecret(),
        eventType: 'gate.webhook.test',
        data: {
          message: 'Test webhook delivery from MyEduRide Super Admin',
          api_key_prefix: existing.key_prefix,
        },
      });
      return NextResponse.json({ success: delivery.delivered, delivery });
    }

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    let rotatedRawKey: string | undefined;

    if (body.action === 'rotate') {
      const env: 'live' | 'test' = existing.environment === 'test' ? 'test' : 'live';
      const { rawKey, keyPrefix, keyHash } = generateGateApiKey(env);
      updatePayload.key_prefix = keyPrefix;
      updatePayload.key_hash = keyHash;
      updatePayload.is_active = true;
      updatePayload.revoked_at = null;
      rotatedRawKey = rawKey;
    }

    if (typeof body.is_active === 'boolean') {
      updatePayload.is_active = body.is_active;
      updatePayload.revoked_at = body.is_active ? null : new Date().toISOString();
      updatePayload.revoked_by = body.is_active ? null : session.user_id || null;
    }
    if (body.name !== undefined) updatePayload.name = String(body.name).trim();
    if (body.webhook_url !== undefined) {
      updatePayload.webhook_url = body.webhook_url ? String(body.webhook_url).trim() : null;
    }
    if (body.rate_limit_per_min !== undefined) {
      updatePayload.rate_limit_per_min = Math.min(1000, Math.max(10, Number(body.rate_limit_per_min || 120)));
    }
    if (Array.isArray(body.scopes)) {
      updatePayload.scopes = body.scopes.filter((s: string) =>
        (GATE_API_SCOPES as readonly string[]).includes(s)
      );
    }

    const { data: updated, error: updErr } = await supabase
      .from('gate_api_keys')
      .update(updatePayload)
      .eq('id', id)
      .select(
        'id, school_id, name, description, environment, key_prefix, scopes, allowed_ips, rate_limit_per_min, webhook_url, webhook_secret, is_active, expires_at, last_used_at, total_requests, updated_at'
      )
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      key: updated,
      ...(rotatedRawKey ? { raw_key: rotatedRawKey } : {}),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update API key' }, { status: 500 });
  }
}

/**
 * DELETE /api/super-admin/gate-api-keys?id=...
 * Super Admin ONLY: permanently deletes an API key.
 */
export async function DELETE(request: NextRequest) {
  const session = requireSuperAdmin(request);
  if (!session) {
    return NextResponse.json({ error: 'Super Admin access required' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim();
  if (!id) return NextResponse.json({ error: 'id query param required' }, { status: 400 });

  const supabase = getAdminClient();
  const { error } = await supabase.from('gate_api_keys').delete().eq('id', id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, deleted_id: id });
}
