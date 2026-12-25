-- ============================================================
-- 134: more than one phone number for a contact.
--
-- contacts.phone stays the number messages go to, so everything that sends
-- works as before. The others are here. No number belongs to two contacts.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS phone_label TEXT CHECK (phone_label IN ('whatsapp', 'alternate', 'home')),
  -- Since when `phone` is this number: a failure from before says nothing about it.
  ADD COLUMN IF NOT EXISTS phone_set_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS contact_phones (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id       UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  phone            TEXT NOT NULL CHECK (regexp_replace(phone, '\D', '', 'g') ~ '^[1-9]\d{7,14}$'),
  phone_normalized TEXT GENERATED ALWAYS AS (regexp_replace(phone, '\D', '', 'g')) STORED,
  label            TEXT CHECK (label IN ('whatsapp', 'alternate', 'home')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, phone_normalized)
);
CREATE INDEX IF NOT EXISTS contact_phones_contact_idx ON contact_phones (contact_id);

ALTER TABLE contact_phones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS contact_phones_select ON contact_phones;
CREATE POLICY contact_phones_select ON contact_phones FOR SELECT
  USING (EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id));
REVOKE ALL ON contact_phones FROM anon, authenticated;
GRANT SELECT ON contact_phones TO authenticated;
GRANT ALL ON contact_phones TO service_role;

-- One number, one contact, across both tables. The unique indexes cannot see that.
CREATE OR REPLACE FUNCTION public.contacts_phone_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_key TEXT := regexp_replace(coalesce(NEW.phone, ''), '\D', '', 'g');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF v_key = regexp_replace(coalesce(OLD.phone, ''), '\D', '', 'g') THEN RETURN NEW; END IF;
    NEW.phone_set_at := now();
    DELETE FROM contact_phones WHERE contact_id = NEW.id AND phone_normalized = v_key;
  END IF;
  IF v_key <> '' AND EXISTS (
    SELECT 1 FROM contact_phones WHERE account_id = NEW.account_id AND phone_normalized = v_key AND contact_id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'this number belongs to another contact' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS contacts_phone_guard ON contacts;
CREATE TRIGGER contacts_phone_guard BEFORE INSERT OR UPDATE OF phone ON contacts
  FOR EACH ROW EXECUTE FUNCTION contacts_phone_guard();

CREATE OR REPLACE FUNCTION public.contact_phones_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM contacts WHERE account_id = NEW.account_id
             AND phone_normalized = regexp_replace(NEW.phone, '\D', '', 'g')) THEN
    RAISE EXCEPTION 'this number belongs to another contact' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS contact_phones_guard ON contact_phones;
CREATE TRIGGER contact_phones_guard BEFORE INSERT OR UPDATE OF phone ON contact_phones
  FOR EACH ROW EXECUTE FUNCTION contact_phones_guard();

-- All the numbers of a contact at once, the first one gets the messages.
CREATE OR REPLACE FUNCTION public.save_contact_phones(p_contact_id UUID, p_phones JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT can_work_lead(p_contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF jsonb_array_length(p_phones) NOT BETWEEN 1 AND 3 OR coalesce(btrim(p_phones->0->>'phone'), '') = '' THEN
    RAISE EXCEPTION 'one to three numbers' USING ERRCODE = '22023';
  END IF;
  DELETE FROM contact_phones WHERE contact_id = p_contact_id;
  UPDATE contacts SET phone = btrim(p_phones->0->>'phone'), phone_label = p_phones->0->>'label' WHERE id = p_contact_id;
  INSERT INTO contact_phones (account_id, contact_id, phone, label, created_at)
  SELECT c.account_id, c.id, btrim(x.v->>'phone'), x.v->>'label', now() + make_interval(secs => x.n / 1000.0)
  FROM contacts c, jsonb_array_elements(p_phones) WITH ORDINALITY x(v, n)
  WHERE c.id = p_contact_id AND x.n > 1;
END;
$$;
REVOKE ALL ON FUNCTION public.save_contact_phones(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_contact_phones(UUID, JSONB) TO authenticated;

-- The customer wrote from an extra number: only there may we answer freely now.
CREATE OR REPLACE FUNCTION public.use_contact_phone(p_contact_id UUID, p_phones TEXT[])
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c contacts;
  e contact_phones;
BEGIN
  SELECT * INTO c FROM contacts WHERE id = p_contact_id FOR UPDATE;
  DELETE FROM contact_phones WHERE contact_id = c.id AND phone_normalized = ANY (p_phones) RETURNING * INTO e;
  IF e.id IS NULL THEN RETURN; END IF;
  UPDATE contacts SET phone = e.phone, phone_label = e.label WHERE id = c.id;
  IF c.phone_normalized ~ '^[1-9]\d{7,14}$' THEN
    INSERT INTO contact_phones (account_id, contact_id, phone, label) VALUES (c.account_id, c.id, c.phone, c.phone_label);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.use_contact_phone(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_contact_phone(UUID, TEXT[]) TO service_role;

-- As in 130: a lead who fills a form with an extra number is known already.
CREATE OR REPLACE FUNCTION public.add_form_lead(p_account_id uuid, p_user_id uuid, p_lead jsonb, p_quiet boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_at      TIMESTAMPTZ := (p_lead->>'at')::timestamptz;
  v_phone   TEXT := coalesce(p_lead->>'phone', '');
  v_email   TEXT := nullif(p_lead->>'email', '');
  v_from    JSONB;
  v_source  TEXT := coalesce(p_lead->>'source', 'meta');
  v_page    UUID := (p_lead->>'landing_page_id')::uuid;
  v_click   TEXT := p_lead->>'click';
  v_clicked TIMESTAMPTZ;
  r         JSONB := coalesce(p_lead->'rules', '{}');
  v_kind    TEXT := coalesce(p_lead->'rules'->'to'->>'kind', 'rules');
  v_over    BOOLEAN := coalesce((p_lead->'rules'->>'overwrite')::boolean, FALSE);
  v_stage   UUID := (SELECT s.id FROM lead_stages s WHERE s.account_id = p_account_id AND s.id = (p_lead->'rules'->>'stage_id')::uuid);
  v_import  UUID := (p_lead->>'import_id')::uuid;
  v_consent BOOLEAN := (p_lead->>'consent')::boolean;
  c         contacts;
  v_new     BOOLEAN := FALSE;
  v_first   BOOLEAN;
  v_act     BOOLEAN;
  v_to      UUID;
  v_id      UUID;
  v_due     TIMESTAMPTZ;
  v_task    UUID;
  v_auto    UUID;
  v_state   TEXT;
  v_send_at TIMESTAMPTZ;
  v_sharing BOOLEAN := EXISTS (SELECT 1 FROM lead_sharing WHERE account_id = p_account_id AND enabled);
BEGIN
  -- Two readers at once: the second waits, then finds the lead.
  PERFORM pg_advisory_xact_lock(hashtextextended('form_leads' || p_account_id, 0));
  -- Could not come in before; somebody corrected the phone number.
  IF coalesce((p_lead->>'again')::boolean, FALSE) THEN
    DELETE FROM form_leads WHERE account_id = p_account_id AND leadgen_id = p_lead->>'id' AND problem IS NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM form_leads WHERE account_id = p_account_id AND leadgen_id = p_lead->>'id') THEN
    RETURN NULL;
  END IF;

  IF v_phone <> '' THEN
    SELECT * INTO c FROM contacts
    WHERE account_id = p_account_id
      AND (phone_normalized IN (SELECT jsonb_array_elements_text(p_lead->'phones'))
           OR id IN (SELECT e.contact_id FROM contact_phones e
                     WHERE e.account_id = p_account_id AND e.phone_normalized IN (SELECT jsonb_array_elements_text(p_lead->'phones'))))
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
    INSERT INTO contacts (account_id, user_id, phone, name, email, company, lead_source, lead_stage_id,
                          referral_source, referral_received_at, ctwa_clid, ctwa_clid_at, created_at)
    VALUES (p_account_id, p_user_id, v_phone,
            coalesce(nullif(p_lead->>'name', ''), nullif(v_phone, ''), v_email), v_email,
            nullif(p_lead->>'company', ''), v_source, v_stage, v_from, CASE WHEN v_from IS NOT NULL THEN v_at END,
            v_click, v_clicked, least(v_at, now()))
    RETURNING * INTO c;
    v_new := TRUE;
  ELSE
    UPDATE contacts SET
      name = CASE WHEN coalesce(name, '') IN ('', phone) OR v_over THEN coalesce(nullif(p_lead->>'name', ''), name) ELSE name END,
      email = CASE WHEN v_over THEN coalesce(v_email, email) ELSE coalesce(nullif(email, ''), v_email) END,
      company = CASE WHEN v_over THEN coalesce(nullif(p_lead->>'company', ''), company)
                     ELSE coalesce(nullif(company, ''), nullif(p_lead->>'company', '')) END,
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
  -- Something happens for this lead: a message, a task, an alert.
  v_act := v_first AND NOT p_quiet AND c.blocked_at IS NULL AND (v_new OR coalesce(r->>'keep', 'keep') <> 'quiet');

  IF NOT v_new AND r->>'keep' = 'move' AND v_stage IS NOT NULL AND NOT p_quiet THEN
    UPDATE contacts SET lead_stage_id = v_stage WHERE id = c.id RETURNING * INTO c;
  END IF;
  IF v_new OR coalesce(r->>'keep', 'keep') <> 'quiet' THEN
    INSERT INTO contact_tags (contact_id, tag_id)
    SELECT c.id, t.id FROM tags t WHERE t.account_id = p_account_id AND r->'tag_ids' ? t.id::text
    ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO contact_custom_values (contact_id, custom_field_id, value)
  SELECT c.id, f.id, v.value FROM jsonb_each_text(coalesce(r->'values', '{}')) v
  JOIN custom_fields f ON f.account_id = p_account_id AND f.id::text = v.key
  ON CONFLICT (contact_id, custom_field_id) DO UPDATE SET value = excluded.value
  WHERE v_over OR coalesce(contact_custom_values.value, '') = '';

  INSERT INTO form_leads (account_id, contact_id, leadgen_id, page_id, form_id, form_name, ad_id, answers, lead_at,
                          landing_page_id, source, web, via, import_id, made_contact, ad_name, adset_id, adset_name,
                          campaign_id, campaign_name, platform, consent)
  VALUES (p_account_id, c.id, p_lead->>'id', p_lead->>'page_id', p_lead->>'form_id', p_lead->>'form_name',
          p_lead->>'ad_id', coalesce(p_lead->'answers', '[]'), v_at,
          v_page, v_source, p_lead->'web', coalesce(p_lead->>'via', 'check'), v_import, v_new,
          p_lead->>'ad_name', p_lead->>'adset_id', p_lead->>'adset_name',
          p_lead->>'campaign_id', p_lead->>'campaign_name', p_lead->>'platform', v_consent)
  RETURNING id INTO v_id;

  -- A landing page can have given the lead to somebody, or another stage (migration 120).
  SELECT * INTO c FROM contacts WHERE id = c.id;
  -- An import shares its leads only when asked to; close_form_import tells each person once.
  IF v_act OR coalesce((p_lead->>'share')::boolean, FALSE) THEN
    IF c.owner_id IS NULL THEN
      IF v_kind IN ('person', 'turns') THEN
        v_to := next_person(p_account_id, r->'to'->'people',
          (SELECT last_user_id FROM meta_forms WHERE account_id = p_account_id AND form_id = p_lead->>'form_id'));
        IF v_to IS NOT NULL THEN
          PERFORM move_lead(c.id, v_to, 'given', p_lead->>'form_name', NULL, NOT p_quiet);
          UPDATE meta_forms SET last_user_id = v_to WHERE account_id = p_account_id AND form_id = p_lead->>'form_id';
        END IF;
      ELSIF v_kind = 'rules' AND p_quiet THEN
        v_to := (lead_pick(p_account_id, lead_rules(p_account_id) || '{"night":"now"}', c.id, now())->>'user')::uuid;
        IF v_to IS NOT NULL THEN
          PERFORM move_lead(c.id, v_to, 'shared', NULL, NULL, FALSE);
        END IF;
      ELSIF v_kind = 'rules' AND v_sharing THEN
        v_to := share_lead(c.id);  -- tells that person itself
      END IF;
    END IF;
  END IF;

  IF v_act THEN
    IF (r->>'call_minutes')::int > 0 THEN
      v_due := in_work_time(p_account_id, (r->>'call_minutes')::int);
      v_task := form_call_task(c.id, v_due, p_lead->>'form_name');
    END IF;
    IF v_to IS NULL THEN
      INSERT INTO notifications (account_id, user_id, type, contact_id, title, body)
      SELECT p_account_id, p.user_id, 'lead_given', c.id, 'New lead from a form',
             concat_ws(', ', c.name, p_lead->>'form_name')
      FROM profiles p
      WHERE p.account_id = p_account_id AND p.blocked_at IS NULL
        AND CASE WHEN c.owner_id IS NULL THEN p.account_role IN ('owner', 'admin') ELSE p.user_id = c.owner_id END;
    END IF;
    SELECT a.id INTO v_auto FROM automations a
    WHERE a.account_id = p_account_id AND a.id = (r->>'automation_id')::uuid AND a.is_active;
    IF v_auto IS NOT NULL THEN
      INSERT INTO automation_events (account_id, trigger_type, automation_id, contact_id, agent_id)
      VALUES (p_account_id, 'form_lead', v_auto, c.id, v_to);
    END IF;
    IF jsonb_typeof(r->'message') = 'object' AND c.opted_out_at IS NULL THEN
      v_state := CASE WHEN coalesce((r->>'need_consent')::boolean, FALSE) AND v_consent IS NOT TRUE THEN 'no_consent'
                      WHEN c.phone = '' THEN 'failed' ELSE 'waiting' END;
      v_send_at := CASE WHEN r->>'message_at' = 'hours' THEN in_work_time(p_account_id, 0) ELSE now() END;
    END IF;
    UPDATE form_leads SET task_id = v_task, automation_id = v_auto, message = CASE WHEN v_state IS NOT NULL THEN r->'message' END,
      message_state = v_state, message_due_at = v_send_at, message_error = CASE WHEN v_state = 'failed' THEN 'missing_value' END,
      call_if_failed = coalesce((r->>'call_if_failed')::boolean, FALSE)
    WHERE id = v_id;
  END IF;

  RETURN jsonb_build_object('contact_id', c.id, 'first', v_first, 'click', v_click, 'id', v_id, 'new', v_new,
    'send_now', v_state = 'waiting' AND v_send_at <= now(),
    'may_write', v_first AND NOT p_quiet AND c.phone <> '' AND c.blocked_at IS NULL AND c.opted_out_at IS NULL);
END;
$function$;

-- As in 133: a search finds the extra numbers too.
CREATE OR REPLACE FUNCTION public.list_contacts(p_tag_ids uuid[] DEFAULT NULL::uuid[], p_search text DEFAULT NULL::text, p_phone_pattern text DEFAULT NULL::text, p_lead_stage_ids uuid[] DEFAULT NULL::uuid[], p_from_ad boolean DEFAULT NULL::boolean, p_meta_status text DEFAULT NULL::text, p_stage_kind text DEFAULT NULL::text, p_owner_id uuid DEFAULT NULL::uuid, p_opted_out boolean DEFAULT NULL::boolean, p_sources text[] DEFAULT NULL::text[], p_added_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_added_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_waiting boolean DEFAULT NULL::boolean, p_sort text DEFAULT 'added'::text, p_desc boolean DEFAULT true, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_form jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(contact contacts, chat jsonb, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_account UUID;
  v_own     BOOLEAN := sees_only_own_leads();
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH chats AS (
    SELECT v.id, v.contact_id,
      greatest(v.last_outbound_at, v.last_call_at) AS we_at, v.last_inbound_at AS they_at,
      chat_waits_for_us(v) AND (v.status <> 'closed' OR v.last_inbound_at > v.closed_at) AS waiting
    FROM conversations v WHERE v.account_id = v_account AND v.trashed_at IS NULL
  ), calls AS (
    -- A lead can be called before there is a chat to note it on.
    SELECT x.contact_id, max(x.created_at) AS at FROM contact_calls x
    WHERE x.account_id = v_account AND x.talked GROUP BY x.contact_id
  ), scores AS MATERIALIZED (
    SELECT x.contact_id, x.score FROM lead_scores_now(v_account) x
  ), matched AS (
    SELECT c.id, c.created_at, c.lead_value, v.id AS chat_id, q.score, v.they_at, coalesce(v.waiting, FALSE) AS waiting,
      greatest(v.we_at, v.they_at, k.at) AS last_at,
      CASE p_sort WHEN 'name' THEN lower(nullif(btrim(c.name), '')) WHEN 'source' THEN c.lead_source END AS by_text,
      CASE p_sort
        WHEN 'stage' THEN s.position
        WHEN 'last' THEN extract(epoch FROM greatest(v.we_at, v.they_at, k.at))
        WHEN 'score' THEN (q.score->>'value')::INT
        WHEN 'task' THEN extract(epoch FROM c.next_task_at)
        WHEN 'added' THEN extract(epoch FROM c.created_at) END AS by_number
    FROM contacts c
    LEFT JOIN chats v ON v.contact_id = c.id
    LEFT JOIN calls k ON k.contact_id = c.id
    LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
    LEFT JOIN scores q ON q.contact_id = c.id
    WHERE c.account_id = v_account AND c.deleted_at IS NULL
      AND (NOT v_own OR c.owner_id = auth.uid() OR is_my_lead(c.id))
      AND (coalesce(cardinality(p_tag_ids), 0) = 0
           OR EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ANY (p_tag_ids)))
      AND (p_search IS NULL OR c.name ILIKE '%' || p_search || '%'
           OR c.phone ILIKE '%' || p_search || '%' OR c.email ILIKE '%' || p_search || '%'
           OR EXISTS (SELECT 1 FROM contact_phones e WHERE e.contact_id = c.id AND e.phone ILIKE '%' || p_search || '%'))
      AND (p_phone_pattern IS NULL OR c.phone_normalized LIKE p_phone_pattern
           OR EXISTS (SELECT 1 FROM contact_phones e WHERE e.contact_id = c.id AND e.phone_normalized LIKE p_phone_pattern))
      AND (coalesce(cardinality(p_lead_stage_ids), 0) = 0 OR c.lead_stage_id = ANY (p_lead_stage_ids))
      AND (p_stage_kind IS NULL OR s.kind = p_stage_kind)
      AND (p_owner_id IS NULL OR c.owner_id = p_owner_id
           OR (p_owner_id = '00000000-0000-0000-0000-000000000000' AND c.owner_id IS NULL))
      AND (p_opted_out IS NULL OR (c.opted_out_at IS NOT NULL) = p_opted_out)
      AND (p_from_ad IS NULL OR (c.lead_source IN ('meta', 'google')) = p_from_ad)
      AND (p_meta_status IS NULL
           OR (p_meta_status IN ('sent', 'failed') AND c.capi_last_status = p_meta_status)
           OR (p_meta_status = 'pending' AND c.capi_last_status IN ('pending', 'waiting'))
           OR (p_meta_status = 'check_source' AND c.source_hint IS NOT NULL)
           OR (p_meta_status = 'not_sent' AND c.ctwa_clid IS NOT NULL
               AND (c.capi_last_status IS NULL OR c.capi_last_status = 'skipped_no_clid')))
      AND (coalesce(cardinality(p_sources), 0) = 0 OR c.lead_source = ANY (p_sources))
      AND (p_added_from IS NULL OR c.created_at >= p_added_from)
      AND (p_added_before IS NULL OR c.created_at < p_added_before)
      AND (p_waiting IS NULL OR coalesce(v.waiting, FALSE) = p_waiting)
      AND (NOT coalesce(p_form ?| ARRAY['form_id', 'campaign_id', 'platform'], FALSE) OR EXISTS (
        SELECT 1 FROM form_leads l WHERE l.contact_id = c.id
          AND (p_form->>'form_id' IS NULL OR l.form_id = p_form->>'form_id')
          AND (p_form->>'campaign_id' IS NULL OR l.campaign_id = p_form->>'campaign_id')
          AND (p_form->>'platform' IS NULL OR l.platform = p_form->>'platform')))
      AND (p_form->>'field_id' IS NULL OR EXISTS (
        SELECT 1 FROM contact_custom_values w WHERE w.contact_id = c.id AND w.custom_field_id = (p_form->>'field_id')::uuid
          AND w.value ILIKE '%' || coalesce(p_form->>'value', '') || '%' AND w.value <> ''))
  ), page AS (
    SELECT m.*, count(*) OVER () AS total, sum(m.lead_value) OVER () AS total_value,
      row_number() OVER (ORDER BY
        m.by_number IS NULL AND m.by_text IS NULL,
        CASE WHEN p_desc THEN m.by_number END DESC, CASE WHEN NOT p_desc THEN m.by_number END,
        CASE WHEN p_desc THEN m.by_text END DESC, CASE WHEN NOT p_desc THEN m.by_text END,
        m.created_at DESC, m.id) AS place
    FROM matched m
    ORDER BY place
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT c, jsonb_build_object('id', g.chat_id, 'last_at', g.last_at, 'waiting', g.waiting, 'score', g.score,
    'last_text', v.last_message_text, 'total_value', coalesce(g.total_value, 0),
    'last_from', CASE WHEN g.last_at IS NULL THEN NULL WHEN g.last_at = g.they_at THEN 'customer' ELSE 'us' END,
    'window_ends_at', CASE WHEN g.they_at > now() - interval '24 hours' THEN g.they_at + interval '24 hours' END),
    g.total
  FROM page g JOIN contacts c ON c.id = g.id LEFT JOIN conversations v ON v.id = g.chat_id
  ORDER BY g.place;
END;
$function$;

-- As in 092: also when only the extra number is given.
CREATE OR REPLACE FUNCTION public.restore_contacts_by_phone(p_phones text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_account UUID;
  v_count   INTEGER;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account, 'agent') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE contacts
  SET deleted_at = NULL, deleted_by = NULL,
      owner_id = CASE WHEN sees_only_own_leads() THEN auth.uid() ELSE owner_id END
  WHERE account_id = v_account AND deleted_at IS NOT NULL
    AND (phone_normalized = ANY (p_phones)
         OR id IN (SELECT e.contact_id FROM contact_phones e WHERE e.account_id = v_account AND e.phone_normalized = ANY (p_phones)));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
