/**
 * lib/__tests__/pos-gate-three-surfaces.test.cjs
 *
 * Source-level guards for POS visibility across business shell (organizer +
 * staff-only) and org workspace. No DB, no render, no network.
 */
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}
function readJson(rel) {
  return JSON.parse(readText(rel));
}

const HELPER = "lib/staff/pos-access-server.ts";
const BIZ_LAYOUT = "app/dashboard/businesses/[id]/layout.tsx";
const BIZ_POS_PAGE = "app/dashboard/businesses/[id]/pos/page.tsx";
const ORG_NAV = "app/dashboard/org/[id]/org-nav-items.ts";
const ORG_LAYOUT = "app/dashboard/org/[id]/layout.tsx";
const ORG_POS_PAGE = "app/dashboard/org/[id]/pos/page.tsx";
const ORG_SIDEBAR = "app/dashboard/org/[id]/OrgDashboardSidebar.tsx";

describe("POS gate across three surfaces", () => {
  test("pos-access-server has no assertCanManageBusiness and no second parameter, and contains staff_has_permission and the pos.view key", () => {
    const source = readText(HELPER);
    assert.ok(!source.includes("assertCanManageBusiness"), "helper still references assertCanManageBusiness");
    assert.ok(/export async function getPosAccess\(\s*businessId: string\s*,?\s*\)/.test(source), "getPosAccess must take only businessId");
    assert.ok(!/\bisOrganizerScope\b/.test(source), "helper still references isOrganizerScope");
    assert.ok(source.includes("staff_has_permission"), "helper does not call staff_has_permission");
    assert.ok(/["']pos\.view["']/.test(source), "helper does not ask for pos.view");
  });

  test("No page, layout or nav file contains the pos.view key or any business-type / capability check for POS", () => {
    const files = [BIZ_LAYOUT, BIZ_POS_PAGE, ORG_LAYOUT, ORG_POS_PAGE, ORG_NAV, ORG_SIDEBAR];
    for (const rel of files) {
      const source = readText(rel);
      assert.ok(!source.includes("pos.view"), `${rel} must not contain the pos.view key`);
      assert.ok(!/business_type[^\n]*\bPOS\b|\bPOS\b[^\n]*business_type/i.test(source), `${rel} contains a business-type POS check`);
      assert.ok(!/capabilit(?:y|ies)[^\n]*\bPOS\b|\bPOS\b[^\n]*capabilit(?:y|ies)/i.test(source), `${rel} contains a capability POS check`);
    }
  });

  test("Business layout adds posItems in BOTH branches. org-nav-items has the POS item behind the new boolean. The org pos page calls getPosAccess and gates with notFound()", () => {
    const layout = readText(BIZ_LAYOUT);
    // posItems computed once and included in both staff-only and organizer branches
    assert.ok(layout.includes("...posItems"), "business layout does not spread posItems");
    const staffBranch = layout.match(/isStaffOnly\s*\?\s*\[([\s\S]*?)\]\s*:\s*\[/);
    assert.ok(staffBranch, "could not locate staff-only branch");
    assert.ok(staffBranch[1].includes("...posItems"), "staff-only branch does not include posItems");
    const organizerBranch = layout.match(/:\s*\[\s*\{\s*label:\s*"Overview"[\s\S]*?\],/);
    assert.ok(organizerBranch, "could not locate organizer branch");
    assert.ok(organizerBranch[0].includes("...posItems"), "organizer branch does not include posItems");

    const nav = readText(ORG_NAV);
    assert.ok(/canViewPos\?:\s*boolean/.test(nav), "OrgNavOpts missing canViewPos boolean");
    assert.ok(/opts\.canViewPos/.test(nav), "org-nav-items does not gate POS on canViewPos");
    assert.ok(/label:\s*"POS",\s*href:\s*`\$\{base\}\/pos`,\s*icon:\s*"Store"/.test(nav), "org-nav-items missing POS item");

    const orgPage = readText(ORG_POS_PAGE);
    assert.ok(/import\s*\{\s*getPosAccess\s*\}\s*from\s*["']@\/lib\/staff\/pos-access-server["']/.test(orgPage), "org pos page does not import getPosAccess");
    assert.ok(/getPosAccess\(activeBusiness\.id\)/.test(orgPage), "org pos page does not call getPosAccess(activeBusiness.id)");
    assert.ok(/if\s*\(\s*!access\.canView\s*\)\s*return\s+notFound\(\)/.test(orgPage), "org pos page does not notFound() when canView is false");
  });

  test("Organizer.pos exists and is non-empty in both en.json and fr.json", () => {
    const en = readJson("messages/en.json");
    const fr = readJson("messages/fr.json");
    assert.equal(typeof en.Organizer?.pos, "string");
    assert.equal(typeof fr.Organizer?.pos, "string");
    assert.ok(en.Organizer.pos.trim().length > 0, "en Organizer.pos is empty");
    assert.ok(fr.Organizer.pos.trim().length > 0, "fr Organizer.pos is empty");
    assert.equal(en.Organizer.pos, "POS");
    assert.equal(fr.Organizer.pos, "POS");
  });

  test("every literal label pushed by hand in getFullOrgNavItems has a matching lowercased key in Organizer in both languages", () => {
    const nav = readText(ORG_NAV);
    const fnMatch = nav.match(/export function getFullOrgNavItems[\s\S]*$/);
    assert.ok(fnMatch, "could not find getFullOrgNavItems");
    const labels = [...fnMatch[0].matchAll(/label:\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(labels.length > 0, "no hand-pushed labels found in getFullOrgNavItems");
    const en = readJson("messages/en.json").Organizer;
    const fr = readJson("messages/fr.json").Organizer;
    for (const label of labels) {
      const key = label.toLowerCase();
      assert.equal(typeof en[key], "string", `en Organizer missing key for label ${label} (${key})`);
      assert.equal(typeof fr[key], "string", `fr Organizer missing key for label ${label} (${key})`);
      assert.ok(en[key].trim().length > 0, `en Organizer.${key} is empty`);
      assert.ok(fr[key].trim().length > 0, `fr Organizer.${key} is empty`);
    }
  });
});
