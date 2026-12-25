-- Google Ads: the connection, the WhatsApp link for its ads, and its leads.
-- Only the server reads these tables: they hold a key and clicks.

CREATE TABLE IF NOT EXISTS google_ads_config (
  account_id        UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- Digits only.
  customer_id       TEXT CHECK (customer_id ~ '^[0-9]{10}$'),
  -- The manager account, when the service account was added there.
  login_customer_id TEXT CHECK (login_customer_id ~ '^[0-9]{10}$'),
  service_email     TEXT,
  service_key       TEXT,  -- encrypted
  connected_at      TIMESTAMPTZ,
  -- /w/<link_slug>: saves the click, then opens WhatsApp.
  link_slug         TEXT UNIQUE CHECK (link_slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  link_phone        TEXT CHECK (link_phone ~ '^[0-9]{6,15}$'),
  link_text         TEXT CHECK (length(link_text) <= 200),
  -- What Google sends along with a lead of its own form.
  leads_key         TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '') UNIQUE
);
ALTER TABLE google_ads_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON google_ads_config FROM anon, authenticated;
GRANT ALL ON google_ads_config TO service_role;

CREATE TABLE IF NOT EXISTS link_clicks (
  -- Stands in the message that the visitor sends.
  code       TEXT NOT NULL CHECK (code ~ '^[A-Z0-9]{6}$'),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  click      TEXT NOT NULL CHECK (length(click) <= 512),
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  PRIMARY KEY (account_id, code)
);
CREATE INDEX IF NOT EXISTS link_clicks_contact_idx ON link_clicks (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS link_clicks_time_idx ON link_clicks (clicked_at);
ALTER TABLE link_clicks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON link_clicks FROM anon, authenticated;
GRANT ALL ON link_clicks TO service_role;

-- A message with a code came in: gives the contact its click. Somebody new is
-- a Google lead; somebody the CRM knew keeps where they first came from.
CREATE OR REPLACE FUNCTION public.use_link_click(p_contact_id UUID, p_code TEXT, p_new BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  k link_clicks;
BEGIN
  UPDATE link_clicks l SET contact_id = c.id FROM contacts c
  WHERE c.id = p_contact_id AND l.account_id = c.account_id AND l.code = upper(p_code)
    AND l.contact_id IS NULL AND l.clicked_at > now() - interval '7 days'
  RETURNING l.* INTO k;
  IF k.code IS NULL THEN
    RETURN FALSE;
  END IF;
  UPDATE contacts SET ctwa_clid = k.click, ctwa_clid_at = k.clicked_at,
    lead_source = CASE WHEN p_new AND lead_source = 'whatsapp' THEN 'google' ELSE lead_source END
  WHERE id = p_contact_id;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.use_link_click(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_link_click(UUID, TEXT, BOOLEAN) TO service_role;

-- Clicks that never became a message are of no use after a week.
SELECT cron.schedule('wacrm-link-clicks', '40 20 * * *',
  $$DELETE FROM public.link_clicks WHERE contact_id IS NULL AND clicked_at < now() - interval '7 days'$$);
