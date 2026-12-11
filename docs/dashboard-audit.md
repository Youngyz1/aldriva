# Business Dashboard Codebase Audit

**Audited:** 2026-12-10  
**Scope:** Static source and migration review of the Corbel reference at C:/Users/Youngyz/design-reference/corbel-sales-dashboard.tsx.txt and this repository. Read-only audit. No tests, browser session, environment values, database, migrations, installs, or commits were used. **Live staging/production schema and sample data are not verified.**

## 1. Stack

| Area | Finding | Evidence |
|---|---|---|
| Framework and router | Next.js App Router; route modules are in app/. The root request entry is proxy.ts, not middleware.ts. package.json pins Next 16.4.6, while AGENTS.md says 16.4.3; package.json is the installed project declaration and the discrepancy should be reconciled in docs. | package.json, proxy.ts, app/ |
| React | React 19.2.4. | package.json |
| TypeScript | TypeScript is declared as ^5; the exact resolved compiler version was not checked. TSX is used throughout app/ and components/. | package.json, tsconfig.json |
| Tailwind | Tailwind CSS v4 with CSS-first setup. app/globals.css imports tailwindcss and postcss.config.mjs uses the Tailwind PostCSS plugin. There is no tailwind.config file in the root inventory. | package.json, app/globals.css, postcss.config.mjs, DESIGN.md |
| shadcn/ui | There is no components.json, so this is not a CLI-configured shadcn project. It does have a hand-maintained shadcn-style components/ui collection, Radix primitives, class-variance-authority, clsx, tailwind-merge, and lib/utils.ts cn(). Reuse the existing primitives rather than running shadcn init. | components.json absent; components/ui/, lib/utils.ts, package.json |
| Component/style locations | Shared primitives: components/ui/. Dashboard surfaces: components/dashboard/, components/nav/, and components/dashboard/overview/. Global tokens and Tailwind entry: app/globals.css. Some feature CSS is colocated, e.g. components/site/reservations/reservations.css. | components/, app/globals.css |
| Motion | Both motion (^14.10.1) and framer-motion (^12.40.0) are declared. The reference imports motion/react, which matches the motion package. Existing shared sidebar uses framer-motion. | package.json, components/ui/sidebar.tsx, reference |
| Icons | lucide-react is absent from package.json and node_modules. @tabler/icons-react is installed and is the repository's established interface icon set. | package.json, components/ui/, app/dashboard/org/[id]/org-nav-items.ts |

## 2. Look and shared UI

### Brand and theme

The platform design is Zinc neutrals with Aldriva orange. The global source of truth is app/globals.css; DESIGN.md documents the same tokens.

| Token | Exact value |
|---|---|
| --brand-50 | #fff7ed |
| --brand-100 | #ffedd5 |
| --brand-200 | #fed7aa |
| --brand-300 | #fdba74 |
| --brand-400 | #fb923c |
| --brand-500 | #f97316 |
| --brand-600 | #ea580c |
| --brand-700 | #c2410c |
| --brand-800 | #9a3412 |
| --brand-900 | #7c2d12 |
| --brand-950 | #431407 |
| --primary / primary foreground | var(--brand-700) / #ffffff |
| --ring | var(--brand-500) |

The light canvas/foreground are #ffffff / #171717. The key Zinc surface/border tokens include #fafafa, #f4f4f5, #e4e4e7, #d4d4d8, and #71717a. Dark tokens are declared under .dark in app/globals.css: canvas/foreground #09090b / #ededed, primary #fdba74 on #431407, surfaces #18181b / #27272a, and borders #27272a / #3f3f46. Fundraising pages have a documented frozen green/lime palette; it is a separate surface and should not be recolored as part of business dashboard work. | app/globals.css, DESIGN.md |

### Fonts and dark mode

- Platform fonts are Geist and Geist Mono, loaded by next/font in app/layout.tsx and exposed as CSS variables in app/globals.css. Public website templates may opt into their own typography.
- Platform dark mode uses the root .dark class, CSS variables, and PlatformThemeProvider/PlatformThemeBootstrap. This differs from Corbel's private data-theme attribute.
- The reference specifies Urbanist first, but does not load it. It falls through to system fonts unless Urbanist happens to be available on the user's device.
- English and French are supported, but dashboard translation coverage is mixed; see section 7.

### Shared UI and navigation

- Existing UI includes Button, Card, Badge, sidebar primitives, dashboard stat/table/filter/header/empty-state components, and a dedicated overview component set. Relevant locations include components/ui/, components/nav/, components/dashboard/, components/dashboard/overview/, and app/dashboard/DashboardView.tsx.
- The global dashboard uses DashboardSidebar/AppSidebar and DashboardBottomBar. The organization workspace uses a capability-aware desktop sidebar and mobile header/nav in app/dashboard/org/[id]/. The older business workspace has its own layout and business switcher under app/dashboard/businesses/[id]/.
- For new business dashboards, reuse components/dashboard/overview/StatCard.tsx, TrendChart.tsx, PeriodSelector.tsx, RecentOrdersWidget.tsx, and the existing filters/table/drawer primitives where their contracts fit. The reference's navigation should not replace the application's global or organization navigation.

## 3. Existing dashboard routes and data source

The route inventory below comes from app/dashboard/**/page.tsx, app/admin/**/page.tsx, and app/kitchen/**/page.tsx. “Real” means the route is wired to repository data loaders/actions rather than the reference's seeded demo arrays; it does not guarantee that a tenant currently has rows. Runtime contents are not verified.

### Shared account and platform dashboards

| Routes | What they show | Data |
|---|---|---|
| /dashboard | “My Things”: the signed-in user's organizers, businesses, events, products, and other account sections; staff-only users can be redirected to their staff area. | Real user-scoped data through getDashboardContext() and getMyThingsData(). |
| /dashboard/organizers, /dashboard/organizations | Organizer/organization lists and account navigation. | Real account data; exact live rows not verified. |
| /dashboard/create, /dashboard/website/new, /dashboard/verify-identity | Create flows, website entry point, and identity verification. | Forms and existing server actions; not KPI dashboards. |
| /dashboard/analytics, /dashboard/reports | Account-level event, fundraiser, ticket, donation, and revenue summaries/charts and report export. | Real queries/API data. Currency group correctness varies by report; see section 7. |
| /dashboard/messages, /dashboard/attendees, /dashboard/donations, /dashboard/beneficiary | Message inbox, attendee/ticket records, donation management, and beneficiary view. | Real data/actions. |
| /dashboard/products, /dashboard/products/new, /dashboard/products/[id]/edit | The user's products, listing state, assets, and sales summary; create/edit flows. The list calculates paid order count, quantity, and revenue from product_orders. | Real products and paid orders; no Corbel seed data. |
| /dashboard/articles, /dashboard/articles/new, /dashboard/articles/[id]/edit | Article listing and authoring. | Real CMS data/actions. |
| /dashboard/settings, /dashboard/settings/profile, /dashboard/settings/notifications, /dashboard/settings/payments, /dashboard/settings/privacy, /dashboard/settings/security, /dashboard/settings/verification, /dashboard/settings/verification/identity | Account preferences, payment connections, privacy/security, and verification. | Real settings/forms; not sales analytics. |

Evidence: app/dashboard/page.tsx, lib/my-things.ts, app/dashboard/DashboardView.tsx, app/dashboard/products/page.tsx, app/dashboard/reports/page.tsx, app/api/dashboard/reports/route.ts, and app/dashboard/settings/.

### Canonical organization workspace

/dashboard/org/[id] redirects to /dashboard/org/[id]/overview. The layout resolves an organization and memberships, selects business context, and builds capability-driven navigation.

| Routes | What they show | Data |
|---|---|---|
| /dashboard/org/[id]/overview, /analytics | Organization overview with operational widgets; analytics with period/branch filtering, staff shifts, orders, and rental figures. Overview queries real orders, pending/overdue counts, today's sales/payment totals, reservations, menu/service counts, events/tickets, fundraisers/raised totals, and followers. | Real Supabase rows and aggregates. A runtime organization with mixed currencies was not verified. |
| /dashboard/org/[id]/orders, /kitchen, /tables, /promotions, /menu | Online order fulfillment, kitchen queue, table/QR administration, promotions, and menu editing. | Real order/menu/table data and actions. |
| /dashboard/org/[id]/products, /services, /services/new, /services/[serviceId] | Organization-linked product/catalog area and service catalog/category/tier management. | Real data/actions. |
| /dashboard/org/[id]/inventory, /inventory/[itemId], /inventory/locations | Inventory items, location balances, movement actions, item detail, and location management. | Real inventory tables/actions; scope and permissions are enforced in the loader/action paths. |
| /dashboard/org/[id]/pos, /pos/register/[registerId], /pos/shifts, /pos/shifts/[shiftId], /pos/settings, /pos/import | Register picker and point-of-sale screens, shifts, configuration, and import review. | Real POS tables/actions; POS remains a partial feature. |
| /dashboard/org/[id]/bookings, /reservations | Appointment booking requests and table-reservation requests/settings. | Real rows in the shared reservations table, separated by booking_type. |
| /dashboard/org/[id]/rentals, /rentals/[bookingId], /rentals/settings; /fleet, /fleet/new, /fleet/categories, /fleet/[vehicleId] | Vehicle-rental queue, detail/handover, configuration, fleet and category management. | Real rental tables/actions; some handover paths still need runtime QA per docs/phases/phase-07-bookings.md. |
| /dashboard/org/[id]/events, /fundraisers, /reviews, /gallery, /blog, /volunteers | Organization's event, fundraiser, review, gallery, blog, and volunteer areas. | Real domain data/actions. |
| /dashboard/org/[id]/website, /website/new, /website/builder | Website setup, settings, template selection, and editor. | Real tenant website/content data and actions. |
| /dashboard/org/[id]/settings, /roles, /staff, /staff/[staffId], /workforce, /workforce/roster, /verify, /ai, /ai/settings | Organization settings, delegated roles/staff, workforce, verification, and organizer AI. | Real protected admin/workforce/member data and actions. |

Evidence: app/dashboard/org/[id]/layout.tsx, app/dashboard/org/[id]/overview/page.tsx, app/dashboard/org/[id]/analytics/page.tsx, app/dashboard/org/[id]/org-nav-items.ts, and corresponding page.tsx/client components in app/dashboard/org/[id]/.

### Other business and organization workspaces

| Routes | What they show | Data |
|---|---|---|
| /dashboard/businesses, /dashboard/businesses/new | Business list and create flow. | Real business records/actions. |
| /dashboard/businesses/[id]/overview, /edit, /analytics, /orders, /products, /staff, /roles, /reviews, /branches, /my-assignments | Business overview/editing, sales/operations, catalog/orders, staff, role, review, branch, and staff-assignment pages. | Real records/actions, with business-level access checks. This is a second, older business dashboard surface alongside /dashboard/org/[id]. |
| /dashboard/businesses/[id]/pos, /pos/register/[registerId], /pos/shifts, /pos/shifts/[shiftId], /pos/settings, /pos/import | Business-ID variants of the POS surfaces. | Same POS data/actions; avoid assuming the two route families have identical navigation or layout. |
| /dashboard/organizations/[slug], /overview, /events, /fundraisers, /services, /products, /reviews, /blog, /gallery, /volunteers, /analytics, /settings | Slug-based organization workspace/profile-management pages. | Real domain data/actions; this is a separate legacy route family and should be reviewed before choosing a canonical target. |

### Event and fundraiser dashboards

| Routes | What they show | Data |
|---|---|---|
| /dashboard/events, /dashboard/events/new | Event list and event creation. | Real events. |
| /dashboard/events/[id], /overview, /ticket-design, /guests, /team, /checkins, /scan, /seating, /operations, /memories, /invitation-home, /invitation-page, /invitation-design | Event management, attendance/check-in/scanner, seating, staff/guests, operations, media, and invitation tools. | Real event/ticket/team/check-in data and actions. |
| /dashboard/fundraisers, /dashboard/fundraisers/new | Fundraiser list and creation. | Real fundraisers. |
| /dashboard/fundraisers/[id]/overview, /analytics, /donors, /donations, /updates, /beneficiaries, /settings | Fundraiser performance and donor/donation/beneficiary/update/settings management. | Real fundraiser and donation rows; currency-aware implementation is in progress. |

### Admin and kitchen dashboards

These are administrative/operations screens, not candidate tenant dashboards. They should not be copied into a business workspace.

- Admin route set: /admin; /admin/users and /admin/users/[id]; /admin/users/identity-verifications; /admin/businesses and /admin/businesses/review; /admin/organizers; /admin/events; /admin/fundraisers and /admin/fundraisers/[id]; /admin/products; /admin/articles; /admin/reviews; /admin/payments; /admin/finance/payouts; /admin/homepage; /admin/visitor-guides; /admin/settings; /admin/ai and /admin/ai/rejections; /admin/workforce; /admin/workforce/agents and /admin/workforce/agents/[id]; /admin/workforce/approvals and /admin/workforce/approvals/[id]; /admin/workforce/knowledge, /admin/workforce/knowledge/[id], /admin/workforce/knowledge/retrieval; /admin/workforce/office; /admin/workforce/qa and /admin/workforce/qa/[id]; /admin/workforce/reports and /admin/workforce/reports/[id]; /admin/workforce/sentinel, /admin/workforce/sentinel/incidents and /admin/workforce/sentinel/incidents/[id]; /admin/workforce/tasks and /admin/workforce/tasks/[id]; /admin/workforce/activity; /admin/workforce/memory and /admin/workforce/memory/[id].
- Kitchen routes: /kitchen, /kitchen/display, /kitchen/accept. These are staff order-processing surfaces and use actual order data.

Evidence: app/admin/**/page.tsx, app/kitchen/**/page.tsx, lib/auth.ts, and the route-local data/actions. Admin routes require platform admin access.

### Corbel reference itself

The reference component has only dashboard, orders, settings as working interactive views. Product/customer/feedback/messages/email/analytics/automation/integration/workspace/help views are locked previews/sketches, not completed pages. Its sales data is not connected to Aldriva:
- REV, AOV, HEAT, KPI, visit totals and conversion rates are fixed constants.
- SEED_ORDERS contains fourteen hard-coded orders and product prices; order changes only update React state.
- The live shopper number changes on a timer using Math.random().
- YEAR/MONTH are fixed, and the formatter is USD/en-US.
- NOTICES, team members, settings values, and shop locations are demo constants.
Evidence: reference component sections around REV/KPI/HEAT, SEED_ORDERS, NOTICES, DashboardView, OrdersView, SettingsView, and CorbelDashboard.

## 4. Business types and categories

- Category data is a scalar on businesses: industry, category, and business_type are text columns; the dashboard form selects one industry, one category, and an optional subtype. Taxonomy and validation are in lib/business-taxonomy.ts and lib/actions/businesses.ts. This is not a normalized categories table.
- Multiple feature choices are separate: businesses.offerings is an array of selected capability keys; it is not multiple business categories.
- The migration history creates a unique partial index on businesses.organizer_id, and its comment says it enforces a 1:1 business-to-organizer relationship. The checked db/ migrations contain no later drop of that index. Therefore the schema history says one organizer cannot have several linked businesses. Branches are 1:N under business_branches.
- There is a source-level inconsistency: app/dashboard/org/[id]/layout.tsx loads businessRows, BusinessSwitcher is present, and lib/org-dashboard-modules.ts describes a capability union across multiple businesses. This code expects multi-business organizations even though the checked migration history enforces 1:1. Whether the live database has removed that index is **not verified**. Resolve this before designing multi-business switching or organization-wide KPIs.
- organizers has an org_type classification, not the business category taxonomy. Organizer dashboard classification also infers event/fundraiser/business types from linked rows.

Evidence: db/migration_36_business_listings.sql, db/migration_58_business_entity_link.sql, db/migration_132_business_type_and_branches.sql, lib/business-taxonomy.ts, app/dashboard/businesses/new/NewBusinessFormClient.tsx, app/dashboard/org/[id]/layout.tsx, lib/org-dashboard-modules.ts, lib/organizer-dashboard-classifier.ts.

## 5. Modules and real-data dashboard metrics

Status is for business functionality found in this tree, not for whether a particular staging migration has been applied. The live schema status is **not verified**. “API” includes server actions where the application does not expose a REST route.

### POS — PARTIAL

- **What works:** register/settings/shifts, sale/catalog/payment foundations, receipt and recent-sale flows, permission-aware screens, CSV import workflow. The repo handoff reports POS work on staging; refunds/voids, cash movements, some staff flows, thermal printing and design/QA remain gaps.
- **Tables:** pos_settings, pos_registers, pos_shifts, pos_receipt_sequences, pos_sales, pos_sale_items, pos_sale_payments, pos_audit_logs, pos_sellable_inventory_links, plus pos_import_batches, pos_import_rows, pos_import_row_errors, pos_import_committed_files. Inventory movement tables are used for tracked stock.
- **Queries/actions/routes:** lib/actions/pos-settings.ts, pos-registers.ts, pos-shifts.ts, pos-shift-reports.ts, pos-sales.ts, pos-catalog.ts, pos-roles.ts; app/dashboard/org/[id]/pos/ and app/dashboard/businesses/[id]/pos/. HTTP import routes: /api/pos/import/start, stage, issues, inspect, finalize, commit, cancel. No standalone POS sales REST route was found; exact live endpoint inventory is **not verified** beyond this source search.
- **Numbers available from stored data:** transaction count; gross/net sales; discounts, tax and tips; units sold; average transaction; payment-method mix; sales by period/register/branch/cashier; shift totals, once rows exist. Not every aggregation has a report UI today.
- **Evidence/status caveat:** docs/HANDOFF.md §3 says partial with migrations 300–306 and remaining tasks; docs/phases/phase-11-pos.md still says “planned/no POS code” as of 2026-11-28 and is stale relative to the current files.

### Services — WORKING catalog; booking/payment PARTIAL

- **Tables:** services, service_tiers, service_categories. Services and categories are organizer-scoped; services have active state, price, duration and optional catalog fields.
- **Queries/actions/routes:** app/dashboard/org/[id]/services/page.tsx reads services and service categories; lib/actions/services.ts and lib/actions/service-categories.ts handle catalog writes. Public profiles/templates read service catalog data. No services REST route was found; writes are server actions.
- **Numbers available:** total/active service count; tier price/duration ranges. Service prices are catalog values, not evidence of collected revenue; migration 136 explicitly describes service price as local display price.
- **Evidence:** db/migration_136_services_and_menus.sql, db/migration_220_service_categories.sql, components/dashboard/services/, app/dashboard/org/[id]/services/.

### Events — WORKING

- **Tables:** events, tickets, ticket_orders, event team/guest/check-in/scan tables (including scan_events and later scan-code/check-in schema).
- **Queries/actions/routes:** event dashboard loaders under app/dashboard/events/ and app/dashboard/org/[id]/events/; API routes under app/api/dashboard/events/ and app/api/events/[id]/ for analytics, check-ins, guests, scanner dataset/sync/token, team, seating, lifecycle, operations, and export.
- **Numbers available:** events/upcoming counts, ticket units/orders and paid ticket revenue, ticket-tier performance, check-in/attendance totals and rates, donations related to event only where the relation exists. Metrics should use paid/valid ticket orders and event timezone.
- **Evidence:** db/schema.sql (events/tickets), db/migration_155_event_kind.sql, app/api/events/[id]/analytics/route.ts, lib/event-metrics.ts, docs/HANDOFF.md §3.

### Fundraisers — WORKING core; multi-currency reporting PARTIAL

- **Tables:** fundraisers, donations, fundraiser_updates, beneficiaries, payouts, and recipient_ledger_entries.
- **Queries/actions/routes:** app/dashboard/fundraisers/[id]/*, app/dashboard/org/[id]/fundraisers/page.tsx, lib/fundraiser-dashboard.ts, app/api/dashboard/fundraisers/, app/api/dashboard/donations/, app/api/fundraisers/[id]/donors/, and donation/webhook routes.
- **Numbers available:** campaign count (campaign is the UI term), target vs raised, donation count, distinct donors, average gift, recent donation pace, and totals grouped by currency. Payout totals can be calculated by recipient where ledger linkage is available; per-fundraiser payout attribution is **not verified**. Count only completed/eligible donation statuses and keep fundraiser currency with the totals.
- **Evidence/status:** docs/HANDOFF.md says pre-phase fundraiser domain is done; docs/phases/phase-fundraiser-currency.md describes current currency work. Migration/application status for the latest currency changes is owner-reported and live DB status is **not verified**.

### Campaigns — MISSING as a separate module; alias to Fundraisers

- There is no separate campaigns table/dashboard module found. The global dashboard nav label “Campaigns” points to /dashboard/fundraisers. Treat campaign KPIs as fundraiser KPIs unless a separate product requirement is established.
- **Evidence:** app/dashboard/nav-items.ts, app/dashboard/fundraisers/, db/schema.sql, searched db/ and dashboard code for campaign tables/queries.

### Inventory — PARTIAL (real foundation and screens)

- **Tables:** inventory_items, inventory_locations, inventory_balances, inventory_movements; POS links tracked sellables through pos_sellable_inventory_links.
- **Queries/actions/routes:** app/dashboard/org/[id]/inventory/ and /inventory/locations; listInventory and movement/create actions in lib/actions/inventory.ts; database-authoritative write path public.inventory_apply_movement() and access checks inventory_can_view()/inventory_can_manage().
- **Numbers available:** active SKU count; on-hand/reserved/available units by item/location; low-stock item count versus min_stock; movement totals by type/date; estimated stock value only when cost data is populated and currency is known. Cost coverage/data completeness is **not verified**.
- **Gaps:** no complete purchasing/supplier/replenishment/cross-business ERP surface identified. Inventory metrics do not automatically equal sellable product stock.
- **Evidence/status:** db/migration_268_inventory_foundation.sql and app/dashboard/org/[id]/inventory/. docs/phases/phase-08-business-management.md predates migration 268 and incorrectly says no inventory tables as of 2026-10-20; use current code for this finding.

### Booking (appointments) — PARTIAL

- **Tables:** appointment requests are rows in public.reservations with booking_type='appointment'; shared supporting tables include reservation staff/resources/services, schedules, breaks/exceptions, and deposits in migration 216.
- **Queries/actions/routes:** app/dashboard/org/[id]/bookings/page.tsx and components/dashboard/bookings/; lib/actions/bookings.ts updates booking status/settings; lib/actions/general-booking.ts accepts public requests; public service/profile booking UI submits the action. No dedicated booking REST route was found.
- **Numbers available:** requests by status, upcoming/confirmed bookings, service/staff/resource utilization, booking lead time, and completed/no-show rates when the corresponding schedule and status fields have usable data.
- **Gaps:** docs/phases/phase-07-bookings.md still identifies the full calendar/slot, confirmation/notification and .ics work as incomplete. Do not infer that every migration-216 staff/resource schedule feature is active; its live application/use is **not verified**.
- **Evidence:** db/migration_176_reservations.sql, db/migration_204_reservation_capacity_and_models.sql, db/migration_216_reservation_booking_schema.sql, lib/actions/bookings.ts, lib/actions/general-booking.ts, app/dashboard/org/[id]/bookings/page.tsx.

### Reservations (table) — PARTIAL, request management exists

- **Tables:** public.reservations rows with booking_type='table', reservation_change_requests, and the related capacity/configuration fields on businesses/reservations.
- **Queries/actions/routes:** app/dashboard/org/[id]/reservations/page.tsx loads the newest 200 tenant-scoped rows and pending change requests; lib/actions/reservations.ts manages requests/settings/status; public lookup is app/site/[slug]/reservations/[lookup_token]/page.tsx; app/api/scan-codes/reservation/route.ts issues scan codes.
- **Numbers available:** pending requests, today's reservations, totals by status, party-size totals, expected covers by day/time, and change-request queue. The overview already queries pending and today counts.
- **Gaps:** not a full hospitality booking suite with dependable calendar and active table assignment; capacity/calendar behaviors depend on schema and flow. Migration 176/204/216 live status is **not verified** by this audit.
- **Evidence:** db/migration_176_reservations.sql, db/migration_204_reservation_capacity_and_models.sql, db/migration_216_reservation_booking_schema.sql, app/dashboard/org/[id]/overview/page.tsx, app/dashboard/org/[id]/reservations/page.tsx.

### Products — WORKING catalog and paid order records; fulfillment PARTIAL

- **Tables:** products, product_orders, product_assets; digital-product entitlements/storage tables are separate. Physical catalog also uses product/menu rows as POS sellables.
- **Queries/actions/routes:** app/dashboard/products/page.tsx reads user-owned products and derives paid-order count/units/revenue from product_orders; organization products are under app/dashboard/org/[id]/products/. Writes use lib/actions/products.ts. Checkout/asset routes include /api/checkout, /api/checkout/cart, /api/checkout/product-crypto, /api/products/[id]/assets, /download, and order-lookup.
- **Numbers available:** product count/status, paid orders, units sold, gross paid amount, average order value, digital downloads/entitlements where recorded. Keep currency groups separate.
- **Gaps:** no unified fulfillment dashboard across product orders and menu orders; promo code owner UI/tax and variants remain incomplete in the Phase 6 doc.
- **Evidence:** db/migration_37_products.sql, app/dashboard/products/page.tsx, lib/actions/products.ts, docs/phases/phase-06-commerce.md.

### Real numbers available in the business overview now

The existing overview is already a good source for the first build increment: today's order count and sales, paid vs to-collect amounts, pending and overdue orders, recent orders, today's/pending table reservations, service/menu counts, event/fundraiser counts, raised total, ticket counts, and followers. The query code is in app/dashboard/org/[id]/overview/page.tsx and renders through components/dashboard/overview/.

The Corbel-only metrics that do not have a confirmed first-party business-level data source are site visits/footfall by channel, visitor-to-order conversion, live shoppers, sales score vs target, and the fabricated channel heatmap. A repository search did not find a first-party page-view/session table or a queryable business visitor analytics feed in db/, lib/, app/api/, or app/dashboard/. The global PrivacySafeGoogleAnalytics component exists; whether it exposes tenant-level metrics to these dashboards is **not verified**. Revenue trend, order count, units, average order, stock levels, ticket attendance and donation progress can be derived from existing rows.

## 6. Access and tenant isolation

- Platform account roles/status live on profiles; lib/auth.ts exposes current user/profile and platform admin/organizer gates. Admin routes use requireAdmin().
- Tenant identity is organizers.id. Membership rows in entity_members allow one user to hold a different role per organizer. Roles are owner, admin, manager, editor, finance, viewer. The role CHECK and membership uniqueness are in db/migration_59_entity_members.sql.
- Organization layout first checks membership in lib/entity-auth.ts, then organization pages use role gates and tenant/business scopes. Shared role helpers and server actions should be reused; don't trust a selected organization/business ID from a client without checking membership and parent ownership.
- RLS is enabled on tenant data and policies call membership helpers such as is_entity_member(). Business/staff features also use business_id, branch_id, staff_members and dotted permissions (e.g. pos.* and inventory.*); helper checks are in lib/entity-authz.ts and lib/staff/pos-access-server.ts.
- Many server pages use the service-role Supabase admin client, which bypasses RLS. Those call sites must perform their own access check and scope every query by organizer_id/business_id. The inventory page intentionally uses the session client for inventory reads.
- **Live RLS/schema policy state is not verified**; the audit read repository migrations and access code only.

Evidence: lib/auth.ts, lib/entity-auth.ts, lib/entity-authz.ts, lib/tenant-context.ts, lib/supabase-server.ts, lib/supabase-admin.ts, db/migration_59_entity_members.sql, db/migration_62_entity_permissions.sql, app/dashboard/org/[id]/layout.tsx, lib/staff/pos-access-server.ts, db/migration_268_inventory_foundation.sql.

## 7. Languages and currencies

### Language

- next-intl supports English and French. i18n/routing.ts lists en/fr, defaults to en, and configures locale prefixes; messages are in messages/en.json and messages/fr.json.
- Some dashboard surfaces use getTranslations/useTranslations; others have English literals. A dashboard-wide complete French audit was not done, so full parity is **not verified**.
- Corbel text, date labels, number formatting, settings, and notices are hard-coded English/en-US.

### Money

- A single default currency cannot safely be assumed platform-wide. POS settings store a three-letter currency and sales store the sale currency in minor units; use lib/pos/money.ts for POS exact parsing/formatting.
- Fundraiser currency support uses lib/currency.mjs with exact minor-unit handling for USD, NGN, GHS, XOF, XAF, and KES. Non-converted totals must stay grouped by currency. Recent fundraiser currency migration status is owner-reported, live schema **not verified**.
- Storefront/order currency is configured on website metadata; local storefront formatting supports XOF/XAF and other selected currencies, but lib/storefront-features.ts currently gates online payment to USD. Do not derive currency only from country. FCFA display can exist while online-payment support is gated.
- products/product_orders have their own currency field and checkout rules. Service catalog prices are local display numerics and are not necessarily payments.
- Existing report/dashboard code has USD assumptions in places (e.g. global DashboardView formatting); Corbel's money helpers always output $ and en-US. Any new totals, charts, deltas, or exports must include currency and locale in the metric model and never add amounts with different currencies.
- If a feature-specific supported-currency set or checkout gate is not directly shown for a metric, it is **not verified**.

Evidence: i18n/routing.ts, i18n/request.ts, messages/en.json, messages/fr.json, lib/currency.mjs, lib/pos/money.ts, lib/storefront-features.ts, lib/website-template-resolver.ts, app/dashboard/DashboardView.tsx, app/api/dashboard/reports/route.ts.

## 8. Fit to Corbel and suggested build order

### Reuse/adapt

- Reuse the hierarchy: greeting/title, period control, compact KPI row, revenue trend, recent orders/activity, operational queue, and drill-down actions.
- Adapt the chart patterns (monthly revenue, comparison period, channel selector) only after binding them to server-calculated data and defining payment/refund/status semantics.
- The repository already has overview stat cards, trend chart, period selector, attention strip, recent orders widget, empty states, tables, filters and drawers. Prefer those existing pieces and refactor only where a clear gap exists.
- Corbel's keyboard-operable tabs, reduced-motion wrapper, responsive tabs/More menu, order detail sheet, and count-up animation are implementation ideas, not data or component contracts.

### Drop or redesign

- Drop all seeded numbers/orders/customers, fabricated live visitors and notices, fake team/shop records, and locked skeleton pages.
- Drop the blue/pastel palettes and user-facing palette picker for platform business dashboards; use Aldriva orange and Zinc tokens. Preserve frozen fundraising greens only on fundraising-specific views.
- Drop the animated gradient mesh, glass panels, heavy default shadows, and floating dark dock. These conflict with DESIGN.md's ordinary page-surface rule, solid interactive controls, and no-gradient rule. Use spacing/dividers and justified standalone cards.
- Replace hard-coded USD/en-US, fixed 2026 dates, and English-only copy with locale-aware formatting/translations and currency-grouped real values.
- Do not bring in lucide-react; use the existing Tabler icons.
- Avoid wrapping Corbel inside an existing dashboard shell: it already draws a fixed full-height navigation system, so that would duplicate navigation and can overlap DashboardBottomBar/mobile UI.

### What may break during integration

- **Container queries:** the component uses Tailwind v4 @container on its chart parent and @[700px]/@[1100px] child variants. This repo uses Tailwind v4, so those variants are supported. Preserve a container ancestor around those children; if the chart subtree is extracted without the @container parent, its responsive grid spans no longer activate.
- **Global CSS:** most Corbel selectors are scoped under .cb and CSS variables are local to that root, which limits collisions. The injected style also declares unscoped ::view-transition-old(root)/::view-transition-new(root) rules and globally named cb-drift/cb-ping keyframes. The view-transition selector can affect app-wide transitions. Root .dark class does not automatically set the component's data-theme; the demo explicitly syncs it with a MutationObserver, so adapt theme wiring instead of assuming global dark mode will carry through.
- **Layout and reset:** its full viewport height/overflow rules, fixed dock, bottom padding, font-family, selection, focus and box-sizing behavior need review against the existing root Navbar, organization sidebar, mobile nav, global Tailwind preflight, and page-scroll behavior. Urbanist is not loaded by the app.
- **Data model:** the Corbel API accepts only display names/theme props. Connecting it directly would leave its state and seeded sales detached from tenant-scoped server data and server actions.
- **Business cardinality:** resolve the businesses.organizer_id unique-index vs multi-business switcher mismatch before relying on organization-wide channel/branch rollups.

### Suggested build order

1. Confirm the canonical tenant/business model and resolve the 1:1 index versus multi-business workspace mismatch. Choose the canonical destination route between /dashboard/org/[id] and /dashboard/businesses/[id]; leave the slug-based legacy workspace out of the new surface until its role is clarified.
2. Define metric semantics and query contracts: date range/timezone, accepted/refunded/cancelled states, currency grouping, POS vs online attribution, and consistent status counts. Start with real data already returned by app/dashboard/org/[id]/overview/page.tsx.
3. Build the real business overview with current shared components (KPI row, period selector, revenue/orders trend, recent order queue, attention items). Do not add visits/conversion until a tenant-level analytics source is verified.
4. Add module-specific summaries in sequence: POS sales/registers; products and online orders; inventory/low stock; service bookings and table reservations; events/ticketing; fundraisers/donations. Gate modules using the existing capability and tenant-access rules.
5. Reuse the Corbel layout motifs only where they fit Aldriva design tokens; localize EN/FR and use per-currency formatters. Keep detailed work in existing module pages and link there from summary numbers.
6. At implementation time, inspect the relevant Next.js 16 guides from node_modules/next/dist/docs/ before changing routing, caching, Suspense, or streaming behavior, as required by AGENTS.md.

## Audit limitations

This is a static repository audit. No tests or browser visual checks were run; no DB connection was used. Migration application, current live table contents/RLS, and analytics-provider access to tenant-level visits are **not verified**. No product code was changed. This report is the only file created by the audit.

