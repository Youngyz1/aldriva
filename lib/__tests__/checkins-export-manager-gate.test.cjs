/**
 * lib/__tests__/checkins-export-manager-gate.test.cjs
 *
 * F5 (Guest Scanner Fix Round): app/api/events/[id]/checkins and
 * app/api/events/[id]/export now pass EVENT_SCAN_ENTITY_ROLES
 * (owner/admin/manager) as the 4th argument to hasEventOrOrganizerAccess,
 * narrowing the entity-role gate from the default ENTITY_ROLES_CONTENT_WRITE
 * (which includes 'editor'). Event-team roles (event_manager/ticket_scanner)
 * are unaffected - those still come through minEventRoles, the 3rd argument.
 *
 * Uses a fake hasEventOrOrganizerAccess that actually inspects its
 * arguments (an actor has either an entity role or an event-team role, not
 * both), so an editor and a manager produce different results.
 */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";

const ROOT = path.resolve(__dirname, "../..");
const originalResolveFilename = Module._resolveFilename;
const originalLoad = Module._load;

require.extensions[".ts"] = function compileTs(mod, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  mod._compile(output, filename);
};

Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

let actorEntityRole = null; // 'owner' | 'admin' | 'manager' | 'editor' | null
let actorEventRole = null; // 'event_manager' | 'ticket_scanner' | null
let recordedAccessArgs = null;

async function fakeHasEventOrOrganizerAccess(
  userId,
  _eventId,
  minEventRoles = ["event_manager", "ticket_scanner"],
  minEntityRoles = ["owner", "admin", "manager", "editor"]
) {
  recordedAccessArgs = { minEventRoles, minEntityRoles };
  if (!userId) return false;
  if (actorEntityRole && minEntityRoles.includes(actorEntityRole)) return true;
  if (actorEventRole && minEventRoles.includes(actorEventRole)) return true;
  return false;
}

const fakeAdmin = {
  from(_table) {
    const builder = {
      select() { return builder; },
      eq() { return builder; },
      in() { return builder; },
      order() { return builder; },
      not() { return builder; },
      range() { return Promise.resolve({ data: [], count: 0, error: null }); },
      limit() { return Promise.resolve({ data: [], count: 0, error: null }); },
      then(resolve) { resolve({ data: [], count: 0, error: null }); },
    };
    return builder;
  },
};

Module._load = function loadMocks(request, parent, isMain) {
  if (request === "@/lib/supabase-admin") {
    return { createSupabaseAdmin: () => fakeAdmin };
  }
  if (request === "@/lib/supabase-server") {
    return {
      createSupabaseServer: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "actor-1" } } }) },
      }),
    };
  }
  if (request === "@/lib/auth") {
    return { getCurrentUser: async () => ({ id: "actor-1" }) };
  }
  if (request === "@/lib/event-auth") {
    return {
      hasEventOrOrganizerAccess: fakeHasEventOrOrganizerAccess,
      EVENT_SCAN_ENTITY_ROLES: ["owner", "admin", "manager"],
    };
  }
  if (request === "@/lib/event-audit") {
    return { logEventAction: async () => undefined };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const checkinsRoute = require("@/app/api/events/[id]/checkins/route.ts");
const exportRoute = require("@/app/api/events/[id]/export/route.ts");
const { NextRequest } = require("next/server");

function getCheckins() {
  return checkinsRoute.GET(
    new NextRequest("http://localhost/api/events/evt1/checkins"),
    { params: Promise.resolve({ id: "evt1" }) }
  );
}

function getExport() {
  return exportRoute.GET(
    new NextRequest("http://localhost/api/events/evt1/export?type=guests"),
    { params: Promise.resolve({ id: "evt1" }) }
  );
}

beforeEach(() => {
  actorEntityRole = null;
  actorEventRole = null;
  recordedAccessArgs = null;
});

test("checkins: an entity editor is denied (403)", async () => {
  actorEntityRole = "editor";
  const res = await getCheckins();
  assert.equal(res.status, 403);
});

test("checkins: an entity manager is allowed (200)", async () => {
  actorEntityRole = "manager";
  const res = await getCheckins();
  assert.equal(res.status, 200);
});

test("checkins: an event-team ticket_scanner is still allowed (event-team roles are unaffected by the entity-role narrowing)", async () => {
  actorEventRole = "ticket_scanner";
  const res = await getCheckins();
  assert.equal(res.status, 200);
});

test("checkins: calls hasEventOrOrganizerAccess with EVENT_SCAN_ENTITY_ROLES as the 4th argument", async () => {
  actorEntityRole = "manager";
  await getCheckins();
  assert.deepEqual(recordedAccessArgs.minEntityRoles, ["owner", "admin", "manager"]);
  assert.deepEqual(recordedAccessArgs.minEventRoles, ["event_manager", "ticket_scanner"]);
});

test("export: an entity editor is denied (403)", async () => {
  actorEntityRole = "editor";
  const res = await getExport();
  assert.equal(res.status, 403);
});

test("export: an entity manager is allowed (200)", async () => {
  actorEntityRole = "manager";
  const res = await getExport();
  assert.equal(res.status, 200);
});

test("export: calls hasEventOrOrganizerAccess with EVENT_SCAN_ENTITY_ROLES as the 4th argument", async () => {
  actorEntityRole = "manager";
  await getExport();
  assert.deepEqual(recordedAccessArgs.minEntityRoles, ["owner", "admin", "manager"]);
  assert.deepEqual(recordedAccessArgs.minEventRoles, ["event_manager"]);
});
