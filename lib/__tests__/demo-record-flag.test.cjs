/**
 * lib/__tests__/demo-record-flag.test.cjs
 *
 * Pins the per-record demo behaviour (migration 296):
 *
 *  - a demo campaign cannot start a donation, by UI or by direct API call;
 *  - a demo event cannot sell a ticket;
 *  - a genuine campaign still reaches checkout and shows its real meter;
 *  - demo records are excluded from public stats and get_total_raised();
 *  - organizer dashboard reads are untouched;
 *  - EN and FR both carry the blocked-payment copy.
 *
 * These are static/hermetic pins, matching the repo's established migration
 * and route-surface tests: they read the real shipped sources, not a mock.
 */

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const FORWARD = "db/migration_296_demo_record_flag.sql";
const ROLLBACK = "db/migration_296_demo_record_flag_rollback.sql";
const MIRROR = "supabase/migrations/20261203090000_migration_296_demo_record_flag.sql";

function indexOfOrFail(source, needle, label) {
  const idx = source.indexOf(needle);
  assert.ok(idx !== -1, `${label}: expected to find ${JSON.stringify(needle)}`);
  return idx;
}

describe("migration 296 — schema and rollback", () => {
  test("forward, rollback and byte-identical mirror exist", () => {
    assert.ok(fs.existsSync(path.join(ROOT, FORWARD)), "forward migration exists");
    assert.ok(fs.existsSync(path.join(ROOT, ROLLBACK)), "rollback twin exists");
    assert.ok(fs.existsSync(path.join(ROOT, MIRROR)), "supabase mirror exists");
    assert.equal(read(MIRROR), read(FORWARD), "mirror is byte-identical");
  });

  test("adds is_demo boolean NOT NULL DEFAULT false to fundraisers and events only", () => {
    const sql = read(FORWARD).toLowerCase();
    assert.match(sql, /alter table public\.fundraisers\s+add column if not exists is_demo boolean not null default false/);
    assert.match(sql, /alter table public\.events\s+add column if not exists is_demo boolean not null default false/);
    // Schema only: no data rewrite in the migration.
    assert.ok(!/update\s+public\.(fundraisers|events)/.test(sql), "migration must not backfill rows");
    assert.ok(!sql.includes("'[demo] '"), "migration must not touch titles");
  });

  test("get_total_raised excludes demo campaigns and keeps status/deleted filters", () => {
    const sql = read(FORWARD).toLowerCase();
    const fn = sql.slice(sql.indexOf("create or replace function public.get_total_raised"));
    assert.ok(fn.includes("deleted_at is null"));
    assert.ok(fn.includes("status = 'published'"));
    assert.ok(fn.includes("is_demo = false"));
  });

  test("rollback refuses to drop columns while demo rows exist", () => {
    const sql = read(ROLLBACK).toLowerCase();
    assert.ok(sql.includes("raise exception"));
    assert.ok(sql.includes("is_demo = true"));
    assert.ok(sql.includes("drop column if exists is_demo"));
  });

  test("no rollback file was placed in supabase/migrations", () => {
    const dir = fs.readdirSync(path.join(ROOT, "supabase/migrations"));
    assert.ok(!dir.some((f) => f.includes("296") && f.includes("rollback")));
  });
});

describe("demo campaign — direct API call cannot start a donation", () => {
  test("card donation intent rejects before any Stripe object or donation row", () => {
    const src = read("app/api/donate/intent/route.ts");
    const guard = indexOfOrFail(src, "if (isDemoRecord(fundraiser))", "donate/intent guard");
    const stripeCustomer = indexOfOrFail(src, "const customer = await stripe.customers.create", "stripe customer");
    const stripeIntent = indexOfOrFail(src, "stripe.paymentIntents.create", "stripe intent");
    assert.ok(guard < stripeCustomer, "guard must precede customer creation");
    assert.ok(guard < stripeIntent, "guard must precede PaymentIntent creation");
    assert.ok(src.includes('select("id, title, slug, is_demo")'), "reads is_demo from the DB row");
    assert.ok(src.includes("{ status: 403 }"), "rejects with 403");
  });

  test("crypto donation rejects before the NOWPayments invoice and pending donation", () => {
    const src = read("app/api/crypto/create-payment/route.ts");
    const guard = indexOfOrFail(src, "if (isDemoRecord(fundraiser))", "crypto donation guard");
    const invoice = indexOfOrFail(src, "`${nowPayments.baseUrl}/invoice`", "invoice call");
    const donationInsert = indexOfOrFail(src, 'from("donations").insert', "donation insert");
    assert.ok(guard < invoice, "guard must precede the invoice");
    assert.ok(guard < donationInsert, "guard must precede the pending donation row");
    assert.ok(src.includes('select("id, title, is_demo")'));
  });

  test("shared guard treats only is_demo === true as demo", () => {
    const src = read("lib/demo-records.ts");
    assert.ok(src.includes("record?.is_demo === true"));
    assert.ok(src.includes("Sample campaign – donations not available."));
    assert.ok(src.includes("Sample event – tickets are not available."));
  });

  test("campaign UI disables donate and shows the notice", () => {
    const page = read("app/fundraisers/[slug]/page.tsx");
    assert.ok(page.includes("const isDemo = fundraiser.is_demo === true"));
    assert.ok(page.includes('tDemo("demoCampaignBlocked")'));
    assert.ok(page.includes('aria-disabled="true"'));
    // The donate link only renders on the non-demo branch.
    assert.ok(page.includes(") : (\n              <a\n                href={`/fundraisers/${fundraiser.slug}/donate`}"));

    const actions = read("app/fundraisers/[slug]/FundraiserActions.tsx");
    assert.ok(actions.includes("isDemo?: boolean"));
    assert.ok(actions.includes("isDemo ? ("));
    assert.ok(actions.includes('tDemo("demoCampaignBlocked")'));

    const donatePage = read("app/fundraisers/[slug]/donate/DonatePage.tsx");
    assert.ok(donatePage.includes("if (isDemo) {"));
    assert.ok(donatePage.includes("disabled={isDemo || preparingPayment"));
  });
});

describe("demo event — cannot sell a ticket", () => {
  test("shared ticket pricing rejects a demo event before ticket/seat work", () => {
    const src = read("lib/ticket-pricing.ts");
    const guard = indexOfOrFail(src, "if (isDemoRecord(event))", "ticket pricing guard");
    const ticketLookup = indexOfOrFail(src, 'from("tickets")', "ticket lookup");
    assert.ok(guard < ticketLookup, "guard must run before ticket pricing/inventory");
    assert.ok(src.includes("is_demo"), "event select reads is_demo");
    assert.ok(src.includes("DEMO_TICKET_BLOCKED"));
  });

  test("default PaymentIntent route rejects before creating an intent", () => {
    const src = read("app/api/create-payment-intent/route.ts");
    const guard = indexOfOrFail(src, "if (isDemoRecord(event))", "intent guard");
    const intent = indexOfOrFail(src, "stripe.paymentIntents.create", "intent creation");
    assert.ok(guard < intent, "guard must precede PaymentIntent creation");
    assert.ok(src.includes('select("id, title, slug, status, deleted_at, is_demo")'));
  });

  test("both checkout routes are covered by the shared guard", () => {
    assert.ok(read("app/api/checkout/route.ts").includes("resolveTicketCheckoutPricing"));
    assert.ok(read("app/api/crypto/create-payment/route.ts").includes("resolveTicketCheckoutPricing"));
  });

  test("event UI shows the notice and disables Get Tickets", () => {
    const page = read("app/events/[slug]/page.tsx");
    assert.ok(page.includes("is_demo"));
    assert.ok(page.includes("isDemo={(event as { is_demo?: boolean | null }).is_demo === true}"));

    const checkout = read("app/events/[slug]/TicketCheckout.tsx");
    assert.ok(checkout.includes("isDemo = false"));
    assert.ok(checkout.includes("isDemo ? ("));
    assert.ok(checkout.includes('tDemo("demoEventBlocked")'));
    const firstDemoBranch = checkout.indexOf("isDemo ? (");
    const firstOpen = checkout.indexOf("onClick={() => setIsOpen(true)}");
    assert.ok(firstDemoBranch !== -1 && firstDemoBranch < firstOpen, "demo branch precedes the open handler");
  });
});

describe("genuine campaigns — unchanged checkout and real meter", () => {
  test("donate intent still creates the PaymentIntent when not demo", () => {
    const src = read("app/api/donate/intent/route.ts");
    const guardEnd = src.indexOf("const totalCents");
    const intent = src.indexOf("stripe.paymentIntents.create");
    assert.ok(guardEnd !== -1 && intent > guardEnd, "genuine path continues to Stripe");
    assert.ok(src.includes("clientSecret: paymentIntent.client_secret"));
  });

  test("campaign-page meter (raised, goal, progress, donors) is no longer hidden behind demo mode", () => {
    const page = read("app/fundraisers/[slug]/page.tsx");
    assert.ok(!page.includes("demoMode ? ("), "no demo-mode meter branch remains");
    assert.ok(page.includes("{money(raised)} raised"));
    assert.ok(page.includes("of {money(goal)} USD"));
    assert.ok(page.includes("<ProgressRing percentage={percentage}"));
    assert.ok(page.includes("donationCount.toLocaleString()"));

    const card = read("components/fundraisers/CampaignShowcaseCard.tsx");
    assert.ok(!card.includes("demoMode"));
    assert.ok(card.includes("raised</span>"));
    assert.ok(card.includes("<ProgressBar percentage={progress}"));

    const share = read("components/FundraiserShare.tsx");
    assert.ok(!share.includes("demoMode"));
    assert.ok(share.includes("${raisedLabel} raised"));
    assert.ok(share.includes("Goal: {goalLabel}"));
  });

  test("homepage preview strip and /fundraisers hero message are kept", () => {
    const home = read("app/page.tsx");
    assert.ok(home.includes("tDemo('sampleCampaign')"));
    assert.ok(home.includes("notice={tDemo('previewNotice')}"));
    const hero = read("app/fundraisers/FundraisersHero.tsx");
    assert.ok(hero.includes('tDemo("fundraisersHeroHeadline")'));
  });

  test("test-mode payment wording logic is unchanged", () => {
    assert.ok(read("app/fundraisers/[slug]/donate/DonatePage.tsx").includes('tDemo("paymentsTestMode")'));
    const demoMode = read("lib/demo-mode.ts");
    assert.ok(demoMode.includes("isPaymentsInTestMode"));
    assert.ok(demoMode.includes("isDemoMode() || isStripeTestMode()"));
  });
});

describe("demo campaign — share card badge and campaign-page chrome", () => {
  const share = read("components/FundraiserShare.tsx");
  const page = read("app/fundraisers/[slug]/page.tsx");

  test("FundraiserShare demo branches render the translated sample label", () => {
    assert.ok(share.includes('import { useTranslations } from "next-intl"'));
    assert.ok(share.includes('const tDemo = useTranslations("Demo")'));

    const demoBranches = [...share.matchAll(/isDemo \? \(([\s\S]*?)\) : \(/g)];
    assert.equal(demoBranches.length, 2, "hero and default cards each have a demo branch");
    for (const [, branch] of demoBranches) {
      assert.ok(branch.includes('{tDemo("sampleCampaign")}'), "demo branch uses the translated label");
      assert.ok(!branch.includes("Donate now"), "demo branch no longer says Donate now");
      assert.ok(branch.includes("cursor-not-allowed"), "demo badge stays non-interactive");
    }
  });

  test("FundraiserShare genuine branches keep the Donate now link", () => {
    const genuineBranches = [...share.matchAll(/\) : \(([\s\S]*?)<\/Link>/g)];
    assert.equal(genuineBranches.length, 2, "hero and default cards each have a genuine branch");
    for (const [, branch] of genuineBranches) {
      assert.ok(branch.includes('href={`/fundraisers/${donateSlug}/donate`}'), "genuine branch links to the donate page");
      assert.ok(branch.includes("Donate now"), "genuine branch keeps its Donate now label");
    }
  });

  test("campaign page hides donors, comments, protection badge and review claim for demo", () => {
    const guards = [
      [
        '{!isDemo && (\n          <section className="min-w-0">\n            <h2 className="text-base font-bold text-zinc-950">Recent donors</h2>',
        "Recent donors",
      ],
      [
        '{!isDemo && (\n          <div className="flex justify-center sm:justify-start">\n            <DonationProtectedBadge />',
        "Donation protected badge",
      ],
      [
        '{!isDemo && (\n          <div className="min-w-0 border-t border-zinc-200 pt-8">\n            <SupportMessages fundraiserId={fundraiser.id} />',
        "Comments",
      ],
      [
        '{!isDemo && (\n            <div className="text-center sm:text-left">',
        "review claim",
      ],
    ];
    for (const [needle, label] of guards) {
      assert.ok(page.includes(needle), `${label} is behind the !isDemo guard`);
    }
    assert.ok(page.includes("Every fundraiser is reviewed"), "the review claim markup is kept for genuine campaigns");
  });

  test("campaign page still renders all four blocks exactly once when not demo", () => {
    assert.equal(page.match(/<DonorList/g)?.length, 1);
    assert.equal(page.match(/<SupportMessages/g)?.length, 1);
    assert.equal(page.match(/<DonationProtectedBadge \/>/g)?.length, 1);
    assert.equal(page.match(/Every fundraiser is reviewed/g)?.length, 1);
    // Nothing was deleted outright — only wrapped in the !isDemo guard.
    assert.ok(!page.includes("demoMode"));
  });
});

describe("public stats exclude demo records", () => {
  test("homepage platform counts filter is_demo = false", () => {
    const src = read("app/page.tsx");
    assert.match(src, /from\("events"\)\.select\("id", \{ count: "exact", head: true \}\)[^\n]*\.eq\("is_demo", false\)/);
    assert.match(src, /from\("fundraisers"\)\.select\("id", \{ count: "exact", head: true \}\)\.eq\("is_demo", false\)/);
  });

  test("get_total_raised SQL excludes demo campaigns", () => {
    const sql = read(FORWARD).toLowerCase();
    assert.ok(sql.includes("and is_demo = false"));
  });
});

describe("organizer dashboards still work (reads untouched)", () => {
  test("dashboard fundraiser pages still read fundraisers without a demo filter", () => {
    const files = [
      "app/dashboard/fundraisers/[id]/overview/page.tsx",
      "app/dashboard/fundraisers/[id]/donations/page.tsx",
    ];
    for (const file of files) {
      const src = read(file);
      assert.ok(src.includes('from("fundraisers")'), `${file} still queries fundraisers`);
      assert.ok(!src.includes("is_demo"), `${file} must not filter the organizer's own records by demo`);
    }
  });

  test("dashboard fundraiser API route is unchanged in its demo behaviour", () => {
    const src = read("app/api/dashboard/fundraisers/route.ts");
    assert.ok(src.length > 0);
    assert.ok(!src.includes("is_demo"));
  });
});

describe("EN and FR render the blocked-payment copy", () => {
  const en = JSON.parse(read("messages/en.json"));
  const fr = JSON.parse(read("messages/fr.json"));

  test("English exact copy", () => {
    assert.equal(en.Demo.demoCampaignBlocked, "Sample campaign – donations not available");
    assert.ok(en.Demo.demoEventBlocked.includes("tickets"));
  });

  test("French copy exists and differs from English", () => {
    assert.ok(fr.Demo.demoCampaignBlocked.length > 0);
    assert.notEqual(fr.Demo.demoCampaignBlocked, en.Demo.demoCampaignBlocked);
    assert.ok(fr.Demo.demoEventBlocked.length > 0);
    assert.notEqual(fr.Demo.demoEventBlocked, en.Demo.demoEventBlocked);
  });

  test("every Demo key used by the UI exists in both locales", () => {
    const keys = ["demoCampaignBlocked", "demoEventBlocked", "paymentsTestMode", "previewNotice", "fundraisersHeroHeadline", "sampleCampaign"];
    for (const key of keys) {
      assert.ok(key in en.Demo, `en.Demo.${key}`);
      assert.ok(key in fr.Demo, `fr.Demo.${key}`);
    }
  });
});

describe("separate operator scripts", () => {
  test("backfill flags all existing rows and prints before/after counts", () => {
    const src = read("scripts/backfill-demo-records.cjs");
    assert.ok(src.includes('require("--apply")') || src.includes('includes("--apply")'));
    assert.ok(src.includes("BEFORE") && src.includes("AFTER"));
    assert.ok(src.includes("SET is_demo = true WHERE is_demo = false"));
    assert.ok(src.includes("PROD_REF"));
    assert.ok(src.includes("hkvjdtbhiycqqhgelymr"));
    assert.ok(src.includes("BEGIN") && src.includes("COMMIT"));
  });

  test("label cleanup strips only when title matches the saved original", () => {
    const src = read("scripts/strip-demo-title-prefix.cjs");
    assert.ok(src.includes("title = '[DEMO] ' || original_title"));
    assert.ok(src.includes("title = '[DEMO] ' || original_name"));
    assert.ok(src.includes("btrim(coalesce(original_title, '')) <> ''"));
    assert.ok(src.includes("information_schema.columns"));
    assert.ok(src.includes('includes("--apply")'));
    assert.ok(src.includes("hkvjdtbhiycqqhgelymr"));
  });
});
