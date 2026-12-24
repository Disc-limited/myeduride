-- ============================================================================
-- Migration 040: Per-Leg Parent Escrow Hold & Dual DISC Limited Revenue Wallets
--
-- Payment Structure:
--   1. At vehicle boarding (morning or afternoon leg):
--      - Deduct City Manager approved leg fare (KM fee + 6% charge) from Parent wallet
--      - Block boarding if Parent available balance < leg fare
--      - Move funds atomically to Parent escrow_balance_kobo + escrow_holds (HELD)
--   2. At drop-off (school for morning leg, home for afternoon leg):
--      - Release held leg escrow atomically:
--          * 80% of approved KM fee -> Escort wallet (available_balance_kobo)
--          * 20% of approved KM fee -> DISC Limited 20% KM Commission Account (disc_km_commission)
--          *  6% service charge     -> DISC Limited 6% Service Charge Account (disc_service_charge)
-- ============================================================================

-- 1. Extend escrow_holds for per-leg tracking and idempotency
ALTER TABLE public.escrow_holds
  ADD COLUMN IF NOT EXISTS leg_period VARCHAR(20) DEFAULT 'daily',
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160);

CREATE UNIQUE INDEX IF NOT EXISTS idx_escrow_holds_idempotency_active
  ON public.escrow_holds (idempotency_key)
  WHERE idempotency_key IS NOT NULL AND status IN ('HELD', 'RELEASED');

CREATE INDEX IF NOT EXISTS idx_escrow_holds_student_leg_status
  ON public.escrow_holds (student_id, leg_period, status, created_at DESC);

-- 2. Ensure the two distinct DISC Limited financial accounts exist
INSERT INTO public.wallets (entity_type, currency, available_balance_kobo, virtual_account_name, status)
SELECT 'disc_km_commission', 'NGN', 0, 'DISC Limited — 20% KM Commission Account', 'active'
WHERE NOT EXISTS (SELECT 1 FROM public.wallets WHERE entity_type = 'disc_km_commission');

INSERT INTO public.wallets (entity_type, currency, available_balance_kobo, virtual_account_name, status)
SELECT 'disc_service_charge', 'NGN', 0, 'DISC Limited — 6% Service Charge Account', 'active'
WHERE NOT EXISTS (SELECT 1 FROM public.wallets WHERE entity_type = 'disc_service_charge');

-- 3. Atomic Per-Leg Escrow Hold (Triggered when child is accepted into vehicle)
CREATE OR REPLACE FUNCTION public.execute_atomic_leg_escrow_hold(
  p_student_id          UUID,
  p_parent_user_id      UUID,
  p_school_id           UUID,
  p_escort_wallet_id    UUID,
  p_km_fee_kobo         BIGINT,
  p_service_charge_kobo BIGINT,
  p_leg_period          VARCHAR(20),
  p_idempotency_key     VARCHAR(160),
  p_session_id          VARCHAR(120) DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_existing_hold       RECORD;
  v_parent_wallet       RECORD;
  v_gross_kobo          BIGINT;
  v_disc_km_20_kobo     BIGINT;
  v_escort_80_kobo      BIGINT;
  v_disc_charge_6_kobo  BIGINT;
  v_disc_total_kobo     BIGINT;
  v_bal_before          BIGINT;
  v_bal_after           BIGINT;
  v_ref                 VARCHAR(140);
  v_hold_id             UUID;
BEGIN
  -- 0. Validate inputs
  IF p_km_fee_kobo IS NULL OR p_km_fee_kobo <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_KM_FEE');
  END IF;

  v_disc_charge_6_kobo := GREATEST(0, COALESCE(p_service_charge_kobo, ROUND(p_km_fee_kobo * 6::NUMERIC / 100)));
  v_gross_kobo         := p_km_fee_kobo + v_disc_charge_6_kobo;
  v_disc_km_20_kobo    := ROUND(p_km_fee_kobo * 20::NUMERIC / 100);
  v_escort_80_kobo     := p_km_fee_kobo - v_disc_km_20_kobo;
  v_disc_total_kobo    := v_disc_km_20_kobo + v_disc_charge_6_kobo;

  ASSERT (v_escort_80_kobo + v_disc_km_20_kobo + v_disc_charge_6_kobo) = v_gross_kobo,
    'FATAL: Per-leg escrow split mismatch';

  -- 1. Idempotency check (do not double-charge if already held/released for this student + leg + date)
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing_hold
    FROM public.escrow_holds
    WHERE idempotency_key = p_idempotency_key
      AND status IN ('HELD', 'RELEASED')
    LIMIT 1;

    IF FOUND THEN
      -- Attach escort wallet if it was missing previously
      IF v_existing_hold.escort_wallet_id IS NULL AND p_escort_wallet_id IS NOT NULL THEN
        UPDATE public.escrow_holds
        SET escort_wallet_id = p_escort_wallet_id, updated_at = NOW()
        WHERE id = v_existing_hold.id;
      END IF;

      RETURN jsonb_build_object(
        'success', true,
        'already_held', true,
        'status', v_existing_hold.status,
        'escrow_hold_id', v_existing_hold.id,
        'gross_kobo', v_existing_hold.gross_amount_kobo
      );
    END IF;
  END IF;

  -- 2. Lock Parent Wallet FOR UPDATE (prefer parent entity_type with highest available balance)
  SELECT * INTO v_parent_wallet
  FROM public.wallets
  WHERE user_id = p_parent_user_id AND entity_type = 'parent'
  ORDER BY available_balance_kobo DESC, updated_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT * INTO v_parent_wallet
    FROM public.wallets
    WHERE user_id = p_parent_user_id
    ORDER BY available_balance_kobo DESC, updated_at DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INSUFFICIENT_FUNDS',
      'reason', 'WALLET_NOT_FOUND',
      'available_balance_kobo', 0,
      'required_kobo', v_gross_kobo,
      'available_balance_ngn', 0,
      'required_ngn', v_gross_kobo / 100.0
    );
  END IF;

  v_bal_before := COALESCE(v_parent_wallet.available_balance_kobo, 0);

  -- 3. Block boarding if insufficient balance
  IF v_bal_before < v_gross_kobo THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INSUFFICIENT_FUNDS',
      'available_balance_kobo', v_bal_before,
      'required_kobo', v_gross_kobo,
      'available_balance_ngn', v_bal_before / 100.0,
      'required_ngn', v_gross_kobo / 100.0
    );
  END IF;

  v_bal_after := v_bal_before - v_gross_kobo;
  v_ref := 'HOLD-' || UPPER(COALESCE(p_leg_period, 'LEG')) || '-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || SUBSTR(p_student_id::text, 1, 8) || '-' || SUBSTR(gen_random_uuid()::text, 1, 6);

  -- 4. Move funds from Parent Available Balance -> Escrow Balance
  UPDATE public.wallets
  SET available_balance_kobo = v_bal_after,
      escrow_balance_kobo = COALESCE(escrow_balance_kobo, 0) + v_gross_kobo,
      updated_at = NOW()
  WHERE id = v_parent_wallet.id;

  -- 5. Parent Ledger Debit Entry
  INSERT INTO public.wallet_transactions (
    wallet_id,
    transaction_type,
    channel,
    amount_kobo,
    balance_before_kobo,
    balance_after_kobo,
    reference,
    trip_id,
    student_id,
    status,
    description,
    metadata
  ) VALUES (
    v_parent_wallet.id,
    'DEBIT',
    'TRIP_ESCROW_HOLD',
    v_gross_kobo,
    v_bal_before,
    v_bal_after,
    v_ref,
    COALESCE(p_session_id, p_idempotency_key),
    p_student_id,
    'COMPLETED',
    'Vehicle boarding escrow hold (' || COALESCE(p_leg_period, 'trip') || ' leg): KM fee + 6% charge',
    jsonb_build_object(
      'leg_period', p_leg_period,
      'idempotency_key', p_idempotency_key,
      'km_fee_kobo', p_km_fee_kobo,
      'escort_80_kobo', v_escort_80_kobo,
      'disc_km_20_kobo', v_disc_km_20_kobo,
      'disc_charge_6_kobo', v_disc_charge_6_kobo
    )
  );

  -- 6. Create Escrow Hold record
  INSERT INTO public.escrow_holds (
    parent_wallet_id,
    escort_wallet_id,
    student_id,
    school_id,
    trip_id,
    leg_period,
    idempotency_key,
    gross_amount_kobo,
    vat_kobo,
    km_fee_kobo,
    myeduride_km_fee_kobo,
    driver_share_kobo,
    myeduride_total_kobo,
    status
  ) VALUES (
    v_parent_wallet.id,
    p_escort_wallet_id,
    p_student_id,
    p_school_id,
    COALESCE(p_session_id, p_idempotency_key),
    COALESCE(p_leg_period, 'morning'),
    p_idempotency_key,
    v_gross_kobo,
    v_disc_charge_6_kobo,
    p_km_fee_kobo,
    v_disc_km_20_kobo,
    v_escort_80_kobo,
    v_disc_total_kobo,
    'HELD'
  ) RETURNING id INTO v_hold_id;

  -- 7. Show pending earnings on Escort Wallet until drop-off release
  IF p_escort_wallet_id IS NOT NULL THEN
    UPDATE public.wallets
    SET pending_earnings_kobo = COALESCE(pending_earnings_kobo, 0) + v_escort_80_kobo,
        updated_at = NOW()
    WHERE id = p_escort_wallet_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_held', false,
    'escrow_hold_id', v_hold_id,
    'reference', v_ref,
    'leg_period', p_leg_period,
    'gross_kobo', v_gross_kobo,
    'gross_ngn', v_gross_kobo / 100.0,
    'km_fee_kobo', p_km_fee_kobo,
    'escort_80_kobo', v_escort_80_kobo,
    'disc_km_20_kobo', v_disc_km_20_kobo,
    'disc_charge_6_kobo', v_disc_charge_6_kobo,
    'available_balance_after_ngn', v_bal_after / 100.0
  );
END;
$$;

-- 4. Atomic Per-Leg Escrow Release (Triggered when child is dropped at school / home)
--    Splits held funds into:
--      * 80% of KM fee  -> Escort Wallet (available_balance_kobo)
--      * 20% of KM fee  -> DISC Limited 20% KM Commission Account (disc_km_commission)
--      *  6% charge     -> DISC Limited 6% Service Charge Account (disc_service_charge)
CREATE OR REPLACE FUNCTION public.execute_atomic_leg_escrow_release(
  p_student_id        UUID,
  p_leg_period        VARCHAR(20),
  p_escort_wallet_id  UUID DEFAULT NULL,
  p_idempotency_key   VARCHAR(160) DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_hold               RECORD;
  v_parent_wallet      RECORD;
  v_escort_wallet      RECORD;
  v_disc_km_wallet     RECORD;
  v_disc_chg_wallet    RECORD;
  v_target_escort_id   UUID;
  v_gross_kobo         BIGINT;
  v_escort_80_kobo     BIGINT;
  v_disc_km_20_kobo    BIGINT;
  v_disc_chg_6_kobo    BIGINT;
  v_escort_before      BIGINT;
  v_escort_after       BIGINT;
  v_disc_km_before     BIGINT;
  v_disc_km_after      BIGINT;
  v_disc_chg_before    BIGINT;
  v_disc_chg_after     BIGINT;
  v_rel_prefix         VARCHAR(80);
BEGIN
  -- 1. Find HELD escrow row for this student & leg (prefer exact idempotency_key match first)
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_hold
    FROM public.escrow_holds
    WHERE idempotency_key = p_idempotency_key
      AND status = 'HELD'
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    SELECT * INTO v_hold
    FROM public.escrow_holds
    WHERE student_id = p_student_id
      AND status = 'HELD'
      AND (p_leg_period IS NULL OR leg_period = p_leg_period)
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NO_ACTIVE_ESCROW_HOLD', 'leg_period', p_leg_period);
  END IF;

  v_gross_kobo      := v_hold.gross_amount_kobo;
  v_escort_80_kobo  := v_hold.driver_share_kobo;
  v_disc_km_20_kobo := v_hold.myeduride_km_fee_kobo;
  v_disc_chg_6_kobo := v_hold.vat_kobo;

  ASSERT (v_escort_80_kobo + v_disc_km_20_kobo + v_disc_chg_6_kobo) = v_gross_kobo,
    'FATAL: Escrow release split mismatch';

  v_rel_prefix := 'REL-' || UPPER(COALESCE(v_hold.leg_period, 'LEG')) || '-' || SUBSTR(v_hold.id::text, 1, 8);

  -- 2. Deduct from Parent Escrow Balance
  SELECT * INTO v_parent_wallet
  FROM public.wallets
  WHERE id = v_hold.parent_wallet_id
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.wallets
    SET escrow_balance_kobo = GREATEST(0, COALESCE(escrow_balance_kobo, 0) - v_gross_kobo),
        updated_at = NOW()
    WHERE id = v_parent_wallet.id;
  END IF;

  -- 3. Credit 80% KM Fee to Escort Wallet
  v_target_escort_id := COALESCE(p_escort_wallet_id, v_hold.escort_wallet_id);
  IF v_target_escort_id IS NOT NULL AND v_escort_80_kobo > 0 THEN
    SELECT * INTO v_escort_wallet
    FROM public.wallets
    WHERE id = v_target_escort_id
    FOR UPDATE;

    IF FOUND THEN
      v_escort_before := COALESCE(v_escort_wallet.available_balance_kobo, 0);
      v_escort_after  := v_escort_before + v_escort_80_kobo;

      UPDATE public.wallets
      SET available_balance_kobo = v_escort_after,
          pending_earnings_kobo = GREATEST(0, COALESCE(pending_earnings_kobo, 0) - v_escort_80_kobo),
          updated_at = NOW()
      WHERE id = v_escort_wallet.id;

      INSERT INTO public.wallet_transactions (
        wallet_id, transaction_type, channel, amount_kobo,
        balance_before_kobo, balance_after_kobo, reference,
        trip_id, student_id, status, description, metadata
      ) VALUES (
        v_escort_wallet.id, 'CREDIT', 'DRIVER_FARE_SHARE', v_escort_80_kobo,
        v_escort_before, v_escort_after, v_rel_prefix || '-ESC-' || SUBSTR(gen_random_uuid()::text, 1, 5),
        v_hold.trip_id, p_student_id, 'COMPLETED',
        '80% Escort KM fare credited on ' || COALESCE(v_hold.leg_period, 'trip') || ' drop-off',
        jsonb_build_object(
          'escrow_hold_id', v_hold.id,
          'leg_period', v_hold.leg_period,
          'km_fee_kobo', v_hold.km_fee_kobo,
          'share_percent', 80
        )
      );
    END IF;
  END IF;

  -- 4. Credit 20% KM Commission to DISC Limited KM Commission Account
  SELECT * INTO v_disc_km_wallet
  FROM public.wallets
  WHERE entity_type = 'disc_km_commission'
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.wallets (entity_type, currency, available_balance_kobo, virtual_account_name, status)
    VALUES ('disc_km_commission', 'NGN', 0, 'DISC Limited — 20% KM Commission Account', 'active')
    RETURNING * INTO v_disc_km_wallet;
  END IF;

  IF v_disc_km_20_kobo > 0 THEN
    v_disc_km_before := COALESCE(v_disc_km_wallet.available_balance_kobo, 0);
    v_disc_km_after  := v_disc_km_before + v_disc_km_20_kobo;

    UPDATE public.wallets
    SET available_balance_kobo = v_disc_km_after,
        updated_at = NOW()
    WHERE id = v_disc_km_wallet.id;

    INSERT INTO public.wallet_transactions (
      wallet_id, transaction_type, channel, amount_kobo,
      balance_before_kobo, balance_after_kobo, reference,
      trip_id, student_id, status, description, metadata
    ) VALUES (
      v_disc_km_wallet.id, 'CREDIT', 'DISC_KM_COMMISSION_20', v_disc_km_20_kobo,
      v_disc_km_before, v_disc_km_after, v_rel_prefix || '-KM20-' || SUBSTR(gen_random_uuid()::text, 1, 5),
      v_hold.trip_id, p_student_id, 'COMPLETED',
      'DISC Limited 20% KM fee (' || COALESCE(v_hold.leg_period, 'trip') || ' drop-off)',
      jsonb_build_object(
        'escrow_hold_id', v_hold.id,
        'leg_period', v_hold.leg_period,
        'school_id', v_hold.school_id,
        'revenue_bucket', 'km_commission_20'
      )
    );
  END IF;

  -- 5. Credit 6% Service Charge to DISC Limited Service Charge Account
  SELECT * INTO v_disc_chg_wallet
  FROM public.wallets
  WHERE entity_type = 'disc_service_charge'
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.wallets (entity_type, currency, available_balance_kobo, virtual_account_name, status)
    VALUES ('disc_service_charge', 'NGN', 0, 'DISC Limited — 6% Service Charge Account', 'active')
    RETURNING * INTO v_disc_chg_wallet;
  END IF;

  IF v_disc_chg_6_kobo > 0 THEN
    v_disc_chg_before := COALESCE(v_disc_chg_wallet.available_balance_kobo, 0);
    v_disc_chg_after  := v_disc_chg_before + v_disc_chg_6_kobo;

    UPDATE public.wallets
    SET available_balance_kobo = v_disc_chg_after,
        updated_at = NOW()
    WHERE id = v_disc_chg_wallet.id;

    INSERT INTO public.wallet_transactions (
      wallet_id, transaction_type, channel, amount_kobo,
      balance_before_kobo, balance_after_kobo, reference,
      trip_id, student_id, status, description, metadata
    ) VALUES (
      v_disc_chg_wallet.id, 'CREDIT', 'DISC_SERVICE_CHARGE_6', v_disc_chg_6_kobo,
      v_disc_chg_before, v_disc_chg_after, v_rel_prefix || '-CHG6-' || SUBSTR(gen_random_uuid()::text, 1, 5),
      v_hold.trip_id, p_student_id, 'COMPLETED',
      'DISC Limited 6% service charge (' || COALESCE(v_hold.leg_period, 'trip') || ' drop-off)',
      jsonb_build_object(
        'escrow_hold_id', v_hold.id,
        'leg_period', v_hold.leg_period,
        'school_id', v_hold.school_id,
        'revenue_bucket', 'service_charge_6'
      )
    );
  END IF;

  -- 6. Mark Escrow Hold RELEASED
  UPDATE public.escrow_holds
  SET status = 'RELEASED',
      escort_wallet_id = COALESCE(escort_wallet_id, v_target_escort_id),
      approved_at = NOW(),
      updated_at = NOW()
  WHERE id = v_hold.id;

  -- 7. Update daily trip settlement status
  UPDATE public.escort_student_daily_trips
  SET settlement_status = 'settled',
      fee_deducted = true,
      fee_status = 'paid',
      settled_at = NOW(),
      updated_at = NOW()
  WHERE student_id = p_student_id
    AND trip_date = (NOW() AT TIME ZONE 'Africa/Lagos')::DATE;

  RETURN jsonb_build_object(
    'success', true,
    'escrow_hold_id', v_hold.id,
    'leg_period', v_hold.leg_period,
    'gross_kobo', v_gross_kobo,
    'gross_ngn', v_gross_kobo / 100.0,
    'escort_80_kobo', v_escort_80_kobo,
    'escort_80_ngn', v_escort_80_kobo / 100.0,
    'disc_km_20_kobo', v_disc_km_20_kobo,
    'disc_km_20_ngn', v_disc_km_20_kobo / 100.0,
    'disc_charge_6_kobo', v_disc_chg_6_kobo,
    'disc_charge_6_ngn', v_disc_chg_6_kobo / 100.0,
    'escort_wallet_id', v_target_escort_id,
    'disc_km_wallet_id', v_disc_km_wallet.id,
    'disc_charge_wallet_id', v_disc_chg_wallet.id
  );
END;
$$;

NOTIFY pgrst, 'reload schema';

