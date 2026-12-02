const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");

function createTsLoader() {
  const cache = new Map();
  const aliasMap = {
    "@/lib/invitation-local-draft": path.join(ROOT, "lib", "invitation-local-draft.ts"),
    "@/lib/local-draft-envelope": path.join(ROOT, "lib", "local-draft-envelope.ts"),
    "@/lib/imageCompression": path.join(ROOT, "lib", "imageCompression.ts"),
    "@/lib/invitation-template-manifests": path.join(ROOT, "lib", "invitation-template-manifests.ts"),
    "@/lib/invitation-template-registry": path.join(ROOT, "lib", "invitation-template-registry.ts"),
    "@/lib/invitation-template-sanitize": path.join(ROOT, "lib", "invitation-template-sanitize.ts"),
    "@/lib/invitation-page-schema": path.join(ROOT, "lib", "invitation-page-schema.ts"),
    "@/lib/visitor-assistant/guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "@/lib/visitor-assistant/invitation-schema": path.join(ROOT, "lib", "visitor-assistant", "invitation-schema.ts"),
    "./invitation-schema": path.join(ROOT, "lib", "visitor-assistant", "invitation-schema.ts"),
    "./guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "./types": path.join(ROOT, "lib", "visitor-assistant", "types.ts"),
    "./ui-helpers": path.join(ROOT, "lib", "visitor-assistant", "ui-helpers.ts"),
    "@/lib/auth/safe-redirect": path.join(ROOT, "lib", "auth", "safe-redirect.ts"),
    "@/lib/safe-redirect": path.join(ROOT, "lib", "safe-redirect.ts"),
  };

  function loadTs(relOrAbs) {
    const targetPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(ROOT, relOrAbs);
    if (cache.has(targetPath)) return cache.get(targetPath);
    const source = fs.readFileSync(targetPath, "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: targetPath,
    });
    const mod = new Module(targetPath);
    mod.filename = targetPath;
    mod.paths = Module._nodeModulePaths(path.dirname(targetPath));
    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (Object.prototype.hasOwnProperty.call(aliasMap, request)) return loadTs(aliasMap[request]);
      if (request.startsWith("@/")) {
        const candidate = path.join(ROOT, `${request.slice(2)}.ts`);
        if (fs.existsSync(candidate)) return loadTs(candidate);
      }
      return origLoad.call(this, request, parent, isMain);
    };
    try {
      mod._compile(transpiled.outputText, targetPath);
    } finally {
      Module._load = origLoad;
    }
    cache.set(targetPath, mod.exports);
    return mod.exports;
  }

  return loadTs;
}

const loadTs = createTsLoader();
const handoff = loadTs("lib/visitor-assistant/draft-handoff-ui.ts");
const localDraft = loadTs("lib/invitation-local-draft.ts");
const envelopeMod = loadTs("lib/local-draft-envelope.ts");

const SUMMARY = {
  title: "Summer Soiree",
  templateId: "minimalism-dark-blue",
  templateName: "Model supplied name is ignored",
  eventDate: "2027-08-20",
  venue: "Botanical Conservatory",
  city: "Paris",
};

function createEnvelope(draftId, templateId = SUMMARY.templateId, now) {
  return localDraft.createInvitationLocalDraft(
    draftId,
    {
      templateId,
      title: "Existing draft",
      eventDate: null,
      venue: null,
      address: null,
      city: null,
      builderDraft: {},
      images: {},
    },
    now
  );
}

function createHarness(options = {}) {
  let activeDraftId = options.activeDraftId ?? null;
  const drafts = new Map();
  if (activeDraftId) {
    drafts.set(activeDraftId, options.existingEnvelope ?? createEnvelope(activeDraftId));
  }
  const calls = { probes: 0, saves: 0, deletes: [], redirects: [] };

  const dependencies = {
    getSignedIn: async () => {
      if (options.authFails) throw new Error("auth unavailable");
      return Boolean(options.signedIn);
    },
    getActiveDraftId: () => activeDraftId,
    setActiveDraftId: (draftId) => {
      if (!options.activePointerFails) activeDraftId = draftId;
    },
    clearActiveDraftId: () => {
      activeDraftId = null;
    },
    probeStorage: () => {
      calls.probes += 1;
      if (options.probeFails) throw new Error("storage unavailable");
    },
    loadDraft: async (draftId) => drafts.get(draftId) ?? null,
    saveDraft: async (envelope) => {
      calls.saves += 1;
      if (options.saveFails) throw new Error("storage full");
      drafts.set(envelope.draftId, envelope);
    },
    deleteDraft: async (draftId) => {
      calls.deletes.push(draftId);
      if (options.deleteFailsFor === draftId) throw new Error("delete failed");
      drafts.delete(draftId);
    },
    isExpired: (envelope) => envelopeMod.isDraftEnvelopeExpired(envelope),
    createDraftId: () => "new-draft-id",
  };

  return {
    calls,
    drafts,
    dependencies,
    get activeDraftId() { return activeDraftId; },
  };
}

test("normalizes only valid structured fields and uses the live published template name", () => {
  const summary = handoff.normalizeVisitorDraftSummary(SUMMARY);
  assert.deepEqual(summary, {
    title: "Summer Soiree",
    templateId: "minimalism-dark-blue",
    templateName: "Minimalism Dark Blue",
    eventDate: "2027-08-20T00:00:00.000Z",
    venue: "Botanical Conservatory",
    city: "Paris",
  });
  assert.equal(handoff.normalizeVisitorDraftSummary({ ...SUMMARY, title: "  " }), null);
  assert.equal(handoff.normalizeVisitorDraftSummary({ ...SUMMARY, templateId: "unknown" }), null);
  assert.equal(handoff.normalizeVisitorDraftSummary({ ...SUMMARY, owner: "visitor supplied" }), null);
});

test("saves a draft only after the call and uses fixed signed-in or signup destinations", async () => {
  for (const signedIn of [true, false]) {
    const harness = createHarness({ signedIn });
    const result = await handoff.persistVisitorDraftHandoff({
      summary: SUMMARY,
      locale: "en",
      dependencies: harness.dependencies,
    });

    assert.equal(result.kind, "saved");
    assert.equal(harness.activeDraftId, "new-draft-id");
    assert.equal(harness.drafts.has("new-draft-id"), true);
    assert.deepEqual(Object.keys(harness.drafts.get("new-draft-id").payload).sort(), [
      "address", "builderDraft", "city", "eventDate", "images", "templateId", "title", "venue",
    ]);
    if (signedIn) {
      assert.equal(
        result.targetPath,
        "/invitations/promote?draftId=new-draft-id&template=minimalism-dark-blue"
      );
    } else {
      const signupUrl = new URL(result.targetPath, "https://internal.test");
      assert.equal(signupUrl.pathname, "/signup");
      assert.equal(
        signupUrl.searchParams.get("redirect"),
        "/invitations/promote?draftId=new-draft-id&template=minimalism-dark-blue"
      );
    }
  }
});

test("an unexpired active draft requires an explicit replace id and replacement removes it", async () => {
  const harness = createHarness({ activeDraftId: "old-draft-id" });
  const conflict = await handoff.persistVisitorDraftHandoff({
    summary: SUMMARY,
    locale: "en",
    dependencies: harness.dependencies,
  });
  assert.deepEqual(conflict, {
    kind: "conflict",
    existingDraftId: "old-draft-id",
    templateId: SUMMARY.templateId,
  });
  assert.equal(harness.calls.probes, 0);
  assert.equal(harness.calls.saves, 0);

  const replacement = await handoff.persistVisitorDraftHandoff({
    summary: SUMMARY,
    locale: "fr",
    replaceExistingDraftId: "old-draft-id",
    dependencies: harness.dependencies,
  });
  assert.equal(replacement.kind, "saved");
  assert.equal(harness.activeDraftId, "new-draft-id");
  assert.equal(harness.drafts.has("old-draft-id"), false);
  assert.equal(harness.drafts.has("new-draft-id"), true);
});

test("storage failures never return a redirect or leave a new active draft", async () => {
  for (const options of [
    { probeFails: true },
    { saveFails: true },
    { activePointerFails: true },
  ]) {
    const harness = createHarness({ activeDraftId: "old-draft-id", ...options });
    const oldEnvelope = harness.drafts.get("old-draft-id");
    const result = await handoff.persistVisitorDraftHandoff({
      summary: SUMMARY,
      locale: "en",
      replaceExistingDraftId: "old-draft-id",
      dependencies: harness.dependencies,
    });
    assert.equal(result.kind, "storage_error");
    assert.equal(result.targetPath, undefined);
    assert.equal(harness.activeDraftId, "old-draft-id");
    assert.equal(harness.drafts.get("old-draft-id"), oldEnvelope);
    assert.equal(harness.drafts.has("new-draft-id"), false);
  }
});

test("failed replacement cleanup restores the old pointer and removes the new envelope", async () => {
  const harness = createHarness({
    activeDraftId: "old-draft-id",
    deleteFailsFor: "old-draft-id",
  });
  const result = await handoff.persistVisitorDraftHandoff({
    summary: SUMMARY,
    locale: "en",
    replaceExistingDraftId: "old-draft-id",
    dependencies: harness.dependencies,
  });
  assert.equal(result.kind, "storage_error");
  assert.equal(harness.activeDraftId, "old-draft-id");
  assert.equal(harness.drafts.has("new-draft-id"), false);
  assert.equal(harness.drafts.has("old-draft-id"), true);
});

test("auth lookup failures perform no storage work", async () => {
  const harness = createHarness({ authFails: true });
  const result = await handoff.persistVisitorDraftHandoff({
    summary: SUMMARY,
    locale: "fr",
    dependencies: harness.dependencies,
  });
  assert.equal(result.kind, "auth_error");
  assert.equal(harness.calls.probes, 0);
  assert.equal(harness.calls.saves, 0);
  assert.equal(harness.activeDraftId, null);
});
