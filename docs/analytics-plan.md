# Aldriva Analytics Plan

**Branch:** `feature/analytics` (from `feature/dashboard-redesign`)  
**Status:** Plan only — no code, migrations, database changes, or packages added.  
**Goal:** Replace placeholder analytics screens and external-only Google Analytics with first-party analytics stored in Supabase, scoped strictly by role and tenant, and presented in the new Aldriva dashboard design.

---

## 1. Decision Flag for Owner Approval

- **Admin visibility of tenant traffic:** This plan assumes **platform admins** (`/admin/analytics`) may view visits, sources, and clicks for **any organizer, business, event, or fundraiser** (in addition to platform-wide totals) to support troubleshooting, fraud/bot checks, and platform health. **Please confirm you approve this admin access scope** before any implementation begins.

---

## 2. Three Views & Access Boundaries

1. **Admin View (`/admin/analytics`)**
   - Platform-wide totals across all public pages, organizers, businesses, events, fundraisers, and articles.
   - Drill-down filter by organizer/entity *(flagged for owner approval above)*.
   - Gated by `requireAdmin()`.

2. **Business, Event & Fundraiser Views**
   - **Organization / Business** (`/dashboard/org/[id]/analytics` and `/dashboard/businesses/[id]/analytics`): sees **only** its own website/profile visits, bookings/orders/rentals/POS performance, and conversions. Gated by `checkTenantAccess` / `assertCanManageBusiness`.
   - **Event** (`/dashboard/events/[id]/analytics` or tab under Overview/Operations): sees **only** its own event page/invitation visits, ticket sales, check-ins, and drop-offs. Gated by `assertCanManageEvent` (scanner staff do not see financial or visitor analytics).
   - **Fundraiser** (`/dashboard/fundraisers/[id]/analytics`): sees **only** its own campaign page visits, share clicks, donor funnel, and currency-grouped donations. Gated by `assertCanManageFundraiser`.

3. **Personal Dashboard View (`/dashboard/analytics`)**
   - Shows **only** the signed-in user's own events, fundraisers, articles, products, and accessible organizers — never summing different currencies or different organizers into a single number.

---

## 3. What Exists Now

### Existing Analytics Pages
- **`app/dashboard/analytics/page.tsx`**: Shows 3 basic account totals (events, fundraisers, and a raw `raised` sum in `$` that mixes currencies) plus a `"Detailed charts are coming soon"` placeholder.
- **`app/dashboard/org/[id]/analytics/page.tsx`**: Real workforce/shift analytics with period (`7d`, `30d`, `month`, `custom`) and branch filtering (`staff_shifts`). Does **not** have visitor/traffic data yet.
- **`app/dashboard/businesses/[id]/analytics/page.tsx`**: 8-line placeholder (`Business analytics for <id>`).
- **`app/dashboard/fundraisers/[id]/analytics/page.tsx`**: 8-line placeholder (`Fundraiser-scoped analytics for <id>`).
- **`app/api/events/[id]/analytics/route.ts`**: Returns real operational metrics (RSVP counts, ticket sales, seating, check-ins, hourly velocity) via `calculateEventOperationalMetrics` (`lib/event-metrics.ts`), but has no visitor/page-view tracking.
- **`app/admin/`**: Has `app/admin/page.tsx` and operational pages, but no dedicated `/admin/analytics` page.

### Existing Google Analytics & Consent Code
- **`components/PrivacySafeGoogleAnalytics.tsx`** (mounted in `app/layout.tsx` and `app/[locale]/layout.tsx`): Loads `@next/third-parties/google` using `NEXT_PUBLIC_GA_MEASUREMENT_ID` and disables GA on `/kitchen/**` worker paths (`ga-disable-<id>`). **Gap:** It does **not** check `getCookieConsent()` before loading Google Analytics.
- **`components/CookieConsent.tsx`**: Stores `"accepted"` or `"declined"` in `localStorage` under `"Aldriva-cookie-consent"` and links to `/cookies`. Currently nothing reads `getCookieConsent()` to gate analytics.
- **`app/privacy/page.tsx` and `app/cookies/page.tsx`**: Existing static policy pages.

---

## 4. Part 1: Visitors (First-Party Tracking)

What we will measure for every public surface (platform pages, `/site/[slug]/**`, `/businesses/[slug]`, `/events/[slug]`, `/invitation/[token]`, `/fundraisers/[slug]`, `/articles/[slug]`, `/products/[slug]`):

| Metric | How it is measured |
|---|---|
| **Visits (Page Views)** | Count of non-bot page view events in the selected period. |
| **Unique Visitors** | Distinct daily-rotating anonymous visitor hashes (`visitor_hash`), never linked to raw IP or personal identity unless explicitly authenticated on non-anonymous flows. |
| **Traffic Sources** | Parsed `referrer` domain + tagged query parameters (`utm_source`, `utm_medium`, `utm_campaign`, plus Aldriva short share tags like `?src=wa` for WhatsApp, `fb`, `ig`, `x`, `copy`, `qr`). |
| **Country & City** | Read on the server from Vercel request geo headers (`x-vercel-ip-country`, `x-vercel-ip-city`) at ingest time — **never** by storing the IP address. *(Local/non-Vercel requests leave country/city null.)* |
| **Device** | Coarse category (`mobile`, `tablet`, `desktop`) + OS/browser family derived from `User-Agent` on the server; raw full `User-Agent` string is not stored long-term. |
| **Popular Pages** | Top `path` / entity pages ranked by views and unique visitors. |
| **Key Clicks** | Explicit tracked actions: `share_click`, `whatsapp_share`, `book_click`, `reserve_click`, `ticket_cta_click`, `donate_cta_click`, `add_to_cart`, `menu_item_click`, `external_link_click`. |
| **Conversions & Drop-offs** | Funnel steps per flow: e.g. `page_view` → `cta_click` / `checkout_start` → `payment_succeeded` / `booking_submitted` / `rsvp_submitted`. Drop-off = percentage difference between consecutive steps. |

---

## 5. Part 2: Business Performance (Per Type) — Current Data Support

Every metric below was checked against `lib/database.types.ts`, `docs/dashboard-audit.md`, and current dashboard loaders. Live staging row completeness is **not verified**.

| Metric | Support Today | Notes from Codebase |
|---|---|---|
| **Revenue by currency** | **Supported today** | `orders`, `ticket_orders`, `donations`, `rental_bookings`/`rental_payments`, `product_orders`, and `pos_sales` each store `currency`. Must never sum different currencies. |
| **Orders** | **Supported today** | `orders` (food/storefront) and `product_orders` track status, timestamps, and totals. |
| **Average order** | **Supported today** | Calculated as `total_revenue / paid_order_count` per currency (using 2-decimal precision, never rounded to whole dollars). |
| **Best sellers** | **Partly** | `order_items`, `pos_sale_items`, and `ticket_orders` (`ticket_id`) exist, so top dishes/POS items/ticket tiers can be aggregated. Unified cross-channel best sellers (e.g., `orders` + `product_orders`) are **not** in one table. |
| **Repeat customers** | **Partly** | Donors have `donorGroupKey` (`user_id` / `email` / `name`, excluding anonymous gifts). `orders` and `reservations` have `customer_email` / `customer_phone` / `user_id`, but guest phone/email normalization for repeat-customer grouping is not built yet. |
| **Cancellations and refunds** | **Partly** | `orders.payment_status = 'refunded'`, `orders.status = 'cancelled'`, `reservations.status`, `donations.status`, and `rental_payments` (`refund`) exist. POS refunds/voids are marked incomplete in `docs/HANDOFF.md`. |
| **Appointments and no-shows** | **Supported today** | `reservations` with `booking_type = 'appointment'` has `status` (`pending`, `confirmed`, `completed`, `no_show`, `declined`, `cancelled`) and `starts_at`. |
| **Rental use and unpaid balances** | **Supported today** | `vehicles`, `rental_bookings`, and `rental_payments` support fleet utilization, pickups/returns, and outstanding balances (`RentalOverview.tsx`). |
| **Tickets and check-ins** | **Supported today** | `tickets`, `ticket_orders`, `ticket_instances`, and `ticket_checkins` track sold tickets, revenue by currency, and door check-ins (`lib/event-metrics.ts`). |
| **Donations and donors** | **Supported today** | `fundraisers` and `donations` track currency-grouped totals, distinct donors, and repeat donors (`lib/fundraiser-dashboard.ts`). Anonymous gifts stay separate. |
| **POS sales and low stock** | **Partly** | `pos_sales` and `inventory_balances` / `inventory_items.min_stock` exist (`migration_268`). Cost coverage and POS refund/void completeness are **not verified**. |

---

## 6. Proposed Tables & Access Rules (Design Text Only — Not Executed)

*(Check `db/` and `supabase/migrations/` for the latest free migration number before authoring — `docs/HANDOFF.md` §6 lists 322 as next free at time of writing.)*

1. **`analytics_events` (raw event log, short TTL)**
   - Columns: `id` (uuid PK), `occurred_at` (timestamptz), `event_type` (text: `page_view`, `cta_click`, `checkout_start`, `funnel_step`), `event_name` (text, optional click/step key), `path` (text), `entity_type` (text: `platform`, `organizer`, `business`, `event`, `fundraiser`, `article`, `product`), `entity_id` (uuid, nullable), `organizer_id` (uuid, nullable), `visitor_hash` (text), `session_hash` (text), `source` (text, e.g. `whatsapp`, `facebook`, `direct`, `google`), `utm_source` (text), `utm_medium` (text), `utm_campaign` (text), `referrer_host` (text), `country` (text), `city` (text), `device_type` (text: `mobile` | `tablet` | `desktop`).
   - Indexes: `(organizer_id, occurred_at DESC)`, `(entity_type, entity_id, occurred_at DESC)`, `(occurred_at)`.

2. **`analytics_daily_rollups` (fast aggregated table, long-term)**
   - Columns: `day` (date), `organizer_id` (uuid nullable), `entity_type` (text), `entity_id` (uuid nullable), `path` (text), `source` (text), `country` (text), `device_type` (text), `views` (int), `unique_visitors` (int), `clicks` (int).
   - Unique key on `(day, coalesce(organizer_id, zero_uuid), entity_type, coalesce(entity_id, zero_uuid), path, source, country, device_type)` so rollups are idempotent and dashboard reads hit small pre-aggregated rows instead of scanning raw events.

3. **Access Rules (RLS + Server Guards)**
   - **Public write**: Insert only via a validated server route (`POST /api/analytics/collect`) using `createSupabaseAdmin()` after bot/origin/rate-limit checks. **Never** allow direct client Supabase inserts from the browser.
   - **RLS on both tables**: `RLS ENABLED`, no public `SELECT`/`INSERT`/`UPDATE`/`DELETE`.
   - **Tenant reads**: Verified server-side via `checkTenantAccess` / `assertCanManageEvent` / `assertCanManageFundraiser` / `assertCanManageBusiness`, always scoped by `organizer_id` or `entity_id`.
   - **Admin reads**: Verified via `requireAdmin()`.

---

## 7. Recording Visits, Bot Filtering & Link Previews

1. **Client Beacon**: A lightweight client tracker sends `navigator.sendBeacon("/api/analytics/collect", ...)` (falling back to `fetch(..., { keepalive: true })`) on route views and tagged CTA clicks.
2. **Share Link Tagging**: Share buttons on Events, Fundraisers, Businesses, and Websites append `?src=wa` (WhatsApp), `?src=copy`, `?src=qr`, or `utm_source=...` so WhatsApp and social shares are accurately attributed even when apps strip `Referer`.
3. **Bot & Link-Preview Filtering (dropped before DB insert)**:
   - Ignore requests with known bot/crawler/preview `User-Agent` patterns: `bot`, `crawler`, `spider`, `headless`, `puppeteer`, `playwright`, `lighthouse`, `WhatsApp/`, `facebookexternalhit`, `Facebot`, `Twitterbot`, `Slackbot`, `Discordbot`, `TelegramBot`, `LinkedInBot`, `Applebot`, `curl/`, `python-requests`.
   - Ignore Next.js prefetch requests (`Purpose: prefetch`, `Next-Router-Prefetch` header) and `HEAD` / non-`POST` requests.
   - Ignore private worker/scanner/internal routes (`/kitchen/**`, `/dashboard/**`, `/admin/**`) for public visitor stats (except optional internal feature telemetry if ever added later).
   - Rate-limit `/api/analytics/collect` per IP hash in memory / edge before inserting.

---

## 8. Privacy, Cookie Consent & Data Retention

- **Strict Never-Store List**: Never store passwords, tokens, payment/card details, message contents, form notes, emails, or **raw IP addresses** in analytics tables.
- **Anonymous Visitor Hash**: Compute `visitor_hash = HMAC-SHA256(daily_rotating_salt, ip + "|" + user_agent_family)` in memory on the server, then immediately discard the IP address. Because the salt rotates daily, visitors are counted accurately within a day/session without cross-month tracking.
- **Cookie Consent Gate**:
  - Update `PrivacySafeGoogleAnalytics` (or replace it once first-party analytics is live) so non-essential analytics cookies/scripts only run when `getCookieConsent() === "accepted"`.
  - First-party **cookieless** page-view counting (using no cookies and daily-rotating server hashes) can be documented in `/privacy` and `/cookies` under strictly necessary / legitimate-interest aggregate measurement, while any persistent identifier or Google Analytics remains strictly gated on `accepted` consent.
- **Privacy Notice & Cookie Policy Updates**: Update `app/privacy/page.tsx` and `app/cookies/page.tsx` to describe first-party aggregate analytics, geo-header country/city lookup without storing IPs, and exact retention windows.
- **Retention**:
  - `analytics_events` (raw rows): **30–90 days** (purged daily via `/api/cron/purge-analytics` added to `vercel.json`).
  - `analytics_daily_rollups` (aggregated counts, no personal data): **24 months**.

---

## 9. Speed & Cost Limits (Current Supabase & Vercel Plans)

- **Current plan tiers:** Exact Supabase tier (Free vs. Pro database size/egress limits) and Vercel tier (Hobby vs. Pro function duration, edge requests, and cron frequency) are **not stored in this repository** and are **not verified**.
- **Design choices to stay fast and cheap on any plan:**
  1. **No per-request heavy SQL scans**: Dashboards query `analytics_daily_rollups` (hundreds of rows) instead of `analytics_events` (millions of rows).
  2. **Nightly/hourly rollup cron + raw TTL**: A single Vercel Cron job aggregates yesterday's/today's `analytics_events` into `analytics_daily_rollups` and deletes raw rows older than 30–90 days, keeping Supabase storage well under 500 MB.
  3. **No tracking on bots/prefetches/dashboard pages**: Cuts write volume by 50–80%.
  4. **Batched/debounced client beacons**: One page-view beacon per navigation; no scroll-spam or mouse-move tracking.

---

## 10. Screens for Each View (New Dashboard Design)

All screens follow `DESIGN.md` and the redesigned Overview style (`OverviewTile`, `rounded-[22px]` cards, `rounded-full` buttons/tabs, full width beside sidebar, EN & FR, light + dark mode, currencies kept separate):

1. **Admin (`/admin/analytics`)**: Period selector (`7d`, `30d`, `90d`) → 4 `OverviewTile`s (Visits, Unique Visitors, Conversions, Top Platform Revenue by currency) → Traffic & Sources chart beside Top Entities table → Optional Organizer filter *(pending owner approval)*.
2. **Business (`/dashboard/org/[id]/analytics` & `/dashboard/businesses/[id]/analytics`)**: Period selector + tab pills (`Performance` | `Visitors` | `Workforce`) → 4 `OverviewTile`s tailored to business type (Revenue/Orders or Bookings/No-shows or Rental Use/Balance) → 7-day bar chart + Busiest times / Best sellers → Visitor sources (WhatsApp/Social/Direct), Top pages, Funnel drop-off.
3. **Event (`/dashboard/events/[id]/analytics` or tab)**: 4 `OverviewTile`s (Page Visits, Tickets Sold / Accepted RSVPs, Revenue by currency, Checked In) → Conversion funnel (`Views` → `Ticket/RSVP Start` → `Completed`) → Sources & Devices.
4. **Fundraiser (`/dashboard/fundraisers/[id]/analytics`)**: 4 `OverviewTile`s (Campaign Visits, Share Clicks, Donations, Donors) → Funnel (`Visits` → `Donate Click` → `Completed Gift`) → Sources (especially WhatsApp/social share tags) & Country/City.
5. **Personal (`/dashboard/analytics`)**: Scoped to user's own items (My Events, My Campaigns, My Products, My Articles) with per-currency totals and no cross-organizer or cross-currency sums.

---

## 11. Build Stages, Risks & Open Questions

### Build Stages (Small & Testable)
1. **Stage 1 — Consent & Privacy Alignment**: Gate `PrivacySafeGoogleAnalytics` on `getCookieConsent() === "accepted"`, update `/privacy` and `/cookies` copy (EN/FR).
2. **Stage 2 — Schema & Ingest Endpoint**: Author `analytics_events` + `analytics_daily_rollups` migration + RLS, build `POST /api/analytics/collect` with bot/prefetch filtering, daily salt hash, and geo headers; add unit tests for bot filtering and hashing.
3. **Stage 3 — Rollup & Retention Cron**: Build `/api/cron/analytics-rollup` (aggregate + purge raw events > 30–90 days) and register in `vercel.json`.
4. **Stage 4 — Client Beacon & Share Link Tags**: Add lightweight page-view/click tracker on public routes + `?src=` share link tagging.
5. **Stage 5 — Tenant & Personal Analytics UI**: Build Business/Event/Fundraiser/Personal analytics screens using `OverviewTile` and `DESIGN.md` tokens, keeping currencies separate and EN/FR complete.
6. **Stage 6 — Admin Analytics UI**: Build `/admin/analytics` after confirming admin visibility scope.

### Risks & Questions for Owner
1. **Admin access confirmation**: Confirm whether platform admins may view individual organizers' visits and clicks.
2. **Plan tiers**: Confirm current Supabase and Vercel plan tiers so we can tune the raw event retention window (30 vs. 90 days) and cron schedule (Vercel Hobby allows 1 cron run/day; Pro allows more frequent runs).
3. **Google Analytics retirement**: Once first-party analytics is live, should we keep Google Analytics (gated by cookie consent) or remove it completely?
4. **1:1 vs. multi-business organizers**: `docs/dashboard-audit.md` noted a schema vs. code mismatch on `businesses.organizer_id` uniqueness; confirm whether analytics should always roll up by `organizer_id` or also allow per-`business_id` filtering.
