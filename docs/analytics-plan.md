# Aldriva Analytics Plan

**Branch:** `feature/analytics` (from `feature/dashboard-redesign`)  
**Status:** Plan only — no code, migrations, database changes, or packages added.  
**Goal:** Replace placeholder analytics screens and Google Analytics with first-party analytics in Supabase, built cleanly in small stages, designed for **Supabase Free** and **Vercel Hobby (Free)** plans.

---

## 1. Locked Decisions

1. **Google Analytics**: Gate existing `PrivacySafeGoogleAnalytics` on `Aldriva-cookie-consent` immediately, then **remove Google Analytics completely** once Aldriva first-party analytics is working.
2. **Admin Visibility**: Platform admins (`/admin/analytics`) may view platform-wide totals **and** every organizer's visitor and click figures.
3. **Consent-Free Aggregate Visits**: Count page visits even when visitors decline cookies, using **no cookies** and storing **no personal data**.
4. **Free-Plan First (Supabase Free + Vercel Hobby)**: Keep raw visit rows for **30 days**, aggregate into long-term rollups once per day, and keep storage/compute within free-tier limits.
5. **Entity Scoping**: Each business, event, and fundraiser has its own isolated figures. Never sum different currencies or different organizers together.

---

## 2. Build Now, Grow Later

- **Do not wait for unfinished features**: Start with the data that already exists (orders, bookings, rentals, events, fundraisers, inventory) and add modules incrementally.
- **One Central Tracker**: One central tracker component in the public layout/router automatically records page views for every existing and future public page (no per-page setup). Interactive buttons only need a simple `data-track="..."` label (for example `data-track="book_now"` or `data-track="whatsapp_share"`).
- **Modular Performance Adapters**: Each business module's performance figures live in a small separate adapter (Orders, Table Reservations, Appointments, Rentals, Events/Tickets, Fundraisers/Donations, POS, Inventory, Kitchen, Reviews, Delivery, AI Assistant). A new service plugs in its own small module without rebuilding analytics.
- **Proposed `AGENTS.md` Rule** *(to add when implementation starts)*:
  > **Analytics rule:** Every new public page must be covered by the central visitor tracker, every key CTA button must carry a simple `data-track` label, and every new business module must expose its own small performance adapter (never storing raw IPs, messages, or mixed currencies).

---

## 3. Three Views & Access Boundaries

1. **Admin View (`/admin/analytics`)**
   - Platform totals plus per-organizer/entity visitor, source, click, and performance breakdown. Gated by `requireAdmin()`.
2. **Business, Event & Fundraiser Views**
   - **Organization / Business** (`/dashboard/org/[id]/analytics` & `/dashboard/businesses/[id]/analytics`): own website/profile visits and type-appropriate performance only, with **Workforce** kept as its own tab (`Performance` | `Visitors` | `Workforce`). Gated by `checkTenantAccess` / `assertCanManageBusiness`.
   - **Event** (`/dashboard/events/[id]/analytics`, added to the Event sidebar for `owner` and `event_manager` — never `ticket_scanner`): own event/invitation page visits, funnel, tickets, and check-ins. Gated by `assertCanManageEvent`.
   - **Fundraiser** (`/dashboard/fundraisers/[id]/analytics`): own campaign visits, share clicks, funnel, and currency-grouped donations. Gated by `assertCanManageFundraiser`.
3. **Personal Dashboard View (`/dashboard/analytics`)**
   - Signed-in user's own events, fundraisers, articles, products, and accessible organizers only — never summing different currencies or different organizers.

---

## 4. What Exists Now

- **Existing analytics pages**:
  - `app/dashboard/analytics/page.tsx`: 3 account totals (summing `raised` in `$` across currencies) + `"Detailed charts are coming soon"` placeholder.
  - `app/dashboard/org/[id]/analytics/page.tsx`: Real workforce/shift analytics (`7d`/`30d`/`month`/`custom`, branch filter). No visitor tracking yet.
  - `app/dashboard/businesses/[id]/analytics/page.tsx` & `app/dashboard/fundraisers/[id]/analytics/page.tsx`: 8-line placeholders.
  - `app/api/events/[id]/analytics/route.ts`: Operational event metrics via `lib/event-metrics.ts`. No visitor tracking yet.
  - `app/admin/`: No `/admin/analytics` page yet.
- **Google Analytics & Consent**:
  - `components/PrivacySafeGoogleAnalytics.tsx` (`app/layout.tsx`, `app/[locale]/layout.tsx`) loads `@next/third-parties/google` (`NEXT_PUBLIC_GA_MEASUREMENT_ID`) and disables GA only on `/kitchen/**`. It does **not** check `getCookieConsent()`.
  - `components/CookieConsent.tsx` saves `"accepted"` / `"declined"` in `localStorage` (`Aldriva-cookie-consent`).
  - `app/privacy/page.tsx` and `app/cookies/page.tsx` exist.

---

## 5. Part 1: Visitors & Unique Visitors (No Double Counting)

### Tracked Signals
- **Visits (page views)**, **sources** (`referrer` host + `?src=` / `utm_*` tags including WhatsApp `wa`, Facebook `fb`, Instagram `ig`, copy `copy`, QR `qr`), **country & city** (from Vercel geo headers at ingest time, never storing IPs), **device** (`mobile`, `tablet`, `desktop`), **popular pages**, **button clicks** (`event_name`), **hour of day** (`0–23`), and **funnel drop-off steps** (`page_view` → `cta_click` → `checkout_start` → `completed`).

### What "Daily Visitors" Really Means & How We Avoid Double Counting
- Because we do not use tracking cookies, each visitor gets a **server-side daily hash**: `HMAC-SHA256(daily_salt, ip + "|" + device_family)`, and the IP is discarded immediately.
- Because visitor IDs change every day, a person returning on another day counts again. Multi-day visitor figures are therefore called **"daily visitors"** (never "true 7-day unique visitors").
- **Why you cannot add page/source/city counts together:** If one person visits 3 pages on Monday, summing page rows would count them 3 times on Monday.
- **Our rule**:
  1. **Separate entity daily visitor total**: Save each business/event/fundraiser's daily visitor total (`COUNT(DISTINCT visitor_hash)` for that entity on that local day) in its own entity-level daily summary table/row — **separate** from the page, source, and city breakdown rows.
  2. **Honest labeling**: Single-day entity cards show **Visitors today**; multi-day ranges show **Daily visitors** (sum of daily visitors across the days in range).

### Showing Untotalled Days Immediately & Safe Purge
- Dashboard queries read **completed, totalled days from `analytics_daily_rollups`** and **read raw `analytics_events` for any day not yet totalled** (whether today or a missed/delayed previous day).
- The daily cron job deletes raw `analytics_events` older than 30 days **only after** verifying their totals for that day have been saved in `analytics_daily_rollups`.

### Server-Side Owner Resolution & Local Time Zone
- **Never trust an owner ID sent by the browser**: `/api/analytics/collect` resolves `entity_type`, `entity_id`, and `organizer_id` strictly on the server from the request's `host` and `path`:
  - **Custom domains & subdomains**: Look up `host` in `tenant_websites` (custom domain / subdomain mapping) to resolve `organizer_id`.
  - **Platform paths**: Resolve slug/id on the server (`/site/[slug]` → `tenant_websites.tenant_id`; `/businesses/[slug]` → `businesses.organizer_id`; `/events/[slug]` → `events.organizer_id`; `/fundraisers/[slug]` → `fundraisers.organizer_id`; `/invitation/[token]` → `event_invitations` → `events.organizer_id`; `/articles/[slug]` → `articles.owner_id`; `/products/[slug]` → `products.owner_id`).
  - **New pages**: Handled automatically by the same central server resolver.
  - **No known owner**: Platform pages with no owner (homepage, `/events`, `/privacy`, `/cookies`) count in **platform totals only** (`organizer_id = null`).
- **Local time zone**: `day` and `hour_of_day` (0–23) are computed using the business/website's local time zone (`resolveWebsiteTimezone` / `DEFAULT_SITE_TIMEZONE`), matching Overview.

---

## 6. Part 2: Business Performance (Per Type) — Current Data Support

Live staging row completeness is **not verified**; assessment is from repository code and migrations.

| Metric / Module | Support Today | Notes |
|---|---|---|
| **Revenue by currency** | **Supported today** | `orders`, `ticket_orders`, `donations`, `rental_bookings`/`rental_payments`, `product_orders`, `pos_sales` store `currency`. Never sum across currencies. |
| **Orders & average order** | **Supported today** | `orders` and `product_orders`; 2-decimal precision (`total / paid_count`). |
| **Shop best sellers** | **Partly** | `product_orders` and `order_items` (`orders`) exist separately; top items work per channel, not unified in one table. |
| **Table reservations** | **Supported today** | `reservations` (`booking_type = 'table'`): pending, confirmed, seated, completed, no-show, cancelled, covers (`party_size`), hourly demand. |
| **Appointments & no-shows** | **Supported today** | `reservations` (`booking_type = 'appointment'`): pending, confirmed, completed, no-show, cancelled, busiest hours. |
| **Kitchen** | **Partly** | Order status timestamps and cook intervals (`cookPerformance`) exist; prep/wait times depend on live cook/kitchen status transitions being used. |
| **Delivery** | **Partly** | `orders.fulfilment_type = 'delivery'` and courier routes (`app/api/courier/`) exist; delivery counts and statuses work today, while courier transit timing depends on live courier adoption. |
| **Reviews** | **Supported today** | `reviews` table/routes exist for count, average rating, and rating distribution (live population not verified). |
| **AI Assistant (counts only)** | **Partly** | Rejection/admin logs exist; user-facing AI session/tool-use counts need a lightweight counter (store **counts only — never prompts or message text**). |
| **Repeat customers** | **Partly** | Built for Donors (`donorGroupKey`, keeping anonymous gifts separate). Not built yet for normalized guest email/phone on `orders` or `reservations`. |
| **Cancellations & refunds** | **Partly** | Supported on `orders`, `reservations`, `donations`, `rental_payments`. POS refunds/voids remain incomplete (`docs/HANDOFF.md`). |
| **Rental use & unpaid balances** | **Supported today** | `vehicles`, `rental_bookings`, `rental_payments` (`RentalOverview.tsx`). |
| **Tickets & check-ins** | **Supported today** | `tickets`, `ticket_orders`, `ticket_instances`, `ticket_checkins` (`lib/event-metrics.ts`). |
| **Donations & donors** | **Supported today** | `fundraisers`, `donations` (`lib/fundraiser-dashboard.ts`). |
| **POS sales & low stock** | **Partly** | `pos_sales` + `inventory_items` / `inventory_balances` (`min_stock`, `inventory_movements`). Supports SKUs, on-hand/reserved/available, low-stock count, movements in/out; stock valuation needs unit cost populated. |

---

## 7. Proposed Tables & Access Rules (Design Text Only — Not Executed)

1. **`analytics_events` (raw events, 30-day TTL)**
   - `id` (uuid PK), `occurred_at` (timestamptz), `event_type` (`page_view` | `cta_click` | `funnel_step`), `event_name` (text — button name or drop-off step), `path` (text), `entity_type` (text), `entity_id` (uuid nullable), `organizer_id` (uuid nullable), `visitor_hash` (text), `source` (text), `utm_source` (text), `utm_medium` (text), `utm_campaign` (text), `referrer_host` (text), `country` (text), `city` (text), `hour_of_day` (smallint 0–23), `device_type` (`mobile` | `tablet` | `desktop`).
   - Indexes: `(organizer_id, occurred_at DESC)`, `(entity_type, entity_id, occurred_at DESC)`, `(occurred_at)`.

2. **`analytics_daily_rollups` (long-term totals — keeps city, hour, button name & drop-off steps)**
   - `day` (date, in business local time zone), `organizer_id` (uuid nullable), `entity_type` (text), `entity_id` (uuid nullable), `path` (text), `event_type` (text), `event_name` (text), `source` (text), `country` (text), `city` (text), `hour_of_day` (smallint), `device_type` (text), `views` (int), `clicks` (int).
   - To keep free-tier storage small, the nightly rollup keeps top cities per entity/day and groups long-tail single-visit cities into `"Other"`.

3. **`analytics_entity_daily_totals` (separate per-entity daily visitor total)**
   - `day` (date, in business local time zone), `organizer_id` (uuid nullable), `entity_type` (text), `entity_id` (uuid nullable), `views` (int), `daily_visitors` (int — exact `COUNT(DISTINCT visitor_hash)` for that entity on that day, never summed across page/source/city rows).

4. **Access Rules (RLS + Server Guards)**
   - RLS enabled on both tables; **zero** direct browser `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies.
   - Writes go only through `POST /api/analytics/collect` using `createSupabaseAdmin()` after bot/origin/rate-limit checks.
   - Reads go through server components/loaders gated by `requireAdmin()`, `checkTenantAccess`, `assertCanManageBusiness`, `assertCanManageEvent`, or `assertCanManageFundraiser`.

---

## 8. Bot Filtering, Rate Limiting & Privacy

- **Bot & Link-Preview Filtering**: Drop known crawlers/link-previews (`bot`, `crawler`, `spider`, `headless`, `WhatsApp/`, `facebookexternalhit`, `Twitterbot`, `Slackbot`, `Discordbot`, `TelegramBot`, `curl/`, `python-requests`), `Next-Router-Prefetch` / `Purpose: prefetch`, and non-`POST` requests before any DB write.
- **Rate Limiting Across Vercel's Multiple Servers**:
  - Vercel serverless functions are stateless and scale across multiple instances, so an in-memory `Map` only throttles bursts on a single warm instance.
  - **Free-plan approach**: Layer (1) per-instance in-memory token bucket to drop rapid client spam at zero cost, (2) strict payload/origin/bot validation so invalid requests never touch Supabase, and (3) a lightweight Supabase/SQL daily event cap or Edge/WAF rule if needed.
- **Privacy**:
  - **Never store** passwords, tokens, payment details, messages, emails, or raw IP addresses.
  - IP is used only in memory to read Vercel `x-vercel-ip-country` / `x-vercel-ip-city` headers and compute the daily-rotating `visitor_hash`, then discarded.
  - Update `app/privacy/page.tsx` and `app/cookies/page.tsx` to document cookieless aggregate visit counting, 30-day raw retention, and removal of Google Analytics.

---

## 9. Free-Plan Limits & What Changes If We Upgrade

| Resource | Current Free Plan Design | What Changes If We Upgrade (Supabase Pro / Vercel Pro) |
|---|---|---|
| **Raw visit retention** | **30 days** (`analytics_events` purged daily) | Can extend to **90–365 days** for longer multi-month distinct-visitor & funnel queries. |
| **Rollup schedule** | **1 cron run/day** (Vercel Hobby limit); today's figures queried live from `analytics_events` | Can run rollups **hourly or every 15 minutes** and add Upstash/Redis distributed rate limiting across all Vercel regions. |
| **Database size & egress** | Keep under 500 MB via 30-day purge + `"Other"` city tail grouping + no bot writes | Higher storage (8 GB+) and egress headroom to keep full ungrouped city/path granularity for years. |

---

## 10. Screens & Build Order

All screens use the new dashboard design (`OverviewTile`, `rounded-[22px]` cards, `rounded-full` buttons/tabs, full width, EN & FR, dark mode, currencies separate).

### Build Order (Small & Testable Stages)
1. **Stage 1 — Consent & Privacy Alignment**: Gate `PrivacySafeGoogleAnalytics` on `getCookieConsent() === "accepted"`; update `/privacy` and `/cookies` (EN/FR).
2. **Stage 2 — Modular Business Performance**: Build small per-service adapters and upgrade `/dashboard/org/[id]/analytics`, `/dashboard/businesses/[id]/analytics`, `/dashboard/events/[id]/analytics`, `/dashboard/fundraisers/[id]/analytics`, and `/dashboard/analytics` using existing DB tables.
3. **Stage 3 — Visitor Tracking Schema & Ingest**: Author `analytics_events` + `analytics_daily_rollups` migration + RLS; build `POST /api/analytics/collect` with bot filtering, daily hash, geo headers, and rate limiting + unit tests.
4. **Stage 4 — Nightly Rollup & 30-Day Purge Cron**: Add `/api/cron/analytics-rollup` to `vercel.json` (1x/day) and build the merged `rollups + live today` query helper.
5. **Stage 5 — Central Tracker, Visitor UI & GA Removal**: Mount the central public tracker + `data-track` labels + `?src=` share tags, wire visitor tabs/charts into Admin (`/admin/analytics`) and Tenant/Personal views, verify, and **remove Google Analytics**.
