/**
 * lib/__tests__/pos-cash-movements-migration.test.cjs
 * Source-assertion tests for Migration 323 (POS cash movements + formula updates).
 */
const { test, describe } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");

const migrationPath = path.join(__dirname, "../../db/migration_323_pos_cash_movements.sql");
const rollbackPath = path.join(__dirname, "../../db/migration_323_pos_cash_movements_rollback.sql");
const mirrorPath = path.join(__dirname, "../../supabase/migrations/20261211000000_migration_323_pos_cash_movements.sql");
const ref322Path = path.join(__dirname, "../../db/migration_322_pos_refunds.sql");
const ref322RollbackPath = path.join(__dirname, "../../db/migration_322_pos_refunds_rollback.sql");

function read(p) { return fs.readFileSync(p, "utf8"); }

function extractFunction(sql, createPattern, alterPattern) {
  const start = sql.indexOf(createPattern);
  assert.ok(start >= 0, `missing ${createPattern}`);
  const end = sql.indexOf(alterPattern, start);
  assert.ok(end > start, `missing ${alterPattern}`);
  return sql.slice(start, end);
}

function diffLines(a, b) {
  const al = a.split(/\r?\n/);
  const bl = b.split(/\r?\n/);
  const out = [];
  // simple context diff: show only changed hunks with +/- (good enough for mechanical proof)
  let i = 0, j = 0;
  while (i < al.length || j < bl.length) {
    if (i < al.length && j < bl.length && al[i] === bl[j]) { i++; j++; continue; }
    // find next sync point
    let k = j;
    while (k < bl.length && al[i] !== bl[k]) k++;
    let k2 = i;
    while (k2 < al.length && al[k2] !== bl[j]) k2++;
    if (k < bl.length && (k - j) <= (k2 - i)) {
      while (j < k) { out.push(`+ ${bl[j++]}`); }
    } else if (k2 < al.length) {
      while (i < k2) { out.push(`- ${al[i++]}`); }
    } else {
      if (i < al.length) out.push(`- ${al[i++]}`);
      if (j < bl.length) out.push(`+ ${bl[j++]}`);
    }
  }
  return out.join("\n") || "(no diff)";
}

describe("Migration 323 - pos_cash_movements", () => {
  test("forward, rollback, mirror exist and mirror is byte-identical", () => {
    assert.ok(fs.existsSync(migrationPath));
    assert.ok(fs.existsSync(rollbackPath));
    assert.ok(fs.existsSync(mirrorPath));
    assert.strictEqual(read(mirrorPath), read(migrationPath));
  });

  test("dollar-quote tags are balanced (each appears exactly twice) and no backslashes before $", () => {
    for (const [name, p] of [["forward", migrationPath], ["mirror", mirrorPath], ["rollback", rollbackPath]]) {
      const sql = read(p);
      assert.ok(!sql.includes(String.fromCharCode(92) + "$"), `${name} must not contain backslash before dollar sign`);
      const tags = sql.match(/\$[A-Za-z_][A-Za-z0-9_]*\$/g) || [];
      assert.ok(tags.length > 0, `${name} must contain tags`);
      const counts = new Map();
      for (const t of tags) counts.set(t, (counts.get(t) || 0) + 1);
      for (const [tag, count] of counts) assert.equal(count, 2, `${name} tag ${tag} appears twice`);
    }
  });

  test("creates pos_cash_movements table with required columns/constraints and immutability", () => {
    const sql = read(migrationPath);
    assert.ok(sql.includes("CREATE TABLE public.pos_cash_movements"));
    assert.ok(sql.includes("business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE"));
    assert.ok(sql.includes("branch_id uuid"));
    assert.ok(sql.includes("shift_id uuid NOT NULL"));
    assert.ok(sql.includes("type text NOT NULL"));
    assert.ok(sql.includes("amount_minor bigint NOT NULL"));
    assert.ok(sql.includes("reason text NOT NULL"));
    assert.ok(sql.includes("actor_user_id uuid NOT NULL REFERENCES auth.users(id)"));
    assert.ok(sql.includes("idempotency_key text NOT NULL"));
    assert.ok(sql.includes("created_at timestamptz NOT NULL DEFAULT now()"));
    assert.ok(sql.includes("CHECK (type IN ('pay_in', 'pay_out'))"));
    assert.ok(sql.includes("CHECK (amount_minor > 0)"));
    assert.ok(sql.includes("CHECK (char_length(reason) BETWEEN 3 AND 500)"));
    assert.ok(sql.includes("UNIQUE (business_id, idempotency_key)"));
    assert.ok(sql.includes("REFERENCES public.pos_shifts (id, business_id)"));
    assert.ok(sql.includes("pos_cash_movements rows cannot be updated"));
    assert.ok(sql.includes("pos_cash_movements rows cannot be deleted"));
    assert.ok(sql.includes("CREATE TRIGGER trg_pos_cash_movements_guard BEFORE UPDATE OR DELETE ON public.pos_cash_movements"));
  });

  test("RLS: managers see all branch movements; cashier sees only own-shift movements; no direct writes", () => {
    const sql = read(migrationPath);
    assert.ok(sql.includes("ALTER TABLE public.pos_cash_movements ENABLE ROW LEVEL SECURITY;"));
    assert.ok(sql.includes("REVOKE ALL ON public.pos_cash_movements FROM PUBLIC, anon, authenticated, service_role;"));
    assert.ok(sql.includes("GRANT SELECT ON public.pos_cash_movements TO authenticated;"));
    assert.ok(sql.includes("GRANT SELECT ON public.pos_cash_movements TO service_role;"));
    assert.ok(sql.includes("CREATE POLICY pos_cash_movements_manager_select ON public.pos_cash_movements"));
    assert.ok(sql.includes("USING (public.pos_can_manage(business_id, branch_id))"));
    assert.ok(sql.includes("CREATE POLICY pos_cash_movements_cashier_select ON public.pos_cash_movements"));
    assert.ok(sql.includes("s.cashier_user_id = auth.uid()"));
    assert.ok(sql.includes("s.id = pos_cash_movements.shift_id"));
    assert.ok(sql.includes("coalesce(public.staff_has_permission(pos_cash_movements.business_id, 'pos.cash.movement', pos_cash_movements.branch_id), false)"));
    assert.ok(!sql.includes("CREATE POLICY pos_cash_movements_insert"));
    assert.ok(!sql.includes("CREATE POLICY pos_cash_movements_update"));
    assert.ok(!sql.includes("CREATE POLICY pos_cash_movements_delete"));
    assert.ok(!sql.includes("GRANT INSERT ON public.pos_cash_movements"));
    assert.ok(!sql.includes("GRANT UPDATE ON public.pos_cash_movements"));
    assert.ok(!sql.includes("GRANT DELETE ON public.pos_cash_movements"));
  });

  test("adds pos.cash.movement permission and grants to owner/admin/manager and existing Cashier roles", () => {
    const sql = read(migrationPath);
    assert.ok(sql.includes("'pos.cash.movement'"));
    assert.ok(sql.includes("INSERT INTO public.staff_permissions (key, description)"));
    // platform owner/admin/manager
    assert.ok(sql.includes("r.platform_role IN ('owner','admin','manager')"));
    // existing cashier business roles
    assert.ok(sql.includes("r.role_scope = 'business'"));
    assert.ok(sql.includes("AND r.name = 'Cashier'"));
    // not granted to viewer
    assert.ok(!sql.includes("'viewer'"));
  });

  test("pos_record_cash_movement enforces rules: auth/permission before replay, lock shift, open only, conflict, audit, no expected cash", () => {
    const sql = read(migrationPath);
    assert.ok(sql.includes("CREATE FUNCTION public.pos_record_cash_movement("));
    assert.ok(sql.includes("p_amount_minor text"));
    assert.ok(sql.includes("SECURITY DEFINER"));
    assert.ok(sql.includes("SET search_path TO 'pg_catalog', 'public', 'pg_temp'"));
    // own shift with permission OR pos_can_manage on branch (coalesce false)
    assert.ok(sql.includes("v_shift.cashier_user_id = v_uid"));
    assert.ok(sql.includes("coalesce(public.staff_has_permission(p_business_id, 'pos.cash.movement', v_shift.branch_id), false)"));
    assert.ok(sql.includes("coalesce(public.pos_can_manage(p_business_id, v_shift.branch_id), false)"));
    // permission before replay
    const permIdx = sql.indexOf("-- Check permission before replay.");
    const replayIdx = sql.indexOf("IF FOUND THEN", sql.indexOf("v_existing"));
    assert.ok(permIdx > -1 && replayIdx > -1 && permIdx < replayIdx, "permission check must come before replay");
    // lock shift FOR UPDATE
    assert.ok(sql.includes("FROM public.pos_shifts s"));
    assert.ok(sql.includes("FOR UPDATE;"));
    // must be open
    assert.ok(sql.includes("IF v_shift.status <> 'open' THEN"));
    assert.ok(sql.includes("HINT = 'pos_shift_not_open'"));
    // conflict on different request
    assert.ok(sql.includes("HINT = 'pos_key_conflict'"));
    // audit
    assert.ok(sql.includes("'pos.cash.movement',"));
    assert.ok(sql.includes("'pos_cash_movements',"));
    // no drawer limit / no expected cash in the movement function
    const fnStart = sql.indexOf("CREATE FUNCTION public.pos_record_cash_movement(");
    const fnEnd = sql.indexOf("ALTER FUNCTION public.pos_record_cash_movement(");
    const fn = sql.slice(fnStart, fnEnd);
    assert.ok(!fn.includes("expected"), "movement function must not return/compute expected cash");
    assert.ok(!fn.includes("counted"), "movement function must not return/compute counted cash");
    assert.ok(!fn.includes("opening_float_minor"), "movement function must not use drawer float");
    assert.ok(!fn.includes("pos_refund_insufficient_cash"), "movement function must not limit by drawer cash");
    // grants
    assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.pos_record_cash_movement(uuid, uuid, text, text, text, text) TO authenticated;"));
    assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.pos_record_cash_movement(uuid, uuid, text, text, text, text)"));
  });

  test("close shift changes ONLY the formula (adds pay ins, subtracts pay outs)", () => {
    const m323 = read(migrationPath);
    const m322 = read(ref322Path);
    const a = extractFunction(m322,
      "CREATE OR REPLACE FUNCTION public.pos_close_shift(",
      "ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;");
    const b = extractFunction(m323,
      "CREATE OR REPLACE FUNCTION public.pos_close_shift(",
      "ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;");
    const oldFormula = `  SELECT coalesce(sum(p.amount_minor), 0)::bigint INTO v_cash
    FROM public.pos_sale_payments p
    JOIN public.pos_sales sa ON sa.id = p.sale_id AND sa.business_id = p.business_id
   WHERE sa.shift_id = v_shift.id AND sa.business_id = p_business_id
     AND sa.status IN ('completed', 'partially_refunded', 'refunded')
     AND p.method = 'cash' AND p.status = 'captured';
  SELECT v_cash - coalesce(sum(r.amount_minor), 0)::bigint INTO v_cash
    FROM public.pos_refunds r
   WHERE r.shift_id = v_shift.id AND r.business_id = p_business_id
     AND r.method = 'cash';
  v_expected := v_shift.opening_float_minor + v_cash;`;
    const newFormula = `  SELECT coalesce(sum(p.amount_minor), 0)::bigint INTO v_cash
    FROM public.pos_sale_payments p
    JOIN public.pos_sales sa ON sa.id = p.sale_id AND sa.business_id = p.business_id
   WHERE sa.shift_id = v_shift.id AND sa.business_id = p_business_id
     AND sa.status IN ('completed', 'partially_refunded', 'refunded')
     AND p.method = 'cash' AND p.status = 'captured';
  SELECT v_cash - coalesce(sum(r.amount_minor), 0)::bigint INTO v_cash
    FROM public.pos_refunds r
   WHERE r.shift_id = v_shift.id AND r.business_id = p_business_id
     AND r.method = 'cash';
  SELECT v_cash
       + coalesce(sum(CASE WHEN m.type = 'pay_in' THEN m.amount_minor ELSE 0 END), 0)::bigint
       - coalesce(sum(CASE WHEN m.type = 'pay_out' THEN m.amount_minor ELSE 0 END), 0)::bigint
    INTO v_cash
    FROM public.pos_cash_movements m
   WHERE m.shift_id = v_shift.id AND m.business_id = p_business_id;
  v_expected := v_shift.opening_float_minor + v_cash;`;
    assert.ok(a.includes(oldFormula), "322 must contain old formula");
    assert.ok(b.includes(newFormula), "323 must contain new formula");
    assert.strictEqual(b, a.replace(oldFormula, newFormula), "close_shift must differ from 322 only by the expected-cash formula");
    const d = diffLines(a, b);
    console.log("\n=== MECHANICAL DIFF: pos_close_shift (322 -> 323) ===\n" + d + "\n=== END DIFF ===\n");
    assert.ok(d.includes("pos_cash_movements"));
    assert.ok(d.includes("pay_in") && d.includes("pay_out"));
  });

  test("pos_refund_sale changes ONLY the cash drawer check (uses same formula)", () => {
    const m323 = read(migrationPath);
    const m322 = read(ref322Path);
    const a = extractFunction(m322,
      "CREATE FUNCTION public.pos_refund_sale(",
      "ALTER FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text) OWNER TO postgres;");
    const b = extractFunction(m323,
      "CREATE OR REPLACE FUNCTION public.pos_refund_sale(",
      "ALTER FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text) OWNER TO postgres;");
    const oldCheck = `  IF p_method = 'cash' THEN
    -- Drawer cash computed exactly as pos_close_shift does (float + cash sales - cash refunds).
    SELECT v_shift.opening_float_minor
         + coalesce(sum(p.amount_minor), 0)::bigint
         - (
           SELECT coalesce(sum(rf2.amount_minor), 0)::bigint
             FROM public.pos_refunds rf2
            WHERE rf2.shift_id = v_shift.id
              AND rf2.business_id = p_business_id
              AND rf2.method = 'cash'
         )
      INTO v_captured
      FROM public.pos_sale_payments p
      JOIN public.pos_sales sa ON sa.id = p.sale_id AND sa.business_id = p.business_id
     WHERE sa.shift_id = v_shift.id AND sa.business_id = p_business_id
       AND sa.status IN ('completed', 'partially_refunded', 'refunded')
       AND p.method = 'cash' AND p.status = 'captured';

    SELECT coalesce(sum(i.line_total_minor), 0)::bigint INTO v_amount
      FROM public.pos_sale_items i
     WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id AND i.id = ANY(p_line_ids);
    IF v_amount > v_captured THEN
      RAISE EXCEPTION 'Not enough cash in drawer for this refund'
        USING ERRCODE = '23514', HINT = 'pos_refund_insufficient_cash';
    END IF;
  END IF;`;
    const newCheck = `  IF p_method = 'cash' THEN
    -- Drawer cash computed exactly as pos_close_shift does (float + cash sales - cash refunds + pay ins - pay outs).
    SELECT v_shift.opening_float_minor
         + coalesce(sum(p.amount_minor), 0)::bigint
         - (
           SELECT coalesce(sum(rf2.amount_minor), 0)::bigint
             FROM public.pos_refunds rf2
            WHERE rf2.shift_id = v_shift.id
              AND rf2.business_id = p_business_id
              AND rf2.method = 'cash'
         )
         + (
           SELECT coalesce(sum(CASE WHEN m.type = 'pay_in' THEN m.amount_minor ELSE 0 END), 0)::bigint
                - coalesce(sum(CASE WHEN m.type = 'pay_out' THEN m.amount_minor ELSE 0 END), 0)::bigint
             FROM public.pos_cash_movements m
            WHERE m.shift_id = v_shift.id
              AND m.business_id = p_business_id
         )
      INTO v_captured
      FROM public.pos_sale_payments p
      JOIN public.pos_sales sa ON sa.id = p.sale_id AND sa.business_id = p.business_id
     WHERE sa.shift_id = v_shift.id AND sa.business_id = p_business_id
       AND sa.status IN ('completed', 'partially_refunded', 'refunded')
       AND p.method = 'cash' AND p.status = 'captured';

    SELECT coalesce(sum(i.line_total_minor), 0)::bigint INTO v_amount
      FROM public.pos_sale_items i
     WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id AND i.id = ANY(p_line_ids);
    IF v_amount > v_captured THEN
      RAISE EXCEPTION 'Not enough cash in drawer for this refund'
        USING ERRCODE = '23514', HINT = 'pos_refund_insufficient_cash';
    END IF;
  END IF;`;
    assert.ok(a.includes(oldCheck), "322 must contain old cash drawer check");
    assert.ok(b.includes(newCheck), "323 must contain new cash drawer check");
    const aNorm = a.replace("CREATE FUNCTION public.pos_refund_sale(", "CREATE OR REPLACE FUNCTION public.pos_refund_sale(");
    assert.strictEqual(b, aNorm.replace(oldCheck, newCheck), "refund must differ from 322 only by the cash drawer check");
    const d = diffLines(a, b);
    console.log("\n=== MECHANICAL DIFF: pos_refund_sale (322 -> 323) ===\n" + d + "\n=== END DIFF ===\n");
    assert.ok(d.includes("pos_cash_movements"));
    assert.ok(d.includes("pay_in") && d.includes("pay_out"));
  });

  test("forward uses CREATE OR REPLACE (or drops first) for functions that already exist after 322; cashier helper includes new key", () => {
    const sql = read(migrationPath);
    // objects that existed before 323
    assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.pos_close_shift("), "close_shift existed before 323");
    assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.pos_refund_sale("), "refund_sale existed before 323");
    assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.pos_ensure_cashier_role("), "pos_ensure_cashier_role existed before 323");
    // must not plain-CREATE existing functions
    assert.ok(!sql.includes("CREATE FUNCTION public.pos_close_shift("));
    assert.ok(!sql.includes("CREATE FUNCTION public.pos_refund_sale("));
    assert.ok(!sql.includes("CREATE FUNCTION public.pos_ensure_cashier_role("));
    // cashier helper includes the new key and updated count, nothing else structural
    const m305 = read(path.join(__dirname, "../../db/migration_305_pos_ensure_cashier_role.sql"));
    const helper323 = extractFunction(sql,
      "CREATE OR REPLACE FUNCTION public.pos_ensure_cashier_role(",
      "ALTER FUNCTION public.pos_ensure_cashier_role(uuid) OWNER TO postgres;");
    assert.ok(helper323.includes("'pos.cash.movement'"));
    assert.ok(helper323.includes("v_n <> 6"));
    // only key list + count changed vs 305
    const helper305 = extractFunction(m305,
      "CREATE FUNCTION public.pos_ensure_cashier_role(",
      "ALTER FUNCTION public.pos_ensure_cashier_role(uuid) OWNER TO postgres;");
    const helper305Norm = helper305
      .replace("CREATE FUNCTION public.pos_ensure_cashier_role(", "CREATE OR REPLACE FUNCTION public.pos_ensure_cashier_role(")
      .replace("  v_keys    constant text[] := ARRAY['pos.view','pos.sell','pos.shift.open','pos.shift.close','pos.sales.view_own'];",
               "  v_keys    constant text[] := ARRAY['pos.view','pos.sell','pos.shift.open','pos.shift.close','pos.sales.view_own','pos.cash.movement'];")
      .replace("  IF v_n <> 5 THEN", "  IF v_n <> 6 THEN");
    assert.strictEqual(helper323, helper305Norm, "cashier helper must differ from 305 only by key list + count");
  });

  test("rollback refuses if any movement exists, restores both functions exactly as in 322, removes permission", () => {
    const rb = read(rollbackPath);
    assert.ok(rb.includes("IF EXISTS (SELECT 1 FROM public.pos_cash_movements LIMIT 1) THEN"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_BLOCKED: cash movement rows exist"));
    assert.ok(rb.includes("DROP FUNCTION IF EXISTS public.pos_record_cash_movement(uuid, uuid, text, text, text, text);"));
    assert.ok(rb.includes("DROP TABLE IF EXISTS public.pos_cash_movements;"));
    assert.ok(rb.includes("DELETE FROM public.staff_role_permissions"));
    assert.ok(rb.includes("DELETE FROM public.staff_permissions WHERE key = 'pos.cash.movement';"));

    const m322 = read(ref322Path);
    const close322 = extractFunction(m322,
      "CREATE OR REPLACE FUNCTION public.pos_close_shift(",
      "ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;");
    const refund322 = extractFunction(m322,
      "CREATE FUNCTION public.pos_refund_sale(",
      "ALTER FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text) OWNER TO postgres;");

    // rollback uses CREATE FUNCTION (not OR REPLACE) after DROP, like 322 rollback did
    const close322AsCreate = close322.replace("CREATE OR REPLACE FUNCTION public.pos_close_shift(", "CREATE FUNCTION public.pos_close_shift(");
    const closeRb = extractFunction(rb,
      "CREATE FUNCTION public.pos_close_shift(",
      "ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;");
    const refundRb = extractFunction(rb,
      "CREATE FUNCTION public.pos_refund_sale(",
      "ALTER FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text) OWNER TO postgres;");

    const closeDiff = diffLines(close322AsCreate, closeRb);
    const refundDiff = diffLines(refund322, refundRb);
    console.log("\n=== MECHANICAL DIFF: rollback pos_close_shift vs 322 (must be empty) ===\n" + closeDiff + "\n=== END DIFF ===\n");
    console.log("\n=== MECHANICAL DIFF: rollback pos_refund_sale vs 322 (must be empty) ===\n" + refundDiff + "\n=== END DIFF ===\n");
    assert.strictEqual(closeDiff, "(no diff)", "rollback close_shift must match 322 exactly");
    assert.strictEqual(refundDiff, "(no diff)", "rollback refund must match 322 exactly");

    // helper restored exactly to 305
    const m305 = read(path.join(__dirname, "../../db/migration_305_pos_ensure_cashier_role.sql"));
    const helper305 = extractFunction(m305,
      "CREATE FUNCTION public.pos_ensure_cashier_role(",
      "ALTER FUNCTION public.pos_ensure_cashier_role(uuid) OWNER TO postgres;");
    const helperRb = extractFunction(rb,
      "CREATE FUNCTION public.pos_ensure_cashier_role(",
      "ALTER FUNCTION public.pos_ensure_cashier_role(uuid) OWNER TO postgres;");
    const helperDiff = diffLines(helper305, helperRb);
    console.log("\n=== MECHANICAL DIFF: rollback pos_ensure_cashier_role vs 305 (must be empty) ===\n" + helperDiff + "\n=== END DIFF ===\n");
    assert.strictEqual(helperDiff, "(no diff)", "rollback cashier helper must match 305 exactly");

    // rollback postcondition
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_cash_movements still exists"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_record_cash_movement still exists"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos.cash.movement permission still exists"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_close_shift not restored to 322"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_refund_sale not restored to 322"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_ensure_cashier_role not restored to 305"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_close_shift grants wrong"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_refund_sale grants wrong"));
    assert.ok(rb.includes("MIGRATION_323_ROLLBACK_POSTCONDITION: pos_ensure_cashier_role grants wrong"));
  });
});
