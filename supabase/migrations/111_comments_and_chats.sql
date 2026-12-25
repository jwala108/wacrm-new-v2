-- Comments that answer themselves, and more of Instagram and Messenger in
-- the Inbox.
--
-- * comment_rules: words in a comment, and what goes out by itself.
-- * comment_answers: one row for each comment a rule answers, so nobody is
--   answered twice and a later answer is not forgotten.
-- * messages.auto: which part of the CRM wrote a message by itself.
-- * contacts.said_phone: a phone number the person wrote in an Instagram or
--   Messenger chat.
-- * run_form_leads(): also wakes the app for a late message or answer.

CREATE TABLE IF NOT EXISTS comment_rules (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  page_id      TEXT NOT NULL REFERENCES meta_pages(page_id) ON DELETE CASCADE,
  is_on        BOOLEAN NOT NULL DEFAULT TRUE,
  words        TEXT[] NOT NULL CHECK (cardinality(words) BETWEEN 1 AND 50),
  exact        BOOLEAN NOT NULL DEFAULT FALSE,
  instagram    BOOLEAN NOT NULL DEFAULT TRUE,
  facebook     BOOLEAN NOT NULL DEFAULT TRUE,
  -- [{"id", "text", "image"}]. Empty: all posts, new ones too.
  posts        JSONB NOT NULL DEFAULT '[]',
  replies      TEXT[] NOT NULL DEFAULT '{}',
  like_it      BOOLEAN NOT NULL DEFAULT FALSE,
  private_text TEXT,
  button_text  TEXT,
  button_url   TEXT CHECK (button_url IS NULL OR button_url LIKE 'https://%'),
  wait_minutes INTEGER NOT NULL DEFAULT 0 CHECK (wait_minutes IN (0, 1, 5)),
  again        TEXT NOT NULL DEFAULT 'post' CHECK (again IN ('post', 'once', 'always')),
  first_only   BOOLEAN NOT NULL DEFAULT TRUE,
  tag_id       UUID REFERENCES tags(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comment_rules_page_idx ON comment_rules (page_id, created_at);
ALTER TABLE comment_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON comment_rules FROM anon, authenticated;
GRANT SELECT ON comment_rules TO authenticated;
GRANT ALL ON comment_rules TO service_role;
CREATE POLICY comment_rules_select ON comment_rules FOR SELECT USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS comment_answers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  rule_id         UUID NOT NULL REFERENCES comment_rules(id) ON DELETE CASCADE,
  comment_id      TEXT NOT NULL,
  post_id         TEXT,
  contact_id      UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  due_at          TIMESTAMPTZ NOT NULL,
  state           TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sending', 'sent', 'failed')),
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, comment_id)
);
CREATE INDEX IF NOT EXISTS comment_answers_due_idx ON comment_answers (due_at) WHERE state = 'waiting';
CREATE INDEX IF NOT EXISTS comment_answers_rule_idx ON comment_answers (rule_id, contact_id);
CREATE INDEX IF NOT EXISTS comment_answers_contact_idx ON comment_answers (contact_id);
CREATE INDEX IF NOT EXISTS comment_answers_conversation_idx ON comment_answers (conversation_id);
ALTER TABLE comment_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON comment_answers FROM anon, authenticated;
GRANT ALL ON comment_answers TO service_role;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS auto TEXT
  CONSTRAINT messages_auto_known CHECK (auto IN ('form', 'comment', 'private', 'first_reply', 'stop'));

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS said_phone TEXT,
  ADD COLUMN IF NOT EXISTS said_phone_at TIMESTAMPTZ;

-- Somebody asked for the older messages of this chat.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS old_read_at TIMESTAMPTZ;

-- Whether a rule may answer this comment, and the note that it does.
CREATE OR REPLACE FUNCTION public.plan_comment_answer(p_rule_id UUID, p_comment_id TEXT, p_post_id TEXT, p_contact_id UUID, p_conversation_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r    comment_rules;
  v_id UUID;
BEGIN
  SELECT * INTO r FROM comment_rules WHERE id = p_rule_id AND is_on;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- Two comments of one person at the same moment: one after the other.
  PERFORM pg_advisory_xact_lock(hashtextextended('comment' || p_contact_id, 0));
  IF r.again <> 'always' AND EXISTS (
    SELECT 1 FROM comment_answers a WHERE a.rule_id = r.id AND a.contact_id = p_contact_id AND a.state <> 'failed'
      AND (r.again = 'once' OR a.post_id IS NOT DISTINCT FROM p_post_id)) THEN
    RETURN NULL;
  END IF;
  INSERT INTO comment_answers (account_id, rule_id, comment_id, post_id, contact_id, conversation_id, due_at)
  VALUES (r.account_id, r.id, p_comment_id, p_post_id, p_contact_id, p_conversation_id, now() + make_interval(mins => r.wait_minutes))
  ON CONFLICT DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL AND r.tag_id IS NOT NULL THEN
    INSERT INTO contact_tags (contact_id, tag_id) VALUES (p_contact_id, r.tag_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.plan_comment_answer(UUID, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan_comment_answer(UUID, TEXT, TEXT, UUID, UUID) TO service_role;

-- Taken once, so never sent twice.
CREATE OR REPLACE FUNCTION public.take_comment_answers()
RETURNS SETOF comment_answers LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE comment_answers SET state = 'sending' WHERE id IN (
    SELECT w.id FROM comment_answers w JOIN accounts a ON a.id = w.account_id AND a.disabled_at IS NULL
    WHERE w.state = 'waiting' AND w.due_at <= now() ORDER BY w.due_at LIMIT 50 FOR UPDATE OF w SKIP LOCKED)
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.take_comment_answers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_comment_answers() TO service_role;

-- {rule id: {answered, numbers}}. A number counts when it was written after the answer.
CREATE OR REPLACE FUNCTION public.comment_rule_counts(p_page_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(jsonb_object_agg(rule_id, jsonb_build_object('answered', answered, 'numbers', numbers)), '{}') FROM (
    SELECT a.rule_id, count(*) AS answered,
      count(DISTINCT a.contact_id) FILTER (WHERE c.said_phone_at >= a.created_at) AS numbers
    FROM comment_answers a JOIN comment_rules r ON r.id = a.rule_id JOIN contacts c ON c.id = a.contact_id
    WHERE r.page_id = p_page_id AND r.account_id = my_admin_account() AND a.state = 'sent'
    GROUP BY a.rule_id) x;
$$;
REVOKE ALL ON FUNCTION public.comment_rule_counts(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comment_rule_counts(TEXT) TO authenticated;

-- "Give new chats to" one person, or several in turns.
CREATE OR REPLACE FUNCTION public.give_new_chat(p_page_id TEXT, p_contact_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  p    meta_pages;
  v_to UUID;
BEGIN
  SELECT * INTO p FROM meta_pages WHERE page_id = p_page_id FOR UPDATE;
  IF p.chats_to->>'kind' NOT IN ('person', 'turns')
     OR NOT EXISTS (SELECT 1 FROM contacts WHERE id = p_contact_id AND account_id = p.account_id AND owner_id IS NULL) THEN
    RETURN NULL;
  END IF;
  v_to := next_person(p.account_id, p.chats_to->'people', p.chats_last_user);
  IF v_to IS NOT NULL THEN
    PERFORM move_lead(p_contact_id, v_to, 'given');
    UPDATE meta_pages SET chats_last_user = v_to WHERE id = p.id;
  END IF;
  RETURN v_to;
END;
$$;
REVOKE ALL ON FUNCTION public.give_new_chat(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.give_new_chat(TEXT, UUID) TO service_role;

-- A Page that gives its chats to somebody itself does not use the sharing
-- rules. Added to the function as it is, so nothing newer in it gets lost.
DO $$
DECLARE
  v_def TEXT := pg_get_functiondef('public.share_on_message()'::regprocedure);
  v_new TEXT;
BEGIN
  IF v_def LIKE '%chats_to%' THEN
    RETURN;
  END IF;
  v_new := replace(v_def, E'  v_rules := lead_rules(NEW.account_id);\n', $add$  IF NEW.channel <> 'whatsapp' AND NEW.assigned_agent_id IS NULL AND EXISTS (
    SELECT 1 FROM contacts c JOIN meta_pages p ON p.page_id = c.meta_page_id AND p.account_id = c.account_id
    WHERE c.id = NEW.contact_id AND p.chats_to->>'kind' <> 'rules') THEN
    RETURN NULL;
  END IF;
  v_rules := lead_rules(NEW.account_id);
$add$);
  IF v_new = v_def THEN
    RAISE EXCEPTION 'share_on_message has changed: add the chats_to check by hand';
  END IF;
  EXECUTE v_new;
END;
$$;

-- Meta says up to when a chat was read or delivered, not which messages.
CREATE OR REPLACE FUNCTION public.mark_chat_seen(p_account_id UUID, p_contact_id UUID, p_status TEXT, p_until TIMESTAMPTZ)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE messages m SET status = p_status FROM conversations v
  WHERE v.contact_id = p_contact_id AND v.account_id = p_account_id AND m.conversation_id = v.id
    AND m.sender_type <> 'customer' AND m.message_id NOT LIKE 'wamid.%' AND m.about->>'kind' IS DISTINCT FROM 'comment'
    AND m.created_at <= p_until AND m.created_at > p_until - interval '30 days'
    AND (m.status = 'sent' OR (m.status = 'delivered' AND p_status = 'read'));
$$;
REVOKE ALL ON FUNCTION public.mark_chat_seen(UUID, UUID, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_chat_seen(UUID, UUID, TEXT, TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.run_form_leads()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Half a minute less: a check that started late must not skip a turn.
  IF EXISTS (SELECT 1 FROM meta_pages p JOIN accounts a ON a.id = p.account_id AND a.disabled_at IS NULL
             WHERE (p.leads_on AND coalesce(p.leads_tried_at, '-infinity') < now() - make_interval(mins => p.check_minutes) + interval '30 seconds')
                OR (p.connected_at IS NULL AND (p.leads_on OR p.messages_on OR p.instagram_on OR p.comments_on)))
     OR EXISTS (SELECT 1 FROM form_leads WHERE message_state = 'waiting' AND message_due_at <= now())
     OR EXISTS (SELECT 1 FROM comment_answers WHERE state = 'waiting' AND due_at <= now()) THEN
    PERFORM call_app('/api/meta-pages/cron');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.run_form_leads() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('wacrm-form-leads', '* * * * *', 'SELECT public.run_form_leads()');
  END IF;
END;
$$;

-- Voice notes for Instagram and Messenger, which take no Ogg.
UPDATE storage.buckets SET allowed_mime_types = array_append(allowed_mime_types, 'audio/wav')
WHERE id = 'chat-media' AND NOT 'audio/wav' = ANY (allowed_mime_types);
