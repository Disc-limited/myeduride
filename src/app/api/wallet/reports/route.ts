import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest, sessionHasRole } from '@/lib/session';
import { getAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

function computeLagosPeriodBounds(period: ReportPeriod, anchorDateStr?: string | null) {
  // Africa/Lagos is UTC+1 (no DST)
  const LAGOS_OFFSET_MS = 60 * 60 * 1000;
  let year: number;
  let month: number; // 0-indexed
  let day: number;

  if (anchorDateStr && /^\d{4}-\d{2}-\d{2}$/.test(anchorDateStr)) {
    const [y, m, d] = anchorDateStr.split('-').map(Number);
    year = y;
    month = m - 1;
    day = d;
  } else {
    const nowLagos = new Date(Date.now() + LAGOS_OFFSET_MS);
    year = nowLagos.getUTCFullYear();
    month = nowLagos.getUTCMonth();
    day = nowLagos.getUTCDate();
  }

  let startUtcMs: number;
  let endUtcMs: number;
  let label: string;

  if (period === 'weekly') {
    const anchorMidnightUtc = Date.UTC(year, month, day, 0, 0, 0, 0);
    const dow = new Date(anchorMidnightUtc).getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    const weekStartUtc = anchorMidnightUtc + mondayOffset * 86400000;
    const weekEndUtc = weekStartUtc + 7 * 86400000 - 1;
    startUtcMs = weekStartUtc - LAGOS_OFFSET_MS;
    endUtcMs = weekEndUtc - LAGOS_OFFSET_MS;
    const startLabel = new Date(weekStartUtc).toISOString().slice(0, 10);
    const endLabel = new Date(weekEndUtc).toISOString().slice(0, 10);
    label = `Weekly (${startLabel} to ${endLabel})`;
  } else if (period === 'monthly') {
    const monthStartUtc = Date.UTC(year, month, 1, 0, 0, 0, 0);
    const nextMonthStartUtc = Date.UTC(year, month + 1, 1, 0, 0, 0, 0);
    startUtcMs = monthStartUtc - LAGOS_OFFSET_MS;
    endUtcMs = nextMonthStartUtc - 1 - LAGOS_OFFSET_MS;
    label = `Monthly (${year}-${String(month + 1).padStart(2, '0')})`;
  } else if (period === 'yearly') {
    const yearStartUtc = Date.UTC(year, 0, 1, 0, 0, 0, 0);
    const nextYearStartUtc = Date.UTC(year + 1, 0, 1, 0, 0, 0, 0);
    startUtcMs = yearStartUtc - LAGOS_OFFSET_MS;
    endUtcMs = nextYearStartUtc - 1 - LAGOS_OFFSET_MS;
    label = `Yearly (${year})`;
  } else {
    const dayStartUtc = Date.UTC(year, month, day, 0, 0, 0, 0);
    const nextDayStartUtc = Date.UTC(year, month, day + 1, 0, 0, 0, 0);
    startUtcMs = dayStartUtc - LAGOS_OFFSET_MS;
    endUtcMs = nextDayStartUtc - 1 - LAGOS_OFFSET_MS;
    label = `Daily (${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')})`;
  }

  return {
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
    anchorDate: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    label,
  };
}

function escapeCsv(val: unknown): string {
  const s = val == null ? '' : String(val);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * GET /api/wallet/reports
 * Query params:
 *   - period: daily | weekly | monthly | yearly (default: daily)
 *   - date: YYYY-MM-DD (optional anchor date, defaults to today in Africa/Lagos)
 *   - entity_type: optional filter (Super Admin: all | disc_km_commission | disc_service_charge | escort | parent | school)
 *   - wallet_id: optional specific wallet UUID (Super Admin or owner)
 *   - type: ALL | CREDIT | DEBIT
 *   - format: json | csv (default: json)
 */
export async function GET(request: NextRequest) {
  try {
    const session = getSessionFromRequest(request);
    if (!session?.user_id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawPeriod = (searchParams.get('period') || 'daily').toLowerCase();
    const period: ReportPeriod = (['daily', 'weekly', 'monthly', 'yearly'] as const).includes(rawPeriod as any)
      ? (rawPeriod as ReportPeriod)
      : 'daily';
    const anchorDate = searchParams.get('date');
    const requestedEntityType = (searchParams.get('entity_type') || '').trim().toLowerCase();
    const requestedWalletId = (searchParams.get('wallet_id') || '').trim();
    const txTypeFilter = (searchParams.get('type') || 'ALL').toUpperCase();
    const format = (searchParams.get('format') || 'json').toLowerCase();

    const isSuperAdmin = sessionHasRole(session, 'super_admin');
    const isEscort = session.roles?.some((r) => r.role === 'escort' || r.role === 'school_escort');
    const isSchoolAdmin = session.roles?.some((r) => r.role === 'school_admin');

    const supabase = getAdminClient();
    const bounds = computeLagosPeriodBounds(period, anchorDate);

    // 1. Resolve permitted wallet IDs
    let walletRows: any[] = [];
    if (isSuperAdmin) {
      let wq = supabase.from('wallets').select('id, user_id, school_id, entity_type, virtual_account_name');
      if (requestedWalletId) {
        wq = wq.eq('id', requestedWalletId);
      } else if (requestedEntityType && requestedEntityType !== 'all') {
        wq = wq.eq('entity_type', requestedEntityType);
      }
      const { data } = await wq;
      walletRows = data || [];
    } else if (isSchoolAdmin && requestedEntityType === 'school') {
      const schoolIds = session.roles.map((r) => r.school_id).filter(Boolean) as string[];
      if (schoolIds.length > 0) {
        const { data } = await supabase
          .from('wallets')
          .select('id, user_id, school_id, entity_type, virtual_account_name')
          .eq('entity_type', 'school')
          .in('school_id', schoolIds);
        walletRows = data || [];
      }
    } else {
      // Escort or Parent: strictly own wallet(s)
      let wq = supabase
        .from('wallets')
        .select('id, user_id, school_id, entity_type, virtual_account_name')
        .eq('user_id', session.user_id);

      if (requestedEntityType && requestedEntityType !== 'all') {
        wq = wq.eq('entity_type', requestedEntityType);
      } else if (isEscort) {
        wq = wq.eq('entity_type', 'escort');
      }
      const { data } = await wq;
      walletRows = data || [];
    }

    const walletMap = new Map<string, any>();
    for (const w of walletRows) walletMap.set(w.id, w);
    const walletIds = walletRows.map((w) => w.id);

    let transactions: any[] = [];
    if (walletIds.length > 0) {
      let tq = supabase
        .from('wallet_transactions')
        .select(
          'id, wallet_id, transaction_type, channel, amount_kobo, balance_before_kobo, balance_after_kobo, reference, trip_id, student_id, status, description, metadata, hash, created_at'
        )
        .in('wallet_id', walletIds)
        .gte('created_at', bounds.startIso)
        .lte('created_at', bounds.endIso)
        .order('created_at', { ascending: false })
        .limit(2000);

      if (txTypeFilter === 'CREDIT' || txTypeFilter === 'DEBIT') {
        tq = tq.eq('transaction_type', txTypeFilter);
      }

      const { data: txRows, error: txErr } = await tq;
      if (txErr) {
        return NextResponse.json({ error: txErr.message }, { status: 500 });
      }
      transactions = txRows || [];
    }

    // 2. Compute intact period totals
    let totalCreditsKobo = 0;
    let totalDebitsKobo = 0;
    let escortEarningsKobo = 0;
    let escortWithdrawalsKobo = 0;
    let discKm20Kobo = 0;
    let discCharge6Kobo = 0;

    const enriched = transactions.map((tx) => {
      const amtKobo = Number(tx.amount_kobo || 0);
      const isCredit = String(tx.transaction_type || '').toUpperCase() === 'CREDIT';
      const channel = String(tx.channel || '').toUpperCase();
      const w = walletMap.get(tx.wallet_id);

      if (isCredit) totalCreditsKobo += amtKobo;
      else totalDebitsKobo += amtKobo;

      if (channel === 'DRIVER_FARE_SHARE' && isCredit) escortEarningsKobo += amtKobo;
      if ((channel === 'ESCORT_PAYOUT' || channel === 'WITHDRAWAL') && !isCredit) escortWithdrawalsKobo += amtKobo;
      if (channel === 'DISC_KM_COMMISSION_20' && isCredit) discKm20Kobo += amtKobo;
      if (channel === 'DISC_SERVICE_CHARGE_6' && isCredit) discCharge6Kobo += amtKobo;

      return {
        id: tx.id,
        created_at: tx.created_at,
        reference: tx.reference,
        wallet_id: tx.wallet_id,
        entity_type: w?.entity_type || 'unknown',
        account_label: w?.virtual_account_name || w?.entity_type || 'Wallet',
        transaction_type: tx.transaction_type,
        channel: tx.channel,
        amount_kobo: amtKobo,
        amount_ngn: amtKobo / 100,
        balance_before_ngn: Number(tx.balance_before_kobo || 0) / 100,
        balance_after_ngn: Number(tx.balance_after_kobo || 0) / 100,
        status: tx.status || 'COMPLETED',
        description: tx.description || '',
        hash: tx.hash || null,
        metadata: tx.metadata || null,
      };
    });

    const summary = {
      total_transactions: enriched.length,
      total_credits_ngn: totalCreditsKobo / 100,
      total_debits_ngn: totalDebitsKobo / 100,
      net_flow_ngn: (totalCreditsKobo - totalDebitsKobo) / 100,
      escort_earnings_ngn: escortEarningsKobo / 100,
      escort_withdrawals_ngn: escortWithdrawalsKobo / 100,
      disc_km_20_ngn: discKm20Kobo / 100,
      disc_charge_6_ngn: discCharge6Kobo / 100,
      disc_total_realized_ngn: (discKm20Kobo + discCharge6Kobo) / 100,
    };

    if (format === 'csv') {
      const headers = [
        'Date/Time (UTC)',
        'Reference',
        'Account Type',
        'Type',
        'Channel',
        'Amount (NGN)',
        'Balance Before (NGN)',
        'Balance After (NGN)',
        'Status',
        'Description',
        'Audit Hash',
      ];

      const lines = [
        `"MYEDURIDE FINANCIAL TRANSACTION REPORT — ${bounds.label.toUpperCase()}"`,
        `"Total Transactions: ${summary.total_transactions}","Total Credits (NGN): ${summary.total_credits_ngn.toFixed(2)}","Total Debits (NGN): ${summary.total_debits_ngn.toFixed(2)}","DISC 20% KM (NGN): ${summary.disc_km_20_ngn.toFixed(2)}","DISC 6% Charge (NGN): ${summary.disc_charge_6_ngn.toFixed(2)}"`,
        '',
        headers.join(','),
        ...enriched.map((row) =>
          [
            escapeCsv(row.created_at),
            escapeCsv(row.reference),
            escapeCsv(row.entity_type),
            escapeCsv(row.transaction_type),
            escapeCsv(row.channel),
            row.amount_ngn.toFixed(2),
            row.balance_before_ngn.toFixed(2),
            row.balance_after_ngn.toFixed(2),
            escapeCsv(row.status),
            escapeCsv(row.description),
            escapeCsv(row.hash || ''),
          ].join(',')
        ),
      ];

      return new NextResponse(lines.join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="myeduride-financial-report-${period}-${bounds.anchorDate}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json({
      success: true,
      period,
      range: bounds,
      summary,
      transactions: enriched,
    });
  } catch (err: any) {
    console.error('[GET /api/wallet/reports] Error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to generate financial report' }, { status: 500 });
  }
}

