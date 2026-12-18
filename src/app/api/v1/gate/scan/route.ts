import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import { resolveStudentId } from '@/lib/attendance/resolve-student';
import { resolveStaffProfile, resolveStaffRoleLabel } from '@/lib/attendance/resolve-staff';
import {
  getStudentTodayStatus,
  getStaffTodayStatus,
  validateStudentGateAction,
  validateStaffGateAction,
} from '@/lib/gate/daily-limits';
import { fetchStudentPickupContext } from '@/lib/gate/student-pickup-context';
import { getGateDayStatus } from '@/lib/gate/school-day-gate';
import { GateBillingEngine } from '@/lib/payments/gate-billing-engine';
import { photoSrc } from '@/lib/photo';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/gate/scan
 * Scope: gate:scan
 * Resolves a student or staff QR / barcode / ID string within the API key's school,
 * validates daily gate rules + Gate Credit Unit eligibility, and returns verification details.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:scan');
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const scanData = String(body.scan_data || '').trim();
    if (!scanData) {
      logGateApiRequest(auth, request, 400, 'missing_scan_data');
      return gateApiError(auth.requestId, 'missing_scan_data', 'scan_data is required', 400);
    }

    const supabase = getAdminClient();
    const schoolId = auth.schoolId;

    const gateDay = await getGateDayStatus(supabase, schoolId);
    if (!gateDay.gate_open) {
      logGateApiRequest(auth, request, 403, 'gate_closed');
      return gateApiError(
        auth.requestId,
        'gate_closed',
        `Gate is closed today: ${gateDay.label || gateDay.reason || 'Non-school day'}`,
        403,
        { gate_day: gateDay }
      );
    }

    // 1. Try Student resolution first (strictly scoped to auth.schoolId)
    const studentId = await resolveStudentId(supabase, schoolId, scanData);
    if (studentId) {
      const { data: student } = await supabase
        .from('students')
        .select('id, first_name, last_name, student_id_number, photo_url, class:school_classes(name)')
        .eq('id', studentId)
        .eq('school_id', schoolId)
        .maybeSingle();

      if (!student) {
        logGateApiRequest(auth, request, 404, 'student_not_found');
        return gateApiError(auth.requestId, 'student_not_found', 'Student record not found in this school.', 404);
      }

      const [todayStatus, pickupCtx, billingCheck] = await Promise.all([
        getStudentTodayStatus(supabase, schoolId, student.id),
        fetchStudentPickupContext(supabase, student.id, schoolId),
        GateBillingEngine.validateGateScanEligibility({ schoolId, studentId: student.id }),
      ]);

      const recommendedType: 'arrival' | 'departure' = !todayStatus.has_arrival ? 'arrival' : 'departure';
      const limitCheck = validateStudentGateAction(todayStatus, recommendedType);
      const className = Array.isArray(student.class) ? student.class[0]?.name : (student.class as any)?.name || null;

      logGateApiRequest(auth, request, 200);
      return gateApiJson(auth, {
        entity_type: 'student',
        student: {
          id: student.id,
          student_id_number: student.student_id_number,
          full_name: `${student.first_name || ''} ${student.last_name || ''}`.trim(),
          class_name: className,
          photo_url: photoSrc(student.photo_url) || null,
        },
        recommended_action: recommendedType,
        action_allowed: limitCheck.allowed && billingCheck.allowed,
        action_block_reason: !limitCheck.allowed
          ? limitCheck.error
          : !billingCheck.allowed
            ? billingCheck.message || 'Insufficient Gate Credit Units'
            : null,
        today_status: todayStatus,
        gate_credits: {
          allowed: billingCheck.allowed,
          remaining_units: billingCheck.remainingUnits,
          required_units: billingCheck.requiredUnits,
          code: billingCheck.code,
        },
        pickup_context: pickupCtx,
      });
    }

    // 2. Try Staff resolution (strictly scoped to auth.schoolId)
    const staffProfile = await resolveStaffProfile(supabase, schoolId, scanData);
    if (staffProfile) {
      const [todayStatus, billingCheck, roleLabel] = await Promise.all([
        getStaffTodayStatus(supabase, schoolId, staffProfile.user_id),
        GateBillingEngine.validateGateScanEligibility({ schoolId, staffProfileId: staffProfile.id }),
        resolveStaffRoleLabel(supabase, staffProfile.user_id, schoolId),
      ]);

      const recommendedType: 'arrival' | 'departure' = !todayStatus.has_clock_in ? 'arrival' : 'departure';
      const limitCheck = validateStaffGateAction(todayStatus, recommendedType);

      logGateApiRequest(auth, request, 200);
      return gateApiJson(auth, {
        entity_type: 'staff',
        staff: {
          staff_profile_id: staffProfile.id,
          user_id: staffProfile.user_id,
          staff_id_number: (staffProfile as any).staff_id_number || null,
          full_name: (staffProfile as any).full_name || 'Staff Member',
          role: roleLabel || 'Staff',
          photo_url: photoSrc((staffProfile as any).photo_url) || null,
        },
        recommended_action: recommendedType,
        action_allowed: limitCheck.allowed && billingCheck.allowed,
        action_block_reason: !limitCheck.allowed
          ? limitCheck.error
          : !billingCheck.allowed
            ? billingCheck.message || 'Insufficient Gate Credit Units'
            : null,
        today_status: todayStatus,
        gate_credits: {
          allowed: billingCheck.allowed,
          remaining_units: billingCheck.remainingUnits,
          required_units: billingCheck.requiredUnits,
          code: billingCheck.code,
        },
      });
    }

    logGateApiRequest(auth, request, 404, 'identity_not_found');
    return gateApiError(
      auth.requestId,
      'identity_not_found',
      `No student or staff matched "${scanData}" in this school.`,
      404
    );
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'scan_failed');
    return gateApiError(auth.requestId, 'scan_failed', err?.message || 'Scan failed', 500);
  }
}
