-- Notifications on the phone or laptop while the CRM is closed (Web Push).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE CHECK (endpoint ~ '^https://' AND length(endpoint) <= 2000),
  p256dh     TEXT NOT NULL CHECK (length(p256dh) <= 200),
  auth       TEXT NOT NULL CHECK (length(auth) <= 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
-- Written through the app's own route, which also checks the endpoint.
REVOKE ALL ON TABLE push_subscriptions FROM anon, authenticated;
GRANT ALL ON TABLE push_subscriptions TO service_role;

-- What each person wants to be alerted about. No row = the defaults.
CREATE TABLE IF NOT EXISTS push_preferences (
  user_id       UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  handover      BOOLEAN NOT NULL DEFAULT TRUE,
  assigned      BOOLEAN NOT NULL DEFAULT TRUE,
  task_due      BOOLEAN NOT NULL DEFAULT TRUE,
  every_message BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE push_preferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS push_preferences_own ON push_preferences;
CREATE POLICY push_preferences_own ON push_preferences
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON TABLE push_preferences FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE push_preferences TO authenticated;
GRANT ALL ON TABLE push_preferences TO service_role;

-- Every notification is made in the database or by the app; this one
-- place turns each into a push, for people who switched push on.
CREATE OR REPLACE FUNCTION public.push_new_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id = NEW.user_id) THEN
    PERFORM call_app('/api/push/send?notification=' || NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.push_new_notification() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.push_new_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS push_new_notification ON notifications;
CREATE TRIGGER push_new_notification
  AFTER INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION public.push_new_notification();
