Help me to debug the attached sql snippet which gives the following error: 

Failed to run sql query: ERROR:  42601: syntax error at or near "Branch"
LINE 1: Branch (created, not pushed):
        ^


SQL Query:
```sql
Branch (created, not pushed):
- git fetch origin; git switch -c fix/profiles-signup-trigger-310 origin/staging → fix/profiles-signup-trigger-310 tracking origin/staging (clean at start).
db/staging-migration-order.txt last 10 lines (before append):
migration_151_workforce_rls_narrowing.sql
migration_152_studio_chat_persistence.sql
migration_153_workforce_grant_hardening.sql
migration_300_pos_registers_shifts.sql
migration_301_pos_sales.sql
migration_304_pos_policy_fixes.sql
migration_302_pos_register_shift_functions.sql
migration_303_pos_create_sale.sql
migration_305_pos_ensure_cashier_role.sql
migration_306_pos_sellable_catalog.sql
Format was clear (one migration_NNN_*.sql filename per line). Appended one line only:
migration_310_restore_profiles_signup_trigger.sql
git status --short:
 M db/staging-migration-order.txt
?? db/migration_310_restore_profiles_signup_trigger.sql
?? db/migration_310_restore_profiles_signup_trigger_rollback.sql
?? db/migration_310_restore_profiles_signup_trigger_verify.sql
?? supabase/migrations/20261206000000_migration_310_restore_profiles_signup_trigger.sql
git diff --stat:
warning: in the working copy of 'db/staging-migration-order.txt', CRLF will be replaced by LF the next time Git touches it
 db/staging-migration-order.txt | 1 +
 1 file changed, 1 insertion(+)
Full content of each new file:
=== db/migration_310_restore_profiles_signup_trigger.sql ===
-- migration_310_restore_profiles_signup_trigger.sql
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
=== db/migration_310_restore_profiles_signup_trigger_rollback.sql ===
-- Rollback for migration 310. Removes the trigger only. Backfilled profiles
-- are NOT deleted (they are valid data and other rows may now reference them).
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
NOTIFY pgrst, 'reload schema';
=== db/migration_310_restore_profiles_signup_trigger_verify.sql ===
-- Read-only checks after applying migration 310. Expect: 1 trigger row with
-- tgenabled = 'O', and users_without_profile = 0.
SELECT tgname, tgenabled FROM pg_trigger
WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal;

SELECT count(*) AS users_without_profile
FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL;
=== supabase/migrations/20261206000000_migration_310_restore_profiles_signup_trigger.sql === (mirror; first comment line changed to new file name)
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
STOP. No files staged, no commit, no push.
```