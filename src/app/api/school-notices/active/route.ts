import { NextRequest, NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { getSessionFromRequest } from '@/lib/session';

export const dynamic = 'force-dynamic';

/**
 * GET /api/school-notices/active?school_id=xxx&user_role=xxx
 * Returns active, recent official school notices for display on user dashboards.
 */
export async function GET(request: NextRequest) {
  try {
    const session = getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    let schoolId = searchParams.get('school_id');
    if (!schoolId || schoolId === 'undefined' || schoolId === 'null' || schoolId.trim() === '') {
      schoolId = null;
    }

    const sessAny = session as any;
    const userRole = (searchParams.get('user_role') || sessAny.role || sessAny.roles?.[0] || '').toLowerCase();
    const userEmail = session.email || sessAny.email || null;

    const supabase = getAdminClient();
    const authorizedSchoolIds = new Set<string>();

    if (sessAny.primary_school_id) authorizedSchoolIds.add(sessAny.primary_school_id);
    if (sessAny.school_id) authorizedSchoolIds.add(sessAny.school_id);
    if (sessAny.primary_school?.id) authorizedSchoolIds.add(sessAny.primary_school.id);

    // Exhaustive multi-table school_id lookup to guarantee multi-tenant scoping
    if (session.user_id || userEmail) {
      // 1. Check user_profiles
      let q = supabase.from('user_profiles').select('school_id, primary_school_id');
      if (session.user_id && userEmail) {
        q = q.or(`id.eq.${session.user_id},email.eq.${userEmail}`);
      } else if (session.user_id) {
        q = q.eq('id', session.user_id);
      } else if (userEmail) {
        q = q.eq('email', userEmail);
      }
      const { data: profile } = await q.limit(1).maybeSingle();
      if (profile?.school_id) authorizedSchoolIds.add(profile.school_id);
      if (profile?.primary_school_id) authorizedSchoolIds.add(profile.primary_school_id);
    }

    if (session.user_id) {
      // 2. Check student_parents link (primary parent ↔ student ↔ school path)
      const { data: parentLinks } = await supabase
        .from('student_parents')
        .select('student:students(school_id)')
        .eq('parent_user_id', session.user_id);

      if (parentLinks && parentLinks.length > 0) {
        for (const pl of parentLinks) {
          const studentObj = pl.student ? (Array.isArray(pl.student) ? pl.student[0] : pl.student) : null;
          if (studentObj?.school_id) {
            authorizedSchoolIds.add(studentObj.school_id);
          }
        }
      }

      // 3. Check legacy students.parent_id column
      const { data: legacyStudents } = await supabase
        .from('students')
        .select('school_id')
        .eq('parent_id', session.user_id);

      if (legacyStudents && legacyStudents.length > 0) {
        for (const st of legacyStudents) {
          if (st.school_id) {
            authorizedSchoolIds.add(st.school_id);
          }
        }
      }

      // 4. Check user_school_roles
      const { data: roleRows } = await supabase
        .from('user_school_roles')
        .select('school_id')
        .eq('user_id', session.user_id)
        .eq('is_active', true);

      if (roleRows && roleRows.length > 0) {
        for (const r of roleRows) {
          if (r.school_id) authorizedSchoolIds.add(r.school_id);
        }
      }

      // 5. Check staff_profiles
      const { data: staff } = await supabase
        .from('staff_profiles')
        .select('school_id')
        .eq('user_id', session.user_id)
        .limit(1)
        .maybeSingle();

      if (staff?.school_id) authorizedSchoolIds.add(staff.school_id);

      // 6. Check escort_applications
      const { data: escort } = await supabase
        .from('escort_applications')
        .select('school_id, primary_school_id')
        .eq('user_id', session.user_id)
        .limit(1)
        .maybeSingle();

      if (escort?.school_id) authorizedSchoolIds.add(escort.school_id);
      if (escort?.primary_school_id) authorizedSchoolIds.add(escort.primary_school_id);
    }

    const isSuperAdmin = sessAny.is_super_admin === true || userRole.includes('super_admin');

    // Strict multi-tenant verification:
    // If a specific school_id was requested by the client, ensure the user belongs to it (unless super_admin).
    let targetSchoolIds: string[] = [];

    if (schoolId) {
      if (isSuperAdmin || authorizedSchoolIds.has(schoolId)) {
        targetSchoolIds = [schoolId];
      } else if (authorizedSchoolIds.size > 0) {
        // Requested school not authorized for this user; restrict to their authorized schools
        targetSchoolIds = Array.from(authorizedSchoolIds);
      } else {
        // User has no authorized schools; zero cross-school leakage
        return NextResponse.json(
          { success: true, school_id: null, notices: [] },
          {
            headers: {
              'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
              'Pragma': 'no-cache',
              'Expires': '0',
            },
          }
        );
      }
    } else {
      targetSchoolIds = Array.from(authorizedSchoolIds);
    }

    // If user is not associated with any school, strictly return empty array
    if (targetSchoolIds.length === 0 && !isSuperAdmin) {
      return NextResponse.json(
        { success: true, school_id: null, notices: [] },
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0',
          },
        }
      );
    }

    let noticesQuery = supabase
      .from('school_notices')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(30);

    if (targetSchoolIds.length > 0) {
      noticesQuery = noticesQuery.in('school_id', targetSchoolIds);
    }

    const { data: schoolNotices, error } = await noticesQuery;
    let notices: any[] = [];
    if (!error && schoolNotices) {
      notices = schoolNotices;
    }

    const includeRead = searchParams.get('include_read') === 'true';

    // Fetch persistent per-user read/dismissed notice IDs from DB
    const readNoticeIdSet = new Set<string>();
    if (session.user_id) {
      try {
        const { data: readRows } = await supabase
          .from('school_notice_reads')
          .select('notice_id')
          .eq('user_id', session.user_id);
        if (Array.isArray(readRows)) {
          for (const r of readRows) {
            if (r?.notice_id) readNoticeIdSet.add(String(r.notice_id));
          }
        }
      } catch (readErr) {
        console.warn('[GET /api/school-notices/active] school_notice_reads lookup notice:', readErr);
      }
    }

    // Filter by target role matching, freshness, and server-side read/dismissed state
    const filteredNotices = notices
      .filter((n: any) => {
        // 0. Exclude already read/dismissed notices unless caller explicitly requests full inbox archive
        if (!includeRead && readNoticeIdSet.has(String(n.id))) {
          return false;
        }

        // 1. Expiration check
        if (n.expires_at) {
          const expTime = new Date(n.expires_at).getTime();
          if (!isNaN(expTime) && expTime < Date.now()) return false;
        }

        // 2. City pricing advisories are time-sensitive: expire after 14 days
        if (n.category === 'pricing' && n.created_at) {
          const createdTime = new Date(n.created_at).getTime();
          if (!isNaN(createdTime) && (Date.now() - createdTime) > 14 * 24 * 60 * 60 * 1000) {
            return false;
          }
        }

        let rawTargets = n.target_audiences || [];
        if (typeof rawTargets === 'string') {
          try {
            rawTargets = JSON.parse(rawTargets);
          } catch {
            rawTargets = rawTargets.split(',').map((s: string) => s.trim());
          }
        }
        if (!Array.isArray(rawTargets)) {
          rawTargets = [String(rawTargets)];
        }

        const targets = rawTargets.map((t: any) => String(t).toLowerCase().trim());

        if (targets.length === 0 || targets.includes('all')) return true;
        if (!userRole) return true;

        const normRole = userRole.toLowerCase().trim();

        const isParent = normRole.includes('parent') || normRole.includes('guardian');
        const isStudent = normRole.includes('student');
        const isTeacher = normRole.includes('teacher') || normRole.includes('staff') || normRole.includes('instructor') || normRole.includes('admin');
        const isEscort = normRole.includes('escort') || normRole.includes('driver');
        const isGate = normRole.includes('gate') || normRole.includes('gatemanager') || normRole.includes('security');
        const isCityManager = normRole.includes('city') || normRole.includes('manager');

        if (isParent && (targets.includes('parents') || targets.includes('parent'))) return true;
        if (isStudent && (targets.includes('students') || targets.includes('student'))) return true;
        if (isTeacher && (targets.includes('teachers') || targets.includes('teacher') || targets.includes('staff'))) return true;
        if (isEscort && (targets.includes('escorts') || targets.includes('escort'))) return true;
        if (isGate && (targets.includes('gate_officers') || targets.includes('gate_officer') || targets.includes('gate'))) return true;
        if (isCityManager && (targets.includes('city_managers') || targets.includes('city_manager') || targets.includes('city'))) return true;

        return false;
      })
      .map((n: any) => ({
        ...n,
        is_read: readNoticeIdSet.has(String(n.id)),
      }));

    return NextResponse.json(
      {
        success: true,
        school_id: schoolId || targetSchoolIds[0] || null,
        notices: filteredNotices,
        read_notice_ids: Array.from(readNoticeIdSet),
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      }
    );
  } catch (err: any) {
    console.error('[GET /api/school-notices/active] error:', err);
    return NextResponse.json(
      { success: true, notices: [] },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      }
    );
  }
}
