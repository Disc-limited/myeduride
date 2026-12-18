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
 * GET /api/v1/gate/roster/students
 * Scope: gate:roster:read
 * Query params: ?search=...&limit=100&offset=0
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:roster:read');
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.trim() || '';
    const limit = Math.min(250, Math.max(1, Number(searchParams.get('limit') || 100)));
    const offset = Math.max(0, Number(searchParams.get('offset') || 0));

    const supabase = getAdminClient();
    let query = supabase
      .from('students')
      .select('id, first_name, last_name, student_id_number, photo_url, is_active, class:school_classes(name)', {
        count: 'exact',
      })
      .eq('school_id', auth.schoolId)
      .order('first_name')
      .range(offset, offset + limit - 1);

    if (search) {
      query = query.or(`first_name.ilike.%${search}%,last_name.ilike.%${search}%,student_id_number.ilike.%${search}%`);
    }

    const { data, count, error } = await query;
    if (error) {
      logGateApiRequest(auth, request, 500, 'query_failed');
      return gateApiError(auth.requestId, 'query_failed', error.message, 500);
    }

    const items = (data || []).map((s: any) => ({
      id: s.id,
      student_id_number: s.student_id_number,
      full_name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
      class_name: Array.isArray(s.class) ? s.class[0]?.name : s.class?.name || null,
      photo_url: photoSrc(s.photo_url) || null,
      is_active: s.is_active !== false,
    }));

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      items,
      pagination: { total: count ?? items.length, limit, offset },
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'roster_error');
    return gateApiError(auth.requestId, 'roster_error', err?.message || 'Failed to load students roster', 500);
  }
}
