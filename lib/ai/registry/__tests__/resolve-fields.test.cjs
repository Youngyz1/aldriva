/**
 * lib/ai/registry/__tests__/resolve-fields.test.cjs
 *
 * Commit 5: resolveFields(def, rawParams, ctx) is the generic re-validation +
 * payload-builder helper confirm will eventually use (wired in commit 6, not
 * here). It must: re-run every def.fields[k].validate against stored
 * parameters, build the result object from Object.keys(def.fields) only
 * (never a raw spread of rawParams), drop/ignore unknown or forged keys, and
 * fail closed (throw FieldValidationError) on the first invalid field or on
 * a malformed rawParams shape.
 *
 * Imports resolve-fields.ts and save-knowledge-note.ts directly rather than
 * through lib/ai/registry/index.ts, since the index barrel also re-exports
 * entities/menu-items.ts, which pulls in resolveScope/createSupabaseAdmin
 * ("server-only") — unnecessary weight for a test of a pure function.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../../..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

const originalResolveFilename = Module._resolveFilename;
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request === "server-only") return SERVER_ONLY_STUB;
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const { resolveFields, FieldValidationError } = require("@/lib/ai/registry/resolve-fields");
const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
const { validateNoteTitle } = require("@/lib/ai/organizer-knowledge-shared");

const CTX = {
  tenantId: "11111111-1111-4111-a111-111111111111",
  userId: "22222222-2222-4222-a222-222222222222",
  role: "manager",
};

test("resolveFields: valid {title, body} returns trimmed values", async () => {
  const result = await resolveFields(
    SAVE_KNOWLEDGE_NOTE_ACTION,
    { title: "  Holiday Closing  ", body: "  We are closed on December 25.  " },
    CTX
  );
  assert.deepEqual(result, { title: "Holiday Closing", body: "We are closed on December 25." });
});

test("resolveFields: forged extra keys never reach the result; keys are exactly the field allowlist", async () => {
  // Parsed via JSON.parse (not an object literal) so "__proto__" becomes a real
  // own data property -- matching how proposal.parameters actually arrives
  // (a jsonb column deserialized to JS), rather than triggering object-literal
  // __proto__'s special prototype-setting syntax.
  const raw = JSON.parse(
    '{"title":"Holiday Closing","body":"We are closed on December 25.","tenant_id":"forged-tenant",' +
      '"created_by":"forged-user","__proto__":{"isAdmin":true},"isAdmin":true}'
  );
  assert.ok(Object.prototype.hasOwnProperty.call(raw, "__proto__"), "sanity: __proto__ must be a real own property here");
  const result = await resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, raw, CTX);
  assert.deepEqual(Object.keys(result).sort(), ["body", "title"]);
  assert.equal(Object.prototype.hasOwnProperty.call(result, "tenant_id"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result, "created_by"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result, "isAdmin"), false);
});

test("resolveFields: a stored body that now fails validation (email) throws FieldValidationError on 'body' with the shared validator's exact message", async () => {
  const raw = { title: "Contact", body: "Email owner@example.com for details." };
  await assert.rejects(
    () => resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, raw, CTX),
    (err) => {
      assert.ok(err instanceof FieldValidationError);
      assert.equal(err.field, "body");
      assert.equal(
        err.message,
        "Knowledge notes cannot contain customer email addresses. Keep notes policy-focused."
      );
      return true;
    }
  );
});

test("resolveFields: a stored body over the length limit (1501 chars) throws FieldValidationError on 'body'", async () => {
  const raw = { title: "Title", body: "Z".repeat(1501) };
  await assert.rejects(
    () => resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, raw, CTX),
    (err) => {
      assert.ok(err instanceof FieldValidationError);
      assert.equal(err.field, "body");
      assert.equal(err.message, "Note content cannot exceed 1,500 characters.");
      return true;
    }
  );
});

test("resolveFields: missing title throws FieldValidationError on 'title'", async () => {
  const raw = { body: "We are closed on December 25." };
  await assert.rejects(
    () => resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, raw, CTX),
    (err) => {
      assert.ok(err instanceof FieldValidationError);
      assert.equal(err.field, "title");
      assert.equal(err.message, "Note title is required.");
      return true;
    }
  );
});

test("resolveFields: rawParams null, an array, and a string each throw FieldValidationError", async () => {
  for (const badRawParams of [null, ["title", "body"], "not an object"]) {
    await assert.rejects(
      () => resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, badRawParams, CTX),
      (err) => {
        assert.ok(err instanceof FieldValidationError, `expected FieldValidationError for ${JSON.stringify(badRawParams)}`);
        assert.equal(err.field, "*");
        return true;
      }
    );
  }
});

test("resolveFields: an inherited (prototype-chain) property is treated as missing", async () => {
  const raw = Object.create({ title: "x", body: "y" });
  await assert.rejects(
    () => resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, raw, CTX),
    (err) => {
      assert.ok(err instanceof FieldValidationError);
      assert.equal(err.field, "title");
      assert.equal(err.message, "Note title is required.");
      return true;
    }
  );
});

test("resolveFields: a rule change is picked up live — 101-char title is rejected with validateNoteTitle's exact message", async () => {
  const longTitle = "T".repeat(101);
  const raw = { title: longTitle, body: "We are closed on December 25." };

  let directError = null;
  try {
    validateNoteTitle(longTitle);
  } catch (err) {
    directError = err;
  }
  assert.ok(directError, "validateNoteTitle must reject a 101-char title");

  await assert.rejects(
    () => resolveFields(SAVE_KNOWLEDGE_NOTE_ACTION, raw, CTX),
    (err) => {
      assert.ok(err instanceof FieldValidationError);
      assert.equal(err.field, "title");
      assert.equal(err.message, directError.message);
      return true;
    }
  );
});

// ── Genericity: resolveFields is not specific to knowledge notes ───────────

const FAKE_ACTION_WITH_THIRD_FIELD = {
  type: "fake_action_for_generic_test",
  table: "fake_table",
  scope: { kind: "direct", column: "tenant_id" },
  minimumRole: ["manager", "admin", "owner"],
  fields: {
    name: {
      validate: (value) => {
        const name = String(value ?? "").trim();
        if (!name) throw new Error("Name is required.");
        return name;
      },
    },
    quantity: {
      validate: (value) => {
        const quantity = Number(value);
        if (!Number.isFinite(quantity) || quantity < 0) throw new Error("Quantity must be a non-negative number.");
        return quantity;
      },
    },
    isActive: {
      validate: (value) => Boolean(value),
    },
  },
};

test("resolveFields: generic over any ActionDefinition shape (third field, non-string type)", async () => {
  const raw = { name: "  Widget  ", quantity: "42", isActive: "yes", extraneous: "dropped" };
  const result = await resolveFields(FAKE_ACTION_WITH_THIRD_FIELD, raw, CTX);
  assert.deepEqual(result, { name: "Widget", quantity: 42, isActive: true });
  assert.deepEqual(Object.keys(result).sort(), ["isActive", "name", "quantity"]);
});

test("resolveFields: generic action's own field validator failure also throws FieldValidationError", async () => {
  const raw = { name: "Widget", quantity: -5, isActive: true };
  await assert.rejects(
    () => resolveFields(FAKE_ACTION_WITH_THIRD_FIELD, raw, CTX),
    (err) => {
      assert.ok(err instanceof FieldValidationError);
      assert.equal(err.field, "quantity");
      assert.equal(err.message, "Quantity must be a non-negative number.");
      return true;
    }
  );
});
