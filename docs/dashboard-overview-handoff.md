# Dashboard Overview Redesign — Phase A Handoff

Date: 2026-11-08  
Branch: `feat/dashboard-overview-redesign`  
Status: **PHASE A COMPLETE**

---

## 1. What was built in Phase A

### A. Capability-Composed Overview Shell
- **`components/dashboard/overview/CapabilityOverviewSections.tsx`**: Registry mapping enabled business capabilities (`BOOKINGS`, `SERVICES`, `ORDERS`/`MENU`, `PRODUCTS`, `EVENTS`, `FUNDRAISING`, `REVIEWS`) to modular, priority-ordered overview sections.
- **`components/dashboard/overview/ModuleSection.tsx`**: Section wrapper with client `<ErrorBoundary>` + `<Suspense>` fallback, guaranteeing that an error in one module never breaks the rest of the overview.
- **`components/dashboard/overview/OverviewShell.tsx`**: Rewritten padding-free container with `max-w-6xl mx-auto`, `sr-only <h1>` for screen reader accessibility, and 60-second background auto-refresh with relative timestamp ("Updated just now" / "Updated N min ago").
- **`components/dashboard/overview/EntityHeader.tsx`**: Sticky 48px workspace header (`sticky top-14 sm:top-16 z-[var(--z-sticky)]`) with business name, operational status badge, period selector, and refresh button.
- **`components/dashboard/overview/AttentionCard.tsx`**: Single grouped card replacing the old multi-card `AttentionStrip`. 3px semantic tone bar, icon, title, detail, and expand-in-place ("See all N items").
- **`components/dashboard/overview/SetupBanner.tsx`**: 44px slim single-line banner replacing the multi-row card; opens a bottom sheet with checklist progress.
- **`components/dashboard/overview/StatCard.tsx`**: KPI tile with tabular numerals, loading skeleton, multi-currency tag, and delta display.
- **`components/dashboard/overview/StatusChip.tsx`**: Semantic status chip resolving against live CHECK constraints via `lib/dashboard/status-map.ts`.
- **`components/dashboard/overview/EmptyState.tsx`**: Inline, section, and blocked empty states with tap-accessible action buttons (>= 44px).
- **`components/dashboard/overview/InsightCard.tsx`**: Recommendation cards with 3px left border tone.
- **`components/dashboard/overview/QuickActionTile.tsx`**: Primary (48px solid `--primary`) and secondary (72px 2-col) action tiles.
- **`components/dashboard/overview/TrendChart.tsx`**: Recharts area chart with 10% flat fill and accessible `<table>` fallback.

### B. Service and Booking Overviews with Real Tenant Data
- **`components/dashboard/overview/modules/BookingsSection.tsx`**: Tenant-scoped server component querying `public.reservations` for `booking_type = 'appointment'` (and tables), computing scheduled/confirmed/pending counts and upcoming bookings with status chips and service types.
- **`components/dashboard/overview/modules/ServicesSection.tsx`**: Tenant-scoped server component querying `public.services`, displaying active services, unpriced services, and catalog preview rows with direct links to add or edit.
- **`components/dashboard/overview/modules/OrdersMenuSection.tsx`**: Orders and gross sales summary with live status chips.
- **`components/dashboard/overview/modules/ProductsSection.tsx`**, **`EventsSection.tsx`**, **`FundraisingSection.tsx`**, **`ReviewsSection.tsx`**: Modular sections for remaining capabilities.
- **`lib/dashboard/date-range.ts`**: Unified date-range handling for `today`, `7d`, `30d`, `month`, and `custom` period windows computed relative to the site timezone (`lib/date-timezone.ts`).
- **`components/dashboard/overview/PeriodSelector.tsx`**: Bottom sheet period picker writing `?period=`, `?from=`, and `?to=` to URL params.

### C. Unified Mobile Bottom Navigation & Stacking Scale
- **`components/nav/DashboardBottomBar.tsx`**: Fixed 4-tab mobile bottom bar (`fixed inset-x-0 bottom-0 z-[var(--z-bottom-bar)]`, `pb-[env(safe-area-inset-bottom)]`, `lg:hidden`):
  1. Overview (`/dashboard/org/{id}/overview`)
  2. Live ops / Website (`/dashboard/org/{id}/orders` or `/reservations` when live domain exists; fallback to `/website`)
  3. Manage (`/dashboard/org/{id}/services` or `/menu` or `/products` by capability)
  4. More (opens bottom sheet)
- **`components/nav/DashboardMoreSheet.tsx`**: Accessible modal bottom sheet (`z-[var(--z-sheet)]`, backdrop `z-[var(--z-sheet-backdrop)]`, Esc key and backdrop dismissal) containing remaining workspace destinations + "Back to Aldriva Dashboard".
- **`app/globals.css`**: Standardized z-index scale custom properties (`--z-content: 0`, `--z-sticky: 10`, `--z-bottom-bar: 20`, `--z-cookie: 25`, `--z-sheet-backdrop: 30`, `--z-sheet: 40`, `--z-dialog: 50`, `--z-toast: 60`), `--app-navbar-h`, and `--bottom-bar-h`.
- **`app/dashboard/org/[id]/layout.tsx`**: Double-gutter padding fix + content padding to clear the bottom bar (`pb-[calc(var(--bottom-bar-h)+1.5rem)] lg:pb-6`), mounting `<DashboardBottomBar>`.

### D. Migrations (Written, NOT Applied)
- **`db/migration_231_overview_rollups.sql`**: 6 SECURITY DEFINER tenant-scoped rollup functions (`overview_sales_rollup`, `overview_bookings_rollup`, `overview_events_rollup`, `overview_donations_rollup`, `overview_catalog_counts`, `overview_activity_feed`).
- **`db/migration_231_overview_rollups_rollback.sql`**: Full rollback twin.

---

## 2. Test Verification

Run targeted test suite:
```powershell
node --require ./scripts/test-server-only-alias.cjs --test lib/dashboard/__tests__/status-map.test.cjs lib/dashboard/__tests__/module-registry.test.cjs lib/dashboard/__tests__/date-range.test.cjs lib/dashboard/__tests__/bottom-bar.test.cjs lib/__tests__/org-dashboard-modules.test.cjs lib/__tests__/phase5-overview.test.cjs
```
**Result**: 126 tests pass, 0 fail.

---

## 3. Manual Staging Test Steps

1. **Mobile Bottom Bar (360px / 390px / 430px)**:
   - Log into `/dashboard/org/<org-id>/overview` in responsive view mode (360px width).
   - Verify the bottom bar has exactly 4 tabs: Overview, Live ops (or Website), Manage, More.
   - Verify active tab highlighting uses `--primary` (#c2410c).
   - Tap "More" -> verify the sheet smoothly slides up above the bottom bar with `z-[var(--z-sheet)]` without being obscured by page content.
   - Tap "Back to Aldriva Dashboard" or backdrop to dismiss.
2. **Desktop View (>= 1024px)**:
   - Expand viewport to 1280px.
   - Verify the mobile bottom bar is hidden (`lg:hidden`) and the desktop sidebar remains the primary navigation.
3. **Period Selector**:
   - Tap the period button in the header -> select "Last 7 days".
   - Verify the URL updates to `?period=7d` and the overview reloads with the 7-day date window.
4. **Service & Booking Real Data**:
   - For a service business, verify active services count, service list rows, and duration labels.
   - Tap "+ New Service" -> navigates to `/dashboard/org/<id>/services/new`.
   - For an organization with bookings, verify upcoming appointments with status chips (`pending`, `confirmed`).
   - For an organization with 0 bookings, verify the in-place empty state ("No bookings scheduled in this period.") renders cleanly without breaking layout.

---

## 4. Risks & Mitigations

- **Migration 231 is draft-only**: SQL rollups are not yet applied on staging. Page components currently fall back to direct Supabase queries with tenant scoping via `createSupabaseAdmin()` and `checkTenantAccess`.
- **Landscape / Safe Area Insets**: Viewport fit (`viewportFit: cover`) will be added in PR 8 per spec; `pb-[env(safe-area-inset-bottom)]` is already in place on the bottom bar so it will safely adapt as soon as cover is enabled.

---

## 5. What the Next Phase (Phase B / PR 3) Needs

- PR 3: Port Fundraiser overview onto the unified shell (`/dashboard/fundraisers/{id}/overview`).
- PR 4: Restaurant specific modules (`RestaurantModules.tsx`, Kitchen queue card).
- PR 6: Event overview port onto the unified shell (`/dashboard/events/{id}/overview`).
- Apply migration 230 (`fundraisers.end_date`) and 231 (`overview_rollups`) when staging migration window opens.
