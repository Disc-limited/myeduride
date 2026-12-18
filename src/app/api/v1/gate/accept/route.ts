import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import {
  getStudentTodayStatus,
  getStaffTodayStatus,
  validateStudentGateAction,
  validateStaffGateAction,
} from '@/lib/gate/daily-limits';
import { getGateDayStatus } from '@/lib/gate/school-day-gate';
import { isLateByThreshold, minutesAfterThreshold, nowUtcIso } from '@/lib/timezone';
import { GateBillingEngine } from '@/lib/payments/gate-billing-engine';
import { writeGateActivityLog } from '@/lib/gate/activity-log';
import { notifyParentsOfAttendance } from '@/lib/notifications/parent-notify';
import { dispatchGateWebhook } from '@/lib/gate/webhook-dispatcher';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/gate/accept
 * Scope: gate:scan
 * Commits a student or staff check-in (arrival) or check-out (departure),
 * deducts 0.5 Gate Credit Unit from the school's existing Gate Credit balance,
 * writes attendance + gate activity logs, notifies parents, and fires signed webhooks.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:scan');
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const personType: 'student' | 'staff' = body.person_type === 'staff' ? 'staff' : 'student';
    const actionType: 'arrival' | 'departure' = body.type === 'departure' ? 'departure' : 'arrival';
    const scanDirection: 'sign_in' | 'sign_out' = actionType === 'arrival' ? 'sign_in' : 'sign_out';
    const gateLabel = String(body.gate_label || body.location_name || `External API (${auth.key.name})`).trim();
    const pickupPersonName = body.pickup_person_name ? String(body.pickup_person_name).trim() : null;
    const pickupPersonPhone = body.pickup_person_phone ? String(body.pickup_person_phone).trim() : null;

    const supabase = getAdminClient();
    const schoolId = auth.schoolId;
    const nowIso = nowUtcIso();

    const gateDay = await getGateDayStatus(supabase, schoolId);
    if (!gateDay.gate_open) {
      logGateApiRequest(auth, request, 403, 'gate_closed');
      return gateApiError(auth.requestId, 'gate_closed', `Gate closed today: ${gateDay.label || 'Closed'}`, 403);
    }

    const { data: schoolRow } = await supabase
      .from('schools')
      .select('id, name, late_threshold')
      .eq('id', schoolId)
      .maybeSingle();

    const lateThreshold = schoolRow?.late_threshold || '08:15';
    const isLate = actionType === 'arrival' && isLateByThreshold(lateThreshold);
    const minutesLate = isLate ? minutesAfterThreshold(lateThreshold) : null;

    // ------------------------------------------------------------------
    // BRANCH A: STAFF CLOCK-IN / CLOCK-OUT
    // ------------------------------------------------------------------
    if (personType === 'staff') {
      const staffProfileId = String(body.staff_profile_id || '').trim();
      if (!staffProfileId) {
        logGateApiRequest(auth, request, 400, 'missing_staff_profile_id');
        return gateApiError(auth.requestId, 'missing_staff_profile_id', 'staff_profile_id is required for staff', 400);
      }

      const { data: staff } = await supabase
        .from('teacher_profiles')
        .select('id, school_id, user_id, full_name, staff_id_number')
        .eq('id', staffProfileId)
        .eq('school_id', schoolId)
        .maybeSingle();

      if (!staff) {
        logGateApiRequest(auth, request, 404, 'staff_not_found');
        return gateApiError(auth.requestId, 'staff_not_found', 'Staff profile not found in this school', 404);
      }

      const todayStatus = await getStaffTodayStatus(supabase, schoolId, staff.user_id);
      const limitCheck = validateStaffGateAction(todayStatus, actionType);
      if (!limitCheck.allowed) {
        logGateApiRequest(auth, request, 409, 'daily_limit_violation');
        return gateApiError(auth.requestId, 'daily_limit_violation', limitCheck.error || 'Action not allowed', 409);
      }

      // Deduct 0.5 Gate Credit Unit (skip only for test keys)
      let deduction: any = { success: true, unitsDeducted: 0, remainingUnits: null };
      if (auth.key.environment === 'live') {
        deduction = await GateBillingEngine.executeGateScanDeduction({
          schoolId,
          staffProfileId: staff.id,
          scanDirection,
        });
        if (!deduction.success) {
          logGateApiRequest(auth, request, 402, deduction.code || 'insufficient_credits');
          return gateApiError(
            auth.requestId,
            deduction.code || 'insufficient_credits',
            deduction.error || 'Insufficient Gate Credit Units',
            402,
            { remaining_units: deduction.remainingUnits }
          );
        }
      }

      const { data: record, error: recErr } = await supabase
        .from('staff_attendance')
        .insert({
          school_id: schoolId,
          staff_profile_id: staff.id,
          user_id: staff.user_id,
          type: actionType === 'arrival' ? 'clock_in' : 'clock_out',
          timestamp: nowIso,
          verification_method: 'external_api',
          location_name: gateLabel,
          is_late: isLate,
          minutes_late: minutesLate,
        })
        .select('id, type, timestamp, is_late, minutes_late')
        .single();

      if (recErr) {
        logGateApiRequest(auth, request, 500, 'attendance_insert_failed');
        return gateApiError(auth.requestId, 'attendance_insert_failed', recErr.message, 500);
      }

      void writeGateActivityLog(supabase, {
        school_id: schoolId,
        gate_officer_user_id: auth.key.id,
        action_type: actionType === 'arrival' ? 'clock_in' : 'clock_out',
        actor_name: `External API (${auth.key.name})`,
        details: {
          source: 'external_api',
          api_key_prefix: auth.key.key_prefix,
          staff_profile_id: staff.id,
          staff_name: staff.full_name || 'Staff Member',
          location_name: gateLabel,
        },
      }).catch(() => {});

      const eventType = actionType === 'arrival' ? 'gate.staff.clocked_in' : 'gate.staff.clocked_out';
      void dispatchGateWebhook(schoolId, eventType, {
        attendance_id: record.id,
        staff_profile_id: staff.id,
        staff_name: staff.full_name,
        type: actionType,
        timestamp: nowIso,
        gate_label: gateLabel,
        remaining_gate_units: deduction.remainingUnits,
      });

      if (deduction.remainingUnits != null && deduction.remainingUnits <= 5) {
        void dispatchGateWebhook(schoolId, 'gate.credits.low', {
          remaining_units: deduction.remainingUnits,
        });
      }

      logGateApiRequest(auth, request, 200);
      return gateApiJson(auth, {
        person_type: 'staff',
        attendance: record,
        gate_credits: {
          units_deducted: deduction.unitsDeducted,
          remaining_units: deduction.remainingUnits,
          transaction_ref: deduction.transactionRef || null,
        },
      });
    }

    // ------------------------------------------------------------------
    // BRANCH B: STUDENT ARRIVAL / DEPARTURE
    // ------------------------------------------------------------------
    const studentId = String(body.student_id || '').trim();
    if (!studentId) {
      logGateApiRequest(auth, request, 400, 'missing_student_id');
      return gateApiError(auth.requestId, 'missing_student_id', 'student_id is required', 400);
    }

    const { data: student } = await supabase
      .from('students')
      .select('id, school_id, first_name, last_name, student_id_number')
      .eq('id', studentId)
      .eq('school_id', schoolId)
      .maybeSingle();

    if (!student) {
      logGateApiRequest(auth, request, 404, 'student_not_found');
      return gateApiError(auth.requestId, 'student_not_found', 'Student not found in this school', 404);
    }

    const todayStatus = await getStudentTodayStatus(supabase, schoolId, student.id);
    const limitCheck = validateStudentGateAction(todayStatus, actionType);
    if (!limitCheck.allowed) {
      logGateApiRequest(auth, request, 409, 'daily_limit_violation');
      return gateApiError(auth.requestId, 'daily_limit_violation', limitCheck.error || 'Action not allowed', 409);
    }

    // Deduct 0.5 Gate Credit Unit (skip only for test keys)
    let deduction: any = { success: true, unitsDeducted: 0, remainingUnits: null };
    if (auth.key.environment === 'live') {
      deduction = await GateBillingEngine.executeGateScanDeduction({
        schoolId,
        studentId: student.id,
        scanDirection,
      });
      if (!deduction.success) {
        logGateApiRequest(auth, request, 402, deduction.code || 'insufficient_credits');
        return gateApiError(
          auth.requestId,
          deduction.code || 'insufficient_credits',
          deduction.error || 'Insufficient Gate Credit Units',
          402,
          { remaining_units: deduction.remainingUnits }
        );
      }
    }

    const studentName = `${student.first_name || ''} ${student.last_name || ''}`.trim();
    const { data: record, error: recErr } = await supabase
      .from('attendance_records')
      .insert({
        student_id: student.id,
        school_id: schoolId,
        type: actionType,
        timestamp: nowIso,
        verification_method: 'external_api',
        location_name: gateLabel,
        pickup_person_name: pickupPersonName,
        pickup_person_phone: pickupPersonPhone,
        is_late: isLate,
        minutes_late: minutesLate,
      })
      .select('id, student_id, type, timestamp, is_late, minutes_late, pickup_person_name')
      .single();

    if (recErr) {
      logGateApiRequest(auth, request, 500, 'attendance_insert_failed');
      return gateApiError(auth.requestId, 'attendance_insert_failed', recErr.message, 500);
    }

    void writeGateActivityLog(supabase, {
      school_id: schoolId,
      gate_officer_user_id: auth.key.id,
      student_id: student.id,
      action_type: actionType === 'arrival' ? 'check_in' : 'check_out',
      pickup_person_name: pickupPersonName,
      pickup_person_phone: pickupPersonPhone,
      actor_name: `External API (${auth.key.name})`,
      details: {
        source: 'external_api',
        api_key_prefix: auth.key.key_prefix,
        student_name: studentName,
        location_name: gateLabel,
      },
    }).catch(() => {});

    void notifyParentsOfAttendance({
      student_id: student.id,
      attendance_record_id: record.id,
      type: actionType,
      via: 'standard',
    }).catch(() => {});

    const eventType = actionType === 'arrival' ? 'gate.student.checked_in' : 'gate.student.checked_out';
    void dispatchGateWebhook(schoolId, eventType, {
      attendance_id: record.id,
      student_id: student.id,
      student_id_number: student.student_id_number,
      student_name: studentName,
      type: actionType,
      timestamp: nowIso,
      is_late: isLate,
      pickup_person_name: pickupPersonName,
      gate_label: gateLabel,
      remaining_gate_units: deduction.remainingUnits,
    });

    if (deduction.remainingUnits != null && deduction.remainingUnits <= 5) {
      void dispatchGateWebhook(schoolId, 'gate.credits.low', {
        remaining_units: deduction.remainingUnits,
      });
    }

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      person_type: 'student',
      attendance: record,
      gate_credits: {
        units_deducted: deduction.unitsDeducted,
        remaining_units: deduction.remainingUnits,
        transaction_ref: deduction.transactionRef || null,
      },
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'accept_failed');
    return gateApiError(auth.requestId, 'accept_failed', err?.message || 'Failed to record gate event', 500);
  }
}
