\set ON_ERROR_STOP on
-- Case 34 session 1: real pos_import_commit_chunk call, hold tx open.
-- Requires setup done by migration_290_case34_setup.sql
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000029034","role":"authenticated"}', false);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000029034', false);
SELECT set_config('request.jwt.claim.role','authenticated', false);
SET ROLE authenticated;
BEGIN;
SELECT clock_timestamp() AS s1_before_call;
SELECT public.pos_import_commit_chunk('00000000-0000-0000-0000-000000029041'::uuid, 200)::text AS s1_result;
SELECT clock_timestamp() AS s1_after_call_before_sleep;
SELECT pg_sleep(5);
SELECT clock_timestamp() AS s1_before_commit;
COMMIT;
SELECT clock_timestamp() AS s1_after_commit;
RESET ROLE;

