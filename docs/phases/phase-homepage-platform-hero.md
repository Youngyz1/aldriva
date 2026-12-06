# Platform Homepage Hero

## Requester media follow-up — 2026-12-06 (draft)

- On `codex/hero-requester-media`, link checks use the current safe preview reader; signed-in requesters may provide an EN title, optional FR title, and processed JPEG/PNG/WebP/AVIF when reading fails. Request media is held on the request, shown to admins, published to an open slot on acceptance, and cleaned up best-effort after decline or deletion.
- The former admin manual image flow remains available when ordinary link approval fails. Accept/decline notifies the requester through the existing in-app notification mechanism.
- Migration 311 and rollback plus timestamped Supabase forward mirror are drafts only. No database apply, install, commit, or push. Focused rules tests and ESLint pass; TypeScript has only existing missing dependency/type declarations, and browser review is unavailable because localhost serves a different worktree.

Date: 2026-12-04

Status: Part A is implemented in the uncommitted `codex/homepage-hero` worktree. Part B is an audit and follow-up DDL draft only; it is not implemented. The owner reports migration 297 was applied manually to project `qyodwnefnploexgrbuhr`; this was not independently verified. No direct database tool or SQL command was used. The latest local screenshots loaded the normal homepage route and its card query; the configured backend target was not independently revalidated for that capture. Nothing was committed, pushed, or opened as a PR.

## Promotion requests — 2026-12-05

- Added signed-in EN/FR submissions on public `/advertise`; link validation uses the hero normalizer without fetching. Pending duplicates and five-per-user-per-day limits are enforced; own status is shown after submission.
- Added in-app alerts for active admins and an admin Requests tab with a pending badge, newest-first list, open-slot approval through the existing hero-save flow, and optional decline reason.
- Simplified the public form and migration schema to link-only; legacy extra payload fields are ignored.
- Migration 308, rollback, and Supabase forward mirror are drafted. SQL was not applied. Focused rules tests pass (4/4), `tsc --noEmit` passes, and changed-file ESLint has no errors (three existing CMS `<img>` warnings). Browser review was unavailable because local browser access is unavailable to this chat.

## Homepage follow-up — 2026-12-05

- Removed the drum hint, Featured This Week, Fundraising, testimonials, and sponsors only from the public homepage rendering. Component files and admin preview hint remain.
- Used Next 16 `io()` within the card loader, already rendered under Suspense, before request-time schedule filtering. The cached base query no longer reads the clock. Page and linked-record checks run post-response; clear negatives hide cards, failures keep them visible, and only clear results are cached.
- Added schedule-boundary tests. TypeScript, changed-file ESLint, and focused hero tests pass. Browser layout review is unavailable in this environment.

## Homepage rebuild addendum — 2026-12-05

This addendum supersedes the earlier status above for the current homepage work. The link-only hero card work and migration 307 draft are checkpointed at `406cc57a2097a438c454a7df737aa030c7c5936f`; the following homepage edits are uncommitted.

- Removed the Discover events section, public audience links, category strip, and stats strip from the homepage render; retained the drum, heading and description, Featured This Week, Fundraising, testimonials, sponsors, and marketing footer.
- Moved the CTA bar below the hero heading and description while leaving the explore hint directly under the drum. Drum input, animation, and rotation code was not changed; the CSS fallback height now reserves space for the hint, and bottom clearance follows the CTA bar for cookie/help overlays.
- Added a public bilingual `/advertise` page, localized metadata, and English/French sitemap URLs. TypeScript and changed-file ESLint pass. Browser verification is unavailable because local socket access and the browser tool were unavailable. No SQL, dependency, push, PR, or later commit changes.

## Visual follow-up — 2026-12-04

- Reworked the gathered/spread desktop coordinates into a centered ring, added a staggered phone arrangement, enabled mixed aspect ratios at all sizes, enlarged the wordmark, and changed focus enlargement to 25%. The root layout no longer renders the global wordmark fallback. Existing bar, link, touch, keyboard, and reduced-motion handlers remain in place.
- Changed-file ESLint passes. `tsc --noEmit` reaches the project and reports two missing AWS SDK modules from `lib/storage/r2.ts`; no hero/layout diagnostics were emitted. Current-state viewport captures, recordings, and browser interaction checks were not completed because the local dev server could not be reached in this environment. The user-provided `npm run dev` text is a missing `.bin/next.cmd` launch shim error, not the expanded Next “1 Issue” overlay.
- No database or SQL work, Part B, commit, push, or PR was performed.

## Current direction

- The hero uses the approved Aldriva-specific mixed-size card collage: gathered cards sit close together around the live wordmark, then spread on pointer/touch interaction. No Square image, lettering, or palette was copied.
- `components/homepage/AldrivaWordmark.tsx` server-renders the seven letter spans. `components/homepage/AnimatedAldrivaWordmark.tsx` animates those same nodes in place; it does not render a second text layer. The wordmark wrapper is above the card wrappers (`z-50` vs card layers), and the admin-preview note only renders when `preview` is true.
- `app/layout.tsx` previously had `Suspense fallback={null}` around the request-time `LocaleProvider`. Its fallback now renders a plain centered ALDRIVA mark while the root locale stream suspends. The homepage itself also server-renders its wordmark, so the normal page can show its cards without JavaScript.
- Pointer hover spreads the cards and moves the name out; pointer focus raises the nearest card and reveals its title. Tab focus does the same. Touch reveals on the first stage tap, brings a card forward on the next tap, opens on the following tap, and resets when tapped outside.
- Reduced-motion layout is selected by CSS before hydration using server-emitted position variables. It has no card position delta after hydration, and the mark's bounding box does not overlap cards. The card video source remains unset until its card is focused; playback is muted, looping, and inline.
- `--primary` (`#c2410c`) is used by the hero actions, Explore link, focus rings, and cookie banner actions/link. The second audience link goes to `/events`; no `/explore` route exists.
- `app/page.tsx` still renders the card ring in Suspense and preserves the below-hero sections. `TrustBar` remains gated by `platform_settings.homepage_show_stats_strip`, default off. Old `platform_settings` keys and `homepage_promotions` are untouched.

## Link-card audit and follow-up draft

The link-only manager/resolver requested in the latest scope has not been built. The current manager is `components/admin/homepage/HomepageHeroCardManager.tsx`; current write, picker, and upload routes are `app/api/admin/homepage/hero-cards/route.ts`, `app/api/admin/homepage/hero-card-records/route.ts`, and `app/api/admin/homepage/hero-video/route.ts`.

| Public page type | Current visible hero image/video source | Current `og:image` | Work needed before link-derived card use |
|---|---|---|---|
| Event `/events/[slug]` | `events.banner`; `app/events/[slug]/page.tsx` falls back to `FALLBACK_EVENT_IMAGE` for the visible hero. No dedicated hero-video field is selected. | `generateMetadata` uses the event banner only and omits image when absent. It does not share the visible fallback. | Require a real banner to save a link; make the page's `og:image` equal the actual selected hero image; retain public + approved + not-deleted + upcoming checks. |
| Fundraiser `/fundraisers/[slug]` | First visible cover is `image_url || banner` in `app/fundraisers/[slug]/page.tsx`. No dedicated hero-video field is used. | A generated `/fundraisers/[slug]/opengraph-image` campaign card, not the visible cover. | Change OG image to the hero cover; require a cover; retain published + not-deleted checks. |
| Business `/businesses/[slug]` | The profile hero uses the business logo; no dedicated hero video. | `app/(gated)/businesses/[slug]/page.tsx` uses `business.logo`, matching the current hero when a logo exists. If absent, the visible placeholder has no corresponding OG image. | Require a real shareable hero image, use it in OG metadata, retain active + not-flagged checks. The inspected business schema has no `deleted_at` column. |
| Storefront/custom site `/site/[slug]/[[...page]]` | Site blocks support `hero.backgroundImage`, images, and optional `videoUrl`; V2 page data uses `hero_image`/`hero_images`. `components/site/blocks/BlockRenderer.tsx` passes the video URL to a `<video>` element. | `app/site/[slug]/[[...page]]/page.tsx` uses page/site `seo_og_image`, not the rendered hero-block image. Draft/unpublished pages are no-indexed. | Set page `og:image` to the selected hero image; resolve only published Aldriva-owned page records. Validate the existing page video field by media type. |
| Service | Service detail is a virtual route rendered through the site route. `components/site/services/ServiceDetailPage.tsx` selects `hero_image_url || image_url`; no hero video. | The virtual service SEO result has title/description only and no image. | Add the selected service hero image to route metadata; require an eligible, public service and a real hero image. |
| Rental | No standalone public rental landing route was found. Rental content is rendered from published custom-site booking configuration. `/rentals/lookup/[token]` and print routes are token/transaction pages, not marketing landings. No dedicated rental hero-video field was found. | The custom-site route emits page/site `seo_og_image`, not a rental configuration hero. | Link only published public site pages that expose a rental feature; do not link lookup/print tokens. A rental-specific hero source is NOT VERIFIED. |
| Marketplace product `/products/[slug]` | Product cover, otherwise first product image; visible detail uses the same fallback. No hero video. | `app/(gated)/products/[slug]/page.tsx` uses the same cover/first image. | Image already aligns when nonempty; reject missing image. Preserve product visibility/entitlement rules in the resolver. |
| Storefront product `/site/[slug]/products/[productSlug]` | Product gallery images. No hero video. | No `generateMetadata` image override was found on this route. | Add OG metadata from the first selected product hero image and enforce published product/site eligibility. |
| Article `/articles/[slug]` | Cover image or a visual fallback in the detail UI. No dedicated hero-video field. | OG metadata includes the cover when present; the visual fallback is not used as `og:image`. | Make the share image equal the rendered hero; exclude private/draft/deleted records. |
| Organization `/org/[slug]` | Compact profile header; `photo` is the avatar, not a wide banner hero. No hero video. | `app/org/[slug]/page.tsx` uses `photo || banner`, so banner-only records can have an OG image that is not the displayed hero. | Define a shareable hero image distinct from the avatar or align the page hero and OG image. |

The inspected sources do not expose a current database inventory of YouTube/Vimeo hero-video URLs. Actual stored URLs are **NOT VERIFIED** because no project was queried. `lib/media-detect.ts` parses YouTube/Vimeo IDs, but Vimeo thumbnails are not resolved without oEmbed. A URL such as YouTube/Vimeo is not a direct MP4/WebM `<video src>`; keep the page's hero image as the card poster and omit autoplay video for provider URLs. Use a muted, inline card video only for validated direct media files already stored on an allowed Aldriva media origin. Do not fetch arbitrary page URLs from the server.

The existing public landing routes include `/events`, `/fundraisers`, `/businesses`, and `/products`; storefront pages are `/site/[slug]/[[...page]]`. No standalone `/shop`, `/rentals`, `/services`, or `/pricing` route was found. Services and rental features are nested in custom sites.

Current card fetch evidence is in `lib/homepage-hero-cards.ts`: it uses `createSupabaseAdmin()` (service role), filters `is_active`, `starts_at`, and `ends_at` in the query, then checks event, fundraiser, and business rows. Event requirements are public, approved, not deleted, and upcoming; fundraiser requirements are published and not deleted; businesses must be active and not flagged. The `kind === "media"` branch returns the record without checking a linked page. Therefore active, in-window media/test rows can reach the homepage today. There is no `is_demo` exclusion; migration 296 is not in staging per owner direction. The logged-out screenshot below used an empty local PostgREST mock and proves only that the page shows no preview note/cards with an empty response. Whether the reported project 297 test cards are excluded in a real environment is **NOT VERIFIED**; source code does not exclude active media rows.

Current cards use fixed aspect classes and a direct `<img src={poster_url}>`; they do not follow source-image dimensions or use a resize service. `next.config.ts` has `images.unoptimized: true`. No source hero-dimension inventory was queried, so whether each source stores width/height is **NOT VERIFIED**. The requested 3:4–4:3 clamp and resized image delivery still need implementation.

### Follow-up migration recommendation

Because the owner reports migration 297 is already applied manually, do not rewrite 297. Use a follow-up migration (298 is provisional until the migration register and all branches are checked before PR) after the link resolver/API cutover. Keep `slot UNIQUE`, current public/admin grants and policies, URL whitespace/control/backslash checks, and the current eligibility rules. In the link-only design, `starts_at`/`ends_at` only show or hide a card; they do not stand in for the linked page's lifecycle. The new Save API should set a slot active and store only the normalized relative path; Clear should remove its row. Accept a path or a full URL only when its origin equals Aldriva's configured origin, then store `pathname + search + hash`. Reject other origins, whitespace, controls, backslashes, malformed paths, and URLs with no resolvable eligible page. Resolve records through allowlisted Aldriva database queries; never issue an HTTP request to the supplied URL.

Draft constraint (not applied; existing data has not been inspected):

```sql
ALTER TABLE public.homepage_hero_cards
  ADD CONSTRAINT homepage_hero_cards_internal_path_only_check
  CHECK (
    link_url ~ '^/([^/\\]|$)'
    AND link_url !~ '[[:space:][:cntrl:]\\]'
  ) NOT VALID;
```

The current migration 297 check already accepts relative paths or any `https://` URL and rejects whitespace/control characters/backslashes for `link_url`, `poster_url`, and optional `video_url`. The follow-up check narrows `link_url` to internal paths. `NOT VALID` avoids assuming existing absolute test URLs are clean; the API must normalize approved Aldriva URLs before insert/update, and existing rows need a read-only preflight before any constraint validation. Leave the now-obsolete `kind`, `record_id`, bilingual title/alt, poster/video columns in place until the consumer cutover is complete; cleanup is a later migration.

The current card cache has a 240-second TTL under `homepage-hero-cards`; admin card writes invalidate that tag. Source-page edit routes do not currently invalidate it. A link resolver that reloads source metadata on cache refresh can meet the five-minute display bound through the TTL, but every source page type still needs a check that its update path cannot outlive the cache policy. The 3:4–4:3 crop and resized delivery also remain to be implemented; current fixed card shapes and direct image URLs do not meet those requirements.

### Code that the link-only cutover would retire or replace

- Replace card-type, manual title/alt, media upload, schedule, and Active controls in `HomepageHeroCardManager.tsx` with one Aldriva link/picker, resolved preview, Save, and Clear.
- Replace the record-shaped save contract in `app/api/admin/homepage/hero-cards/route.ts` and the picker data contract in `app/api/admin/homepage/hero-card-records/route.ts` with path normalization and an allowlisted page resolver. The picker route becomes unused if the link box is the only input.
- `app/api/admin/homepage/hero-video/route.ts` becomes unused for homepage cards because video comes from the linked page. `lib/video-validation.ts` remains used by event/fundraiser/media flows and is not globally unused.
- Update `lib/homepage-hero-cards.ts` from copied media/record fields to a link resolver that returns current title, hero image/video, and eligibility. `app/HomepageHeroCards.tsx` and its Suspense shell remain useful.
- Replace `lib/__tests__/homepage-hero-card-eligibility.test.cjs` cases around manually assigned `kind`/`record_id` with path normalization, page-type eligibility, OG/hero selection, missing-image, and source-change cache tests. Keep the RLS proof assertions because the access policy still applies.

## Visual QA artifacts

All production-build root captures are logged out and use a disposable copy of the worktree with a local empty PostgREST stub. Browser requests to non-local origins were blocked. The card fixture route `/hero-review` exists only in that disposable QA copy and uses local placeholder images; it is not part of this branch and is not live Aldriva content.

- Root screenshots: `work/homepage-hero/review/screenshots/production-home-1440x900-cookie-open.png`, `production-home-1440x900-cookie-closed.png`, `production-home-1440x800-cookie-open.png`, `production-home-1440x800-cookie-closed.png`, `production-home-1280x600-cookie-open.png`, and `production-home-1280x600-cookie-closed.png`.
- No-JavaScript screenshot: `work/homepage-hero/review/screenshots/production-home-no-javascript.png`; static fallback mark is visible at 1440×900 (bbox x=540.2, y=418, w=359.6, h=64). It has no preview note and no cards because the response was empty.
- Card screenshots: `fixture-gathered.png`, `fixture-spread.png`, `fixture-card-forward.png`, `fixture-gathered-again.png`, `fixture-keyboard-focus.png`, `fixture-mobile-revealed.png`, `fixture-mobile-card-forward.png`, `fixture-mobile-spread-full.png`, and `fixture-reduced-motion.png` in the same screenshots directory. Wordmark comparison against the source header logo is `wordmark-side-by-side.png`; `public/logo-horizontal.png` is 310×77 px.
- Short 7.76-second interaction recording: `work/homepage-hero/review/recordings/page@66a317241cd40019e6da77ee713e282d.webm`.
- At 1440×900 the two CTA bottoms are y=708.7; at 1440×800 y=666.7; at 1280×600 y=418.2. All stay inside the viewport with cookie open and closed, and no CTA rectangle intersects the cookie banner. The cookie banner is visible in all three open captures.
- Logged-out root HTML contains the server-rendered wordmark, zero cards from the local empty mock, and no “Admin preview” note. This does **not** establish that active test media rows in a real project are excluded; see the source gap above.
- At 375 px after viewport hydration, card hit areas are at least 78.75×88 CSS px. Their centers all hit their intended card; the largest pairwise overlap is 17.6% of the smaller card area. Touch evidence: the first stage tap spreads cards; a card tap reveals its title; a second tap opens `/events`; an outside tap changes the first card from spread x=18.3 to gathered x=99.0. Keyboard Tab focus shows the card title and orange ring.
- Reduced-motion measurements after styles/hydration: maximum card position delta 0 px; wordmark/card bounding-box overlap 0 px². The hero has one wordmark layer in the rendered page.
- Production-browser capture logged zero hydration-related console messages and zero `pageerror`s. The browser did log CSP `img-src` blocks for existing Wikimedia images below the hero; the capture harness also blocked external requests. The `Explore Aldriva` hydration mismatch was not reproduced.
- Lighthouse CLI is not installed in the worktree; current Lighthouse mobile numbers are **NOT VERIFIED**.

### Full-screen layout fix QA (2026-12-04)

- `components/homepage/HomepageHero.tsx` now places mixed-size, overlapping 4:3 desktop cards around a clear center and uses a taller portrait/square arrangement on phones. `app/globals.css` sizes the stage to the viewport below the measured header and scales cards from the stage container. The CTA pill is centered in a bottom lane, outside the card links' hit boxes.
- Captures are under `work/homepage-hero/review/layout-fix/`: cookie-open/closed images at 1920×1080, 1440×900, 1280×600, and 375×812; 1920×1080 zoom-equivalent 70%, 80%, and 100%; `1440x900-spread.png`; `1440x900-reduced-motion.png`; and a short interaction recording. The zoom captures use Playwright CSS-viewport/device-scale emulation, not Chromium's browser zoom UI.
- Across gathered and spread states, ten card links remained inside the stage and did not overlap the CTA pill. At 375px the smallest link measured 75.5×56.6 CSS px. Help and cookie-banner rectangles did not intersect the pill. The headline/copy and audience links begin after the stage; the bar CTAs are not repeated below it.
- Reduced-motion checks at 1440×900, 1280×600, and 375×812 measured zero card movement and zero wordmark/card bounding-box overlap. Keyboard focus raises a card and reveals its title; touch reveals on the first stage tap, forwards a card on the second, and follows its link on the third. A no-JavaScript root capture contains visible server-rendered ALDRIVA and ten server-rendered cards.
- Logged-out route smoke checks returned 200 for `/`, `/events`, `/fundraisers`, `/businesses`, `/products`, `/login`, and `/signup`; `/dashboard` redirected to login; `/rentals` returned 404 at its root path. No hydration or page errors were observed after moving responsive state into the Suspense card child. The earlier red dev “1 Issue” badge came from the card hydration mismatch and disappeared in the fresh logged-out root capture.
- The captures used the local app route and its normal card request, which returned ten cards. The `testCards` counter only checks fixture-prefixed IDs; this is not a production build and does not prove that semantic test/seed cards are excluded. Production screenshot/test-data filtering remains **NOT VERIFIED**.
- Current-branch `npx tsc --noEmit` and focused ESLint passed. An unignored `npm run build -- --webpack` on a clean detached `origin/staging` worktree reached type validation and failed on four existing route-module extra exports: `ALLOWED_ISSUE_CATEGORIES` (`app/api/courier/orders/[orderId]/issue/route.ts`), `size` (`app/api/invitation/[token]/card.png/route.ts`), `notifyOrganizerOfTicketPurchase` (`app/api/webhooks/stripe/route.ts`), and `resolveWebsiteAndPage` (`app/site/[slug]/[[...page]]/page.ts`). Those four files are unchanged from `origin/staging`. The earlier QA bundle pass had `typescript.ignoreBuildErrors: true`, so it skipped this validation. The known 40-failure test comparison was not rerun after the visual changes.

## Separate CSP issue (reported only)

`lib/imageCompression.ts` sets `useWebWorker: true`. `browser-image-compression@2.0.2` creates a Blob worker and calls `importScripts("https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.js")`. `next.config.ts` allows `worker-src 'self' blob:` and allows `https://cdn.jsdelivr.net` in `style-src`, but the `script-src` list does not allow `https://cdn.jsdelivr.net`. CSP therefore blocks the worker's imported script and browser-image-compression falls back to its main-thread path. Reported here only; not changed.

## Database artifacts and hashes

The proof runner `db/tests/migration_297_rls_proof.cjs` reads `db/migration_297_homepage_hero_cards.sql`, strips only its outer `BEGIN;`/`COMMIT;`, and feeds bootstrap + the real migration body + assertions + `ROLLBACK;` to `psql`. It refuses non-local hosts and database names without `proof`, `disposable`, or `test`. `node --check` passed. **The proof runner was not executed** because no disposable local PostgreSQL instance was available and this task forbids applying SQL. No staging or production database was accessed. The assertion file `db/tests/migration_297_rls_proof.sql` tests anon/non-admin/inactive-admin/active-admin visibility and writes plus unsafe URL rejection; the runner still needs its local end-to-end execution.

SHA-256:

- `db/migration_297_homepage_hero_cards.sql` and byte-identical `supabase/migrations/20261204000000_migration_297_homepage_hero_cards.sql`: `CC46F3E32FBF84F5980ED0EC5B6B6E005665AF61D6E883E8810F1919A1B21397`.
- `db/migration_297_homepage_hero_cards_rollback.sql`: `CC6EA09C0538D11ABE7C4B361EDE1201BCE90A969B215162532C561330A315A8`.
- `db/tests/migration_297_rls_proof.cjs`: `D0BE91192E9BDADE3BB0727F9DCDFFEF151B41C9451B381DE5DE3F5878E4189E`.
- `db/tests/migration_297_rls_proof.sql`: `FA678BDC37BFE87289B75493B04D6D52D260CF936D4A06D4A46AC1AF9AFB3D18`.

`homepage_hero_cards` keeps `slot UNIQUE`; public SELECT is limited by `is_active`, `starts_at`, and `ends_at`; the admin policy matches active, non-deleted admin profiles. The update trigger calls existing `public.staff_touch_updated_at()` from migration 231. Migration 297 is not edited in this worktree. The follow-up migration number remains provisional until the required cross-branch register check before PR.

## Verification

- `npx eslint app/layout.tsx components/homepage/HomepageHero.tsx`: passed.
- `npx tsc --noEmit`: passed after the final hero/layout changes.
- Production `next build --webpack` completed in the disposable QA copy and generated 454 routes. That copy alone had `typescript.ignoreBuildErrors: true` to bypass pre-existing Next route-export validation errors outside the homepage. The source worktree's `tsc --noEmit` passed. Build emitted the existing `libheif-js` critical-dependency warning, Next's `cacheComponents`/`partialPrefetching` advisory, and request-data prerender interruptions in two unrelated rentals inspection handlers.
- Previous full test comparison (before the final visual-only changes): clean `origin/staging` had 40 failing tests; this branch had the same 40 failures and three additional homepage tests passed. No full test-suite rerun was done in this turn.

## Link-driven hero Stage 1 audit — historical; superseded 2026-12-05

The Stage 1 audit and CSS work are retained here as history. The owner later replaced that plan with the link-only build in DEC-0072; the historical recommendations below do not constrain the approved implementation.

| Page type | Hero source and display | OG image | Gap and smallest fix |
|---|---|---|---|
| Events | events.banner; page displays it or FALLBACK_EVENT_IMAGE. No video field. | Uses banner only, so it differs when fallback is displayed. | Align metadata with the same image; reject records without real media; keep public/approved/upcoming checks. |
| Fundraisers | First slide uses image_url or banner. No video. | Generated campaign image includes the cover and live data; same cover source, different image. | Use selected cover for metadata too; require real cover. |
| Business profiles | businesses.logo is a compact profile mark, not a hero; no hero image/video field. | Uses logo when present. | Add nullable hero_image_url and hero_video_url, edit-screen upload/preview, render a hero with logo fallback, and use that source for OG. |
| Business websites/custom pages | HeroBlock supports backgroundImage, images, and videoUrl; BlockRenderer renders supported image/video variants. | Page/site seo_og_image takes precedence instead of hero media. No verified custom-domain mapping was found. | Derive OG from displayed hero as fallback; add verified host mapping and normalize domains to canonical /site paths. |
| Services | Virtual service page displays hero_image_url or image_url; no video. | Virtual metadata has no service image. | Set OG from the displayed image; require an active public service. |
| Rentals | No standalone public rental hero route found; rentals appear in custom-site booking configuration and lookup/transaction routes. | No rental hero OG source. | Exclude lookup/token routes; only use a published site page with real hero media. |
| Marketplace products | Product page displays cover_image_url or first image; no video. | Same cover/first image. | Already aligned when media exists; reject missing media and preserve public gates. |
| Storefront products | Custom-site product page displays gallery media; no video hero. | No product-specific hero image found. | Add metadata from the same displayed image; require a published site/product. |
| Articles | Displays cover_image_url or a static Unsplash fallback; no video. | Uses only cover_image_url, so fallback display differs. | Align metadata, but reject articles without Aldriva-recorded hero media. |
| Organizations | Profile header shows photo as an avatar, not a wide hero; no video. | Uses photo or banner, so banner may be in OG but absent from the page hero. | Display the selected banner as the hero and use it for OG, or align both to photo. |
| General pages (/events, /reviews) | No singular hero media. | Generic Aldriva image, not a page hero. | Keep ineligible until the page has and displays hero media. |

For YouTube/Vimeo, do not play watch-page URLs or fetch arbitrary hosts. Use the page's image when available; otherwise derive a still from a validated provider video ID. For Aldriva direct video, play muted/looping/inline only on front-facing cards, cap at three desktop and one phone card, and show stills elsewhere. Reduced-motion and data-saver users get stills only. Prefer a page-provided image/poster; for video-only pages validate a paused first-frame still in Stage 2.

Businesses have no current hero field. Proposal: nullable hero_image_url and hero_video_url on businesses, upload/preview controls in the business edit screen, image/video at the top of the public profile, current logo as fallback, and OG from the displayed hero. Derive title and alt text from the localized page/business name.

The Stage 1 draft design and separate sample-row deletion file were superseded by the owner-authorized DEC-0072 build and deleted. A cross-ref scan found migration 306 highest, so migration 307 now only expands the existing slot constraint to 1–30; its rollback and mirror are recorded below. No database was queried or changed, and no migration was applied. The existing table's RLS and access rules remain unchanged.

The owner-authorized build replaces the planned Stage 2 resolver with saved share previews for Aldriva paths and outside HTTPS links. It uses the existing card table, server-side SSRF controls, current CMS storage driver, page-public checks, and optional bounded direct-video playback. No per-business hero fields, page-wide OG changes, SQL application, or drum geometry redesign are part of DEC-0072.

Focused ESLint and tsc --noEmit pass. Browser access was unavailable and localhost:3000 was blocked by the environment; Stage 1 CSS has not been visually verified.

## Current stop/review gate

The link-only implementation remains uncommitted. Migrations 307 and 308 and their rollbacks/mirrors are authored but not applied; no production access, commit, push, or PR occurred. Cross-ref migration scan found 306 highest before assigning 307 and 308; the next free number is 309.

### Link-only build verification — 2026-12-05

- The 30-slot admin editor, safe preview/save resolver, CMS image import, page-public check, and bounded front-facing video playback are implemented. Existing drum geometry, labels, interaction, and bar are unchanged by this link-driven work.
- Outside videos are copied into the `videos` bucket only when at most 5 MB; larger videos or copy failures leave the card on its picture. The CSP remains limited to configured media origins.
- `node --test` for link safety, card eligibility, and video signature tests passes 18/18. Changed-file ESLint and `tsc --noEmit --pretty false` pass. `test-files.json` includes the new safety suite and parses as valid JSON.
- The migration mirror was authored but no SQL was applied. Browser visual and signed-in admin workflow were not checked in this run; the user's dev server was not started or stopped.

## Admin manual card fallback — 2026-12-06

- Added an admin-only fallback for unreadable, timed-out, or picture-less link previews in card refresh/save and promotion-request approval. It accepts an Aldriva path or public HTTPS link by shape only, then processes the uploaded image through the existing CMS media pipeline and stores the admin-provided English/French titles.
- The manual approval route rechecks request state and slot availability, and changes the request to approved only after the card is saved. Canceling the form sends no request; the promotion remains pending.
- Manual provenance uses the `homepage-hero/manual` storage path while retaining `kind: media`, so there is no schema change. Rules tests pass (15/15), ESLint passes, TypeScript reports a missing staging asset import in `BrandMark.tsx`, and browser review is unavailable for this worktree. No SQL, install, or commit.
