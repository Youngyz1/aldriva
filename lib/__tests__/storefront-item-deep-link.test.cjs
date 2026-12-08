const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../..");

test("?item resolves only its matching menu dish and ignores an invalid id", async () => {
  const { resolveMenuItemDeepLink } = await import("../menu-item-deep-link.mjs");
  const items = [
    { id: "dish-1", name: "Jollof rice", optionGroups: [{ id: "extras" }] },
    { id: "dish-2", name: "Egusi soup", optionGroups: [{ id: "sides" }] },
  ];
  assert.equal(resolveMenuItemDeepLink("dish-2", items), items[1]);
  assert.equal(resolveMenuItemDeepLink("missing-dish", items), null);

  const browse = fs.readFileSync(path.join(ROOT, "components/site/blocks/StorefrontBrowse.tsx"), "utf8");
  assert.match(browse, /setSelectedId\(item\.id\)/);
  assert.match(browse, /setActiveGroup\(itemGroup\.id\)/);
  assert.match(browse, /data-menu-item-id=\{item\.id\}/);
  assert.match(browse, /target\?\.scrollIntoView\(\{ behavior: "smooth", block: "center" \}\)/);
  assert.match(browse, /else if \(itemId\)[\s\S]*?setSelectedId\(null\)/);
  assert.match(browse, /optionGroups=\{selected\.optionGroups\}/);
  assert.match(browse, /ItemDetailSheet/);
});
