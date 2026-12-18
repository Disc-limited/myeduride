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
 * PATCH /api/v1/gate/visitors/[id]/checkout
 * Scope: gate:visitors:write
 * Logs visitor departure and fires gate.visitor.departed webhook.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: { id: string } }
) {
  const auth = await authenticateGateApiKey(request, 'gate:visitors:write');
  if (!auth.ok) return auth.response;

  try {
    const visitorId = String(context?.params?.id || '').trim();
    if (!visitorId) {
      logGateApiRequest(auth, request, 400, 'missing_visitor_id');
      return gateApiError(auth.requestId, 'missing_visitor_id', 'visitor id is required', 400);
    }

    const supabase = getAdminClient();
    const { data: existing } = await supabase
      .from('gate_visitors')
      .select('*')
      .eq('id', visitorId)
      .eq('school_id', auth.schoolId)
      .maybeSingle();

    if (!existing) {
      logGateApiRequest(auth, request, 404, 'visitor_not_found');
      return gateApiError(auth.requestId, 'visitor_not_found', 'Visitor not found in this school', 404);
    }

    const exitIso = nowUtcIso();
    const { data: updated, error } = await supabase
      .from('gate_visitors')
      .update({
        status: 'departed',
        exit_time: exitIso,
      })
      .eq('id', visitorId)
      .eq('school_id', auth.schoolId)
      .select('*')
      .single();

    if (error) {
      logGateApiRequest(auth, request, 500, 'checkout_failed');
      return gateApiError(auth.requestId, 'checkout_failed', error.message, 500);
    }

    void writeGateActivityLog(supabase, {
      school_id: auth.schoolId,
      gate_officer_user_id: auth.key.id,
      action_type: 'check_out',
      actor_name: `External API (${auth.key.name})`,
      details: {
        source: 'external_api',
        api_key_prefix: auth.key.key_prefix,
        visitor_id: updated.id,
        visitor_name: updated.full_name || 'Visitor',
        location_name: `External API (${auth.key.name})`,
      },
    }).catch(() => {});

    void dispatchGateWebhook(auth.schoolId, 'gate.visitor.departed', {
      visitor_id: updated.id,
      full_name: updated.full_name,
      entry_time: updated.entry_time,
      exit_time: exitIso,
    });

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, { visitor: updated });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'checkout_error');
    return gateApiError(auth.requestId, 'checkout_error', err?.message || 'Failed to checkout visitor', 500);
  }
}
