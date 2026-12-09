-- Fundraiser currency-safe totals and Bachs record invariants (Phase 2).
-- Draft only: the owner applies database migrations manually.

BEGIN;

CREATE OR REPLACE FUNCTION public.update_fundraiser_raised()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fundraiser_id uuid;
  v_old_currency text;
  v_old_total numeric;
  v_currency text;
  v_total numeric;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.fundraiser_id IS DISTINCT FROM NEW.fundraiser_id THEN
    SELECT upper(COALESCE(currency, 'USD'))
      INTO v_old_currency
      FROM public.fundraisers
      WHERE id = OLD.fundraiser_id;

    IF FOUND THEN
      SELECT COALESCE(SUM(d.amount), 0)
        INTO v_old_total
        FROM public.donations AS d
        WHERE d.fundraiser_id = OLD.fundraiser_id
          AND upper(COALESCE(d.currency, 'USD')) = v_old_currency
          AND d.status IN ('completed', 'succeeded');

      UPDATE public.fundraisers
        SET raised = v_old_total,
            raised_amount = v_old_total
        WHERE id = OLD.fundraiser_id;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_fundraiser_id := OLD.fundraiser_id;
  ELSE
    v_fundraiser_id := NEW.fundraiser_id;
  END IF;

  SELECT upper(COALESCE(currency, 'USD'))
    INTO v_currency
    FROM public.fundraisers
    WHERE id = v_fundraiser_id;

  IF FOUND THEN
    SELECT COALESCE(SUM(d.amount), 0)
      INTO v_total
      FROM public.donations AS d
      WHERE d.fundraiser_id = v_fundraiser_id
        AND upper(COALESCE(d.currency, 'USD')) = v_currency
        AND d.status IN ('completed', 'succeeded');

    UPDATE public.fundraisers
      SET raised = v_total,
          raised_amount = v_total
      WHERE id = v_fundraiser_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_update_fundraiser_raised ON public.donations;
CREATE TRIGGER trg_update_fundraiser_raised
  AFTER INSERT OR UPDATE OR DELETE ON public.donations
  FOR EACH ROW
  EXECUTE FUNCTION public.update_fundraiser_raised();

CREATE OR REPLACE FUNCTION public.recalculate_fundraiser_raised(p_fundraiser_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_currency text;
  v_total numeric;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'recalculate_fundraiser_raised: service_role required';
  END IF;

  SELECT upper(COALESCE(currency, 'USD'))
    INTO v_currency
    FROM public.fundraisers
    WHERE id = p_fundraiser_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'recalculate_fundraiser_raised: fundraiser not found';
  END IF;

  SELECT COALESCE(SUM(d.amount), 0)
    INTO v_total
    FROM public.donations AS d
    WHERE d.fundraiser_id = p_fundraiser_id
      AND upper(COALESCE(d.currency, 'USD')) = v_currency
      AND d.status IN ('completed', 'succeeded');

  UPDATE public.fundraisers
    SET raised = v_total,
        raised_amount = v_total
    WHERE id = p_fundraiser_id;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_fundraiser_raised(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_fundraiser_raised(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_donation_currency_uppercase()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.currency := upper(COALESCE(NULLIF(btrim(NEW.currency), ''), 'USD'));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_donations_currency_uppercase ON public.donations;
CREATE TRIGGER trg_donations_currency_uppercase
  BEFORE INSERT OR UPDATE OF currency ON public.donations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_donation_currency_uppercase();

CREATE OR REPLACE FUNCTION public.enforce_bachs_job_fundraiser_currency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fundraiser_currency text;
BEGIN
  NEW.currency := upper(COALESCE(NEW.currency, ''));
  SELECT upper(COALESCE(currency, 'USD'))
    INTO v_fundraiser_currency
    FROM public.fundraisers
    WHERE id = NEW.fundraiser_id;

  IF NOT FOUND OR NEW.currency IS DISTINCT FROM v_fundraiser_currency THEN
    RAISE EXCEPTION 'Bachs job currency must match fundraiser currency'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_bachs_job_fundraiser_currency()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_bachs_job_fundraiser_currency
  ON public.bachs_donation_processing_jobs;
CREATE TRIGGER trg_bachs_job_fundraiser_currency
  BEFORE INSERT OR UPDATE OF fundraiser_id, currency
  ON public.bachs_donation_processing_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_bachs_job_fundraiser_currency();

CREATE OR REPLACE FUNCTION public.get_total_raised_by_currency()
RETURNS TABLE(currency text, total_raised numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT upper(COALESCE(f.currency, 'USD')) AS currency,
         COALESCE(SUM(d.amount), 0) AS total_raised
  FROM public.fundraisers AS f
  JOIN public.donations AS d ON d.fundraiser_id = f.id
  WHERE f.deleted_at IS NULL
    AND d.status IN ('completed', 'succeeded')
    AND upper(COALESCE(d.currency, 'USD')) = upper(COALESCE(f.currency, 'USD'))
  GROUP BY upper(COALESCE(f.currency, 'USD'));
$$;

REVOKE ALL ON FUNCTION public.get_total_raised_by_currency()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_total_raised_by_currency()
  TO anon, authenticated, service_role;

-- Keep the legacy scalar RPC safe for older callers by making it explicitly
-- USD-only. New platform displays use get_total_raised_by_currency().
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
    AND upper(COALESCE(d.currency, 'USD')) = upper(COALESCE(f.currency, 'USD'))
    AND d.status IN ('completed', 'succeeded');
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
