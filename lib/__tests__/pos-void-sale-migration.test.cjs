/**
 * lib/__tests__/pos-void-sale-migration.test.cjs
 *
 * Source-assertion tests for Migration 321 (pos_void_sale).
 * Verifies the forward migration, rollback, and mirror without a database connection.
 */

const { test, describe } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");

const migrationPath = path.join(__dirname, "../../db/migration_321_pos_void_sale.sql");
const rollbackPath = path.join(__dirname, "../../db/migration_321_pos_void_sale_rollback.sql");
const mirrorPath = path.join(
  __dirname,
  "../../supabase/migrations/20261209030000_migration_321_pos_void_sale.sql"
);

describe("Migration 321 - pos_void_sale", () => {
  test("forward, rollback, and mirror files exist", () => {
    assert.ok(fs.existsSync(migrationPath), "migration 321 must exist");
    assert.ok(fs.existsSync(rollbackPath), "rollback must exist");
    assert.ok(fs.existsSync(mirrorPath), "supabase mirror must exist");
  });

  test("mirror is byte-identical to the forward migration", () => {
    const forward = fs.readFileSync(migrationPath, "utf8");
    const mirror = fs.readFileSync(mirrorPath, "utf8");
    assert.strictEqual(mirror, forward, "mirror must be byte-identical to forward");
  });

  test("uses named dollar-quote tags and no backslash-dollar quoting", () => {
    const forward = fs.readFileSync(migrationPath, "utf8");
    const mirror = fs.readFileSync(mirrorPath, "utf8");
    const rollback = fs.readFileSync(rollbackPath, "utf8");
    for (const [name, sql] of [["forward", forward], ["mirror", mirror], ["rollback", rollback]]) {
      assert.ok(!sql.includes(String.fromCharCode(92) + "$"), `${name} must not contain backslash before dollar sign`);
      assert.ok(!/(^|[^A-Za-z0-9_])\$;/.test(sql), `${name} must not contain a lone $;`);

      const tags = sql.match(/\$[A-Za-z_][A-Za-z0-9_]*\$/g) || [];
      assert.ok(tags.length > 0, `${name} must contain dollar-quote tags`);
      const counts = new Map();
      for (const tag of tags) counts.set(tag, (counts.get(tag) || 0) + 1);
      for (const [tag, count] of counts) {
        assert.equal(count, 2, `${name} tag ${tag} must appear exactly twice (open/close)`);
      }
      for (let i = 0; i < tags.length; i += 2) {
        assert.equal(tags[i], tags[i + 1], `${name} dollar-quote tags must form non-overlapping open/close pairs`);
      }
    }
  });

  test("function is SECURITY DEFINER with exact pinned search_path", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("SECURITY DEFINER"), "must be SECURITY DEFINER");
    assert.ok(
      sql.includes("SET search_path TO 'pg_catalog', 'public', 'pg_temp'"),
      "must pin search_path exactly"
    );
  });

  test("checks auth.uid() and uses pos.void or pos_can_manage with sale branch", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("v_uid := auth.uid();"), "must read auth.uid()");
    assert.ok(sql.includes("IF v_uid IS NULL THEN"), "must reject missing caller");
    assert.ok(
      sql.includes("public.staff_has_permission(p_business_id, 'pos.void', v_sale.branch_id)") &&
        sql.includes("public.pos_can_manage(p_business_id, v_sale.branch_id)"),
      "must gate on pos.void or pos_can_manage using v_sale.branch_id"
    );
    assert.ok(!sql.includes("pos_can_manage(p_business_id, NULL)"), "must not use NULL branch for manage check");
    assert.ok(!sql.includes("staff_has_permission(p_business_id, 'pos.void', NULL)"), "must not use NULL branch for permission check");
  });

  test("requires completed sale and open shift", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("IF v_sale.status <> 'completed' THEN"), "must require completed sale");
    assert.ok(sql.includes("IF v_shift.status <> 'open' THEN"), "must require open shift");
    assert.ok(sql.includes("HINT = 'pos_void_not_allowed'"), "must use pos_void_not_allowed hint");
  });

  test("restocks through inventory_apply_movement_core and only clean stock_applied tracked lines", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(
      sql.includes("public.inventory_apply_movement_core("),
      "must call inventory_apply_movement_core"
    );
    assert.ok(sql.includes("'returned_in',"), "must use returned_in movement type");
    assert.ok(sql.includes("'pos_sale',"), "must use pos_sale reference type");
    assert.ok(sql.includes("AND x.stock_applied = true"), "must only restock stock_applied lines");
    assert.ok(sql.includes("AND x.stock_anomaly_type IS NULL"), "must skip anomaly-flagged lines");
    assert.ok(sql.includes("ORDER BY x.inventory_item_id, x.line_no"), "must restock in item id, line_no order");
    assert.ok(sql.includes("ORDER BY x.inventory_item_id"), "must lock balances in item id order");
    assert.ok(sql.includes("FOR UPDATE"), "must lock balance rows");
    assert.ok(!sql.includes("v_voided_idempotency_key"), "must not keep dead replay audit lookup");

    const shiftLockIdx = sql.indexOf("FROM public.pos_shifts h");
    const saleLockIdx = sql.indexOf("FROM public.pos_sales s\n   WHERE s.id = p_sale_id AND s.business_id = p_business_id\n   FOR UPDATE;");
    const restockIdx = sql.indexOf("-- Restock each tracked, stock-applied line");
    assert.ok(shiftLockIdx > -1, "must lock shift row");
    assert.ok(saleLockIdx > -1, "must lock sale row for update");
    assert.ok(restockIdx > -1, "must contain restock block");
    assert.ok(shiftLockIdx < saleLockIdx, "shift lock must come before sale lock");
    assert.ok(saleLockIdx < restockIdx, "sale lock must come before restock");
    assert.ok(sql.includes("coalesce(public.staff_has_permission(p_business_id, 'pos.void', v_sale.branch_id), false)"), "permission checks must be null-safe");
    assert.ok(sql.includes("coalesce(public.pos_can_manage(p_business_id, v_sale.branch_id), false)"), "manage check must be null-safe");
  });

  test("never updates pos_sale_items and records void on sale + audit", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(!/UPDATE\s+public\.pos_sale_items/i.test(sql), "must not update pos_sale_items");
    assert.ok(sql.includes("UPDATE public.pos_sales"), "must update pos_sales status");
    assert.ok(sql.includes("SET status = 'voided'"), "must set status to voided");
    assert.ok(sql.includes("'pos.sale.void'"), "must write pos.sale.void audit event");
  });

  test("validates reason length and idempotency key", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("char_length(v_reason) < 3 OR char_length(v_reason) > 500"), "must enforce reason length 3..500");
    assert.ok(sql.includes("HINT = 'pos_reason_required'"), "must use pos_reason_required");
    assert.ok(sql.includes("char_length(p_idempotency_key) < 8 OR char_length(p_idempotency_key) > 100"), "must enforce key length");
    assert.ok(sql.includes("HINT = 'pos_bad_input'"), "must use pos_bad_input for bad key");
  });

  test("grants execute to authenticated only, revokes anon/service_role, owner postgres", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("ALTER FUNCTION public.pos_void_sale(uuid, uuid, text, text) OWNER TO postgres;"), "owner must be postgres");
    assert.ok(
      sql.includes("REVOKE ALL ON FUNCTION public.pos_void_sale(uuid, uuid, text, text)\n  FROM PUBLIC, anon, authenticated, service_role;"),
      "must revoke from PUBLIC, anon, authenticated, service_role"
    );
    assert.ok(
      sql.includes("GRANT EXECUTE ON FUNCTION public.pos_void_sale(uuid, uuid, text, text) TO authenticated;"),
      "must grant execute to authenticated only"
    );
    assert.ok(
      sql.includes("has_function_privilege('anon', 'public.pos_void_sale(uuid,uuid,text,text)', 'EXECUTE')") &&
        sql.includes("has_function_privilege('service_role', 'public.pos_void_sale(uuid,uuid,text,text)', 'EXECUTE')") &&
        sql.includes("NOT has_function_privilege('authenticated', 'public.pos_void_sale(uuid,uuid,text,text)', 'EXECUTE')"),
      "postcondition must verify grants"
    );
  });

  test("rollback drops the exact function signature and verifies removal", () => {
    const sql = fs.readFileSync(rollbackPath, "utf8");
    assert.ok(
      sql.includes("DROP FUNCTION IF EXISTS public.pos_void_sale(uuid, uuid, text, text);"),
      "rollback must drop the exact signature"
    );
    assert.ok(
      sql.includes("to_regprocedure('public.pos_void_sale(uuid,uuid,text,text)') IS NOT NULL"),
      "rollback must verify the function is gone"
    );
    assert.ok(
      sql.includes("MIGRATION_321_ROLLBACK_POSTCONDITION"),
      "rollback must fail closed on postcondition"
    );
  });
});