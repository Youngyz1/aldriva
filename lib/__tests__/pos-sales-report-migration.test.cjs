/**
 * Source and SQL-rule tests for the POS sales report (migration 324).
 * These read the real migration/rollback/mirror and the real app files; they do
 * not re-implement the report logic.
 */
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const MIGRATION = "db/migration_324_pos_sales_report.sql";
const ROLLBACK = "db/migration_324_pos_sales_report_rollback.sql";
const MIRROR = "supabase/migrations/20261212000000_migration_324_pos_sales_report.sql";
const ACTION = "lib/actions/pos-sales-report.ts";
const OPTIONS = "lib/actions/pos-sales-report-options.ts";
const COMPONENT = "components/pos/PosSalesReport.tsx";
const NOTICE = "components/pos/PosReportsMigrationNotice.tsx";
const BUSINESS_PAGE = "app/dashboard/businesses/[id]/pos/reports/page.tsx";
const ORG_PAGE = "app/dashboard/org/[id]/pos/reports/page.tsx";

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

describe("migration 324 SQL rules", () => {
  const sql = read(MIGRATION);

  test("mirror is byte-identical to the canonical migration", () => {
    assert.equal(read(MIRROR), sql);
  });

  test("rollback drops both report functions", () => {
    const rollback = read(ROLLBACK);
    assert.match(rollback, /DROP FUNCTION IF EXISTS public\.pos_get_pos_sales_report\(/);
    assert.match(rollback, /DROP FUNCTION IF EXISTS public\.pos_get_pos_sales_report_context\(/);
  });

  test("both functions are SECURITY DEFINER with a pinned search_path", () => {
    assert.match(sql, /CREATE FUNCTION public\.pos_get_pos_sales_report\(/);
    assert.match(sql, /CREATE FUNCTION public\.pos_get_pos_sales_report_context\(/);
    assert.equal((sql.match(/^SECURITY DEFINER$/gm) || []).length, 2);
    assert.equal(
      (sql.match(/SET search_path TO 'pg_catalog', 'public', 'pg_temp'/g) || []).length,
      2,
    );
  });

  test("every call requires auth.uid()", () => {
    assert.match(sql, /v_uid uuid := auth\.uid\(\)/);
    assert.match(sql, /IF v_uid IS NULL OR p_business_id IS NULL THEN/);
  });

  test("reads require pos.reports.view or pos_can_manage for every branch", () => {
    assert.match(sql, /public\.staff_has_permission\(p_business_id, 'pos\.reports\.view', NULL\)/);
    assert.match(sql, /coalesce\(public\.pos_can_manage\(p_business_id, b\.id\), false\)/);
    assert.match(sql, /coalesce\(public\.staff_has_permission\(p_business_id, 'pos\.reports\.view', b\.id\), false\)/);
    assert.match(sql, /IF NOT v_all_branches AND coalesce\(array_length\(v_allowed, 1\), 0\) = 0 THEN/);
  });

  test("a requested branch and register must be inside the allowed set", () => {
    assert.match(sql, /IF NOT v_all_branches AND NOT \(p_branch_id = ANY\(v_allowed\)\) THEN/);
    assert.match(sql, /IF NOT v_all_branches AND \(v_register_branch IS NULL OR NOT \(v_register_branch = ANY\(v_allowed\)\)\) THEN/);
    assert.match(sql, /v_register_branch IS DISTINCT FROM p_branch_id/);
  });

  test("local dates are converted with the business timezone", () => {
    assert.match(sql, /coalesce\(nullif\(btrim\(coalesce\(b\.timezone, ''\)\), ''\), 'UTC'\)/);
    assert.match(sql, /AT TIME ZONE v_tz/);
  });

  test("refunds are filtered by the refund date, not the sale date", () => {
    const start = sql.indexOf("-- Refunds by the date refunded");
    const end = sql.indexOf("v_net :=", start);
    assert.ok(start >= 0 && end > start);
    const block = sql.slice(start, end);
    assert.match(block, /r\.created_at >= v_start_ts AND r\.created_at < v_end_ts/);
    assert.doesNotMatch(block, /s\.sold_at/);
  });

  test("refund cashier filtering uses the original sale's cashier", () => {
    // No refund query filters by who performed the refund.
    assert.doesNotMatch(sql, /\.actor_user_id/);

    const currencyStart = sql.indexOf("-- Every currency present in the filtered window");
    const currencyEnd = sql.indexOf("v_currency_count :=", currencyStart);
    assert.ok(currencyStart >= 0 && currencyEnd > currencyStart);
    const currencyBlock = sql.slice(currencyStart, currencyEnd);
    assert.match(currencyBlock, /JOIN public\.pos_sales s ON s\.id = r\.sale_id/);
    assert.match(currencyBlock, /p_cashier_user_id IS NULL OR s\.cashier_user_id = p_cashier_user_id/);

    const totalsStart = sql.indexOf("-- Refunds by the date refunded");
    const totalsEnd = sql.indexOf("v_net :=", totalsStart);
    assert.ok(totalsStart >= 0 && totalsEnd > totalsStart);
    const totalsBlock = sql.slice(totalsStart, totalsEnd);
    assert.match(totalsBlock, /JOIN public\.pos_sales s ON s\.id = r\.sale_id/);
    assert.match(totalsBlock, /p_cashier_user_id IS NULL OR s\.cashier_user_id = p_cashier_user_id/);

    const methodsStart = sql.indexOf("INTO v_refund_methods");
    const methodsEnd = sql.indexOf(") rm;", methodsStart);
    assert.ok(methodsStart >= 0 && methodsEnd > methodsStart);
    const methodsBlock = sql.slice(methodsStart, methodsEnd);
    assert.match(methodsBlock, /JOIN public\.pos_sales s ON s\.id = r\.sale_id/);
    assert.match(methodsBlock, /p_cashier_user_id IS NULL OR s\.cashier_user_id = p_cashier_user_id/);
  });

  test("completed sales are counted; voided sales are separate", () => {
    assert.match(sql, /s\.status IN \('completed', 'partially_refunded', 'refunded'\)/);
    assert.match(sql, /s\.status = 'voided'/);
    assert.match(sql, /'voided_sales_count', v_voided_count/);
    assert.match(sql, /'voided_sales_total_minor', v_voided_total/);
  });

  test("payments include only captured rows and respect the same filters", () => {
    assert.match(sql, /p\.status = 'captured'/);
    assert.match(sql, /'payment_methods', v_payment_methods/);
  });

  test("cash movements are filtered by movement date", () => {
    assert.match(sql, /m\.created_at >= v_start_ts AND m\.created_at < v_end_ts/);
    assert.match(sql, /'pay_ins', jsonb_build_object\('count', v_pay_ins_count/);
    assert.match(sql, /'pay_outs', jsonb_build_object\('count', v_pay_outs_count/);
  });

  test("best sellers exclude any in-window refund regardless of cashier or register", () => {
    const start = sql.indexOf("-- Best sellers in this window");
    const end = sql.indexOf(") bs;", start);
    assert.ok(start >= 0 && end > start);
    const block = sql.slice(start, end);
    assert.match(block, /FROM public\.pos_refund_lines rl/);
    assert.match(block, /rf\.created_at >= v_start_ts AND rf\.created_at < v_end_ts/);
    assert.doesNotMatch(block, /rf\.actor_user_id|rf\.branch_id|rsh\.register_id|pos_shifts/);
    assert.match(block, /LIMIT 10/);
  });

  test("currency blocks are never summed together", () => {
    assert.match(sql, /FOREACH v_currency IN ARRAY v_currency_list/);
    assert.match(sql, /IF v_currency_count = 1 THEN/);
    assert.match(sql, /'currency', v_single_currency/);
    assert.ok((sql.match(/s\.currency = v_currency/g) || []).length >= 4);
    assert.match(sql, /'currency_count', v_currency_count/);
  });

  test("execute is only granted to authenticated", () => {
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.pos_get_pos_sales_report\([^)]*\)\s+FROM PUBLIC, anon, authenticated, service_role;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.pos_get_pos_sales_report\([^)]*\)\s+TO authenticated;/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.pos_get_pos_sales_report_context\(uuid\)\s+FROM PUBLIC, anon, authenticated, service_role;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.pos_get_pos_sales_report_context\(uuid\)\s+TO authenticated;/);
    assert.match(sql, /has_function_privilege\('service_role'/);
  });

  test("the invalid draft constructs are gone", () => {
    assert.doesNotMatch(sql, /INTO\s+v_report\s*->>/);
    // LIMIT belongs to the grouped best-seller subquery, never to jsonb_agg.
    assert.match(sql, /LIMIT 10\s*\) bs;/);
  });

  test("report tax never comes from the current POS settings", () => {
    assert.doesNotMatch(sql, /prices_include_tax/);
    const component = read(COMPONENT);
    assert.doesNotMatch(component, /pricesIncludeTax|pricesExcludeTax/);
    const en = readJson("messages/en.json").PosReports;
    const fr = readJson("messages/fr.json").PosReports;
    assert.equal(en.tax, "Tax");
    assert.equal(fr.tax, "Taxe");
  });

  test("the context function returns only the filter lists the caller may read", () => {
    const start = sql.indexOf("CREATE FUNCTION public.pos_get_pos_sales_report_context(");
    const end = sql.indexOf("$context$;", start);
    assert.ok(start >= 0 && end > start);
    const block = sql.slice(start, end);
    assert.match(block, /'branches', v_branches/);
    assert.match(block, /'registers', v_registers/);
    assert.match(block, /'cashiers', v_cashiers/);
    assert.match(block, /FROM public\.business_branches b/);
    assert.match(block, /AND b\.id = ANY\(v_allowed\)/);
    assert.match(block, /FROM public\.pos_registers r/);
    assert.match(block, /FROM public\.staff_members sm/);
  });
});

describe("report app files use the session client only", () => {
  for (const file of [ACTION, OPTIONS, BUSINESS_PAGE, ORG_PAGE]) {
    test(`${file} never imports the service-role client`, () => {
      const source = read(file);
      assert.doesNotMatch(source, /supabase-admin/);
      assert.doesNotMatch(source, /createSupabaseAdmin/);
      assert.doesNotMatch(source, /await import\(/);
      assert.doesNotMatch(source, /import\(\s*["'`]/);
    });
  }

  test("the action calls the migration function through the session client", () => {
    const source = read(ACTION);
    assert.match(source, /createSupabaseServer/);
    assert.match(source, /\.rpc\("pos_get_pos_sales_report"/);
    assert.match(source, /parseSalesReportPayload/);
  });

  test("options come from the context function through the session client", () => {
    const source = read(OPTIONS);
    assert.match(source, /createSupabaseServer/);
    assert.match(source, /\.rpc\(\s*"pos_get_pos_sales_report_context"/);
  });

  test("UI exposes the not-applied state, mixed-currency notice and CSV", () => {
    const source = read(COMPONENT);
    assert.match(source, /t\("notApplied"\)/);
    assert.match(source, /t\("mixedCurrencyTitle"\)/);
    assert.match(source, /buildSalesReportCsv/);
    assert.match(source, /report\.currencies\.map/);
  });

  test("missing report functions show the migration 324 message", () => {
    const errors = read("lib/pos/errors.ts");
    assert.match(errors, /PGRST202/);
    assert.match(errors, /42883/);
    for (const file of [ACTION, OPTIONS]) {
      const source = read(file);
      assert.match(source, /isMissingFunctionError/);
      assert.match(source, /pos_reports_migration_missing/);
    }
    assert.match(read(COMPONENT), /te\(errorKey as never\)/);
    assert.match(read(NOTICE), /pos_reports_migration_missing/);
    for (const page of [BUSINESS_PAGE, ORG_PAGE]) {
      assert.match(read(page), /PosReportsMigrationNotice/);
    }
    const en = readJson("messages/en.json").PosErrors;
    const fr = readJson("messages/fr.json").PosErrors;
    assert.equal(typeof en.pos_reports_migration_missing, "string");
    assert.equal(typeof fr.pos_reports_migration_missing, "string");
  });

  test("POS menus link to the report in both trees", () => {
    const picker = read("components/pos/PosRegisterPicker.tsx");
    assert.match(picker, /reportsHref/);
    assert.match(picker, /t\("reportsLink"\)/);
    assert.match(read("app/dashboard/businesses/[id]/pos/page.tsx"), /pos\/reports/);
    assert.match(read("app/dashboard/org/[id]/pos/page.tsx"), /pos\/reports\?business=/);
  });

  test("English and French PosReports keys match", () => {
    const en = readJson("messages/en.json").PosReports;
    const fr = readJson("messages/fr.json").PosReports;
    assert.ok(en && fr);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort());
    for (const key of Object.keys(en)) {
      assert.equal(typeof en[key], "string");
      assert.equal(typeof fr[key], "string");
    }
  });

  test("both test files are registered in test-files.json", () => {
    const files = readJson("test-files.json");
    assert.ok(files.includes("lib/pos/__tests__/pos-sales-report.test.ts"));
    assert.ok(files.includes("lib/__tests__/pos-sales-report-migration.test.cjs"));
  });
});
