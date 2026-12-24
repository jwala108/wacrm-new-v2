-- Ads can be switched on and off and get another budget from the CRM, by
-- the owner and admins. Meta stays the only place where that is kept: here
-- is which ad account, how far anybody may go, and who was told what.
--
-- * ad_settings: written by the server only. `can_change` starts off, so
--   nothing in Meta can be changed before somebody allows it.
-- * notifications.ad_alert: which news about an ad a `needs_you` row is.
-- * wacrm-ads: looks after the ads once an hour.

CREATE TABLE IF NOT EXISTS ad_settings (
  account_id    UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  ad_account_id TEXT CHECK (ad_account_id ~ '^\d+$'),
  can_change    BOOLEAN NOT NULL DEFAULT FALSE,
  daily_limit   NUMERIC NOT NULL DEFAULT 2000 CHECK (daily_limit > 0),
  -- Ads Meta rejected and the team was told about.
  told          TEXT[] NOT NULL DEFAULT '{}',
  checked_at    TIMESTAMPTZ
);
ALTER TABLE ad_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ad_settings FROM anon, authenticated;
GRANT SELECT ON ad_settings TO authenticated;
GRANT ALL ON ad_settings TO service_role;
CREATE POLICY ad_settings_select ON ad_settings FOR SELECT USING (is_account_member(account_id));

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS ad_alert TEXT
  CHECK (ad_alert IN ('rejected', 'rule', 'rule_off'));

CREATE OR REPLACE FUNCTION public.run_ads()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM ad_settings s JOIN accounts a ON a.id = s.account_id
             WHERE s.ad_account_id IS NOT NULL AND a.disabled_at IS NULL) THEN
    PERFORM call_app('/api/ads/cron');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.run_ads() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('wacrm-ads', '7 * * * *', 'SELECT public.run_ads()');
