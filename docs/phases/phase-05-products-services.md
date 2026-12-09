# Phase 5: Products, Services & Menus

## 2026-12-09 — R4b/R4c business profile catalog search

- Added independent service, product, and menu filters to the business profile. Filtering uses active offerings and category/city display fields before the 48-item cap and 24-item pagination. Service cities use service → active main branch → business fallback before region/country formatting.
- Added native GET forms with preserved sibling and rental query params, section anchors, EN/FR labels, result counts, empty states, and previous/next links. Public profile location/directions show a city-only display string.
- Focused loader/UI tests (25/25), changed-file ESLint, and `git diff --check` pass. Full TypeScript reports three errors in untouched fundraiser/POS files and none in changed files. `normalizeRentalSearchText` and rental pagination links were not present in the staging checkout; catalog matching reuses the existing storefront normalizer and rental pagination anchoring remains unavailable.

---

## 2026-12-09 — R3b/R3c shared photo details and service locations

- Reused `MultiPhotoUploader` for service, menu-item, and existing product eight-photo editing. Save actions validate safe HTTPS URLs, host rules, no duplicates, eight-photo maximum, and detail-map limits/subset; removed photos lose their details. Service/menu covers synchronize to the first saved URL, while the service hero column follows the second gallery URL.
- The product editor's eight-photo list is `products.images`. Its existing `cover_image_url` remains the separate digital-product cover; migration 319's validator also allows detail keys from `images`, `preview_images`, or that cover column.
- Service location fields use migration 317/319 database bounds and shared location validation. Public services show only the rental formatter's service → active main branch → business location string; street address, label, and coordinates remain private.
- Public readers now return safe cover-first, deduplicated `photoUrls` (maximum eight) and detail maps. Profile cards and public service/menu/product detail views use shared `PhotoGallery`; the menu profile action retains `?item={id}`.
- User reports migrations 317 and 319 applied. No SQL/migration edits were made. Five focused test files, changed-file ESLint, and targeted TypeScript pass. Browser review remains unverified because localhost socket access was denied.

## 2026-12-08 — Multi-photo foundation draft

- Drafted migration 317 to add `menu_items.image_urls` and `services.image_urls` beside the existing `image_url` cover fields. Product lists already exist and remain out of scope. The migration also adds `vehicle_categories.photo_urls`; individual vehicles, service categories, service tiers, and menu options remain out of scope because they are staff-only or subordinate catalog choices without an independent gallery requirement.
- A shared validator caps each list at eight unique, trimmed HTTPS URLs with no whitespace and a 2048-character limit. Only valid legacy covers are backfilled; invalid/non-HTTPS covers leave the list empty, and list readers must fall back to the legacy cover. Dashboard writers must write the list and set the cover to its first photo; service `hero_image_url` remains unchanged.
- Forward SQL, fail-closed rollback, and byte-identical Supabase mirror are drafts in this workstream; no SQL was changed for the rental gallery task. Rental booking readers now expose category `photoUrls` as documented in Phase 8 Part 2. Menu/service readers and forms remain cover-only and unchanged, and the existing product detail gallery was not modified.

## STATUS (verified 2026-10-20)

Service/menu core is **built**; the **menu options & promotions workstream** is built on a branch and awaiting application/QA; multi-currency is a known gap.

### Built
- `db/migration_136_services_and_menus.sql` + rollback: tables `services`, `service_tiers`, `menu_sections`, `menu_items` with RLS, indexes, bounds, and the `check_menu_item_organizer_match` trigger. (VERIFIED — file exists; applied live 2026-09-24 per §7.)
- Server actions `lib/actions/services.ts`, `lib/actions/menus.ts`; dashboard `app/dashboard/org/[id]/services/`, `services/[serviceId]/`, `menu/`; public `services_embed` / `menu_embed` blocks. (VERIFIED — paths exist; §8.)
- **Menu options & promotions workstream** (Phases 0–4 of that workstream): migrations **182** (`menu_option_groups`/`menu_options`/`menu_item_option_groups`), **183** (`upgrade_menu_item_option_groups` RPC + cleanup), **184** (`menu promotions`). Code: `lib/actions/menu-option-groups.ts`, `lib/actions/promotions.ts`, `lib/menu-promotions.ts`, `components/dashboard/menu/PromotionsManager.tsx`, `app/dashboard/org/[id]/promotions/page.tsx`. Tests registered: `phase0-menu-options-regressions.test.cjs`, `menu-promotions.test.cjs`. (VERIFIED — files exist 2026-10-20.)
- Test suite `lib/__tests__/services-and-menus.test.cjs` registered in `package.json`. (VERIFIED)

### Partly built
- **Menu options & promotions are unverified in a running app.** Per `docs/phase-4-report.md` and `docs/CURRENT-STATE.md`: the new order snapshot fields (`group_name`, `group_kind`, `qty`, promotion) are not confirmed in a live app, 375px visual QA is not done, and a production data inventory is not done. (VERIFIED as unverified.)
- **Migration application state:** 182 and 183 applied on staging; **184 approved but NOT applied**. (VERIFIED — task owner statement + `docs/CURRENT-STATE.md`; no DB op run by this doc pass.)
- Browser/visual QA and live RLS/trigger testing as a non-admin user. (VERIFIED as unverified — §9.)

### Not built
- **Multi-currency** for services — prices are hardcoded USD. (VERIFIED — `components/site/blocks/BlockRenderer.tsx:2082` `TODO: multi-currency not in Phase 5`; also dashboard `services/page.tsx`.)
- QR generation for menus — intentionally out of scope; menu is published as a Menu block on the site. (VERIFIED — §10.)
- No `service_categories` table (intentionally omitted). (VERIFIED — §7 note.)

### Known bugs / risks
- Migration **182 has no rollback twin** (`ls db/migration_182*` shows only the forward file) — the "rollback twin" is missing even though Phase-1/2 notes describe one. (VERIFIED 2026-10-20.)
- Public embed queries historically lacked a `LIMIT` (menu items) — flagged in `docs/audit-menu-options-promotions.md`; remediation tracked in that workstream. (VERIFIED — audit doc.)

### Test coverage
- `lib/__tests__/services-and-menus.test.cjs` (26 checks, registered). (VERIFIED — registered in `package.json`.)
- Menu options/promotions: `phase0-menu-options-regressions.test.cjs`, `menu-promotions.test.cjs` (registered). (VERIFIED)

### Continue from here
1. Owner applies migration **184** on staging, then runs `db/tests/migration_184_checks.sql`. (Owner action.)
2. Verify order snapshot fields in the running app; do 375px visual QA; take a production data inventory. (Both pending per §"Partly built".)
3. Author the missing migration-182 rollback twin (or accept forward-only). (Open — `docs/HANDOFF.md` §7.)
4. Multi-currency: resolve the hardcoded-USD TODO when the owner prioritises it.

### PLANNED — Table & Menu QR Codes (owner-decided, not built)
A **menu QR per business** and a **QR per table**, printed and pointing at a stable short redirect (`/q/<code>`). The menu QR is a thin front door to the Phase-5 menu catalogue; the per-business **ordering mode** (menu only / order now-pay-later [DEFAULT] / pay online first) decides what the code opens. **Nothing exists today** (VERIFIED NOT FOUND — no table/menu QR, no `/q/` route). Full spec, anti-fake-table design, and the Phase-12 domain link: **`docs/phases/phase-table-menu-qr-codes.md`**. Reuse the events QR pattern/library (`docs/technical/events/qr-system.md`, `components/cards/ExpandableQr.tsx`, `qrcode` dependency).

---

## ORIGINAL PLAN (kept below; superseded by the STATUS block above where they disagree)

## 1. Objective
Expand the business catalog beyond digital marketplace goods to support physical products, bookable services, and structured restaurant/hospitality digital menus.

## 2. Scope
- Database models for `services`, `service_tiers`, `menu_sections`, and `menu_items`.
- Service catalog management in the tenant dashboard (`/dashboard/org/[id]/services`).
- Restaurant/cafe digital menu builder (`/dashboard/org/[id]/menu`) with dietary tags, allergens, and price modifiers.
- Public service and menu components for business websites (`ServiceCard`, `MenuGrid`).

## 3. Out of Scope
- Real-time booking slots and calendar assignment (deferred to Phase 7).
- POS inventory sync (deferred to Phase 11).

## 4. Existing Dependencies
- Canonical tenant entity `organizers.id`.
- Digital products subsystem (`migration_116`, `products` table).
- Website block system (Phase 3).

## 5. Tasks
- [x] Task 5.1: Draft `db/migration_136_services_and_menus.sql` (and rollback twin) for services and menus. — **COMPLETE 2026-09-24** (136, not 126; see §7 note)
- [x] Task 5.2: Implement server actions in `lib/actions/services.ts` and `lib/actions/menus.ts`. — **COMPLETE 2026-09-24**
- [x] Task 5.3: Build tenant dashboard management views for services and menus. — **COMPLETE 2026-09-24** (`/services` + `/services/[serviceId]` + `/menu`)
- [x] Task 5.4: Build public menu and service rendering components. — **COMPLETE 2026-09-24** (`services_embed`/`menu_embed` blocks + resolvers + BlockRenderer)
- [x] Task 5.5: Add automated tests in `lib/__tests__/services-and-menus.test.cjs` and append to `package.json`. — **COMPLETE 2026-09-24** (26 checks, 676/676)

## 6. Acceptance Criteria
- [x] Businesses can list structured services with duration and pricing. — via `services` table + dashboard `/services` (ServicesManager with Move Up/Down + delete ConfirmDialog + visibility) — **DONE**
- [x] Restaurants and cafes can publish digital QR-ready menus with sections and allergen badges — via `menu_sections`/`menu_items` (dietary/allergens/modifiers) + dashboard `/menu` (MenuManager with section/item create/edit/delete/move + ModifiersEditor) + public `menu_embed` block (allergen/dietary badges, featured) — **DONE** (QR is stable `/site/[slug]` page with Menu block, no QR generation)
- [x] All tests passing. — **676/676 (36 suites) hermetic; live DB constraints 23514 verified, RLS/trigger not yet non-admin tested**

## 6b. Known Issues (2026-09-24)
- Prices in `app/dashboard/org/[id]/services/page.tsx` and `components/site/blocks/BlockRenderer.tsx` hardcoded `$` — `TODO: multi-currency not in Phase 5`.
- `showInactive` removed from `services_embed`/`menu_embed` (was ignored by resolvers; prefer removal).
- Live RLS and `check_menu_item_organizer_match` trigger (23503) not yet exercised as non-admin user.
- QR generation out of scope; menu published via Menu block in website builder.

## 7. Current Status
**PARTIAL — SCHEMA + ACTIONS + PUBLIC + ADMIN UI DONE; LIVE VERIFICATION OPEN (2026-09-24)**

Applied live 2026-09-24: corrected 136 (renamed enum constraints, `menu_modifiers_valid` function, removed UNIQUE position). Valid inserts and bad dietary/modifier 23514 verified live; RLS/trigger not yet non-admin tested. Admin UI now complete (sections/items/tiers with Move Up/Down + ConfirmDialog, role-aware).

> **Note:** Original doc referenced `migration_126`; latest canonical is **136** (126 was `website_delete_rls_fix`, shipped 2026-09-17). No `service_categories` created (intentionally omitted per DEC-0018/0024). Prices are local `NUMERIC(12,2)` for Phase 5, not Stripe. `menu_items.organizer_id` denormalized with DB trigger enforcing `= menu_sections.organizer_id`.

## 8. Completed Work
- Digital products and shop catalog verified complete in Phase 0.
- **2026-09-24 Phase 5**: `db/migration_136_services_and_menus.sql` 4 tables (services, service_tiers, menu_sections, menu_items) with RLS (is_active public + is_entity_member tenant, editors INSERT/UPDATE, managers DELETE), indexes, GIN, position/price/duration bounds, dietary 7/allergens 6/modifiers JSONB, trigger `check_menu_item_organizer_match`; `lib/actions/services.ts` + `lib/actions/menus.ts` with `requireTenantContext`, `createSlug` race-safe, `sanitizeUrl`, bounded validation, `reorderMenuSections`/`reorderMenuItems`/`reorderServiceTiers` (ownership BEFORE write, duplicate/length guards, bail on failure); dashboard `app/dashboard/org/[id]/services/*` (ServicesManager with Move Up/Down + ConfirmDialog delete) + `services/[serviceId]/page.tsx` (TierManager with create/edit/delete/move, zero tiers valid) + `menu/page.tsx` (MenuManager with section create/edit/delete/move + item create/edit/delete/move + ModifiersEditor max 12 + dietary/allergen checkboxes + MediaUploadField menu) + nav Services/Menu; role-aware UI via `checkTenantAccess` (viewers/finance read-only, editors no delete, owner/admin/manager full); website `services_embed`/`menu_embed` + `ServicesEmbedBlockRenderer`/`MenuEmbedBlockRenderer` inline; tests `services-and-menus.test.cjs` §1–§5 + reorder/admin UI.

## 9. Remaining Work
- Live verification: exercise RLS as viewer/editor and `check_menu_item_organizer_match` 23503 as non-admin user (not done).
- Multi-currency: hardcoded `$` in dashboard `services/page.tsx` and `BlockRenderer` remains `TODO: multi-currency not in Phase 5`.
- QR generation: out of scope; menu is published via adding a Menu block in the website builder (`/site/[slug]` page), no QR subsystem.

## 10. Known Issues
- Live RLS and organizer-match trigger not yet exercised as non-admin user.
- Prices hardcoded `$` (TODO).
- QR generation out of scope.

## 11. Verification Requirements (Actual Results 2026-09-24 post admin UI)
- `npm test` → 676/676 (36 suites). ✅
- `npx tsc --noEmit --skipLibCheck` → 0 errors. ✅
- `npx eslint` (phase5 surface: `lib/actions/services.ts`, `lib/actions/menus.ts`, `components/dashboard/menu/*`, `components/dashboard/services/*`, `app/dashboard/org/[id]/services/*`, `app/dashboard/org/[id]/menu/*`) → 0 errors. ✅
- `npm run build` → compiled successfully. ✅

## 12. Next Step
Phase 6 — Unified Commerce (planned). Do NOT start until Phase 5 is documented (this file).

## 13. PSD Stage 3 Store template integration (2026-10-16)
- The public V2 Store template reads the existing `products` catalog through businesses linked to the website tenant; this adds no product schema or migration.
- Site-local product detail routes reuse the existing Stripe price resolver and `/api/checkout/product`. Buy now stays behind the online-payment feature gate, in-stock state, available Stripe price, and exact site/Stripe currency match. The buyer form sends name, email, and quantity only.
- Trust and fulfilment notes use existing bounded `website_content.content.template_extras` values. Empty fields and owner-empty testimonials are hidden. No fulfillment promise is generated by the template.
- The existing checkout success/cancel URLs still point to platform `/products` paths, so the post-checkout return flow is not site-local in this stage.
- Verification on 2026-10-16: Store-focused suites 95/95, full registered tests 2,293/2,293 (five absent seating/venue test paths excluded), `npx tsc --noEmit`, and touched-file ESLint passed. No browser QA, live database verification, live Stripe flow, migration, or database write was performed.

## 14. Menu option groups Phase 1 (2026-10-20; authored, migration not applied)

- Migration 182 adds reusable organizer-scoped `menu_option_groups` and `menu_options`, plus `menu_item_option_groups` assignments with per-item hidden IDs and price overrides. `menu_items.options_source` defaults to `json` and selects JSON or normalized options; normalized items with no assignments show no options. It is additive; `menu_items.option_groups` and legacy `modifiers` remain untouched. Forward SQL is mirrored byte-for-byte under `supabase/migrations/20261019000000_migration_182_menu_option_groups.sql`; rollback drops the marker and Phase 1 objects.
- Database checks/triggers enforce organizer matches, required selection minimums, at most 8 groups per item, at most 20 options per group, at most one variant group and one default per variant group, hidden/override references within the assigned group, and bounded price/quantity/allergen fields. No security-definer function was added.
- RLS: public group reads require an active group assigned to an active menu item and section; public assignment reads require active item and section; public option reads require an available option in an active group assigned to an active item and section. Owner/admin/manager/editor roles can create/update; owner/admin/manager and active platform admins can delete. Editors retain read access but have no DELETE because the Phase 2 dashboard is not present.
- The resolver uses the source marker; checkout reloads and validates explicit customer selections and prices on the server. The server never applies defaults. The storefront preselects one marked variant or the first visible option, and only preselects zero-price add-on defaults. Paid add-on defaults wait for the Phase 2 dashboard. Variant groups hide `promo_price` and its strikethrough. Legacy order snapshots still render when new group fields are absent.
- The backfill is deterministic and opt-in; `--apply` marks only items it migrated normalized. `--verify` is tested on a JSON mirror of the staging seed and a separate suite fixture. Public embeds and order-submit fall back to JSON and log once when the new schema is missing. Staging seed and cleanup files were authored but not run.
- Phase 2 backlog: deleting an option must remove its ID from `hidden_option_ids` and `price_overrides` on every assignment, or relax the trigger to validate only IDs changed by the current write.
- Verification: final revised Checkpoint B test, TypeScript, ESLint, and diff-check results are recorded in `docs/CURRENT-STATE.md`. No database access or migration execution occurred.

## 15. Menu option groups Phase 2 dashboard (2026-10-20; authored, migration not applied)

- Added the group library, six editable bilingual starter templates, option editor, per-item group picker/reordering, hidden-option and price-override controls, JSON upgrade banner/action, and read-only legacy modifiers. JSON stays authoritative until an explicit upgrade action completes.
- The server action uses the shared backfill converter and invokes `upgrade_menu_item_option_groups` once; migration 183 defines that invoker-security function so group, option, assignment inserts and the source-marker update share one transaction. The function is callable only by `service_role` and has an explicit `search_path`.
- Migration 183 also cleans deleted option IDs from assignment overrides/hidden lists, adds assignment `updated_at` for optimistic concurrency, and changes DELETE RLS only for item assignments: editors may detach; group/options deletion remains manager+.
- The current report and verification state are in `docs/phase-2-report.md`. No SQL, migration, seed, or database operation has been run.
- Stage R2 follow-up: business-profile dish actions now target `/site/{slug}/menu?item={id}` with the current locale. `StorefrontBrowse` opens that exact item and removes invalid IDs without surfacing an error. The item detail sheet continues to derive options from the selected dish. Focused regression tests are registered in `test-files.json`.
