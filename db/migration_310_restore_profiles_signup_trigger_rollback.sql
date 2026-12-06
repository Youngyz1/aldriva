-- Rollback for migration 310. Removes the trigger only. Backfilled profiles
-- are NOT deleted (they are valid data and other rows may now reference them).
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
NOTIFY pgrst, 'reload schema';
