-- Landing pages: a page of our own with a form, at /p/<slug>. Whoever fills
-- it in is in Contacts at once.
--
-- * landing_pages: the pages and their words, written by admins.
-- * form_leads: also holds what was filled in on a landing page, with where
--   the visitor came from and the line they agreed to (web).
-- * add_form_lead(): takes both kinds.
-- * contacts.ctwa_clid: also holds the click of a Meta ad that led to a
--   landing page. That one is Meta's "fbc" and starts with "fb.".

CREATE TABLE IF NOT EXISTS landing_pages (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  slug          TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  name          TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  is_on         BOOLEAN NOT NULL DEFAULT FALSE,
  -- The words on the page, see LandingContent in src/lib/landing/page.ts.
  content       JSONB NOT NULL CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) < 20000),
  -- For numbers typed without a country code.
  calling_code  TEXT NOT NULL DEFAULT '91' CHECK (calling_code ~ '^[1-9][0-9]{0,2}$'),
  -- WhatsApp template for each new lead (as in drip_campaigns), or none.
  first_message JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS landing_pages_account_idx ON landing_pages (account_id, created_at);
ALTER TABLE landing_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON landing_pages FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON landing_pages TO authenticated;
GRANT ALL ON landing_pages TO service_role;
CREATE POLICY landing_pages_select ON landing_pages FOR SELECT USING (is_account_member(account_id));
CREATE POLICY landing_pages_insert ON landing_pages FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY landing_pages_update ON landing_pages FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY landing_pages_delete ON landing_pages FOR DELETE USING (is_account_member(account_id, 'admin'));

ALTER TABLE form_leads
  ADD COLUMN IF NOT EXISTS landing_page_id UUID REFERENCES landing_pages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'meta' CHECK (source IN ('meta', 'website')),
  -- {url, consent, fbc, fbp, ip, agent}
  ADD COLUMN IF NOT EXISTS web JSONB;
CREATE INDEX IF NOT EXISTS form_leads_landing_idx ON form_leads (landing_page_id) WHERE landing_page_id IS NOT NULL;

-- A click that led to a landing page comes later than the chat, so it does
-- not change where the lead first came from.
CREATE OR REPLACE FUNCTION public.lead_source_from_ad()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.lead_source IN ('whatsapp', 'instagram', 'messenger')
     AND (NEW.referral_source IS NOT NULL OR NEW.ctwa_clid NOT LIKE 'fb.%') THEN
    NEW.lead_source := 'meta';
  END IF;
  RETURN NEW;
END;
$$;

-- p_lead: id, page_id, form_id, form_name, ad_id, at, phone, phones (the
-- forms the same number is written in), name, email, company, answers. From a
-- landing page also: landing_page_id, source, click, web.
-- Null when the lead is here already. `first`: no other form from this
-- person in the last day, so a double tap is told and answered once.
CREATE OR REPLACE FUNCTION public.add_form_lead(p_account_id UUID, p_user_id UUID, p_lead JSONB, p_quiet BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_at      TIMESTAMPTZ := (p_lead->>'at')::timestamptz;
  v_phone   TEXT := coalesce(p_lead->>'phone', '');
  v_email   TEXT := nullif(p_lead->>'email', '');
  v_from    JSONB;
  v_source  TEXT := coalesce(p_lead->>'source', 'meta');
  v_page    UUID := (p_lead->>'landing_page_id')::uuid;
  v_click   TEXT := p_lead->>'click';
  v_clicked TIMESTAMPTZ;
  c         contacts;
  v_first   BOOLEAN;
  v_to      UUID;
  v_sharing BOOLEAN := EXISTS (SELECT 1 FROM lead_sharing WHERE account_id = p_account_id AND enabled);
BEGIN
  -- Two readers at once: the second waits, then finds the lead.
  PERFORM pg_advisory_xact_lock(hashtextextended('form_leads' || p_account_id, 0));
  IF EXISTS (SELECT 1 FROM form_leads WHERE account_id = p_account_id AND leadgen_id = p_lead->>'id') THEN
    RETURN NULL;
  END IF;

  IF v_phone <> '' THEN
    SELECT * INTO c FROM contacts
    WHERE account_id = p_account_id
      AND phone_normalized IN (SELECT jsonb_array_elements_text(p_lead->'phones'))
    ORDER BY phone_normalized = v_phone DESC, created_at LIMIT 1;
  ELSIF v_email IS NOT NULL THEN
    SELECT * INTO c FROM contacts
    WHERE account_id = p_account_id AND lower(email) = lower(v_email)
    ORDER BY created_at LIMIT 1;
  END IF;

  -- The same ad link opened in another browser: still the same click.
  IF regexp_replace(c.ctwa_clid, '^fb\.\d\.\d+\.', '') = regexp_replace(v_click, '^fb\.\d\.\d+\.', '') THEN
    v_click := c.ctwa_clid;
  END IF;
  v_clicked := to_timestamp(split_part(v_click, '.', 3)::bigint / 1000.0);

  v_from := CASE WHEN v_source = 'meta' THEN jsonb_strip_nulls(jsonb_build_object(
    'source_type', CASE WHEN p_lead->>'ad_id' IS NULL THEN 'form' ELSE 'ad' END,
    'source_id', p_lead->>'ad_id', 'headline', p_lead->>'form_name')) END;

  IF c.id IS NULL THEN
    INSERT INTO contacts (account_id, user_id, phone, name, email, company, lead_source,
                          referral_source, referral_received_at, ctwa_clid, ctwa_clid_at, created_at)
    VALUES (p_account_id, p_user_id, v_phone,
            coalesce(nullif(p_lead->>'name', ''), nullif(v_phone, ''), v_email), v_email,
            nullif(p_lead->>'company', ''), v_source, v_from, CASE WHEN v_from IS NOT NULL THEN v_at END,
            v_click, v_clicked, least(v_at, now()))
    RETURNING * INTO c;
  ELSE
    UPDATE contacts SET
      name = CASE WHEN coalesce(name, '') IN ('', phone) THEN coalesce(nullif(p_lead->>'name', ''), name) ELSE name END,
      email = coalesce(nullif(email, ''), v_email),
      company = coalesce(nullif(company, ''), nullif(p_lead->>'company', '')),
      -- A landing page never changes where somebody first came from.
      referral_source = CASE WHEN v_page IS NULL THEN coalesce(referral_source, v_from) ELSE referral_source END,
      referral_received_at = CASE WHEN v_page IS NULL AND referral_source IS NULL THEN v_at ELSE referral_received_at END,
      ctwa_clid = coalesce(v_click, ctwa_clid),
      ctwa_clid_at = coalesce(v_clicked, ctwa_clid_at),
      -- In the Trash, and asking again.
      deleted_at = CASE WHEN p_quiet THEN deleted_at END,
      deleted_by = CASE WHEN p_quiet THEN deleted_by END
    WHERE id = c.id RETURNING * INTO c;
  END IF;

  v_first := NOT EXISTS (SELECT 1 FROM form_leads
                         WHERE contact_id = c.id AND lead_at BETWEEN v_at - interval '1 day' AND v_at + interval '1 day');
  INSERT INTO form_leads (account_id, contact_id, leadgen_id, page_id, form_id, form_name, ad_id, answers, lead_at,
                          landing_page_id, source, web)
  VALUES (p_account_id, c.id, p_lead->>'id', p_lead->>'page_id', p_lead->>'form_id', p_lead->>'form_name',
          p_lead->>'ad_id', coalesce(p_lead->'answers', '[]'), v_at,
          v_page, v_source, p_lead->'web');

  IF v_first AND NOT p_quiet AND c.blocked_at IS NULL THEN
    IF v_sharing AND c.owner_id IS NULL THEN
      v_to := share_lead(c.id);  -- tells that person itself
    END IF;
    IF v_to IS NULL THEN
      INSERT INTO notifications (account_id, user_id, type, contact_id, title, body)
      SELECT p_account_id, p.user_id, 'lead_given', c.id, 'New lead from a form',
             concat_ws(', ', c.name, p_lead->>'form_name')
      FROM profiles p
      WHERE p.account_id = p_account_id AND p.blocked_at IS NULL
        AND CASE WHEN c.owner_id IS NULL THEN p.account_role IN ('owner', 'admin') ELSE p.user_id = c.owner_id END;
    END IF;
  END IF;

  RETURN jsonb_build_object('contact_id', c.id, 'first', v_first, 'click', v_click,
    'may_write', v_first AND NOT p_quiet AND c.phone <> '' AND c.blocked_at IS NULL AND c.opted_out_at IS NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.add_form_lead(UUID, UUID, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_form_lead(UUID, UUID, JSONB, BOOLEAN) TO service_role;
