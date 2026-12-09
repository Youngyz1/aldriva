# Phase 8: Business Management ERP

---

## R3a city-only locations and fleet card copy (2026-12-09)

- Public rental location display uses only the first available vehicle, branch, or business city; it falls back to region/state, then country. The profile fallback shares the formatter, while booking lookup retains full branch addresses.
- Fleet card availability wording and short dates are localized EN/FR. Plate and availability information use separate rows with non-wrapping plate text and wrapping, high-contrast availability text. Booking/status logic is unchanged.
- Related tests and ESLint pass; targeted TypeScript passes. Browser review at the requested widths remains unverified.

## Rental photos, location, and lookup label (Part 3, 2026-12-09)

- Vehicle and category photos now persist optional per-photo label, description, and alt text within the migration 319 limits. Shared multi-photo editing prunes removed-photo details; vehicle saves synchronize the gallery, detail map, and legacy cover. Actions revalidate HTTPS, allowed hosts, uniqueness, count, details, and vehicle location.
- Public readers return ordered, deduplicated photo URLs (up to eight), details maps, and item → branch → business location fallback. Vehicle public selections omit plate, VIN, and mileage. Cards and booking previews display location; galleries use detail alt text and captions.
- Lookup passes through an optional vehicle label and skips a duplicated make prefix. EN/FR copy and 44px controls/focus styling are included.
- Focused tests pass (40/40), changed-file ESLint passes, and targeted TypeScript passes for 19 changed TS/TSX files. The public booking preview was checked at 320, 375, 768, 1024, and 1280px; EN/FR fit at 320px with no horizontal overflow. Dashboard editor visual review remains unverified without a signed-in preview. No SQL or migration files changed.

## Rental category photo uploader (Part 1, 2026-12-08)

- `CategoryFormDialog` now edits up to eight category photos through the shared media uploader; the first photo remains the legacy cover. An empty list preloads the old `photo_url` so editing does not lose it.
- Create/update actions enforce HTTPS, shared allowed hosts, uniqueness, and the eight-photo cap. Removal only removes a URL from the category list; it does not delete the stored object.
- Edit opens now initialize/reset all category fields from the selected row, and an empty name is blocked with a localized error.
- EN/FR strings and keyboard reorder controls are included. Public readers and menu/service forms remain out of scope. Focused tests pass (25/25), changed-file ESLint passes, and targeted TypeScript passes for changed TS/TSX files.

## Rental category shared photo gallery (Part 2, 2026-12-08)

- Added `components/shared/PhotoGallery.tsx` and replaced the local thumbnail viewer in `VehicleCategoryPreview`. Profile booking and website booking use the same component; website-theme classes remain scoped to the website preview.
- `listPublicRentalCategories` supplies ordered `photoUrls` to profile booking and the website rental config. The business-profile offerings loader also supplies `photoUrls` while keeping `imageUrl` on the legacy cover. The shared list builder puts the cover first, removes duplicates, caps at eight, and falls back to the cover when `photo_urls` is empty or missing.
- Control strings are localized in EN/FR. Focused tests pass (37/37), changed-file ESLint passes, and targeted TypeScript passes. Browser visual review remains unverified because the isolated browser could not reach the local server and the active Chrome session showed user input.

## Business public profile (Stage 1 of 4)

- Implemented the business-record hero image, alt text, and tags draft plus an EN/FR dashboard editor and shared public profile page.
- Migration 312 remains unapplied; the forward mirror is byte-identical and existing RLS policies were not changed.
- Changed-file ESLint and 26 focused tests pass. Full tsc --noEmit reports only the existing missing @bachs/sdk and @/public/logo-horizontal.png declarations, with no changed-file errors. Browser review was not run because localhost:3000 serves another worktree; the running server was left alone.
- **2026-12-07 polish follow-up:** gallery captions use the raw localized template; the dashboard no longer edits or sends hero alt text, and public hero alt text uses the business name. Offering action links align at card bottoms. Related tests pass (22/22), ESLint reports 0 errors, targeted TypeScript passes, and the EN/FR profile/editor key audit found no missing keys. No database changes.

## STATUS (verified 2026-10-20)

Branches are **built**; shifts, rosters, inventory, and cross-branch reporting are **not built**.

### Built
- `db/migration_132_business_type_and_branches.sql` + rollback — `businesses.business_type` and the `business_branches` table (1:N, branches belong to Business). (VERIFIED — file exists, header comments confirm.)
- `lib/actions/business-branches.ts`; dashboard `app/dashboard/businesses/[id]/branches/`. (VERIFIED — files exist.)
- Branch address surfaces on the public site via the website layer. (VERIFIED — `lib/website-v2`.)

### Partly built
- **Branch-level permissions/selector** are implicitly handled through the tenant `entity_members` model; there is no dedicated branch-scoped permission layer. (INFERRED — no branch-permission code found.)

### Not built (NOT FOUND — `db/`, `lib/`, `app/`)
- Staff **shifts / rosters** — no shift/roster migrations or UI (the only `workforce`/`stage` migrations are the AI workforce, unrelated). (VERIFIED — `ls db | grep shift|roster` empty.)
- **Inventory** movement tracking + low-stock alerts. (VERIFIED NOT FOUND — no inventory tables; the app has product stock fields only.)
- **Cross-branch / consolidated analytics** beyond the current per-org analytics stub. (VERIFIED — `app/dashboard/analytics/page.tsx` renders "Detailed charts are coming soon".)
- **Supplier management.** (VERIFIED NOT FOUND.)

### Overlap with courier/driver management (Phase 6 kitchen workstream)
- The kitchen/delivery workstream (migration 185, `docs/phases/phase-kitchen-delivery.md`) introduces `business_workers` with roles `cook`/`courier` and per-kitchen scoping. This is **staff-like** data but is delivery-operations, not Phase-8 ERP.
- **Owner to confirm:** whether courier/driver records should later be unified with Phase-8 staff rosters, or kept separate. (INFERRED — model decision, both are plausible.)

### Known bugs / risks
- Planned numbering (`migration_129_branches_and_inventory`) is **consumed** — actual 129 is website drafts. Assign at build time from the register. (VERIFIED.)

### Test coverage
- Branches covered indirectly by website/entity suites; no dedicated `business-management.test.cjs` (planned name). (VERIFIED NOT FOUND for that file.)

### Continue from here
1. Decide the courier/staff unification question above (owner).
2. Build shift scheduling + roster management (new migration from the register).
3. Build inventory tracking + low-stock alerts.
4. Build the consolidated cross-branch analytics dashboard (replacing the analytics stub).
5. Renumber via the register — do not use 129.

---

## ORIGINAL PLAN (kept below; superseded by the STATUS block above where they disagree)

## 1. Objective
Build the comprehensive operational business management suite for multi-branch organizations, staff scheduling, inventory alerts, supplier management, and centralized financial reporting.

## 2. Scope
- Multi-branch hierarchy (`business_branches`) linked to the tenant entity.
- Staff shift scheduling, role-based branch permissions, and activity logs.
- Low-stock alerts and inventory movement tracking.
- Consolidated multi-channel analytics (online sales, event revenue, service bookings).

## 3. Out of Scope
- Direct payroll processing / bank wires.
- External accounting software sync (deferred to Phase 14).

## 4. Existing Dependencies
- Canonical tenant entity `organizers.id`.
- RBAC model `entity_members` (`lib/entity-auth.ts`).
- Commerce and booking transaction records (Phases 5–7).

## 5. Tasks
- [ ] Task 8.1: Author `db/migration_129_branches_and_inventory.sql` (and rollback twin).
- [ ] Task 8.2: Build branch selector and branch-level permission guards.
- [ ] Task 8.3: Build staff scheduling and shift manager interface.
- [ ] Task 8.4: Build inventory tracking and low-stock alert dispatcher.
- [ ] Task 8.5: Build executive financial analytics dashboard.
- [ ] Task 8.6: Author automated tests in `lib/__tests__/business-management.test.cjs` and append to `package.json`.

## 6. Acceptance Criteria
- [ ] Multi-location businesses can partition inventory, staff, and bookings by branch.
- [ ] Consolidated analytics accurately aggregate revenue across all branches.
- [ ] All tests passing.

## 7. Current Status
**PLANNED**

## 8. Completed Work
- Entity membership RBAC foundations verified in Phase 0.

## 9. Remaining Work
- Tasks 8.1 through 8.6.

## 10. Known Issues
- None.

## 11. Verification Requirements
- `npm test` passes 100%.

## 12. Next Step
Execute after Phase 7 completion.
