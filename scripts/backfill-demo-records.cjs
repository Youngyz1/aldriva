#!/usr/bin/env node
/**
 * scripts/backfill-demo-records.cjs
 *
 * Sets is_demo = true on ALL existing fundraisers and events.
 *
 * Run this SEPARATELY, after db/migration_296_demo_record_flag.sql has been
 * applied (the columns must exist). New rows created after this point default
 * to false, so this script only ever runs once, against a known snapshot.
 *
 * Usage:
 *   STAGING_DATABASE_URL='postgresql://...' node scripts/backfill-demo-records.cjs
 *     -> dry run: prints before counts only, writes nothing
 *   STAGING_DATABASE_URL='postgresql://...' node scripts/backfill-demo-records.cjs --apply
 *     -> prints before counts, updates every row, prints after counts
 *
 * Safety:
 *   - Requires STAGING_DATABASE_URL; refuses the production project ref.
 *   - Never prints the URL or any credential.
 *   - Single transaction; any error rolls the whole thing back.
 */

const { Client } = require("pg");

const PROD_REF = "hkvjdtbhiycqqhgelymr";
const DATABASE_URL = process.env.STAGING_DATABASE_URL;

if (!DATABASE_URL) {
  console.error("STAGING_DATABASE_URL is not set. Refusing to run.");
  process.exit(1);
}
if (DATABASE_URL.includes(PROD_REF)) {
  console.error("Refusing to run: the URL looks like the production database.");
  process.exit(1);
}

const apply = process.argv.includes("--apply");

async function counts(client) {
  const { rows } = await client.query(`
    SELECT
      (SELECT count(*) FROM public.fundraisers)::bigint AS fundraisers_total,
      (SELECT count(*) FROM public.fundraisers WHERE is_demo = true)::bigint AS fundraisers_demo,
      (SELECT count(*) FROM public.events)::bigint AS events_total,
      (SELECT count(*) FROM public.events WHERE is_demo = true)::bigint AS events_demo
  `);
  return rows[0];
}

function printCounts(label, row) {
  console.log(`${label}:`);
  console.log(
    `  fundraisers: ${row.fundraisers_total} total, ${row.fundraisers_demo} is_demo`
  );
  console.log(
    `  events:      ${row.events_total} total, ${row.events_demo} is_demo`
  );
}

(async () => {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    const before = await counts(client);
    printCounts("BEFORE", before);

    if (!apply) {
      console.log("\nDry run — nothing written. Re-run with --apply to flag all existing rows.");
      return;
    }

    await client.query("BEGIN");
    try {
      const fundraisers = await client.query(
        "UPDATE public.fundraisers SET is_demo = true WHERE is_demo = false"
      );
      const events = await client.query(
        "UPDATE public.events SET is_demo = true WHERE is_demo = false"
      );
      const after = await counts(client);
      printCounts("AFTER", after);
      console.log(
        `\nFlagged ${fundraisers.rowCount} fundraiser(s) and ${events.rowCount} event(s).`
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  } finally {
    await client.end();
  }
})().catch((err) => {
  console.error("Backfill failed (rolled back):", err.message);
  process.exit(1);
});
