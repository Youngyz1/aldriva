const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const source = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), "utf8");

test("photo details are pruned on removal and must stay within the saved list", async () => {
  const { pruneRentalPhotoDetails, validateRentalPhotoDetails } = await import("../rental-photo-details.mjs");
  const retained = "https://media.supabase.co/storage/v1/object/public/items/retained.jpg";
  const removed = "https://media.supabase.co/storage/v1/object/public/items/removed.jpg";
  const details = {
    [retained]: { label: "Front", alt: "Front view" },
    [removed]: { label: "Old photo" },
  };

  assert.deepEqual(pruneRentalPhotoDetails(details, [retained]), {
    [retained]: { label: "Front", alt: "Front view" },
  });
  assert.equal(validateRentalPhotoDetails({ [removed]: { label: "Old photo" } }, [retained]).error, "not_in_list");
  assert.equal(validateRentalPhotoDetails(details, [retained]).error, "not_in_list");
  assert.deepEqual(validateRentalPhotoDetails(pruneRentalPhotoDetails(details, [retained]), [retained]).details, {
    [retained]: { label: "Front", alt: "Front view" },
  });
});

test("public galleries put the cover first, dedupe, cap at eight and expose only bounded detail fields", async () => {
  const { buildPublicItemPhotoDetails, buildPublicItemPhotoUrls } = await import("../item-photo-gallery.mjs");
  const urls = Array.from({ length: 9 }, (_, index) =>
    `https://media.supabase.co/storage/v1/object/public/items/photo-${index}.jpg`,
  );
  const gallery = buildPublicItemPhotoUrls([urls[0], ...urls.slice(1)], urls[0]);

  assert.equal(gallery.length, 8);
  assert.equal(gallery[0], urls[0]);
  assert.equal(new Set(gallery).size, gallery.length);
  assert.deepEqual(buildPublicItemPhotoDetails({
    [urls[0]]: { label: "Cover", description: "Product detail", alt: "Cover view", owner_email: "private@example.test" },
    [urls[8]]: { label: "Outside the gallery" },
  }, gallery), {
    [urls[0]]: { label: "Cover", description: "Product detail", alt: "Cover view" },
  });
});

test("saving service and menu galleries synchronizes their cover to the first URL", () => {
  const services = source("lib/actions/services.ts");
  const menus = source("lib/actions/menus.ts");
  assert.match(services, /image_url: sanitizedImage/);
  assert.match(services, /updates\.image_url = photoLocation\.urls\[0\] \?\? null/);
  assert.match(menus, /const sanitizedImage = photoList\.urls\[0\] \?\? null/);
  assert.match(menus, /image_url: sanitizedImage/);
  assert.match(menus, /updates\.image_url = photoList\.urls\[0\] \?\? null/);
  assert.match(services, /photoLocation\.urls\[1\] \?\? null/);
});

test("service location uses city-only rental fallback order and readers omit private location fields", async () => {
  const { resolveRentalVehicleLocation } = await import("../rental-public-vehicles.mjs");
  assert.equal(resolveRentalVehicleLocation(
    { city: "Service City", address_line: "private street", location_label: "private label", latitude: 1, longitude: 2 },
    { city: "Branch City" },
    { city: "Business City" },
  ), "Service City");
  assert.equal(resolveRentalVehicleLocation({ city: null }, { city: "Branch City" }, { city: "Business City" }), "Branch City");
  assert.equal(resolveRentalVehicleLocation(null, null, { city: "Business City" }), "Business City");

  const offerings = source("lib/business-profile-offerings.ts");
  const catalog = source("lib/services-public-data.ts");
  const embeds = source("lib/website-embeds.ts");
  for (const reader of [offerings, catalog, embeds]) {
    assert.match(reader, /buildPublicItemPhotoDetails\(/);
    assert.doesNotMatch(reader, /\b(?:location_label|address_line|latitude|longitude)\s*:/);
  }
  assert.match(catalog, /location: resolveRentalVehicleLocation\(row, mainBranch, locationContext\?\.businessLocation/);
  assert.match(offerings, /location: resolveRentalVehicleLocation\(row, mainBranch, options\.businessLocation/);
  assert.match(embeds, /location: resolveRentalVehicleLocation\(item, mainBranch, business/);
});

test("product details validation checks the same eight-photo images list the action saves", () => {
  const migration = source("db/migration_319_item_photo_details_location_booking_lookup.sql");
  const productAction = source("lib/actions/products.ts");
  assert.match(migration, /item_photo_details_valid\(\s*photo_details,\s*COALESCE\(images, ARRAY\[\]::text\[\]\)/);
  assert.match(productAction, /validateItemPhotoList\(input\.images \?\? \[\]\)/);
  assert.match(productAction, /images,\s*photo_details: photoDetails\.details/);
  assert.match(productAction, /\.select\("images, photo_details"\)/);
});

test("photo and location validation errors have clear EN and FR messages", () => {
  const errorMapper = source("lib/item-media-errors.ts");
  assert.match(errorMapper, /photo_list_too_many/);
  assert.match(errorMapper, /photo_details_not_in_list/);
  assert.match(errorMapper, /coordinates_incomplete/);
  for (const locale of ["en", "fr"]) {
    const messages = JSON.parse(source(`messages/${locale}.json`)).ItemMedia;
    for (const key of ["photoListTooMany", "photoDetailsNotInList", "locationInvalid", "countryInvalid", "coordinatesIncomplete", "galleryTitle", "photoCounterLabel", "previousGalleryPhoto", "nextGalleryPhoto", "serviceLocationLabel"]) {
      assert.ok(messages[key], `${locale} ItemMedia.${key}`);
    }
  }
});

test("BusinessProfilePage passes no function props to BusinessProfileOfferingsSection", () => {
  const ts = require("typescript");
  const filename = "components/businesses/BusinessProfilePage.tsx";
  const parsed = ts.createSourceFile(filename, source(filename), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const initializers = new Map();
  const callableNames = new Set();
  const violations = [];

  const indexDeclarations = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) callableNames.add(node.name.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      initializers.set(node.name.text, node.initializer);
      if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) callableNames.add(node.name.text);
    }
    ts.forEachChild(node, indexDeclarations);
  };
  indexDeclarations(parsed);

  const containsCallable = (node, visited = new Set()) => {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return true;
    if (ts.isIdentifier(node)) {
      if (callableNames.has(node.text)) return true;
      const initializer = initializers.get(node.text);
      const couldContainCallback = initializer && (
        ts.isObjectLiteralExpression(initializer) ||
        ts.isArrayLiteralExpression(initializer) ||
        ts.isParenthesizedExpression(initializer)
      );
      if (couldContainCallback && !visited.has(node.text)) {
        const nextVisited = new Set(visited);
        nextVisited.add(node.text);
        if (containsCallable(initializer, nextVisited)) return true;
      }
    }
    let found = false;
    ts.forEachChild(node, (child) => {
      if (!found && containsCallable(child, visited)) found = true;
    });
    return found;
  };

  const inspect = (node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        ts.isIdentifier(node.tagName) && node.tagName.text === "BusinessProfileOfferingsSection") {
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute) || !attribute.initializer) continue;
        const expression = ts.isJsxExpression(attribute.initializer)
          ? attribute.initializer.expression
          : attribute.initializer;
        if (expression && containsCallable(expression)) violations.push(attribute.name.getText(parsed));
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(parsed);

  assert.deepEqual(violations, []);
});

test("BusinessProfilePage reads the gallery label without formatting its placeholder", () => {
  const page = source("components/businesses/BusinessProfilePage.tsx");
  assert.match(page, /galleryLabel:\s*t\.raw\("offerings\.galleryLabel"\)\s+as\s+string/);
});
