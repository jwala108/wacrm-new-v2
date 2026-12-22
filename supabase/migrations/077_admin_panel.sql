-- ============================================================
-- 077_admin_panel
--
--   1. accounts.disabled_at (block a client account; only the
--      service role may change it)
--   2. whatsapp_config.meta_app_id (per-account Meta App)
--   3. platform_admins (who may use /admin)
--   4. account_meta_app_secrets (service-only, encrypted App Secret)
--   5. admin_access_log (each time an admin opens a client CRM)
--   6. is_account_member() refuses disabled accounts
--   7. current_account_blocked() for the app to show "blocked"
-- ============================================================

-- ------------------------------------------------------------
-- 1. ACCOUNTS.DISABLED_AT
--
-- Added BEFORE is_account_member below because LANGUAGE sql
-- functions resolve column references at CREATE time.
-- ------------------------------------------------------------
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;

-- Only the service role (the /admin block route) may set or clear
-- disabled_at. accounts_update RLS lets account admins update every
-- column, so without this an admin could block their own account
-- (or a teammate admin could block the owner). Same body as 047
-- plus the disabled_at check.
CREATE OR REPLACE FUNCTION public.enforce_account_identity_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
      OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.disabled_at IS DISTINCT FROM OLD.disabled_at)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'owner_user_id, id, created_at and disabled_at cannot be changed directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_account_identity_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_account_identity_columns ON public.accounts;
CREATE TRIGGER enforce_account_identity_columns
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_account_identity_columns();

-- ------------------------------------------------------------
-- 2. WHATSAPP_CONFIG.META_APP_ID
-- ------------------------------------------------------------
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS meta_app_id TEXT;

ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_meta_app_id_format;
ALTER TABLE whatsapp_config ADD CONSTRAINT whatsapp_config_meta_app_id_format
  CHECK (meta_app_id IS NULL OR meta_app_id ~ '^[0-9]{5,32}$');

-- ------------------------------------------------------------
-- 3. PLATFORM_ADMINS
--
-- Rows are inserted by hand (see the end of this file). Users can
-- only see their own row, so the app can ask "am I an admin?".
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_admins (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_admins_select_own ON platform_admins;
CREATE POLICY platform_admins_select_own ON platform_admins
  FOR SELECT USING (user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON platform_admins FROM anon, authenticated;

-- ------------------------------------------------------------
-- 4. ACCOUNT_META_APP_SECRETS
--
-- Service-role only: RLS on, no policies. Kept off whatsapp_config
-- because the settings page reads that table with select('*') from
-- the browser. meta_app_secret holds encrypt() output, never plain.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS account_meta_app_secrets (
  account_id      UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  meta_app_secret TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE account_meta_app_secrets ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON account_meta_app_secrets FROM anon, authenticated;
REVOKE SELECT ON account_meta_app_secrets FROM anon, authenticated;

-- ------------------------------------------------------------
-- 5. ADMIN_ACCESS_LOG
--
-- Written by the service role when a platform admin opens a client's
-- CRM. The client's admins can read their own account's log.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_access_log (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  admin_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_access_log_account_created
  ON admin_access_log(account_id, created_at DESC);

ALTER TABLE admin_access_log ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON admin_access_log FROM anon, authenticated;

-- ------------------------------------------------------------
-- 6. MEMBERSHIP HELPER REFUSES DISABLED ACCOUNTS
--
-- Same signature, defaults and grants as 017; the only change is the
-- disabled_at check, which shuts every RLS policy built on it.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND a.disabled_at IS NULL
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

ALTER FUNCTION is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role;

-- admin_access_log read policy (client admins see their own log).
DROP POLICY IF EXISTS admin_access_log_select ON admin_access_log;
CREATE POLICY admin_access_log_select ON admin_access_log
  FOR SELECT USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 7. CURRENT_ACCOUNT_BLOCKED
--
-- True when the caller's profile account is disabled. A blocked user
-- can still read their own profile (profiles_select allows
-- auth.uid() = user_id), so the app calls this to show the notice.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_account_blocked()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid()
      AND a.disabled_at IS NOT NULL
  );
$$;

ALTER FUNCTION public.current_account_blocked() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_account_blocked() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_account_blocked() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_account_blocked() TO service_role;

-- ------------------------------------------------------------
-- ONE-TIME SETUP (run by hand, not part of the migration)
--
-- Make yourself a platform admin:
--
--   insert into platform_admins (user_id) select id from auth.users where email = '<your login email>';
-- ------------------------------------------------------------
