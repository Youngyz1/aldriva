const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");

function loadVisitorAssistant() {
  const indexFile = path.join(ROOT, "lib", "visitor-assistant", "index.ts");
  const origExt = require.extensions[".ts"];
  const origResolve = Module._resolveFilename;

  require.extensions[".ts"] = function compileTs(mod, filename) {
    const source = fs.readFileSync(filename, "utf8");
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

  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      return origResolve.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  for (const rel of [
    "lib/visitor-assistant/index.ts",
    "lib/visitor-assistant/registry.ts",
    "lib/visitor-assistant/invitation-schema.ts",
    "lib/visitor-assistant/types.ts",
  ]) {
    delete require.cache[path.join(ROOT, rel)];
  }

  try {
    return require(indexFile);
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
  }
}

test("VISITOR_CREATABLE_REGISTRY covers all 43 inventory items with valid modes and localized text", () => {
  const {
    VISITOR_CREATABLE_REGISTRY,
    getVisitorCreatableEntry,
    listVisitorCreatableEntriesByMode,
  } = loadVisitorAssistant();

  assert.equal(VISITOR_CREATABLE_REGISTRY.length, 43);
  const ids = new Set(VISITOR_CREATABLE_REGISTRY.map((e) => e.id));
  assert.equal(ids.size, 43, "all registry entry IDs must be unique");

  for (const entry of VISITOR_CREATABLE_REGISTRY) {
    assert.ok(["guided", "link", "unavailable"].includes(entry.mode), `${entry.id} invalid mode`);
    assert.ok(entry.title.en.length > 0 && entry.title.fr.length > 0, `${entry.id} missing title`);
    assert.ok(entry.summary.en.length > 0 && entry.summary.fr.length > 0, `${entry.id} missing summary`);
    assert.equal(getVisitorCreatableEntry(entry.id)?.id, entry.id);
  }

  assert.equal(getVisitorCreatableEntry("nonexistent"), null);
  assert.deepEqual(
    listVisitorCreatableEntriesByMode("guided").map((e) => e.id),
    ["invitation_event"]
  );

  for (const unavailableId of [
    "public_event",
    "ticket_tiers",
    "venue_layout_and_seats",
    "fundraiser",
    "beneficiary",
    "organizer",
    "business",
    "article",
    "product",
    "table_reservation",
    "general_booking",
    "pos_items",
  ]) {
    assert.equal(getVisitorCreatableEntry(unavailableId)?.mode, "unavailable", `${unavailableId} must be unavailable`);
  }

  assert.deepEqual(
    listVisitorCreatableEntriesByMode("link").map((e) => e.id),
    ["tenant_website"]
  );
});

test("every link entry points to an existing static page.tsx route on disk", () => {
  const { listVisitorCreatableEntriesByMode } = loadVisitorAssistant();
  const linkEntries = listVisitorCreatableEntriesByMode("link");
  assert.ok(linkEntries.length > 0);

  for (const entry of linkEntries) {
    assert.ok(entry.targetHref && entry.targetHref.startsWith("/"), `${entry.id} must have relative targetHref`);
    assert.equal(entry.targetHref.includes(".."), false, `${entry.id} must not traverse`);
    assert.equal(entry.targetHref.includes("["), false, `${entry.id} must not use dynamic bracket placeholder`);
    const pagePath = path.join(ROOT, "app", ...entry.targetHref.slice(1).split("/"), "page.tsx");
    assert.ok(fs.existsSync(pagePath), `${entry.id} target page must exist at ${pagePath}`);
  }
});

test("invitation_event schema provides EN/FR questions and rejects unknown or privileged fields", () => {
  const { getVisitorCreatableEntry, validateInvitationDraftInput, FEE_REFUSAL_TEXT } = loadVisitorAssistant();
  const entry = getVisitorCreatableEntry("invitation_event");
  assert.ok(entry && entry.mode === "guided");
  assert.ok(Array.isArray(entry.questions) && entry.questions.length === 5);

  for (const q of entry.questions) {
    assert.ok(q.prompt.en.length > 0 && q.prompt.fr.length > 0, `question ${q.field} must have EN/FR prompts`);
  }

  const valid = validateInvitationDraftInput({
    title: "  Summer Gala  ",
    templateId: "minimalism-dark-blue",
    eventDate: "2027-06-15T18:00:00Z",
    venue: "  Grand Hall ",
    city: "  Paris ",
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.data, {
    title: "Summer Gala",
    templateId: "minimalism-dark-blue",
    eventDate: "2027-06-15T18:00:00.000Z",
    venue: "Grand Hall",
    city: "Paris",
  });

  const placeholderTitle = validateInvitationDraftInput({
    title: "Untitled invitation",
    templateId: "minimalism-dark-blue",
  });
  assert.equal(placeholderTitle.ok, false);
  assert.ok(placeholderTitle.errors.title);

  const badTemplate = validateInvitationDraftInput({
    title: "Gala",
    templateId: "unknown-template",
  });
  assert.equal(badTemplate.ok, false);
  assert.ok(badTemplate.errors.templateId);

  for (const forbiddenField of [
    "user",
    "user_id",
    "userId",
    "owner",
    "owner_id",
    "ownerId",
    "organizer",
    "organizer_id",
    "organizerId",
    "status",
    "visibility",
    "kind",
    "unexpectedExtra",
  ]) {
    const rejected = validateInvitationDraftInput({
      title: "Birthday Dinner",
      templateId: "burgundy-gold",
      [forbiddenField]: "injected",
    });
    assert.equal(rejected.ok, false, `must reject field ${forbiddenField}`);
    assert.ok(rejected.errors[forbiddenField], `must report error for ${forbiddenField}`);
  }

  assert.equal(
    FEE_REFUSAL_TEXT.en,
    "I can't confirm fees or prices in this chat yet. Please check with the Aldriva team before relying on any amount."
  );
  assert.equal(
    FEE_REFUSAL_TEXT.fr,
    "Je ne peux pas encore confirmer les frais ou les prix dans cette conversation. Veuillez vérifier auprès de l'équipe Aldriva avant de vous fier à un montant."
  );
});
