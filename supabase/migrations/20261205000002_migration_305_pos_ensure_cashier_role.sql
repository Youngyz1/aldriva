-- migration_305_pos_ensure_cashier_role.sql (applied by hand to staging on 2026-12-05)
-- Business-level "Cashier" role for the native POS (Phase 2).
-- pos_ensure_cashier_role(p_business_id) creates the role 'Cashier' for one business if it is
-- missing and makes sure it holds exactly the five cashier keys. It is idempotent, never removes a
-- key, never reactivates a role, and reports drift instead of fixing it.
-- It does not assign the role to anyone. Assignment goes through the normal staff screens.
-- The permission-escalation triggers stay on: auth.uid() is still the caller inside this function,
-- so a caller cannot hand out a key they do not hold business-wide.
-- Keys granted: pos.view, pos.sell, pos.shift.open, pos.shift.close, pos.sales.view_own.
-- Never granted: pos.discount.override, pos.price.override, pos.custom_item, pos.refund, pos.void,
-- pos.import.manage, pos.settings.manage, or anything else.
-- Runs in one transaction. Apply by hand in the STAGING SQL Editor.

BEGIN;

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_305_PRECONDITION: migration 303 (pos_create_sale) must be applied first';
  END IF;
  IF to_regclass('public.staff_roles') IS NULL
     OR to_regclass('public.staff_role_permissions') IS NULL
     OR to_regclass('public.staff_permissions') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_305_PRECONDITION: staff role tables are missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'pos_ensure_cashier_role') THEN
    RAISE EXCEPTION 'MIGRATION_305_PRECONDITION: pos_ensure_cashier_role already exists';
  END IF;
END
$pre$;

CREATE FUNCTION public.pos_ensure_cashier_role(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid     uuid := auth.uid();
  v_keys    constant text[] := ARRAY['pos.view','pos.sell','pos.shift.open','pos.shift.close','pos.sales.view_own'];
  v_role    uuid;
  v_active  boolean;
  v_created boolean := false;
  v_n       integer;
  v_added   text[];
  v_extra   text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'A signed-in user is required'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Unknown business and missing rights give the same answer, so ids cannot be probed.
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed to set up POS roles for this business'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Same people who may create a business role through the table policies.
  -- Definer rights bypass those policies, so the rule is repeated here on purpose.
  IF NOT (
        EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id AND b.owner_id = v_uid)
     OR public.is_entity_member(public.staff_resolve_business_organizer(p_business_id), ARRAY['owner','admin','manager'])
     OR public.staff_has_permission(p_business_id, 'workforce.roles.manage', NULL)
     OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'admin' AND p.status = 'active')
  ) THEN
    RAISE EXCEPTION 'Not allowed to set up POS roles for this business'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('pos_ensure_cashier_role:' || p_business_id::text, 0));

  SELECT count(*) INTO v_n FROM public.staff_permissions sp
   WHERE sp.key = ANY (v_keys) AND sp.is_active;
  IF v_n <> 5 THEN
    RAISE EXCEPTION 'The POS cashier permission keys are not all available'
      USING ERRCODE = 'P0001', HINT = 'pos_permission_missing';
  END IF;

  INSERT INTO public.staff_roles (business_id, name, description, role_scope, is_active)
  VALUES (p_business_id, 'Cashier',
          'Counter cashier: sell, open and close own shift, view own sales. Created by POS setup.',
          'business', true)
  ON CONFLICT (business_id, name) DO NOTHING
  RETURNING id INTO v_role;

  IF v_role IS NOT NULL THEN
    v_created := true;
    v_active := true;
  ELSE
    SELECT r.id, r.is_active INTO v_role, v_active
      FROM public.staff_roles r
     WHERE r.business_id = p_business_id AND r.name = 'Cashier';
  END IF;

  -- Each insert fires the escalation guard as the caller; a caller without a key is refused
  -- and the whole call (including a role created above) rolls back.
  WITH ins AS (
    INSERT INTO public.staff_role_permissions (role_id, permission_id)
    SELECT v_role, sp.id
      FROM public.staff_permissions sp
     WHERE sp.key = ANY (v_keys) AND sp.is_active
       AND NOT EXISTS (SELECT 1 FROM public.staff_role_permissions x
                        WHERE x.role_id = v_role AND x.permission_id = sp.id)
    ON CONFLICT (role_id, permission_id) DO NOTHING
    RETURNING permission_id
  )
  SELECT coalesce(array_agg(sp.key ORDER BY sp.key), ARRAY[]::text[]) INTO v_added
    FROM ins JOIN public.staff_permissions sp ON sp.id = ins.permission_id;

  SELECT coalesce(array_agg(sp.key ORDER BY sp.key), ARRAY[]::text[]) INTO v_extra
    FROM public.staff_role_permissions srp
    JOIN public.staff_permissions sp ON sp.id = srp.permission_id
   WHERE srp.role_id = v_role AND NOT (sp.key = ANY (v_keys));

  RETURN jsonb_build_object(
    'role_id', v_role::text,
    'created', v_created,
    'role_active', v_active,
    'keys_added', to_jsonb(v_added),
    'extra_keys', to_jsonb(v_extra)
  );
END
$fn$;

ALTER FUNCTION public.pos_ensure_cashier_role(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_ensure_cashier_role(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pos_ensure_cashier_role(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.pos_ensure_cashier_role(uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.pos_ensure_cashier_role(uuid) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
