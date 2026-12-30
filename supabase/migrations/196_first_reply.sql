-- ============================================================
-- 196: First reply
--
-- One message by itself when a customer goes quiet, per lead stage: some
-- time after THEIR last message, in working hours, and always inside
-- WhatsApp's 24 hours. What comes after that is for the drip campaigns.
-- The database decides who gets it and when; the app only sends.
-- ============================================================

CREATE TABLE IF NOT EXISTS first_replies (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  stage_id     UUID NOT NULL UNIQUE REFERENCES lead_stages(id) ON DELETE CASCADE,
  is_on        BOOLEAN NOT NULL DEFAULT FALSE,
  -- At most 23 hours: a message must still fit before the 24 hours end.
  wait_minutes INTEGER NOT NULL DEFAULT 240 CHECK (wait_minutes BETWEEN 1 AND 1380),
  -- 0 = Sunday.
  send_days    INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5,6}'
    CHECK (cardinality(send_days) > 0 AND send_days <@ '{0,1,2,3,4,5,6}'),
  send_from    TIME NOT NULL DEFAULT '10:00',
  send_to      TIME NOT NULL DEFAULT '19:00',
  timezone     TEXT NOT NULL DEFAULT 'UTC',
  kind         TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'ai', 'template')),
  -- {name} becomes the customer's name.
  body         TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 1000),
  buttons      TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(buttons) <= 3),
  -- What the AI should say.
  hint         TEXT NOT NULL DEFAULT '' CHECK (length(hint) <= 500),
  -- As in drip_campaigns.steps, see drip_message_ok().
  template     JSONB,
  -- Only customers who write after this get it.
  turned_on_at TIMESTAMPTZ,
  -- Why nothing is going out. Cleared by the next message that goes through.
  problem      TEXT,
  retry_at     TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (send_from < send_to)
);
CREATE INDEX IF NOT EXISTS idx_first_replies_account ON first_replies (account_id);

-- A row is written before the message goes, so a person never gets it twice.
CREATE TABLE IF NOT EXISTS first_reply_sends (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  first_reply_id  UUID NOT NULL REFERENCES first_replies(id) ON DELETE CASCADE,
  contact_id      UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- Both empty: still on its way, or not known whether it went out.
  wamid           TEXT,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (first_reply_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_first_reply_sends_contact ON first_reply_sends (contact_id, created_at DESC);

ALTER TABLE first_replies     ENABLE ROW LEVEL SECURITY;
ALTER TABLE first_reply_sends ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS first_replies_select ON first_replies;
CREATE POLICY first_replies_select ON first_replies FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS first_replies_insert ON first_replies;
CREATE POLICY first_replies_insert ON first_replies FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS first_replies_update ON first_replies;
CREATE POLICY first_replies_update ON first_replies FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS first_replies_delete ON first_replies;
CREATE POLICY first_replies_delete ON first_replies FOR DELETE USING (is_account_member(account_id, 'admin'));
REVOKE ALL ON TABLE first_replies, first_reply_sends FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE first_replies TO authenticated;
GRANT ALL ON TABLE first_replies, first_reply_sends TO service_role;

CREATE OR REPLACE FUNCTION public.first_replies_check()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.account_id := OLD.account_id;
    NEW.updated_at := now();
    IF current_user = 'authenticated' THEN
      NEW.turned_on_at := OLD.turned_on_at;
      -- Saved again: try again at once.
      NEW.problem := NULL;
      NEW.retry_at := NULL;
    END IF;
  ELSIF current_user = 'authenticated' THEN
    NEW.turned_on_at := NULL;
    NEW.problem := NULL;
    NEW.retry_at := NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM lead_stages WHERE id = NEW.stage_id AND account_id = NEW.account_id) THEN
    RAISE EXCEPTION 'this stage is not in the account' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'unknown time zone' USING ERRCODE = '22023';
  END IF;
  -- WhatsApp's rules for buttons.
  IF EXISTS (SELECT 1 FROM unnest(NEW.buttons) b WHERE b IS NULL OR length(btrim(b)) NOT BETWEEN 1 AND 20)
     OR (SELECT count(DISTINCT lower(btrim(b))) FROM unnest(NEW.buttons) b) <> cardinality(NEW.buttons) THEN
    RAISE EXCEPTION 'buttons need 1 to 20 letters and different words' USING ERRCODE = '22023';
  END IF;

  IF NEW.is_on THEN
    IF NEW.kind = 'text' AND btrim(NEW.body) = '' THEN
      RAISE EXCEPTION 'the message is empty' USING ERRCODE = '22023';
    END IF;
    -- Not on every change: a template that Meta pauses later must not block
    -- the other settings.
    IF NEW.kind = 'template'
       AND (TG_OP = 'INSERT' OR NOT OLD.is_on OR OLD.kind <> 'template' OR NEW.template IS DISTINCT FROM OLD.template)
       AND NOT coalesce(drip_message_ok(NEW.account_id, NEW.template), FALSE) THEN
      RAISE EXCEPTION 'the message needs an approved template' USING ERRCODE = '22023';
    END IF;
    IF TG_OP = 'INSERT' OR NOT OLD.is_on OR NEW.turned_on_at IS NULL THEN
      NEW.turned_on_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS first_replies_check ON first_replies;
CREATE TRIGGER first_replies_check BEFORE INSERT OR UPDATE ON first_replies
  FOR EACH ROW EXECUTE FUNCTION public.first_replies_check();

-- When the message goes, or NULL when no working time is left inside the 24
-- hours. The same rule as planFirstReply() in src/lib/first-reply/plan.ts.
CREATE OR REPLACE FUNCTION public.first_reply_at(
  p_last TIMESTAMPTZ, p_wait INTEGER, p_days INTEGER[], p_from TIME, p_to TIME, p_tz TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE
  v_safe TIMESTAMPTZ := p_last + INTERVAL '23 hours';
  v_at   TIMESTAMPTZ := next_open_time(p_last + make_interval(mins => p_wait), p_days, p_from, p_to, p_tz);
  v_day  DATE := (v_safe AT TIME ZONE p_tz)::date;
BEGIN
  IF v_at <= v_safe THEN
    RETURN v_at;
  END IF;
  -- The next working time is too late: take the last one before the end.
  FOR i IN 0..1 LOOP
    v_at := least(((v_day - i) + p_to) AT TIME ZONE p_tz - INTERVAL '30 minutes', v_safe);
    IF EXTRACT(DOW FROM v_day - i)::int = ANY (p_days)
       AND v_at >= ((v_day - i) + p_from) AT TIME ZONE p_tz AND v_at >= p_last + INTERVAL '1 hour' THEN
      RETURN v_at;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

-- With p_send_id: that one message, already handed out, if it is still wanted.
CREATE OR REPLACE FUNCTION public.first_replies_due(p_send_id UUID DEFAULT NULL)
RETURNS TABLE (first_reply_id UUID, account_id UUID, contact_id UUID, conversation_id UUID, last_inbound_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT k.id, k.account_id, c.id, v.id, v.last_inbound_at
  FROM first_replies k
  JOIN accounts a ON a.id = k.account_id AND a.disabled_at IS NULL
  JOIN contacts c ON c.account_id = k.account_id AND c.lead_stage_id = k.stage_id
    AND c.deleted_at IS NULL AND c.opted_out_at IS NULL AND c.blocked_at IS NULL
    AND (c.phone <> '' OR c.wa_user_id IS NOT NULL)
  JOIN conversations v ON v.contact_id = c.id AND v.account_id = k.account_id
    AND v.channel = 'whatsapp' AND v.trashed_at IS NULL AND v.status <> 'closed'
  WHERE (p_send_id IS NULL OR (k.id, c.id) = (SELECT o.first_reply_id, o.contact_id FROM first_reply_sends o WHERE o.id = p_send_id))
    AND k.is_on AND (k.retry_at IS NULL OR k.retry_at <= now())
    AND v.last_inbound_at >= k.turned_on_at
    -- A quarter of an hour spare, so it cannot arrive too late.
    AND v.last_inbound_at > now() - INTERVAL '23 hours 45 minutes'
    AND first_reply_at(v.last_inbound_at, k.wait_minutes, k.send_days, k.send_from, k.send_to, k.timezone) <= now()
    -- Also when somebody was moved to this stage late in the evening.
    AND next_open_time(now(), k.send_days, k.send_from, k.send_to, k.timezone) <= now()
    -- Not right behind an answer that came late.
    AND v.last_outbound_at <= now() - make_interval(mins => least(k.wait_minutes, 60))
    AND NOT chat_waits_for_us(v)
    -- Once to a person, and one for each time they go quiet, also after a move to another stage.
    AND NOT EXISTS (SELECT 1 FROM first_reply_sends s
                    WHERE s.contact_id = c.id AND s.id IS DISTINCT FROM p_send_id
                      AND (s.first_reply_id = k.id OR s.created_at > v.last_inbound_at))
    -- Something else is planned for them.
    AND NOT EXISTS (SELECT 1 FROM follow_ups f WHERE f.contact_id = c.id AND f.status IN ('waiting', 'sending'))
    AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.contact_id = c.id AND t.completed_at IS NULL AND t.due_at > now())
    -- Over a limit, or the AI is not in the plan.
    AND NOT EXISTS (SELECT 1 FROM spend_limits l WHERE l.account_id = k.account_id
                    AND (l.whatsapp_stopped OR (k.kind = 'ai' AND l.ai_stopped)))
    AND (k.kind <> 'ai' OR feature_on(k.account_id, 'ai_replies'))
  ORDER BY v.last_inbound_at;
$$;

CREATE OR REPLACE FUNCTION public.take_due_first_replies(p_limit INTEGER)
RETURNS TABLE (
  send_id UUID, account_id UUID, contact_id UUID, conversation_id UUID, user_id UUID, last_inbound_at TIMESTAMPTZ,
  kind TEXT, body TEXT, buttons TEXT[], hint TEXT, template JSONB
)
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  WITH due AS (SELECT * FROM first_replies_due() LIMIT p_limit),
  mine AS (
    INSERT INTO first_reply_sends AS s (account_id, first_reply_id, contact_id)
    SELECT d.account_id, d.first_reply_id, d.contact_id FROM due d
    ON CONFLICT DO NOTHING
    RETURNING s.id, s.contact_id, s.first_reply_id)
  SELECT m.id, d.account_id, d.contact_id, d.conversation_id, a.owner_user_id, d.last_inbound_at,
         k.kind, k.body, k.buttons, k.hint, k.template
  FROM mine m
  JOIN due d ON d.contact_id = m.contact_id AND d.first_reply_id = m.first_reply_id
  JOIN first_replies k ON k.id = m.first_reply_id
  JOIN accounts a ON a.id = d.account_id;
$$;

-- p_outcome as in settle_drip_send(), and 'no_longer_due': something
-- changed before it went, so it was not sent and may go another time.
CREATE OR REPLACE FUNCTION public.settle_first_reply(p_send_id UUID, p_outcome TEXT, p_wamid TEXT, p_error TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  d first_reply_sends;
  k first_replies;
BEGIN
  SELECT * INTO d FROM first_reply_sends WHERE id = p_send_id AND wamid IS NULL AND error IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT * INTO k FROM first_replies WHERE id = d.first_reply_id FOR UPDATE;
  IF p_outcome = 'refused' THEN
    -- If it just went to someone else, it is this person.
    p_outcome := CASE WHEN EXISTS (
      SELECT 1 FROM first_reply_sends o WHERE o.first_reply_id = k.id AND o.wamid IS NOT NULL
        AND o.created_at > now() - INTERVAL '1 hour'
    ) THEN 'failed' ELSE 'blocked' END;
  END IF;

  IF p_outcome = 'sent' THEN
    UPDATE first_reply_sends SET wamid = p_wamid WHERE id = d.id;
    UPDATE first_replies SET problem = NULL, retry_at = NULL WHERE id = k.id AND problem IS NOT NULL;
  ELSIF p_outcome = 'no_longer_due' THEN
    DELETE FROM first_reply_sends WHERE id = d.id;
  ELSIF p_outcome = 'blocked' THEN
    -- Nothing goes out for anyone. Tried again as long as the 24 hours last.
    DELETE FROM first_reply_sends WHERE id = d.id;
    UPDATE first_replies SET problem = left(coalesce(p_error, 'WhatsApp did not accept it'), 500),
      retry_at = now() + INTERVAL '15 minutes' WHERE id = k.id;
    IF k.problem IS NULL THEN
      INSERT INTO notifications (account_id, user_id, type, title, body)
      SELECT a.id, a.owner_user_id, 'first_reply_problem', 'A first reply is not sending', s.name
      FROM accounts a JOIN lead_stages s ON s.id = k.stage_id WHERE a.id = k.account_id;
    END IF;
  ELSE
    -- 'failed' for this person, or 'uncertain': never a second try.
    UPDATE first_reply_sends SET error = left(coalesce(p_error, p_outcome), 500) WHERE id = d.id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.run_first_replies()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM first_replies_due()) THEN
    PERFORM call_app('/api/first-reply/cron');
  END IF;
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['first_replies_due(UUID)', 'take_due_first_replies(INTEGER)', 'run_first_replies()',
                           'settle_first_reply(UUID, TEXT, TEXT, TEXT)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

SELECT cron.schedule('wacrm-first-reply', '* * * * *', 'SELECT public.run_first_replies()');

-- What the new parts need elsewhere ---------------------------
ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'stage_check', 'lead_score', 'day_read', 'test_chat', 'first_reply'));

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'conversation_assigned', 'ai_handover', 'ai_failed', 'task_due', 'task_assigned', 'needs_you', 'drip_problem', 'hot_lead',
  'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no', 'leads_stopped', 'leads_quiet', 'lead_failed', 'form_new',
  'leads_unmessaged', 'message_failed', 'features_changed', 'first_reply_problem'));

-- A set-up copied into another client takes them along, switched off.
DO $$
DECLARE
  v_def  TEXT := pg_get_functiondef('public.copy_setup(uuid, uuid)'::regprocedure);
  v_here TEXT := 'UPDATE accounts t SET office_hours';
  v_new  TEXT := 'INSERT INTO first_replies (account_id, stage_id, wait_minutes, send_days, send_from, send_to, timezone, kind, body, buttons, hint, template)
  SELECT p_to, (v_ids->>fr.stage_id::text)::uuid, fr.wait_minutes, fr.send_days, fr.send_from, fr.send_to, fr.timezone, fr.kind, fr.body, fr.buttons, fr.hint,
    CASE WHEN fr.template IS NOT NULL THEN swap_ids(fr.template, v_ids) END
  FROM first_replies fr WHERE fr.account_id = p_from AND v_ids ? fr.stage_id::text
  ON CONFLICT (stage_id) DO NOTHING;

  ';
BEGIN
  IF position('INTO first_replies' IN v_def) > 0 THEN RETURN; END IF;
  IF position(v_here IN v_def) = 0 THEN RAISE EXCEPTION 'copy_setup() does not look as expected'; END IF;
  EXECUTE replace(v_def, v_here, v_new || v_here);
END $$;

-- Joining another account deletes the old one, which must not take these with it.
DO $$
DECLARE
  v_def  TEXT := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
  v_last TEXT := 'UNION ALL SELECT 1 FROM drip_campaigns WHERE account_id = v_old_account_id';
  v_new  TEXT := 'UNION ALL SELECT 1 FROM first_replies WHERE account_id = v_old_account_id';
BEGIN
  IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
  IF position(v_last IN v_def) = 0 THEN RAISE EXCEPTION 'redeem_invitation() is not as expected'; END IF;
  EXECUTE replace(v_def, v_last, v_last || E'\n    ' || v_new);
END $$;
