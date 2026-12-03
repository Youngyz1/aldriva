#!/usr/bin/env node
/**
 * scripts/strip-demo-title-prefix.cjs
 *
 * Removes the "[DEMO] " prefix from fundraiser titles and event titles, but
 * ONLY where the current title is exactly '[DEMO] ' || the saved original.
 *
 *   fundraisers: title = '[DEMO] ' || original_title  -> title = original_title
 *   events:      title = '[DEMO] ' || original_name   -> title = original_name
 *
 * Empty/whitespace originals are never applied (a title cannot become empty).
 * Rows whose title merely starts with "[DEMO] " but does NOT match the saved
 * original are reported and left untouched.
 *
 * RUN THIS ONLY AFTER the is_demo payment block is deployed: until then a
 * demo record must stay visibly labelled.
 *
 * Usage:
 *   STAGING_DATABASE_URL='postgresql://...' node scripts/strip-demo-title-prefix.cjs
 *     -> dry run: reports what would change
 *   STAGING_DATABASE_URL='postgresql://...' node scripts/strip-demo-title-prefix.cjs --apply
 *     -> prints before/after counts and updates matching rows
 *
 * Safety:
 *   - Requires STAGING_DATABASE_URL; refuses the production project ref.
 *   - Never prints the URL or any credential.
 *   - Single transaction.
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

async function columnExists(client, table, column) {
  const { rows } = await client.query(
    `SELECT 1
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = $1
        AND column_name = $2`,
    [table, column]
  );
  return rows.length > 0;
}

async function plan(client) {
  const { rows } = await client.query(`
    SELECT
      (SELECT count(*) FROM public.fundraisers
        WHERE title = '[DEMO] ' || original_title
          AND btrim(coalesce(original_title, '')) <> '')::bigint AS fundraisers_match,
      (SELECT count(*) FROM public.fundraisers
        WHERE title LIKE '[DEMO] %'
          AND title <> '[DEMO] ' || coalesce(original_title, ''))::bigint AS fundraisers_unmatched,
      (SELECT count(*) FROM public.events
        WHERE title = '[DEMO] ' || original_name
          AND btrim(coalesce(original_name, '')) <> '')::bigint AS events_match,
      (SELECT count(*) FROM public.events
        WHERE title LIKE '[DEMO] %'
          AND title <> '[DEMO] ' || coalesce(original_name, ''))::bigint AS events_unmatched
  `);
  return rows[0];
}

(async () => {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    const missing = [];
    if (!(await columnExists(client, "fundraisers", "original_title"))) {
      missing.push("fundraisers.original_title");
    }
    if (!(await columnExists(client, "events", "original_name"))) {
      missing.push("events.original_name");
    }
    if (missing.length > 0) {
      console.error(
        `Refusing to run: missing column(s) ${missing.join(", ")}. ` +
          "This script only strips a prefix when the saved original is available."
      );
      process.exit(2);
    }

    const before = await plan(client);
    console.log("Matched (would strip):");
    console.log(`  fundraisers: ${before.fundraisers_match}`);
    console.log(`  events:      ${before.events_match}`);
    console.log("Skipped ([DEMO] prefix but original does not match):");
    console.log(`  fundraisers: ${before.fundraisers_unmatched}`);
    console.log(`  events:      ${before.events_unmatched}`);

    if (!apply) {
      console.log("\nDry run — nothing written. Re-run with --apply to strip the prefix.");
      return;
    }

    await client.query("BEGIN");
    try {
      const fundraisers = await client.query(`
        UPDATE public.fundraisers
           SET title = original_title
         WHERE title = '[DEMO] ' || original_title
           AND btrim(coalesce(original_title, '')) <> ''
      `);
      const events = await client.query(`
        UPDATE public.events
           SET title = original_name
         WHERE title = '[DEMO] ' || original_name
           AND btrim(coalesce(original_name, '')) <> ''
      `);
      const after = await plan(client);
      console.log(
        `\nUpdated ${fundraisers.rowCount} fundraiser(s) and ${events.rowCount} event(s).`
      );
      console.log("AFTER — matched remaining:");
      console.log(`  fundraisers: ${after.fundraisers_match}`);
      console.log(`  events:      ${after.events_match}`);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  } finally {
    await client.end();
  }
})().catch((err) => {
  console.error("Label cleanup failed (rolled back):", err.message);
  process.exit(1);
});
