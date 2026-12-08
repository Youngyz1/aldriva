# Fundraiser Currency — Phase 2 Runtime and Totals

**Status:** Phase 1 foundation present; Phase 2 runtime implementation is in the working tree. Migration 315 is owner-reported applied on staging (not independently queried). Migration 316 is draft only.  
**Branch:** `feat/fundraiser-currency`  
**Migration:** 315 (`db/migration_315_fundraiser_currency.sql`)

## Scope and owner decisions

Launch codes are USD, NGN, GHS, XOF, XAF, and KES. XOF/XAF use exponent 0; the other codes use exponent 2. Each fundraiser has one currency, selected at creation, and currency becomes immutable after any donation or Bachs processing job exists. Campaign currency controls price, goal, and display only; no campaign restricts Bachs payment methods. Checkouts keep campaign currency in `pricing.currency` and `billing_currency`, and omit `payment_method_types` so the overlay can offer account-enabled methods and conversions. There is no cross-currency summing of campaign totals. Minimum donation values are placeholders pending owner/Bachs confirmation.

Phase 1 added the shared exact-currency helper, declarations, focused tests, and migration 315. Phase 2 adds campaign currency to checkout, webhook verification, forms, displays, donation records, receipts, totals, reports, and legacy-route guards. Migration 316 drafts currency-matched fundraiser totals and database checks; it has not been applied.

## Foundation

`lib/currency.mjs` is dependency-free. It exports the supported list, case-insensitive normalization and checking, exponents, exact bigint major/minor parsing and formatting, the minimum table, and goal presets. `lib/currency.d.mts` supplies TypeScript declarations. The parser accepts plain unsigned decimal strings and finite numbers, rejects signs, exponent notation, separators, whitespace, malformed values, and non-zero excess precision, and allows excess trailing zeroes. It performs no floating-point arithmetic.

`lib/__tests__/currency.test.cjs` covers all six codes, input rejection/acceptance, 12-digit round trips, minimum entries, and cross-checks against `lib/pos/money.ts`. The test is registered in `test-files.json`.

## Migration behavior and compatibility

- Migration 315 adds `fundraisers.currency text NOT NULL DEFAULT 'USD'` with the uppercase three-letter format CHECK. Existing rows receive USD; new inserts that omit the column continue to receive USD.
- A `SECURITY DEFINER` trigger with `search_path = public` blocks currency changes when a donation or Bachs processing job exists for that fundraiser. Existing fundraising RLS policies and grants are untouched.
- Migration 309's unnamed inline job CHECK resolves to `bachs_donation_processing_jobs_currency_check`; migration 315 replaces it with the uppercase three-letter format CHECK. Job table RLS and grants are untouched.
- `enqueue_bachs_donation_processing_job` keeps its 13-argument signature, validation, idempotency checks, and service-role-only grant. Its currency gate accepts uppercase three-letter codes and stores `upper(p_currency)`. Phase 2 sends the fundraiser currency and migration 316 adds a job-to-fundraiser currency trigger.
- `record_bachs_donation_from_processing_job(uuid)` is not replaced: migration 309 inserts `v_job.currency` into `donations.currency` and uses the same currency for the beneficiary ledger. It has no USD-only guard.
- `claim_bachs_donation_processing_jobs(integer)` (309), `claim_bachs_donation_processing_job(uuid)` (314), and the runner/cron job reads and updates operate on job status/lease fields and remain valid because the currency column type and RPC signatures do not change.
- Fundraiser reads and updates continue to work: the new column has a USD default, and the immutability trigger is limited to updates that name `currency` and only raises when its value actually changes. Donation rows are not backfilled or modified.
- The forward mirror `supabase/migrations/20261207020000_migration_315_fundraiser_currency.sql` is byte-identical to the canonical `db/` forward file (SHA-256 `45D68E06C6739B4E6AD12DC5F80BA71742BE6C8920057ED690085066976F9DFF`).
- The rollback refuses to proceed while any fundraiser or job row contains a non-USD currency. It does not rewrite donations.

## Phase 2 behavior

- Bachs checkout loads currency from the fundraiser row, parses major-unit input to exact `bigint` minor units, enforces the configured minimum, serializes the provider amount at the currency exponent, and omits `payment_method_types` for all currencies. The client currency is ignored by the route.
- The webhook loads fundraiser currency independently. Checkout and metadata currency must equal the fundraiser currency. A payment is accepted when its charge currency matches and its charge amount exactly matches the checkout total, or when the charge currency differs and its settlement currency and settlement amount exactly match the fundraiser currency and checkout total. Legacy Stripe and NOWPayments donation routes return a clear conflict for non-USD fundraisers.
- Donation rows are uppercased by migration 316's trigger; the Bachs processing job must match its fundraiser currency. Raised totals filter on `upper(donations.currency) = upper(fundraisers.currency)` and counted statuses.
- Campaign pages, donation checkout, create/edit forms, receipts, certificates, and donation emails format exact values at the selected currency exponent. XOF/XAF inputs require whole units. Platform summaries and reports present per-currency groups.
- Minimum values in `lib/currency.mjs` are still owner/Bachs placeholders. Account-enabled Bachs methods and minimum acceptance are not confirmed by a live account test.
- `lib/__tests__/bachs-donation-currency.test.cjs` exercises the charge/settlement rules, exact amounts, metadata and checkout currency checks, and unrestricted checkout method types across all six currencies. Currency tests cover format and form exponent/lock rules. Full final command output is recorded in the task report.

### Fundraiser schema, RLS, and trigger audit

- The current snapshot definition is `db/schema.sql:444-467` (`CREATE TABLE public.fundraisers`). Later table alterations found by the `db/` scan are `db/migration_04_fundraisers_additions.sql`, `db/migration_13_fundraisers_organizer_ownership.sql`, `db/migration_14_fundraiser_fixes.sql`, `db/migration_16_homepage_cms.sql`, `db/migration_18_homepage_featured.sql`, `db/migration_21_reviews_and_ratings.sql`, `db/migration_24_fundraiser_category.sql`, `db/migration_26_category_and_media_refactor.sql`, `db/migration_39_add_profile_deleted_at.sql`, `db/migration_41_fundraiser_approval.sql`, `db/migration_47_gofundme_source_columns.sql`, `db/migration_50_beneficiary.sql`, and `db/migration_51_beneficiary_accounts.sql`. `db/import_sources_schema.sql` also idempotently declares source columns.
- Fundraiser table RLS is enabled in migration 13. The policy history on the table is migrations 13, 41, 56, 62, 64, and 101; the 41 status trigger function is later replaced by `db/migration_105_trigger_service_role_gate.sql`. Migration 64's insert policy calls `can_create_fundraiser_for_organizer`, whose function is updated in migration 68. Migration 315 changes none of these policies/functions.
- `public.trg_enforce_fundraiser_status_transition` is a `BEFORE UPDATE` trigger on the fundraiser row (created in migration 41; its function is tightened by 105). The separate `trg_update_fundraiser_raised` trigger runs on donations and updates only the fundraiser's `raised` value (`db/migration_14_fundraiser_fixes.sql:2-22`, `db/donations_schema.sql:57-85`). The new currency trigger is additive and tests `NEW.currency IS DISTINCT FROM OLD.currency`.
- Additional RLS policies on `fundraiser_media`/`fundraiser_updates` query fundraiser `id`, `user_id`, and `organizer_id` in migrations 09, 13, 62, and 101. Those predicates continue to work because the new column does not replace or reinterpret these fields.

### Step 1 source evidence

The requested source bodies were printed during the source audit, with exact file/line pointers here:

- Entire legacy money helper: `lib/money.ts:1-186`.
- POS exponent allowlist, exact parser, and exact formatter: `lib/pos/money.ts:45-95,134-209,224-236` (read only; this phase does not modify `lib/pos/`).
- Bachs cents parser/formatter and checkout-request builder: `lib/bachs-donation.ts:11-128`; validator: `:246-318`.
- Full migration-309 enqueue and record RPC definitions: `db/migration_309_bachs_donation_recovery.sql:66-145,147-289`; the only later function change found in `db/` is migration 314's by-id claim RPC.
- Fundraisers table snapshot: `db/schema.sql:444-467`; table alteration, RLS, and trigger history is listed above.
- Exact job CHECK source: `db/migration_309_bachs_donation_recovery.sql:22` is `currency text NOT NULL CHECK (currency = 'USD')`; PostgreSQL derives `bachs_donation_processing_jobs_currency_check` because the inline CHECK has no explicit name.

### Existing fundraiser query inventory

The source scan across `app/`, `lib/`, `components/`, and `scripts/` found these direct `.from("fundraisers")` call sites. Each reads/writes existing columns; explicit column lists are unchanged, `select()` receives only an additive field, and omitted insert values continue to use the USD default. The RLS and status policies are not changed by migration 315.

- Dashboard/admin/profile data: `components/admin/overview/data.ts:473,598`; `components/dashboard/overview/modules/FundraisingSection.tsx:41`; `lib/admin-data.ts:119,301,438,680`; `lib/dashboard-data.ts:380,471,562,781`; `lib/dashboard-activity.ts:170`; `lib/profile-menu-data.ts:86,131`; `lib/my-things.ts:118,128`; `app/api/dashboard/route.ts:49`; `app/api/dashboard/reports/route.ts:72`; `app/api/dashboard/donations/route.ts:33,39`; `app/dashboard/beneficiary/page.tsx:39`; `app/dashboard/analytics/page.tsx:23`; `app/dashboard/org/[id]/overview/page.tsx:402,404`; `app/dashboard/org/[id]/layout.tsx:89`; `app/dashboard/org/[id]/fundraisers/page.tsx:16`; `app/dashboard/fundraisers/[id]/layout.tsx:14,37,47`; `app/dashboard/fundraisers/[id]/overview/page.tsx:53,56,67`; `app/dashboard/fundraisers/[id]/donations/page.tsx:48`; `app/dashboard/fundraisers/[id]/donors/page.tsx:106`; `app/dashboard/fundraisers/[id]/updates/page.tsx:18`; `app/dashboard/fundraisers/[id]/beneficiaries/page.tsx:10`; `app/profile/[id]/page.tsx:190`; `app/organizers/[id]/OrganizerProfileClient.tsx:166`; `app/organizations/[slug]/OrganizationProfileClient.tsx:193`; `app/org/[slug]/OrganizationProfileClient.tsx:278`; `app/admin/users/[id]/page.tsx:99`; `app/admin/fundraisers/[id]/page.tsx:31`.
- Public pages and content: `app/fundraisers/[slug]/page.tsx:224`; `app/fundraisers/[slug]/donate/page.tsx:21`; `app/fundraisers/edit/[id]/page.tsx:121,305`; `app/donation-confirmation/page.tsx:89`; `app/search/page.tsx:67`; `app/sitemap.ts:58`; `app/HomepageBelowHero.tsx:128,137,170,180`; `app/fundraisers/FundraisersHero.tsx:40`; `app/organizers/OrganizersHero.tsx:34`; `app/organizers/OrganizersDirectory.tsx:56`; `app/beneficiaries/[slug]/page.tsx:72`; `app/admin/homepage/page.tsx:72`; `app/dashboard/organizations/[slug]/fundraisers/page.tsx:22`; `app/dashboard/fundraisers/[id]/beneficiaries/page.tsx:10`; `app/api/admin/homepage/fundraisers/route.ts:30,44,75`; `app/api/admin/homepage/hero-images/candidates/route.ts:29`; `app/api/admin/homepage/hero-card-records/route.ts:27`.
- Donation, beneficiary, receipt, and fundraiser API routes: `app/api/donate/intent/route.ts:71`; `app/api/donate/bachs/route.ts:127`; `app/api/donate/bachs/status/route.ts:47`; `app/api/crypto/create-payment/route.ts:87`; `app/api/receipts/[id]/route.ts:44`; `app/api/receipts/lookup/route.ts:64`; `app/api/certificates/[id]/route.ts:39`; `app/api/donations/route.ts:104`; `app/api/fundraiser-updates/route.ts:43`; `app/api/fundraiser-updates/[id]/route.ts:45`; `app/api/beneficiary/resolve/route.ts:59`; `app/api/beneficiary/record/route.ts:40`; `app/api/beneficiary/invite/route.ts:101`; `app/api/comments/route.ts:326`; `app/api/comments/[id]/like/route.ts:92`; `app/api/articles/entities/route.ts:38`; `app/api/account/route.ts:72,116`; `app/api/account/recover/route.ts:62`; `app/api/dashboard/fundraisers/[id]/route.ts:29`; `app/api/admin/fundraisers/route.ts:23`; `app/api/admin/fundraisers/[id]/route.ts:84,115`; `app/api/admin/fundraisers/[id]/import/route.ts:54,109`; `app/api/gofundme-sync/route.ts:262,279,290,306,313`; `app/import/ImportClient.tsx:268,291,294`.
- Shared, AI, and other server helpers: `lib/fundraiser-data.ts:42,54,252,263,462,597,652`; `lib/donations.ts:72`; `lib/donation-notifications.ts:35`; `lib/receipt.ts:266`; `lib/certificate.ts:286`; `lib/entity-authz.ts:72`; `lib/dashboard-delete.ts:81`; `lib/actions/website-builder.ts:726`; `lib/website-embeds.ts:324`; `lib/homepage-hero-cards.ts:101`; `lib/generateCaption.js:120`; `lib/promotionEngine.js:102`; `lib/ai/tools/tenant/tenant-payments.ts:56`; `lib/ai/tools/tenant/tenant-fundraising.ts:77,105,146`; `lib/ai/tools/get_active_fundraisers.ts:86`.

The relevant SQL callers are `public.get_total_raised()` (`db/migration_40_total_raised_fn.sql:18-28`), `public.update_fundraiser_raised()` (`db/donations_schema.sql:57-85`), the existing fundraiser RLS policies in migrations 13 and 101 (plus status/security policy changes in 41, 53, 56, 62, and 64), and Bachs processing functions in migrations 309/314. The first two only use raised totals; RLS predicates continue to use owner/status fields. Bachs RPC signatures and grants remain stable. No other later migration replaces the enqueue or record RPCs; 314 adds only the by-id claim function.

The migration-309 table declaration uses an unnamed inline `CHECK (currency = 'USD')`; PostgreSQL derives its name as `bachs_donation_processing_jobs_currency_check`. The complete function bodies reviewed were `enqueue_bachs_donation_processing_job` at `db/migration_309_bachs_donation_recovery.sql:66-145` and `record_bachs_donation_from_processing_job` at `:147-289`; both were printed during the source audit.

## Before/after implementation audit

The sections below record the USD-only behavior reviewed before Phase 2. The implementation and current verification are summarized above and in the report below; treat these bullets as the before-state audit, not current code status.

Line references below are the current USD assumptions to revisit. This is a planning list; none of these runtime files is changed in Phase 1.

### Bachs checkout builder and donate route

- `lib/bachs-donation.ts:11-50,69-128,142-150,246-318` — USD cents parser/formatter, USD-only checkout metadata and billing currency, `$1` floor, and USD-only webhook validation/result type.
- `app/api/donate/bachs/route.ts:84-104,154-163` — parses donation/tip as USD cents, requires USD, applies the USD floor/cap, and builds the checkout.

### Webhook validator and job/record code

- `app/api/webhooks/bachs/route.ts:60-93` — passes verified USD cents divided by 100 and USD currency into the enqueue and record flow.
- `db/migration_309_bachs_donation_recovery.sql:66-145` — enqueue RPC rejects non-USD and stores literal USD; migration 315 updates this RPC.
- `db/migration_309_bachs_donation_recovery.sql:147-289` — record RPC already carries `v_job.currency` into donations and the beneficiary ledger; review amount/unit assumptions during Phase 2.
- `lib/bachs-donation-runner.ts:48-62,143-178,216` and `app/api/cron/bachs-donations/route.ts:17` — job reads, recording RPC, and claim calls that must preserve the selected campaign currency through recovery.

### Legacy Stripe and NOWPayments donation routes

- `app/api/donate/intent/route.ts:31-142` — creates Stripe intents with body/default currency and multiplies amounts by 100; later must reject non-USD campaigns.
- `app/api/webhooks/stripe/route.ts:520-545,1033-1051` — donation webhook divides Stripe amount by 100 and records/notifies using the payment currency; later must enforce the campaign's USD-only legacy payment rule.
- `app/api/donate/route.ts:2-25` — deprecated legacy donation endpoint; confirm it remains non-operative.
- `app/api/crypto/create-payment/route.ts:35-100,181-220` — accepts a caller currency (default USD), creates a NOWPayments invoice, and inserts it on the fundraiser; later must reject non-USD fundraisers.
- `app/api/crypto/webhook/route.ts:48-150,252-278,341-346` — activates tagged and legacy donation rows after NOWPayments payment; preserve status/receipt behavior while ensuring non-USD campaign donations cannot enter through the legacy provider.

### `recalculateFundraiserRaised`

- `lib/donations.ts:37-82` — sums successful donation amounts without grouping by currency and writes one `fundraisers.raised` value.
- `db/donations_schema.sql:57-85` — donation status trigger recomputes fundraiser `raised` from successful donation amounts; ensure the one-currency-per-fundraiser invariant remains reflected in this total.

### Platform-wide totals

- `db/migration_40_total_raised_fn.sql:18-28` — returns a single sum across fundraisers.
- `app/fundraisers/FundraisersHero.tsx:28-42,84` — consumes that scalar and formats it with the USD-oriented `money` helper.
- `app/organizers/OrganizersHero.tsx:17-54,88` — sums published fundraiser amounts into one community figure and adds `$`.
- `components/dashboard/overview/modules/FundraisingSection.tsx:57-58,83-85,121,126` — sums campaigns with differing currencies and labels the aggregate using the first campaign's code; individual rows already pass a currency.
- `lib/admin-data.ts:704,724` — admin fundraiser and donation recent-activity values use `formatAdminMoney` without selecting/passing currency.
- `lib/dashboard-data.ts:701-751,775-828` — personal and organizer dashboard donation totals sum amounts without currency grouping.
- `app/profile/[id]/ProfileClient.tsx:115-123,152-153,343-350,445,553` — profile totals sum across gifts/campaigns and use one USD `money` formatter.
- `app/api/dashboard/reports/route.ts:126-169` — daily, per-campaign, organizer, and total donation aggregates sum values across currencies.
- `app/admin/fundraisers/page.tsx:351,404-427,483,584-586` and `app/admin/fundraisers/[id]/page.tsx:32,52-54,87-88` — admin totals and per-fundraiser values are rendered with a USD-only helper and the detail query omits currency.

### Fundraiser page and create/edit forms

- `lib/fundraiser-donations.ts:1` — shared donor sorting/display constant is fixed to USD.
- `app/fundraisers/[slug]/page.tsx:225-226,296,383,416,443,579,587,603,669-671,849-852` — the fundraiser query omits currency, donor top sorting filters to the shared USD constant, and share/floating-action/donor widgets receive that constant.
- `components/FundraiserDonationPanel.tsx:355` and `app/fundraisers/[slug]/FundraiserActions.tsx:185` — progress copy formats goals using the currency prop; callers currently supply the USD constant.
- `messages/en.json:809,811,820` and `messages/fr.json:809-811,820` — English goal/bar copy appends USD and top-donation empty states name USD; French goal copy omits the code, while its top-donation empty state names USD. These produce the current “of {amount} USD”/“of $1K USD” style.
- `app/fundraisers/[slug]/DonateButton.tsx:18,22-23,28-38,51-62` — legacy preset amounts show a `$` prefix and submit to the deprecated `/api/donate` endpoint; verify whether this component is still reachable before editing it.
- `app/create-fundraiser/page.tsx:116-117,171-174,349-350,449,628-635,726-727` — no currency choice or stored currency; previews use the USD formatter, the goal input has a fixed minimum of 1, and goal/raised values are plain numbers.
- `app/fundraisers/edit/[id]/page.tsx:53-54,156-157,313-314,389-390` — edit form loads/saves goal and raised values but has no currency field or immutable-currency guard.
- The create form currently has no amount presets; its goal preview/input locations above are where the new saved currency and formatter will be introduced.

### Donate-page payment strip

- `app/fundraisers/[slug]/donate/page.tsx:22-48` — loads fundraiser fields without currency.
- `app/fundraisers/[slug]/donate/DonatePage.tsx:190-201,278-310,321-339,517-528,574-653,747-816,864` — USD minimum/decimal arithmetic, USD request payloads, `$` raised/goal display, `USD` label, and Bachs/Crypto payment strip.
- `app/[locale]/fundraisers/[slug]/donate/DonatePage.tsx:152-230,356-367,413,490-493,631-695` — another existing component contains USD-only Stripe/NOWPayments logic and formatting; no locale `page.tsx` was found alongside it during the route scan, so confirm reachability before changing it.

### Donation receipts, certificates, and emails

- `lib/receipt.ts:105-106,248-261,342` — PDF and email amount formatting hardcodes USD symbol/two decimals even though donation currency is selected.
- `lib/certificate.ts:152-153,270-313,344` — PDF accepts currency but formats by numeric locale; certificate email hardcodes `$` and two decimals.
- `lib/donation-notifications.ts:92,125,166` — organizer email/in-app notification strings prepend `$` and use two decimals.
- `app/donation-confirmation/page.tsx:67-72` — confirmation formatter always uses USD.
- `app/api/receipts/[id]/route.ts:31-46,126-134` and `app/api/certificates/[id]/route.ts:29,107-108` — authenticated receipt/certificate paths already select and pass donation currency; verify output follows the fundraiser's currency.

## Bachs documentation and open questions

- The installed `@bachs/sdk` is 2.0.0. Its local types expose optional `billing_currency?: string | null` and optional `payment_method_types?: PaymentMethodCorridor[] | null`. The installed README does not document either field's effect on the overlay currency selector. Current checkout code omits the method restriction and keeps `billing_currency` equal to campaign currency per the owner decision.
- The public checkout guide identifies method corridors and says `payment_method_types` can narrow account-enabled methods. The owner decision is to omit that field for fundraiser checkouts so campaign currency never narrows the overlay methods. See [Bachs checkout guide](https://docs.bachs.io/guides/checkout/checkout-sessions#restrict-payment-methods).
- The checkout object documents amounts as strings and gives a `"50.00"` example, but does not say whether XOF/XAF must be sent without fractional digits. See [Bachs checkout object](https://docs.bachs.io/api-reference/checkout-sessions/object).
- The supported-currencies example lists USD, NGN, GHS, KES, and ZAR; it omits XOF/XAF and includes ZAR, which is outside the fixed campaign-currency set. Do not use that example as the campaign currency allowlist. See [Bachs supported currencies](https://docs.bachs.io/api-reference/payments/list-supported-currencies).
- No public minimum amount per method was found in the checkout, checkout-object, or payment-method documentation. Account-specific method availability remains unverified. See [Bachs payment methods](https://docs.bachs.io/api-reference/payments/list-payment-methods).
- Before launch, owner/Bachs confirmation is needed for XOF/XAF amount-string precision, per-currency minimums, and which payment methods the Aldriva merchant account enables. Minimums in the module are placeholders only.

## Owner decision follow-up verification (2026-12-08)

- `npx next typegen` — exit 0; route types generated.
- `npx tsc --noEmit` — exit 0; no diagnostics.
- ESLint on changed TypeScript, JavaScript, and test files — exit 0; no warnings or errors.
- Focused currency, fundraiser donation, Bachs, and i18n locale/key tests — 187 passed, 0 failed. The separate ICU placeholder scan reports one existing false positive: its key-only catalog scan matches `moveUp`/`moveDown` under `MenuOptions` to same-named messages in another namespace that require `{number}`.
- `git diff --check` — exit 0. No migration was applied.

## Phase 2 verification (2026-12-08)

- `npx next typegen` — exit 0; `Generating route types...` / `✓ Types generated successfully`.
- `npx tsc --noEmit` — exit 0; no diagnostics.
- ESLint across changed TypeScript files — exit 0; 0 errors and 9 existing `<img>` optimization warnings.
- Focused currency, Bachs validator/webhook, inline-processing, donor privacy, and notification tests — 67 passed, 0 failed across the recorded focused commands.
- Full `npm test` chunked Node suite — 4,928 passed, 45 failed, 0 skipped across 466 files; no batch execution/count errors. The failures are listed in the task report and are outside the focused currency tests.
- `git diff --check` — exit 0.
- `npm run build` — blocked by the linked worktree dependency resolution: Turbopack resolved its filesystem root to this checkout but failed to resolve `next/package.json`, even though the package is present in the shared `node_modules`. No dependency installation or external access was attempted.

Migration 316 and its rollback are draft files only. No database migration was applied.
