-- Landing pages, second part: pictures, who gets the lead, a start and an end,
-- visitors, two versions against each other, and a domain of one's own.

ALTER TABLE landing_pages
  ADD COLUMN IF NOT EXISTS lead_stage_id UUID REFERENCES lead_stages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS tag_ids UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(tag_ids) <= 20),
  ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ,
  -- Set while version B (content.b) runs against the page. A new test has a
  -- new ID, so the numbers of the last one stay out.
  ADD COLUMN IF NOT EXISTS test_id UUID,
  ADD CONSTRAINT landing_pages_dates_ok CHECK (ends_at > starts_at);
CREATE INDEX IF NOT EXISTS landing_pages_stage_idx ON landing_pages (lead_stage_id) WHERE lead_stage_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS landing_pages_owner_idx ON landing_pages (owner_id) WHERE owner_id IS NOT NULL;

-- ---- pictures: public, because the page is ----
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('landing-media', 'landing-media', TRUE, 5242880, ARRAY['image/png', 'image/jpeg'])
ON CONFLICT (id) DO NOTHING;
CREATE POLICY "Admins can upload landing pictures" ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'landing-media' AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin') AND p.blocked_at IS NULL
      AND 'account-' || p.account_id::text = (storage.foldername(name))[1]));

-- ---- what the page does with a lead ----
CREATE OR REPLACE FUNCTION public.form_leads_page_settings()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  p landing_pages;
BEGIN
  SELECT * INTO p FROM landing_pages WHERE id = NEW.landing_page_id AND account_id = NEW.account_id;

  -- Somebody else's lead stays theirs. A person who is away or gone gets
  -- none: then the usual sharing decides.
  IF EXISTS (SELECT 1 FROM contacts WHERE id = NEW.contact_id AND owner_id IS NULL)
     AND EXISTS (SELECT 1 FROM profiles m WHERE m.user_id = p.owner_id AND m.account_id = NEW.account_id
                   AND m.account_role <> 'viewer' AND m.blocked_at IS NULL)
     AND lead_person(lead_rules(NEW.account_id), p.owner_id, 'agent')->>'st' IS DISTINCT FROM 'leave' THEN
    PERFORM move_lead(NEW.contact_id, p.owner_id, 'given', p.name, NULL, FALSE);
  END IF;

  -- Never back: a customer who fills in a form is still a customer.
  UPDATE contacts c SET lead_stage_id = s.id
  FROM lead_stages s
  WHERE c.id = NEW.contact_id AND s.id = p.lead_stage_id AND s.account_id = NEW.account_id
    AND coalesce((SELECT o.position FROM lead_stages o WHERE o.id = c.lead_stage_id), -1) < s.position;

  INSERT INTO contact_custom_values (contact_id, custom_field_id, value)
  SELECT DISTINCT ON (f.id) NEW.contact_id, f.id, a->>'value'
  FROM jsonb_array_elements(NEW.answers) a JOIN custom_fields f ON f.id::text = a->>'field'
  WHERE f.account_id = NEW.account_id
  ON CONFLICT (contact_id, custom_field_id) DO UPDATE SET value = excluded.value;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.form_leads_page_settings() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER form_leads_page_settings AFTER INSERT ON form_leads
  FOR EACH ROW WHEN (NEW.landing_page_id IS NOT NULL) EXECUTE FUNCTION public.form_leads_page_settings();

-- add_form_lead() shares and tells after the trigger above gave the lead to
-- somebody, so it must look again.
DO $$
DECLARE
  v_old TEXT := pg_get_functiondef('public.add_form_lead(uuid,uuid,jsonb,boolean)'::regprocedure);
  v_new TEXT := replace(v_old, '  IF v_first AND NOT p_quiet AND c.blocked_at IS NULL THEN',
    '  SELECT * INTO c FROM contacts WHERE id = c.id;' || E'\n' || '  IF v_first AND NOT p_quiet AND c.blocked_at IS NULL THEN');
BEGIN
  IF v_new = v_old THEN
    RAISE EXCEPTION 'add_form_lead() has changed: read the contact again before the lead is shared';
  END IF;
  EXECUTE v_new;
END;
$$;

-- ---- visitors ----
CREATE TABLE IF NOT EXISTS landing_views (
  landing_page_id UUID NOT NULL REFERENCES landing_pages(id) ON DELETE CASCADE,
  -- The half hour: "today" starts at another time for everybody.
  at              TIMESTAMPTZ NOT NULL,
  -- '' or '<test_id>:a', '<test_id>:b'. Also in form_leads.web.
  variant         TEXT NOT NULL DEFAULT '',
  source          TEXT NOT NULL CHECK (source IN ('meta', 'website', 'google')),
  views           INTEGER NOT NULL DEFAULT 0,
  -- Views by a browser that was not here before.
  visitors        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (landing_page_id, at, variant, source)
);
ALTER TABLE landing_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON landing_views FROM anon, authenticated;
GRANT SELECT ON landing_views TO authenticated;
GRANT ALL ON landing_views TO service_role;
CREATE POLICY landing_views_select ON landing_views FOR SELECT
  USING (EXISTS (SELECT 1 FROM landing_pages p WHERE p.id = landing_page_id AND is_account_member(p.account_id)));

CREATE OR REPLACE FUNCTION public.count_landing_view(p_page_id UUID, p_variant TEXT, p_source TEXT, p_new BOOLEAN)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO landing_views AS v (landing_page_id, at, variant, source, views, visitors)
  VALUES (p_page_id, date_bin('30 minutes', now(), 'epoch'), p_variant, p_source, 1, p_new::int)
  ON CONFLICT (landing_page_id, at, variant, source)
  DO UPDATE SET views = v.views + 1, visitors = v.visitors + excluded.visitors;
$$;
REVOKE ALL ON FUNCTION public.count_landing_view(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_landing_view(UUID, TEXT, TEXT, BOOLEAN) TO service_role;

-- Only what the caller may see anyway: their account's pages and leads.
CREATE OR REPLACE FUNCTION public.landing_results(p_since TIMESTAMPTZ DEFAULT '-infinity')
RETURNS TABLE (landing_page_id UUID, variant TEXT, source TEXT, views BIGINT, visitors BIGINT, leads BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT x.page, x.variant, x.source, sum(x.views)::bigint, sum(x.visitors)::bigint, sum(x.leads)::bigint
  FROM (
    SELECT v.landing_page_id AS page, v.variant, v.source, v.views, v.visitors, 0 AS leads
    FROM landing_views v WHERE v.at >= p_since
    UNION ALL
    SELECT f.landing_page_id, coalesce(f.web->>'variant', ''), f.source, 0, 0, count(DISTINCT f.contact_id)
    FROM form_leads f WHERE f.landing_page_id IS NOT NULL AND f.lead_at >= p_since
    GROUP BY 1, 2, 3
  ) x GROUP BY 1, 2, 3;
$$;
REVOKE ALL ON FUNCTION public.landing_results(TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.landing_results(TIMESTAMPTZ) TO authenticated;

-- ---- a domain of one's own ----
CREATE TABLE IF NOT EXISTS landing_domains (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  domain     TEXT NOT NULL CHECK (domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$' AND length(domain) <= 253),
  -- It was seen to open this app.
  is_ok      BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX IF NOT EXISTS landing_domains_one_idx ON landing_domains (domain) WHERE is_ok;
ALTER TABLE landing_domains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON landing_domains FROM anon, authenticated;
GRANT SELECT ON landing_domains TO authenticated;
GRANT ALL ON landing_domains TO service_role;
CREATE POLICY landing_domains_select ON landing_domains FOR SELECT USING (is_account_member(account_id));
