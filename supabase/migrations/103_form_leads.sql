-- Leads from Meta lead forms (the form that opens inside Facebook or
-- Instagram) come into Contacts by themselves.
--
-- * meta_pages: the Facebook Pages the CRM reads. Written by the server
--   only. A Page belongs to one account. No token is kept here: the Page's
--   own token is asked for with the account's Meta token when needed.
-- * form_leads: one row per filled-in form, with the answers. Meta's lead id
--   is unique, so reading the same lead twice changes nothing.
-- * add_form_lead(): the lead and its contact in one step.
-- * wacrm-form-leads: reads new leads every 5 minutes.

CREATE TABLE IF NOT EXISTS meta_pages (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  page_id       TEXT NOT NULL UNIQUE CHECK (page_id ~ '^\d+$'),
  name          TEXT NOT NULL,
  leads_on      BOOLEAN NOT NULL DEFAULT FALSE,
  -- Leads from before this moment come in quietly.
  leads_since   TIMESTAMPTZ,
  leads_read_at TIMESTAMPTZ,
  -- Why reading leads failed last time, in Meta's words.
  leads_problem TEXT,
  -- WhatsApp template for each new lead (as in drip_campaigns), or none.
  first_message JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meta_pages_account_idx ON meta_pages (account_id);
ALTER TABLE meta_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON meta_pages FROM anon, authenticated;
GRANT SELECT ON meta_pages TO authenticated;
GRANT ALL ON meta_pages TO service_role;
CREATE POLICY meta_pages_select ON meta_pages FOR SELECT USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS form_leads (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  leadgen_id TEXT NOT NULL,
  page_id    TEXT NOT NULL,
  form_id    TEXT NOT NULL,
  form_name  TEXT,
  ad_id      TEXT,
  -- [{"name": question, "value": answer}], in the order of the form.
  answers    JSONB NOT NULL DEFAULT '[]',
  lead_at    TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, leadgen_id)
);
CREATE INDEX IF NOT EXISTS form_leads_contact_idx ON form_leads (contact_id, lead_at DESC);
ALTER TABLE form_leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON form_leads FROM anon, authenticated;
GRANT SELECT ON form_leads TO authenticated;
GRANT ALL ON form_leads TO service_role;
-- Whoever may see the contact may see its answers.
CREATE POLICY form_leads_select ON form_leads FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = form_leads.contact_id));

-- p_lead: id, page_id, form_id, form_name, ad_id, at, phone, phones (the
-- forms the same number is written in), name, email, company, answers.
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

  v_from := jsonb_strip_nulls(jsonb_build_object(
    'source_type', CASE WHEN p_lead->>'ad_id' IS NULL THEN 'form' ELSE 'ad' END,
    'source_id', p_lead->>'ad_id', 'headline', p_lead->>'form_name'));

  IF c.id IS NULL THEN
    INSERT INTO contacts (account_id, user_id, phone, name, email, company, lead_source,
                          referral_source, referral_received_at, created_at)
    VALUES (p_account_id, p_user_id, v_phone,
            coalesce(nullif(p_lead->>'name', ''), nullif(v_phone, ''), v_email), v_email,
            nullif(p_lead->>'company', ''), 'meta', v_from, v_at, least(v_at, now()))
    RETURNING * INTO c;
  ELSE
    UPDATE contacts SET
      name = CASE WHEN coalesce(name, '') IN ('', phone) THEN coalesce(nullif(p_lead->>'name', ''), name) ELSE name END,
      email = coalesce(nullif(email, ''), v_email),
      company = coalesce(nullif(company, ''), nullif(p_lead->>'company', '')),
      referral_source = coalesce(referral_source, v_from),
      referral_received_at = CASE WHEN referral_source IS NULL THEN v_at ELSE referral_received_at END,
      -- In the Trash, and asking again.
      deleted_at = CASE WHEN p_quiet THEN deleted_at END,
      deleted_by = CASE WHEN p_quiet THEN deleted_by END
    WHERE id = c.id RETURNING * INTO c;
  END IF;

  v_first := NOT EXISTS (SELECT 1 FROM form_leads
                         WHERE contact_id = c.id AND lead_at BETWEEN v_at - interval '1 day' AND v_at + interval '1 day');
  INSERT INTO form_leads (account_id, contact_id, leadgen_id, page_id, form_id, form_name, ad_id, answers, lead_at)
  VALUES (p_account_id, c.id, p_lead->>'id', p_lead->>'page_id', p_lead->>'form_id', p_lead->>'form_name',
          p_lead->>'ad_id', coalesce(p_lead->'answers', '[]'), v_at);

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

  RETURN jsonb_build_object('contact_id', c.id, 'first', v_first,
    'may_write', v_first AND NOT p_quiet AND c.phone <> '' AND c.blocked_at IS NULL AND c.opted_out_at IS NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.add_form_lead(UUID, UUID, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_form_lead(UUID, UUID, JSONB, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.run_form_leads()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM meta_pages p JOIN accounts a ON a.id = p.account_id
             WHERE p.leads_on AND a.disabled_at IS NULL) THEN
    PERFORM call_app('/api/meta-pages/cron');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.run_form_leads() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('wacrm-form-leads', '*/5 * * * *', 'SELECT public.run_form_leads()');
