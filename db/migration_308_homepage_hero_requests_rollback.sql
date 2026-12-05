-- Removes the link-only homepage hero request table and its rate-limit trigger.
-- This permanently deletes request/decision history and their in-app admin alerts.

BEGIN;

DROP TABLE IF EXISTS public.homepage_hero_requests;
DROP FUNCTION IF EXISTS public.enforce_homepage_hero_request_daily_limit();

DELETE FROM public.notifications WHERE type = 'homepage_hero_request';
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'donation', 'comment', 'like', 'fundraiser_approved',
    'fundraiser_rejected', 'follow', 'ticket_purchase',
    'product_purchase', 'product_update', 'product_refund',
    'order_placed', 'reservation_placed'
  ));

COMMIT;
