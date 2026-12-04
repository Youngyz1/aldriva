#!/usr/bin/env node
"use strict";

// Proof runner for migration 297. It executes the canonical migration body,
// not a second handwritten copy of the table/policies. The migration's outer
// transaction lines are removed so the runner can keep all setup, migration,
// fixtures, and assertions inside one BEGIN ... ROLLBACK.
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const repoRoot = path.resolve(__dirname, "..", "..");
const migrationPath = path.join(repoRoot, "migration_297_homepage_hero_cards.sql");
const assertionsPath = path.join(__dirname, "migration_297_rls_proof.sql");

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const databaseUrl = process.env.ALDRIVA_PROOF_DATABASE_URL;
if (process.env.ALDRIVA_DISPOSABLE_DATABASE !== "1") {
  fail("Refusing to run. Set ALDRIVA_DISPOSABLE_DATABASE=1 only for a disposable local database.");
}
if (!databaseUrl) fail("Set ALDRIVA_PROOF_DATABASE_URL to a local proof database connection URL.");

let parsedUrl;
try {
  parsedUrl = new URL(databaseUrl);
} catch {
  fail("ALDRIVA_PROOF_DATABASE_URL must be a PostgreSQL URL.");
}
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
if (!localHosts.has(parsedUrl.hostname)) {
  fail(`Refusing non-local database host: ${parsedUrl.hostname}`);
}
const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ""));
if (!/(proof|disposable|test)/i.test(databaseName)) {
  fail("Use a dedicated local database whose name contains proof, disposable, or test.");
}

const rawMigration = readFileSync(migrationPath, "utf8");
const migrationLines = rawMigration.split(/\r?\n/);
const beginIndexes = migrationLines.flatMap((line, index) => line.trim() === "BEGIN;" ? [index] : []);
const commitIndexes = migrationLines.flatMap((line, index) => line.trim() === "COMMIT;" ? [index] : []);
if (beginIndexes.length !== 1 || commitIndexes.length !== 1 || beginIndexes[0] >= commitIndexes[0]) {
  fail("Expected the canonical migration to have exactly one outer BEGIN; and one trailing COMMIT;.");
}
migrationLines[beginIndexes[0]] = "-- outer BEGIN is provided by this proof runner";
migrationLines[commitIndexes[0]] = "-- outer COMMIT intentionally omitted; proof ends in ROLLBACK";
const migrationBody = migrationLines.join("\n");

const bootstrap = String.raw`
DO $$
BEGIN
  IF to_regclass('public.homepage_hero_cards') IS NOT NULL
     OR to_regclass('public.profiles') IS NOT NULL THEN
    RAISE EXCEPTION 'Use an empty disposable database; public.profiles or homepage_hero_cards already exists';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'CREATE ROLE anon NOLOGIN';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'CREATE ROLE authenticated NOLOGIN';
  END IF;
END;
$$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('admin', 'organizer', 'user')),
  status text NOT NULL CHECK (status IN ('active', 'suspended')),
  deleted_at timestamptz
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.profiles TO authenticated;
CREATE POLICY "Proof profile self read"
  ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.staff_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
`;

const assertions = readFileSync(assertionsPath, "utf8");
const proofSql = [
  "BEGIN;",
  bootstrap,
  migrationBody,
  assertions,
  "ROLLBACK;",
  String.raw`DO $$
BEGIN
  IF to_regclass('public.homepage_hero_cards') IS NOT NULL
     OR to_regclass('public.profiles') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL proof objects remain after ROLLBACK';
  END IF;
  RAISE NOTICE 'PASS proof table and profile table absent after ROLLBACK';
END;
$$;`,
  "",
].join("\n");

process.stdout.write(`Using canonical migration: ${migrationPath}\n`);
process.stdout.write(`Proof transaction: BEGIN ... ROLLBACK (${databaseName})\n`);
const result = spawnSync(process.env.PSQL_BIN || "psql", ["-X", "--set=ON_ERROR_STOP=1", "--dbname", databaseUrl], {
  input: proofSql,
  encoding: "utf8",
  maxBuffer: 4 * 1024 * 1024,
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) fail(`Could not start psql: ${result.error.message}`);
if (result.status !== 0) process.exit(result.status ?? 1);
process.stdout.write("PASS: psql exited successfully after the final ROLLBACK.\n");
