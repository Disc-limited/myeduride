import { getAdminClient } from '@/lib/supabase/admin';

export type TripLegPeriod = 'morning' | 'afternoon';

export interface ApprovedLegFare {
  studentId: string;
  parentUserId: string | null;
  schoolId: string | null;
  legPeriod: TripLegPeriod;
  tripType: 'round_trip' | 'morning_only' | 'afternoon_only';
  kmFeeKobo: number;
  serviceChargeKobo: number;
  grossKobo: number;
  escort80Kobo: number;
  discKm20Kobo: number;
  source: 'city_manager_booking' | 'default_fallback';
}

function safeJson(raw: unknown): Record<string, any> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, any>;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return null;
}

function posNum(val: unknown): number | null {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Splits a gross leg amount (which includes 6% service charge on top of KM fee)
 * into exact integer kobo:
 *   kmFeeKobo = ROUND(grossKobo * 100 / 106)
 *   serviceChargeKobo = grossKobo - kmFeeKobo
 *   discKm20Kobo = ROUND(kmFeeKobo * 20 / 100)
 *   escort80Kobo = kmFeeKobo - discKm20Kobo
 *
 * Example: ₦530.00 (53,000 kobo) -> KM Fee ₦500.00, 6% Charge ₦30.00,
 *          Escort 80% ₦400.00, DISC 20% ₦100.00.
 */
export function splitGrossInclusive6Percent(grossKobo: number) {
  const kmFeeKobo = Math.round((grossKobo * 100) / 106);
  const serviceChargeKobo = grossKobo - kmFeeKobo;
  const discKm20Kobo = Math.round((kmFeeKobo * 20) / 100);
  const escort80Kobo = kmFeeKobo - discKm20Kobo;
  return { kmFeeKobo, serviceChargeKobo, grossKobo, escort80Kobo, discKm20Kobo };
}

/**
 * Builds exact integer kobo split from a known City Manager-approved KM fee.
 */
export function splitFromApprovedKmFee(kmFeeKobo: number) {
  const serviceChargeKobo = Math.round((kmFeeKobo * 6) / 100);
  const grossKobo = kmFeeKobo + serviceChargeKobo;
  const discKm20Kobo = Math.round((kmFeeKobo * 20) / 100);
  const escort80Kobo = kmFeeKobo - discKm20Kobo;
  return { kmFeeKobo, serviceChargeKobo, grossKobo, escort80Kobo, discKm20Kobo };
}

/**
 * Resolves the exact City Manager-approved per-leg fare (morning or afternoon)
 * for a student from transport_bookings + student_parents.
 */
export async function resolveApprovedStudentLegFare(
  studentId: string,
  legPeriod: TripLegPeriod,
  schoolIdHint?: string | null
): Promise<ApprovedLegFare> {
  const supabase = getAdminClient();

  const [bookingsRes, studentRes, parentsRes] = await Promise.all([
    supabase
      .from('transport_bookings')
      .select('id, parent_user_id, school_id, fare_amount, trip_type, notes, status, created_at')
      .eq('student_id', studentId)
      .not('status', 'in', '(cancelled,canceled,rejected)')
      .order('created_at', { ascending: false })
      .limit(5),
    supabase
      .from('students')
      .select('id, school_id')
      .eq('id', studentId)
      .maybeSingle(),
    supabase
      .from('student_parents')
      .select('parent_user_id, is_primary')
      .eq('student_id', studentId)
      .order('is_primary', { ascending: false })
      .limit(3),
  ]);

  const bookings = bookingsRes.data || [];
  const activeBooking =
    bookings.find((b: any) => ['approved', 'active', 'confirmed', 'assigned'].includes(String(b.status || '').toLowerCase())) ||
    bookings[0] ||
    null;

  const schoolId = activeBooking?.school_id || studentRes.data?.school_id || schoolIdHint || null;
  const parentUserId =
    activeBooking?.parent_user_id ||
    parentsRes.data?.find((p: any) => p.parent_user_id)?.parent_user_id ||
    null;

  const notes = safeJson(activeBooking?.notes);
  const correction = notes?.fare_correction || notes?.discount || null;

  const rawTripType = String(
    correction?.trip_type || notes?.trip_type || activeBooking?.trip_type || 'round_trip'
  ).toLowerCase();
  const tripType: 'round_trip' | 'morning_only' | 'afternoon_only' =
    rawTripType.includes('morning')
      ? 'morning_only'
      : rawTripType.includes('afternoon')
        ? 'afternoon_only'
        : 'round_trip';

  // 1. Prefer explicit City Manager approved per-leg KM fee
  const legSpecificKmNgn =
    legPeriod === 'morning'
      ? posNum(correction?.morning_km_fare ?? notes?.morning_km_fare)
      : posNum(correction?.afternoon_km_fare ?? notes?.afternoon_km_fare);

  const oneWayKmNgn = posNum(
    correction?.one_way_km_fare ??
      correction?.one_way_km_fee ??
      correction?.km_fee ??
      notes?.one_way_km_fare ??
      notes?.km_fee
  );

  const dailyKmNgn = posNum(
    correction?.daily_km_fare ??
      correction?.approved_km_fare ??
      notes?.daily_km_fare ??
      notes?.approved_km_fare
  );

  if (legSpecificKmNgn) {
    const split = splitFromApprovedKmFee(Math.round(legSpecificKmNgn * 100));
    return {
      studentId,
      parentUserId,
      schoolId,
      legPeriod,
      tripType,
      ...split,
      source: 'city_manager_booking',
    };
  }

  if (oneWayKmNgn) {
    const split = splitFromApprovedKmFee(Math.round(oneWayKmNgn * 100));
    return {
      studentId,
      parentUserId,
      schoolId,
      legPeriod,
      tripType,
      ...split,
      source: 'city_manager_booking',
    };
  }

  if (dailyKmNgn) {
    const legKmNgn = tripType === 'round_trip' ? dailyKmNgn / 2 : dailyKmNgn;
    const split = splitFromApprovedKmFee(Math.round(legKmNgn * 100));
    return {
      studentId,
      parentUserId,
      schoolId,
      legPeriod,
      tripType,
      ...split,
      source: 'city_manager_booking',
    };
  }

  // 2. Otherwise resolve City Manager approved inclusive gross fare (includes 6% charge)
  const legSpecificGrossNgn =
    legPeriod === 'morning'
      ? posNum(correction?.morning_fare ?? notes?.morning_fare)
      : posNum(correction?.afternoon_fare ?? notes?.afternoon_fare);

  if (legSpecificGrossNgn) {
    const split = splitGrossInclusive6Percent(Math.round(legSpecificGrossNgn * 100));
    return {
      studentId,
      parentUserId,
      schoolId,
      legPeriod,
      tripType,
      ...split,
      source: 'city_manager_booking',
    };
  }

  const dailyGrossNgn = posNum(
    correction?.discountedFare ??
      correction?.daily_fare ??
      notes?.daily_fare ??
      notes?.fareResult?.dailyFare ??
      activeBooking?.fare_amount
  );

  if (dailyGrossNgn) {
    const legGrossNgn = tripType === 'round_trip' ? dailyGrossNgn / 2 : dailyGrossNgn;
    const split = splitGrossInclusive6Percent(Math.round(legGrossNgn * 100));
    return {
      studentId,
      parentUserId,
      schoolId,
      legPeriod,
      tripType,
      ...split,
      source: 'city_manager_booking',
    };
  }

  // 3. Standard fallback: ₦500 KM fee + 6% (₦30) = ₦530 per leg (₦1,060 round-trip)
  const fallbackSplit = splitFromApprovedKmFee(50000);
  return {
    studentId,
    parentUserId,
    schoolId,
    legPeriod,
    tripType,
    ...fallbackSplit,
    source: 'default_fallback',
  };
}

