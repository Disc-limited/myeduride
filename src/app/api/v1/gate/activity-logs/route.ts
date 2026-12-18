import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/gate/activity-logs
 * Scope: gate:logs:read
 * Query params: ?date=YYYY-MM-DD&event_type=...&limit=50&offset=0
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:logs:read');
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date')?.trim();
    const eventType = searchParams.get('event_type')?.trim();
    const limit = Math.min(200, Math.max(1, Number(searchParams.get('limit') || 50)));
    const offset = Math.max(0, Number(searchParams.get('offset') || 0));

    const supabase = getAdminClient();
    let query = supabase
      .from('gate_activity_logs')
      .select('*', { count: 'exact' })
      .eq('school_id', auth.schoolId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (eventType) {
      query = query.eq('event_type', eventType);
    }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      query = query.gte('created_at', `${date}T00:00:00.000Z`).lte('created_at', `${date}T23:59:59.999Z`);
    }

    const { data, count, error } = await query;
    if (error) {
      logGateApiRequest(auth, request, 500, 'query_failed');
      return gateApiError(auth.requestId, 'query_failed', error.message, 500);
    }

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      items: data || [],
      pagination: {
        total: count ?? (data || []).length,
        limit,
        offset,
      },
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'logs_error');
    return gateApiError(auth.requestId, 'logs_error', err?.message || 'Failed to fetch activity logs', 500);
  }
}
