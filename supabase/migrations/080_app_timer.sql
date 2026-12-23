-- The database keeps time for the app.
--
-- Hosting plans without a frequent scheduler never call the cron
-- endpoints, so waits, reminders and scheduled broadcasts stood still.
-- pg_cron looks every minute whether something is due (migration 088)
-- and only then calls the app through pg_net.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- One row. app_url stays NULL until the operator sets it:
--   UPDATE app_runtime SET app_url = 'https://crm.example.com';
CREATE TABLE IF NOT EXISTS app_runtime (
  id                BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  app_url           TEXT CHECK (app_url IS NULL OR app_url ~ '^https?://[^/]+$'),
  cron_secret       TEXT NOT NULL DEFAULT
    replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  -- Web Push key pair, made by the app on first use. The private half is
  -- encrypted with ENCRYPTION_KEY.
  vapid_public_key  TEXT,
  vapid_private_key TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO app_runtime (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

ALTER TABLE app_runtime ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_runtime FROM anon, authenticated;
GRANT ALL ON TABLE app_runtime TO service_role;

-- Ask the app to do a job. Never fails the caller's transaction.
CREATE OR REPLACE FUNCTION public.call_app(p_path TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url    TEXT;
  v_secret TEXT;
BEGIN
  SELECT app_url, cron_secret INTO v_url, v_secret FROM app_runtime;
  IF v_url IS NULL THEN
    RETURN;
  END IF;
  PERFORM net.http_get(
    url := v_url || p_path,
    headers := jsonb_build_object('x-cron-secret', v_secret),
    timeout_milliseconds := 60000
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'call_app(%) failed: %', p_path, SQLERRM;
END;
$$;

ALTER FUNCTION public.call_app(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.call_app(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_app(TEXT) TO service_role;
