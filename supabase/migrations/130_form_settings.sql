-- Every Meta lead form gets its own settings, and every lead leaves a trace.
--
-- * meta_pages: how often to check, whom to tell when leads stop, one switch
--   each for Instagram and Messenger, the first reply and the stop words.
-- * meta_forms: the forms of a Page with what happens to their leads. The
--   rules are written by the server only, see src/lib/meta-pages/rules.ts.
-- * form_leads: also leads that could not come in (contact_id is null, with
--   the problem) and Meta's test leads. Both are for owner and admins only.
-- * form_imports: one row for each "Bring old leads", so it can be undone.
-- * add_form_lead(): follows the rules the server worked out for the lead.
-- * wacrm-form-leads: looks every minute, calls the app only when needed.

ALTER TABLE meta_pages
  ADD COLUMN IF NOT EXISTS check_minutes INTEGER NOT NULL DEFAULT 5 CHECK (check_minutes IN (1, 5, 15, 30)),
  -- Tried, also when it failed. leads_read_at is the last time it worked.
  ADD COLUMN IF NOT EXISTS leads_tried_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS leads_failing_since TIMESTAMPTZ,
  -- Why Meta does not tell of a lead at once. The check still brings it.
  ADD COLUMN IF NOT EXISTS instant_problem TEXT,
  ADD COLUMN IF NOT EXISTS connected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tell_stop BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS tell_who TEXT NOT NULL DEFAULT 'admins' CHECK (tell_who IN ('admins', 'owner', 'team')),
  -- An ad runs and no lead came for this many hours. 0: do not check.
  ADD COLUMN IF NOT EXISTS quiet_hours INTEGER NOT NULL DEFAULT 12 CHECK (quiet_hours IN (0, 6, 12, 24)),
  ADD COLUMN IF NOT EXISTS stop_told_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS quiet_told_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS quiet_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS new_forms_on BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS comments_problem TEXT,
  ADD COLUMN IF NOT EXISTS instagram_on BOOLEAN,
  -- {"kind": "rules" | "person" | "turns" | "nobody", "people": [user ids]}
  ADD COLUMN IF NOT EXISTS chats_to JSONB NOT NULL DEFAULT '{"kind": "rules", "people": []}',
  ADD COLUMN IF NOT EXISTS chats_last_user UUID,
  ADD COLUMN IF NOT EXISTS reply_on BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reply_day TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reply_night TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS stop_on BOOLEAN NOT NULL DEFAULT TRUE,
  -- Null: the usual words and answer, as on WhatsApp.
  ADD COLUMN IF NOT EXISTS stop_words TEXT[],
  ADD COLUMN IF NOT EXISTS stop_reply TEXT;
-- One switch was for both until now.
UPDATE meta_pages SET instagram_on = messages_on WHERE instagram_on IS NULL;
ALTER TABLE meta_pages ALTER COLUMN instagram_on SET DEFAULT FALSE, ALTER COLUMN instagram_on SET NOT NULL;

CREATE TABLE IF NOT EXISTS meta_forms (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  page_id      TEXT NOT NULL REFERENCES meta_pages(page_id) ON DELETE CASCADE,
  form_id      TEXT NOT NULL,
  name         TEXT NOT NULL,
  -- Meta's word: ACTIVE, ARCHIVED, DELETED or DRAFT.
  status       TEXT,
  -- [{"key", "label"}], and whether the form has a permission box.
  questions    JSONB NOT NULL DEFAULT '[]',
  has_consent  BOOLEAN NOT NULL DEFAULT FALSE,
  is_on        BOOLEAN NOT NULL DEFAULT TRUE,
  -- Leads from before this moment come in quietly.
  on_since     TIMESTAMPTZ,
  rules        JSONB NOT NULL DEFAULT '{}',
  last_user_id UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, form_id)
);
CREATE INDEX IF NOT EXISTS meta_forms_page_idx ON meta_forms (page_id);
ALTER TABLE meta_forms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON meta_forms FROM anon, authenticated;
GRANT SELECT ON meta_forms TO authenticated;
GRANT ALL ON meta_forms TO service_role;
CREATE POLICY meta_forms_select ON meta_forms FOR SELECT USING (is_account_member(account_id));

-- Forms known from their leads: already in use, so nobody is told of them.
INSERT INTO meta_forms (account_id, page_id, form_id, name, is_on)
SELECT DISTINCT ON (f.account_id, f.form_id) f.account_id, f.page_id, f.form_id, coalesce(f.form_name, f.form_id), TRUE
FROM form_leads f JOIN meta_pages p ON p.page_id = f.page_id AND p.account_id = f.account_id
WHERE f.source = 'meta' ORDER BY f.account_id, f.form_id, f.lead_at DESC
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS form_imports (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  page_id    TEXT NOT NULL,
  form_ids   TEXT[] NOT NULL,
  since      TIMESTAMPTZ NOT NULL,
  until      TIMESTAMPTZ NOT NULL,
  found      INTEGER NOT NULL DEFAULT 0,
  added      INTEGER NOT NULL DEFAULT 0,
  known      INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS form_imports_account_idx ON form_imports (account_id, created_at DESC);
ALTER TABLE form_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON form_imports FROM anon, authenticated;
GRANT SELECT ON form_imports TO authenticated;
GRANT ALL ON form_imports TO service_role;
CREATE POLICY form_imports_select ON form_imports FOR SELECT USING (is_account_member(account_id, 'admin'));

ALTER TABLE form_leads ALTER COLUMN contact_id DROP NOT NULL;
ALTER TABLE form_leads
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE,
  -- Why it is not in Contacts: bad_phone or no_contact.
  ADD COLUMN IF NOT EXISTS problem TEXT,
  -- What the person typed as phone, to correct it.
  ADD COLUMN IF NOT EXISTS typed_phone TEXT,
  ADD COLUMN IF NOT EXISTS via TEXT NOT NULL DEFAULT 'check' CHECK (via IN ('hook', 'check', 'import')),
  ADD COLUMN IF NOT EXISTS import_id UUID REFERENCES form_imports(id) ON DELETE SET NULL,
  -- This lead made the contact.
  ADD COLUMN IF NOT EXISTS made_contact BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ad_name TEXT,
  ADD COLUMN IF NOT EXISTS adset_id TEXT,
  ADD COLUMN IF NOT EXISTS adset_name TEXT,
  ADD COLUMN IF NOT EXISTS campaign_id TEXT,
  ADD COLUMN IF NOT EXISTS campaign_name TEXT,
  -- Meta's words: fb, ig.
  ADD COLUMN IF NOT EXISTS platform TEXT,
  -- Ticked the permission box of the form. Null: it has none.
  ADD COLUMN IF NOT EXISTS consent BOOLEAN,
  -- The first WhatsApp message, as set when the lead came.
  ADD COLUMN IF NOT EXISTS message JSONB,
  ADD COLUMN IF NOT EXISTS message_state TEXT CHECK (message_state IN ('waiting', 'sending', 'sent', 'failed', 'no_consent')),
  ADD COLUMN IF NOT EXISTS message_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS message_wamid TEXT,
  ADD COLUMN IF NOT EXISTS message_error TEXT,
  -- WhatsApp cannot deliver it: a call task instead.
  ADD COLUMN IF NOT EXISTS call_if_failed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS automation_id UUID REFERENCES automations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS form_leads_history_idx ON form_leads (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS form_leads_form_idx ON form_leads (account_id, form_id, lead_at DESC);
CREATE INDEX IF NOT EXISTS form_leads_message_idx ON form_leads (message_due_at) WHERE message_state = 'waiting';
CREATE INDEX IF NOT EXISTS form_leads_wamid_idx ON form_leads (message_wamid) WHERE message_wamid IS NOT NULL;

DROP POLICY IF EXISTS form_leads_select ON form_leads;
CREATE POLICY form_leads_select ON form_leads FOR SELECT USING (
  is_account_member(account_id) AND CASE
    WHEN contact_id IS NULL THEN is_account_member(account_id, 'admin')
    ELSE EXISTS (SELECT 1 FROM contacts c WHERE c.id = form_leads.contact_id) END);

-- Two kinds of system message: about a Page, and about one lead.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'conversation_assigned', 'ai_handover', 'ai_failed', 'task_due', 'task_assigned', 'needs_you', 'drip_problem',
  'hot_lead', 'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no',
  'leads_stopped', 'leads_quiet', 'lead_failed', 'form_new'));

-- One line for the owner, the admins or the whole team.
CREATE OR REPLACE FUNCTION public.tell_team(p_account_id UUID, p_who TEXT, p_type TEXT, p_title TEXT, p_body TEXT)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO notifications (account_id, user_id, type, title, body)
  SELECT p_account_id, p.user_id, p_type, p_title, left(p_body, 500)
  FROM profiles p
  WHERE p.account_id = p_account_id AND p.blocked_at IS NULL
    AND (p_who = 'team' OR p.account_role = 'owner' OR (p_who = 'admins' AND p.account_role = 'admin'));
$$;
REVOKE ALL ON FUNCTION public.tell_team(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tell_team(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Whose turn it is after p_last. Blocked people and viewers are left out.
CREATE OR REPLACE FUNCTION public.next_person(p_account_id UUID, p_people JSONB, p_last UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p.user_id FROM profiles p
  WHERE p.account_id = p_account_id AND p.blocked_at IS NULL AND p.account_role <> 'viewer'
    AND p_people ? p.user_id::text
  ORDER BY (p_last IS NULL OR p.user_id > p_last) DESC, p.user_id LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.next_person(UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;

-- "Within 10 minutes": outside working hours the time counts from the next morning.
CREATE OR REPLACE FUNCTION public.in_work_time(p_account_id UUID, p_minutes INTEGER)
RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT next_open_time(now(), h.send_days, h.send_from, h.send_to, h.timezone) + make_interval(mins => p_minutes)
  FROM working_hours(p_account_id) h;
$$;
REVOKE ALL ON FUNCTION public.in_work_time(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.in_work_time(UUID, INTEGER) TO service_role;

-- "Call Rohit", for whoever has the lead.
CREATE OR REPLACE FUNCTION public.form_call_task(p_contact_id UUID, p_due_at TIMESTAMPTZ, p_why TEXT)
RETURNS UUID LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO tasks (account_id, contact_id, title, due_at, assigned_to, created_by)
  SELECT c.account_id, c.id, left('Call ' || coalesce(nullif(c.name, ''), c.phone) || coalesce(' (' || p_why || ')', ''), 300), p_due_at,
    (SELECT p.user_id FROM profiles p WHERE p.user_id = c.owner_id AND p.account_id = c.account_id), NULL
  FROM contacts c WHERE c.id = p_contact_id
  RETURNING id;
$$;
REVOKE ALL ON FUNCTION public.form_call_task(UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;

-- p_lead, besides what 103 and 105 say:
--   rules: worked out by the server for this lead: stage_id, tag_ids,
--     to {kind, people}, keep (keep, move, quiet), values {custom field id:
--     value}, overwrite, call_minutes, automation_id, message, message_at
--     (now, hours), need_consent, call_if_failed
--   import_id, via, and what Meta says about the ad and the person's consent.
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
$$;

ALTER TABLE automation_events DROP CONSTRAINT IF EXISTS automation_events_trigger_type_check;
ALTER TABLE automation_events ADD CONSTRAINT automation_events_trigger_type_check
  CHECK (trigger_type IN ('conversation_assigned', 'time_based', 'form_lead'));

-- A lead without a usable phone number or email, or one of Meta's test
-- leads: kept to be seen, and to be corrected.
CREATE OR REPLACE FUNCTION public.keep_form_lead(p_account_id UUID, p_lead JSONB, p_problem TEXT, p_tell BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO form_leads (account_id, leadgen_id, page_id, form_id, form_name, ad_id, answers, lead_at, is_test, problem, typed_phone,
                          via, import_id, ad_name, adset_id, adset_name, campaign_id, campaign_name, platform, consent)
  VALUES (p_account_id, p_lead->>'id', p_lead->>'page_id', p_lead->>'form_id', p_lead->>'form_name', p_lead->>'ad_id',
          coalesce(p_lead->'answers', '[]'), (p_lead->>'at')::timestamptz, p_problem IS NULL, p_problem, p_lead->>'typed_phone',
          coalesce(p_lead->>'via', 'check'), (p_lead->>'import_id')::uuid, p_lead->>'ad_name', p_lead->>'adset_id', p_lead->>'adset_name',
          p_lead->>'campaign_id', p_lead->>'campaign_name', p_lead->>'platform', (p_lead->>'consent')::boolean)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF p_problem IS NOT NULL AND p_tell THEN
    PERFORM tell_team(p_account_id, 'admins', 'lead_failed', 'A lead could not come in',
      concat_ws(', ', nullif(p_lead->>'name', ''), nullif(p_lead->>'typed_phone', ''), p_lead->>'form_name'));
  END IF;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_form_lead(UUID, JSONB, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_form_lead(UUID, JSONB, TEXT, BOOLEAN) TO service_role;

-- First messages whose time has come. Taken once, so never sent twice.
CREATE OR REPLACE FUNCTION public.take_form_messages(p_id UUID DEFAULT NULL)
RETURNS TABLE (id UUID, account_id UUID, contact_id UUID, message JSONB, answers JSONB, call_if_failed BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  -- Written to us, opted out, blocked or deleted meanwhile: no first message.
  UPDATE form_leads f SET message_state = NULL FROM contacts c
  WHERE c.id = f.contact_id AND f.message_state = 'waiting' AND f.message_due_at <= now()
    AND (c.opted_out_at IS NOT NULL OR c.blocked_at IS NOT NULL OR c.deleted_at IS NOT NULL);
  RETURN QUERY
  UPDATE form_leads f SET message_state = 'sending'
  WHERE f.id IN (
    SELECT w.id FROM form_leads w JOIN accounts a ON a.id = w.account_id AND a.disabled_at IS NULL
    WHERE w.message_state = 'waiting' AND w.message_due_at <= now() AND (p_id IS NULL OR w.id = p_id)
    ORDER BY w.message_due_at LIMIT 50 FOR UPDATE OF w SKIP LOCKED)
  RETURNING f.id, f.account_id, f.contact_id, f.message, f.answers, f.call_if_failed;
END;
$$;
REVOKE ALL ON FUNCTION public.take_form_messages(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_form_messages(UUID) TO service_role;

-- How it went. With p_wamid: WhatsApp said later that it could not deliver.
CREATE OR REPLACE FUNCTION public.settle_form_message(p_id UUID, p_wamid TEXT, p_error TEXT)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  f form_leads;
BEGIN
  UPDATE form_leads SET message_state = CASE WHEN p_error IS NULL THEN 'sent' ELSE 'failed' END,
    message_wamid = coalesce(p_wamid, message_wamid), message_error = left(p_error, 500)
  WHERE id = p_id RETURNING * INTO f;
  IF p_error IS NOT NULL AND f.call_if_failed AND f.task_id IS NULL THEN
    UPDATE form_leads SET task_id = form_call_task(f.contact_id, in_work_time(f.account_id, 10), 'WhatsApp could not deliver')
    WHERE id = f.id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.settle_form_message(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_form_message(UUID, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.form_message_undelivered()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM settle_form_message(f.id, NULL, coalesce(NEW.error_details, NEW.error_title, 'WhatsApp did not deliver it'))
  FROM form_leads f WHERE f.message_wamid = NEW.message_id AND f.message_state = 'sent';
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS form_message_undelivered ON messages;
CREATE TRIGGER form_message_undelivered AFTER UPDATE OF status ON messages
  FOR EACH ROW WHEN (NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed' AND NEW.sender_type = 'bot')
  EXECUTE FUNCTION form_message_undelivered();

-- The numbers of an import, and one line for everyone who got leads from it.
CREATE OR REPLACE FUNCTION public.close_form_import(p_import_id UUID, p_found INTEGER)
RETURNS form_imports LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  i form_imports;
BEGIN
  UPDATE form_imports x SET found = p_found,
    added = (SELECT count(*) FROM form_leads f WHERE f.import_id = x.id AND f.made_contact),
    known = p_found - (SELECT count(*) FROM form_leads f WHERE f.import_id = x.id AND (f.made_contact OR f.contact_id IS NULL)
      -- Could not come in before either, so not in Contacts.
      OR f.import_id IS DISTINCT FROM x.id AND f.account_id = x.account_id AND f.problem IS NOT NULL
         AND f.form_id = ANY (x.form_ids) AND f.lead_at BETWEEN x.since AND x.until)
  WHERE x.id = p_import_id RETURNING * INTO i;
  INSERT INTO notifications (account_id, user_id, type, title, body)
  SELECT i.account_id, c.owner_id, 'lead_given', 'New leads for you', count(DISTINCT c.id)::text
  FROM form_leads f JOIN contacts c ON c.id = f.contact_id
  JOIN lead_handlers h ON h.contact_id = c.id AND h.ended_at IS NULL AND h.started_at >= i.created_at AND h.given_by IS NULL
  WHERE f.import_id = i.id AND c.owner_id IS NOT NULL
  GROUP BY c.owner_id;
  RETURN i;
END;
$$;
REVOKE ALL ON FUNCTION public.close_form_import(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_form_import(UUID, INTEGER) TO service_role;

-- Takes out what an import brought. A contact somebody worked with stays,
-- and so does everyone who was here before.
CREATE OR REPLACE FUNCTION public.undo_form_import(p_import_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ids   UUID[];
  v_count INTEGER;
BEGIN
  UPDATE form_imports SET undone_at = now()
  WHERE id = p_import_id AND account_id = my_admin_account() AND undone_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'nothing to take out' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT f.contact_id) INTO v_ids FROM form_leads f
  WHERE f.import_id = p_import_id AND f.made_contact
    AND NOT EXISTS (SELECT 1 FROM conversations x WHERE x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM deals x WHERE x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM contact_notes x WHERE x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM contact_calls x WHERE x.contact_id = f.contact_id)
    AND NOT EXISTS (SELECT 1 FROM form_leads x WHERE x.contact_id = f.contact_id AND x.import_id IS DISTINCT FROM p_import_id);
  DELETE FROM form_leads WHERE import_id = p_import_id
    AND (contact_id IS NULL OR NOT made_contact OR contact_id = ANY (coalesce(v_ids, '{}')));
  DELETE FROM contacts WHERE id = ANY (coalesce(v_ids, '{}'));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.undo_form_import(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_form_import(UUID) TO authenticated;

-- The history on the settings page: one page of it, and the numbers above.
CREATE OR REPLACE FUNCTION public.form_lead_history(p_page_id TEXT, p_kind TEXT, p_form_id TEXT, p_search TEXT,
                                                    p_tz TEXT, p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID := my_admin_account();
  v_today   TIMESTAMPTZ := date_trunc('day', now() AT TIME ZONE p_tz) AT TIME ZONE p_tz;
  v_search  TEXT := nullif(btrim(p_search), '');
  v_digits  TEXT := nullif(regexp_replace(p_search, '\D', '', 'g'), '');
BEGIN
  RETURN jsonb_build_object(
    'today', (SELECT count(*) FROM form_leads WHERE account_id = v_account AND page_id = p_page_id AND source = 'meta'
              AND contact_id IS NOT NULL AND import_id IS NULL AND created_at >= v_today),
    'failed', (SELECT count(*) FROM form_leads WHERE account_id = v_account AND page_id = p_page_id AND problem IS NOT NULL),
    'wait', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM created_at - lead_at)) FROM form_leads
             WHERE account_id = v_account AND page_id = p_page_id AND source = 'meta' AND via <> 'import' AND NOT is_test
               AND created_at >= now() - interval '7 days' AND created_at - lead_at < interval '1 day'),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.at DESC) FROM (
      SELECT * FROM (
        SELECT f.id, f.created_at AS at, f.lead_at, f.form_id, f.form_name, f.via, f.problem, f.typed_phone, f.answers, f.ad_name, f.adset_name, f.campaign_name,
          f.platform, f.consent, f.message->>'template' AS template, f.message_state, f.message_error, f.message_due_at,
          c.id AS contact_id, coalesce(c.name, (SELECT a->>'value' FROM jsonb_array_elements(f.answers) a WHERE a->>'name' IN ('full_name', 'first_name') LIMIT 1)) AS name,
          c.phone, (SELECT s.name FROM lead_stages s WHERE s.id = c.lead_stage_id) AS stage, member_name(c.owner_id) AS owner,
          k.due_at AS call_at, k.completed_at AS called_at, u.name AS automation,
          CASE WHEN f.is_test THEN 'test' WHEN f.problem IS NOT NULL THEN 'failed' ELSE 'ok' END AS kind,
          NULL::int AS found, NULL::int AS added, NULL::int AS known, NULL::timestamptz AS since, NULL::timestamptz AS until, NULL::timestamptz AS undone_at
        FROM form_leads f LEFT JOIN contacts c ON c.id = f.contact_id
        LEFT JOIN tasks k ON k.id = f.task_id LEFT JOIN automations u ON u.id = f.automation_id
        WHERE f.account_id = v_account AND f.page_id = p_page_id AND f.source = 'meta' AND (f.import_id IS NULL OR f.problem IS NOT NULL)
          AND (p_form_id IS NULL OR f.form_id = p_form_id)
        UNION ALL
        SELECT i.id, i.created_at, NULL, NULL, NULL, 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
          NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'old', i.found, i.added, i.known, i.since, i.until, i.undone_at
        FROM form_imports i
        WHERE i.account_id = v_account AND i.page_id = p_page_id AND (p_form_id IS NULL OR p_form_id = ANY (i.form_ids))) y
      WHERE (p_kind = 'all' OR y.kind = p_kind)
        AND (v_search IS NULL OR y.name ILIKE '%' || v_search || '%' OR regexp_replace(coalesce(y.phone, y.typed_phone), '\D', '', 'g') LIKE '%' || v_digits || '%')
      ORDER BY y.at DESC LIMIT least(p_limit, 5000) OFFSET p_offset) x), '[]'));
END;
$$;
REVOKE ALL ON FUNCTION public.form_lead_history(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.form_lead_history(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;

-- How many leads each form brought. Test leads do not count.
CREATE OR REPLACE FUNCTION public.form_lead_counts(p_page_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(jsonb_object_agg(form_id, n), '{}') FROM (
    SELECT form_id, count(*) AS n FROM form_leads
    WHERE account_id = my_admin_account() AND page_id = p_page_id AND source = 'meta' AND contact_id IS NOT NULL
      AND lead_at >= now() - interval '90 days'
    GROUP BY form_id) x;
$$;
REVOKE ALL ON FUNCTION public.form_lead_counts(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.form_lead_counts(TEXT) TO authenticated;

-- New answers go to a field from now on; this fills it for the leads already
-- here. p_fields: {question: custom field id}.
CREATE OR REPLACE FUNCTION public.fill_from_answers(p_account_id UUID, p_form_id TEXT, p_fields JSONB, p_overwrite BOOLEAN)
RETURNS INTEGER LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (f.contact_id, d.id) f.contact_id, d.id AS field_id, a->>'value' AS value
    FROM form_leads f CROSS JOIN LATERAL jsonb_array_elements(f.answers) a
    JOIN custom_fields d ON d.account_id = p_account_id AND d.id::text = p_fields->>(a->>'name')
    WHERE f.account_id = p_account_id AND f.form_id = p_form_id AND f.contact_id IS NOT NULL
    ORDER BY f.contact_id, d.id, f.lead_at DESC
  ), written AS (
    INSERT INTO contact_custom_values (contact_id, custom_field_id, value)
    SELECT contact_id, field_id, value FROM latest
    ON CONFLICT (contact_id, custom_field_id) DO UPDATE SET value = excluded.value
    WHERE p_overwrite OR coalesce(contact_custom_values.value, '') = ''
    RETURNING contact_id
  )
  SELECT count(DISTINCT contact_id)::int FROM written;
$$;
REVOKE ALL ON FUNCTION public.fill_from_answers(UUID, TEXT, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fill_from_answers(UUID, TEXT, JSONB, BOOLEAN) TO service_role;
