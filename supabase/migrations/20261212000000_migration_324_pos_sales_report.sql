-- migration_324_pos_sales_report.sql
-- Read-only POS sales report for managers, behind one SECURITY DEFINER function.
--
-- Rules enforced here, not in the app:
--   * auth.uid() is required on every call.
--   * The caller needs the existing POS reports permission ('pos.reports.view')
--     or pos_can_manage() for EVERY branch the report reads. Business-wide
--     (branch NULL) rights cover all branches; otherwise the report is limited
--     to the branches the caller may report on. Sales, refunds and cash
--     movements without a branch are visible only with business-wide rights.
--   * Dates are business-local calendar dates plus the business IANA timezone.
--     The half-open UTC window is computed with AT TIME ZONE here so a report
--     day means the business day (DST included).
--   * Refunds are counted by the date they were refunded (pos_refunds.created_at),
--     never by the date of the original sale.
--   * Voided sales are excluded from every sales/payment total and returned
--     separately (count + total).
--   * Money is never added across currencies: the function returns one block
--     per currency and a currency_count. A combined currency is only present
--     when currency_count = 1.
--   * Best sellers and cash pay in/out respect the same filters and window.
--
-- Permissions: EXECUTE is granted to authenticated only. PUBLIC, anon and
-- service_role are revoked. service_role cannot pass the auth.uid() guard.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_sales') IS NULL
     OR to_regclass('public.pos_sale_items') IS NULL
     OR to_regclass('public.pos_sale_payments') IS NULL
     OR to_regclass('public.pos_refunds') IS NULL
     OR to_regclass('public.pos_refund_lines') IS NULL
     OR to_regclass('public.pos_cash_movements') IS NULL
     OR to_regclass('public.pos_shifts') IS NULL
     OR to_regclass('public.pos_registers') IS NULL
     OR to_regclass('public.business_branches') IS NULL
     OR to_regclass('public.pos_settings') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_PRECONDITION: migrations 300-303 and 322-323 must be applied';
  END IF;
  IF to_regprocedure('public.pos_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_PRECONDITION: permission helpers from 287-288 are missing';
  END IF;
  IF to_regprocedure('public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_PRECONDITION: pos_get_pos_sales_report already exists';
  END IF;
  IF to_regprocedure('public.pos_get_pos_sales_report_context(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_PRECONDITION: pos_get_pos_sales_report_context already exists';
  END IF;
END
$pre$;

CREATE FUNCTION public.pos_get_pos_sales_report(
  p_business_id uuid,
  p_start_date date,
  p_end_date date,
  p_timezone text,
  p_branch_id uuid,
  p_register_id uuid,
  p_cashier_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $report$
DECLARE
  v_uid uuid := auth.uid();
  v_business_tz text;
  v_tz text;
  v_start_date date;
  v_end_date date;
  v_start_ts timestamptz;
  v_end_ts timestamptz;
  v_all_branches boolean;
  v_allowed uuid[];
  v_register_branch uuid;
  v_prices_include_tax boolean := false;
  v_currency_list text[];
  v_currency_count integer := 0;
  v_single_currency text := NULL;
  v_currencies jsonb := '[]'::jsonb;
  v_currency text;
  v_gross text;
  v_discounts text;
  v_tax text;
  v_total text;
  v_tips text;
  v_refunds text;
  v_net text;
  v_sales_count integer;
  v_voided_count integer;
  v_voided_total text;
  v_payment_methods jsonb;
  v_refund_methods jsonb;
  v_pay_ins_count integer;
  v_pay_ins_total text;
  v_pay_outs_count integer;
  v_pay_outs_total text;
  v_movements jsonb;
  v_best_sellers jsonb;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Business-local calendar dates and the exact UTC window they cover. An
  -- explicit timezone wins; otherwise the business's stored timezone is used.
  SELECT coalesce(nullif(btrim(coalesce(b.timezone, '')), ''), 'UTC')
    INTO v_business_tz
    FROM public.businesses b
   WHERE b.id = p_business_id;
  v_tz := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), v_business_tz, 'UTC');
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names tz WHERE tz.name = v_tz) THEN
    RAISE EXCEPTION 'Invalid report timezone' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  v_start_date := coalesce(p_start_date, (now() AT TIME ZONE v_tz)::date);
  v_end_date := coalesce(p_end_date, v_start_date);
  IF v_end_date < v_start_date THEN
    RAISE EXCEPTION 'Invalid report date range' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  IF (v_end_date - v_start_date) > 366 THEN
    RAISE EXCEPTION 'Report date range is too long' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  v_start_ts := (v_start_date::timestamp AT TIME ZONE v_tz);
  v_end_ts := ((v_end_date + 1)::timestamp AT TIME ZONE v_tz);

  -- Business-wide rights cover every branch. Otherwise only branches where the
  -- caller holds pos.reports.view or pos_can_manage are reportable.
  v_all_branches := coalesce(public.pos_can_manage(p_business_id, NULL), false)
    OR coalesce(public.staff_has_permission(p_business_id, 'pos.reports.view', NULL), false);

  SELECT coalesce(array_agg(b.id ORDER BY b.id), ARRAY[]::uuid[])
    INTO v_allowed
    FROM public.business_branches b
   WHERE b.business_id = p_business_id
     AND (v_all_branches
          OR coalesce(public.pos_can_manage(p_business_id, b.id), false)
          OR coalesce(public.staff_has_permission(p_business_id, 'pos.reports.view', b.id), false));

  IF NOT v_all_branches AND coalesce(array_length(v_allowed, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- A requested branch must belong to this business and be reportable.
  IF p_branch_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.business_branches b
       WHERE b.id = p_branch_id AND b.business_id = p_business_id
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
    END IF;
    IF NOT v_all_branches AND NOT (p_branch_id = ANY(v_allowed)) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
    END IF;
  END IF;

  -- A requested register must belong to this business, be reportable, and match
  -- an explicitly requested branch.
  IF p_register_id IS NOT NULL THEN
    SELECT r.branch_id INTO v_register_branch
      FROM public.pos_registers r
     WHERE r.id = p_register_id AND r.business_id = p_business_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
    END IF;
    IF NOT v_all_branches AND (v_register_branch IS NULL OR NOT (v_register_branch = ANY(v_allowed))) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
    END IF;
    IF p_branch_id IS NOT NULL AND v_register_branch IS DISTINCT FROM p_branch_id THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
    END IF;
  END IF;

  SELECT coalesce((
           SELECT ps.prices_include_tax
             FROM public.pos_settings ps
            WHERE ps.business_id = p_business_id
         ), false)
    INTO v_prices_include_tax;

  -- Every currency present in the filtered window: sales by sold date, refunds
  -- by refunded date, cash movements by movement date.
  SELECT coalesce(array_agg(DISTINCT u.c ORDER BY u.c), ARRAY[]::text[])
    INTO v_currency_list
    FROM (
      SELECT s.currency::text AS c
        FROM public.pos_sales s
       WHERE s.business_id = p_business_id
         AND s.sold_at >= v_start_ts AND s.sold_at < v_end_ts
         AND (v_all_branches OR s.branch_id = ANY(v_allowed))
         AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
         AND (p_register_id IS NULL OR s.register_id = p_register_id)
         AND (p_cashier_user_id IS NULL OR s.cashier_user_id = p_cashier_user_id)
      UNION ALL
      SELECT s.currency::text
        FROM public.pos_refunds r
        JOIN public.pos_sales s ON s.id = r.sale_id AND s.business_id = r.business_id
        JOIN public.pos_shifts rsh ON rsh.id = r.shift_id AND rsh.business_id = r.business_id
       WHERE r.business_id = p_business_id
         AND r.created_at >= v_start_ts AND r.created_at < v_end_ts
         AND (v_all_branches OR r.branch_id = ANY(v_allowed))
         AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
         AND (p_register_id IS NULL OR rsh.register_id = p_register_id)
         AND (p_cashier_user_id IS NULL OR r.actor_user_id = p_cashier_user_id)
      UNION ALL
      SELECT sh.currency::text
        FROM public.pos_cash_movements m
        JOIN public.pos_shifts sh ON sh.id = m.shift_id AND sh.business_id = m.business_id
       WHERE m.business_id = p_business_id
         AND m.created_at >= v_start_ts AND m.created_at < v_end_ts
         AND (v_all_branches OR m.branch_id = ANY(v_allowed))
         AND (p_branch_id IS NULL OR m.branch_id = p_branch_id)
         AND (p_register_id IS NULL OR sh.register_id = p_register_id)
         AND (p_cashier_user_id IS NULL OR sh.cashier_user_id = p_cashier_user_id)
    ) u;

  v_currency_count := coalesce(array_length(v_currency_list, 1), 0);
  IF v_currency_count = 1 THEN
    v_single_currency := v_currency_list[1];
  END IF;

  FOREACH v_currency IN ARRAY v_currency_list
  LOOP
    -- Completed, partially refunded and refunded sales; voided excluded.
    SELECT coalesce(sum(s.subtotal_minor), 0)::text,
           coalesce(sum(s.discount_minor), 0)::text,
           coalesce(sum(s.tax_minor), 0)::text,
           coalesce(sum(s.total_minor), 0)::text,
           coalesce(sum(s.tip_minor), 0)::text,
           count(*)::integer
      INTO v_gross, v_discounts, v_tax, v_total, v_tips, v_sales_count
      FROM public.pos_sales s
     WHERE s.business_id = p_business_id
       AND s.currency = v_currency
       AND s.status IN ('completed', 'partially_refunded', 'refunded')
       AND s.sold_at >= v_start_ts AND s.sold_at < v_end_ts
       AND (v_all_branches OR s.branch_id = ANY(v_allowed))
       AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
       AND (p_register_id IS NULL OR s.register_id = p_register_id)
       AND (p_cashier_user_id IS NULL OR s.cashier_user_id = p_cashier_user_id);

    -- Voided sales are their own line, never part of the totals above.
    SELECT count(*)::integer, coalesce(sum(s.total_minor), 0)::text
      INTO v_voided_count, v_voided_total
      FROM public.pos_sales s
     WHERE s.business_id = p_business_id
       AND s.currency = v_currency
       AND s.status = 'voided'
       AND s.sold_at >= v_start_ts AND s.sold_at < v_end_ts
       AND (v_all_branches OR s.branch_id = ANY(v_allowed))
       AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
       AND (p_register_id IS NULL OR s.register_id = p_register_id)
       AND (p_cashier_user_id IS NULL OR s.cashier_user_id = p_cashier_user_id);

    -- Refunds by the date refunded, never by the date of the original sale.
    SELECT coalesce(sum(r.amount_minor), 0)::text
      INTO v_refunds
      FROM public.pos_refunds r
      JOIN public.pos_sales s ON s.id = r.sale_id AND s.business_id = r.business_id
      JOIN public.pos_shifts rsh ON rsh.id = r.shift_id AND rsh.business_id = r.business_id
     WHERE r.business_id = p_business_id
       AND s.currency = v_currency
       AND r.created_at >= v_start_ts AND r.created_at < v_end_ts
       AND (v_all_branches OR r.branch_id = ANY(v_allowed))
       AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
       AND (p_register_id IS NULL OR rsh.register_id = p_register_id)
       AND (p_cashier_user_id IS NULL OR r.actor_user_id = p_cashier_user_id);

    v_net := (v_total::bigint - v_refunds::bigint)::text;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'method', pm.method,
             'count', pm.payment_count,
             'total_minor', pm.total_minor
           ) ORDER BY pm.method), '[]'::jsonb)
      INTO v_payment_methods
      FROM (
        SELECT p.method,
               count(*)::integer AS payment_count,
               coalesce(sum(p.amount_minor), 0)::text AS total_minor
          FROM public.pos_sale_payments p
          JOIN public.pos_sales s ON s.id = p.sale_id AND s.business_id = p.business_id
         WHERE s.business_id = p_business_id
           AND s.currency = v_currency
           AND s.status IN ('completed', 'partially_refunded', 'refunded')
           AND p.status = 'captured'
           AND s.sold_at >= v_start_ts AND s.sold_at < v_end_ts
           AND (v_all_branches OR s.branch_id = ANY(v_allowed))
           AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
           AND (p_register_id IS NULL OR s.register_id = p_register_id)
           AND (p_cashier_user_id IS NULL OR s.cashier_user_id = p_cashier_user_id)
         GROUP BY p.method
      ) pm;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'method', rm.method,
             'count', rm.refund_count,
             'total_minor', rm.total_minor
           ) ORDER BY rm.method), '[]'::jsonb)
      INTO v_refund_methods
      FROM (
        SELECT r.method,
               count(*)::integer AS refund_count,
               coalesce(sum(r.amount_minor), 0)::text AS total_minor
          FROM public.pos_refunds r
          JOIN public.pos_sales s ON s.id = r.sale_id AND s.business_id = r.business_id
          JOIN public.pos_shifts rsh ON rsh.id = r.shift_id AND rsh.business_id = r.business_id
         WHERE r.business_id = p_business_id
           AND s.currency = v_currency
           AND r.created_at >= v_start_ts AND r.created_at < v_end_ts
           AND (v_all_branches OR r.branch_id = ANY(v_allowed))
           AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
           AND (p_register_id IS NULL OR rsh.register_id = p_register_id)
           AND (p_cashier_user_id IS NULL OR r.actor_user_id = p_cashier_user_id)
         GROUP BY r.method
      ) rm;

    -- Cash drawer pay in / pay out, by movement date (not shift open date).
    SELECT count(*) FILTER (WHERE m.type = 'pay_in')::integer,
           coalesce(sum(m.amount_minor) FILTER (WHERE m.type = 'pay_in'), 0)::text,
           count(*) FILTER (WHERE m.type = 'pay_out')::integer,
           coalesce(sum(m.amount_minor) FILTER (WHERE m.type = 'pay_out'), 0)::text
      INTO v_pay_ins_count, v_pay_ins_total, v_pay_outs_count, v_pay_outs_total
      FROM public.pos_cash_movements m
      JOIN public.pos_shifts sh ON sh.id = m.shift_id AND sh.business_id = m.business_id
     WHERE m.business_id = p_business_id
       AND sh.currency = v_currency
       AND m.created_at >= v_start_ts AND m.created_at < v_end_ts
       AND (v_all_branches OR m.branch_id = ANY(v_allowed))
       AND (p_branch_id IS NULL OR m.branch_id = p_branch_id)
       AND (p_register_id IS NULL OR sh.register_id = p_register_id)
       AND (p_cashier_user_id IS NULL OR sh.cashier_user_id = p_cashier_user_id);

    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'type', mv.type,
             'amount_minor', mv.amount_minor,
             'reason', mv.reason,
             'created_at', mv.created_at
           ) ORDER BY mv.created_at DESC), '[]'::jsonb)
      INTO v_movements
      FROM (
        SELECT m.type, m.amount_minor::text AS amount_minor, m.reason, m.created_at
          FROM public.pos_cash_movements m
          JOIN public.pos_shifts sh ON sh.id = m.shift_id AND sh.business_id = m.business_id
         WHERE m.business_id = p_business_id
           AND sh.currency = v_currency
           AND m.created_at >= v_start_ts AND m.created_at < v_end_ts
           AND (v_all_branches OR m.branch_id = ANY(v_allowed))
           AND (p_branch_id IS NULL OR m.branch_id = p_branch_id)
           AND (p_register_id IS NULL OR sh.register_id = p_register_id)
           AND (p_cashier_user_id IS NULL OR sh.cashier_user_id = p_cashier_user_id)
         ORDER BY m.created_at DESC
         LIMIT 200
      ) mv;

    -- Best sellers in this window. A line refunded inside the same window is
    -- removed; a refund outside the window belongs to its own report day.
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'item_name', bs.item_name,
             'quantity', bs.quantity,
             'net_minor', bs.net_minor
           ) ORDER BY bs.rank_order), '[]'::jsonb)
      INTO v_best_sellers
      FROM (
        SELECT i.name_snapshot AS item_name,
               trim_scale(sum(i.quantity))::text AS quantity,
               sum(i.net_minor)::text AS net_minor,
               row_number() OVER (ORDER BY sum(i.net_minor) DESC, i.name_snapshot) AS rank_order
          FROM public.pos_sale_items i
          JOIN public.pos_sales s ON s.id = i.sale_id AND s.business_id = i.business_id
         WHERE i.business_id = p_business_id
           AND s.currency = v_currency
           AND s.status IN ('completed', 'partially_refunded', 'refunded')
           AND s.sold_at >= v_start_ts AND s.sold_at < v_end_ts
           AND (v_all_branches OR s.branch_id = ANY(v_allowed))
           AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
           AND (p_register_id IS NULL OR s.register_id = p_register_id)
           AND (p_cashier_user_id IS NULL OR s.cashier_user_id = p_cashier_user_id)
           AND NOT EXISTS (
             SELECT 1
               FROM public.pos_refund_lines rl
               JOIN public.pos_refunds rf ON rf.id = rl.refund_id AND rf.business_id = rl.business_id
               JOIN public.pos_shifts rsh ON rsh.id = rf.shift_id AND rsh.business_id = rf.business_id
              WHERE rl.sale_item_id = i.id
                AND rl.business_id = i.business_id
                AND rl.amount_minor > 0
                AND rf.created_at >= v_start_ts AND rf.created_at < v_end_ts
                AND (v_all_branches OR rf.branch_id = ANY(v_allowed))
                AND (p_branch_id IS NULL OR rf.branch_id = p_branch_id)
                AND (p_register_id IS NULL OR rsh.register_id = p_register_id)
                AND (p_cashier_user_id IS NULL OR rf.actor_user_id = p_cashier_user_id)
           )
         GROUP BY i.name_snapshot
         ORDER BY sum(i.net_minor) DESC, i.name_snapshot
         LIMIT 10
      ) bs;

    v_currencies := v_currencies || jsonb_build_array(jsonb_build_object(
      'currency', v_currency,
      'gross_sales_minor', v_gross,
      'discounts_minor', v_discounts,
      'tax_minor', v_tax,
      'total_sales_minor', v_total,
      'tips_minor', v_tips,
      'refunds_minor', v_refunds,
      'net_total_minor', v_net,
      'sales_count', v_sales_count,
      'voided_sales_count', v_voided_count,
      'voided_sales_total_minor', v_voided_total,
      'payment_methods', v_payment_methods,
      'refund_methods', v_refund_methods,
      'pay_ins', jsonb_build_object('count', v_pay_ins_count, 'total_minor', v_pay_ins_total),
      'pay_outs', jsonb_build_object('count', v_pay_outs_count, 'total_minor', v_pay_outs_total),
      'cash_movements', v_movements,
      'best_sellers', v_best_sellers
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'start_date', v_start_date,
    'end_date', v_end_date,
    'timezone', v_tz,
    'branch_id', p_branch_id,
    'register_id', p_register_id,
    'cashier_user_id', p_cashier_user_id,
    'prices_include_tax', v_prices_include_tax,
    'currency_count', v_currency_count,
    'currency', v_single_currency,
    'allowed_branch_ids', to_jsonb(v_allowed),
    'currencies', v_currencies
  );
END
$report$;

-- Lightweight companion used to build the report filters (timezone, currency,
-- and the branches the caller may report on) without running an aggregation.
CREATE FUNCTION public.pos_get_pos_sales_report_context(
  p_business_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $context$
DECLARE
  v_uid uuid := auth.uid();
  v_timezone text;
  v_currency text;
  v_all_branches boolean;
  v_allowed uuid[];
  v_branches jsonb := '[]'::jsonb;
  v_registers jsonb := '[]'::jsonb;
  v_cashiers jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  v_all_branches := coalesce(public.pos_can_manage(p_business_id, NULL), false)
    OR coalesce(public.staff_has_permission(p_business_id, 'pos.reports.view', NULL), false);

  SELECT coalesce(array_agg(b.id ORDER BY b.id), ARRAY[]::uuid[])
    INTO v_allowed
    FROM public.business_branches b
   WHERE b.business_id = p_business_id
     AND (v_all_branches
          OR coalesce(public.pos_can_manage(p_business_id, b.id), false)
          OR coalesce(public.staff_has_permission(p_business_id, 'pos.reports.view', b.id), false));

  IF NOT v_all_branches AND coalesce(array_length(v_allowed, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Filter options come from here too, so the session client never has to read
  -- these tables through RLS and can never see more than the report may read.
  SELECT coalesce(jsonb_agg(
           jsonb_build_object('id', b.id, 'label', b.label)
           ORDER BY b.label, b.id
         ), '[]'::jsonb)
    INTO v_branches
    FROM public.business_branches b
   WHERE b.business_id = p_business_id
     AND b.status = 'active'
     AND b.id = ANY(v_allowed);

  SELECT coalesce(jsonb_agg(
           jsonb_build_object(
             'id', r.id,
             'name', r.name,
             'code', r.code,
             'branch_id', r.branch_id
           ) ORDER BY r.name, r.id
         ), '[]'::jsonb)
    INTO v_registers
    FROM public.pos_registers r
   WHERE r.business_id = p_business_id
     AND r.status = 'active'
     AND (v_all_branches OR (r.branch_id IS NOT NULL AND r.branch_id = ANY(v_allowed)));

  SELECT coalesce(jsonb_agg(
           jsonb_build_object('id', c.id, 'name', c.name)
           ORDER BY c.name, c.id
         ), '[]'::jsonb)
    INTO v_cashiers
    FROM (
      SELECT DISTINCT ON (sm.auth_user_id)
             sm.auth_user_id AS id,
             sm.full_name AS name
        FROM public.staff_members sm
       WHERE sm.business_id = p_business_id
         AND sm.status = 'active'
         AND sm.auth_user_id IS NOT NULL
         AND (v_all_branches OR sm.branch_id IS NULL OR sm.branch_id = ANY(v_allowed))
       ORDER BY sm.auth_user_id, sm.full_name
    ) c;

  SELECT coalesce(nullif(btrim(coalesce(b.timezone, '')), ''), 'UTC')
    INTO v_timezone
    FROM public.businesses b
   WHERE b.id = p_business_id;

  SELECT ps.currency INTO v_currency
    FROM public.pos_settings ps
   WHERE ps.business_id = p_business_id;

  RETURN jsonb_build_object(
    'timezone', v_timezone,
    'currency', v_currency,
    'all_branches', v_all_branches,
    'allowed_branch_ids', to_jsonb(v_allowed),
    'branches', v_branches,
    'registers', v_registers,
    'cashiers', v_cashiers
  );
END
$context$;

ALTER FUNCTION public.pos_get_pos_sales_report(uuid, date, date, text, uuid, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_get_pos_sales_report(uuid, date, date, text, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_get_pos_sales_report(uuid, date, date, text, uuid, uuid, uuid)
  TO authenticated;

ALTER FUNCTION public.pos_get_pos_sales_report_context(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_get_pos_sales_report_context(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_get_pos_sales_report_context(uuid)
  TO authenticated;

DO $post$
BEGIN
  IF to_regprocedure('public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_POSTCONDITION: pos_get_pos_sales_report missing';
  END IF;
  IF to_regprocedure('public.pos_get_pos_sales_report_context(uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_POSTCONDITION: pos_get_pos_sales_report_context missing';
  END IF;
  IF NOT (SELECT p.prosecdef
            FROM pg_proc p
           WHERE p.oid = 'public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)'::regprocedure)
     OR NOT (SELECT p.prosecdef
               FROM pg_proc p
              WHERE p.oid = 'public.pos_get_pos_sales_report_context(uuid)'::regprocedure) THEN
    RAISE EXCEPTION 'MIGRATION_324_POSTCONDITION: a report function is not SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', 'public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.pos_get_pos_sales_report_context(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_get_pos_sales_report_context(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.pos_get_pos_sales_report_context(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_324_POSTCONDITION: grants are not as expected';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
