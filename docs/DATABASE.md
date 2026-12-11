# Aldriva — Database Architecture, Schema Reference & Migrations

> **Status**: Verified Technical Reference  
> **Canonical Migration Source**: `db/` (Migrations 1 to **203**)
> **Database Engine**: PostgreSQL 15+ (Supabase Managed)  
> **Last Updated**: 2026-10-29. Latest authored forward migration: **203** (online-payment gate for courier dispatch). Migrations 202 and 203 are local drafts and were not applied. Migration 203 preserves migration 201's no-ETA, uncapped dispatch and nullable ASAP expiry, and gates dispatch, feed, refresh, and claim on paid online orders. Read-only staging checks and owner reports recorded migration 200 as applied and migration 201 as applied; the project does not record manual SQL Editor applications in MCP migration history. **There is no `schema_migrations` table**, so application status is established from live definitions/logs or owner report. Migration-number reservations live in §5 below and `docs/HANDOFF.md` §6.

---

## 1. Migration System & Canonical Source

Aldriva maintains two migration tracks:
1. **Canonical Source (`db/`)**: Contains all sequential `migration_NNN_*.sql` files and their corresponding `_rollback.sql` twins. This is the authoritative reference for all schema changes.
2. **Supabase CLI Mirror (`supabase/migrations/`)**: Timestamped CLI-compatible mirrors of migrations (contains NO rollback scripts). Note: `db/` is the sole source of truth; CLI mirrors are optional.

---

## 2. Existing Database Schema by Domain

```
                                      ┌────────────────────────┐
                                      │      auth.users        │
                                      └───────────┬────────────┘
                                                  │ 1:1
                                                  ▼
┌───────────────────────────────┐     ┌────────────────────────┐
│         entity_members        │◄────┤        profiles        │
│ - organizer_id (FK)           │     │ - role (admin/user/org)│
│ - user_id (FK)                │     │ - status (active/del)  │
│ - role (owner..viewer)        │     └────────────────────────┘
└───────────────┬───────────────┘
                │ N:1
                ▼
┌──────────────────────────────────────────────────────────────┐
│                    ORGANIZERS (organizers.id)                │
│                 Canonical Entity / Tenant Root               │
└───────┬───────────────┬───────────────┬───────────────┬──────┘
        │               │               │               │
        ▼               ▼               ▼               ▼
┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│    events    │ │ fundraisers  │ │  businesses  │ │   products   │
└───────┬──────┘ └───────┬──────┘ └──────────────┘ └───────┬──────┘
        │                │                                 │
        ▼                ▼                                 ▼
┌──────────────┐ ┌──────────────┐                  ┌──────────────┐
│   tickets    │ │  donations   │                  │product_assets│
│  & seating   │ │  & ledger    │                  │  & downloads │
└──────────────┘ └──────────────┘                  └──────────────┘
```

### A. Identity, Profiles & Multi-Tenant Entities
- **`profiles`**: User identity extension (`role`: `admin` | `organizer` | `user`; `status`: `active` | `suspended` | `pending_deletion` | `purged`; `deleted_at`, `purge_at`).
- **`organizers`**: Canonical tenant entity. Stores brand name, slug, bio, social links, verification status, and stripe account configuration.
- **`entity_members`**: Organization team memberships (`organizer_id`, `user_id`, `role`: `owner` | `admin` | `manager` | `editor` | `finance` | `viewer`).
- **`organizer_status_audit`**: Audit trail of verification tier changes.

### B. Events, Seating, Invitations & Door Check-in
- **`events`**: Event listings (`organizer_id`, title, slug, venue, coordinates, start/end dates, banner, ticketing settings).
- **`tickets`**: Ticket tiers (`event_id`, name, price, capacity, stock, sales window).
- **`ticket_orders`**: Purchase records (`event_id`, `ticket_id`, buyer name/email, payment ID, total amount, status).
- **`ticket_instances`**: Individual ticket units (`order_id`, `ticket_id`, `seat_id`, unique `qr_code`, security hash, check-in status).
- **`ticket_checkins`**: Door scan log (`ticket_instance_id`, `scanned_by`, scanned timestamp, door location).
- **`ticket_checkin_conflicts`**: Offline scanner conflict log for duplicate or out-of-order scans.
- **`venue_layouts`**: SVG canvas configuration and coordinate boundaries.
- **`seats`**: Discrete seating units (`venue_layout_id`, table number, seat label, status, price override, hold expiration).
- **`event_team_members`**: Event-specific staff permissions (`owner`, `manager`, `scanner`, `checkin`).
- **`event_invitations`**: Guest invitation lifecycle (`event_id`, recipient email, token, RSVP status).
- **`ticket_templates` & `invitation_templates`**: Visual design customizations for printed/digital tickets and invitations.

### C. Fundraising, Donations & Beneficiary Ledger
- **`fundraisers`**: Crowdfunding campaigns (`organizer_id`, goal, raised, title, story, status, beneficiary details).
- **`donations`**: Donation transaction log (donor name, email, amount, fee, payment intent ID, anonymous flag).
- **`recipients`**: Managed payout recipient entities.
- **`recipient_ledger_entries`**: Immutable double-entry financial ledger for allocated campaign funds.
- **`beneficiaries` & `beneficiary_accounts`**: Third-party claim tokens and payout routing accounts.
- **`fundraiser_updates` & `fundraiser_media`**: Campaign progress timeline and media assets.

### D. Digital Products & Marketplace Shop
- **`products`**: Product listings (`seller_id`, `business_id`, name, slug, description, `product_type`: `ebook` | `template` | `audio` | `video` | `bundle` | `software` | `ticket_addon` | `voucher` | `other`, price, stock).
- **`product_orders`**: Purchase transactions (buyer details, payment rail, fulfillment status).
- **`product_assets`**: Digital deliverable metadata (file key in private `product-assets` bucket, file size, mime type).
- **`product_downloads`**: Tokenized download access log with rate limiting and expiration timestamps.

### E. Business Directory & Editorial Publishing
- **`businesses`**: Business listings (`owner_id`, name, slug, industry, `category`, `business_type` (taxonomy `lib/business-taxonomy.ts`, migration 132), listing tier, stripe/crypto subscription IDs). `business_branches` (migration 132) 1:N branches (`business_id`, `label`, `address`, `is_main`, `status` `active|archived`, RLS owner-managed).
- **`events`**: Extended with `subcategory` text (migration 133, taxonomy `lib/event-taxonomy.ts`, indexes `category`/`subcategory`).
- **`profiles`**: Extended with `locale` text (migration 135, `next-intl` i18n, `messages/en.json`/`fr.json`).
- **`homepage_promotions`**: Promotions for `app/page.tsx` (migration 134).
- **`articles`**: Editorial articles (`owner_id`, `organizer_id`, `business_id`, title, slug, body, status, categories, audio linkage).
- **`article_audios`**: NVIDIA TTS synthesized audio waveforms and paragraph timing maps.

### F. Multi-Tenant AI & Messaging Foundations
- **`connected_accounts`**: Social channel connections (Meta, WhatsApp, TikTok, Shopify) linked to `organizers.id`.
- **`channel_assets`**: Pages, phone numbers, and ad accounts belonging to connected accounts.
- **`customer_identities`**: External customer identities linked across channels.
- **`conversations` & `messages`**: Channel message threads distinct from AI assistant chats.
- **`ai_provider_configs`**: Tenant-specific AI model preferences and encrypted API configurations.
- **`ai_tool_invocations`**: Audit log of tenant AI tool executions.
- **`ai_guard_rejections`**: Audit log of prompt injection and PII filter rejections.
- **`ai_content_items`**: AI-generated social captions and marketing snapshots.
- **`ai_knowledge_docs`**: Grounded platform knowledge base and brand accuracy rules.

### G. Tenant Websites & CMS Foundation (migrations 125–131)
- **`tenant_websites`**: Branded mini-website configuration 1:1 `organizers(id)` (`tenant_id`, `slug`, `site_title`, `site_tagline`, `theme_config`, `header_config`, `footer_config`, `seo_title`, `seo_description`, `seo_og_image`, `status` `draft|published|archived`, `metadata JSONB` (migration 130, `websiteCategory` + `templateId/templateVersion` + `creationRequestId`, GIN index, default `'{}'`)).
- **`website_pages`**: Multi-page content (`website_id`, `title`, `slug`, `is_home`, `blocks JSONB`, `sort_order`, `status`, SEO). `UNIQUE(website_id,slug)` + `uq_website_pages_single_home`.
- **`website_navigation`**: Header hierarchy (`website_id UNIQUE`, `items JSONB`).
- **`website_page_drafts`**: Draft vs live (`page_id PK`, `blocks JSONB`, `version INTEGER`, `updated_at`, RLS tenant-isolated, trigger `update_website_page_drafts_updated_at`, migration 129).
- **RLS & Role Enforcement (migration 126)**: SELECT/INSERT/UPDATE allow `editor`; DELETE restricted to `owner|admin|manager`.
- **Atomic Instantiation (migration 131)**: `create_website_from_template(website_id, tenant_id, slug, site_title, …, pages JSONB, navigation JSONB)` — transactional `tenant_websites` + `website_pages` + `website_page_drafts` + `website_navigation`, `ON CONFLICT (tenant_id) DO NOTHING` + `creationRequestId` idempotency, `SECURITY DEFINER` + `search_path=public,pg_temp` + `REVOKE/GRANT service_role`.

---

## 3. Core Database Functions & RPCs

- `is_entity_member(p_organizer_id UUID, p_roles TEXT[])`: Security definer checking user membership across entity tiers.
- `create_website_from_template(… JSONB)`: Transactional RPC (migration 131) — atomic `tenant_websites`+`website_pages`+`website_page_drafts`+`website_navigation`, `ON CONFLICT (tenant_id) DO NOTHING` + `creationRequestId` idempotency, `SECURITY DEFINER` pinned `search_path`.
- `publish_page_draft(p_page_id UUID, p_expected_version INTEGER)`: Atomic publish with `40001` TOCTOU version check, `REVOKE/GRANT service_role` (migration 129).
- `record_product_paid_and_credit(...)`: Idempotent RPC executing product stock decrement, order fulfillment, and ledger crediting.
- `check_in_ticket(p_qr_code TEXT, p_scanned_by UUID, ...)`: Validates ticket instance authenticity, checks previous check-ins, and records entry.
- `trg_update_fundraiser_raised()`: Trigger automatically synchronizing fundraiser `raised` totals upon successful donation insert.
- `handle_new_user()`: Auth trigger provisioning a matching `profiles` record upon Supabase Auth signup.

---

## 4. Future Planned Database Schema

The following tables are planned for future phases (DO NOT create before respective phase commences). **Numbers here are indicative only — always assign the real number from the register in §5.**
- **Bookings scheduling (Phase 7 — see `docs/phases/phase-07-bookings.md`)**: `booking_resources`, `availability_rules`, `time_slots`. (`reservations` already exists via migration 176.)
- **Developer platform (Phase 9)**: `api_keys` + scopes.
- **Webhooks (Phase 10)**: `webhook_subscriptions`, delivery attempts/dead-letter.
- **POS Integration (Phase 11)**: `pos_connections`, normalized sales (per vendor adapter).
- **Custom domains (Phase 12)**: domain + verification records per tenant.
- **Business ERP (Phase 8)**: shift rosters, inventory movements.
- **External AI (Phase 14)**: third-party app/OAuth registry, tool manifests.

> **Historical note (pre-2026-10-20):** the original text here said "Services & Menus (Phase 5 — next migration 136)" and described 130–136 as pending/partially applied. That is now **out of date**: 136 is verified applied on staging, 137+ exist, and the latest forward migration is **185**. The old planned names `migration_128`–`139` are **all consumed** by unrelated migrations (VERIFIED — e.g. 128 = website drafts, 130 = website category, 132 = business branches, 139 = AI tool registry).

---

## 5. Migration Register & Number Reservations (139 → 201)

**Rule:** before writing a migration, list `db/` and `supabase/migrations/` **in every worktree and on every branch** (`git worktree list`, `git ls-tree`), take the next free number, and add a row to this table and to `docs/HANDOFF.md` §6.

**Applied-on-staging status** (owner-reported; no `schema_migrations` table): **134, 136, 170, 171, 177, 181, 182, 183, 185, 186 = reported applied.** The owner specifically confirms migration 186 was verified. **184 = approved, not applied.** Everything else = **UNKNOWN**.

| # | Forward file (`db/`) | Rollback twin | Supabase mirror | Applied on staging |
|---|---|---|---|---|
| 139 | `migration_139_tool_registry.sql` | yes | yes | UNKNOWN |
| 140 | `migration_140_agent_registry.sql` | yes | yes | UNKNOWN |
| 141 | `migration_141_knowledge_foundation.sql` | yes | yes | UNKNOWN |
| 142 | `migration_142_agent_runtime.sql` | yes | yes | UNKNOWN |
| 143 | `migration_143_sentinel_events.sql` | yes | yes | UNKNOWN |
| 144 | `migration_144_sentinel_events_fixes.sql` | yes | yes | UNKNOWN |
| 145 | `migration_145_qa_execution.sql` | yes | yes | UNKNOWN |
| 146 | `migration_146_background_execution.sql` | yes | yes | UNKNOWN |
| 147 | `migration_147_exec_smoke_notify.sql` | yes | yes | UNKNOWN |
| 148 | `migration_148_approval_gated_call_text.sql` | yes | yes | UNKNOWN |
| 149 | `migration_149_agent_memory.sql` | yes | yes | UNKNOWN |
| 150 | `migration_150_memory_hardening.sql` | yes | yes | UNKNOWN |
| 151 | `migration_151_workforce_rls_narrowing.sql` | yes | yes | UNKNOWN |
| 152 | `migration_152_studio_chat_persistence.sql` | yes | yes | UNKNOWN |
| 153 | `migration_153_workforce_grant_hardening.sql` | yes | yes | UNKNOWN |
| 154 | `migration_154_invitation_pages.sql` | yes | yes | UNKNOWN |
| 155 | `migration_155_event_kind.sql` | yes | yes | UNKNOWN |
| 156 | `migration_156_invitation_share_link.sql` | yes | yes | UNKNOWN |
| 157 | `migration_157_public_media_r2.sql` | yes | yes | UNKNOWN |
| 158 | `migration_158_media_buckets_setup.sql` | yes | yes | UNKNOWN |
| 159 | `migration_159_product_asset_storage_provider.sql` | yes | yes | UNKNOWN |
| 160 | `migration_160_public_media_quota_and_targets.sql` | yes | yes | UNKNOWN |
| 161 | `migration_161_configurable_public_media_quota.sql` | yes | yes | UNKNOWN |
| 162 | `migration_162_event_memories.sql` | yes | yes | UNKNOWN |
| 163 | `migration_163_unified_template_rpc.sql` | yes | yes | UNKNOWN |
| 164 | `migration_164_event_staff_labels_badges.sql` | yes | yes | UNKNOWN |
| 165 | `migration_165_event_staff_badge_hardening.sql` | yes | yes | UNKNOWN |
| 166 | `migration_166_invite_token_hash.sql` | yes | yes | UNKNOWN |
| 167 | `migration_167_invitation_music_links.sql` | yes | yes | UNKNOWN |
| 168 | `migration_168_website_content_store.sql` | yes | yes | UNKNOWN |
| 169 | `migration_169_business_offerings.sql` | yes | yes | UNKNOWN |
| 170 | `migration_170_menu_ordering_data.sql` | yes | yes | **applied** |
| 171 | `migration_171_orders.sql` | yes | yes | **applied** |
| 172 | `migration_172_notification_checks_widen.sql` | yes | yes | UNKNOWN |
| 173 | `migration_173_order_online_payment.sql` | yes | yes | UNKNOWN |
| 174 | `migration_174_order_timing.sql` | yes | yes | UNKNOWN |
| 175 | `migration_175_owner_managed_delivery.sql` | yes | yes | UNKNOWN — forward+rollback have **uncommitted edits** (idempotent forward, guard rollback); `db/migration_175_rollback.sql` is an untracked duplicate |
| 176 | `migration_176_reservations.sql` | yes | yes | UNKNOWN |
| 177 | `migration_177_store_promo_codes.sql` | yes | yes | **applied** |
| 178 | `migration_178_universal_page_blocks.sql` | yes | yes | UNKNOWN |
| 179 | `migration_179_romantic_envelope_presets.sql` | yes | yes | UNKNOWN |
| 180 | `migration_180_botanical_reverie.sql` | yes | yes | UNKNOWN |
| 181 | `migration_181_luxe_editorial_invitation_card.sql` | yes | yes | **applied** |
| 182 | `migration_182_menu_option_groups.sql` | **NO ROLLBACK TWIN** | yes | **applied** |
| 183 | `migration_183_menu_option_assignment_cleanup.sql` | yes | yes | **applied** |
| 184 | `migration_184_menu_promotions.sql` | yes | yes | **approved, not applied** (SHA-256 `30fb2d16…5482`) |
| 185 | `migration_185_kitchen_worker_access.sql` | yes | **no mirror** | **Applied on staging per owner report**; not independently queried (owner applies SQL manually) |
| 186 | `migration_186_courier_offers.sql` | yes | **no mirror** | **Applied and verified on staging per owner report**; not independently queried (owner applies SQL manually); rollback, staging cleanup, pre/post-checks, and claim-race SQL included |
| 187 | `migration_187_cook_performance.sql` | yes | no mirror | Owner-reported applied; not independently queried |
| 188 | `migration_188_evergreen_envelope_rsvp.sql` | yes | no mirror | Authored, not applied; paired rollback exists; owner applies manually |
| 189 | `migration_189_courier_pickup_workflow.sql` | yes | `20261022120000_migration_189_courier_pickup_workflow.sql` | **Applied on staging per owner report** |
| 190 | `migration_190_delivery_live_gps.sql` | yes | `20261022130000_migration_190_delivery_live_gps.sql` | Applied on staging per owner report |
| 191 | `migration_191_courier_performance_and_rating.sql` | yes | `20261022140000_migration_191_courier_performance_and_rating.sql` | Authored forward + rollback; mirror exists; owner applies manually |
| 192 | `migration_192_early_courier_dispatch.sql` | yes | `20261024000000_migration_192_early_courier_dispatch.sql` | Owner reports applied on staging and read-only postchecks passed; not independently queried in this session; guarded rollback exists |
| 193 | `migration_193_event_team_members_active_user_index.sql` | yes | `20261024010000_migration_193_event_team_members_active_user_index.sql` | Staging status unknown |
| 194 | `migration_194_staging_drift_sync.sql` | yes | `20261024020000_migration_194_staging_drift_sync.sql` | Staging status unknown |
| 195 | `migration_195_event_team_invitations_phone.sql` | yes | `20261024020001_migration_195_event_team_invitations_phone.sql` | Staging status unknown |
| 196 | `migration_196_event_staff_sessions.sql` | yes | `20261024020002_migration_196_event_staff_sessions.sql` | Staging status unknown |
| 197 | `migration_197_event_ticket_scan_attempts.sql` | yes | `20261027010000_migration_197_event_ticket_scan_attempts.sql` | Staging status unknown |
| 198 | `migration_198_table_and_menu_qr_codes.sql` | yes | `20261027180000_migration_198_table_and_menu_qr_codes.sql` | Schema verified read-only; application status not recorded in a migration table |
| 199 | `migration_199_atomic_table_settlement_and_order_ledger.sql` | yes | `20261028120000_migration_199_atomic_table_settlement_and_order_ledger.sql` | Staging status unknown |
| 200 | `migration_200_courier_offer_insert_fix.sql` | yes | `20261028200000_migration_200_courier_offer_insert_fix.sql` | **Applied on staging**; corrected five-column insert confirmed in the live dispatcher |
| 201 | `migration_201_courier_dispatch_recovery.sql` | yes, guarded | `20261028210000_migration_201_courier_dispatch_recovery.sql` | Applied on staging per owner report; live index/feed checked read-only; no order-data backfill |
| 202 | `migration_202_dispatch_ready_deliveries_after_courier_completion.sql` | yes, guarded | `20261028220000_migration_202_dispatch_ready_deliveries_after_courier_completion.sql` | Local draft; **not applied**; includes READY in completion fanout |
| 203 | `migration_203_gate_courier_dispatch_on_online_payment.sql` | yes, blocked rollback | `20261029001705_migration_203_gate_courier_dispatch_on_online_payment.sql` | Local draft; **not applied**; gates dispatch/feed/refresh/claim and redispatches when paid |
| 212 | `migration_212_scan_codes.sql` | yes | `20261102000000_migration_212_scan_codes.sql` | Local draft; **not applied**; scan code registry (issuance only), see DEC-0063 |
| 216 | `migration_216_reservation_booking_schema.sql` | yes | `20261105000000_migration_216_reservation_booking_schema.sql` | Local draft; **not applied**; reservation booking schema (staff, resources, services, deposits, pending_hold, lock reconciliation), see `docs/HANDOFF.md` §6 |
| 217 | `migration_217_reservation_booking_details.sql` | yes | `20261105000001_migration_217_reservation_booking_details.sql` | Applied by owner; status: applied by owner, pending verification. Independent of migration 216; only needs the public.reservations table; no index. Adds `reservations.booking_details` jsonb NOT NULL DEFAULT '{}'::jsonb with column comment; keys: service_type, alt_starts_at, terms_accepted_at, marketing_opt_in |
| 219 | `migration_219_services_price_nullable.sql` | yes | `20261105000003_migration_219_services_price_nullable.sql` | Written; owner applies by hand. Makes `services.price` nullable (NULL = no listed price / "Price on request"). Independent of migration 216/218; only needs the public.services table. |
| 281 | `migration_281_pos_prerequisites.sql` | yes (`_rollback`, fail-closed; `_verification` read-only) | `20261127130000_migration_281_pos_prerequisites.sql` | **Applied by hand on staging 2026-11-28 (owner-verified).** Verification 27/27 true; role proof 30/30 passed (rolled back). POS/supply shared prerequisite: `staff_permissions_domain_check` 17 to 20 values (adds `supply`, `pos`, `loyalty`); 7-arg `inventory_apply_movement` replaced by a 9-arg core (no client grants) plus a public 9-arg wrapper. Staging only; no production rollout. |
| 297 | `migration_297_homepage_hero_cards.sql` | yes (`_rollback`) | `20261204000000_migration_297_homepage_hero_cards.sql` | Owner reports manual application to `qyodwnefnploexgrbuhr`; not independently queried. Separate ten-slot table; URL validation, shared updated-at trigger, active-admin profile policy, and no schedule index. The updated proof runner reads this migration but has not been executed; the agent did not access or change any database. |
| 307 | `migration_307_homepage_hero_cards_30_slots.sql` | yes (fail-closed) | `20261205000000_migration_307_homepage_hero_cards_30_slots.sql` | **Not applied.** Replaces only the existing slot check with `slot BETWEEN 1 AND 30`; leaves RLS, access rules, and table fields unchanged. Rollback refuses while any slot above 10 exists. |
| 308 | `migration_308_homepage_hero_requests.sql` | yes (fail-closed) | `20261205010000_migration_308_homepage_hero_requests.sql` | **Draft only; not applied.** Adds the link-only `homepage_hero_requests` schema, own-row user insert/read, active-admin read/update, one pending request per user/link, a five-per-24-hour insert trigger, and the admin notification type. Rollback: `db/migration_308_homepage_hero_requests_rollback.sql`. |
| 310 | `migration_310_restore_profiles_signup_trigger.sql` | see staging branch | staging commit `5052a841` | Authored on staging; application status not independently verified. |
| 311 | `migration_311_homepage_hero_requester_media.sql` | `migration_311_homepage_hero_requester_media_rollback.sql` | `20261206010000_migration_311_homepage_hero_requester_media.sql` | **Draft only; not applied.** Adds requester-owned processed media/title, accepted/published states, and a pending-request cap. Supabase forward mirror SHA-256 verified identical. |
| 312 | migration_312_business_profile_fields.sql | migration_312_business_profile_fields_rollback.sql | 20261206020000_migration_312_business_profile_fields.sql | Draft only; not applied. Adds business hero image, alt text, and tags constrained to eight unique values of up to 30 characters. Existing RLS and grants are unchanged; the Supabase forward mirror is byte-identical. Live remote-ref fetch was unavailable during drafting. |
| 317 | `migration_317_multi_photo_foundation.sql` | yes (fail-closed) | `20261208000000_migration_317_multi_photo_foundation.sql` | **Draft only; not applied.** Adds `vehicle_categories.photo_urls`, `menu_items.image_urls`, and `services.image_urls`; validates up to eight unique trimmed HTTPS URLs; backfills only valid legacy covers. Existing cover columns, RLS, and grants are unchanged. Local all-ref/worktree scan found 316 highest; live origin fetch failed. |
| 318 | `migration_318_rental_pay_at_pickup.sql` | yes | `20261209000000_migration_318_rental_pay_at_pickup.sql` | Owner reports applied on staging (per register history). |
| 319 | `migration_319_item_photo_details_location_booking_lookup.sql` | yes (fail-closed) | `20261209010000_migration_319_item_photo_details_location_booking_lookup.sql` | Authored/mirrored on staging. |
| 320 | `migration_320_pos_busy_registers.sql` | yes (fail-closed) | `20261209020000_migration_320_pos_busy_registers.sql` | **Drafted, not applied.** Read-only `pos_list_busy_registers` (ids only, branch-aware, authenticated-only). Apply by hand to staging; picker busy-badge code depends on it. |
| 321 | `migration_321_pos_void_sale.sql` | yes (fail-closed) | `20261209030000_migration_321_pos_void_sale.sql` | **Applied by hand on staging (owner-confirmed).** Manager void for a completed POS sale while its shift is open; restocks tracked, non-anomaly stock-applied lines through `inventory_apply_movement_core`; records sale status + audit only (no `pos_sale_items` mutation). |
| 322 | `migration_322_pos_refunds.sql` | yes (fail-closed) | `20261210000000_migration_322_pos_refunds.sql` | **Drafted, not applied.** POS refunds (immutable tables + RLS manager-select), `pos_refund_sale` (idempotent/replay-safe, shift/sale/balance lock order, partial lines, method cap <= captured, restock clean tracked lines, status partially_refunded/refunded, audit), and `pos_close_shift` expected-cash formula updated to include completed/partially_refunded/refunded minus cash refunds from shift. Apply by hand to staging; refund UI not built. |
| 323 | `migration_323_pos_cash_movements.sql` | yes (fail-closed) | `20261211000000_migration_323_pos_cash_movements.sql` | **Applied by hand on staging (owner-verified).** Adds `pos_cash_movements` (immutable, branch-aware, RLS select for own cashier/manager), `pos_record_cash_movement` (idempotent, open-shift-only, cashier-own or manager), and replaces `pos_close_shift` / `pos_refund_sale` expected-cash formulas to include cash pay-ins minus pay-outs (`opening_float + cash_sales - cash_refunds + cash_pay_ins - cash_pay_outs`). Rollback refuses if any movement exists. |
| 324 | `migration_324_pos_sales_report.sql` | yes (fail-closed) | `20261212000000_migration_324_pos_sales_report.sql` | **Drafted, not applied.** Read-only `pos_get_pos_sales_report` (business-timezone window, branch/register/cashier filters, per-branch `pos.reports.view` or `pos_can_manage`, currency blocks, refunds by refund date, voids separate, payment/refund methods, cash pay in/out, best sellers) and `pos_get_pos_sales_report_context` (timezone, currency, branches, registers, cashiers). Cashier filtering follows the original sale's cashier for refunds; best sellers exclude any line refunded in the window. Session-client only; revokes PUBLIC/anon/service_role. Apply by hand to staging; the report UI depends on it. |
| 321 | `migration_321_pos_void_sale.sql` | yes (fail-closed) | `20261209030000_migration_321_pos_void_sale.sql` | **Drafted, not applied.** Manager void for a completed POS sale while its shift is open; restocks tracked, non-anomaly stock-applied lines through `inventory_apply_movement_core`; records sale status + audit only (no `pos_sale_items` mutation). Apply by hand to staging; POS UI depends on it. |

**POS shift reopening (record):** Closed/force-closed POS shifts will not be reopened. `pos_shifts` is immutable after close by guard trigger and state constraints; refunds/voids use the existing open-shift and original-shift rules instead of reopening.

**Catch-up note (updated 2026-12-06):** this table was last maintained through 219; rows 220-280 remain unbackfilled here (see `docs/HANDOFF.md` §6). Rows 307-311 are listed above. Migration 311 is a draft only and was not applied. The 2026-12-06 all-ref/worktree scan found 310 as latest before this assignment; 312 is next after a fresh scan.

**Latest allocation update (2026-12-08):** local scan across 251 refs and 110 worktrees found migration 316 highest; migration 317 is a draft only. The live remote branch lookup failed, so recheck against origin before any later allocation.
| 307 | Homepage hero workstream | unverified | unverified | Reserved elsewhere in the 2026-12-05 read-only cross-ref/worktree scan; application status unknown. |
| 308 | Homepage hero workstream | unverified | unverified | Reserved elsewhere in the 2026-12-05 read-only cross-ref/worktree scan; application status unknown. |
| 309 | `migration_309_bachs_donation_recovery.sql` | yes, fail-closed | `20261205020000_migration_309_bachs_donation_recovery.sql` | Owner reports manually applied and structurally verified in Supabase; not independently queried in this session. Mirror SHA-256 verified byte-identical. Do not reapply or edit the migration. |

**Catch-up note (updated 2026-12-05):** this table was previously maintained through 219; rows 220-280 remain unbackfilled here (see `docs/HANDOFF.md` §6). Row 281 and the later 307-309 allocations are recorded above. Migration status for 307-309 has not been independently checked against any live database; 309 is definitely not applied by this task. A fresh cross-ref/worktree audit is required before choosing a later number; 310 is only a candidate, with the open-ended 287+ POS reservation requiring owner coordination.

Open item (capacity / v_current_covers): `confirm_reservation_with_capacity` (migration 204, applied) and `approve_reservation_change_with_capacity` (migration 206, applied) sum covers inline without filtering `booking_type`, so appointment rows are capacity-checked and consume table seats. The fix is migration 218. Unapplied migration 216 redefines both functions and must include the same fix before it is ever applied. The `general_booking_form` block must not be enabled for any live business until migration 218 is applied.

**Number reservations by owner/workstream:** 182–184 = menu options & promotions; 185–187 = kitchen & delivery; 188 = Evergreen Envelope RSVP; 189 = courier pickup workflow; 190 = live GPS and transit tracking; 191 = courier performance and rating; 192 = early courier dispatch; 193–197 = event staff and scan tracking; 198–199 = table/menu QR and settlement; 200 = courier dispatch insert repair; 201 = courier dispatch timing redesign; 202 = READY dispatch after completion; 203 = online-payment gate; 204-206 = reservation capacity/notes/change-requests (see `docs/HANDOFF.md` §6); 212 = scan code registry; 216 = reservation booking schema; 217 = reservation booking details (booking_details jsonb). **Rows 207-211 and 213-215 are missing from this table** (207-211 authored on `feat/guest-scanner`/sibling branches; 213-214 not found; 215 taken by another agent) — flagged for the owner, not backfilled by this change. Older “Next free = 218” wording is obsolete; see the migration register and `docs/HANDOFF.md` §6 before choosing another number.

### Read-only verification queries (no `schema_migrations` table)

Run these on staging to confirm live state before trusting the UNKNOWN rows (SELECT-only; they make no changes):

```sql
-- Which of our known tables actually exist (proves selected migrations ran)
SELECT c.relname AS table_name
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('orders','reservations','store_promo_codes','menu_option_groups',
                    'menu_options','menu_item_option_groups','menu_promotions',
                    'business_kitchens','business_workers','business_worker_invitations',
                    'business_worker_sessions','business_kitchen_display_links')
ORDER BY c.relname;

-- Migration 175 CHECK shape (proves which 175 variant is live)
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.orders'::regclass
  AND conname LIKE 'orders_rider%';

-- RLS posture on the newest tables (should be enabled; no anon/authenticated DML grants)
SELECT c.relname, c.relrowsecurity AS rls_enabled
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname LIKE 'business_worker%';
```

## Fundraiser currency — migration 315 draft (2026-12-07)

Migration 315 adds `fundraisers.currency` with a USD default and a format CHECK, prevents changing it after a donation or Bachs job exists, replaces the Bachs processing-job currency CHECK with the same three-letter format rule, and updates the enqueue RPC's currency validation. The forward migration, rollback, and byte-identical Supabase mirror are drafts; no SQL was applied. Its allocation followed a successful fetch and scan of 288 refs: 314 was latest and no 315+ migration existed. See the full register update and Phase 1 evidence in `docs/HANDOFF.md` §6 and `docs/phases/phase-fundraiser-currency.md`.

| # | Forward file (`db/`) | Rollback twin | Supabase mirror | Applied |
|---|---|---|---|---|
| 313 | `migration_313_business_profile_hours_gallery_social.sql` | yes | `20261207000000_migration_313_business_profile_hours_gallery_social.sql` | UNKNOWN |
| 314 | `migration_314_bachs_claim_job_by_id.sql` | yes | `20261207010000_migration_314_bachs_claim_job_by_id.sql` | No — draft per `docs/HANDOFF.md` |
| 315 | `migration_315_fundraiser_currency.sql` | yes | `20261207020000_migration_315_fundraiser_currency.sql` | No — draft |


