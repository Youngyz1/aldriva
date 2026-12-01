\set ON_ERROR_STOP on
-- Case 34 session 2: real pos_import_commit_chunk call on different batch, same item/location.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000029034","role":"authenticated"}', false);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000029034', false);
SELECT set_config('request.jwt.claim.role','authenticated', false);
SET ROLE authenticated;
SELECT clock_timestamp() AS s2_before_call;
SELECT public.pos_import_commit_chunk('00000000-0000-0000-0000-000000029042'::uuid, 200)::text AS s2_result;
SELECT clock_timestamp() AS s2_after_call;
RESET ROLE;
SELECT count(*) AS opening_movement_count,
       sum(m.quantity) AS total_opening_qty,
       array_agg(m.created_by::text ORDER BY m.created_at) AS creators
FROM public.inventory_movements m
WHERE m.item_id='00000000-0000-0000-0000-000000029039'::uuid
  AND m.location_id='00000000-0000-0000-0000-000000029036'::uuid
  AND m.movement_type='opening';
SELECT id, status, (result->>'stock_applied') AS applied, (result->>'stock_skipped_existing') AS skipped
FROM public.pos_import_rows
WHERE batch_id IN ('00000000-0000-0000-0000-000000029041'::uuid,'00000000-0000-0000-0000-000000029042'::uuid)
ORDER BY batch_id;

