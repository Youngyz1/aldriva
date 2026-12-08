-- Safe rollback for migration_316_fundraiser_currency_totals.sql.
-- Migration 315 still permits multi-currency fundraisers, so preserve the
-- currency-matching raised trigger, uppercase storage, and job guard. This
-- rollback removes the new grouped RPC and restores the legacy scalar RPC as
-- USD-only; it never reintroduces a cross-currency sum.
BEGIN;

DROP FUNCTION IF EXISTS public.get_total_raised_by_currency();
DROP FUNCTION IF EXISTS public.recalculate_fundraiser_raised(uuid);

CREATE OR REPLACE FUNCTION public.get_total_raised()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(d.amount), 0)
  FROM public.fundraisers AS f
  JOIN public.donations AS d ON d.fundraiser_id = f.id
  WHERE f.deleted_at IS NULL
    AND upper(COALESCE(f.currency, 'USD')) = 'USD'
    AND upper(COALESCE(d.currency, 'USD')) = 'USD'
    AND d.status IN ('completed', 'succeeded');
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
