import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth/auth-server';
import { getAdminClient } from '@/lib/supabase/admin';
import { SeerBitClient } from '@/lib/payments/seerbit';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const session = getSessionFromRequest(request);
    if (!session?.user_id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getAdminClient();

    // 1. Fetch or lazily initialize parent wallet (prefer rows with a populated virtual account, most recently updated)
    const { data: userWallets, error: walletErr } = await supabase
      .from('wallets')
      .select('*')
      .eq('user_id', session.user_id)
      .order('updated_at', { ascending: false });

    if (walletErr) {
      console.error('[ParentWallet API] wallet select error:', walletErr);
      return NextResponse.json({ error: 'Failed to retrieve wallet', details: walletErr }, { status: 500 });
    }

    const parentWallets = (userWallets || []).filter((w) => w.entity_type === 'parent');
    let wallet =
      parentWallets.find((w) => Boolean(w.virtual_account_number)) ||
      parentWallets[0] ||
      (userWallets || []).find((w) => Boolean(w.virtual_account_number)) ||
      userWallets?.[0] ||
      null;

    // Lazy initialization if no wallet exists yet for this parent
    if (!wallet) {
      const parentSchoolId = session.roles?.find((r) => r.school_id)?.school_id || null;
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('full_name, email, phone')
        .eq('id', session.user_id)
        .maybeSingle();

      const ownerName = (profile?.full_name || session.full_name || '').trim();
      const rawEmail = (profile?.email || session.email || '').trim();
      const ownerEmail =
        rawEmail && !rawEmail.endsWith('.internal')
          ? rawEmail
          : process.env.SEERBIT_DEFAULT_EMAIL || 'support@myeduride.com';
      const ownerPhone = (profile?.phone || session.phone || '').trim() || undefined;

      let virtualAcc: { accountNumber?: string; bankName?: string; accountName?: string; reference: string } | null = null;
      if (ownerName) {
        const ref = `VIRT-PAR-${session.user_id.slice(0, 8).toUpperCase()}-${Date.now().toString().slice(-4)}`;
        const created = await SeerBitClient.createVirtualAccount({
          fullName: ownerName,
          email: ownerEmail,
          phoneNumber: ownerPhone,
          reference: ref,
        });
        if (created?.accountNumber) {
          virtualAcc = created;
        }
      }

      const { data: newWallet, error: createErr } = await supabase
        .from('wallets')
        .insert({
          user_id: session.user_id,
          entity_type: 'parent',
          school_id: parentSchoolId,
          available_balance_kobo: 0,
          reserved_balance_kobo: 0,
          escrow_balance_kobo: 0,
          locked_balance_kobo: 0,
          currency: 'NGN',
          virtual_account_number: virtualAcc?.accountNumber || null,
          virtual_bank_name: virtualAcc?.bankName || null,
          virtual_account_name: virtualAcc?.accountName || null,
          virtual_account_reference: virtualAcc?.reference || null,
          status: 'active',
        })
        .select()
        .single();

      if (createErr) {
        console.error('[ParentWallet API] wallet create error:', createErr);
        return NextResponse.json({ error: 'Failed to create wallet', details: createErr }, { status: 500 });
      }

      wallet = newWallet;
    } else if (!wallet.virtual_account_number) {
      // Auto-regenerate virtual account strictly from SeerBit if cleared/reset
      try {
        const { data: profile } = await supabase
          .from('user_profiles')
          .select('full_name, email, phone')
          .eq('id', session.user_id)
          .maybeSingle();

        const ownerName = (profile?.full_name || session.full_name || '').trim();
        const rawEmail = (profile?.email || session.email || '').trim();
        const ownerEmail =
          rawEmail && !rawEmail.endsWith('.internal')
            ? rawEmail
            : process.env.SEERBIT_DEFAULT_EMAIL || 'support@myeduride.com';
        const ownerPhone = (profile?.phone || session.phone || '').trim() || undefined;

        if (ownerName) {
          const ref = `VIRT-PAR-${session.user_id.slice(0, 8).toUpperCase()}-${Date.now().toString().slice(-4)}`;
          const virtualAcc = await SeerBitClient.createVirtualAccount({
            fullName: ownerName,
            email: ownerEmail,
            phoneNumber: ownerPhone,
            reference: ref,
          });

          if (virtualAcc?.accountNumber) {
            const { data: updatedWallet } = await supabase
              .from('wallets')
              .update({
                virtual_account_number: virtualAcc.accountNumber,
                virtual_bank_name: virtualAcc.bankName || null,
                virtual_account_name: virtualAcc.accountName || null,
                virtual_account_reference: virtualAcc.reference,
                updated_at: new Date().toISOString(),
              })
              .eq('id', wallet.id)
              .select()
              .single();

            if (updatedWallet) {
              wallet = updatedWallet;
            }
          }
        }
      } catch (virtErr) {
        console.warn('[ParentWallet API] Non-fatal virtual account regeneration error:', virtErr);
      }
    }

    // 2. Fetch recent ledger transactions
    const { data: transactions } = await supabase
      .from('wallet_transactions')
      .select('*')
      .eq('wallet_id', wallet.id)
      .order('created_at', { ascending: false })
      .limit(20);

    // 3. Fetch active escrow holds
    const { data: escrowHolds } = await supabase
      .from('escrow_holds')
      .select('id, gross_amount_kobo, status, student_id, trip_id, created_at')
      .eq('parent_wallet_id', wallet.id)
      .eq('status', 'HELD')
      .order('created_at', { ascending: false });

    // 4. Fetch parent's active escort bookings to resolve agreed daily transit fee
    const { data: parentBookings } = await supabase
      .from('transport_bookings')
      .select('id, notes, fare_amount, status, student:students(id, first_name, last_name)')
      .eq('parent_user_id', session.user_id)
      .not('status', 'in', '(cancelled,canceled,rejected)')
      .order('created_at', { ascending: false })
      .limit(5);

    let agreedDailyFee = 1060; // Standard 1 km round commute default
    if (parentBookings && parentBookings.length > 0) {
      for (const pb of parentBookings) {
        if (pb.notes) {
          try {
            const meta = typeof pb.notes === 'string' ? JSON.parse(pb.notes) : pb.notes;
            const fare = Number(
              meta.fare_correction?.discountedFare ||
              meta.discount?.discountedFare ||
              meta.daily_fare ||
              meta.fareResult?.dailyFare ||
              pb.fare_amount ||
              0
            );
            if (fare > 0) {
              agreedDailyFee = fare;
              break;
            }
          } catch {}
        }
      }
    }

    const availableKobo = Number(wallet.available_balance_kobo || 0);
    const escrowKobo = Number(wallet.escrow_balance_kobo || 0);
    const reservedKobo = Number(wallet.reserved_balance_kobo || 0);

    return NextResponse.json({
      success: true,
      agreed_daily_fee: agreedDailyFee,
      max_monthly_fee: agreedDailyFee * 20,
      max_school_days: 20,
      wallet: {
        id: wallet.id,
        currency: wallet.currency || 'NGN',
        available_balance_kobo: availableKobo,
        available_balance_ngn: availableKobo / 100,
        escrow_balance_kobo: escrowKobo,
        escrow_balance_ngn: escrowKobo / 100,
        reserved_balance_kobo: reservedKobo,
        reserved_balance_ngn: reservedKobo / 100,
        status: wallet.status || 'active',
        virtual_account: {
          account_number: wallet.virtual_account_number,
          bank_name: wallet.virtual_bank_name || null,
          account_name: wallet.virtual_account_name,
        },
      },
      transactions: (transactions || []).map((tx) => ({
        ...tx,
        amount_ngn: Number(tx.amount_kobo) / 100,
        balance_before_ngn: Number(tx.balance_before_kobo) / 100,
        balance_after_ngn: Number(tx.balance_after_kobo) / 100,
      })),
      escrow_holds: escrowHolds || [],
    });
  } catch (err: any) {
    console.error('[ParentWallet API] GET exception:', err);
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
  }
}
