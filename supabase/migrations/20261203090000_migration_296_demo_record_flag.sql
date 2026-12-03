-- Migration 296: per-record demo flag.
--
-- Adds `is_demo` to the two record kinds that can take money (fundraisers and
-- events). Schema only — it does NOT mark any existing row. The separate
-- backfill (scripts/backfill-demo-records.cjs) sets the flag on existing rows
-- and is run deliberately after this migration.
--
-- New rows default to false, so genuine records behave exactly as before.
-- Payment routes read this column and refuse to create a donation, payment
-- intent, checkout session, order or ticket for a demo record.
--
-- Also narrows get_total_raised() (originally migration 40, narrowed by 41)
-- so the public "raised so far" stat never counts demo campaigns.

BEGIN;

ALTER TABLE public.fundraisers
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.fundraisers.is_demo IS
  'True for sample/demo campaigns: real page, meter and amounts, but no payments may be started.';
COMMENT ON COLUMN public.events.is_demo IS
  'True for sample/demo events: real page, but no tickets may be sold.';

CREATE OR REPLACE FUNCTION public.get_total_raised()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(raised), 0)
  FROM public.fundraisers
  WHERE deleted_at IS NULL
    AND status = 'published'
    AND is_demo = false;
$$;

GRANT EXECUTE ON FUNCTION public.get_total_raised() TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
