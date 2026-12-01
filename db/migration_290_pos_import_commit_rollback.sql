-- migration_290_pos_import_commit_rollback.sql
-- Fail-closed rollback for migration 290 (pos_import_commit_chunk only).
--
-- Refuses (changes nothing) if: the expected 290 function is missing; any unexpected
-- pos_import_commit_chunk overload exists; or the 289 tables still contain rows that
-- indicate commit activity (committed/committing batches or committed rows) that should be
-- inspected before removing the commit RPC. This rollback removes ONLY the 290 function.
-- It never touches pos_audit_logs, never uses CASCADE, and never alters 281/288/289 objects.

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE
  v_expected oid := to_regprocedure('public.pos_import_commit_chunk(uuid,integer)')::oid;
  v_bad text;
  v_n bigint;
BEGIN
  IF v_expected IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_290_ROLLBACK_BLOCKED: public.pos_import_commit_chunk(uuid,integer) is missing.';
  END IF;

  SELECT p.oid::regprocedure::text INTO v_bad
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'pos_import_commit_chunk'
     AND p.oid <> v_expected
   ORDER BY 1
   LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_290_ROLLBACK_BLOCKED: unexpected pos_import_commit_chunk overload (%).', v_bad;
  END IF;

  -- Fail closed if commit activity exists; operator must inspect/reconcile first.
  IF to_regclass('public.pos_import_batches') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.pos_import_batches WHERE status IN (''committing'',''committed'')' INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'MIGRATION_290_ROLLBACK_BLOCKED: % committing/committed import batch(es) exist. Inspect before rollback.', v_n;
    END IF;
  END IF;
  IF to_regclass('public.pos_import_rows') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.pos_import_rows WHERE status IN (''committed'',''skipped'')' INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'MIGRATION_290_ROLLBACK_BLOCKED: % committed/skipped import row(s) exist. Inspect before rollback.', v_n;
    END IF;
  END IF;
  IF to_regclass('public.pos_import_committed_files') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.pos_import_committed_files' INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'MIGRATION_290_ROLLBACK_BLOCKED: % pos_import_committed_files row(s) exist (permanent fingerprint record). Inspect before rollback.', v_n;
    END IF;
  END IF;
END
$pre$;

DROP FUNCTION public.pos_import_commit_chunk(uuid, integer);

DO $post$
BEGIN
  IF to_regprocedure('public.pos_import_commit_chunk(uuid,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_290_ROLLBACK_BLOCKED: pos_import_commit_chunk still exists after DROP.';
  END IF;
END
$post$;

COMMIT;

NOTIFY pgrst, 'reload schema';

SELECT 'MIGRATION_290_ROLLBACK_COMMITTED' AS result;
