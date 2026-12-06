-- 20261206000000_migration_310_restore_profiles_signup_trigger.sql
-- Staging was missing the auth.users -> public.profiles signup trigger, so new
-- accounts (e.g. invited staff) had no profiles row: Dashboard bounced to home
-- and the Profile page returned 404. Same function and trigger as migration 07.
-- Safe to re-run. A no-op on production, where the trigger already exists.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, role, status, preferences)
  VALUES (NEW.id, 'user', 'active', '{}'::jsonb)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- Keep the migration 107 permissions (trigger functions are never called directly).
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill every user that has no profile.
INSERT INTO public.profiles (id, role, status, preferences, created_at)
SELECT u.id, 'user', 'active', '{}'::jsonb, COALESCE(u.created_at, now())
FROM auth.users AS u
LEFT JOIN public.profiles AS p ON p.id = u.id
WHERE p.id IS NULL;

NOTIFY pgrst, 'reload schema';
