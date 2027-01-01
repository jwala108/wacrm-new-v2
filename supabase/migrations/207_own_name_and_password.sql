-- ============================================================
-- 207_own_name_and_password
--   1. The account is called what its owner calls themselves: the lists of the
--      level above show the new name by itself
--   2. Who got their password from the level above is offered one of their own
--      (auth.users.raw_app_meta_data.temp_password, src/lib/admin/change-login.ts)
-- Safe to run twice.
-- ============================================================

-- 1. ----------------------------------------------------------
CREATE OR REPLACE FUNCTION account_follows_owner() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE accounts SET name = btrim(NEW.full_name) WHERE id = NEW.account_id AND owner_user_id = NEW.user_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION account_follows_owner() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER account_follows_owner AFTER UPDATE OF full_name ON profiles
  FOR EACH ROW WHEN (NEW.full_name IS DISTINCT FROM OLD.full_name AND btrim(NEW.full_name) <> '')
  EXECUTE FUNCTION account_follows_owner();

UPDATE accounts a SET name = btrim(p.full_name) FROM profiles p
WHERE p.user_id = a.owner_user_id AND p.account_id = a.id AND btrim(p.full_name) <> '' AND a.name <> btrim(p.full_name);

-- 2. ----------------------------------------------------------
-- Since migration 204 every new login and password comes from the level above.
UPDATE auth.users u SET raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}') || '{"temp_password":true}'
WHERE NOT coalesce(u.raw_app_meta_data, '{}') ? 'temp_password'
  AND (u.created_at > '2027-01-01 12:00+00'
    OR EXISTS (SELECT 1 FROM team_activity t WHERE t.action = 'password' AND t.detail->>'userId' = u.id::text AND t.actor_id <> u.id));
