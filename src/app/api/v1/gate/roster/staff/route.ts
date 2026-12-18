import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import { photoSrc } from '@/lib/photo';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/gate/roster/staff
 * Scope: gate:roster:read
 * Query params: ?limit=100&offset=0
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:roster:read');
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const limit = Math.min(250, Math.max(1, Number(searchParams.get('limit') || 100)));
    const offset = Math.max(0, Number(searchParams.get('offset') || 0));

    const supabase = getAdminClient();
    const { data, count, error } = await supabase
      .from('teacher_profiles')
      .select('id, user_id, full_name, staff_id_number, department, photo_url, is_active', { count: 'exact' })
      .eq('school_id', auth.schoolId)
      .order('full_name')
      .range(offset, offset + limit - 1);

    if (error) {
      logGateApiRequest(auth, request, 500, 'query_failed');
      return gateApiError(auth.requestId, 'query_failed', error.message, 500);
    }

    const items = (data || []).map((st: any) => ({
      staff_profile_id: st.id,
      user_id: st.user_id,
      staff_id_number: st.staff_id_number || null,
      full_name: st.full_name || 'Staff Member',
      department: st.department || null,
      photo_url: photoSrc(st.photo_url) || null,
      is_active: st.is_active !== false,
    }));

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      items,
      pagination: { total: count ?? items.length, limit, offset },
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'roster_error');
    return gateApiError(auth.requestId, 'roster_error', err?.message || 'Failed to load staff roster', 500);
  }
}
