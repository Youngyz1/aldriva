-- Assertion and fixture SQL for migration_297_rls_proof.cjs.
-- The runner loads db/migration_297_homepage_hero_cards.sql, strips only its
-- outer BEGIN/COMMIT lines, executes that actual migration body in one
-- transaction, runs this file, and ends with ROLLBACK. Do not run this file
-- directly with psql.

INSERT INTO public.profiles(id, role, status, deleted_at) VALUES
  ('00000000-0000-0000-0000-000000000001', 'user', 'active', NULL),
  ('00000000-0000-0000-0000-000000000002', 'admin', 'suspended', NULL),
  ('00000000-0000-0000-0000-000000000003', 'admin', 'active', NULL);

INSERT INTO public.homepage_hero_cards
  (id, slot, kind, record_id, title_en, title_fr, alt_text_en, alt_text_fr,
   poster_url, video_url, link_url, is_active, starts_at, ends_at)
VALUES
  ('10000000-0000-0000-0000-000000000001', 1, 'media', NULL, 'Live', 'Actif', 'Live', 'Actif', '/live.webp', NULL, '/events', true, now() - interval '1 hour', now() + interval '1 hour'),
  ('10000000-0000-0000-0000-000000000002', 2, 'media', NULL, 'Inactive', 'Inactif', 'Inactive', 'Inactif', '/inactive.webp', NULL, '/events', false, NULL, NULL),
  ('10000000-0000-0000-0000-000000000003', 3, 'media', NULL, 'Future', 'Futur', 'Future', 'Futur', '/future.webp', NULL, '/events', true, now() + interval '1 hour', NULL),
  ('10000000-0000-0000-0000-000000000004', 4, 'media', NULL, 'Expired', 'Expiré', 'Expired', 'Expiré', '/expired.webp', NULL, '/events', true, NULL, now() - interval '1 hour');

DO $$
BEGIN
  BEGIN
    UPDATE public.homepage_hero_cards SET link_url = '/unsafe\\path'
      WHERE id = '10000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: link URL check accepted a backslash';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS link URL check rejects backslashes'; END;

  BEGIN
    UPDATE public.homepage_hero_cards SET link_url = '/has space'
      WHERE id = '10000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: link URL check accepted whitespace';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS link URL check rejects whitespace'; END;

  BEGIN
    UPDATE public.homepage_hero_cards SET poster_url = 'https://media.example/has space.webp'
      WHERE id = '10000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: poster URL check accepted whitespace';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS poster URL check rejects whitespace'; END;

  BEGIN
    UPDATE public.homepage_hero_cards SET video_url = 'https://media.example/' || chr(9) || 'clip.mp4'
      WHERE id = '10000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: video URL check accepted a control character';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS video URL check rejects control characters'; END;
END;
$$;

SET LOCAL ROLE anon;
DO $$
DECLARE visible_rows integer;
BEGIN
  SELECT count(*) INTO visible_rows FROM public.homepage_hero_cards;
  IF visible_rows <> 1 THEN RAISE EXCEPTION 'FAIL anon saw % rows, expected 1', visible_rows; END IF;
  RAISE NOTICE 'PASS anon sees only the active in-window row';
  BEGIN
    INSERT INTO public.homepage_hero_cards(slot, kind, title_en, title_fr, alt_text_en, alt_text_fr, poster_url, link_url)
      VALUES (5, 'media', 'Denied', 'Refusé', 'Denied', 'Refusé', '/denied.webp', '/events');
    RAISE EXCEPTION 'FAIL anon INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon INSERT denied'; END;
  BEGIN
    UPDATE public.homepage_hero_cards SET title_en = 'Denied';
    RAISE EXCEPTION 'FAIL anon UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon UPDATE denied'; END;
  BEGIN
    DELETE FROM public.homepage_hero_cards;
    RAISE EXCEPTION 'FAIL anon DELETE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon DELETE denied'; END;
END;
$$;

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
DO $$
DECLARE visible_rows integer; affected_rows integer;
BEGIN
  SELECT count(*) INTO visible_rows FROM public.homepage_hero_cards;
  IF visible_rows <> 1 THEN RAISE EXCEPTION 'FAIL non-admin saw % rows, expected 1', visible_rows; END IF;
  RAISE NOTICE 'PASS non-admin sees only the active in-window row';
  BEGIN
    INSERT INTO public.homepage_hero_cards(slot, kind, title_en, title_fr, alt_text_en, alt_text_fr, poster_url, link_url)
      VALUES (5, 'media', 'Denied', 'Refusé', 'Denied', 'Refusé', '/denied.webp', '/events');
    RAISE EXCEPTION 'FAIL non-admin INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS non-admin INSERT denied'; END;
  UPDATE public.homepage_hero_cards SET title_en = 'Denied'
    WHERE id = '10000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS affected_rows = ROW_COUNT;
  IF affected_rows <> 0 THEN RAISE EXCEPTION 'FAIL non-admin UPDATE affected % rows', affected_rows; END IF;
  RAISE NOTICE 'PASS non-admin UPDATE denied by row policy';
  DELETE FROM public.homepage_hero_cards
    WHERE id = '10000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS affected_rows = ROW_COUNT;
  IF affected_rows <> 0 THEN RAISE EXCEPTION 'FAIL non-admin DELETE affected % rows', affected_rows; END IF;
  RAISE NOTICE 'PASS non-admin DELETE denied by row policy';
END;
$$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE visible_rows integer;
BEGIN
  SELECT count(*) INTO visible_rows FROM public.homepage_hero_cards;
  IF visible_rows <> 1 THEN RAISE EXCEPTION 'FAIL inactive admin saw % rows, expected 1', visible_rows; END IF;
  BEGIN
    INSERT INTO public.homepage_hero_cards(slot, kind, title_en, title_fr, alt_text_en, alt_text_fr, poster_url, link_url)
      VALUES (5, 'media', 'Denied', 'Refusé', 'Denied', 'Refusé', '/denied.webp', '/events');
    RAISE EXCEPTION 'FAIL inactive admin INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS inactive admin INSERT denied'; END;
  UPDATE public.homepage_hero_cards SET title_en = 'Denied'
    WHERE id = '10000000-0000-0000-0000-000000000001';
  IF FOUND THEN RAISE EXCEPTION 'FAIL inactive admin UPDATE unexpectedly succeeded'; END IF;
  RAISE NOTICE 'PASS inactive admin UPDATE denied';
  DELETE FROM public.homepage_hero_cards
    WHERE id = '10000000-0000-0000-0000-000000000001';
  IF FOUND THEN RAISE EXCEPTION 'FAIL inactive admin DELETE unexpectedly succeeded'; END IF;
  RAISE NOTICE 'PASS inactive admin DELETE denied';
END;
$$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE visible_rows integer;
BEGIN
  SELECT count(*) INTO visible_rows FROM public.homepage_hero_cards;
  IF visible_rows <> 4 THEN RAISE EXCEPTION 'FAIL active admin saw % rows, expected 4', visible_rows; END IF;
  RAISE NOTICE 'PASS active admin can read every row';
  INSERT INTO public.homepage_hero_cards(slot, kind, title_en, title_fr, alt_text_en, alt_text_fr, poster_url, link_url)
    VALUES (5, 'media', 'Admin', 'Admin', 'Admin', 'Admin', '/admin.webp', '/events');
  RAISE NOTICE 'PASS active admin INSERT allowed';
  UPDATE public.homepage_hero_cards SET title_en = 'Updated' WHERE slot = 5;
  RAISE NOTICE 'PASS active admin UPDATE allowed';
  DELETE FROM public.homepage_hero_cards WHERE slot = 5;
  RAISE NOTICE 'PASS active admin DELETE allowed';
END;
$$;
