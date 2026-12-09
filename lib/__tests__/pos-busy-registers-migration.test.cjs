/**
 * lib/__tests__/pos-busy-registers-migration.test.cjs
 *
 * Source-assertion tests for Migration 320 (pos_list_busy_registers).
 * Verifies the forward migration, rollback, and mirror without a database connection.
 */

const { test, describe } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");

const migrationPath = path.join(__dirname, "../../db/migration_320_pos_busy_registers.sql");
const rollbackPath = path.join(__dirname, "../../db/migration_320_pos_busy_registers_rollback.sql");
const mirrorPath = path.join(
  __dirname,
  "../../supabase/migrations/20261209020000_migration_320_pos_busy_registers.sql"
);

describe("Migration 320 - pos_list_busy_registers", () => {
  test("forward, rollback, and mirror files exist", () => {
    assert.ok(fs.existsSync(migrationPath), "migration 320 must exist");
    assert.ok(fs.existsSync(rollbackPath), "rollback must exist");
    assert.ok(fs.existsSync(mirrorPath), "supabase mirror must exist");
  });

  test("mirror is byte-identical to the forward migration", () => {
    const forward = fs.readFileSync(migrationPath, "utf8");
    const mirror = fs.readFileSync(mirrorPath, "utf8");
    assert.strictEqual(mirror, forward, "mirror must be byte-identical to forward");
  });

  test("function is SECURITY DEFINER with exact pinned search_path", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("SECURITY DEFINER"), "must be SECURITY DEFINER");
    assert.ok(
      sql.includes("SET search_path TO 'pg_catalog', 'public', 'pg_temp'"),
      "must pin search_path exactly"
    );
  });

  test("checks auth.uid() and uses branch-aware pos_can_view", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("IF auth.uid() IS NULL OR p_business_id IS NULL THEN"), "must reject missing caller/business");
    assert.ok(sql.includes("RAISE EXCEPTION 'Not allowed'"), "must fail closed");
    assert.ok(sql.includes("HINT = 'pos_forbidden'"), "must use pos_forbidden hint");
    assert.ok(
      sql.includes("public.pos_can_view(p_business_id, r.branch_id)"),
      "must call pos_can_view with the register branch_id (never NULL)"
    );
    assert.ok(!sql.includes("pos_can_view(p_business_id, NULL)"), "must not call pos_can_view with NULL branch");
  });

  test("returns ids only and filters to open active-register shifts", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(
      sql.includes("RETURNS TABLE(register_id uuid)"),
      "must return only register_id"
    );
    assert.ok(sql.includes("SELECT DISTINCT s.register_id"), "must select only register_id");
    assert.ok(sql.includes("s.status = 'open'"), "must filter to open shifts");
    assert.ok(sql.includes("r.status = 'active'"), "must filter to active registers");
    assert.ok(!sql.includes("cashier_user_id"), "must not expose cashier_user_id");
    assert.ok(!sql.includes("opened_at"), "must not expose opened_at");
    assert.ok(!sql.includes("opening_float_minor"), "must not expose opening_float_minor");
  });

  test("grants execute to authenticated only and revokes anon/service_role", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("ALTER FUNCTION public.pos_list_busy_registers(uuid) OWNER TO postgres;"), "owner must be postgres");
    assert.ok(
      sql.includes("REVOKE ALL ON FUNCTION public.pos_list_busy_registers(uuid)\n  FROM PUBLIC, anon, authenticated, service_role;"),
      "must revoke from PUBLIC, anon, authenticated, service_role"
    );
    assert.ok(
      sql.includes("GRANT EXECUTE ON FUNCTION public.pos_list_busy_registers(uuid) TO authenticated;"),
      "must grant execute to authenticated only"
    );
    assert.ok(
      sql.includes("has_function_privilege('anon', v_sig, 'EXECUTE')") &&
        sql.includes("has_function_privilege('service_role', v_sig, 'EXECUTE')") &&
        sql.includes("NOT has_function_privilege('authenticated', v_sig, 'EXECUTE')"),
      "postcondition must verify grants"
    );
  });

  test("rollback drops the exact function signature and verifies removal", () => {
    const sql = fs.readFileSync(rollbackPath, "utf8");
    assert.ok(
      sql.includes("DROP FUNCTION IF EXISTS public.pos_list_busy_registers(uuid);"),
      "rollback must drop the exact signature"
    );
    assert.ok(
      sql.includes("to_regprocedure('public.pos_list_busy_registers(uuid)') IS NOT NULL"),
      "rollback must verify the function is gone"
    );
    assert.ok(
      sql.includes("MIGRATION_320_ROLLBACK_POSTCONDITION"),
      "rollback must fail closed on postcondition"
    );
  });
});
