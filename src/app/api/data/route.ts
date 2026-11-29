import { NextRequest, NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  canListSchoolStudents,
  canViewSchoolCustomFields,
  canViewSchoolDashboard,
} from '@/lib/auth/school-access';
import { ATTENDANCE_UI_NOTE } from '@/lib/attendance/window';
import { todayInLagos, lagosDayBounds, formatTimeLagos } from '@/lib/timezone';
import { getLagosWeekday } from '@/lib/attendance/lagos-dates';
import { getSessionFromRequest } from '@/lib/session';
import { countSchoolParentsOnFile } from '@/lib/school/school-parents-list';
import { buildStaffDailyReport } from '@/lib/attendance/staff-report';
import { computeCutoffFromTimeString } from '@/lib/escort/pickup-cutoff';
import { resolveStudentIdCardDetails } from '@/lib/id-card/resolve-student-details';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(request: NextRequest) {
  try {
    const session = getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const { action, params } = await request.json();
    console.log('[DATA API] action:', action, 'user:', session.user_id);
    
    const supabase = getAdminClient();

    const withTimeout = <T>(promise: PromiseLike<T>, ms = 10000): Promise<T> => {
      return Promise.race([
        Promise.resolve(promise),
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Query timeout')), ms)),
      ]);
    };

    switch (action) {
      case 'get_school_admin_data': {
        const requestedRole = params?.role || 'school_admin';
        const isGateRole = ['gate_officer', 'gate_manager', 'security_officer'].includes(requestedRole);
        const GATE_ROLES = ['gate_officer', 'gate_manager', 'security_officer', 'school_admin', 'super_admin'];

        const hasAccess = isGateRole
          ? session.roles.some((r: { role: string }) => GATE_ROLES.includes(r.role))
          : session.roles.some((r: { role: string }) => r.role === requestedRole || r.role === 'super_admin');

        if (!hasAccess) {
          return NextResponse.json(
            { error: 'Access denied', school: null, school_id: null },
            { status: 403 }
          );
        }
        
        let targetSchoolId = params?.school_id || null;

        // Verify explicit school_id permissions if provided
        if (targetSchoolId) {
          const isSuperAdmin = session.roles.some((r: any) => r.role === 'super_admin');
          if (!isSuperAdmin) {
            const hasSchoolRole = session.roles.some((r: any) => 
              r.school_id === targetSchoolId && (isGateRole ? GATE_ROLES.includes(r.role) : (r.role === requestedRole || GATE_ROLES.includes(r.role)))
            );
            if (!hasSchoolRole) {
              const { data: dbRole } = await supabase
                .from('user_school_roles')
                .select('id')
                .eq('user_id', session.user_id)
                .eq('school_id', targetSchoolId)
                .eq('is_active', true)
                .limit(1)
                .maybeSingle();
              if (!dbRole) {
                return NextResponse.json(
                  { error: 'Access denied for requested school', school: null, school_id: null },
                  { status: 403 }
                );
              }
            }
          }
        }

        // If no school_id provided in params, prioritize session's active primary school
        if (!targetSchoolId) {
          targetSchoolId = (session as any)?.primary_school?.id || (session as any)?.primary_school_id || null;
        }

        // If still not resolved, query user's active school roles
        if (!targetSchoolId) {
          let query = supabase.from('user_school_roles').select('school_id').eq('user_id', session.user_id).eq('is_active', true);
          if (isGateRole) {
            query = query.in('role', ['gate_officer', 'gate_manager', 'security_officer', 'school_admin']);
          } else {
            query = query.eq('role', requestedRole);
          }

          const roleRes = await withTimeout(
            query.limit(1).maybeSingle(),
            8000
          ).catch(() => ({ data: null }));
          
          targetSchoolId = roleRes?.data?.school_id || null;
        }

        if (!targetSchoolId && session.roles.some((r: any) => r.role === 'super_admin')) {
          const firstSchool = await supabase.from('schools').select('id').limit(1).maybeSingle();
          targetSchoolId = firstSchool?.data?.id || null;
        }

        if (!targetSchoolId) return NextResponse.json({ error: 'No school found', school: null, school_id: null }, { status: 200 });
        
        const schoolRes = await withTimeout(
          supabase.from('schools').select('*').eq('id', targetSchoolId).maybeSingle(), 
          8000
        ).catch(() => ({ data: null }));
        
        return NextResponse.json({ school: schoolRes?.data || null, school_id: targetSchoolId });
      }

      case 'get_school_dashboard': {
        const schoolId = params?.school_id;
        if (!schoolId) return NextResponse.json({ error: 'school_id required' }, { status: 400 });
        if (!canViewSchoolDashboard(session, schoolId)) {
          return NextResponse.json({ error: 'Access denied' }, { status: 403 });
        }
        const { startIso, endIso } = lagosDayBounds();
        const dateParam = todayInLagos();

        // 1. Fetch totals concurrently
        const [
          { count: totalStudents },
          { count: totalTeachers },
          { count: totalEscortsRole },
          { count: totalStaffRoles },
          { count: totalVehicles },
          { count: activeVehicles },
          totalParents,
        ] = await Promise.all([
          supabase.from('students').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('is_active', true),
          supabase.from('user_school_roles').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('role', 'teacher').eq('is_active', true),
          supabase.from('user_school_roles').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).in('role', ['escort', 'driver', 'school_escort']).eq('is_active', true),
          supabase.from('user_school_roles').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).in('role', ['school_admin', 'teacher', 'gate_officer', 'staff']).eq('is_active', true),
          supabase.from('school_vehicles').select('*', { count: 'exact', head: true }).eq('school_id', schoolId),
          supabase.from('school_vehicles').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('status', 'active'),
          countSchoolParentsOnFile(supabase, schoolId),
        ]);

        // 2. Student attendance records today
        const { data: liveAttendance } = await supabase
          .from('attendance_records')
          .select('student_id, status')
          .eq('school_id', schoolId)
          .eq('type', 'arrival')
          .gte('timestamp', startIso)
          .lte('timestamp', endIso);
        const uniquePresent = new Set((liveAttendance || []).map((a: { student_id: string }) => a.student_id));
        const studentPresentCount = uniquePresent.size;
        const studentLateCount = liveAttendance?.filter((a: { status: string }) => a.status === 'late').length || 0;
        const studentAbsentCount = Math.max(0, (totalStudents || 0) - studentPresentCount);

        // 3. Staff attendance records today
        const staffReport = await buildStaffDailyReport(supabase, schoolId, dateParam, startIso, endIso);
        const staffPresentCount = staffReport.filter(s => s.status === 'present').length;
        const staffLateCount = staffReport.filter(s => s.status === 'late').length;
        const totalStaffCount = Math.max(staffReport.length, totalStaffRoles || 0, totalTeachers || 0);
        const staffAbsentCount = Math.max(0, totalStaffCount - staffPresentCount);

        // 4. Fetch recent student activities
        const { data: recentActivity } = await supabase
          .from('attendance_records')
          .select('*, student:students(first_name, last_name, photo_url, student_id_number)')
          .eq('school_id', schoolId)
          .order('timestamp', { ascending: false })
          .limit(10);

        // 5. Fetch recent staff activities
        const { data: recentStaff } = await supabase
          .from('staff_attendance')
          .select('id, type, timestamp, user_id, user:user_profiles!staff_attendance_user_id_fkey(full_name)')
          .eq('school_id', schoolId)
          .order('timestamp', { ascending: false })
          .limit(10);

        // 6. Map and merge recent activity
        const studentActivities = (recentActivity || []).map(r => {
          const st = Array.isArray(r.student) ? r.student[0] : r.student;
          return {
            id: r.id,
            entity_type: 'student',
            name: st ? `${st.first_name} ${st.last_name}` : 'Student',
            role_or_class: st?.student_id_number || 'Student',
            type: r.type,
            timestamp: r.timestamp,
            status: r.status,
          };
        });

        const staffActivities = (recentStaff || []).map(r => {
          const usr = Array.isArray(r.user) ? r.user[0] : r.user;
          const displayType = r.type === 'clock_in' ? 'arrival' : 'departure';
          return {
            id: r.id,
            entity_type: 'staff',
            name: usr?.full_name || 'Staff Member',
            role_or_class: 'Staff',
            type: displayType,
            timestamp: r.timestamp,
            status: null,
          };
        });

        const mergedActivity = [...studentActivities, ...staffActivities]
          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
          .slice(0, 10);

        // 7. Safety Incidents today
        const { data: todayIncidents } = await supabase
          .from('audit_logs')
          .select('id')
          .eq('school_id', schoolId)
          .eq('action', 'gate_incident_reported')
          .gte('created_at', startIso)
          .lte('created_at', endIso);
        const safetyAlerts = todayIncidents?.length || 0;

        return NextResponse.json({
          total_students: totalStudents || 0,
          total_teachers: totalTeachers || 0,
          total_parents: totalParents || 0,
          total_staff: totalStaffCount,
          total_escorts: totalEscortsRole || 0,
          vehicles_online: activeVehicles || totalVehicles || 0,
          total_vehicles: totalVehicles || 0,
          safety_alerts: safetyAlerts,
          present_today: studentPresentCount, // fallback for legacy frontend code
          late_today: studentLateCount, // fallback
          absent_today: studentAbsentCount, // fallback
          
          student_stats: {
            total: totalStudents || 0,
            present: studentPresentCount,
            late: studentLateCount,
            absent: studentAbsentCount,
          },
          staff_stats: {
            total: totalStaffCount,
            present: staffPresentCount,
            late: staffLateCount,
            absent: staffAbsentCount,
          },
          recent_activity: mergedActivity,
          attendance_ui_note: ATTENDANCE_UI_NOTE,
        });
      }

      case 'get_teacher_dashboard': {
        const { data: roles } = await supabase
          .from('user_school_roles')
          .select('school_id, role')
          .eq('user_id', session.user_id)
          .eq('is_active', true);

        const activeRole =
          (roles || []).find((r) => r.role === 'teacher') ||
          (roles || []).find((r) => r.role === 'staff') ||
          (roles || []).find((r) => r.role === 'school_admin');

        if (!activeRole?.school_id) {
          return NextResponse.json({ error: 'No teacher school', students: [], present_count: 0, absent_count: 0 });
        }

        const schoolId = activeRole.school_id;
        
        // FIXED: Replaced .single() with .maybeSingle() to secure against data absence loops
        const { data: school } = await supabase.from('schools').select('name').eq('id', schoolId).maybeSingle();

        const { data: teacherProfile } = await supabase
          .from('teacher_profiles')
          .select('id')
          .eq('user_id', session.user_id)
          .eq('school_id', schoolId)
          .maybeSingle();

        let classIds: string[] = [];
        if (teacherProfile?.id) {
          const { data: assignments } = await supabase
            .from('teacher_class_assignments')
            .select('class_id')
            .eq('teacher_profile_id', teacherProfile.id);
          classIds = (assignments || []).map((a: { class_id: string }) => a.class_id);
          if (classIds.length === 0) {
            const { data: directClasses } = await supabase
              .from('school_classes')
              .select('id')
              .eq('assigned_teacher_id', teacherProfile.id)
              .eq('school_id', schoolId)
              .eq('is_active', true);
            classIds = (directClasses || []).map((c: { id: string }) => c.id);
          }
        }

        const isSystemTeacher = (roles || []).some((r) => r.role === 'teacher');
        if (!isSystemTeacher && classIds.length === 0) {
          return NextResponse.json({ error: 'No class assigned', students: [], present_count: 0, absent_count: 0 });
        }

        let studentsQuery = supabase
          .from('students')
          .select('*, class:school_classes(name, grade)')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .order('last_name');

        if (classIds.length > 0) {
          studentsQuery = studentsQuery.in('class_id', classIds);
        }

        const { data: students } = await studentsQuery;

        const { startIso, endIso } = lagosDayBounds();

        const studentIds = (students || []).map((s: { id: string }) => s.id);
        let arrivals: { student_id: string; status: string; timestamp: string; type: string }[] = [];

        if (studentIds.length > 0) {
          const { data: records } = await supabase
            .from('attendance_records')
            .select('student_id, status, timestamp, type')
            .eq('school_id', schoolId)
            .in('student_id', studentIds)
            .eq('type', 'arrival')
            .gte('timestamp', startIso)
            .lte('timestamp', endIso)
            .order('timestamp', { ascending: false });

          const seen = new Set<string>();
          for (const r of records || []) {
            if (!seen.has(r.student_id)) {
              seen.add(r.student_id);
              arrivals.push(r);
            }
          }
        }

        const arrivalMap = new Map(arrivals.map((a) => [a.student_id, a]));

        const enriched = (students || []).map((s: { id: string }) => {
          const arrival = arrivalMap.get(s.id);
          return {
            ...s,
            present: !!arrival,
            late: arrival?.status === 'late',
            arrival_time: arrival?.timestamp || null,
          };
        });

        return NextResponse.json({
          school_id: schoolId,
          school,
          class_ids: classIds,
          students: enriched,
          present_count: enriched.filter((s: { present: boolean }) => s.present).length,
          absent_count: enriched.filter((s: { present: boolean }) => !s.present).length,
          late_count: enriched.filter((s: { late: boolean }) => s.late).length,
          attendance_ui_note: ATTENDANCE_UI_NOTE,
        });
      }

      case 'get_students': {
        const schoolId = params?.school_id;
        if (!schoolId) {
          return NextResponse.json({ error: 'school_id required', students: [] }, { status: 400 });
        }
        if (!canListSchoolStudents(session, schoolId)) {
          return NextResponse.json({ error: 'Access denied', students: [] }, { status: 403 });
        }
        const { data: rawStudents } = await supabase
          .from('students')
          .select('*, class:school_classes(name, grade)')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .order('last_name');

        const studentsList = rawStudents || [];
        const studentIds = studentsList.map((s: any) => s.id);

        let parentsMap = new Map<string, any[]>();
        let routesMap = new Map<string, any>();

        if (studentIds.length > 0) {
          const [spLinksRes, routesRes] = await Promise.all([
            supabase
              .from('student_parents')
              .select('student_id, parent_user_id, relationship, is_primary')
              .in('student_id', studentIds),
            supabase
              .from('student_route_assignments')
              .select('student_id, morning_stop:transport_route_stops!morning_stop_id(id, name, landmark), afternoon_stop:transport_route_stops!afternoon_stop_id(id, name, landmark), morning_route:transport_routes!morning_route_id(id, name, code), afternoon_route:transport_routes!afternoon_route_id(id, name, code)')
              .in('student_id', studentIds),
          ]);

          const spLinks = (spLinksRes.data || []) as any[];
          const parentUserIds = Array.from(new Set(spLinks.map((l) => l.parent_user_id).filter(Boolean)));
          let profilesMap = new Map<string, any>();
          if (parentUserIds.length > 0) {
            const { data: profs } = await supabase
              .from('user_profiles')
              .select('id, full_name, phone')
              .in('id', parentUserIds);
            profilesMap = new Map((profs || []).map((p: any) => [p.id, p]));
          }

          for (const l of spLinks) {
            if (!parentsMap.has(l.student_id)) parentsMap.set(l.student_id, []);
            parentsMap.get(l.student_id)!.push({
              ...l,
              parent: profilesMap.get(l.parent_user_id) || null,
            });
          }
          for (const r of (routesRes.data || []) as any[]) {
            routesMap.set(r.student_id, r);
          }
        }

        const enrichedStudents = studentsList.map((s: any) => {
          const parentLinks = parentsMap.get(s.id) || [];
          const routeAssignment = routesMap.get(s.id) || null;
          const resolved = resolveStudentIdCardDetails(s, parentLinks, routeAssignment);
          return {
            ...s,
            guardian_name: resolved.guardianName,
            guardian_phone: resolved.guardianPhone,
            home_stop: resolved.homeStop,
            route_code: resolved.routeCode,
          };
        });

        return NextResponse.json({ students: enrichedStudents });
      }

      case 'get_admin_chat_students': {
        const schoolId = params?.school_id;
        if (!schoolId) {
          return NextResponse.json({ error: 'school_id required', students: [] }, { status: 400 });
        }
        
        const hasAccess = 
          session.roles.some((r: any) => r.role === 'super_admin') ||
          session.roles.some((r: any) => 
            ['school_admin', 'gate_officer', 'teacher', 'staff'].includes(r.role) && r.school_id === schoolId
          );

        if (!hasAccess) {
          return NextResponse.json({ error: 'Access denied', students: [] }, { status: 403 });
        }
        const { data: students } = await supabase
          .from('students')
          .select('*, class:school_classes(name, grade)')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .order('last_name');

        if (!students) {
          return NextResponse.json({ students: [] });
        }

        const studentIds = students.map((s) => s.id);
        const parentsMap = new Map();
        if (studentIds.length > 0) {
          const { data: links } = await supabase
            .from('student_parents')
            .select('student_id, relationship, parent:user_profiles(id, full_name, phone)')
            .in('student_id', studentIds);

          if (links) {
            links.forEach((l: any) => {
              const list = parentsMap.get(l.student_id) || [];
              const parentObj = Array.isArray(l.parent) ? l.parent[0] : l.parent;
              if (parentObj) {
                list.push({
                  id: parentObj.id,
                  full_name: parentObj.full_name,
                  phone: parentObj.phone,
                  relationship: l.relationship
                });
              }
              parentsMap.set(l.student_id, list);
            });
          }
        }

        // Fetch unread counts and last messages for the student list from chat_messages table
        const { data: chatMessages } = await supabase
          .from('chat_messages')
          .select('student_id, content, created_at, sender_id, is_read, recipient_type')
          .eq('school_id', schoolId)
          .in('student_id', studentIds.length > 0 ? studentIds : ['none'])
          .order('created_at', { ascending: false });

        const unreadMap = new Map();
        const lastMsgMap = new Map();

        if (chatMessages) {
          chatMessages.forEach((m: any) => {
            // Set last message
            if (!lastMsgMap.has(m.student_id)) {
              lastMsgMap.set(m.student_id, {
                message: m.content,
                created_at: m.created_at
              });
            }

            // Unread count: if not read and not sent by current user
            if (!m.is_read && m.sender_id !== session.user_id) {
              unreadMap.set(m.student_id, (unreadMap.get(m.student_id) || 0) + 1);
            }
          });
        }

        const enriched = students.map((s) => ({
          ...s,
          parents: parentsMap.get(s.id) || [],
          unread_count: unreadMap.get(s.id) || 0,
          last_message: lastMsgMap.get(s.id) || null,
        }));

        return NextResponse.json({ students: enriched });
      }

      case 'get_classes': {
        const schoolId = params?.school_id;
        if (!schoolId) {
          return NextResponse.json({ error: 'school_id required', classes: [] }, { status: 400 });
        }

        const canAccess = session.roles.some(
          (r: { role: string; school_id?: string }) =>
            r.role === 'super_admin' ||
            ((r.role === 'school_admin' || r.role === 'teacher' || r.role === 'gate_officer') && r.school_id === schoolId)
        );

        if (!canAccess) {
          return NextResponse.json({ error: 'Access denied', classes: [] }, { status: 403 });
        }

        const { data, error } = await supabase
          .from('school_classes')
          .select('*')
          .eq('school_id', schoolId)
          .order('name', { ascending: true });

        if (error) {
          console.error('[DATA API] get_classes:', error.message);
          return NextResponse.json({ error: error.message, classes: [] }, { status: 500 });
        }

        const rows = data || [];
        const classIds = rows.map((c: { id: string }) => c.id);
        const studentCounts: Record<string, number> = {};

        if (classIds.length > 0) {
          const { data: students } = await supabase
            .from('students')
            .select('class_id')
            .eq('school_id', schoolId)
            .in('class_id', classIds)
            .eq('is_active', true);

          for (const s of students || []) {
            studentCounts[s.class_id] = (studentCounts[s.class_id] || 0) + 1;
          }
        }

        const classes = rows
          .filter((c: { is_active?: boolean | null }) => c.is_active !== false)
          .map((c: { id: string }) => ({
            ...c,
            student_count: studentCounts[c.id] || 0,
          }));

        return NextResponse.json({ classes });
      }

      case 'get_custom_fields': {
        const schoolId = params?.school_id;
        if (!schoolId) {
          return NextResponse.json({ error: 'school_id required', fields: [] }, { status: 400 });
        }
        if (!canViewSchoolCustomFields(session, schoolId)) {
          return NextResponse.json({ error: 'Access denied', fields: [] }, { status: 403 });
        }
        const { data } = await supabase
          .from('school_custom_fields')
          .select('*')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .order('sort_order');
        return NextResponse.json({ fields: data || [] });
      }

      case 'get_staff_dashboard': {
        let schoolId: string | null = null;

        const { data: role } = await supabase
          .from('user_school_roles')
          .select('school_id')
          .eq('user_id', session.user_id)
          .eq('role', 'staff')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();

        schoolId = role?.school_id || null;

        if (!schoolId && session.user_id) {
          const { data: staff } = await supabase
            .from('staff_profiles')
            .select('school_id')
            .or(`user_id.eq.${session.user_id}${session.email ? `,email.eq.${session.email}` : ''}`)
            .limit(1)
            .maybeSingle();
          if (staff?.school_id) schoolId = staff.school_id;
        }

        if (!schoolId && session.user_id) {
          const { data: prof } = await supabase
            .from('user_profiles')
            .select('school_id, primary_school_id')
            .eq('id', session.user_id)
            .maybeSingle();
          schoolId = prof?.school_id || prof?.primary_school_id || null;
        }

        if (!schoolId && session.user_id) {
          const { data: anyRole } = await supabase
            .from('user_school_roles')
            .select('school_id')
            .eq('user_id', session.user_id)
            .eq('is_active', true)
            .limit(1)
            .maybeSingle();
          schoolId = anyRole?.school_id || null;
        }

        if (!schoolId) {
          return NextResponse.json({ error: 'No staff school' }, { status: 403 });
        }
        
        // FIXED: Fetch school details including pinned GPS geofence location
        const { data: school } = await supabase
          .from('schools')
          .select('id, name, address, gps_lat, gps_lng, location_address, location_landmark, location_pinned_at')
          .eq('id', schoolId)
          .maybeSingle();

        let jobTitle = 'Staff';
        const { data: profile } = await supabase
          .from('teacher_profiles')
          .select('custom_role:school_custom_roles(name)')
          .eq('user_id', session.user_id)
          .eq('school_id', schoolId)
          .maybeSingle();

        const custom = profile?.custom_role as unknown;
        let customName: string | undefined;
        if (Array.isArray(custom)) customName = (custom[0] as { name?: string })?.name;
        else if (custom && typeof custom === 'object') customName = (custom as { name?: string }).name;
        if (customName) jobTitle = customName;

        // Fetch today's real staff sign-in / sign-out attendance logs
        const { startIso, endIso } = lagosDayBounds();
        const { data: todayLogs } = await supabase
          .from('staff_attendance')
          .select('id, type, timestamp, verification_method, verified_by_user_id, record_source')
          .eq('school_id', schoolId)
          .eq('user_id', session.user_id)
          .gte('timestamp', startIso)
          .lte('timestamp', endIso)
          .order('timestamp', { ascending: true });

        const clockInLog = todayLogs?.find((l: any) => l.type === 'clock_in');
        const clockOutLog = todayLogs?.slice().reverse().find((l: any) => l.type === 'clock_out');

        let verifiedByName = 'Gate Officer';
        const officerId = clockInLog?.verified_by_user_id || clockOutLog?.verified_by_user_id;
        if (officerId) {
          const { data: officer } = await supabase
            .from('user_profiles')
            .select('full_name')
            .eq('id', officerId)
            .maybeSingle();
          if (officer?.full_name) verifiedByName = officer.full_name;
        }

        const isPinned = school?.gps_lat != null && school?.gps_lng != null;
        const coordsStr = isPinned
          ? `${Number(school.gps_lat).toFixed(4)}, ${Number(school.gps_lng).toFixed(4)}`
          : '—';
        const locationName = school?.location_address || school?.address || 'Main Campus Gate';

        const todayAttendance = {
          status: clockInLog ? (clockOutLog ? 'completed' : 'present') : 'not_marked',
          clockIn: clockInLog ? formatTimeLagos(clockInLog.timestamp) : '—',
          clockOut: clockOutLog ? formatTimeLagos(clockOutLog.timestamp) : '—',
          dateStr: todayInLagos(),
          locationIn: locationName,
          locationOut: locationName,
          scannedBy: verifiedByName,
          verification: isPinned ? 'GPS Verified • Inside School Geofence' : 'Campus Gate Terminal',
          gpsCoords: coordsStr,
          address: locationName,
          landmark: school?.location_landmark || null,
          is_inside_geofence: isPinned,
          geofence_radius: 200,
        };

        return NextResponse.json({
          school_id: schoolId,
          school_name: school?.name || '',
          job_title: jobTitle,
          school_location: {
            gps_lat: school?.gps_lat != null ? Number(school.gps_lat) : null,
            gps_lng: school?.gps_lng != null ? Number(school.gps_lng) : null,
            address: locationName,
            landmark: school?.location_landmark || '',
            is_pinned: isPinned,
            geofence_radius: 200,
          },
          today_attendance: todayAttendance,
        });
      }

      case 'get_parent_children': {
        const { data: links, error: linksErr } = await supabase
          .from('student_parents')
          .select('student_id, relationship, is_primary')
          .eq('parent_user_id', session.user_id);

        if (linksErr) {
          console.error('[get_parent_children] student_parents error:', linksErr.message);
          return NextResponse.json({ children: [], error: linksErr.message }, { status: 500 });
        }

        if (!links?.length) {
          return NextResponse.json({ children: [] });
        }

        const ids = links.map((l: any) => l.student_id).filter(Boolean);
        if (!ids.length) {
          return NextResponse.json({ children: [] });
        }

        const { startIso, endIso } = lagosDayBounds();
        const today = todayInLagos();

        // Students columns must match the students table (house_address — not residential_address)
        const studentSelect =
          'id, first_name, last_name, photo_url, student_id_number, class_id, school_id, is_active, house_lat, house_lng, house_address, house_landmark, house_notes, class:school_classes(name, grade), school:schools(id, name, primary_color, logo_url, gps_lat, gps_lng, address, location_address, location_landmark, location_pinned_at)';

        const [
          studentsRes,
          { data: arrivals },
          { data: departures },
          { data: dismissals },
          { data: extraLessons },
          { data: dailyTrips },
        ] = await Promise.all([
          supabase.from('students').select(studentSelect).in('id', ids).eq('is_active', true),
          supabase
            .from('attendance_records')
            .select('student_id, status, timestamp')
            .in('student_id', ids)
            .eq('type', 'arrival')
            .gte('timestamp', startIso)
            .lte('timestamp', endIso),
          supabase
            .from('attendance_records')
            .select('student_id, status, timestamp')
            .in('student_id', ids)
            .eq('type', 'departure')
            .gte('timestamp', startIso)
            .lte('timestamp', endIso),
          supabase
            .from('dismissal_requests')
            .select('student_id, status')
            .in('student_id', ids)
            .eq('dismissal_date', today),
          supabase
            .from('extra_lessons')
            .select('student_id, is_released, lesson_end_time, reason')
            .in('student_id', ids)
            .eq('date', today),
          supabase
            .from('escort_student_daily_trips')
            .select('student_id, morning_picked_up, morning_picked_up_at, afternoon_picked_up, afternoon_picked_up_at, afternoon_dropped_off, afternoon_dropped_off_at, is_canceled_by_parent, cancellation_reason, canceled_at, agreed_pickup_time, fee_status, fee_deducted, fee_amount_kobo')
            .in('student_id', ids)
            .eq('trip_date', today),
        ]);

        let students: any[] | null = studentsRes.data as any[] | null;
        if (studentsRes.error) {
          console.error('[get_parent_children] students select error:', studentsRes.error.message);
          // Fallback: still return linked students without joins so the portal never goes blank
          const { data: plainStudents, error: plainErr } = await supabase
            .from('students')
            .select('id, first_name, last_name, photo_url, student_id_number, class_id, school_id, is_active, house_lat, house_lng, house_address, house_landmark, house_notes, school:schools(id, name, primary_color, logo_url)')
            .in('id', ids)
            .eq('is_active', true);
          if (plainErr) {
            console.error('[get_parent_children] students fallback error:', plainErr.message);
            return NextResponse.json({ children: [], error: plainErr.message }, { status: 500 });
          }
          students = (plainStudents as any[]) || [];
        }

        const arrivalMap = new Map(arrivals?.map((a: any) => [a.student_id, a]) || []);
        const departureMap = new Map(departures?.map((d: any) => [d.student_id, d]) || []);
        const dismissalMap = new Map(dismissals?.map((d: any) => [d.student_id, d]) || []);
        const extraLessonMap = new Map(extraLessons?.map((e: any) => [e.student_id, e]) || []);
        const dailyTripMap = new Map(dailyTrips?.map((t: any) => [t.student_id, t]) || []);
        const linkByStudent = new Map(links.map((l: any) => [l.student_id, l]));

        const [{ data: escortAssigns }, { data: routeAssigns }, { data: activeSessions }, { data: bookings }] = await Promise.all([
          supabase
            .from('escort_assignments')
            .select('student_id, escort_application_id, escort:escort_applications(id, full_name, user_id)')
            .in('student_id', ids)
            .in('status', ['active', 'pending_confirmation', 'pending']),
          supabase
            .from('student_route_assignments')
            .select('student_id, morning_route:transport_routes(name, code, vehicle:school_vehicles(make, model, reg_number))')
            .in('student_id', ids)
            .eq('status', 'active'),
          supabase
            .from('vehicle_active_sessions')
            .select('id, escort_id, escort_user_id, route_id, trip_type, status')
            .eq('status', 'in_progress'),
          supabase
            .from('transport_bookings')
            .select('student_id, pickup_time')
            .in('student_id', ids)
            .eq('status', 'active'),
        ]);

        const bookingMap = new Map((bookings || []).map((b: any) => [b.student_id, b]));

        const escortByStudent = new Map(
          (escortAssigns || []).map((row: any) => {
            const escort = Array.isArray(row.escort) ? row.escort[0] : row.escort;
            return [row.student_id, escort?.full_name || null];
          })
        );
        const routeByStudent = new Map(
          (routeAssigns || []).map((row: any) => {
            const route = Array.isArray(row.morning_route) ? row.morning_route[0] : row.morning_route;
            const vehicle = route?.vehicle ? (Array.isArray(route.vehicle) ? route.vehicle[0] : route.vehicle) : null;
            return [
              row.student_id,
              {
                route_name: route?.name || route?.code || null,
                vehicle_model: vehicle ? `${vehicle.make || ''} ${vehicle.model || ''}`.trim() || vehicle.reg_number : null,
              },
            ];
          })
        );

        const todayWeekday = getLagosWeekday(today);
        const isWeekend = todayWeekday === 0 || todayWeekday === 6;

        const children = (students || []).map((s: any) => {
          const arrival = arrivalMap.get(s.id);
          const departure = departureMap.get(s.id);
          const dismissal = dismissalMap.get(s.id);
          const extraLesson = extraLessonMap.get(s.id);
          const trip = dailyTripMap.get(s.id);

          const escortAssign = (escortAssigns || []).find((row: any) => row.student_id === s.id);
          const escortData = Array.isArray(escortAssign?.escort) ? escortAssign?.escort[0] : escortAssign?.escort;
          const escortName = escortData?.full_name || escortByStudent.get(s.id) || null;
          const escortIds = [escortAssign?.escort_application_id, escortData?.id, escortData?.user_id].filter(Boolean);
          const hasEscortOrRoute = Boolean(escortName || routeByStudent.get(s.id)?.route_name);

          // Check if escort has an active session right now
          const activeEscortSession = (activeSessions || []).find((sess: any) =>
            escortIds.some((id: string) => id === sess.escort_id || id === sess.escort_user_id) ||
            (sess.status === 'in_progress' && (sess.trip_type === 'afternoon_dropoff' || sess.trip_type === 'afternoon'))
          );

          // Morning transit: escort picked up from home and child hasn't checked in at school gate
          const isOnMorningTransit = Boolean(
            trip?.morning_picked_up && !arrival
          );

          // Afternoon transit:
          // 1. Escort marked afternoon_picked_up and has NOT dropped child at home
          // 2. OR departure record signed at school gate for an escort/route student and not dropped at home
          // 3. OR active afternoon dropoff session exists and child checked out from school
          const isOnAfternoonTransit = Boolean(
            !trip?.afternoon_dropped_off && (
              trip?.afternoon_picked_up ||
              (departure && hasEscortOrRoute) ||
              (activeEscortSession && (activeEscortSession.trip_type === 'afternoon_dropoff' || activeEscortSession.trip_type === 'afternoon') && (departure || dismissal?.status === 'completed'))
            )
          );

          const isInTransit = isOnMorningTransit || isOnAfternoonTransit;

          // Transit students are ONLY Safe at Home once afternoon_dropped_off is explicitly true.
          // Non-transit (self-pickup) students are safe at home once gate departure is logged.
          const isSafeAtHome = Boolean(
            !isInTransit && (
              trip?.afternoon_dropped_off ||
              (!hasEscortOrRoute && (departure || dismissal?.status === 'completed'))
            )
          );

          const safeAtHomeTime = trip?.afternoon_dropped_off_at || (isSafeAtHome ? departure?.timestamp : null) || null;
          const isCanceledToday = Boolean(trip?.is_canceled_by_parent);
          const bookingPickupTime = bookingMap.get(s.id)?.pickup_time || null;
          const candidatePickupTime = trip?.agreed_pickup_time || bookingPickupTime || '07:15 AM';
          const cutoff = computeCutoffFromTimeString(candidatePickupTime);

          return {
            ...s,
            relationship: linkByStudent.get(s.id)?.relationship || 'parent',
            escort_name: escortName,
            route_name: routeByStudent.get(s.id)?.route_name || null,
            vehicle_model: routeByStudent.get(s.id)?.vehicle_model || null,
            present_today: !isCanceledToday && !!arrival,
            arrival_status: isCanceledToday
              ? 'absent'
              : arrival?.status || (isWeekend ? 'at_home' : null),
            arrival_time: arrival?.timestamp || null,
            ready_for_pickup: !isCanceledToday && !isSafeAtHome && !isInTransit && !!dismissal && dismissal.status !== 'completed',
            dismissal_status: dismissal?.status || null,
            in_extra_lesson: !isCanceledToday && !isSafeAtHome && !isInTransit && !!extraLesson && !extraLesson.is_released,
            extra_lesson_end_time: extraLesson?.lesson_end_time || null,
            extra_lesson_reason: extraLesson?.reason || null,
            is_safe_at_home: !isCanceledToday && isSafeAtHome,
            afternoon_dropped_off: !isCanceledToday && Boolean(trip?.afternoon_dropped_off),
            in_the_bus: !isCanceledToday && isInTransit,
            in_transit: !isCanceledToday && isInTransit,
            on_morning_transit: !isCanceledToday && isOnMorningTransit,
            on_afternoon_transit: !isCanceledToday && isOnAfternoonTransit,
            morning_picked_up: !isCanceledToday && Boolean(trip?.morning_picked_up),
            afternoon_picked_up: !isCanceledToday && Boolean(trip?.afternoon_picked_up),
            is_weekend: isWeekend,
            safe_at_home_time: safeAtHomeTime,
            is_canceled_today: isCanceledToday,
            cancellation_reason: trip?.cancellation_reason || null,
            canceled_at: trip?.canceled_at || null,
            agreed_pickup_time: cutoff.agreedPickupTime,
            is_past_pickup_time: cutoff.isPastCutoff,
            can_cancel_today: !isCanceledToday && cutoff.canCancel,
            cancellation_cutoff_time: cutoff.agreedPickupTime,
            fee_status: trip?.fee_status || (cutoff.isPastCutoff ? 'deducted' : (isCanceledToday ? 'waived' : 'pending')),
            fee_deducted: Boolean(trip?.fee_deducted || (cutoff.isPastCutoff && !isCanceledToday)),
            today_status_label: isCanceledToday
              ? 'Not Going Today'
              : isInTransit
                ? 'In the Bus'
                : isSafeAtHome
                  ? 'Safe at Home'
                  : !!dismissal && dismissal.status !== 'completed'
                    ? 'Ready for Pickup'
                    : !!extraLesson && !extraLesson.is_released
                      ? 'Extended Lesson'
                      : !!arrival
                        ? 'At School'
                        : isWeekend
                          ? 'At Home'
                          : 'Not Checked In',
          };
        });

        return NextResponse.json({ children });
      }

      case 'send_chat_message':
      case 'send_parent_message': {
        return NextResponse.json({ error: 'Endpoint deprecated. Please use /api/chat' }, { status: 410 });
      }

      case 'get_chat_history': {
        return NextResponse.json({ error: 'Endpoint deprecated. Please use /api/chat' }, { status: 410 });
      }

      case 'get_teacher_class_data':
      case 'get_teacher_dashboard_full': {
        const { data: roles } = await supabase
          .from('user_school_roles')
          .select('school_id, role')
          .eq('user_id', session.user_id)
          .eq('is_active', true);

        const activeRole =
          (roles || []).find((r) => r.role === 'teacher') ||
          (roles || []).find((r) => r.role === 'staff') ||
          (roles || []).find((r) => r.role === 'school_admin');

        if (!activeRole?.school_id) {
          return NextResponse.json({ error: 'No teacher school', students: [], present_count: 0, absent_count: 0 });
        }

        const schoolId = activeRole.school_id;
        
        const { data: school } = await supabase.from('schools').select('name, dismissal_start_time, dismissal_end_time').eq('id', schoolId).maybeSingle();

        const { data: teacherProfile } = await supabase
          .from('teacher_profiles')
          .select('id')
          .eq('user_id', session.user_id)
          .eq('school_id', schoolId)
          .maybeSingle();

        let classIds: string[] = [];
        if (teacherProfile?.id) {
          const { data: assignments } = await supabase
            .from('teacher_class_assignments')
            .select('class_id')
            .eq('teacher_profile_id', teacherProfile.id);
          classIds = (assignments || []).map((a: { class_id: string }) => a.class_id);
          if (classIds.length === 0) {
            const { data: directClasses } = await supabase
              .from('school_classes')
              .select('id')
              .eq('assigned_teacher_id', teacherProfile.id)
              .eq('school_id', schoolId)
              .eq('is_active', true);
            classIds = (directClasses || []).map((c: { id: string }) => c.id);
          }
        }

        const isSystemTeacher = (roles || []).some((r) => r.role === 'teacher');
        const isSchoolAdmin = (roles || []).some((r) => r.role === 'school_admin' || r.role === 'super_admin');

        // If teacher is logged in but has no class assigned, return unassigned state
        if (isSystemTeacher && !isSchoolAdmin && classIds.length === 0) {
          return NextResponse.json({
            school_id: schoolId,
            school,
            class_ids: [],
            students: [],
            unassigned_class: true,
            present_count: 0,
            absent_count: 0,
            late_count: 0,
            ready_count: 0,
            extra_lesson_count: 0,
            attendance_ui_note: ATTENDANCE_UI_NOTE,
          });
        }

        let studentsQuery = supabase
          .from('students')
          .select('*, class:school_classes(name, grade, section)')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .order('last_name');

        if (classIds.length > 0) {
          studentsQuery = studentsQuery.in('class_id', classIds);
        }

        const { data: students } = await studentsQuery;
        const { startIso, endIso } = lagosDayBounds();
        const today = todayInLagos();
        const studentIds = (students || []).map((s: { id: string }) => s.id);

        let arrivals: { student_id: string; status: string; timestamp: string; type: string }[] = [];
        if (studentIds.length > 0) {
          const { data: records } = await supabase
            .from('attendance_records')
            .select('student_id, status, timestamp, type')
            .eq('school_id', schoolId)
            .in('student_id', studentIds)
            .eq('type', 'arrival')
            .gte('timestamp', startIso)
            .lte('timestamp', endIso)
            .order('timestamp', { ascending: false });

          const seen = new Set<string>();
          for (const r of records || []) {
            if (!seen.has(r.student_id)) {
              seen.add(r.student_id);
              arrivals.push(r);
            }
          }
        }

        const { data: dismissals } = await supabase
          .from('dismissal_requests')
          .select('student_id, status')
          .eq('school_id', schoolId)
          .in('student_id', studentIds.length > 0 ? studentIds : ['none'])
          .eq('dismissal_date', today);

        const { data: extraLessons } = await supabase
          .from('extra_lessons')
          .select('student_id, is_released, lesson_end_time, reason')
          .eq('school_id', schoolId)
          .in('student_id', studentIds.length > 0 ? studentIds : ['none'])
          .eq('date', today);

        const arrivalMap = new Map(arrivals.map((a) => [a.student_id, a]));
        const dismissalMap = new Map((dismissals || []).map((d: any) => [d.student_id, d]));
        const extraLessonMap = new Map((extraLessons || []).map((e: any) => [e.student_id, e]));

        // Fetch parent profiles (name and relation only, strictly excluding phone numbers)
        const parentsMap = new Map();
        if (studentIds.length > 0) {
          const { data: links } = await supabase
            .from('student_parents')
            .select('student_id, relationship, parent:user_profiles(id, full_name)')
            .in('student_id', studentIds);
          
          if (links) {
            links.forEach((l: any) => {
              const list = parentsMap.get(l.student_id) || [];
              const parentObj = Array.isArray(l.parent) ? l.parent[0] : l.parent;
              if (parentObj) {
                list.push({
                  id: parentObj.id,
                  full_name: parentObj.full_name,
                  relationship: l.relationship
                });
              }
              parentsMap.set(l.student_id, list);
            });
          }
        }

        // Fetch unread counts and last messages for the student list from chat_messages table
        const { data: chatMessages } = await supabase
          .from('chat_messages')
          .select('student_id, content, created_at, sender_id, is_read, recipient_type')
          .eq('school_id', schoolId)
          .in('student_id', studentIds.length > 0 ? studentIds : ['none'])
          .order('created_at', { ascending: false });

        const unreadMap = new Map();
        const lastMsgMap = new Map();

        if (chatMessages) {
          chatMessages.forEach((m: any) => {
            // Privacy filter: teachers only see parent-teacher and teacher-teacher chat
            const isVisible = m.recipient_type === 'parent' || m.recipient_type === 'teacher';
            if (!isVisible) return;

            // Set last message
            if (!lastMsgMap.has(m.student_id)) {
              lastMsgMap.set(m.student_id, {
                message: m.content,
                created_at: m.created_at
              });
            }

            // Unread count: if not read and not sent by current user
            if (!m.is_read && m.sender_id !== session.user_id) {
              unreadMap.set(m.student_id, (unreadMap.get(m.student_id) || 0) + 1);
            }
          });
        }

        const enriched = (students || []).map((s: { id: string }) => {
          const arrival = arrivalMap.get(s.id);
          const dismissal = dismissalMap.get(s.id);
          const extraLesson = extraLessonMap.get(s.id);
          return {
            ...s,
            present: !!arrival,
            late: arrival?.status === 'late',
            arrival_time: arrival?.timestamp || null,
            ready_for_pickup: !!dismissal && dismissal.status !== 'completed',
            dismissal_status: dismissal?.status || null,
            in_extra_lesson: !!extraLesson && !extraLesson.is_released,
            extra_lesson_end_time: extraLesson?.lesson_end_time || null,
            extra_lesson_reason: extraLesson?.reason || null,
            parents: parentsMap.get(s.id) || [],
            unread_count: unreadMap.get(s.id) || 0,
            last_message: lastMsgMap.get(s.id) || null,
          };
        });

        return NextResponse.json({
          school_id: schoolId,
          school,
          class_ids: classIds,
          students: enriched,
          unassigned_class: false,
          present_count: enriched.filter((s: any) => s.present).length,
          absent_count: enriched.filter((s: any) => !s.present).length,
          late_count: enriched.filter((s: any) => s.late).length,
          ready_count: enriched.filter((s: any) => s.ready_for_pickup).length,
          extra_lesson_count: enriched.filter((s: any) => s.in_extra_lesson).length,
          attendance_ui_note: ATTENDANCE_UI_NOTE,
        });
      }

      case 'get_parent_wallet': {
        const { data: walletRow } = await supabase
          .from('wallets')
          .select('balance, available_balance_kobo')
          .eq('user_id', session.user_id)
          .maybeSingle();

        if (walletRow?.available_balance_kobo != null) {
          return NextResponse.json({ balance: Number(walletRow.available_balance_kobo) / 100 });
        }

        if (walletRow?.balance != null) {
          return NextResponse.json({ balance: Number(walletRow.balance) || 0 });
        }

        const { data: profileRow } = await supabase
          .from('user_profiles')
          .select('wallet_balance')
          .eq('id', session.user_id)
          .maybeSingle();

        return NextResponse.json({ balance: Number(profileRow?.wallet_balance || 0) });
      }

      case 'get_parent_notifications': {
        const { data, error } = await supabase
          .from('notifications')
          .select('*, student:students(first_name, last_name)')
          .eq('user_id', session.user_id)
          .order('created_at', { ascending: false })
          .limit(50);

        if (error) {
          return NextResponse.json({ notifications: [], error: error.message });
        }
        return NextResponse.json({ notifications: data || [] });
      }

      case 'mark_notification_read': {
        const notificationId = params?.notification_id;
        if (!notificationId) {
          return NextResponse.json({ error: 'notification_id required' }, { status: 400 });
        }
        await supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('id', notificationId)
          .eq('user_id', session.user_id);
        return NextResponse.json({ success: true });
      }

      case 'mark_all_notifications_read': {
        await supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('user_id', session.user_id)
          .eq('is_read', false);
        return NextResponse.json({ success: true });
      }

      case 'get_school_vehicles': {
        const s = session as any;
        const schoolId = params?.school_id || s.primary_school_id || s.school_id || s.primary_school?.id;
        let query = supabase.from('school_vehicles').select('*');
        if (schoolId) {
          query = query.eq('school_id', schoolId);
        }
        const { data: vehicles } = await query.order('created_at', { ascending: false });
        return NextResponse.json({ vehicles: vehicles || [] });
      }

      case 'get_transport_routes': {
        const s = session as any;
        const schoolId = params?.school_id || s.primary_school_id || s.school_id || s.primary_school?.id;
        let query = supabase.from('transport_routes').select('*, vehicle:school_vehicles(*), stops:transport_route_stops(*)');
        if (schoolId) {
          query = query.eq('school_id', schoolId);
        }
        const { data: routes } = await query.order('name', { ascending: true });
        return NextResponse.json({ routes: routes || [] });
      }

      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (err: any) {
    console.error('Data API error:', err?.message || err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
