# Dashboard Redesign Progress

Target: Apply the visual design of `design-reference/corbel-sales-dashboard.tsx.txt` in Aldriva colours (Zinc neutrals + Brand Orange `--brand-700`/`--primary`) to every dashboard page for every business, event, and fundraiser. Look only — preserve all content, data, actions, and permissions.

Branch: `feature/dashboard-redesign`

## Phase 1: Shared Components
- [x] `components/ui/card.tsx` (rounder `rounded-[22px]` surface, clean `border-border`)
- [x] `components/dashboard/DashboardPageHeader.tsx` (Aldriva `--primary` / `--foreground`, clean hierarchy)
- [x] `components/dashboard/DashboardToolbar.tsx` (replace `bg-violet-600` with `bg-primary`, pill/rounded controls, `border-border bg-background/95`)
- [x] `components/dashboard/DashboardTableCard.tsx` (replace `text-violet-500` with `text-primary`, `rounded-[22px]` container)
- [x] `components/dashboard/DashboardEmptyState.tsx` (`rounded-[22px]`, `bg-primary` action button, dark-mode safe tokens)
- [x] `components/dashboard/overview/EntityHeader.tsx` (unified Corbel-inspired header for all businesses, not just `foodOverview`)
- [x] `components/dashboard/overview/StatCard.tsx` (`rounded-[22px]`, clean tabular typography)
- [x] `components/dashboard/overview/AttentionCard.tsx` (`rounded-[22px]`)
- [x] `components/dashboard/overview/SetupBanner.tsx` (`rounded-[22px]`, `border-border bg-card text-foreground`)
- [x] `components/dashboard/overview/QuickActions.tsx` (`rounded-full` pills, `bg-primary` / `bg-card border-border`)
- [x] `components/dashboard/overview/TodayStrip.tsx` (`rounded-[22px]`)
- [x] `components/dashboard/overview/ModuleSection.tsx` (`rounded-[22px]` skeleton)
- [x] `components/dashboard/overview/SalesAnalyticsSection.tsx` (`rounded-[22px]`)

## Phase 2: Overview for All Businesses
- [x] `app/dashboard/org/[id]/overview/page.tsx` (unified Corbel-inspired look for ALL businesses — orders, reservations, rentals/fleet, services, products, events, fundraisers, generic — preserving each business's own data, sections, actions, and permissions)

## Phase 3: Organization Workspace Pages (`app/dashboard/org/[id]/*`)
- [x] `orders/page.tsx` (and `OrdersClient.tsx`, `OrdersFilterTabs.tsx`)
- [x] `reservations/page.tsx` (and `ReservationsClient.tsx`)
- [x] `bookings/page.tsx` (and `BookingsClient.tsx`)
- [x] `kitchen/page.tsx` (and `KitchenManagementClient.tsx`)
- [x] `menu/page.tsx`
- [x] `tables/page.tsx`
- [x] `promotions/page.tsx`
- [x] `analytics/page.tsx`
- [x] `rentals/page.tsx` (`rentals/[bookingId]/page.tsx`, `rentals/settings/page.tsx` pending)
- [x] `fleet/page.tsx` (`fleet/new/page.tsx`, `fleet/categories/page.tsx`, `fleet/[vehicleId]/page.tsx` pending)
- [x] `services/page.tsx` (`services/new/page.tsx`, `services/[serviceId]/page.tsx` pending)
- [x] `products/page.tsx`
- [x] `inventory/page.tsx` (and `InventoryClient.tsx`; sub-routes pending)
- [ ] `pos/page.tsx`, `pos/register/[registerId]/page.tsx`, `pos/shifts/page.tsx`, `pos/shifts/[shiftId]/page.tsx`, `pos/settings/page.tsx`, `pos/import/page.tsx`
- [x] `events/page.tsx`
- [x] `fundraisers/page.tsx`
- [x] `reviews/page.tsx`
- [x] `gallery/page.tsx`
- [x] `blog/page.tsx`
- [x] `volunteers/page.tsx`
- [x] `branches/page.tsx` (`branches/[branchId]/page.tsx` pending)
- [ ] `website/page.tsx`, `website/new/page.tsx`, `website/builder/page.tsx`
- [x] `settings/page.tsx`, `roles/page.tsx`, `staff/page.tsx` (`staff/[staffId]/page.tsx`, `workforce/page.tsx`, `workforce/roster/page.tsx`, `verify/page.tsx`, `ai/page.tsx`, `ai/settings/page.tsx` pending)

## Phase 4: Event Dashboard Pages (`app/dashboard/events/**`)
- [x] `app/dashboard/events/page.tsx` (`new/page.tsx` pending)
- [x] `app/dashboard/events/[id]/overview/page.tsx` (and `page.tsx`)
- [ ] `app/dashboard/events/[id]/guests/page.tsx`
- [ ] `app/dashboard/events/[id]/checkins/page.tsx` & `scan/page.tsx`
- [ ] `app/dashboard/events/[id]/team/page.tsx`
- [ ] `app/dashboard/events/[id]/seating/page.tsx`
- [ ] `app/dashboard/events/[id]/operations/page.tsx`
- [ ] `app/dashboard/events/[id]/ticket-design/page.tsx`
- [ ] `app/dashboard/events/[id]/memories/page.tsx`
- [ ] `app/dashboard/events/[id]/invitation-home/page.tsx`, `invitation-page/page.tsx`, `invitation-design/page.tsx`

## Phase 5: Fundraiser Dashboard Pages (`app/dashboard/fundraisers/**`)
- [x] `app/dashboard/fundraisers/page.tsx` (`new/page.tsx` pending)
- [x] `app/dashboard/fundraisers/[id]/overview/page.tsx`
- [ ] `app/dashboard/fundraisers/[id]/analytics/page.tsx`
- [ ] `app/dashboard/fundraisers/[id]/donations/page.tsx`
- [ ] `app/dashboard/fundraisers/[id]/donors/page.tsx`
- [ ] `app/dashboard/fundraisers/[id]/beneficiaries/page.tsx`
- [ ] `app/dashboard/fundraisers/[id]/updates/page.tsx`
- [ ] `app/dashboard/fundraisers/[id]/settings/page.tsx`

## Phase 6: Business, Organization & Account Dashboard Pages
- [ ] `app/dashboard/businesses/**`
- [ ] `app/dashboard/organizations/**`
- [ ] `app/dashboard/page.tsx`, `analytics/page.tsx`, `reports/page.tsx`
- [ ] `app/dashboard/products/**`, `articles/**`, `messages/page.tsx`, `attendees/page.tsx`, `donations/page.tsx`, `beneficiary/page.tsx`, `settings/**`
