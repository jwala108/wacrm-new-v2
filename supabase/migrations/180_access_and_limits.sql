-- ============================================================
-- 180_access_and_limits
--   1. Side records of a lead are visible only to those who may see the lead
--   2. Secret columns are for the server only
--   3. Request limits counted in the database, shared by every server process
-- ============================================================

-- 1. The contacts policy already knows who may see a lead. Whoever sees every
--    lead also keeps the records of deleted ones.
ALTER POLICY lead_stage_history_select ON lead_stage_history USING (
  is_account_member(account_id) AND ((NOT (SELECT sees_only_own_leads()))
    OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)));
ALTER POLICY capi_events_log_select ON capi_events_log USING (
  is_account_member(account_id) AND ((NOT (SELECT sees_only_own_leads()))
    OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)));
ALTER POLICY ai_stage_suggestions_select ON ai_stage_suggestions USING (
  is_account_member(account_id) AND ((NOT (SELECT sees_only_own_leads()))
    OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)));
ALTER POLICY flow_runs_select ON flow_runs USING (
  is_account_member(account_id) AND ((NOT (SELECT sees_only_own_leads()))
    OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)));
ALTER POLICY automation_logs_select ON automation_logs USING (
  is_account_member(account_id) AND ((NOT (SELECT sees_only_own_leads()))
    OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)));

-- 2. A new column on these tables is unreadable from the browser until it is
--    granted, so a new secret is safe by default.
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS has_verify_token BOOLEAN GENERATED ALWAYS AS (verify_token IS NOT NULL) STORED;

DO $$
DECLARE
  t TEXT;
  cols TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['whatsapp_config', 'ai_configs', 'api_keys', 'webhook_endpoints', 'account_invitations'] LOOP
    SELECT string_agg(quote_ident(column_name), ', ') INTO cols
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = t
      AND column_name NOT IN ('access_token', 'verify_token', 'app_secret_binding',
                              'api_key', 'embeddings_api_key', 'key_hash', 'secret', 'token_hash');
    EXECUTE format('REVOKE SELECT ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT (%s) ON %I TO authenticated', cols, t);
  END LOOP;
END $$;

-- 3. Losing these counts in a crash only opens a fresh window.
CREATE UNLOGGED TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rate_limits FROM anon, authenticated;

CREATE OR REPLACE FUNCTION hit_rate_limit(p_key TEXT, p_window_ms INTEGER)
RETURNS TABLE (hits INTEGER, reset_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF random() < 0.01 THEN
    DELETE FROM rate_limits r WHERE r.reset_at < now();
  END IF;
  RETURN QUERY
  INSERT INTO rate_limits AS r (key, count, reset_at)
  VALUES (p_key, 1, now() + make_interval(secs => p_window_ms / 1000.0))
  ON CONFLICT (key) DO UPDATE SET
    count    = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.count + 1 END,
    reset_at = CASE WHEN r.reset_at <= now() THEN excluded.reset_at ELSE r.reset_at END
  RETURNING r.count, r.reset_at;
END $$;
REVOKE ALL ON FUNCTION hit_rate_limit(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hit_rate_limit(TEXT, INTEGER) TO service_role;
