import { NextRequest, NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { getSessionFromRequest } from '@/lib/session';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/school-notices/read
 * Returns all notice IDs marked as read/dismissed by the authenticated user.
 */
export async function GET(request: NextRequest) {
  try {
    const session = getSessionFromRequest(request);
    if (!session?.user_id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getAdminClient();
    const { data, error } = await supabase
      .from('school_notice_reads')
      .select('notice_id')
      .eq('user_id', session.user_id);

    if (error) {
      console.warn('[GET /api/school-notices/read] query notice:', error.message);
      return NextResponse.json({ success: true, read_notice_ids: [] });
    }

    const readNoticeIds = (data || []).map((row: any) => String(row.notice_id)).filter(Boolean);
    return NextResponse.json(
      { success: true, read_notice_ids: readNoticeIds },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    console.error('[GET /api/school-notices/read] error:', err);
    return NextResponse.json({ success: false, error: 'Failed to load read notices' }, { status: 500 });
  }
}

/**
 * POST /api/school-notices/read
 * Permanently marks one or more school notices as read/dismissed for the authenticated user.
 * Body: { notice_id?: string, notice_ids?: string[] }
 */
export async function POST(request: NextRequest) {
  try {
    const session = getSessionFromRequest(request);
    if (!session?.user_id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const rawIds: string[] = [];
    if (typeof body?.notice_id === 'string') rawIds.push(body.notice_id);
    if (Array.isArray(body?.notice_ids)) {
      for (const id of body.notice_ids) {
        if (typeof id === 'string') rawIds.push(id);
      }
    }

    const validIds = Array.from(new Set(rawIds.map((id) => id.trim()).filter((id) => UUID_REGEX.test(id))));
    if (validIds.length === 0) {
      return NextResponse.json({ success: true, persisted_count: 0, read_notice_ids: [] });
    }

    const supabase = getAdminClient();
    const nowIso = new Date().toISOString();
    const rows = validIds.map((notice_id) => ({
      user_id: session.user_id,
      notice_id,
      dismissed: true,
      read_at: nowIso,
    }));

    const { error } = await supabase
      .from('school_notice_reads')
      .upsert(rows, { onConflict: 'user_id,notice_id', ignoreDuplicates: false });

    if (error) {
      console.error('[POST /api/school-notices/read] upsert error:', error);
      return NextResponse.json(
        { success: false, error: 'Failed to persist notice read state' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        persisted_count: validIds.length,
        read_notice_ids: validIds,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    console.error('[POST /api/school-notices/read] error:', err);
    return NextResponse.json({ success: false, error: 'Failed to mark notices as read' }, { status: 500 });
  }
}

