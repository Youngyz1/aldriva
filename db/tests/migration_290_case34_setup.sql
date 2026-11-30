\set ON_ERROR_STOP on
BEGIN;
-- Deterministic fixture for case 34. Safe to run in throwaway DB only.
INSERT INTO auth.users (id,aud,role,email,created_at,updated_at)
VALUES ('00000000-0000-0000-0000-000000029034','authenticated','authenticated','case34@example.invalid',now(),now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizers (id,user_id,name,slug)
VALUES ('00000000-0000-0000-0000-000000029033','00000000-0000-0000-0000-000000029034','Case34Org','case34-org-290')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.businesses (id,organizer_id,owner_id,name,slug,status)
VALUES ('00000000-0000-0000-0000-000000029035','00000000-0000-0000-0000-000000029033','00000000-0000-0000-0000-000000029034','Case34Biz','case34-biz-290','active')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.business_branches (id,business_id,label,is_main,status)
VALUES ('00000000-0000-0000-0000-000000029037','00000000-0000-0000-0000-000000029035','Case34Br',false,'active')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.inventory_locations (id,business_id,branch_id,name,status)
VALUES ('00000000-0000-0000-0000-000000029036','00000000-0000-0000-0000-000000029035','00000000-0000-0000-0000-000000029037','Case34Loc','active')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.pos_settings (business_id,currency) VALUES ('00000000-0000-0000-0000-000000029035','USD')
ON CONFLICT (business_id) DO UPDATE SET currency='USD';
INSERT INTO public.staff_permissions (key,description) VALUES ('inventory.manage','stub') ON CONFLICT (key) DO NOTHING;
INSERT INTO public.staff_roles (id,business_id,name,role_scope,is_active)
VALUES ('00000000-0000-0000-0000-000000029038','00000000-0000-0000-0000-000000029035','Case34Role','business',true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.staff_role_permissions (role_id,permission_id)
SELECT '00000000-0000-0000-0000-000000029038', sp.id FROM public.staff_permissions sp WHERE sp.key IN ('pos.import.manage','inventory.manage')
ON CONFLICT DO NOTHING;
INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status)
VALUES ('00000000-0000-0000-0000-000000029040','00000000-0000-0000-0000-000000029035','Case34User','00000000-0000-0000-0000-000000029034',NULL,true,'active')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active)
VALUES ('00000000-0000-0000-0000-000000029040','00000000-0000-0000-0000-000000029035','00000000-0000-0000-0000-000000029038',true)
ON CONFLICT DO NOTHING;
INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
VALUES ('00000000-0000-0000-0000-000000029039','00000000-0000-0000-0000-000000029035','Case34Item','CASE34-1','piece','supply',true,'00000000-0000-0000-0000-000000029034')
ON CONFLICT (id) DO NOTHING;
-- Two different batches, same target item/location, both opening stock=5.
INSERT INTO public.pos_import_batches (id,business_id,branch_id,location_id,created_by,source_filename,file_sha256,file_size_bytes,status,currency,options,summary,expires_at)
VALUES
('00000000-0000-0000-0000-000000029041','00000000-0000-0000-0000-000000029035','00000000-0000-0000-0000-000000029037','00000000-0000-0000-0000-000000029036','00000000-0000-0000-0000-000000029034','c34a.csv',encode(sha256('case34a'::bytea),'hex'),10,'validated','USD','{}'::jsonb,'{}'::jsonb,now()+interval '30 days'),
('00000000-0000-0000-0000-000000029042','00000000-0000-0000-0000-000000029035','00000000-0000-0000-0000-000000029037','00000000-0000-0000-0000-000000029036','00000000-0000-0000-0000-000000029034','c34b.csv',encode(sha256('case34b'::bytea),'hex'),10,'validated','USD','{}'::jsonb,'{}'::jsonb,now()+interval '30 days')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.pos_import_rows (id,batch_id,business_id,row_number,raw,normalized,status)
VALUES
('00000000-0000-0000-0000-000000029043','00000000-0000-0000-0000-000000029041','00000000-0000-0000-0000-000000029035',1,'{}'::jsonb,'{"row_kind":"inventory_item","name":"Case34Item","sku":"CASE34-1","unit":"piece","opening_stock":"5"}'::jsonb,'valid'),
('00000000-0000-0000-0000-000000029044','00000000-0000-0000-0000-000000029042','00000000-0000-0000-0000-000000029035',1,'{}'::jsonb,'{"row_kind":"inventory_item","name":"Case34Item","sku":"CASE34-1","unit":"piece","opening_stock":"5"}'::jsonb,'valid')
ON CONFLICT (id) DO NOTHING;
COMMIT;

