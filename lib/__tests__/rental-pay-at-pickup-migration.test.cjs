/**
 * lib/__tests__/rental-pay-at-pickup-migration.test.cjs
 *
 * Source-assertion tests for Migration 318 (rental pay-at-pickup choice).
 * Verifies the forward migration and rollback without a database connection.
 */

const { test, describe } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");

const migrationPath = path.join(
  __dirname,
  "../../db/migration_318_rental_pay_at_pickup.sql"
);
const rollbackPath = path.join(
  __dirname,
  "../../db/migration_318_rental_pay_at_pickup_rollback.sql"
);
const migration229Path = path.join(
  __dirname,
  "../../db/migration_229_rental_payment_functions.sql"
);

describe("Migration 318 - rental pay-at-pickup", () => {
  test("migration and rollback files exist", () => {
    assert.ok(fs.existsSync(migrationPath), "migration 318 must exist");
    assert.ok(fs.existsSync(rollbackPath), "rollback twin must exist");
  });

  test("adds rental_allow_pay_at_pickup column with NOT NULL DEFAULT false", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(
      sql.includes("ADD COLUMN IF NOT EXISTS rental_allow_pay_at_pickup boolean NOT NULL DEFAULT false"),
      "must add rental_allow_pay_at_pickup boolean NOT NULL DEFAULT false"
    );
  });

  test("drops the old 24-parameter signature before creating the new one", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    const dropIdx = sql.indexOf("DROP FUNCTION IF EXISTS public.create_rental_booking(");
    const createIdx = sql.indexOf("CREATE FUNCTION public.create_rental_booking(");
    assert.ok(dropIdx > -1, "must drop old create_rental_booking signature");
    assert.ok(createIdx > -1, "must create new create_rental_booking");
    assert.ok(dropIdx < createIdx, "DROP must come before CREATE");

    const dropBlock = sql.slice(dropIdx, createIdx);
    // Old signature is 24 params (ends with text, text) and must NOT include p_payment_choice
    assert.ok(
      dropBlock.includes("uuid, uuid, uuid, timestamptz, timestamptz, text, text, numeric, numeric,"),
      "drop must target the 24-parameter signature"
    );
    assert.ok(!dropBlock.includes("p_payment_choice"), "dropped signature must be the old one (no p_payment_choice)");
  });

  test("new parameter is last and DEFAULT NULL", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(
      sql.includes("p_customer_locale         text DEFAULT 'en',\n  p_payment_choice          text DEFAULT NULL"),
      "p_payment_choice must be the last parameter after p_customer_locale and DEFAULT NULL"
    );
  });

  test("pickup rule requires online source, pickup choice, setting, and online policy", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(
      sql.includes("IF p_source = 'online' AND p_payment_choice = 'pickup' AND v_allow_pickup AND v_pay_policy IN ('full_online', 'advance_online') THEN"),
      "pickup rule must require online source, pickup choice, allow setting, and online policy"
    );
    assert.ok(
      sql.includes("v_pay_policy := 'offline';"),
      "pickup rule must force offline policy"
    );
    assert.ok(
      sql.includes("v_adv_pct    := NULL;"),
      "pickup rule must clear advance percent"
    );

    // Rule must be placed before the office/instant-offline status branches.
    const ruleIdx = sql.indexOf("p_payment_choice = 'pickup'");
    const officeIdx = sql.indexOf("IF p_source = 'office' THEN");
    assert.ok(ruleIdx > -1 && officeIdx > -1, "rule and office branch must exist");
    assert.ok(ruleIdx < officeIdx, "pickup rule must run before the office/instant-offline branches");
  });

  test("reads rental_allow_pay_at_pickup into v_allow_pickup with COALESCE false", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(sql.includes("v_allow_pickup       boolean;"), "must declare v_allow_pickup");
    assert.ok(
      sql.includes("bz.rental_allow_pay_at_pickup"),
      "must select rental_allow_pay_at_pickup from businesses"
    );
    assert.ok(
      sql.includes("v_allow_pickup := COALESCE(v_allow_pickup, false);"),
      "must COALESCE v_allow_pickup to false"
    );
  });

  test("create_rental_booking is restricted to service_role on the new signature", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    assert.ok(
      sql.includes("REVOKE ALL ON FUNCTION public.create_rental_booking(") &&
        sql.includes(") FROM PUBLIC, anon, authenticated;"),
      "must revoke create_rental_booking from PUBLIC/anon/authenticated"
    );
    assert.ok(
      sql.includes("GRANT EXECUTE ON FUNCTION public.create_rental_booking(") &&
        sql.includes(") TO service_role;"),
      "must grant create_rental_booking to service_role"
    );
    // New signature includes the 25th text arg (p_payment_choice)
    assert.ok(
      sql.includes("uuid, uuid, uuid, timestamptz, timestamptz, text, text, numeric, numeric,\n  uuid, text, uuid, uuid, text, text, text, date, numeric, text, numeric, text, timestamptz, text, text, text\n) FROM PUBLIC, anon, authenticated;"),
      "revoke must target the new 25-parameter signature"
    );
    assert.ok(
      sql.includes("uuid, uuid, uuid, timestamptz, timestamptz, text, text, numeric, numeric,\n  uuid, text, uuid, uuid, text, text, text, date, numeric, text, numeric, text, timestamptz, text, text, text\n) TO service_role;"),
      "grant must target the new 25-parameter signature"
    );
  });

  test("rollback restores the 229 signature (no p_payment_choice) and drops the column", () => {
    const rollback = fs.readFileSync(rollbackPath, "utf8");
    const m229 = fs.readFileSync(migration229Path, "utf8");

    // Drops the new 25-param signature
    assert.ok(
      rollback.includes("DROP FUNCTION IF EXISTS public.create_rental_booking("),
      "rollback must drop the new signature"
    );
    assert.ok(
      rollback.includes("text, timestamptz, text, text, text\n);") ||
        rollback.includes("text, timestamptz, text, text, text\n)"),
      "rollback drop must include the 25th text param"
    );

    // Restores exact 229 function body (from CREATE FUNCTION line to the GRANT line)
    const m229Func = m229.replace(/\r\n/g, "\n").split("\n").slice(158, 395).join("\n");
    assert.ok(
      rollback.includes(m229Func),
      "rollback must restore the exact 229 create_rental_booking definition and grants"
    );
    assert.ok(!rollback.includes("p_payment_choice"), "rollback must not contain p_payment_choice");
    assert.ok(!rollback.includes("rental_allow_pay_at_pickup boolean"), "rollback must not declare allow_pickup var in function");

    // Drops column
    assert.ok(
      rollback.includes("DROP COLUMN IF EXISTS rental_allow_pay_at_pickup"),
      "rollback must drop rental_allow_pay_at_pickup column"
    );
  });
});
