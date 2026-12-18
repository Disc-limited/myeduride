import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import { getGateDayStatus } from '@/lib/gate/school-day-gate';
import { GateBillingEngine } from '@/lib/payments/gate-billing-engine';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/gate/status
 * Scope: gate:status:read
 * Returns school gate open/closed schedule status and remaining Gate Credit Units.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:status:read');
  if (!auth.ok) return auth.response;

  try {
    const supabase = getAdminClient();
    const [{ data: school }, gateDay, creditStatus] = await Promise.all([
      supabase
        .from('schools')
        .select('id, name, address, location_address, late_threshold, gps_lat, gps_lng')
        .eq('id', auth.schoolId)
        .maybeSingle(),
      getGateDayStatus(supabase, auth.schoolId),
      GateBillingEngine.getGateStationCreditStatus(auth.schoolId),
    ]);

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      school: school
        ? {
            id: school.id,
            name: school.name,
            address: school.location_address || school.address || null,
            late_threshold: school.late_threshold || '08:15',
            gps:
              school.gps_lat != null && school.gps_lng != null
                ? { lat: Number(school.gps_lat), lng: Number(school.gps_lng) }
                : null,
          }
        : { id: auth.schoolId, name: 'School' },
      gate_day: gateDay,
      gate_credits: {
        remaining_units: creditStatus.remaining_units,
        cost_per_scan_units: creditStatus.scan_unit_cost ?? 0.5,
        status: creditStatus.remaining_units <= 0 ? 'depleted' : creditStatus.remaining_units <= 5 ? 'low' : 'healthy',
      },
      api_key: {
        prefix: auth.key.key_prefix,
        environment: auth.key.environment,
        scopes: auth.key.scopes,
      },
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'internal_error');
    return gateApiError(auth.requestId, 'internal_error', err?.message || 'Failed to read gate status', 500);
  }
}
