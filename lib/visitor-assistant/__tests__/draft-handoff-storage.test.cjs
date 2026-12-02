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
    "./guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "./types": path.join(ROOT, "lib", "visitor-assistant", "types.ts"),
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
      if (Object.prototype.hasOwnProperty.call(aliasMap, request)) {
        return loadTs(aliasMap[request]);
      }
      if (request.startsWith("@/")) {
        const candidate = path.join(ROOT, `${request.slice(2)}.ts`);
        if (fs.existsSync(candidate)) {
          return loadTs(candidate);
        }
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
const uiHelpers = loadTs("lib/visitor-assistant/ui-helpers.ts");
const localDraft = loadTs("lib/invitation-local-draft.ts");
const envelopeMod = loadTs("lib/local-draft-envelope.ts");
const sanitizeMod = loadTs("lib/invitation-template-sanitize.ts");
const pageSchemaMod = loadTs("lib/invitation-page-schema.ts");
const safeRedirectAuth = loadTs("lib/auth/safe-redirect.ts");
const safeRedirectCore = loadTs("lib/safe-redirect.ts");

test("buildVisitorLocalDraftPayload produces a valid local draft envelope for every published template", () => {
  for (const templateId of ["minimalism-dark-blue", "burgundy-gold"]) {
    const payload = uiHelpers.buildVisitorLocalDraftPayload(
      {
        title: "Summer Soiree",
        templateId,
        templateName: templateId,
        eventDate: "2027-08-20",
        venue: "Botanical Conservatory",
        city: "Paris",
      },
      "fr"
    );

    assert.equal(localDraft.isInvitationLocalDraftPayload(payload), true);
    assert.deepEqual(envelopeMod.hasForbiddenPayloadKeys(payload), []);

    const draftId = "12345678-1234-4123-8123-123456789abc";
    const envelope = localDraft.createInvitationLocalDraft(draftId, payload);
    assert.equal(envelope.kind, "invitation");
    assert.equal(envelope.draftId, draftId);
    assert.equal(envelopeMod.isDraftEnvelopeExpired(envelope), false);

    const sanitized = sanitizeMod.sanitizeDraftForTemplate(payload.builderDraft, templateId);
    const parsed = pageSchemaMod.InvitationPageDraftSchema.safeParse({
      ...sanitized,
      template_id: templateId,
    });
    assert.equal(parsed.success, true, `Expected InvitationPageDraftSchema to pass for ${templateId}`);
  }
});

test("draft handoff redirect paths are fixed internal paths accepted by login/signup safe-redirect guards", () => {
  const draftId = "12345678-1234-4123-8123-123456789abc";
  const promotePath = uiHelpers.buildVisitorDraftPromotePath(draftId, "minimalism-dark-blue");
  const signupPath = uiHelpers.buildVisitorDraftSignupPath(draftId, "minimalism-dark-blue");

  assert.equal(
    promotePath,
    "/invitations/promote?draftId=12345678-1234-4123-8123-123456789abc&template=minimalism-dark-blue"
  );
  assert.ok(signupPath.startsWith("/signup?redirect="));

  assert.equal(safeRedirectAuth.safeRedirectPath(promotePath, "/"), promotePath);
  assert.equal(
    safeRedirectCore.resolveSafeNextPath(promotePath, "https://aldriva.com"),
    promotePath
  );
  assert.equal(safeRedirectAuth.safeRedirectPath("https://evil.com", "/"), "/");
  assert.equal(safeRedirectCore.resolveSafeNextPath("//evil.com", "https://aldriva.com"), "/");
});
