-- docs/demo-payment-audit-readonly.sql
--
-- READ-ONLY. Run later on PRODUCTION by the owner to find stray records from
-- a test payment made on a demo campaign. This file must never be applied as a
-- migration.
--
-- Deliberately does NOT reference the is_demo column: production may not have
-- migration 296 applied yet, and the audit must run without error either way.
--
-- Window: last 7 days. Copy the output into a scratch sheet, then decide
-- refund/reconcile per row. Nothing here writes or locks.

-- 1. Donations (card + crypto)
SELECT
  'donation'            AS record_kind,
  d.id,
  d.status,
  d.payment_method,
  d.amount,
  d.currency,
  d.created_at,
  f.title               AS campaign,
  f.slug                AS campaign_slug,
  d.fundraiser_id       AS campaign_id,
  d.payment_intent_id   AS provider_reference
FROM public.donations d
LEFT JOIN public.fundraisers f ON f.id = d.fundraiser_id
WHERE d.created_at >= now() - interval '7 days'
ORDER BY d.created_at DESC;

-- 2. Ticket orders (card + crypto + free)
SELECT
  'ticket_order'        AS record_kind,
  t.id,
  t.status,
  t.payment_method,
  t.total_amount        AS amount,
  t.currency,
  t.created_at,
  e.title               AS campaign,
  e.slug                AS campaign_slug,
  t.event_id            AS campaign_id,
  COALESCE(t.stripe_payment_intent_id, t.stripe_session_id, t.qr_code) AS provider_reference
FROM public.ticket_orders t
LEFT JOIN public.events e ON e.id = t.event_id
WHERE t.created_at >= now() - interval '7 days'
ORDER BY t.created_at DESC;

-- 3. Store orders (no campaign title; tenant + business identify them)
SELECT
  'order'               AS record_kind,
  o.id,
  o.status,
  o.payment_method,
  o.total_amount        AS amount,
  o.currency,
  o.created_at,
  b.name                AS campaign,
  NULL::text            AS campaign_slug,
  o.business_id         AS campaign_id,
  o.payment_status      AS provider_reference
FROM public.orders o
LEFT JOIN public.businesses b ON b.id = o.business_id
WHERE o.created_at >= now() - interval '7 days'
ORDER BY o.created_at DESC;

-- 4. One-line count summary for a quick glance
SELECT
  (SELECT count(*) FROM public.donations      WHERE created_at >= now() - interval '7 days') AS donations_7d,
  (SELECT count(*) FROM public.ticket_orders  WHERE created_at >= now() - interval '7 days') AS ticket_orders_7d,
  (SELECT count(*) FROM public.orders         WHERE created_at >= now() - interval '7 days') AS orders_7d;
