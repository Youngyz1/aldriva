# POS Phase 1 import appendix: DDL / RLS / flow for owner approval

**Status:** APPROVED 29 Nov 2026 (owner approved the revised wording). Docs only. No new SQL applied, no new migration file written, no commit, no push. Owner decisions Q1-Q10 recorded below (29 Nov 2026); revisions of 29 Nov 2026 (permissions, choice A, retention, limits, mapping-first flow) are incorporated.  
**Worktree (this revision):** `C:\Users\Youngyz\aldriva-pos-289` (branch `feat/pos-import-289`).  
**Base:** `origin/staging @ 639ca721c` (Merge PR #27 docs/pos-import-appendix). The original design was written on `983cc7352` (PR #26).  
**Scope:** Migration 289+ spreadsheet import for POS Phase 1. This appendix is the DDL/RLS/flow design gate required before any import migration is drafted or coded. It builds on applied migrations 281, 287, 288 and on the owner-approved Appendix A in `docs/handoff/pos-design.md`.

**Read first (this design was checked against):**
- `docs/handoff/pos-phase1-appendix.md`
- `docs/handoff/pos-design.md` (Appendix A, D3, D6, §5 money)
- `db/migration_287_pos_permissions.sql`
- `db/migration_288_pos_phase1_foundation.sql`
- `db/migration_281_pos_prerequisites.sql`
- `db/migration_268_inventory_foundation.sql`
- `db/migration_269_inventory_transfers.sql`
- Live schema/rule sources: `db/migration_37_products.sql`, `db/migration_38_content_approval_workflow.sql`, `db/migration_116_shop_digital_products.sql`, `db/migration_128_website_draft_blocks_and_dec0016_status.sql`, `db/migration_136_services_and_menus.sql`, `db/migration_219_services_price_nullable.sql`, `db/migration_220_service_categories.sql`, `db/migration_222_services_booking_mode.sql`, `db/migration_224_rental_fleet_schema.sql`, `lib/actions/products.ts`, `lib/actions/menus.ts`, `lib/actions/services.ts`, `lib/website-embeds.ts`, `lib/website-catalog-adapter.ts`, `lib/storefront-browse.ts`.

---

## Owner decisions (confirmed in this appendix)

| # | Owner decision | Design confirmation |
|---|---|---|
| 1 | Each import row creates or updates the inventory item AND the matching sellable (product, menu item or service) AND the `pos_sellable_inventory_links` row, in the same transaction. | Confirmed, with Q1/Q9 refinement: for a **valid complete sellable row**, commit inventory item + sellable + link in the same transaction. For a **valid inventory fundamentals but incomplete sellable** row, commit inventory item only, no sellable, no link, row status `draft_incomplete` listing missing fields. For **missing fundamentals** (no SKU and no unique barcode, or no name), row is `error`. No placeholder content ever. |
| 2 | Imported rows default to UNPUBLISHED; the business publishes later. An optional `publish` column may pre-set it. | Confirmed with Q3 mapping. **Products:** always created `status='pending_review'`; import never sets a product `active`. **Menu items/services:** unpublished = `is_active=false`; optional `publish` column applies only to menu items and services (`true/false/1/0/yes/no`, case-insensitive), default false/unpublished when absent/blank. |
| 3 | Match rows by SKU (or barcode) so a re-upload updates, never duplicates. | Confirmed with Q6. Primary match = normalized SKU (`lower(trim(sku))`). Barcode is secondary only when SKU is missing/blank and a unique barcode match exists in the same business; ambiguous barcode = error. **If barcode matches one existing inventory item but the row's SKU differs from that item's SKU, error** (`barcode_sku_conflict`); never remap/merge silently. Re-upload with same SKU updates, never duplicates. |
| 4 | Rows missing required fields (e.g. product description of at least 20 characters, pending-review status) import as drafts the business completes later. | Confirmed by Q1. **Fundamentals missing** (no SKU and no unique barcode, or no name) => `error`. **Fundamentals valid but sellable incomplete** => create inventory item only, no sellable, no link; row status `draft_incomplete` with missing-field list. No placeholder content ever. |
| 5 | CSV first; XLSX only after licence, npm audit, and a server-side-only parse with size/row limits are checked and recorded; never the SheetJS npm package. | Confirmed. v1 accepts UTF-8 CSV only. XLSX is a later gated dependency decision; no `xlsx`/SheetJS npm package. |

### Owner decisions Q1-Q10 (29 Nov 2026)

| Q | Decision | Status |
|---|---|---|
| Q1 | Valid inventory fundamentals but incomplete sellable -> create inventory item only, no sellable, no link, row status `draft_incomplete` listing missing fields; missing fundamentals (no SKU and no unique barcode, or no name) -> error. No placeholder content ever. | **DECIDED** |
| Q2 | `products.owner_id` = the acting user. | **DECIDED** |
| Q3 | Products are created `pending_review` and never set active by the import. The `publish` column applies only to menu items and services: `is_active true/false`. | **DECIDED** |
| Q4 | Menu section: batch selects one existing default section; CSV `section` column may name another existing one; never create sections. Unknown or missing section -> `draft_incomplete`. | **DECIDED** |
| Q5 | Service category: unknown name -> warning, category left empty, never created. | **DECIDED** |
| Q6 | Barcode matches one item but SKU differs -> error. | **DECIDED** |
| Q7 | `item_type`: `product` for product and menu sellables, `supply` for services unless an `item_type` column is given; validate against the CHECK list. | **DECIDED** |
| Q8 | Price: for PRODUCTS the CSV price fills `inventory_items.selling_price` only (report states the online price still needs a Stripe price; no `stripe_price_id` in v1). For MENU ITEMS it fills `menu_items.price` (numeric(12,2) NOT NULL, so a missing or invalid price makes the row `draft_incomplete`) and also `inventory_items.selling_price`. For SERVICES it fills `services.price` (optional) and also `inventory_items.selling_price`. Parsed exactly per C.3; a value not exactly representable raises an error, never rounded. | **DECIDED** |
| Q9 | Scope: `product`, `menu_item`, `service`, and inventory-item-only rows; vehicles excluded. | **DECIDED** |
| Q10 | The server action loops chunks of 200, resumable by batch id. | **DECIDED** |

---

## A. Target tables: required columns, constraints, tenant keys, rules

### A.1 `public.inventory_items` (canonical stock record)

**Source:** `db/migration_268_inventory_foundation.sql`.

| Field | Type / constraint | Import relevance |
|---|---|---|
| `id` | uuid PK | Generated on insert; preserved on SKU match update. |
| `business_id` | uuid NOT NULL FK `businesses(id)` CASCADE | Tenant key. Every import row is scoped to `p_business_id`. |
| `name` | text NOT NULL, `char_length(name) BETWEEN 1 AND 200` | Required fundamental. Missing => row error. |
| `sku` | text NULL, `char_length(sku) BETWEEN 1 AND 64`; unique per business as `lower(sku)` when not null (`inventory_items_business_sku_uidx`) | **Primary match key.** Fundamentals require SKU or unique barcode; SKU preferred. Normalized as `lower(trim(sku))` for matching. |
| `barcode` | text NULL, `char_length(barcode) BETWEEN 1 AND 64` | Optional; secondary lookup only when SKU missing/blank. Not unique. |
| `category` | text NULL, `<=100` | Optional. |
| `description` | text NULL, `<=1000` | Optional for inventory item. |
| `item_type` | text NOT NULL default `supply`, CHECK in `('product','raw_material','supply','packaging','asset','spare_part','internal')` | **Q7:** `product` for product and menu sellables, `supply` for services unless an `item_type` column is given; inventory-item-only rows default to `supply` unless explicit `item_type` given. Validate against CHECK list. |
| `unit` | text NOT NULL default `piece`, `char_length(unit) BETWEEN 1 AND 30` | Required/defaulted. |
| `cost_price` | numeric(14,4) NULL, `>=0` | Optional; decimal string parsed exactly (D3). |
| `selling_price` | numeric(14,4) NULL, `>=0` | Optional; decimal string parsed exactly (D3). **Q8:** the CSV price always fills `inventory_items.selling_price`. Products: only there. Menu items and services also fill their own `price` (see Q8). |
| `min_stock` | numeric(14,3) NOT NULL default 0, `>=0` | Optional/default 0. |
| `reorder_quantity` | numeric(14,3) NULL, `>=0` | Optional. |
| `is_active` | boolean NOT NULL default true | Import default true unless explicit. |
| `created_by` | uuid FK auth.users SET NULL | Set from acting user where available. |
| `created_at/updated_at` | timestamptz | Normal. |

**Rules enforced by DB:** name/SKU/barcode/category/description length, item_type/unit CHECK, non-negative prices/stock fields, SKU unique per business (lowercase). `business_id` immutable by trigger `inventory_guard_owner()`.  
**RPC must reproduce:** permission checks, branch/location scope for opening stock, never bypass balance/movement invariants, Q6 barcode/SKU conflict detection, Q7 item_type default/validation.

### A.2 `public.products` (sellable)

**Sources:** `db/migration_37_products.sql`, `db/migration_38_content_approval_workflow.sql`, `db/migration_116_shop_digital_products.sql`, `db/migration_128_website_draft_blocks_and_dec0016_status.sql`, `lib/actions/products.ts`.

| Field | Type / constraint | Import relevance |
|---|---|---|
| `id` | uuid PK | Generated/preserved on update. |
| `owner_id` | uuid NOT NULL FK auth.users CASCADE | **Q2:** set to the acting user. |
| `business_id` | uuid NULL FK businesses SET NULL | Set to `p_business_id` for POS-imported sellable products. POS link guard requires `products.business_id = NEW.business_id`. |
| `name` | text NOT NULL, trimmed 3..180 | Required sellable field. Missing/invalid => `draft_incomplete` if fundamentals valid. |
| `slug` | text NOT NULL UNIQUE, `^[a-z0-9]+(?:-[a-z0-9]+)*$` | Required. RPC must generate unique slug and respect reserved slugs (`library`, `order-confirmation`, `new`). |
| `description` | text NOT NULL, trimmed length >= 20 | Required by DB CHECK. Missing/short => `draft_incomplete` (Q1), never placeholder content. |
| `images` | text[] NOT NULL default empty | Optional. |
| `price_type` | `one_time` or `subscription` | Required; default `one_time` unless explicitly supplied and validated. |
| `stripe_price_id` | text NULL | **Q8:** no `stripe_price_id` in v1. Report must state online price still needs a Stripe price. |
| `stock_quantity` | integer NULL, `>=0` | Legacy/manual field. **Never used for inventory opening stock.** Digital types force NULL. |
| `status` | CHECK `('pending_review','active','out_of_stock','rejected','archived')`, default `pending_review` (38) | **Q3:** products are created `pending_review` and never set active by the import. |
| `rejection_reason` | text NULL (38) | Not set by import. |
| `seo_title` | <=70 | Optional. |
| `seo_description` | <=180 | Optional. |
| Digital fields (116) | `subtitle`, `product_type` CHECK 12 values default `other`, `category` 1..80, `tags[]`, `cover_image_url`, `license` CHECK default `personal`, `version` 1..20 default `1.0`, `update_policy` <=500, `preview_images[]` | Optional; validate when present. Digital types force `stock_quantity NULL`. |

**Tenant keys:** `owner_id` (acting user, Q2), `business_id` (`p_business_id`).  
**Status/publish rules:** DB default `pending_review` (38); insert RLS requires `pending_review`; app create forces `pending_review`; DEC-0016 trigger allows active transitions but **Q3 forbids import setting active**.  
**Rules living in app code / TS (RPC must reproduce or compensate):** name/description/SEO length validation, slug generation/uniqueness/reserved slugs, business ownership/tenant consistency, digital field normalization, digital => `stock_quantity` NULL, no Stripe price fabrication.

**Q1 consequence:** missing required product DB fields (name <3, description <20, or other required sellable data) means no product row is inserted. If fundamentals are valid, create inventory item only, no sellable, no link, `draft_incomplete` with missing fields listed. No placeholder content.

### A.3 `public.menu_items` (sellable)

**Sources:** `db/migration_136_services_and_menus.sql`, `db/migration_170_menu_ordering_data.sql`, `db/migration_182_menu_option_groups.sql`, `db/migration_261_menu_item_related_items.sql`, `lib/actions/menus.ts`.

| Field | Type / constraint | Import relevance |
|---|---|---|
| `id` | uuid PK | Generated/preserved. |
| `section_id` | uuid NOT NULL FK `menu_sections(id)` CASCADE | **Q4:** required. Batch selects one existing default section; CSV `section` column may name another existing one; never create sections. Unknown or missing section => `draft_incomplete`. |
| `organizer_id` | uuid NOT NULL FK `organizers(id)` CASCADE | Tenant key. Must match section organizer; trigger `check_menu_item_organizer_match` enforces. |
| `name` | 1..80 | Required sellable field. Missing => `draft_incomplete` if fundamentals valid. |
| `description` | NULL or <=500 | Optional. |
| `price` | numeric(12,2) NOT NULL, 0..999999.99 | Required sellable field. Missing/invalid => `draft_incomplete` if fundamentals valid. |
| `image_url` | NULL or <=2048 | Optional. |
| `dietary_tags` | text[] default empty, max 12, enum check | Optional; validate against allowed enum. |
| `allergens` | text[] default empty, max 12, enum check | Optional; validate. |
| `modifiers` | jsonb default [] , max 12, shape validated by `menu_modifiers_valid` | Optional; validate. |
| `position` | int 0..999 default 0 | Default append. |
| `is_active` | boolean default true | **Q3:** publish column applies to menu items/services. Default unpublished = `false`; `publish=true` may set `true`. |
| `is_featured` | boolean default false | Optional. |
| Later columns | `promo_price`, `is_sold_out` (170), `option_groups`/`options_source` (182), `related_item_ids` (261) | Optional; only set if supplied and validated. |

**Publish rule:** public embeds require `is_active=true` and active section.  
**App/TS rules to reproduce:** name/desc/price/image/tag/allergen/modifier/option_group validation; section belongs to organizer; position defaulting; image URL sanitization; promo price < price.

### A.4 `public.services` (sellable)

**Sources:** `db/migration_136_services_and_menus.sql`, `db/migration_219_services_price_nullable.sql`, `db/migration_220_service_categories.sql`, `db/migration_222_services_booking_mode.sql`, `lib/actions/services.ts`.

| Field | Type / constraint | Import relevance |
|---|---|---|
| `id` | uuid PK | Generated/preserved. |
| `organizer_id` | uuid NOT NULL FK organizers CASCADE | Tenant key. |
| `title` | 1..120 | Required sellable field. Missing => `draft_incomplete` if fundamentals valid. |
| `slug` | regex slug, 1..120, unique `(organizer_id, slug)` | Required. Generate unique slug; check uncategorized service-category slug collision. |
| `description` | NULL or <=2000 | Optional. |
| `duration_minutes` | NULL or 5..1440 | Optional. |
| `price` | numeric(12,2) NULL after migration 219, 0..999999.99 when present | Optional; NULL means price on request. |
| `image_url` | NULL or <=2048 | Optional. |
| `position` | 0..999 default 0 | Default append. |
| `is_active` | boolean default true | **Q3:** publish column applies. Default false; `publish=true` may set true. |
| `category_id` | uuid NULL FK service_categories SET NULL (220) | **Q5:** if CSV category name is unknown, warning, category left empty, never created. If supplied as id, must resolve to same organizer. |
| `summary/includes/hero_image_url` (220) | summary <=160, includes jsonb array default [], hero image <=2048 | Optional. |
| `booking_mode` (222) | `timed` or `date_only`, default `timed` | Optional/default. |

**Publish rule:** public embeds require `is_active=true`.  
**App/TS rules to reproduce:** slug uniqueness/category-slug collision, category tenant resolution, image sanitization, includes/summary clamps, booking_mode validation.

### A.5 `public.vehicles` / `rental_item` (excluded)

**Q9:** Scope is `product`, `menu_item`, `service`, and inventory-item-only rows; vehicles excluded. POS link guard still supports `rental_item` in schema, but 289/290 import does not create/import vehicles or rental_item sellables.

### A.6 Category tables

- **Products:** no `product_categories` table. `products.category` free text (<=80). `inventory_items.category` free text (<=100).
- **Menu:** `menu_sections` required parent. **Q4:** never create sections; batch default existing section; CSV may name another existing section; unknown/missing => `draft_incomplete`.
- **Services:** `service_categories` table exists (220). **Q5:** unknown category name => warning, category left empty, never created.
- **Vehicles:** `vehicle_categories` exists (224), out of import scope.

### A.7 Website publish flags / catalog signals (Decision 2 report)

| Surface | Unpublished/public signal | Where enforced | Import implication |
|---|---|---|---|
| **Product** | `pending_review/rejected/archived` not publicly active; `active` public; `out_of_stock` public in some store-local contexts. | DB CHECK/trigger/RLS; `lib/website-embeds.ts`; `lib/website-catalog-adapter.ts`. | **Q3:** import always creates products `pending_review`, never sets active. CSV `publish` does not apply to products. |
| **Menu item** | `is_active=false` hidden publicly; section must also be active. | `lib/website-embeds.ts` filters `is_active=true` and active section. | Default `is_active=false`; `publish` column may set true only for menu items. |
| **Service** | `is_active=false` hidden publicly. | `lib/website-embeds.ts` filters `is_active=true`. | Default `is_active=false`; `publish` column may set true only for services. |
| **Menu section** | `is_active=false` hides section/items publicly. | Embed/menu availability checks. | Q4: select existing section only; never create; unknown/missing => `draft_incomplete`. |
| **Tenant website** | `tenant_websites.status='published'` and page/block publish state gate public rendering. | tenant website RLS/publish flows. | Import never publishes websites/pages. |
| **Catalog signals** | Active menu items in active sections/products for business affect catalog adapter. | `lib/website-catalog-adapter.ts`. | Imported rows become visible only through normal publish/surface rules. |

**Exact finding:** no single `is_published` column. Publish mapping is target-specific and Q3 restricts product activation by import.

---

## B. Staging tables and flow

### B.1 Staging tables (proposed 289, merged with batch RPCs)

All new tables are tenant-scoped by `business_id`, RLS-enabled, no direct client writes. Follow 288 pattern: `REVOKE ALL FROM PUBLIC, anon, authenticated`; `GRANT SELECT TO authenticated`; `GRANT ALL` or narrow DML to `service_role`; SELECT policies through POS/inventory helpers.

#### `public.pos_import_batches`

```sql
CREATE TABLE IF NOT EXISTS public.pos_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.business_branches(id) ON DELETE SET NULL,
  location_id uuid REFERENCES public.inventory_locations(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  source_filename text NOT NULL,
  file_sha256 text NOT NULL,
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0),
  row_count integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  status text NOT NULL DEFAULT 'uploaded'
    CHECK (status IN ('uploaded','parsed','validated','previewed','committing','committed','failed','cancelled')),
  source_type text NOT NULL DEFAULT 'csv' CHECK (source_type IN ('csv')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_report_path text,
  storage_path text,
  committed_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_import_batches_branch_fk FOREIGN KEY (branch_id, business_id)
    REFERENCES public.business_branches(id, business_id) ON DELETE SET NULL,
  CONSTRAINT pos_import_batches_location_fk FOREIGN KEY (location_id, business_id)
    REFERENCES public.inventory_locations(id, business_id) ON DELETE SET NULL
);

-- Q change: partial unique index, committed batches only, so failed/cancelled can be retried.
CREATE UNIQUE INDEX IF NOT EXISTS pos_import_batches_committed_sha_uidx
  ON public.pos_import_batches (business_id, file_sha256)
  WHERE status = 'committed';
```

Notes: `file_sha256` gives committed-batch idempotency/report reuse; failed/cancelled batches may be retried with same file. `storage_path` points to private storage object; raw file is not stored in DB. `expires_at` supports 30-day retention cleanup. `options` stores validated mapping/defaults (default section, publish default, location, etc.).

#### `public.pos_import_rows`

```sql
CREATE TABLE IF NOT EXISTS public.pos_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.pos_import_batches(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  row_number integer NOT NULL CHECK (row_number > 0),
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  normalized jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','valid','warning','error','draft_incomplete','committed','skipped')),
  match_kind text CHECK (match_kind IN ('sku','barcode','none','ambiguous','barcode_sku_conflict')),
  matched_inventory_item_id uuid,
  matched_sellable_id uuid,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_import_rows_batch_row_unique UNIQUE (batch_id, row_number),
  CONSTRAINT pos_import_rows_batch_business_fk FOREIGN KEY (batch_id, business_id)
    REFERENCES public.pos_import_batches(id, business_id) ON DELETE CASCADE
);
```

`result` includes machine-readable outcome, e.g. `stock_applied`, `stock_skipped_existing`, `stock_skip_reason`, `draft_incomplete_fields`, `created_inventory_item_id`, `sellable_id`, `link_id`.

#### `public.pos_import_row_errors`

```sql
CREATE TABLE IF NOT EXISTS public.pos_import_row_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.pos_import_batches(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  row_id uuid REFERENCES public.pos_import_rows(id) ON DELETE CASCADE,
  row_number integer NOT NULL CHECK (row_number > 0),
  severity text NOT NULL CHECK (severity IN ('warning','error')),
  field text,
  code text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

Indexes: `(batch_id, row_number)`, `(batch_id, severity)`, `(business_id, created_at DESC)`. Error report download is generated from this table plus row status/result.

### B.2 Flow

1. **Upload to the server (authenticated).** CSV only. Enforce auth and the E.1 permissions against the chosen location, file size <= 2 MB, UTF-8/BOM/CRLF tolerant, filename sanitized, SHA-256 computed. Nothing is saved yet.

2. **Parse (server-side only).** Read the uploaded buffer on the server; never trust client parse for commit. The CSV parser handles quoted fields, commas/newlines in quotes, UTF-8 BOM, CRLF/LF. Reject binary/XLSX. Limits are in E.4, including the row size limit.

3. **Choose mapping and default menu section BEFORE the batch is created.** The user maps CSV headers to canonical fields and picks one existing default menu section (Q4). A CSV `section` column may name another existing one; unknown or missing => `draft_incomplete`. A service category name may be supplied; unknown => warning, category left empty (Q5).

4. **Validate ALL rows before saving.** The server validates every row in memory and builds normalized values and row errors. Statuses: `valid`, `warning`, `draft_incomplete`, `error`. A file that would exceed 25,000 errors is refused with a clear message and nothing is saved.
   - **Fundamentals missing** (no SKU and no unique barcode, or no name) => `error`.
   - **Fundamentals valid but sellable incomplete** => `draft_incomplete`, missing fields listed; no placeholder content.
   - Q6: barcode matches one item but SKU differs => `error` `barcode_sku_conflict`.
   - Q7: item_type default/validation.
   - Q8: products: CSV price fills `inventory_items.selling_price` only, no `stripe_price_id`. Menu items: also `menu_items.price` (missing or invalid => `draft_incomplete`). Services: also `services.price` (optional).
   - Q3: product publish column ignored/treated as not-applicable; products remain `pending_review`.
   - D3: price decimals beyond currency exponent => error.

5. **Save.** Create the batch as `uploaded` (mapping and default section stored in `options` and not changeable afterwards; `expires_at = now() + 30 days`), store the original file in the private bucket/path scoped by business and batch (never public), then stage rows and errors in chunks. If a save step fails the batch is set `failed` and the stored object is deleted. Changing the mapping or the default section later means a new import (new batch).

6. **Preview.** UI reads staging rows/errors via SELECT RLS. Show counts and per-row status; downloadable validation report.

7. **Commit (server action loops chunks of 200, resumable by batch id).** Q10: a server action owns chunking. It loads batch by id, verifies caller identity/permissions on every run, selects next uncommitted eligible rows, and calls `pos_import_commit_chunk(...)` for at most 200 rows per RPC transaction. Resume is by batch id: already committed/skipped/error rows are not re-applied; committed batch returns stored summary.
   - Valid complete sellable row: upsert inventory item + sellable + link in same transaction.
   - Valid fundamentals but incomplete sellable: create/update inventory item only, no sellable, no link, `draft_incomplete` with missing-field list.
   - Inventory-item-only row (Q9): create/update inventory item only; no sellable, no link; status `valid`/`committed` as appropriate, not `draft_incomplete` unless fundamentals missing.
   - Opening stock: only through PUBLIC 9-arg wrapper `inventory_apply_movement`, `type='opening'`, `reference_type='opening'`, qty>0; never core; never `products.stock_quantity`. If prior movement exists at location, skip with `stock_skipped_existing`.

7. **Result report.** Batch summary includes created/updated/skipped/error/draft_incomplete counts, stock applied/skipped counts. Per-row result includes `stock_applied` boolean, `stock_skipped_existing` boolean/message when applicable (e.g. `"Opening stock skipped: item already has movements at this location"`), created IDs, missing fields, and warnings. Downloadable error/draft CSV includes row number, field, code, severity, message, raw SKU/name.

### B.3 Idempotency / re-run safety

- Same `file_sha256` for same business: if a **committed** batch exists, return prior summary; failed/cancelled batches do not block retry because uniqueness is partial on committed batches only.
- Same SKU in file: `duplicate_sku_in_batch` error.
- Existing SKU in business: update inventory item and linked sellable/link where applicable; never create duplicate inventory item.
- Q6 barcode/SKU conflict: error.
- Opening stock: if item has prior movement at target location, record `stock_skipped_existing` with per-row message; never double-apply.
- Chunk retries: row status/result persisted before commit returns; committed rows are no-op on resume.

### B.4 Retention / storage

- **Storage bucket:** private. Original CSV files are stored in a private bucket/path scoped by business and batch; access only through authenticated server-side paths/service role with authorization checks. Never public URLs.
- **Retention:** uncommitted batches: staging rows and stored CSV are deleted 30 days after upload (`expires_at` set at upload). Committed batches: kept 30 days after commit (the commit in 290 sets `expires_at` to commit time + 30 days), then deleted. The duplicate-file block does NOT expire: it lives in the permanent, hash-only table `pos_import_committed_files` (written by 290 in the same transaction as the commit, never touched by cleanup). SKU matching stays the second safety net. `pos_import_batches.expires_at` is set on upload (`now() + 30 days`). A scheduled cleanup job (a Vercel cron route, designed in B.4.1) deletes expired batch storage objects and staging rows/batches; audit log retains a minimal metadata event (`batch_id`, business, file SHA-256 fingerprint, counts, deleted_at; no filename) but no raw CSV content or row payloads.
- **Cleanup safety:** do not delete batches still `committing`; cleanup should mark/cancel stale expired non-committed batches or skip with audit.

#### B.4.1 Storage drivers, cleanup job and retention audit (added 29 Nov 2026)

Evidence read from the repo: `lib/media/driver-policy.ts` (`canUsePrivateR2Media` is true only for a production deployment); `lib/storage/private-media.ts` (exports only signed PUT URL, signed GET, verify, delete: no direct server-side put); `lib/memories/storage.ts` (server-only admin-client storage precedent); `lib/cron-auth.ts` (`isAuthorizedCronRequest`, fail-closed, timing-safe); `app/api/cron/memory-retention/route.ts` (dry run by default); `app/api/cron/rentals/reconcile/route.ts` (exports GET and POST); `lib/supabase-server.ts` (`createSupabaseServer`, anon key plus cookies); `lib/supabase-admin.ts` (`createSupabaseAdmin`, service role); `vercel.json` (4 crons today).

- **Two storage drivers, same key.** Object key: `pos-import/{business_id}/{batch_id}.csv`. `storage_path` stores the key only, never a bucket name. Production deployments use `R2_PRIVATE_BUCKET`. Staging, preview and local use a private Supabase bucket `pos-import` (public=false, 2 MB file limit; bucket created in 289 following the 116/158 precedent; no client storage policies, so no browser access). The driver is chosen by `canUsePrivateR2Media`.
- **New Phase 1 module `lib/pos/import-storage.ts`** (server-only): put, get, delete over both drivers. The R2 side uses `PutObjectCommand` from `@aws-sdk/client-s3`, which is already a dependency. `lib/storage/private-media.ts` is not changed.
- **Upload path.** The browser posts the CSV to a server action or route. The server checks size, sniffs the type, computes SHA-256, parses, then writes the object. The batch RPCs run on the user-scoped `createSupabaseServer()` client, so `auth.uid()` is the real user. The admin client is used only for object I/O after the permission checks pass, and for the cleanup RPC. It is never used for commit.
- **Cleanup route** `app/api/cron/pos-import-retention/route.ts`: exports GET and POST, authenticated with `isAuthorizedCronRequest`. Dry run by default. A live run needs both `?live=1` and `ENABLE_POS_IMPORT_RETENTION_DELETE=1`, as in memory-retention.
- **Cleanup order, per expired batch.** Skip batches in status `committing`. Delete the stored object first (object already gone counts as success). Only then call the service-role-only RPC `pos_import_cleanup_expired_batch(batch_id)`. The RPC re-checks `expires_at` and status, deletes the batch rows, and writes one `pos_import_retention_cleanup` audit row (metadata only: batch id, business, file SHA-256, counts, deleted_at). If the object delete fails, the rows stay and the next run retries.
- **Cancelled batches.** Cancelling a batch writes a `pos_import_batch_cancelled` audit row with the cancelling user as actor.
- **Schedule.** The fifth `vercel.json` cron (daily) is APPROVED by the owner (29 Nov 2026) and is a Phase 1 code task, not part of a migration. R2 production backstop: a manual 31-day lifecycle rule on the `pos-import/` prefix, a dashboard task that never replaces the cron. The Supabase bucket has no lifecycle rule; the cron is the only cleanup there.
- **Owner decision (29 Nov 2026):** committed batches are kept 30 days after commit, but the same-file block is permanent (hash-only table `pos_import_committed_files`). `create_batch` accepts `options.allow_reimport = true` (same permission, audited) to start a new batch for a committed file.
- **VERIFIED from migration 288 (L300-339).** `pos_audit_write(uuid, text, text, uuid, jsonb)` has no actor argument and always records `auth.uid()`; `pos_audit_logs.actor_user_id` is nullable; event types are only length-checked (1..80), so no allow-list needs extending for the `pos_import_*` events. A service_role call with no user subject therefore writes a NULL actor, and `details.via` is `service_role`. The function is revoked from service_role, so only SECURITY DEFINER RPCs can write audit rows.
- **UNVERIFIED.** Whether the staging Vercel project has `R2_PRIVATE_BUCKET` and `CRON_SECRET` set (staging must use the Supabase driver regardless); whether Vercel cron on this plan allows a fifth entry.

---

## C. Money: prices, currency, exactness

### C.1 How prices are stored today

| Table | Price fields | Storage | Notes |
|---|---|---:|---|
| `products` | `stripe_price_id` text | No local numeric price | Stripe source of truth. **Q8:** no `stripe_price_id` in v1 import; report states online price still needs Stripe price. |
| `menu_items` | `price numeric(12,2)`, `promo_price numeric(12,2)` nullable | Major-unit decimal | Local catalog/display price. |
| `services` | `price numeric(12,2)` nullable (219) | Major-unit decimal | NULL means price on request. |
| `inventory_items` | `cost_price numeric(14,4)`, `selling_price numeric(14,4)` nullable | Major-unit decimal | **Q8:** the CSV price always fills `inventory_items.selling_price`. Products: only there. Menu items and services also fill their own `price` (see Q8). |
| `pos_sellable_inventory_links` | none | n/a | Links sellable to inventory item/location; no price. |
| `pos_settings` | `currency char(3)` | ISO code | Migration 288 fixed allow-list. |

### C.2 D3 exactness rule

Owner decision D3 / Appendix A: **a price that is not exactly representable in the business currency must raise an error, never round.** Applies to import parsing and `lib/pos/money.ts`.

### C.3 Currency exponent table (must match migration 288 and lib/pos/money.ts)

Use the fixed allow-list in `db/migration_288_pos_phase1_foundation.sql` as SQL/RPC authority for v1. Exponents: 0 = BIF, CLP, DJF, GNF, ISK, JPY, KMF, KRW, PYG, RWF, UGX, VUV, XAF, XOF, XPF; 3 = BHD, IQD, JOD, KWD, LYD, OMR, TND; 2 = all other codes in the 288 allow-list. **UNVERIFIED:** confirm against current ISO 4217 before implementation.

### C.4 Conversion/storage by target

- **Inventory cost/selling price:** `numeric(14,4)`; reject excess decimals beyond currency exponent; never round. Per Q8 the CSV price always fills `inventory_items.selling_price`; menu items and services also fill their own price column (next bullet).
- **Menu item/service price:** parse exact decimal string; store as `numeric(12,2)` only when exactly representable in currency exponent; never round.
- **Product:** no local price column. No `stripe_price_id` in v1. Report must state online price still needs a Stripe price.
- **POS money helper:** bigint minor units, exact string parsing, no floats.

### C.5 Rounding

No rounding for import price parsing/conversion. `round_half_up` only for POS tax/total/refund calculations per `pos-design.md` §5.2.

---

## D. Stock / opening quantities

- Opening quantities only through **PUBLIC 9-arg** `inventory_apply_movement(p_business_id, p_item_id, p_location_id, p_type, p_quantity, p_reason, p_unit_cost, p_reference_type, p_reference_id)` wrapper (281).
- Use `p_type='opening'`, `p_reference_type='opening'`, positive qty <= 3 decimals, reason like `POS import <batch_id> row <n>`.
- **Never** call `inventory_apply_movement_core` from client-callable import SQL. Core has no client grants.
- **Never** write `products.stock_quantity`.
- Location must belong to business and be active.
- Idempotency: prior movement at target location => `stock_skipped_existing`, with per-row report message; no double-apply.
- Permission: wrapper enforces `inventory_can_manage` for caller and branch scope; service_role bypass is not allowed for user-initiated commit identity. RPC/server action must enforce caller identity and permissions; user-initiated commit never runs as service_role without the user's identity.

---

## E. Permissions, scope, audit, limits

### E.1 Permissions (revised 29 Nov 2026)

- **New key `pos.import.manage`** ("Import products by CSV"), created by 289, granted to the built-in owner, admin and manager roles (as in 287), not to viewer. `domain` is generated from the key prefix and is not set. The 289 preflight stops if the key already exists.
- **Required to create a batch, add rows, set status or cancel:** `staff_has_permission(pos.import.manage)` AND `inventory_can_manage`, each checked against the CURRENT branch of the selected location. Anyone whose role holds the key (branch manager, cashier, custom role) can import within their own branch access. A location with no branch needs all-branch access (owner and business-wide routes pass). This replaces the earlier `pos_can_manage` with NULL branch rule.
- **Active location:** add rows and set status need an active location. Cancel uses the current branch of the location; if the location is gone, cancel needs business-wide access.
- **Viewing** batches, rows and errors: only for locations where the user passes both checks, including other people's imports there.
- **Committed-file duplicate block** stays business-wide, so `create_batch` may report an `existing_committed_batch_id` the caller cannot view; 289 returns that id only while the batch still exists and the caller may view it; otherwise it returns `existing_committed` with the commit date.
- **RLS helper note:** a helper used inside an RLS policy needs EXECUTE for `authenticated` (`pos_import_require_user` has none today).
- **RPC rules unchanged:** SECURITY DEFINER, owner postgres, pinned `search_path`, generic not-allowed errors; user-initiated commit never runs as service_role without the user's identity. Any service_role path is system-only, separately authorized and audited.

### E.2 Per-branch scope

- Opening stock is location/branch scoped. Batch selects default location; per-row override only within same business and caller-managed branch.
- Sellable/link creation is business-scoped; POS link guard checks business/org ownership.

### E.3 Audit

- Write `pos_audit_logs` via `pos_audit_write` for: batch created, validation completed, commit chunk started/completed/failed, batch committed, batch cancelled (`pos_import_batch_cancelled`, actor = cancelling user), retention cleanup (`pos_import_retention_cleanup`, one row per cleaned batch, actor NULL, written only by the service-role-only cleanup RPC; metadata only). Verified in 288: `pos_audit_write` always records `auth.uid()` (NULL for a service_role call with no user subject) and `actor_user_id` is nullable, so the NULL-actor cleanup row works. It will also accept a NULL-actor commit, so the commit RPC itself must refuse `auth.uid() IS NULL` before any write. Audit detail: the validation-completed and batch-cancelled entries include branch, location, filename and summary counts; the retention cleanup entry includes batch id, business, file SHA-256, counts and deleted_at and NO filename. Never log raw CSV contents or row payloads.
- `pos_audit_logs` is append-only.

### E.4 Limits

| Limit | Proposed v1 value | Enforcement |
|---|---:|---|
| File size | 2 MB | Upload route before parse |
| Rows per file | 5,000 data rows | Parse/validate |
| Columns | 100 | Parse |
| Cell length | 2,000 chars | Parse/normalize |
| Commit chunk | 200 rows | Server action/RPC guard |
| Filename length | 255 chars | Upload |
| CSV encoding | UTF-8 (BOM accepted) | Parse |
| File type | CSV only | Upload/parse sniff |
| Concurrent commits per batch | 1 | batch status lock / advisory lock / row lock |
| Retention | 30 days (uncommitted: after upload; committed: after commit) | `expires_at` + cleanup job |
| Errors per batch | 25,000 | `pos_import_stage_rows` refuses beyond it; the app shows a clear message and saves nothing |
| Per RPC call | 500 rows, 2,000 errors | RPC guard |
| Row size | 128 KB per row (octet_length of the row raw JSON text) | App parse and `pos_import_stage_rows`; error `row_too_large` with the row number |

Note: 100 columns x 2,000 characters can reach 200,000 characters, above the 128 KB per-row SQL limit, so the row size limit is enforced and tested. Exact error and hint names are fixed when 289 is drafted. The proof has one case each for the 25,000 error limit and the row size limit.

### E.5 Choice A: one-branch importer (29 Nov 2026)

A user without business-wide access CAN, through import: add new inventory items with opening stock at an allowed branch, and add opening stock for an existing item that has no stock history at that location.

CANNOT, through import: change an existing item, add or change what is sold under it (sellable or link), or publish. The report says skipped. New menu items and services stay unpublished.

Those blocked actions need business-wide access: BOTH the import and inventory checks with no branch limit. Migration 290 enforces this in the database.

Consequence for owner decision 1 above: the create-item-plus-sellable-plus-link behavior applies to business-wide importers. For a one-branch importer a new row creates the inventory item and opening stock only; the sellable and link are reported as skipped.

Why: direct database access lets a one-branch user record stock but not add shared items; import deliberately allows adding new items.

---

## F. Migration split proposal (289+)

> **Number check (29 Nov 2026, worktree `aldriva-pos-import-design`, read-only):** `git ls-tree -r --name-only origin/staging -- db supabase/migrations | Select-String migration_289|290|291|292|293` returned no matches. Local `db/migration_289*`...`293*` absent. **This is not sufficient alone.** Before taking any number, re-run the exact cross-branch/worktree check below.

**Exact cross-branch number check (required before drafting):**

```powershell
# From any repo/worktree with fetched refs
git fetch origin
git for-each-ref --format='%(refname)' refs/heads refs/remotes refs/tags | ForEach-Object {
  git ls-tree -r --name-only $_ -- db supabase/migrations
} | Select-String 'migration_289|migration_290|migration_291|migration_292|migration_293' | Sort-Object -Unique

git worktree list --porcelain | Select-String '^worktree ' | ForEach-Object {
  $wt = $_ -replace '^worktree ', ''
  git -C $wt ls-files -- db/migration_289* db/migration_290* db/migration_291* db/migration_292* db/migration_293* supabase/migrations/*migration_289* supabase/migrations/*migration_290* supabase/migrations/*migration_291* supabase/migrations/*migration_292* supabase/migrations/*migration_293*
}
```

Report full filenames. Do not take a number that appears on any ref/worktree, including rollbacks/verifications.

### Proposed split (revised)

| Migration | Contents | Depends on | Proof / verification focus |
|---|---|---|---|
| **289** | Staging tables + batch RPCs: `pos_import_batches`, `pos_import_rows`, `pos_import_row_errors`; indexes; partial unique committed SHA index; updated_at triggers; RLS/grants; SELECT policies; batch create/mapping/validation/status RPCs as needed; retention columns (`expires_at`, `storage_path`); service-role-only `pos_import_cleanup_expired_batch` RPC (deletes batch rows, writes the cleanup audit row, refused to authenticated); private Supabase bucket `pos-import` for the non-production driver (see B.4.1). | 288 present (`pos_can_manage`, `pos_audit_write`, `pos_settings`, 287 keys, 281 core/wrapper), 268 inventory tables. | Table existence, RLS enabled, no authenticated write privileges, SELECT scoping, FK/uniques/checks, partial unique index behavior, retention fields, RPC auth/audit/no sellable side effects. |
| **290** | `pos_import_commit_chunk` SECURITY DEFINER RPC: upsert inventory item + sellable + link + optional opening stock via public wrapper; idempotency; audit; row results. Commit RPC stays alone. | 289, 281 wrapper, 288 link/settings/helpers, 268 inventory tables. | Positive path per sellable type; inventory-only rows; draft_incomplete inventory-only path; SKU update no-duplicate; duplicate SKU in batch rejected; barcode/SKU conflict error; unknown section draft_incomplete; unknown service category warning; opening stock through wrapper only; stock_skipped_existing per-row message; no core grants; no products.stock_quantity writes; no product active by import; permission denial; cross-tenant denial; user-initiated commit never runs as service_role without user identity. |

### Mirror timestamps (recomputed after 288's `20261127200000`)

- 289 -> `supabase/migrations/20261127201000_migration_289_pos_import_staging.sql`
- 290 -> `supabase/migrations/20261127202000_migration_290_pos_import_commit.sql`

Re-check ordering/collisions before creating mirrors. Mirrors byte-identical, no rollback/verification mirrors.

### Verification / rollback / proof cases

- **Forward:** read-only preflight asserting 281/287/288 present, required helpers exist, expected ACLs, no conflicting 289/290 objects, the `pos.import.manage` key does not already exist, and no `pos-import` bucket exists. One transaction, with `NOTIFY pgrst, 'reload schema';` after COMMIT.
- **Rollback:** fail-closed, one transaction, no CASCADE, never touches `pos_audit_logs`. Locks the four import tables (ACCESS EXCLUSIVE) before the empty checks and compares exact function signatures, not only names. Refuses if any import batch, row, error or committed-file record exists (the committed-file rows are the permanent record), if any object is stored in the `pos-import` bucket, if any unexpected `pos_import_*` object exists, if any role other than the three built-ins (owner, admin, manager) holds `pos.import.manage` (disabled roles included), or if the key appears in `entity_role_permission_defaults`. Only then does it drop the objects, remove the three grants and remove the key. It never deletes the bucket: Supabase protect triggers reject a direct delete, which would undo the whole transaction, and the `storage.allow_delete_query` bypass is not used. An empty bucket is deleted by hand in the Dashboard afterwards (the new 289 preflight refuses while the bucket exists). Never restore 7-arg movement or touch 281/288 objects.
- **Verification:** read-only SQL checks for objects, grants, RLS enabled, policy USING conditions (not only count and roles), indexes, constraints (including the unique key (business_id, file_sha256) on `pos_import_committed_files`, the absence of the old partial committed-SHA index, and composite FKs), which column each SET NULL clears, exact function signatures, the pinned `search_path` value, column-level write grants (`has_any_column_privilege`), triggers enabled on the right tables, and no PUBLIC/anon/authenticated writes. New: the `pos.import.manage` key is active and held by exactly the three built-in roles right after apply.
- **Proof:** raw SQL proof rolled back. Must include:
  - **Permission cases:**
    - A custom cashier role holding both keys succeeds at its own branch and is refused at another branch.
    - A role with only the import key is refused. A role with only the inventory key is refused. A viewer is refused.
    - The branch-mismatch case uses the business owner, so the mismatch is the cause of the refusal.
    - A location with no branch; a location moved, inactive or gone.
    - View policies per branch, including other people's imports at an allowed location.
    - Empty status (`pos_import_bad_status`), the 25,000 error limit, the row size limit.
    - Refused test users must NOT be platform admins.
  - **No-permission user refused:** a user lacking the required keys at the branch of the location cannot create/commit/read an unauthorized batch; gets not-allowed.
  - **User-initiated commit never runs as service_role without the user's identity:** six concrete cases, each asserting the exact SQLSTATE and hint plus real row counts; a skipped case FAILS (hint names are fixed when 289/290 are drafted):
    - P1 commit as a user: `SET LOCAL ROLE authenticated` with that user's JWT subject, user passes `pos.import.manage` and `inventory_can_manage` at the location branch; commit one chunk; assert the row results and that the audit row's actor equals that user's id (not NULL, not a service identity). `SET LOCAL ROLE` alone leaves `auth.uid()` NULL, so set the JWT subject the same way the 281 proof does (read that proof before drafting).
    - P2 no permission: an authenticated user with neither permission is refused with `pos_forbidden`; zero rows written, zero audit rows.
    - P3 service_role without user identity: a service_role session with no user subject calls the commit RPC; it is refused by the commit RPC's own `auth.uid() IS NULL` check (`pos_audit_write` would not refuse it); zero rows written, zero audit rows.
    - P4 cross-tenant: a user who manages business A cannot commit a batch of business B; generic not-allowed.
    - P5 cleanup RPC: an authenticated user is refused; service_role succeeds on an expired non-committing batch, deletes it, and writes exactly one `pos_import_retention_cleanup` audit row with a NULL actor; a batch in status `committing` is skipped (zero deleted).
    - P6 cancel: cancelling a batch writes one `pos_import_batch_cancelled` audit row with the cancelling user as actor.
  - SKU rematch updates not duplicates.
  - Duplicate SKU in batch rejected.
  - Barcode ambiguity rejected; Q6 barcode matches item but SKU differs => error.
  - Invalid currency decimal rejected (D3).
  - Opening stock applied once through wrapper; prior movement => `stock_skipped_existing` with per-row message.
  - Q1: valid fundamentals but incomplete sellable => inventory item only, no sellable, no link, `draft_incomplete` listing missing fields; no placeholder content. Missing fundamentals => error.
  - Q4: unknown/missing menu section => `draft_incomplete`; never create section.
  - Q5: unknown service category => warning, category empty, never created.
  - Q3: product created `pending_review`, never active by import; publish column applies only to menu items/services.
  - Q8: product price fills `inventory_items.selling_price` only (report states online Stripe price still needed, no `stripe_price_id`). Menu item price fills `menu_items.price` and `inventory_items.selling_price` (missing or invalid => `draft_incomplete`). Service price fills `services.price` and `inventory_items.selling_price`.
  - Q9: inventory-item-only row supported; vehicles excluded/rejected.
  - Cross-tenant product/menu/service/location rejected.
  - Audit rows written and append-only.
  - No `inventory_apply_movement_core` EXECUTE granted to PUBLIC/anon/authenticated/service_role.
  - No direct INSERT/UPDATE/DELETE on staging tables for authenticated.

---

## G. Risks / open questions

### Risks

1. **Product required fields vs draft-incomplete (resolved by Q1).** Missing required DB product fields no longer create placeholder products. Rows with valid fundamentals but incomplete sellable create inventory item only, no sellable, no link, `draft_incomplete`. This avoids invalid DB inserts and placeholder content.
2. **Product insert RLS requires `status='pending_review'`.** Compatible with Q3. RPC still must be deliberate/audited; no import path may set product active.
3. **Product owner/business ownership rules live in app code.** Q2 sets `owner_id` to acting user; RPC must still validate business/tenant consistency.
4. **Stripe price gap.** Q8: for products the CSV price goes to `inventory_items.selling_price` only; report must state online price still needs Stripe price; no `stripe_price_id` in v1.
5. **Menu section required.** Q4: batch default existing section or CSV named existing section; unknown/missing => `draft_incomplete`; never create.
6. **Opening stock double-apply.** Prior movement at location => `stock_skipped_existing` with per-row message.
7. **Wrapper permission/scope.** User-initiated commit must preserve user identity; never run as service_role without user identity.
8. **Large CSV parse/memory.** Server-side only, strict limits.
9. **XLSX supply chain.** Decision 5 unchanged; no SheetJS.
10. **Retention cleanup.** Must not delete active committing batches; must remove private storage objects and staging rows after 30 days; keep minimal audit metadata.

### Open questions

| Q | Status | Decision |
|---|---|---|
| Q1 | **DECIDED** | Valid inventory fundamentals but incomplete sellable -> create inventory item only, no sellable, no link, `draft_incomplete` listing missing fields; missing fundamentals (no SKU and no unique barcode, or no name) -> error. No placeholder content ever. |
| Q2 | **DECIDED** | `products.owner_id` = acting user. |
| Q3 | **DECIDED** | Products created `pending_review` and never set active by import; `publish` column applies only to menu items and services (`is_active` true/false). |
| Q4 | **DECIDED** | Menu section: batch selects one existing default section; CSV `section` column may name another existing one; never create sections; unknown or missing section -> `draft_incomplete`. |
| Q5 | **DECIDED** | Service category: unknown name -> warning, category left empty, never created. |
| Q6 | **DECIDED** | Barcode matches one item but SKU differs -> error. |
| Q7 | **DECIDED** | `item_type`: `product` for product and menu sellables, `supply` for services unless an `item_type` column is given; validate against CHECK list. |
| Q8 | **DECIDED** | Price: products fill `inventory_items.selling_price` only (online price still needs a Stripe price; no `stripe_price_id` in v1); menu items and services also fill their own `price` column (menu item price is NOT NULL) as well as `inventory_items.selling_price`. See Q8 above. |
| Q9 | **DECIDED** | Scope: `product`, `menu_item`, `service`, and inventory-item-only rows; vehicles excluded. |
| Q10 | **DECIDED** | Server action loops chunks of 200, resumable by batch id. |

No open owner questions remain from Q1-Q10. Implementation still requires the normal pre-migration gates: full cross-branch/worktree number check, owner approval of this appendix as DDL/RLS gate, and proof/verification scripts before any SQL is written.

---

## H. What I inspected (evidence)

- Worktree: `C:\Users\Youngyz\aldriva-pos-import-design`, `git fetch origin`, `git worktree add ... origin/staging`, HEAD `983cc7352`.
- Docs: `docs/handoff/pos-phase1-appendix.md`, `docs/handoff/pos-design.md` (§5 money, Appendix A, D3, D6, gates/risks).
- Migrations: 268/269/281/287/288 forward SQL read; 287/288 patterns used for RLS/grants/audit/guards.
- Schema/rules: products 37/38/116/128; menu/services 136/170/182/219/220/222/261; vehicles 224; inventory 268/269.
- Code: `lib/actions/products.ts`, `lib/actions/menus.ts`, `lib/actions/services.ts`, `lib/website-embeds.ts`, `lib/website-catalog-adapter.ts`, `lib/storefront-browse.ts`.
- Number check: no `migration_289-293` on `origin/staging` db/supabase paths at inspection time; full cross-ref/worktree check still required before taking numbers.

*End of proposed appendix. No SQL files written. No DB changes.*