/**
 * lib/pos/__tests__/pos-picker-source.test.ts
 *
 * Source-level guards for POS register picker / open-shift flow (PR 3).
 * No DB, no render, no network.
 */
import assert from "node:assert/strict";
import { test, describe } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "../../..");
function readText(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}
function readJson(rel: string): any {
  return JSON.parse(readText(rel));
}

const BIZ_PAGE = "app/dashboard/businesses/[id]/pos/page.tsx";
const ORG_PAGE = "app/dashboard/org/[id]/pos/page.tsx";
const BIZ_REG_PAGE = "app/dashboard/businesses/[id]/pos/register/[registerId]/page.tsx";
const ORG_REG_PAGE = "app/dashboard/org/[id]/pos/register/[registerId]/page.tsx";

const PICKER = "components/pos/PosRegisterPicker.tsx";
const OPEN_FORM = "components/pos/OpenShiftForm.tsx";
const CREATE_FORM = "components/pos/CreateRegisterForm.tsx";
const REGISTER_HOME = "components/pos/PosRegisterHome.tsx";
const SHIFT_OPEN_SINCE = "components/pos/ShiftOpenSince.tsx";
const PICKER_DATA = "lib/pos/picker-data.ts";

function tCalls(source: string): string[] {
  const out: string[] = [];
  const re = /\bt\("([A-Za-z0-9_]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) out.push(m[1]);
  return out;
}

describe("POS picker source guards", () => {
  test("both pos pages gate with getPosAccess/notFound, load picker data, render PosRegisterPicker, and do not hardcode pos.view", () => {
    for (const rel of [BIZ_PAGE, ORG_PAGE]) {
      const source = readText(rel);
      assert.ok(/import\s*\{[^}]*\bgetPosAccess\b[^}]*\}\s*from\s*["']@\/lib\/staff\/pos-access-server["']/.test(source), `${rel} missing getPosAccess import`);
      assert.ok(/import\s*\{[^}]*\bnotFound\b[^}]*\}\s*from\s*["']next\/navigation["']/.test(source), `${rel} missing notFound import`);
      assert.ok(/if\s*\(\s*!access\.canView\s*\)\s*return\s+notFound\(\)/.test(source), `${rel} missing notFound gate`);
      assert.ok(source.includes("loadPosPickerData("), `${rel} does not call loadPosPickerData`);
      assert.ok(/<PosRegisterPicker\b/.test(source), `${rel} does not render PosRegisterPicker`);
      assert.ok(!source.includes("pos.view"), `${rel} must not contain pos.view literal`);
    }
  });

  test("both register pages exist, gate with getPosAccess/notFound, and render PosRegisterHome", () => {
    for (const rel of [BIZ_REG_PAGE, ORG_REG_PAGE]) {
      const source = readText(rel);
      assert.ok(/import\s*\{[^}]*\bgetPosAccess\b[^}]*\}\s*from\s*["']@\/lib\/staff\/pos-access-server["']/.test(source), `${rel} missing getPosAccess import`);
      assert.ok(/import\s*\{[^}]*\bnotFound\b[^}]*\}\s*from\s*["']next\/navigation["']/.test(source), `${rel} missing notFound import`);
      assert.ok(/if\s*\(\s*!access\.canView\s*\)\s*return\s+notFound\(\)/.test(source), `${rel} missing notFound gate`);
      assert.ok(/<PosRegisterHome\b/.test(source), `${rel} does not render PosRegisterHome`);
      assert.ok(!source.includes("pos.view"), `${rel} must not contain pos.view literal`);
    }
  });

  test("picker/open/create/home/shift-time components do not use Number(, parseFloat, BigInt, or local/session storage", () => {
    for (const rel of [PICKER, OPEN_FORM, CREATE_FORM, REGISTER_HOME, SHIFT_OPEN_SINCE]) {
      const source = readText(rel);
      assert.ok(!source.includes("Number("), `${rel} contains Number(`);
      assert.ok(!source.includes("parseFloat"), `${rel} contains parseFloat`);
      assert.ok(!source.includes("BigInt"), `${rel} contains BigInt`);
      assert.ok(!source.includes("localStorage"), `${rel} contains localStorage`);
      assert.ok(!source.includes("sessionStorage"), `${rel} contains sessionStorage`);
    }
  });

  test("OpenShiftForm uses crypto.randomUUID, parseOpeningFloat, and openPosShift", () => {
    const source = readText(OPEN_FORM);
    assert.ok(source.includes("crypto.randomUUID()"), "OpenShiftForm missing crypto.randomUUID()");
    assert.ok(source.includes("parseOpeningFloat("), "OpenShiftForm missing parseOpeningFloat");
    assert.ok(source.includes("openPosShift("), "OpenShiftForm missing openPosShift");
  });

  test("busy register badge uses busyRegisterIds and never blocks an own shift", () => {
    const picker = readText(PICKER);
    assert.ok(picker.includes("busyRegisterIds: string[]"), "picker prop missing busyRegisterIds");
    assert.ok(picker.includes("const busyRegisterIdSet = useMemo"), "picker missing busyRegisterIdSet");
    assert.ok(picker.includes("const busyByOther = !openShift && busyRegisterIdSet.has(register.id);"), "picker missing busyByOther rule");
    assert.ok(picker.includes('t("registerInUse")'), "picker missing registerInUse badge");
    assert.ok(picker.includes("!busyByOther && permissions.canShiftOpen"), "open-shift action must be hidden for busy registers");
    assert.ok(picker.includes("!openShift && !busyByOther && !permissions.canShiftOpen"), "cannot-open note must not show for busy registers");
    assert.ok(picker.includes("const showOpenForm = openFormRegisterId === register.id && !openShift && !busyByOther;"), "open form must not show for busy registers");
    assert.ok(picker.includes('t("resumeShift")'), "own shift must still show resume");

    const loader = readText(PICKER_DATA);
    assert.ok(loader.includes("listBusyPosRegisterIds"), "loader missing busy ids action");
    assert.ok(loader.includes("const busyRegisterIds = busyRes.success ? busyRes.data : [];"), "loader must degrade busy ids to empty list");
    assert.ok(!loader.includes("busyRes.messageKey"), "loader must not surface busy-id errors as loadErrorKey");
  });

  test("POS error-key helper is used and not duplicated in client components", () => {
    for (const rel of [PICKER, OPEN_FORM, CREATE_FORM]) {
      const source = readText(rel);
      assert.ok(!source.includes("POS_ERROR_KEY_SET"), `${rel} defines/uses POS_ERROR_KEY_SET locally`);
      assert.ok(source.includes("toPosErrorMessageKey"), `${rel} does not import/use toPosErrorMessageKey`);
      assert.ok(/from\s*["']@\/lib\/pos\/error-key["']/.test(source), `${rel} does not import from @/lib/pos/error-key`);
    }
  });

  test("Pos namespace key coverage and parity for picker components", () => {
    const en = readJson("messages/en.json");
    const fr = readJson("messages/fr.json");
    assert.deepEqual(Object.keys(en.Pos).sort(), Object.keys(fr.Pos).sort(), "Pos key sets differ between en and fr");
    for (const [key, value] of Object.entries(en.Pos)) {
      assert.equal(typeof value, "string");
      assert.ok((value as string).trim().length > 0, `en Pos.${key} empty`);
      assert.equal(typeof fr.Pos[key], "string", `fr Pos.${key} missing/not string`);
      assert.ok(String(fr.Pos[key]).trim().length > 0, `fr Pos.${key} empty`);
    }
    assert.equal(en.Pos.registerInUse, "In use");
    assert.equal(fr.Pos.registerInUse, "Occupée");

    const files = [PICKER, OPEN_FORM, CREATE_FORM, REGISTER_HOME, SHIFT_OPEN_SINCE];
    for (const rel of files) {
      const source = readText(rel);
      const hasNs = /useTranslations\("Pos"\)|getTranslations\("Pos"\)/.test(source);
      assert.ok(hasNs, `${rel} does not use Pos translations`);
      const keys = tCalls(source);
      assert.ok(keys.length > 0, `${rel} has no t("...") calls`);
      for (const key of keys) {
        assert.ok(Object.prototype.hasOwnProperty.call(en.Pos, key), `${rel} uses missing en Pos.${key}`);
        assert.ok(Object.prototype.hasOwnProperty.call(fr.Pos, key), `${rel} uses missing fr Pos.${key}`);
      }
    }

    // dynamic PosErrors lookups are exempt, but files must reference PosErrors namespace
    for (const rel of [PICKER, OPEN_FORM, CREATE_FORM]) {
      const source = readText(rel);
      assert.ok(/useTranslations\("PosErrors"\)/.test(source), `${rel} missing PosErrors translator`);
    }
  });
});
