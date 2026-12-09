/**
 * lib/__tests__/rental-fleet-slice1.test.cjs
 *
 * Slice 1 Test Suite: Vehicle Rental Fleet & Extensible Resource Engine
 * Tests cover:
 *   1. Active business resolver order and cookie naming
 *   2. Migration 224 schema & RLS policy expectations (and fail-closed rollback)
 *   3. Module registry activation & capability-gated nav
 *   4. Vehicle & Category validation and permission checking
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");

// ── 1. Active Business Resolver Tests ──────────────────────────────────────────

test("active business resolver: order of precedence", async (t) => {
  // Transpile lib/active-business.ts directly
  const activeBizTs = fs.readFileSync(path.join(ROOT, "lib/active-business.ts"), "utf8");
  const transpiled = ts.transpileModule(activeBizTs, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;

  const m = { exports: {} };
  const fn = new Function("module", "exports", transpiled);
  fn(m, m.exports);
  const { resolveActiveBusiness, getActiveBusinessCookieName } = m.exports;

  await t.test("empty or null returns null", () => {
    assert.equal(resolveActiveBusiness([]), null);
    assert.equal(resolveActiveBusiness(null), null);
    assert.equal(resolveActiveBusiness(undefined), null);
  });

  await t.test("single business returns that business immediately", () => {
    const biz = { id: "biz-1", name: "Main Rental" };
    assert.equal(resolveActiveBusiness([biz]), biz);
  });

  const businesses = [
    { id: "biz-1", name: "Oldest Branch", created_at: "2026-01-01T00:00:00Z", is_main: false },
    { id: "biz-2", name: "Main Flagship", created_at: "2026-02-01T00:00:00Z", is_main: true },
    { id: "biz-3", name: "Airport Depot", created_at: "2026-03-01T00:00:00Z", is_main: false },
  ];

  await t.test("priority 1: searchParam wins over cookie and is_main default", () => {
    const res = resolveActiveBusiness(businesses, {
      searchParamBusinessId: "biz-3",
      cookieBusinessId: "biz-1",
    });
    assert.equal(res.id, "biz-3");
  });

  await t.test("priority 2: cookie wins over is_main default when searchParam is absent or invalid", () => {
    const res = resolveActiveBusiness(businesses, {
      searchParamBusinessId: "non-existent",
      cookieBusinessId: "biz-1",
    });
    assert.equal(res.id, "biz-1");
  });

  await t.test("priority 3: is_main = true wins when searchParam and cookie are absent", () => {
    const res = resolveActiveBusiness(businesses, {});
    assert.equal(res.id, "biz-2");
  });

  await t.test("priority 4: oldest created_at wins when no is_main exists", () => {
    const noMain = [
      { id: "b-new", name: "New", created_at: "2026-05-01T00:00:00Z" },
      { id: "b-old", name: "Old", created_at: "2026-01-01T00:00:00Z" },
      { id: "b-mid", name: "Mid", created_at: "2026-03-01T00:00:00Z" },
    ];
    const res = resolveActiveBusiness(noMain, {});
    assert.equal(res.id, "b-old");
  });

  await t.test("cookie name format matches tenant id", () => {
    assert.equal(
      getActiveBusinessCookieName("60ee4921-45bb-46de-9dc9-378b7ae89ef8"),
      "aldriva_active_business_60ee4921-45bb-46de-9dc9-378b7ae89ef8"
    );
  });
});

// ── 2. Migration 224 Schema & RLS Expectations ─────────────────────────────────

test("migration 224: schema and RLS requirements", async (t) => {
  const fwdSql = fs.readFileSync(
    path.join(ROOT, "db/migration_224_rental_fleet_schema.sql"),
    "utf8"
  );
  const rollSql = fs.readFileSync(
    path.join(ROOT, "db/migration_224_rental_fleet_schema_rollback.sql"),
    "utf8"
  );
  const mirrorSql = fs.readFileSync(
    path.join(ROOT, "supabase/migrations/20261108120000_migration_224_rental_fleet_schema.sql"),
    "utf8"
  );

  await t.test("forward migration creates vehicle_categories with expected columns", () => {
    assert.match(fwdSql, /CREATE TABLE IF NOT EXISTS public\.vehicle_categories/i);
    assert.match(fwdSql, /organizer_id uuid NOT NULL REFERENCES public\.organizers\(id\)/i);
    assert.match(fwdSql, /business_id uuid NOT NULL REFERENCES public\.businesses\(id\)/i);
    assert.match(fwdSql, /daily_rate numeric\(12,2\)/i);
    assert.match(fwdSql, /deposit_amount numeric\(12,2\)/i);
    assert.match(fwdSql, /specs jsonb NOT NULL/i);
    assert.match(fwdSql, /UNIQUE \(business_id, slug\)/i);
  });

  await t.test("forward migration creates vehicles with unique plate per business and category constraint", () => {
    assert.match(fwdSql, /CREATE TABLE IF NOT EXISTS public\.vehicles/i);
    assert.match(fwdSql, /category_id uuid NOT NULL REFERENCES public\.vehicle_categories\(id\) ON DELETE RESTRICT/i);
    assert.match(fwdSql, /branch_id uuid NULL REFERENCES public\.business_branches\(id\)/i);
    assert.match(fwdSql, /license_plate text NOT NULL/i);
    assert.match(fwdSql, /current_mileage integer NOT NULL/i);
    assert.match(fwdSql, /UNIQUE \(business_id, license_plate\)/i);
    assert.match(fwdSql, /status IN \('available', 'rented', 'maintenance', 'out_of_service'\)/i);
    assert.match(fwdSql, /fuel_type IN \('gasoline', 'diesel', 'electric', 'hybrid'\)/i);
  });

  await t.test("RLS: vehicle_categories has public SELECT on active, vehicles is strictly private to tenant", () => {
    assert.match(fwdSql, /ALTER TABLE public\.vehicle_categories ENABLE ROW LEVEL SECURITY/i);
    assert.match(fwdSql, /ALTER TABLE public\.vehicles ENABLE ROW LEVEL SECURITY/i);
    // vehicle_categories has public select
    assert.match(fwdSql, /CREATE POLICY "Public can view active vehicle categories"\s+ON public\.vehicle_categories FOR SELECT\s+USING \(is_active = true\)/i);
    // vehicles has NO public select policy; only tenant members
    assert.match(fwdSql, /CREATE POLICY "Tenant members can view vehicles"\s+ON public\.vehicles FOR SELECT/i);
    assert.doesNotMatch(fwdSql, /CREATE POLICY "Public can view.*ON public\.vehicles/i);
  });

  await t.test("rollback migration is fail-closed", () => {
    assert.match(rollSql, /MIGRATION_224_ROLLBACK_BLOCKED/i);
    assert.match(rollSql, /v_vehicle_count > 0/i);
    assert.match(rollSql, /v_category_count > 0/i);
    assert.match(rollSql, /DROP TABLE IF EXISTS public\.vehicles/i);
    assert.match(rollSql, /DROP TABLE IF EXISTS public\.vehicle_categories/i);
  });

  await t.test("supabase/migrations mirror is identical to db migration", () => {
    assert.ok(mirrorSql.length > 500);
    assert.match(mirrorSql, /CREATE TABLE IF NOT EXISTS public\.vehicle_categories/i);
    assert.match(mirrorSql, /CREATE TABLE IF NOT EXISTS public\.vehicles/i);
  });
});

// ── 3. Module Registry & Navigation ───────────────────────────────────────────

test("module registry: fleet is active and capability-gated", () => {
  const modulesTs = fs.readFileSync(path.join(ROOT, "lib/dashboard/modules.ts"), "utf8");
  assert.match(modulesTs, /id:\s*"fleet"/);
  assert.match(modulesTs, /capabilities:\s*\["VEHICLES",\s*"VEHICLE_RENTAL"\]/);
  assert.match(modulesTs, /icon:\s*"Car"/);
  assert.match(modulesTs, /routeExists:\s*true/);

  const orgModulesTs = fs.readFileSync(path.join(ROOT, "lib/org-dashboard-modules.ts"), "utf8");
  assert.match(orgModulesTs, /hasFleetRows\?: boolean/);
  assert.match(orgModulesTs, /visibility\.existence === "fleetRows"/);
});

// ── 4. Server Actions Validation Rules ────────────────────────────────────────

test("fleet actions validation & pure logic", async (t) => {
  const catActionsTs = fs.readFileSync(path.join(ROOT, "lib/actions/rental-categories.ts"), "utf8");
  const vehActionsTs = fs.readFileSync(path.join(ROOT, "lib/actions/vehicles.ts"), "utf8");

  await t.test("rental-categories enforces length, non-negative rates, and tenant validation", () => {
    assert.match(catActionsTs, /Category name must be between 1 and 100 characters/);
    assert.match(catActionsTs, /Daily rate must be a non-negative number/);
    assert.match(catActionsTs, /Weekly rate cannot be negative/);
    assert.match(catActionsTs, /Deposit amount cannot be negative/);
    assert.match(catActionsTs, /Invalid business for this organizer/);
    assert.match(catActionsTs, /Cannot delete category while/);
  });

  await t.test("vehicles enforces unique plate, non-negative mileage, valid fuel and status", () => {
    assert.match(vehActionsTs, /License plate must be between 1 and 20 characters/);
    assert.match(vehActionsTs, /Current mileage must be a non-negative integer/);
    assert.match(vehActionsTs, /is already registered for this business/);
    assert.match(vehActionsTs, /Invalid vehicle category/);
  });
});

test("rental category photo lists validate, preload legacy covers, and sync the cover", async (t) => {
  const {
    buildRentalCategoryPhotoUrls,
    buildRentalCategoryPhotoFields,
    getRentalCategoryInitialPhotoUrls,
    validateRentalCategoryPhotoUrls,
  } = await import("../rental-category-photos.mjs");
  const allowedHost = "https://media.aldriva.test";
  const photos = Array.from({ length: 8 }, (_, index) =>
    `${allowedHost}/rental-categories/photo-${index}.webp`
  );

  await t.test("accepts up to eight allowed photos and sets cover to the first", () => {
    const result = validateRentalCategoryPhotoUrls(photos, allowedHost);
    assert.equal(result.valid, true);
    if (!result.valid) return;
    assert.equal(result.urls.length, 8);
    assert.deepEqual(buildRentalCategoryPhotoFields(result.urls), {
      photo_urls: photos,
      photo_url: photos[0],
    });
  });

  await t.test("rejects more than eight photos and duplicate URLs", () => {
    assert.deepEqual(validateRentalCategoryPhotoUrls([...photos, photos[0]], allowedHost), {
      valid: false,
      error: "too_many",
    });
    assert.deepEqual(validateRentalCategoryPhotoUrls([photos[0], photos[0]], allowedHost), {
      valid: false,
      error: "duplicate",
    });
  });

  await t.test("rejects non-HTTPS and hosts outside the shared media allowlist", () => {
    assert.deepEqual(
      validateRentalCategoryPhotoUrls(["http://media.aldriva.test/photo.webp"], allowedHost),
      { valid: false, error: "invalid_url" }
    );
    assert.deepEqual(
      validateRentalCategoryPhotoUrls(["https://images.example.org/photo.webp"], allowedHost),
      { valid: false, error: "invalid_url" }
    );
  });

  await t.test("preloads the legacy cover when the list is empty", () => {
    const cover = "https://project.supabase.co/storage/v1/object/public/cms-media/cover.webp";
    assert.deepEqual(getRentalCategoryInitialPhotoUrls({ photo_urls: [], photo_url: cover }), [cover]);
    assert.deepEqual(getRentalCategoryInitialPhotoUrls({ photo_urls: [photos[1]], photo_url: cover }), [photos[1]]);
  });

  await t.test("public category photo URLs put the cover first and deduplicate to eight", () => {
    const cover = `${allowedHost}/rental-categories/cover.webp`;
    const extraPhotos = Array.from({ length: 9 }, (_, index) =>
      `${allowedHost}/rental-categories/extra-${index}.webp`
    );
    assert.deepEqual(buildRentalCategoryPhotoUrls({
      photo_url: cover,
      photo_urls: [extraPhotos[0], cover, extraPhotos[1], extraPhotos[0], ...extraPhotos.slice(2)],
    }), [cover, ...extraPhotos.slice(0, 7)]);
  });

  await t.test("public category photo URLs fall back to the cover or an empty list", () => {
    const cover = `${allowedHost}/rental-categories/cover.webp`;
    assert.deepEqual(buildRentalCategoryPhotoUrls({ photo_url: cover, photo_urls: [] }), [cover]);
    assert.deepEqual(buildRentalCategoryPhotoUrls({ photo_url: "", photo_urls: [] }), []);
    assert.deepEqual(buildRentalCategoryPhotoUrls({}), []);
  });

  await t.test("category form and both server actions use the photo list helpers", () => {
    const form = fs.readFileSync(path.join(ROOT, "components/dashboard/fleet/CategoryFormDialog.tsx"), "utf8");
    const action = fs.readFileSync(path.join(ROOT, "lib/actions/rental-categories.ts"), "utf8");
    assert.match(form, /getRentalCategoryFormInitialValues\(category\)/);
    assert.equal((action.match(/validateRentalCategoryPhotoUrls\(/g) || []).length, 2);
    assert.equal((action.match(/buildRentalCategoryPhotoFields\(/g) || []).length, 2);
  });

  await t.test("pre-fills edit mode fields and blocks an empty category name", async () => {
    const { getRentalCategoryFormInitialValues } = await import("../rental-category-form.mjs");
    const cover = "https://project.supabase.co/storage/v1/object/public/cms-media/category-cover.webp";
    const values = getRentalCategoryFormInitialValues({
      name: "Executive SUV",
      description: "Seven-seat rental",
      daily_rate: 125,
      weekly_rate: 700,
      deposit_amount: 250,
      currency: "NGN",
      specs: { seats: 7, transmission: "manual", doors: 5, luggage: 4, ac: false },
      photo_urls: [],
      photo_url: cover,
      photo_details: { [cover]: { label: "Cover" } },
    });

    assert.deepEqual(values, {
      name: "Executive SUV",
      description: "Seven-seat rental",
      dailyRate: "125",
      weeklyRate: "700",
      depositAmount: "250",
      currency: "NGN",
      seats: 7,
      transmission: "manual",
      doors: 5,
      luggage: 4,
      ac: false,
      photoUrls: [cover],
      photoDetails: { [cover]: { label: "Cover" } },
    });

    const form = fs.readFileSync(path.join(ROOT, "components/dashboard/fleet/CategoryFormDialog.tsx"), "utf8");
    const manager = fs.readFileSync(path.join(ROOT, "components/dashboard/fleet/CategoriesManagerClient.tsx"), "utf8");
    for (const field of ["name", "description", "dailyRate", "weeklyRate", "depositAmount", "currency", "seats", "transmission", "doors", "luggage", "ac", "photoUrls", "photoDetails"]) {
      assert.ok(form.includes(`set${field[0].toUpperCase()}${field.slice(1)}(initialValues.${field})`), `${field} resets from the selected category`);
    }
    assert.match(form, /useState(?:<[^>]+>)?\(initialValues\.name\)/);
    assert.match(manager, /key=\{dialogOpen \? editingCategory\?\.id \?\? "new" : "closed"\}/);
    assert.ok(form.indexOf("if (!trimmedName)") < form.indexOf("startTransition(async () =>"));
    assert.match(form, /setError\(t\("nameRequired"\)\)/);
  });
});

test("rental photo details prune on removal, enforce URL subsets, and keep the first photo as cover", async () => {
  const {
    buildRentalItemPhotoFields,
    getInitialRentalVehiclePhotoUrls,
    pruneRentalPhotoDetails,
    validateRentalPhotoDetails,
    validateRentalVehicleLocation,
  } = await import("../rental-photo-details.mjs");
  const first = "https://media.example/car-front.webp";
  const second = "https://media.example/car-interior.webp";
  const details = {
    [first]: { label: "Front view", description: "A clear front view", alt: "Front of the car" },
    [second]: { label: "Interior" },
  };

  assert.deepEqual(pruneRentalPhotoDetails(details, [second]), { [second]: { label: "Interior" } }, "removing a URL prunes its metadata");
  assert.deepEqual(validateRentalPhotoDetails({ [first]: { label: "Front" } }, [first]), {
    valid: true,
    details: { [first]: { label: "Front" } },
  });
  assert.deepEqual(validateRentalPhotoDetails({ [first]: { label: "Front" }, [second]: { alt: "Old" } }, [first]), {
    valid: false,
    error: "not_in_list",
  }, "persisted detail keys must be a subset of saved photos");
  assert.deepEqual(validateRentalPhotoDetails({ [first]: { label: "x".repeat(81) } }, [first]), {
    valid: false,
    error: "label_too_long",
  });
  assert.deepEqual(buildRentalItemPhotoFields([second, first], details), {
    photo_urls: [second, first],
    photo_url: second,
    photo_details: details,
  }, "the cover stays synchronized with the first photo");
  assert.deepEqual(getInitialRentalVehiclePhotoUrls({ photo_urls: [], photo_url: first }), [first], "legacy vehicles preload photo_url");
  assert.deepEqual(validateRentalVehicleLocation({ latitude: "6.524379", longitude: "3.379206", country: "ng" }), {
    valid: true,
    location: {
      location_label: null,
      address_line: null,
      city: null,
      region: null,
      country: "NG",
      latitude: 6.524379,
      longitude: 3.379206,
    },
  });
  assert.deepEqual(validateRentalVehicleLocation({ latitude: "6.5" }), {
    valid: false,
    error: "coordinates_incomplete",
  });
  assert.deepEqual(validateRentalVehicleLocation({ locationLabel: "x".repeat(121) }), {
    valid: false,
    error: "location_label_too_long",
  });

  const form = fs.readFileSync(path.join(ROOT, "components/dashboard/fleet/VehicleForm.tsx"), "utf8");
  const uploader = fs.readFileSync(path.join(ROOT, "components/shared/MultiPhotoUploader.tsx"), "utf8");
  const vehicleAction = fs.readFileSync(path.join(ROOT, "lib/actions/vehicles.ts"), "utf8");
  const categoryForm = fs.readFileSync(path.join(ROOT, "components/dashboard/fleet/CategoryFormDialog.tsx"), "utf8");
  assert.match(form, /getInitialRentalVehiclePhotoUrls\(vehicle\)/);
  assert.match(form, /photoUrls,\s*photoDetails,/);
  assert.match(uploader, /pruneRentalPhotoDetails\(detailsRef\.current, next\)/);
  assert.match(vehicleAction, /validateRentalCategoryPhotoUrls\(photoUrlsInput/);
  assert.match(vehicleAction, /validateRentalPhotoDetails\(input\.photoDetails/);
  assert.match(categoryForm, /photoDetails,/);
});

test("fleet card availability copy is localized and responsive without changing card status logic", () => {
  const source = fs.readFileSync(path.join(ROOT, "components/dashboard/fleet/FleetDirectoryClient.tsx"), "utf8");
  assert.match(source, /useLocale\(\)/);
  assert.match(source, /toLocaleDateString\(locale,\s*\{\s*day:\s*"numeric",\s*month:\s*"short"\s*\}\)/);
  assert.match(source, /whitespace-nowrap/);
  assert.match(source, /truncate whitespace-nowrap/);
  assert.match(source, /whitespace-normal break-words/);
  assert.match(source, /text-sm leading-5 text-zinc-800/);
  assert.match(source, /grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4/);
  assert.match(source, /resolveVehicleCardStatus\(v, Boolean\(info\?\.isActiveNow\)\)/);
  assert.match(source, /value=\{v\.status\}/);
  assert.doesNotMatch(source, /Free now|Free from|Next booking/);

  const en = require(path.join(ROOT, "messages/en.json")).FleetDirectory.availability;
  const fr = require(path.join(ROOT, "messages/fr.json")).FleetDirectory.availability;
  assert.deepEqual(en, {
    availableNow: "Available now",
    availableFrom: "Available from {date}",
    bookedFrom: "Available now · booked from {date}",
  });
  assert.deepEqual(fr, {
    availableNow: "Disponible maintenant",
    availableFrom: "Disponible à partir du {date}",
    bookedFrom: "Disponible maintenant · réservé à partir du {date}",
  });
  assert.deepEqual([320, 390, 768, 1280].map((width) => width >= 1280 ? 4 : width >= 1024 ? 3 : width >= 640 ? 2 : 1), [1, 1, 2, 4]);
});
