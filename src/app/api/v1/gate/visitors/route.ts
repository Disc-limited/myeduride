import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import { nowUtcIso } from '@/lib/timezone';
import { writeGateActivityLog } from '@/lib/gate/activity-log';
import { dispatchGateWebhook } from '@/lib/gate/webhook-dispatcher';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/gate/visitors
 * Scope: gate:visitors:read
 * Query params: ?status=on_campus|departed&limit=50&offset=0
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:visitors:read');
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status')?.trim();
    const limit = Math.min(200, Math.max(1, Number(searchParams.get('limit') || 50)));
    const offset = Math.max(0, Number(searchParams.get('offset') || 0));

    const supabase = getAdminClient();
    let query = supabase
      .from('gate_visitors')
      .select('*', { count: 'exact' })
      .eq('school_id', auth.schoolId)
      .order('entry_time', { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) {
      query = query.eq('status', status);
    }

    const { data, count, error } = await query;
    if (error) {
      logGateApiRequest(auth, request, 500, 'query_failed');
      return gateApiError(auth.requestId, 'query_failed', error.message, 500);
    }

    const items = data || [];
    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      metrics: {
        total_returned: items.length,
        on_campus: items.filter((v: any) => v.status === 'on_campus').length,
        departed: items.filter((v: any) => v.status === 'departed').length,
      },
      items,
      pagination: { total: count ?? items.length, limit, offset },
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'visitors_error');
    return gateApiError(auth.requestId, 'visitors_error', err?.message || 'Failed to fetch visitors', 500);
  }
}

/**
 * POST /api/v1/gate/visitors
 * Scope: gate:visitors:write
 * Registers a visitor arrival at the school gate and fires gate.visitor.arrived webhook.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:visitors:write');
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const fullName = String(body.full_name || body.visitor_name || '').trim();
    if (!fullName) {
      logGateApiRequest(auth, request, 400, 'missing_full_name');
      return gateApiError(auth.requestId, 'missing_full_name', 'full_name is required', 400);
    }

    const nowIso = nowUtcIso();
    const badgeCode = `VIS-${Math.floor(100000 + Math.random() * 900000)}`;
    const supabase = getAdminClient();

    const { data: visitor, error } = await supabase
      .from('gate_visitors')
      .insert({
        school_id: auth.schoolId,
        full_name: fullName,
        phone: body.phone ? String(body.phone).trim() : null,
        visitor_type: body.visitor_type ? String(body.visitor_type).trim() : 'guest',
        purpose: body.purpose ? String(body.purpose).trim() : 'Official Visit',
        host_name: body.host_name ? String(body.host_name).trim() : null,
        vehicle_plate: body.vehicle_plate ? String(body.vehicle_plate).trim() : null,
        id_type: body.id_type ? String(body.id_type).trim() : null,
        id_number: body.id_number ? String(body.id_number).trim() : null,
        badge_number: body.badge_number ? String(body.badge_number).trim() : badgeCode,
        status: 'on_campus',
        entry_time: nowIso,
      })
      .select('*')
      .single();

    if (error) {
      logGateApiRequest(auth, request, 500, 'visitor_insert_failed');
      return gateApiError(auth.requestId, 'visitor_insert_failed', error.message, 500);
    }

    void writeGateActivityLog(supabase, {
      school_id: auth.schoolId,
      gate_officer_user_id: auth.key.id,
      action_type: 'check_in',
      actor_name: `External API (${auth.key.name})`,
      details: {
        source: 'external_api',
        api_key_prefix: auth.key.key_prefix,
        visitor_id: visitor.id,
        visitor_name: fullName,
        purpose: visitor.purpose,
        location_name: body.gate_label || `External API (${auth.key.name})`,
      },
    }).catch(() => {});

    void dispatchGateWebhook(auth.schoolId, 'gate.visitor.arrived', {
      visitor_id: visitor.id,
      full_name: fullName,
      purpose: visitor.purpose,
      host_name: visitor.host_name,
      badge_number: visitor.badge_number,
      entry_time: nowIso,
    });

    logGateApiRequest(auth, request, 201);
    return gateApiJson(auth, { visitor }, 201);
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'visitor_create_error');
    return gateApiError(auth.requestId, 'visitor_create_error', err?.message || 'Failed to register visitor', 500);
  }
}
