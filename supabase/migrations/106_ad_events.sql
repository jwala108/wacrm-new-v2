-- Ad events: what each lead stage sends to Meta or Google, by where the lead
-- came from.
--
-- * contacts.ctwa_clid holds the latest ad click of every kind; its start says
--   which (click_kind()): 'fb.' website ad, 'lead:' Meta form, 'gclid:',
--   'gbraid:', 'wbraid:' and 'glead:' Google; anything else is the click ID of
--   a click-to-WhatsApp ad.
-- * ad_events: the list people pick from, with Meta's own names and theirs.
-- * lead_stages.form_event, web_event, google_event: the choice for the other
--   three kinds. Click-to-WhatsApp stays in meta_event.
-- * capi_events_log: also Google, with an automatic next try.

CREATE OR REPLACE FUNCTION public.click_kind(p_click TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN p_click IS NULL THEN NULL
    WHEN p_click LIKE 'fb.%' THEN 'web'
    WHEN p_click LIKE 'lead:%' THEN 'form'
    WHEN p_click ~ '^(gclid|gbraid|wbraid|glead):' THEN 'google'
    ELSE 'ctwa' END;
$$;

-- ---- the list of events ----
CREATE TABLE IF NOT EXISTS ad_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform   TEXT NOT NULL CHECK (platform IN ('meta', 'google')),
  -- Meta: the event name that is sent. Google: the ID of the conversion
  -- action, null until somebody types it in, and its name in label.
  name       TEXT,
  label      TEXT,
  is_on      BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ad_events_label_ok CHECK (CASE platform
    WHEN 'meta' THEN label IS NULL ELSE label IS NOT NULL AND length(btrim(label)) BETWEEN 1 AND 60 END),
  CONSTRAINT ad_events_name_ok CHECK (CASE platform
    WHEN 'meta' THEN name IS NOT NULL AND name ~ '^[A-Za-z0-9][A-Za-z0-9 _-]{0,49}$'
    ELSE name IS NULL OR name ~ '^[0-9]{1,20}$' END),
  UNIQUE (account_id, platform, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS ad_events_label_idx ON ad_events (account_id, platform, lower(btrim(label)));
ALTER TABLE ad_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ad_events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ad_events TO authenticated;
GRANT ALL ON ad_events TO service_role;
DROP POLICY IF EXISTS ad_events_select ON ad_events;
CREATE POLICY ad_events_select ON ad_events FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS ad_events_insert ON ad_events;
CREATE POLICY ad_events_insert ON ad_events FOR INSERT WITH CHECK (is_account_member(account_id, 'admin') AND NOT is_default);
DROP POLICY IF EXISTS ad_events_update ON ad_events;
CREATE POLICY ad_events_update ON ad_events FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ad_events_delete ON ad_events;
CREATE POLICY ad_events_delete ON ad_events FOR DELETE USING (is_account_member(account_id, 'admin') AND NOT is_default);

ALTER TABLE lead_stages
  ADD COLUMN IF NOT EXISTS form_event TEXT CHECK (length(form_event) BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS web_event TEXT CHECK (length(web_event) BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS google_event UUID REFERENCES ad_events(id);
CREATE INDEX IF NOT EXISTS lead_stages_google_event_idx ON lead_stages (google_event) WHERE google_event IS NOT NULL;

-- Meta matches its own names letter by letter, so those stay as they are; a
-- name of one's own changes on the stages that use it too. An event that a
-- stage uses can be neither switched off nor deleted.
CREATE OR REPLACE FUNCTION public.ad_events_rules()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.account_id, NEW.platform, NEW.is_default) IS DISTINCT FROM (OLD.account_id, OLD.platform, OLD.is_default)
       OR (OLD.is_default AND OLD.platform = 'meta' AND NEW.name IS DISTINCT FROM OLD.name) THEN
      RAISE EXCEPTION 'event_fixed' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.platform = 'meta' AND NEW.name <> OLD.name THEN
      UPDATE lead_stages SET
        form_event = CASE WHEN form_event = OLD.name THEN NEW.name ELSE form_event END,
        web_event = CASE WHEN web_event = OLD.name THEN NEW.name ELSE web_event END
      WHERE account_id = NEW.account_id AND OLD.name IN (form_event, web_event);
    END IF;
    IF NEW.is_on OR NOT OLD.is_on THEN
      RETURN NEW;
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM accounts WHERE id = OLD.account_id) THEN
    RETURN OLD;  -- the whole account goes
  END IF;
  IF EXISTS (SELECT 1 FROM lead_stages s WHERE s.account_id = OLD.account_id AND CASE OLD.platform
       WHEN 'google' THEN s.google_event = OLD.id
       ELSE OLD.name IN (s.form_event, s.web_event) OR (s.meta_event = OLD.name AND s.meta_event_enabled) END) THEN
    RAISE EXCEPTION 'event_in_use' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.ad_events_rules() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ad_events_rules ON ad_events;
CREATE TRIGGER ad_events_rules BEFORE UPDATE OR DELETE ON ad_events
  FOR EACH ROW EXECUTE FUNCTION public.ad_events_rules();

CREATE OR REPLACE FUNCTION public.seed_ad_events(p_account_id UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO ad_events (account_id, platform, label, name, is_on, is_default)
  SELECT p_account_id, x.platform, x.label, x.name, x.is_on, TRUE
  FROM (VALUES
    ('meta', NULL, 'LeadSubmitted', TRUE), ('meta', NULL, 'Lead', TRUE), ('meta', NULL, 'QualifiedLead', TRUE),
    ('meta', NULL, 'Purchase', TRUE), ('meta', NULL, 'InitiateCheckout', TRUE), ('meta', NULL, 'OrderCreated', TRUE),
    -- Rarely needed: "Add event" switches these on.
    ('meta', NULL, 'AddToCart', FALSE), ('meta', NULL, 'ViewContent', FALSE), ('meta', NULL, 'OrderShipped', FALSE),
    ('meta', NULL, 'OrderDelivered', FALSE), ('meta', NULL, 'OrderCanceled', FALSE), ('meta', NULL, 'OrderReturned', FALSE),
    ('meta', NULL, 'CartAbandoned', FALSE), ('meta', NULL, 'RatingProvided', FALSE), ('meta', NULL, 'ReviewProvided', FALSE),
    ('google', 'Qualified lead', NULL, TRUE), ('google', 'Converted lead', NULL, TRUE)
  ) x (platform, label, name, is_on)
  WHERE NOT EXISTS (SELECT 1 FROM ad_events e WHERE e.account_id = p_account_id);
$$;
REVOKE ALL ON FUNCTION public.seed_ad_events(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_ad_events(UUID) TO service_role;
SELECT seed_ad_events(id) FROM accounts;

-- A stage from a template or a new account starts with the usual choice for
-- the other kinds as well.
CREATE OR REPLACE FUNCTION public.lead_stages_first_events()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM seed_ad_events(NEW.account_id);
  IF NEW.form_event IS NULL AND NEW.web_event IS NULL AND NEW.google_event IS NULL AND NEW.meta_event_enabled THEN
    NEW.form_event := coalesce(NEW.meta_event, CASE WHEN NEW.is_default THEN 'LeadSubmitted' END);
    NEW.web_event := coalesce(NEW.meta_event, CASE WHEN NEW.is_default THEN 'Lead' END);
    NEW.google_event := (SELECT id FROM ad_events WHERE account_id = NEW.account_id AND platform = 'google' AND is_default
      AND label = CASE NEW.meta_event WHEN 'QualifiedLead' THEN 'Qualified lead' WHEN 'Purchase' THEN 'Converted lead' END);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.lead_stages_first_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS lead_stages_first_events ON lead_stages;
CREATE TRIGGER lead_stages_first_events BEFORE INSERT ON lead_stages
  FOR EACH ROW EXECUTE FUNCTION public.lead_stages_first_events();

-- The stages there are now: website ads keep what they send today.
UPDATE lead_stages s SET
  form_event = coalesce(s.meta_event, CASE WHEN s.is_default THEN 'LeadSubmitted' END),
  web_event = coalesce(s.meta_event, CASE WHEN s.is_default THEN 'Lead' END),
  google_event = (SELECT e.id FROM ad_events e WHERE e.account_id = s.account_id AND e.platform = 'google' AND e.is_default
    AND e.label = CASE s.meta_event WHEN 'QualifiedLead' THEN 'Qualified lead' WHEN 'Purchase' THEN 'Converted lead' END)
WHERE s.meta_event_enabled AND s.form_event IS NULL AND s.web_event IS NULL AND s.google_event IS NULL;

-- ---- the log ----
ALTER TABLE capi_events_log
  ADD COLUMN IF NOT EXISTS platform TEXT GENERATED ALWAYS AS
    (CASE click_kind(ctwa_clid) WHEN 'google' THEN 'google' ELSE 'meta' END) STORED,
  -- When the CRM tries (or asks Google) by itself; null: not by itself.
  ADD COLUMN IF NOT EXISTS next_try_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS google_action TEXT,
  -- Google answers later whether it could use the event.
  ADD COLUMN IF NOT EXISTS google_request_id TEXT;
ALTER TABLE capi_events_log DROP CONSTRAINT IF EXISTS capi_events_log_status_check;
ALTER TABLE capi_events_log ADD CONSTRAINT capi_events_log_status_check
  CHECK (status IN ('pending', 'waiting', 'sent', 'failed', 'skipped_no_clid'));
CREATE INDEX IF NOT EXISTS capi_events_due_idx ON capi_events_log (next_try_at) WHERE next_try_at IS NOT NULL;

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS capi_last_platform TEXT;
CREATE OR REPLACE FUNCTION public.capi_events_sync_contact()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Only the newest row for the contact decides its status; a retry of an
  -- older row updates it only if that row is still the newest.
  IF NOT EXISTS (SELECT 1 FROM capi_events_log l
                 WHERE l.contact_id = NEW.contact_id AND l.id <> NEW.id AND l.created_at > NEW.created_at) THEN
    UPDATE contacts
    SET capi_last_event = NEW.event_name, capi_last_status = NEW.status,
        capi_last_at = NEW.updated_at, capi_last_platform = NEW.platform
    WHERE id = NEW.contact_id;
  END IF;
  RETURN NEW;
END;
$$;
UPDATE contacts SET capi_last_platform = 'meta' WHERE capi_last_status IS NOT NULL AND capi_last_platform IS NULL;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_ad_alert_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_ad_alert_check
  CHECK (ad_alert IN ('rejected', 'rule', 'rule_off', 'event_failed'));

-- ---- the click of a form ----
ALTER TABLE form_leads DROP CONSTRAINT IF EXISTS form_leads_source_check;
ALTER TABLE form_leads ADD CONSTRAINT form_leads_source_check CHECK (source IN ('meta', 'website', 'google'));

-- web.google is the Google click of a landing page or of Google's own form.
CREATE OR REPLACE FUNCTION public.form_lead_click(p form_leads)
RETURNS TEXT LANGUAGE sql IMMUTABLE
AS $$
  SELECT coalesce(p.web->>'google',
    CASE WHEN p.source = 'meta' AND p.landing_page_id IS NULL AND p.web IS NULL THEN 'lead:' || p.leadgen_id
         WHEN p.source = 'google' AND p.landing_page_id IS NULL THEN 'glead:' || p.leadgen_id END);
$$;
CREATE OR REPLACE FUNCTION public.form_leads_keep_click()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE contacts SET ctwa_clid = form_lead_click(NEW), ctwa_clid_at = NEW.lead_at
  WHERE id = NEW.contact_id AND form_lead_click(NEW) IS NOT NULL
    AND (ctwa_clid IS NULL OR ctwa_clid_at IS NULL OR ctwa_clid_at < NEW.lead_at);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.form_leads_keep_click() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS form_leads_keep_click ON form_leads;
CREATE TRIGGER form_leads_keep_click AFTER INSERT ON form_leads
  FOR EACH ROW EXECUTE FUNCTION public.form_leads_keep_click();

-- ---- where a lead came from ----
ALTER TABLE contacts
  -- Somebody chose the source by hand.
  ADD COLUMN IF NOT EXISTS source_set_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_set_at TIMESTAMPTZ,
  -- "Maybe a Meta ad": {source_id, headline} of the ad it looks like.
  ADD COLUMN IF NOT EXISTS source_hint JSONB CHECK (jsonb_typeof(source_hint) = 'object');
CREATE INDEX IF NOT EXISTS contacts_source_hint_idx ON contacts (account_id) WHERE source_hint IS NOT NULL;

-- A click on a landing page comes later than the chat, so it does not change
-- where the lead first came from. Nor does anything after a person's choice.
CREATE OR REPLACE FUNCTION public.lead_source_from_ad()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL AND NEW.lead_source IS DISTINCT FROM OLD.lead_source THEN
    NEW.source_set_by := auth.uid();
    NEW.source_set_at := now();
    NEW.source_hint := NULL;
  ELSIF NEW.source_set_at IS NULL AND NEW.lead_source IN ('whatsapp', 'instagram', 'messenger')
     AND (NEW.referral_source IS NOT NULL OR click_kind(NEW.ctwa_clid) = 'ctwa') THEN
    NEW.lead_source := 'meta';
    NEW.source_hint := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS lead_source_from_ad ON contacts;
CREATE TRIGGER lead_source_from_ad BEFORE INSERT OR UPDATE OF referral_source, ctwa_clid, lead_source ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.lead_source_from_ad();

-- Leads of Meta forms that are here already: from now on their stages count.
UPDATE contacts c SET ctwa_clid = f.click, ctwa_clid_at = f.lead_at
FROM (SELECT DISTINCT ON (l.contact_id) l.contact_id, form_lead_click(l) AS click, l.lead_at
      FROM form_leads l WHERE form_lead_click(l) IS NOT NULL
      ORDER BY l.contact_id, l.lead_at DESC) f
WHERE c.id = f.contact_id AND (c.ctwa_clid IS NULL OR c.ctwa_clid_at < f.lead_at);

-- ---- each ad click, for the card in the chat ----
CREATE TABLE IF NOT EXISTS ad_clicks (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- WhatsApp's ID of the message that came with the click.
  message_id TEXT NOT NULL,
  clicked_at TIMESTAMPTZ NOT NULL,
  -- As in contacts.referral_source, with the ad's welcome message.
  referral   JSONB NOT NULL CHECK (jsonb_typeof(referral) = 'object' AND octet_length(referral::text) <= 16384),
  first_text TEXT,
  -- Our copy: Meta's own link to the picture stops working after some days.
  picture    TEXT,
  picture_tries INTEGER NOT NULL DEFAULT 0,
  UNIQUE (contact_id, message_id)
);
CREATE INDEX IF NOT EXISTS ad_clicks_contact_idx ON ad_clicks (contact_id, clicked_at);
CREATE INDEX IF NOT EXISTS ad_clicks_text_idx ON ad_clicks (account_id, lower(btrim(first_text)));
CREATE INDEX IF NOT EXISTS ad_clicks_no_picture_idx ON ad_clicks (clicked_at) WHERE picture IS NULL AND picture_tries < 5;
ALTER TABLE ad_clicks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ad_clicks FROM anon, authenticated;
GRANT SELECT ON ad_clicks TO authenticated;
GRANT ALL ON ad_clicks TO service_role;
DROP POLICY IF EXISTS ad_clicks_select ON ad_clicks;
CREATE POLICY ad_clicks_select ON ad_clicks FOR SELECT
  USING (is_account_member(account_id) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id));

-- The ads the CRM knew before: shown at the customer's first message after it.
INSERT INTO ad_clicks (account_id, contact_id, message_id, clicked_at, referral, first_text)
SELECT c.account_id, c.id, m.message_id, coalesce(c.referral_received_at, m.created_at), c.referral_source, left(m.content_text, 500)
FROM contacts c
JOIN LATERAL (
  SELECT x.message_id, x.content_text, x.created_at FROM messages x JOIN conversations v ON v.id = x.conversation_id
  WHERE v.contact_id = c.id AND x.sender_type = 'customer' AND x.message_id IS NOT NULL
    AND x.created_at >= coalesce(c.referral_received_at, '-infinity') - interval '1 minute'
  ORDER BY x.created_at LIMIT 1) m ON TRUE
WHERE c.referral_source->>'source_type' = 'ad' AND click_kind(c.ctwa_clid) = 'ctwa'
ON CONFLICT DO NOTHING;

-- Meta sometimes sends no ad details. A first message that is word for word
-- the ready question of an ad (two other leads sent it) gives such a lead away.
CREATE OR REPLACE FUNCTION public.mark_maybe_ad(p_contact_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_text    TEXT;
  v_hint    JSONB;
BEGIN
  SELECT c.account_id, lower(btrim(m.content_text)) INTO v_account, v_text
  FROM contacts c JOIN conversations v ON v.contact_id = c.id JOIN messages m ON m.conversation_id = v.id
  WHERE c.id = p_contact_id AND c.lead_source = 'whatsapp' AND c.source_set_at IS NULL AND c.source_hint IS NULL
    AND c.referral_source IS NULL AND c.ctwa_clid IS NULL
  ORDER BY m.created_at LIMIT 1;
  -- "Hi" says nothing.
  IF v_text IS NULL OR length(v_text) < 12 THEN
    RETURN FALSE;
  END IF;
  SELECT jsonb_strip_nulls(jsonb_build_object(
      'source_id', (array_agg(k.referral->>'source_id' ORDER BY k.clicked_at DESC))[1],
      'headline', (array_agg(k.referral->>'headline' ORDER BY k.clicked_at DESC))[1])) INTO v_hint
  FROM ad_clicks k
  WHERE k.account_id = v_account AND lower(btrim(k.first_text)) = v_text AND k.contact_id <> p_contact_id
  HAVING count(DISTINCT k.contact_id) >= 2;
  IF v_hint IS NULL THEN
    RETURN FALSE;
  END IF;
  UPDATE contacts SET source_hint = v_hint WHERE id = p_contact_id;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_maybe_ad(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_maybe_ad(UUID) TO service_role;
SELECT mark_maybe_ad(id) FROM contacts WHERE lead_source = 'whatsapp' AND created_at > now() - interval '30 days';

-- ---- the timer ----
CREATE OR REPLACE FUNCTION public.run_ad_events()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM capi_events_log WHERE next_try_at <= now())
     OR EXISTS (SELECT 1 FROM capi_events_log WHERE status = 'pending' AND updated_at < now() - interval '5 minutes')
     OR EXISTS (SELECT 1 FROM ad_clicks WHERE picture IS NULL AND picture_tries < 5) THEN
    PERFORM call_app('/api/capi/cron');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.run_ad_events() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('wacrm-ad-events', '*/5 * * * *', 'SELECT public.run_ad_events()');
