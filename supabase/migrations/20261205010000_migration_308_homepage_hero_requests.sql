-- Public requests to promote links in the homepage hero.
-- The user is always derived from auth.uid(); only active admins can decide requests.

BEGIN;

CREATE TABLE public.homepage_hero_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  link_url text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT homepage_hero_requests_status_check CHECK (status IN ('pending', 'approved', 'declined')),
  slot smallint
    CONSTRAINT homepage_hero_requests_slot_check CHECK (slot IS NULL OR slot BETWEEN 1 AND 30),
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT homepage_hero_requests_link_shape_check CHECK (
    (
      (link_url = '/' OR (left(link_url, 1) = '/' AND left(link_url, 2) <> '//'))
      OR link_url ~* '^https://'
    )
    AND link_url !~ '[[:space:][:cntrl:]\\]'
  ),
  CONSTRAINT homepage_hero_requests_decision_fields_check CHECK (
    (status = 'pending' AND slot IS NULL AND decided_at IS NULL AND decided_by IS NULL AND admin_note IS NULL)
    OR (status = 'approved' AND slot IS NOT NULL AND decided_at IS NOT NULL)
    OR (status = 'declined' AND slot IS NULL AND decided_at IS NOT NULL)
  )
);

COMMENT ON TABLE public.homepage_hero_requests IS
  'Link-only user requests for homepage hero placement; an admin must approve into an open slot.';

-- Extend the existing in-app notification type for admin request alerts.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'donation', 'comment', 'like', 'fundraiser_approved',
    'fundraiser_rejected', 'follow', 'ticket_purchase',
    'product_purchase', 'product_update', 'product_refund',
    'order_placed', 'reservation_placed', 'homepage_hero_request'
  ));

CREATE UNIQUE INDEX homepage_hero_requests_one_pending_user_link_idx
  ON public.homepage_hero_requests (user_id, link_url)
  WHERE status = 'pending';

CREATE INDEX homepage_hero_requests_created_idx
  ON public.homepage_hero_requests (created_at DESC);

CREATE INDEX homepage_hero_requests_user_created_idx
  ON public.homepage_hero_requests (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.enforce_homepage_hero_request_daily_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  request_count integer;
BEGIN
  -- Ignore client-supplied timestamps so old dates cannot evade the limit.
  NEW.created_at := now();
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 308));

  SELECT count(*)::integer INTO request_count
  FROM public.homepage_hero_requests
  WHERE user_id = NEW.user_id
    AND created_at >= now() - interval '24 hours';

  IF request_count >= 5 THEN
    RAISE EXCEPTION 'homepage_hero_request_daily_limit'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_homepage_hero_request_daily_limit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_homepage_hero_request_daily_limit
  BEFORE INSERT ON public.homepage_hero_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_homepage_hero_request_daily_limit();

ALTER TABLE public.homepage_hero_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.homepage_hero_requests FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.homepage_hero_requests TO authenticated;

CREATE POLICY "Users can read their own homepage hero requests"
  ON public.homepage_hero_requests FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Active admins can read all homepage hero requests"
  ON public.homepage_hero_requests FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin' AND p.status = 'active'
        AND p.deleted_at IS NULL
    )
  );

CREATE POLICY "Users can submit their own pending homepage hero requests"
  ON public.homepage_hero_requests FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'pending'
    AND slot IS NULL
    AND admin_note IS NULL
    AND decided_at IS NULL
    AND decided_by IS NULL
  );

CREATE POLICY "Active admins can update homepage hero requests"
  ON public.homepage_hero_requests FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin' AND p.status = 'active'
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin' AND p.status = 'active'
        AND p.deleted_at IS NULL
    )
  );

COMMIT;
