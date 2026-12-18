import { NextRequest } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import { nowUtcIso } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

interface SyncStudentInput {
  external_id?: string | number;
  externalStudentId?: string | number;
  student_id_number?: string;
  register_no?: string;
  registerNo?: string;
  first_name?: string;
  firstName?: string;
  last_name?: string;
  lastName?: string;
  full_name?: string;
  fullName?: string;
  class_name?: string;
  className?: string;
  qr_code_data?: string;
  id_card_token?: string;
  idCardToken?: string;
  photo_url?: string | null;
  photoUrl?: string | null;
  is_active?: boolean;
  guardian?: {
    father_name?: string;
    fatherName?: string;
    mother_name?: string;
    motherName?: string;
    primary_phone?: string;
    primaryPhone?: string;
    email?: string;
    pickup_pass_code?: string;
    pickupPassCode?: string;
  };
}

/**
 * POST /api/v1/gate/roster/sync
 * Scope: gate:roster:write
 * Upserts external ERP students (e.g. Ugbekun 2.0) into the API key's school
 * so their existing QR / ID card tokens can be scanned at MyEduRide gates.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:roster:write');
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const rawStudents: SyncStudentInput[] = Array.isArray(body.students)
      ? body.students
      : Array.isArray(body.roster)
        ? body.roster
        : [];

    if (rawStudents.length === 0) {
      logGateApiRequest(auth, request, 400, 'empty_roster');
      return gateApiError(
        auth.requestId,
        'empty_roster',
        'Provide a non-empty `students` array to sync.',
        400
      );
    }

    if (rawStudents.length > 500) {
      logGateApiRequest(auth, request, 400, 'batch_too_large');
      return gateApiError(
        auth.requestId,
        'batch_too_large',
        'Maximum 500 students per sync batch. Please paginate larger rosters.',
        400
      );
    }

    const supabase = getAdminClient();
    const schoolId = auth.schoolId;
    const nowIso = nowUtcIso();

    // Load school classes so we can map class_name -> class_id (and ensure a fallback class exists)
    const { data: existingClasses } = await supabase
      .from('school_classes')
      .select('id, name')
      .eq('school_id', schoolId);

    const classByName = new Map<string, string>();
    for (const c of existingClasses || []) {
      if (c.name) classByName.set(String(c.name).trim().toLowerCase(), c.id);
    }

    let defaultClassId: string | null = existingClasses?.[0]?.id || null;
    if (!defaultClassId) {
      const { data: createdClass } = await supabase
        .from('school_classes')
        .insert({ school_id: schoolId, name: 'General', grade_level: 'General' })
        .select('id')
        .maybeSingle();
      defaultClassId = createdClass?.id || null;
      if (defaultClassId) classByName.set('general', defaultClassId);
    }

    // Load existing students for this school to match cleanly by student_id_number or qr_code_data
    const { data: existingStudents } = await supabase
      .from('students')
      .select('id, student_id_number, qr_code_data, custom_fields')
      .eq('school_id', schoolId)
      .limit(5000);

    const byIdNumber = new Map<string, any>();
    const byQrToken = new Map<string, any>();
    for (const st of existingStudents || []) {
      if (st.student_id_number) byIdNumber.set(String(st.student_id_number).trim().toLowerCase(), st);
      if (st.qr_code_data) byQrToken.set(String(st.qr_code_data).trim().toLowerCase(), st);
    }

    let created = 0;
    let updated = 0;
    const errors: Array<{ index: number; external_id?: string | number; error: string }> = [];
    const mappings: Array<{ external_id: string | number | null; student_id: string; student_id_number: string }> = [];

    for (let i = 0; i < rawStudents.length; i++) {
      const item = rawStudents[i];
      const extId = item.external_id ?? item.externalStudentId ?? null;
      const studentIdNumber = String(
        item.student_id_number || item.register_no || item.registerNo || (extId != null ? `EXT-${extId}` : '')
      ).trim();

      if (!studentIdNumber) {
        errors.push({ index: i, external_id: extId ?? undefined, error: 'Missing student_id_number / register_no' });
        continue;
      }

      const fullName = String(item.full_name || item.fullName || '').trim();
      let firstName = String(item.first_name || item.firstName || '').trim();
      let lastName = String(item.last_name || item.lastName || '').trim();
      if (!firstName && fullName) {
        const parts = fullName.split(/\s+/);
        firstName = parts[0] || 'Student';
        lastName = parts.slice(1).join(' ') || '-';
      }
      if (!firstName) firstName = 'Student';
      if (!lastName) lastName = '-';

      const qrCodeData = String(
        item.qr_code_data || item.id_card_token || item.idCardToken || studentIdNumber
      ).trim();

      const photoUrl = (item.photo_url ?? item.photoUrl ?? null) || null;
      const requestedClass = String(item.class_name || item.className || '').trim().toLowerCase();
      const classId = (requestedClass && classByName.get(requestedClass)) || defaultClassId;

      const guardian = item.guardian || {};
      const guardianName = [
        guardian.father_name || guardian.fatherName,
        guardian.mother_name || guardian.motherName,
      ]
        .filter(Boolean)
        .join(' / ');

      const existing =
        byIdNumber.get(studentIdNumber.toLowerCase()) ||
        byQrToken.get(qrCodeData.toLowerCase()) ||
        null;

      const mergedCustomFields = {
        ...(existing?.custom_fields || {}),
        external_source: auth.key.name,
        external_student_id: extId != null ? String(extId) : undefined,
        parent_name: guardianName || existing?.custom_fields?.parent_name || null,
        parent_phone: guardian.primary_phone || guardian.primaryPhone || existing?.custom_fields?.parent_phone || null,
        parent_email: guardian.email || existing?.custom_fields?.parent_email || null,
        pickup_pass_code:
          guardian.pickup_pass_code || guardian.pickupPassCode || existing?.custom_fields?.pickup_pass_code || null,
      };

      if (existing) {
        const { error: updErr } = await supabase
          .from('students')
          .update({
            first_name: firstName,
            last_name: lastName,
            student_id_number: studentIdNumber,
            qr_code_data: qrCodeData,
            ...(photoUrl ? { photo_url: photoUrl } : {}),
            ...(classId ? { class_id: classId } : {}),
            is_active: item.is_active !== false,
            custom_fields: mergedCustomFields,
            updated_at: nowIso,
          })
          .eq('id', existing.id)
          .eq('school_id', schoolId);

        if (updErr) {
          errors.push({ index: i, external_id: extId ?? undefined, error: updErr.message });
        } else {
          updated++;
          mappings.push({
            external_id: extId,
            student_id: existing.id,
            student_id_number: studentIdNumber,
          });
        }
      } else {
        const { data: inserted, error: insErr } = await supabase
          .from('students')
          .insert({
            school_id: schoolId,
            class_id: classId,
            first_name: firstName,
            last_name: lastName,
            student_id_number: studentIdNumber,
            qr_code_data: qrCodeData,
            photo_url: photoUrl,
            custom_fields: mergedCustomFields,
            is_active: item.is_active !== false,
            created_at: nowIso,
            updated_at: nowIso,
          })
          .select('id')
          .single();

        if (insErr) {
          errors.push({ index: i, external_id: extId ?? undefined, error: insErr.message });
        } else {
          created++;
          byIdNumber.set(studentIdNumber.toLowerCase(), { id: inserted.id, custom_fields: mergedCustomFields });
          byQrToken.set(qrCodeData.toLowerCase(), { id: inserted.id, custom_fields: mergedCustomFields });
          mappings.push({
            external_id: extId,
            student_id: inserted.id,
            student_id_number: studentIdNumber,
          });
        }
      }
    }

    logGateApiRequest(auth, request, 200);
    return gateApiJson(auth, {
      synced_count: created + updated,
      created_count: created,
      updated_count: updated,
      error_count: errors.length,
      errors: errors.slice(0, 25),
      mappings,
    });
  } catch (err: any) {
    logGateApiRequest(auth, request, 500, 'roster_sync_error');
    return gateApiError(
      auth.requestId,
      'roster_sync_error',
      err?.message || 'Failed to sync external roster',
      500
    );
  }
}

