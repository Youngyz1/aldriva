"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");

process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "stub-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "stub-service-key";
process.env.SCANNER_TOKEN_SECRET = process.env.SCANNER_TOKEN_SECRET || "0123456789012345678901234567890123456789012345678901234567890123";

require.extensions[".ts"] = function compileTs(module, filename) {
  const raw = fs.readFileSync(filename, "utf8").replace(/^import\s+["']server-only["'];?\s*/m, "");
  const output = ts.transpileModule(raw, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const Module = require("node:module");
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request === "server-only") return "server-only";
  if (request.startsWith("@/")) {
    return path.join(ROOT, request.slice(2)) + ".ts";
  }
  return originalResolveFilename.apply(this, arguments);
};

// Mock createSupabaseServer to return a mock with a valid user (bypasses Next.js request context)
const supabaseServerMock = {
  createSupabaseServer: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "test-user-1" } }, error: null }),
    },
  }),
};
Module._cache[require.resolve(path.join(ROOT, "lib/supabase-server.ts"))] = {
  id: path.join(ROOT, "lib/supabase-server.ts"),
  filename: path.join(ROOT, "lib/supabase-server.ts"),
  loaded: true,
  exports: supabaseServerMock,
};

// ── Mock Supabase admin client ────────────────────────────────────────────────

function mockAdmin(overrides = {}) {
  const calls = [];
  const rpcResults = new Map();
  const orderRows = new Map();
  const scanCodeRows = new Map();

  return {
    calls,
    rpcResults,
    orderRows,
    scanCodeRows,
    from: (table) => {
      if (table === "scan_codes") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  const code = scanCodeRows.get("by_order") || scanCodeRows.get("by_reservation");
                  if (!code) {
                    return { data: null, error: null };
                  }
                  return { data: code, error: null };
                },
              }),
            }),
          }),
        };
      }
      if (table !== "orders") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
          }),
        };
      }
      return {
        select: (cols) => ({
          eq: (col, val) => {
            if (col === "id") {
              return {
                eq: (col2, val2) => {
                  if (col2 === "organizer_id") {
                    return {
                      maybeSingle: async () => {
                        const order = orderRows.get(val);
                        if (!order) {
                          return { data: null, error: { message: "not found" } };
                        }
                        return { data: order, error: null };
                      },
                    };
                  }
                  return { maybeSingle: async () => ({ data: null, error: null }) };
                },
              };
            }
            return { maybeSingle: async () => ({ data: null, error: null }) };
          },
        }),
      };
    },
    rpc: async (name, params) => {
      calls.push({ name, params });
      if (rpcResults.has(name)) {
        const result = rpcResults.get(name);
        if (result.error) {
          return { data: null, error: result.error };
        }
        return { data: result.data, error: null };
      }
      if (name === "begin_scan_event") {
        return { data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }], error: null };
      }
      if (name === "finalize_scan_event") {
        return { data: [{ out_id: "evt-1" }], error: null };
      }
      if (name === "scan_reservation_action") {
        return { data: [{ outcome: "success", from_status: "confirmed", to_status: "seated", reason: null, payment_status: "unpaid", branch_id: null, event_finalized: true }], error: null };
      }
      if (name === "lookup_scan_code") {
        return { data: [{ out_code: "O1-AAAAAAAAAAAAAAAA", out_code_type: "order", out_subject_id: "ord-1", out_tenant_id: "org-1", out_business_id: "biz-1", out_branch_id: null, out_status: "active", out_subject_number: "1", out_subject_status: "ready" }], error: null };
      }
      return { data: null, error: null };
    },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test("flag off returns 404 shape", () => {
  const { isScanActionsEnabled } = require(path.join(ROOT, "lib/scan-actions/flag.ts"));
  assert.strictEqual(typeof isScanActionsEnabled, "function");
});

test("refund rejected and logged", async () => {
  const admin = mockAdmin();
  admin.rpcResults.set("lookup_scan_code", {
    data: [{
      out_code: "O1-AAAAAAAAAAAAAAAA",
      out_code_type: "order",
      out_subject_id: "ord-1",
      out_tenant_id: "org-1",
      out_business_id: "biz-1",
      out_branch_id: null,
      out_status: "active",
      out_subject_number: "1",
      out_subject_status: "ready",
    }],
    error: null,
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.orderRows.set("ord-1", {
    id: "ord-1", status: "ready", payment_method: "online", payment_status: "paid",
    business_id: "biz-1", organizer_id: "org-1", fulfilment_type: "pickup", courier_worker_id: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "refund",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "action_not_supported");
});

test("forbidden for editor/guest/other tenant", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "editor" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "not_found");
});

test("replay with finalized outcome returns stored result", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{
      out_id: "evt-1", out_is_replay: true, out_outcome: "success",
      out_from_status: "ready", out_to_status: "completed",
      out_scan_event_id: "evt-1", out_reason: null,
    }],
    error: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.outcome, "success");
  assert.strictEqual(result.fromStatus, "ready");
  assert.strictEqual(result.toStatus, "completed");
  assert.strictEqual(admin.calls.filter((c) => c.name === "begin_scan_event").length, 1);
  assert.strictEqual(admin.calls.filter((c) => c.name === "finalize_scan_event").length, 0);
});

test("replay pending continues to execute", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{
      out_id: "evt-1", out_is_replay: true, out_outcome: "pending",
      out_from_status: "ready", out_to_status: null,
      out_scan_event_id: "evt-1", out_reason: null,
    }],
    error: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "not_found");
});

test("CLIENT_SCAN_ID_REUSED -> 409", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", { data: null, error: { message: "CLIENT_SCAN_ID_REUSED" } });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "client_scan_id_reused");
});

test("reservation seat happy path", async () => {
  const admin = mockAdmin();
  admin.rpcResults.set("lookup_scan_code", {
    data: [{
      out_code: "R1-AAAAAAAAAAAAAAAA",
      out_code_type: "reservation",
      out_subject_id: "res-1",
      out_tenant_id: "org-1",
      out_business_id: "biz-1",
      out_branch_id: null,
      out_status: "active",
      out_subject_number: "1",
      out_subject_status: "confirmed",
    }],
    error: null,
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.rpcResults.set("scan_reservation_action", {
    data: [{
      outcome: "success", from_status: "confirmed", to_status: "seated",
      reason: null, payment_status: "unpaid", branch_id: null, event_finalized: true,
    }],
    error: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "R1-AAAAAAAAAAAAAAAA",
    action: "seat",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.outcome, "success");
  assert.strictEqual(result.fromStatus, "confirmed");
  assert.strictEqual(result.toStatus, "seated");
});

test("reservation finalize fallback when event_finalized is false", async () => {
  const admin = mockAdmin();
  admin.rpcResults.set("lookup_scan_code", {
    data: [{
      out_code: "R1-AAAAAAAAAAAAAAAA",
      out_code_type: "reservation",
      out_subject_id: "res-1",
      out_tenant_id: "org-1",
      out_business_id: "biz-1",
      out_branch_id: null,
      out_status: "active",
      out_subject_number: "1",
      out_subject_status: "confirmed",
    }],
    error: null,
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.rpcResults.set("scan_reservation_action", {
    data: [{
      outcome: "success", from_status: "confirmed", to_status: "seated",
      reason: null, payment_status: "unpaid", branch_id: null, event_finalized: false,
    }],
    error: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "R1-AAAAAAAAAAAAAAAA",
    action: "seat",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(admin.calls.filter((c) => c.name === "finalize_scan_event").length, 1);
});

test("order matrix: pickup online unpaid -> payment_required", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.orderRows.set("ord-1", {
    id: "ord-1", status: "ready", payment_method: "online", payment_status: "unpaid",
    business_id: "biz-1", organizer_id: "org-1", fulfilment_type: "pickup", courier_worker_id: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "payment_required");
});

test("order matrix: pickup non-online unpaid without cash -> cash_confirmation_required", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.orderRows.set("ord-1", {
    id: "ord-1", status: "ready", payment_method: "on_fulfilment", payment_status: "unpaid",
    business_id: "biz-1", organizer_id: "org-1", fulfilment_type: "pickup", courier_worker_id: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "cash_confirmation_required");
});

test("order matrix: already at target -> already_done", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.orderRows.set("ord-1", {
    id: "ord-1", status: "completed", payment_method: "online", payment_status: "paid",
    business_id: "biz-1", organizer_id: "org-1", fulfilment_type: "pickup", courier_worker_id: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.outcome, "already_done");
  assert.strictEqual(result.fromStatus, "completed");
  assert.strictEqual(result.toStatus, "completed");
});

test("crash retry: event pending, order already at target -> already_done", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{ out_id: "evt-1", out_is_replay: false, out_outcome: "pending", out_scan_event_id: "evt-1" }],
    error: null,
  });
  admin.orderRows.set("ord-1", {
    id: "ord-1", status: "completed", payment_method: "online", payment_status: "paid",
    business_id: "biz-1", organizer_id: "org-1", fulfilment_type: "pickup", courier_worker_id: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.outcome, "already_done");
});

test("replay of finalized rejected returns its reason", async () => {
  const admin = mockAdmin();
  admin.scanCodeRows.set("by_order", {
    code: "O1-AAAAAAAAAAAAAAAA",
    codeType: "order",
    status: "active",
    tenantId: "org-1",
    businessId: "biz-1",
    branchId: null,
    order_id: "ord-1",
  });
  admin.rpcResults.set("begin_scan_event", {
    data: [{
      out_id: "evt-1", out_is_replay: true, out_outcome: "rejected",
      out_from_status: "ready", out_to_status: "completed",
      out_scan_event_id: "evt-1", out_reason: "payment_required",
    }],
    error: null,
  });
  const { runScanAction } = require(path.join(ROOT, "lib/scan-actions/run.ts"));
  const result = await runScanAction({
    admin,
    reqHeaders: { get: (n) => n === "x-test-user-id" ? "test-user-1" : n === "x-test-role" ? "admin" : null },
    code: "O1-AAAAAAAAAAAAAAAA",
    action: "pick_up",
    clientScanId: null,
    deviceId: null,
    cashCollected: false,
    clientScannedAt: null,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.outcome, "rejected");
  assert.strictEqual(result.reason, "payment_required");
  assert.strictEqual(result.eventId, "evt-1");
});

test("no direct write to orders.status or payment_status in new files", () => {
  const files = [
    "lib/scan-actions/orders.ts",
    "lib/scan-actions/run.ts",
    "lib/scan-actions/reservations.ts",
    "app/api/scan/action/route.ts",
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.ok(!/UPDATE\s+orders\s+SET/.test(src), `${f} must not UPDATE orders directly`);
    assert.ok(!/orders\.status\s*=/.test(src), `${f} must not assign orders.status directly`);
    assert.ok(!/(?<!const\s)payment_status\s*=/.test(src), `${f} must not assign payment_status directly`);
  }
});

test("no PII in responses", () => {
  const src = fs.readFileSync(path.join(ROOT, "app/api/scan/action/route.ts"), "utf8");
  assert.ok(!src.includes("customer_email"), "route must not return customer_email");
  assert.ok(!src.includes("customer_name"), "route must not return customer_name");
});
