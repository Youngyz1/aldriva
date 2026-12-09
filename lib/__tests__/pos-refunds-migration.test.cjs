/**
 * lib/__tests__/pos-refunds-migration.test.cjs
 * Source-assertion tests for Migration 322 (POS refunds + close-shift formula).
 */
const { test, describe } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");

const migrationPath = path.join(__dirname, "../../db/migration_322_pos_refunds.sql");
const rollbackPath = path.join(__dirname, "../../db/migration_322_pos_refunds_rollback.sql");
const mirrorPath = path.join(__dirname, "../../supabase/migrations/20261210000000_migration_322_pos_refunds.sql");
const close302Path = path.join(__dirname, "../../db/migration_302_pos_register_shift_functions.sql");

function read(p) { return fs.readFileSync(p, "utf8"); }

describe("Migration 322 - pos_refunds", () => {
  test("forward, rollback, mirror exist and mirror is byte-identical", () => {
    assert.ok(fs.existsSync(migrationPath));
    assert.ok(fs.existsSync(rollbackPath));
    assert.ok(fs.existsSync(mirrorPath));
    assert.strictEqual(read(mirrorPath), read(migrationPath));
  });

  test("dollar-quote tags are balanced and no backslashes", () => {
    for (const [name, p] of [["forward", migrationPath], ["mirror", mirrorPath], ["rollback", rollbackPath]]) {
      const sql = read(p);
      assert.ok(!sql.includes(String.fromCharCode(92) + "$"), `${name} must not contain backslash before dollar sign`);
      assert.ok(!/(^|[^A-Za-z0-9_])\$;/.test(sql), `${name} must not contain a lone $;`);
      const tags = sql.match(/\$[A-Za-z_][A-Za-z0-9_]*\$/g) || [];
      assert.ok(tags.length > 0, `${name} must contain tags`);
      const counts = new Map();
      for (const t of tags) counts.set(t, (counts.get(t) || 0) + 1);
      for (const [tag, count] of counts) assert.equal(count, 2, `${name} tag ${tag} appears twice`);
      for (let i = 0; i < tags.length; i += 2) assert.equal(tags[i], tags[i + 1], `${name} non-overlapping pairs`);
    }
  });

  test("creates immutable refund tables and RLS select for managers only", () => {
    const sql = read(migrationPath);
    assert.ok(sql.includes("CREATE TABLE public.pos_refunds"));
    assert.ok(sql.includes("CREATE TABLE public.pos_refund_lines"));
    assert.ok(sql.includes("UNIQUE (business_id, idempotency_key)"));
    assert.ok(sql.includes("UNIQUE (sale_id, sale_item_id)"));
    assert.ok(sql.includes("pos_refunds rows cannot be updated"));
    assert.ok(sql.includes("pos_refund_lines rows cannot be deleted"));
    assert.ok(sql.includes("CREATE POLICY pos_refunds_select ON public.pos_refunds"));
    assert.ok(sql.includes("CREATE POLICY pos_refund_lines_select ON public.pos_refund_lines"));
    assert.ok(sql.includes("USING (public.pos_can_manage(business_id, branch_id))"));
    assert.ok(sql.includes("public.pos_can_manage(r.business_id, r.branch_id)"));
    assert.ok(sql.includes("r.id = pos_refund_lines.refund_id"));
    assert.ok(sql.includes("r.business_id = pos_refund_lines.business_id"));
    assert.ok(!sql.includes("CREATE POLICY pos_refunds_insert"));
    assert.ok(!sql.includes("CREATE POLICY pos_refunds_update"));
    assert.ok(!sql.includes("GRANT INSERT ON public.pos_refunds"));
  });

  test("pos_refund_sale has required guards, locks, replay, and accounting", () => {
    const sql = read(migrationPath);
    assert.ok(sql.includes("CREATE FUNCTION public.pos_refund_sale("));
    assert.ok(sql.includes("p_line_ids uuid[]"));
    assert.ok(sql.includes("coalesce(public.staff_has_permission(p_business_id, 'pos.refund', v_sale.branch_id), false)"));
    assert.ok(sql.includes("coalesce(public.pos_can_manage(p_business_id, v_sale.branch_id), false)"));
    const shiftLock = sql.indexOf("FROM public.pos_shifts h");
    const saleLockForUpdate = Math.max(
      sql.indexOf("FROM public.pos_sales s\n   WHERE s.id = p_sale_id AND s.business_id = p_business_id\n   FOR UPDATE;"),
      sql.indexOf("FROM public.pos_sales s\r\n   WHERE s.id = p_sale_id AND s.business_id = p_business_id\r\n   FOR UPDATE;")
    );
    const balLock = sql.indexOf("FROM public.inventory_balances b");
    assert.ok(shiftLock > -1 && saleLockForUpdate > -1 && balLock > -1);
    assert.ok(shiftLock < saleLockForUpdate && saleLockForUpdate < balLock, "lock order shift then sale then balances");
    assert.ok(sql.includes("HINT = 'pos_key_conflict'"));
    assert.ok(sql.includes("v_shift.status <> 'open' OR v_shift.branch_id IS DISTINCT FROM v_sale.branch_id"));
    assert.ok(sql.includes("v_sale.status NOT IN ('completed', 'partially_refunded')"));
    assert.ok(sql.includes("pos_refund_lines rl"));
    assert.ok(sql.includes("rl.sale_item_id = ANY(p_line_ids)"));
    assert.ok(sql.includes("sum(i.line_total_minor)"));
    assert.ok(sql.includes("v_refunded + v_amount > v_captured"));
    assert.ok(sql.includes("'returned_in',"));
    assert.ok(sql.includes("x.stock_anomaly_type IS NULL"));
    assert.ok(sql.includes("v_remaining = 0 THEN 'refunded' ELSE 'partially_refunded'"));
    assert.ok(sql.includes("'pos.sale.refund'"));
    assert.ok(sql.includes("IF v_new_status IS DISTINCT FROM v_sale.status THEN"), "must not update status when unchanged");
    assert.ok(sql.includes("HINT = 'pos_refund_insufficient_cash'"), "must refuse insufficient cash");
    assert.ok(sql.includes("v_shift.opening_float_minor"), "cash drawer check must use shift float");
  });

  test("close shift only changes expected cash formula to include refunds", () => {
    const sql = read(migrationPath);
    const orig = read(close302Path);
    assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.pos_close_shift("));
    assert.ok(sql.includes("AND sa.status IN ('completed', 'partially_refunded', 'refunded')"));
    assert.ok(sql.includes("FROM public.pos_refunds r"));
    assert.ok(sql.includes("AND r.method = 'cash';"));
    // ensure 302 original close shift did not include refunds
    assert.ok(orig.includes("AND sa.status = 'completed' AND p.method = 'cash' AND p.status = 'captured';"));
    assert.ok(!orig.includes("pos_refunds"));
    // signature/grants preserved
    assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) TO authenticated;"));
    assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text)"));
  });

  test("rollback restores previous close_shift and refuses if refunds exist", () => {
    const sql = read(rollbackPath);
    const orig = read(close302Path);
    assert.ok(sql.includes("IF EXISTS (SELECT 1 FROM public.pos_refunds LIMIT 1) THEN"));
    assert.ok(sql.includes("MIGRATION_322_ROLLBACK_BLOCKED: refund rows exist"));
    assert.ok(sql.includes("DROP FUNCTION IF EXISTS public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text);"));
    assert.ok(sql.includes("DROP TABLE IF EXISTS public.pos_refund_lines;"));
    // restored body should contain original completed-only filter
    assert.ok(sql.includes("AND sa.status = 'completed' AND p.method = 'cash' AND p.status = 'captured';"));
    assert.ok(!sql.includes("AND sa.status IN ('completed', 'partially_refunded', 'refunded')"));
    // contains original function body marker
    assert.ok(orig.includes("Voids and refunds arrive in Phase 4, which must extend this formula."));
    assert.ok(sql.includes("Voids and refunds arrive in Phase 4, which must extend this formula."));
  });
});
