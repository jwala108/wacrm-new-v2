-- Tell the owner and admins when WhatsApp stops, and when it works again.
--
-- * whatsapp_config.health_*: what the last look saw and since when, and
--   what people were told. Written by the server only (see 067).
-- * whatsapp_config.last_webhook_at: when Meta last delivered something,
--   to the minute.
-- * notifications.whatsapp_alert: why it stopped, or 'back'. The row is a
--   `needs_you` one, like ad_alert.
-- * wacrm-whatsapp-health: looks every 5 minutes. Its route is outside
--   /api/whatsapp/, where the middleware asks for a signed-in person.

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS last_webhook_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS health_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS health_seen       TEXT,
  ADD COLUMN IF NOT EXISTS health_seen_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS health_told       TEXT,
  ADD COLUMN IF NOT EXISTS health_told_at    TIMESTAMPTZ,
  -- Meta's own words about it.
  ADD COLUMN IF NOT EXISTS health_detail     TEXT;

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS whatsapp_alert TEXT
  CHECK (whatsapp_alert IN ('token', 'access', 'payment', 'blocked', 'unsubscribed', 'silent', 'unreachable', 'back'));

ALTER TABLE push_preferences ADD COLUMN IF NOT EXISTS whatsapp BOOLEAN NOT NULL DEFAULT TRUE;

-- Meta reports on every message it takes within seconds. One sent 15
-- minutes ago and nothing delivered since: its reports, and so the
-- customers' messages, do not reach us. No messages sent says nothing.
CREATE OR REPLACE FUNCTION public.whatsapp_silent(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM whatsapp_config w
    JOIN conversations v ON v.account_id = w.account_id
      AND v.last_outbound_at > w.last_webhook_at + INTERVAL '2 minutes'
    JOIN messages m ON m.conversation_id = v.id
      AND m.sender_type <> 'customer' AND m.message_id LIKE 'wamid.%'
      AND m.created_at > w.last_webhook_at + INTERVAL '2 minutes'
      AND m.created_at < now() - INTERVAL '15 minutes'
    WHERE w.account_id = p_account_id
  );
$$;
REVOKE ALL ON FUNCTION public.whatsapp_silent(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_silent(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.run_whatsapp_health()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM whatsapp_config w JOIN accounts a ON a.id = w.account_id
             WHERE a.disabled_at IS NULL AND (w.status = 'connected' OR w.health_told IS NOT NULL)) THEN
    PERFORM call_app('/api/whatsapp-health/cron');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.run_whatsapp_health() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('wacrm-whatsapp-health', '*/5 * * * *', 'SELECT public.run_whatsapp_health()');
