-- Drip campaigns, messages on a chosen day, and the "Needs you" list.
--
-- One rule runs through this file: an open lead never drops out of sight.
-- It is waiting for a campaign message, for a message on a chosen day, or
-- it is on the "Needs you" list for a person. The database decides who
-- gets what and when; the app only sends.

-- ------------------------------------------------------------
-- Tables
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drip_campaigns (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'on', 'off')),
  -- [{ "wait_days": 1, "message": {...} | null }], see drip_message_ok().
  steps                JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(steps) = 'array'),
  stage_ids            UUID[] NOT NULL DEFAULT '{}',
  -- FALSE: only people who go quiet after the campaign is turned on.
  include_quiet        BOOLEAN NOT NULL DEFAULT FALSE,
  stop_on_stage_change BOOLEAN NOT NULL DEFAULT TRUE,
  -- 0 = Sunday.
  send_days            INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
  send_from            TIME NOT NULL DEFAULT '10:00',
  send_to              TIME NOT NULL DEFAULT '19:00',
  timezone             TEXT NOT NULL DEFAULT 'UTC',
  -- NULL = the same person never starts it twice.
  restart_after_days   INTEGER DEFAULT 30 CHECK (restart_after_days BETWEEN 1 AND 365),
  turned_on_at         TIMESTAMPTZ,
  -- Why nothing is going out, e.g. a paused template. Cleared by the next
  -- message that goes through.
  problem              TEXT,
  created_by           UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (send_from < send_to)
);
CREATE INDEX IF NOT EXISTS idx_drip_campaigns_account ON drip_campaigns (account_id, created_at);

CREATE TABLE IF NOT EXISTS drip_enrollments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id     UUID NOT NULL REFERENCES drip_campaigns(id) ON DELETE CASCADE,
  contact_id      UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'replied', 'ended')),
  end_reason      TEXT CHECK (end_reason IN
    ('no_reply', 'opted_out', 'stage', 'taken_out', 'failed', 'date_set', 'deleted')),
  -- How many messages went out.
  step            INTEGER NOT NULL DEFAULT 0,
  retries         INTEGER NOT NULL DEFAULT 0,
  next_at         TIMESTAMPTZ NOT NULL,
  claimed_at      TIMESTAMPTZ,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at        TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_drip_enrollments_one_waiting
  ON drip_enrollments (contact_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_drip_enrollments_due
  ON drip_enrollments (next_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_drip_enrollments_campaign
  ON drip_enrollments (campaign_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_drip_enrollments_contact
  ON drip_enrollments (contact_id, campaign_id);

CREATE TABLE IF NOT EXISTS drip_sends (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id   UUID NOT NULL REFERENCES drip_campaigns(id) ON DELETE CASCADE,
  enrollment_id UUID NOT NULL REFERENCES drip_enrollments(id) ON DELETE CASCADE,
  -- 1 = first message.
  step          INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  wamid         TEXT,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_drip_sends_wamid ON drip_sends (wamid) WHERE wamid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_drip_sends_campaign ON drip_sends (campaign_id, step);
CREATE INDEX IF NOT EXISTS idx_drip_sends_enrollment ON drip_sends (enrollment_id);

-- The message that goes on a day the customer names. No row = off.
CREATE TABLE IF NOT EXISTS follow_up_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  message    JSONB,
  send_time  TIME NOT NULL DEFAULT '11:00',
  timezone   TEXT NOT NULL DEFAULT 'UTC',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS follow_ups (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id     UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  send_at        TIMESTAMPTZ NOT NULL,
  message        JSONB NOT NULL,
  set_by         TEXT NOT NULL CHECK (set_by IN ('ai', 'member')),
  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- What the customer wrote that this day comes from.
  customer_words TEXT,
  status         TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'sending', 'sent', 'cancelled', 'failed')),
  claimed_at     TIMESTAMPTZ,
  sent_at        TIMESTAMPTZ,
  wamid          TEXT,
  error          TEXT,
  -- Looked at once, two days after sending, whether an answer came.
  checked_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_follow_ups_one_waiting
  ON follow_ups (contact_id) WHERE status IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS idx_follow_ups_due ON follow_ups (send_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_follow_ups_contact ON follow_ups (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follow_ups_wamid ON follow_ups (wamid) WHERE wamid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_ups_to_check
  ON follow_ups (sent_at) WHERE status = 'sent' AND checked_at IS NULL;

CREATE TABLE IF NOT EXISTS needs_you (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id      UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  reason          TEXT NOT NULL CHECK (reason IN (
    'no_reply', 'unanswered', 'not_delivered', 'opted_out', 'taken_out', 'quiet_again',
    'no_contact', 'date_no_reply', 'already_chatting', 'other_date')),
  detail          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  nudged_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_needs_you_one_open
  ON needs_you (contact_id) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_needs_you_account_open
  ON needs_you (account_id, created_at) WHERE resolved_at IS NULL;

-- The last message from our side, whoever or whatever sent it.
-- last_reply_at (059) leaves out flows, automations and campaigns.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_outbound_at TIMESTAMPTZ;
ALTER TABLE conversations DISABLE TRIGGER set_updated_at;
UPDATE conversations v SET last_outbound_at = m.latest
FROM (
  SELECT conversation_id, max(created_at) AS latest FROM messages
  WHERE sender_type <> 'customer' AND status <> 'failed' GROUP BY conversation_id
) m
WHERE m.conversation_id = v.id AND v.last_outbound_at IS NULL;
ALTER TABLE conversations ENABLE TRIGGER set_updated_at;

-- When the check below last ran, so the page can warn if it stands still.
ALTER TABLE app_runtime ADD COLUMN IF NOT EXISTS follow_ups_checked_at TIMESTAMPTZ;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_handover', 'ai_failed', 'task_due',
                  'task_assigned', 'needs_you', 'drip_problem'));
CREATE INDEX IF NOT EXISTS idx_notifications_ai_failed
  ON notifications (conversation_id, created_at) WHERE type = 'ai_failed';

-- ------------------------------------------------------------
-- Row security: members read; campaigns and the day message are edited
-- directly, everything else changes through the functions below.
-- ------------------------------------------------------------
ALTER TABLE drip_campaigns     ENABLE ROW LEVEL SECURITY;
ALTER TABLE drip_enrollments   ENABLE ROW LEVEL SECURITY;
ALTER TABLE drip_sends         ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_up_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_ups         ENABLE ROW LEVEL SECURITY;
ALTER TABLE needs_you          ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS drip_campaigns_select ON drip_campaigns;
CREATE POLICY drip_campaigns_select ON drip_campaigns FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS drip_campaigns_insert ON drip_campaigns;
CREATE POLICY drip_campaigns_insert ON drip_campaigns FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS drip_campaigns_update ON drip_campaigns;
CREATE POLICY drip_campaigns_update ON drip_campaigns FOR UPDATE
  USING (is_account_member(account_id, 'agent')) WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS drip_campaigns_delete ON drip_campaigns;
CREATE POLICY drip_campaigns_delete ON drip_campaigns FOR DELETE
  USING (is_account_member(account_id, 'agent') AND status <> 'on');

DROP POLICY IF EXISTS follow_up_settings_select ON follow_up_settings;
CREATE POLICY follow_up_settings_select ON follow_up_settings FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS follow_up_settings_insert ON follow_up_settings;
CREATE POLICY follow_up_settings_insert ON follow_up_settings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS follow_up_settings_update ON follow_up_settings;
CREATE POLICY follow_up_settings_update ON follow_up_settings FOR UPDATE
  USING (is_account_member(account_id, 'agent')) WITH CHECK (is_account_member(account_id, 'agent'));

-- The contact lookup runs under the caller's row security, as for tasks.
DROP POLICY IF EXISTS drip_enrollments_select ON drip_enrollments;
CREATE POLICY drip_enrollments_select ON drip_enrollments FOR SELECT USING (
  is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = drip_enrollments.contact_id));
DROP POLICY IF EXISTS follow_ups_select ON follow_ups;
CREATE POLICY follow_ups_select ON follow_ups FOR SELECT USING (
  is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = follow_ups.contact_id));
DROP POLICY IF EXISTS needs_you_select ON needs_you;
CREATE POLICY needs_you_select ON needs_you FOR SELECT USING (
  is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = needs_you.contact_id));

REVOKE ALL ON TABLE drip_campaigns, drip_enrollments, drip_sends, follow_up_settings,
  follow_ups, needs_you FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE drip_campaigns TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE follow_up_settings TO authenticated;
GRANT SELECT ON TABLE drip_enrollments, follow_ups, needs_you TO authenticated;
GRANT ALL ON TABLE drip_campaigns, drip_enrollments, drip_sends, follow_up_settings,
  follow_ups, needs_you TO service_role;

-- ------------------------------------------------------------
-- Small helpers
-- ------------------------------------------------------------

-- A message: { "template": name, "language": code, "variables": { key:
-- { "type": "static"|"field"|"custom_field"|"follow_up_date", "value" } },
-- "header_media_url": url }.
CREATE OR REPLACE FUNCTION public.drip_message_ok(p_account_id UUID, p_message JSONB)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM message_templates t
    WHERE t.account_id = p_account_id
      AND t.name = p_message->>'template'
      AND t.language = p_message->>'language'
      AND upper(t.status) = 'APPROVED'
  );
$$;

-- `p_at`, or the next moment the campaign may send.
CREATE OR REPLACE FUNCTION public.next_open_time(
  p_at TIMESTAMPTZ, p_days INTEGER[], p_from TIME, p_to TIME, p_tz TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE
  v_local TIMESTAMP := p_at AT TIME ZONE p_tz;
  v_day   DATE := v_local::date;
BEGIN
  FOR i IN 0..7 LOOP
    IF EXTRACT(DOW FROM v_day + i)::int = ANY (p_days) THEN
      IF i > 0 OR v_local::time < p_from THEN
        RETURN ((v_day + i) + p_from) AT TIME ZONE p_tz;
      ELSIF v_local::time < p_to THEN
        RETURN p_at;
      END IF;
    END IF;
  END LOOP;
  RETURN p_at;
END;
$$;

-- TRUE while the customer is owed an answer. "The team will reply", sent
-- at a handover or when the AI failed, is not that answer.
CREATE OR REPLACE FUNCTION public.chat_waits_for_us(v conversations)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.last_inbound_at IS NOT NULL AND (
    v.last_outbound_at IS NULL
    OR v.last_outbound_at < v.last_inbound_at
    OR (
      ((v.ai_autoreply_disabled AND v.ai_handoff_summary IS NOT NULL
        AND v.ai_paused_at >= v.last_inbound_at)
       OR EXISTS (SELECT 1 FROM notifications n
                  WHERE n.conversation_id = v.id AND n.type = 'ai_failed'
                    AND n.created_at >= v.last_inbound_at))
      AND NOT EXISTS (SELECT 1 FROM messages m
                      WHERE m.conversation_id = v.id AND m.sender_type = 'agent'
                        AND m.status <> 'failed' AND m.created_at >= v.last_inbound_at)
    )
  );
$$;

-- Put a lead on the "Needs you" list and tell whoever looks after it. A
-- lead is there once; a later reason replaces the earlier one.
CREATE OR REPLACE FUNCTION public.raise_need(p_contact_id UUID, p_reason TEXT, p_detail TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_new BOOLEAN;
  v_row needs_you;
BEGIN
  INSERT INTO needs_you (account_id, contact_id, conversation_id, reason, detail)
  SELECT c.account_id, c.id,
         (SELECT v.id FROM conversations v
          WHERE v.contact_id = c.id AND v.account_id = c.account_id
          ORDER BY v.last_message_at DESC NULLS LAST LIMIT 1),
         p_reason, left(p_detail, 500)
  FROM contacts c
  LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
  WHERE c.id = p_contact_id AND c.deleted_at IS NULL AND s.kind IS DISTINCT FROM 'closed'
  ON CONFLICT (contact_id) WHERE resolved_at IS NULL
  DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail
  RETURNING (xmax = 0) INTO v_new;
  IF NOT coalesce(v_new, FALSE) THEN
    RETURN;
  END IF;

  SELECT * INTO v_row FROM needs_you WHERE contact_id = p_contact_id AND resolved_at IS NULL;
  INSERT INTO notifications (account_id, user_id, type, contact_id, conversation_id, title, body)
  SELECT v_row.account_id,
         coalesce(v.assigned_agent_id, c.owner_id, a.owner_user_id),
         'needs_you', c.id, v_row.conversation_id, 'Needs you', p_reason
  FROM contacts c
  JOIN accounts a ON a.id = c.account_id
  LEFT JOIN conversations v ON v.id = v_row.conversation_id
  WHERE c.id = p_contact_id
    -- Many at once (an old import, say): the list and the daily reminder
    -- cover the rest.
    AND (SELECT count(*) FROM notifications x
         WHERE x.account_id = v_row.account_id AND x.type = 'needs_you'
           AND x.created_at > now() - INTERVAL '1 hour') < 10;
END;
$$;

CREATE OR REPLACE FUNCTION public.end_drip(p_enrollment_id UUID, p_status TEXT, p_reason TEXT)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE drip_enrollments
  SET status = p_status, end_reason = p_reason, ended_at = now(), claimed_at = NULL
  WHERE id = p_enrollment_id AND status = 'waiting';
$$;

-- Everything planned for a lead stops: closed or deleted.
CREATE OR REPLACE FUNCTION public.stop_following_up(p_contact_id UUID, p_reason TEXT)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE drip_enrollments
  SET status = 'ended', end_reason = p_reason, ended_at = now(), claimed_at = NULL
  WHERE contact_id = p_contact_id AND status = 'waiting';
  UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = p_contact_id AND status = 'waiting';
  UPDATE needs_you SET resolved_at = now() WHERE contact_id = p_contact_id AND resolved_at IS NULL;
$$;

-- ------------------------------------------------------------
-- What a change elsewhere means here
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.drip_campaigns_check()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  v_step JSONB;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.account_id := OLD.account_id;
    IF current_user = 'authenticated' THEN
      NEW.turned_on_at := OLD.turned_on_at;
      NEW.problem := OLD.problem;
    END IF;
    NEW.updated_at := now();
  ELSIF current_user = 'authenticated' THEN
    NEW.status := 'draft';
    NEW.turned_on_at := NULL;
    NEW.problem := NULL;
    NEW.created_by := auth.uid();
  END IF;

  IF jsonb_array_length(NEW.steps) > 5 THEN
    RAISE EXCEPTION 'a campaign has at most 5 messages' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'unknown time zone' USING ERRCODE = '22023';
  END IF;

  IF NEW.status = 'on' THEN
    IF jsonb_array_length(NEW.steps) = 0 THEN
      RAISE EXCEPTION 'the campaign has no message' USING ERRCODE = '22023';
    END IF;
    IF NOT NEW.send_days && '{0,1,2,3,4,5,6}' THEN
      RAISE EXCEPTION 'the campaign has no sending day' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM lead_stages
      WHERE account_id = NEW.account_id AND kind = 'open' AND id = ANY (NEW.stage_ids)
    ) THEN
      RAISE EXCEPTION 'the campaign has no lead stage' USING ERRCODE = '22023';
    END IF;
    FOR v_step IN SELECT value FROM jsonb_array_elements(NEW.steps) LOOP
      IF coalesce((v_step->>'wait_days')::int, 0) NOT BETWEEN 1 AND 60 THEN
        RAISE EXCEPTION 'the wait must be 1 to 60 days' USING ERRCODE = '22023';
      END IF;
      -- Only when turned on or edited: a template that Meta pauses later
      -- must not block other changes to the row.
      IF (TG_OP = 'INSERT' OR OLD.status <> 'on' OR NEW.steps IS DISTINCT FROM OLD.steps)
         AND NOT drip_message_ok(NEW.account_id, v_step->'message') THEN
        RAISE EXCEPTION 'a message needs an approved template' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    NEW.turned_on_at := coalesce(NEW.turned_on_at, now());
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS drip_campaigns_check ON drip_campaigns;
CREATE TRIGGER drip_campaigns_check BEFORE INSERT OR UPDATE ON drip_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.drip_campaigns_check();

CREATE OR REPLACE FUNCTION public.follow_up_settings_check()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF NEW.enabled AND NOT coalesce(drip_message_ok(NEW.account_id, NEW.message), FALSE)
     AND (TG_OP = 'INSERT' OR NOT OLD.enabled OR NEW.message IS DISTINCT FROM OLD.message) THEN
    RAISE EXCEPTION 'the message needs an approved template' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'unknown time zone' USING ERRCODE = '22023';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS follow_up_settings_check ON follow_up_settings;
CREATE TRIGGER follow_up_settings_check BEFORE INSERT OR UPDATE ON follow_up_settings
  FOR EACH ROW EXECUTE FUNCTION public.follow_up_settings_check();

-- A message of ours came back undelivered. Campaign: one more try after a
-- day, because WhatsApp limits how many marketing messages a person gets.
CREATE OR REPLACE FUNCTION public.follow_up_undelivered(p_wamid TEXT, p_error TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_send    drip_sends;
  v_contact UUID;
BEGIN
  UPDATE drip_sends SET status = 'failed', error = left(p_error, 500)
  WHERE wamid = p_wamid AND status = 'sent' RETURNING * INTO v_send;
  IF FOUND THEN
    PERFORM drip_try_again(v_send, p_error);
    RETURN;
  END IF;
  UPDATE follow_ups SET status = 'failed', error = left(p_error, 500)
  WHERE wamid = p_wamid AND status = 'sent' RETURNING contact_id INTO v_contact;
  IF FOUND THEN
    PERFORM raise_need(v_contact, 'not_delivered', p_error);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.drip_try_again(p_send drip_sends, p_error TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e drip_enrollments;
  k drip_campaigns;
BEGIN
  SELECT * INTO e FROM drip_enrollments WHERE id = p_send.enrollment_id FOR UPDATE;
  IF e.id IS NULL OR e.status <> 'waiting' THEN
    RETURN;
  END IF;
  IF e.retries = 0 THEN
    SELECT * INTO k FROM drip_campaigns WHERE id = e.campaign_id;
    UPDATE drip_enrollments
    SET step = p_send.step - 1, retries = 1, claimed_at = NULL,
        next_at = next_open_time(now() + INTERVAL '1 day', k.send_days, k.send_from, k.send_to, k.timezone)
    WHERE id = e.id;
  ELSE
    PERFORM end_drip(e.id, 'ended', 'failed');
    PERFORM raise_need(e.contact_id, 'not_delivered', p_error);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.track_follow_up_messages()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.sender_type = 'customer' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'failed' THEN
      UPDATE conversations
      SET last_outbound_at = greatest(coalesce(last_outbound_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id;
      -- A person wrote, so the lead is in their hands again.
      IF NEW.sender_type = 'agent' THEN
        UPDATE needs_you n SET resolved_at = now()
        FROM conversations v
        WHERE v.id = NEW.conversation_id AND n.contact_id = v.contact_id AND n.resolved_at IS NULL;
      END IF;
    END IF;
  ELSIF NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed' THEN
    UPDATE conversations
    SET last_outbound_at = (
      SELECT max(m.created_at) FROM messages m
      WHERE m.conversation_id = NEW.conversation_id
        AND m.sender_type <> 'customer' AND m.status <> 'failed')
    WHERE id = NEW.conversation_id;
    IF NEW.sender_type = 'bot' AND NEW.message_id IS NOT NULL THEN
      PERFORM follow_up_undelivered(
        NEW.message_id, coalesce(NEW.error_details, NEW.error_title, 'WhatsApp did not deliver it'));
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS messages_track_follow_ups ON messages;
CREATE TRIGGER messages_track_follow_ups
  AFTER INSERT OR UPDATE OF status ON messages
  FOR EACH ROW EXECUTE FUNCTION public.track_follow_up_messages();

CREATE OR REPLACE FUNCTION public.chat_moved_on()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e drip_enrollments;
  k drip_campaigns;
BEGIN
  IF NEW.last_inbound_at > coalesce(OLD.last_inbound_at, '-infinity') THEN
    -- Nothing sent yet: they never really started.
    DELETE FROM drip_enrollments
    WHERE contact_id = NEW.contact_id AND status = 'waiting' AND step = 0 AND claimed_at IS NULL;
    UPDATE drip_enrollments
    SET status = 'replied', ended_at = now(), claimed_at = NULL
    WHERE contact_id = NEW.contact_id AND status = 'waiting';
    UPDATE needs_you SET resolved_at = now()
    WHERE contact_id = NEW.contact_id AND resolved_at IS NULL AND reason <> 'unanswered';
  ELSIF NEW.last_outbound_at > coalesce(OLD.last_outbound_at, '-infinity') THEN
    -- Someone wrote in between: wait again from there. While a campaign
    -- message is being sent (claimed), the change is that message.
    SELECT * INTO e FROM drip_enrollments
    WHERE contact_id = NEW.contact_id AND status = 'waiting' AND claimed_at IS NULL;
    IF FOUND THEN
      SELECT * INTO k FROM drip_campaigns WHERE id = e.campaign_id;
      UPDATE drip_enrollments
      SET next_at = next_open_time(
        NEW.last_outbound_at + make_interval(days => coalesce((k.steps->e.step->>'wait_days')::int, 2)),
        k.send_days, k.send_from, k.send_to, k.timezone)
      WHERE id = e.id;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS conversations_chat_moved_on ON conversations;
CREATE TRIGGER conversations_chat_moved_on
  AFTER UPDATE OF last_inbound_at, last_outbound_at ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.chat_moved_on();

CREATE OR REPLACE FUNCTION public.lead_moved_on()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_followed BOOLEAN;
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    PERFORM stop_following_up(NEW.id, 'deleted');
    RETURN NULL;
  END IF;

  IF NEW.lead_stage_id IS DISTINCT FROM OLD.lead_stage_id THEN
    IF EXISTS (SELECT 1 FROM lead_stages WHERE id = NEW.lead_stage_id AND kind = 'closed') THEN
      PERFORM stop_following_up(NEW.id, 'stage');
      RETURN NULL;
    END IF;
    UPDATE drip_enrollments e
    SET status = 'ended', end_reason = 'stage', ended_at = now(), claimed_at = NULL
    FROM drip_campaigns k
    WHERE e.contact_id = NEW.id AND e.status = 'waiting' AND k.id = e.campaign_id
      AND k.stop_on_stage_change AND NOT NEW.lead_stage_id = ANY (k.stage_ids);
  END IF;

  IF NEW.opted_out_at IS NOT NULL AND OLD.opted_out_at IS NULL THEN
    -- "STOP" is also a reply, so the campaign may have ended a moment ago.
    UPDATE drip_enrollments
    SET status = 'ended', end_reason = 'opted_out', ended_at = now(), claimed_at = NULL
    WHERE contact_id = NEW.id
      AND (status = 'waiting' OR (status = 'replied' AND ended_at > now() - INTERVAL '10 minutes'));
    v_followed := FOUND;
    UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = NEW.id AND status = 'waiting';
    IF v_followed OR FOUND OR EXISTS (
      SELECT 1 FROM drip_campaigns
      WHERE account_id = NEW.account_id AND status = 'on' AND NEW.lead_stage_id = ANY (stage_ids)
    ) THEN
      PERFORM raise_need(NEW.id, 'opted_out');
    END IF;
  ELSIF NEW.opted_out_at IS NULL AND OLD.opted_out_at IS NOT NULL THEN
    UPDATE needs_you SET resolved_at = now()
    WHERE contact_id = NEW.id AND resolved_at IS NULL AND reason = 'opted_out';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS contacts_lead_moved_on ON contacts;
CREATE TRIGGER contacts_lead_moved_on
  AFTER UPDATE OF lead_stage_id, opted_out_at, deleted_at ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.lead_moved_on();

-- A chosen day takes over from the campaign.
CREATE OR REPLACE FUNCTION public.follow_up_planned()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  DELETE FROM drip_enrollments
  WHERE contact_id = NEW.contact_id AND status = 'waiting' AND step = 0 AND claimed_at IS NULL;
  UPDATE drip_enrollments
  SET status = 'ended', end_reason = 'date_set', ended_at = now(), claimed_at = NULL
  WHERE contact_id = NEW.contact_id AND status = 'waiting';
  UPDATE needs_you SET resolved_at = now() WHERE contact_id = NEW.contact_id AND resolved_at IS NULL;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS follow_up_planned ON follow_ups;
CREATE TRIGGER follow_up_planned AFTER INSERT ON follow_ups
  FOR EACH ROW EXECUTE FUNCTION public.follow_up_planned();

-- The account's working hours: those of its first campaign, else Monday
-- to Saturday, 10 to 7.
CREATE OR REPLACE FUNCTION public.working_hours(
  p_account_id UUID, OUT timezone TEXT, OUT send_days INTEGER[], OUT send_from TIME, OUT send_to TIME
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(nullif(st.timezone, 'UTC'), k.timezone, 'UTC'),
         coalesce(k.send_days, '{1,2,3,4,5,6}'),
         coalesce(k.send_from, '10:00'), coalesce(k.send_to, '19:00')
  FROM (SELECT p_account_id AS id) a
  LEFT JOIN follow_up_settings st ON st.account_id = a.id
  LEFT JOIN LATERAL (
    SELECT d.timezone, d.send_days, d.send_from, d.send_to FROM drip_campaigns d
    WHERE d.account_id = a.id ORDER BY d.created_at LIMIT 1) k ON TRUE;
$$;

-- ------------------------------------------------------------
-- Who is due
-- ------------------------------------------------------------

-- Everyone a campaign would message, and when their first message is due.
-- `can_start` is FALSE for people who had it less than restart_after_days
-- ago.
CREATE OR REPLACE FUNCTION public.drip_candidates(p_campaign_id UUID)
RETURNS TABLE (contact_id UUID, conversation_id UUID, due_at TIMESTAMPTZ, can_start BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT ON (c.id) c.id, v.id,
    v.last_outbound_at + make_interval(days => coalesce((k.steps->0->>'wait_days')::int, 1)),
    NOT EXISTS (
      SELECT 1 FROM drip_enrollments e
      WHERE e.contact_id = c.id AND e.campaign_id = k.id AND e.end_reason IS DISTINCT FROM 'date_set'
        AND (k.restart_after_days IS NULL
             OR coalesce(e.ended_at, e.started_at) > now() - make_interval(days => k.restart_after_days)))
  FROM drip_campaigns k
  JOIN contacts c ON c.account_id = k.account_id AND c.lead_stage_id = ANY (k.stage_ids)
    AND c.deleted_at IS NULL AND c.opted_out_at IS NULL
  JOIN lead_stages s ON s.id = c.lead_stage_id AND s.kind = 'open'
  JOIN conversations v ON v.contact_id = c.id AND v.account_id = c.account_id
    AND v.last_inbound_at IS NOT NULL
    AND v.last_outbound_at >= coalesce(k.turned_on_at, now())
        - CASE WHEN k.include_quiet THEN INTERVAL '30 days' ELSE INTERVAL '0' END
  WHERE k.id = p_campaign_id
    AND NOT EXISTS (SELECT 1 FROM drip_enrollments e WHERE e.contact_id = c.id AND e.status = 'waiting')
    AND NOT EXISTS (SELECT 1 FROM follow_ups f WHERE f.contact_id = c.id AND f.status IN ('waiting', 'sending'))
    AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL)
    -- A person has something planned for them.
    AND NOT EXISTS (SELECT 1 FROM tasks t
                    WHERE t.contact_id = c.id AND t.completed_at IS NULL AND t.due_at > now())
    AND NOT chat_waits_for_us(v)
  ORDER BY c.id, v.last_outbound_at DESC;
$$;

-- Runs every minute.
CREATE OR REPLACE FUNCTION public.check_follow_ups()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  k drip_campaigns;
  r RECORD;
BEGIN
  -- Not known whether these went out: never send twice, let a person look.
  FOR r IN
    SELECT s.id FROM drip_sends s JOIN drip_enrollments e ON e.id = s.enrollment_id
    WHERE s.status = 'sending' AND e.claimed_at < now() - INTERVAL '15 minutes'
  LOOP
    PERFORM settle_drip_send(r.id, 'uncertain', NULL, NULL);
  END LOOP;
  FOR r IN
    SELECT id FROM follow_ups WHERE status = 'sending' AND claimed_at < now() - INTERVAL '15 minutes'
  LOOP
    PERFORM settle_follow_up(r.id, 'failed', NULL, NULL);
  END LOOP;

  FOR k IN
    SELECT d.* FROM drip_campaigns d JOIN accounts a ON a.id = d.account_id
    WHERE d.status = 'on' AND a.disabled_at IS NULL ORDER BY d.created_at
  LOOP
    -- At most 200 new people a day, so a new campaign does not run into
    -- WhatsApp's limits all at once. The rest follow the next day.
    INSERT INTO drip_enrollments (account_id, campaign_id, contact_id, conversation_id, next_at)
    SELECT k.account_id, k.id, d.contact_id, d.conversation_id,
           next_open_time(now(), k.send_days, k.send_from, k.send_to, k.timezone)
    FROM drip_candidates(k.id) d
    WHERE d.due_at <= now() AND d.can_start
    ORDER BY d.due_at
    LIMIT greatest(0, 200 - (
      SELECT count(*) FROM drip_enrollments e
      WHERE e.campaign_id = k.id AND e.started_at > now() - INTERVAL '1 day'))
    ON CONFLICT DO NOTHING;

    -- Quiet again, but too soon to start over.
    FOR r IN SELECT d.contact_id FROM drip_candidates(k.id) d WHERE d.due_at <= now() AND NOT d.can_start
    LOOP
      PERFORM raise_need(r.contact_id, 'quiet_again');
    END LOOP;
  END LOOP;

  -- The customer wrote and nobody answered for an hour of opening time.
  FOR r IN
    WITH followed AS (
      -- "Include the last 30 days" also covers people still waiting for us.
      SELECT c.id AS contact_id,
             k2.turned_on_at - CASE WHEN k2.include_quiet THEN INTERVAL '30 days' ELSE INTERVAL '0' END AS since,
             k2.send_days, k2.send_from, k2.send_to, k2.timezone
      FROM drip_campaigns k2
      JOIN accounts a ON a.id = k2.account_id AND a.disabled_at IS NULL
      JOIN contacts c ON c.account_id = k2.account_id AND c.lead_stage_id = ANY (k2.stage_ids)
      WHERE k2.status = 'on'
      UNION ALL
      SELECT f.contact_id, f.sent_at, h.send_days, h.send_from, h.send_to, h.timezone
      FROM follow_ups f CROSS JOIN LATERAL working_hours(f.account_id) h
      WHERE f.status = 'sent' AND f.sent_at > now() - INTERVAL '30 days'
    )
    SELECT DISTINCT f.contact_id
    FROM followed f
    JOIN contacts c ON c.id = f.contact_id AND c.deleted_at IS NULL
    JOIN lead_stages s ON s.id = c.lead_stage_id AND s.kind = 'open'
    JOIN conversations v ON v.contact_id = c.id AND v.account_id = c.account_id
    WHERE v.last_inbound_at >= f.since
      AND next_open_time(v.last_inbound_at, f.send_days, f.send_from, f.send_to, f.timezone)
          <= now() - INTERVAL '1 hour'
      AND chat_waits_for_us(v)
      -- Somebody saw it and chose a day instead of an answer.
      AND NOT EXISTS (SELECT 1 FROM follow_ups p
                      WHERE p.contact_id = c.id AND p.status IN ('waiting', 'sending')
                        AND p.set_by = 'member' AND p.created_at >= v.last_inbound_at)
      AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL)
  LOOP
    PERFORM raise_need(r.contact_id, 'unanswered');
  END LOOP;
  UPDATE needs_you n SET resolved_at = now()
  FROM conversations v
  WHERE n.resolved_at IS NULL AND n.reason = 'unanswered'
    AND v.id = n.conversation_id AND NOT chat_waits_for_us(v);

  -- The message on a chosen day got no answer in two days, and no
  -- campaign has taken over.
  FOR r IN
    UPDATE follow_ups f SET checked_at = now()
    FROM accounts a
    WHERE a.id = f.account_id AND a.disabled_at IS NULL
      AND f.status = 'sent' AND f.checked_at IS NULL AND f.sent_at < now() - INTERVAL '2 days'
    RETURNING f.contact_id, f.sent_at
  LOOP
    IF NOT EXISTS (SELECT 1 FROM conversations v
                   WHERE v.contact_id = r.contact_id AND v.last_inbound_at > r.sent_at)
       AND NOT EXISTS (SELECT 1 FROM drip_enrollments e JOIN drip_campaigns k2 ON k2.id = e.campaign_id
                       WHERE e.contact_id = r.contact_id AND e.status = 'waiting' AND k2.status = 'on')
       AND NOT EXISTS (SELECT 1 FROM follow_ups f2
                       WHERE f2.contact_id = r.contact_id AND f2.status IN ('waiting', 'sending'))
       AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = r.contact_id AND n.resolved_at IS NULL)
    THEN
      PERFORM raise_need(r.contact_id, 'date_no_reply');
    END IF;
  END LOOP;

  -- The safety net: an open lead in any stage that nobody and nothing has
  -- been in touch with for 14 days. Starts from the leads, so one that
  -- was added by hand or imported and never had a chat counts too.
  FOR r IN
    SELECT c.id AS contact_id
    FROM (SELECT account_id, min(turned_on_at) AS since FROM drip_campaigns
          WHERE status = 'on' GROUP BY account_id) o
    JOIN accounts a ON a.id = o.account_id AND a.disabled_at IS NULL
    JOIN contacts c ON c.account_id = o.account_id AND c.deleted_at IS NULL
    JOIN lead_stages s ON s.id = c.lead_stage_id AND s.kind = 'open'
    CROSS JOIN LATERAL (
      SELECT max(v.last_outbound_at) AS ours,
             greatest(c.created_at, max(v.last_inbound_at), max(v.last_outbound_at)) AS latest
      FROM conversations v WHERE v.contact_id = c.id AND v.account_id = c.account_id
    ) t
    WHERE t.latest >= o.since AND t.latest < now() - INTERVAL '14 days'
      -- Waiting in a paused campaign is not being looked after.
      AND NOT EXISTS (SELECT 1 FROM drip_enrollments e JOIN drip_campaigns k2 ON k2.id = e.campaign_id
                      WHERE e.contact_id = c.id AND e.status = 'waiting' AND k2.status = 'on')
      AND NOT EXISTS (SELECT 1 FROM follow_ups f WHERE f.contact_id = c.id AND f.status IN ('waiting', 'sending'))
      AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.contact_id = c.id AND x.completed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL)
      -- A long first wait: the campaign still comes.
      AND NOT EXISTS (
        SELECT 1 FROM drip_campaigns k3
        WHERE k3.account_id = c.account_id AND k3.status = 'on' AND c.opted_out_at IS NULL
          AND c.lead_stage_id = ANY (k3.stage_ids)
          AND t.ours + make_interval(days => coalesce((k3.steps->0->>'wait_days')::int, 1))
              > now() - INTERVAL '2 days')
  LOOP
    PERFORM raise_need(r.contact_id, 'no_contact');
  END LOOP;

  -- Once a day, whoever still has people waiting hears about it, and so
  -- does the account owner. `body` is the number of people.
  WITH late AS (
    UPDATE needs_you n SET nudged_at = now()
    FROM accounts a
    WHERE a.id = n.account_id AND a.disabled_at IS NULL
      AND n.resolved_at IS NULL AND n.nudged_at < now() - INTERVAL '1 day'
      -- All of an account's people together, once one of them is a day old.
    RETURNING n.account_id, n.contact_id, n.conversation_id, a.owner_user_id
  ), told AS (
    SELECT l.account_id, coalesce(v.assigned_agent_id, c.owner_id, l.owner_user_id) AS user_id, l.contact_id
    FROM late l JOIN contacts c ON c.id = l.contact_id
    LEFT JOIN conversations v ON v.id = l.conversation_id
    UNION
    SELECT account_id, owner_user_id, contact_id FROM late
  )
  INSERT INTO notifications (account_id, user_id, type, title, body)
  SELECT account_id, user_id, 'needs_you', 'Needs you', count(*)::text
  FROM told GROUP BY account_id, user_id;

  UPDATE app_runtime SET follow_ups_checked_at = now();
END;
$$;

-- ------------------------------------------------------------
-- Sending: the app takes what is due, sends, and reports back
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.take_due_drips(p_limit INTEGER)
RETURNS TABLE (
  send_id UUID, account_id UUID, campaign_id UUID, contact_id UUID, conversation_id UUID,
  user_id UUID, message JSONB
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  e        drip_enrollments;
  k        drip_campaigns;
  c        contacts;
  v        conversations;
  v_open   TIMESTAMPTZ;
  v_task   TIMESTAMPTZ;
  v_send   UUID;
BEGIN
  FOR e IN
    SELECT x.* FROM drip_enrollments x
    JOIN drip_campaigns d ON d.id = x.campaign_id AND d.status = 'on'
    JOIN accounts a ON a.id = x.account_id AND a.disabled_at IS NULL
    WHERE x.status = 'waiting' AND x.claimed_at IS NULL AND x.next_at <= now()
    ORDER BY x.next_at LIMIT p_limit
    FOR UPDATE OF x SKIP LOCKED
  LOOP
    SELECT * INTO k FROM drip_campaigns WHERE id = e.campaign_id;
    SELECT * INTO c FROM contacts WHERE id = e.contact_id;
    SELECT * INTO v FROM conversations WHERE id = e.conversation_id;

    -- Everything is looked at again right before the message goes.
    IF c.deleted_at IS NOT NULL THEN
      PERFORM end_drip(e.id, 'ended', 'deleted');
    ELSIF c.opted_out_at IS NOT NULL THEN
      PERFORM end_drip(e.id, 'ended', 'opted_out');
      PERFORM raise_need(e.contact_id, 'opted_out');
    ELSIF NOT EXISTS (SELECT 1 FROM lead_stages s WHERE s.id = c.lead_stage_id AND s.kind = 'open')
       OR (k.stop_on_stage_change AND NOT c.lead_stage_id = ANY (k.stage_ids)) THEN
      PERFORM end_drip(e.id, 'ended', 'stage');
    ELSIF chat_waits_for_us(v) THEN
      PERFORM end_drip(e.id, 'replied', NULL);
    ELSIF e.step >= jsonb_array_length(k.steps) THEN
      PERFORM end_drip(e.id, 'ended', 'no_reply');
      PERFORM raise_need(e.contact_id, 'no_reply');
    ELSE
      SELECT min(t.due_at) INTO v_task FROM tasks t
      WHERE t.contact_id = e.contact_id AND t.completed_at IS NULL AND t.due_at > now();
      v_open := next_open_time(greatest(now(), v_task), k.send_days, k.send_from, k.send_to, k.timezone);
      IF v_open > now() THEN
        UPDATE drip_enrollments SET next_at = v_open WHERE id = e.id;
      ELSE
        UPDATE drip_enrollments SET claimed_at = now() WHERE id = e.id;
        INSERT INTO drip_sends (account_id, campaign_id, enrollment_id, step)
        VALUES (e.account_id, e.campaign_id, e.id, e.step + 1) RETURNING id INTO v_send;
        RETURN QUERY SELECT v_send, e.account_id, e.campaign_id, e.contact_id, e.conversation_id,
          (SELECT a.owner_user_id FROM accounts a WHERE a.id = e.account_id), k.steps->e.step->'message';
      END IF;
    END IF;
  END LOOP;
END;
$$;

-- p_outcome: 'sent'; 'failed' = this person cannot be reached now;
-- 'blocked' = nothing goes out for anyone (template paused, WhatsApp
-- disconnected); 'refused' = one of those two, not known which;
-- 'uncertain' = it may have gone out.
CREATE OR REPLACE FUNCTION public.settle_drip_send(
  p_send_id UUID, p_outcome TEXT, p_wamid TEXT, p_error TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  d drip_sends;
  e drip_enrollments;
  k drip_campaigns;
BEGIN
  SELECT * INTO d FROM drip_sends WHERE id = p_send_id AND status = 'sending' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT * INTO k FROM drip_campaigns WHERE id = d.campaign_id;
  IF p_outcome = 'refused' THEN
    -- If the same message just went to someone else, it is this person.
    p_outcome := CASE WHEN EXISTS (
      SELECT 1 FROM drip_sends o WHERE o.campaign_id = d.campaign_id AND o.step = d.step
        AND o.status = 'sent' AND o.created_at > now() - INTERVAL '1 hour'
    ) THEN 'failed' ELSE 'blocked' END;
  END IF;

  IF p_outcome = 'sent' THEN
    UPDATE drip_sends SET status = 'sent', wamid = p_wamid WHERE id = d.id;
    UPDATE drip_campaigns SET problem = NULL WHERE id = k.id AND problem IS NOT NULL;
    UPDATE drip_enrollments
    SET step = d.step, claimed_at = NULL,
        -- After the last message: two days for an answer.
        next_at = next_open_time(
          now() + make_interval(days => coalesce((k.steps->d.step->>'wait_days')::int, 2)),
          k.send_days, k.send_from, k.send_to, k.timezone)
    WHERE id = d.enrollment_id AND status = 'waiting';
    -- They wrote while it was on its way: the message still counts.
    UPDATE drip_enrollments SET step = d.step WHERE id = d.enrollment_id AND status = 'replied';
    -- WhatsApp may have refused it before we got here.
    IF EXISTS (SELECT 1 FROM messages WHERE message_id = p_wamid AND status = 'failed') THEN
      PERFORM follow_up_undelivered(p_wamid, 'WhatsApp did not deliver it');
    END IF;
  ELSIF p_outcome = 'blocked' THEN
    DELETE FROM drip_sends WHERE id = d.id;
    UPDATE drip_enrollments SET claimed_at = NULL, next_at = now() + INTERVAL '1 hour'
    WHERE id = d.enrollment_id AND status = 'waiting';
    UPDATE drip_campaigns SET problem = left(coalesce(p_error, 'WhatsApp did not accept it'), 500)
    WHERE id = k.id;
    IF k.problem IS NULL THEN
      INSERT INTO notifications (account_id, user_id, type, title, body)
      SELECT a.id, a.owner_user_id, 'drip_problem', 'A drip campaign is not sending', k.name
      FROM accounts a WHERE a.id = k.account_id;
    END IF;
  ELSIF p_outcome = 'uncertain' THEN
    UPDATE drip_sends SET status = 'failed', error = 'uncertain' WHERE id = d.id;
    SELECT * INTO e FROM drip_enrollments WHERE id = d.enrollment_id;
    IF e.status = 'waiting' THEN
      PERFORM end_drip(e.id, 'ended', 'failed');
      PERFORM raise_need(e.contact_id, 'not_delivered', 'uncertain');
    END IF;
  ELSE
    UPDATE drip_sends SET status = 'failed', error = left(p_error, 500) WHERE id = d.id;
    PERFORM drip_try_again(d, p_error);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.take_due_follow_ups(p_limit INTEGER)
RETURNS TABLE (
  follow_up_id UUID, account_id UUID, contact_id UUID, conversation_id UUID,
  user_id UUID, message JSONB, send_at TIMESTAMPTZ, timezone TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  f          follow_ups;
  c          contacts;
  v          conversations;
  v_tz       TEXT;
  v_midnight TIMESTAMPTZ;
BEGIN
  FOR f IN
    SELECT x.* FROM follow_ups x
    JOIN accounts a ON a.id = x.account_id AND a.disabled_at IS NULL
    WHERE x.status = 'waiting' AND x.send_at <= now()
    ORDER BY x.send_at LIMIT p_limit
    FOR UPDATE OF x SKIP LOCKED
  LOOP
    SELECT * INTO c FROM contacts WHERE id = f.contact_id;
    SELECT * INTO v FROM conversations x
    WHERE x.contact_id = f.contact_id AND x.account_id = f.account_id
    ORDER BY x.last_message_at DESC NULLS LAST LIMIT 1;
    v_tz := (working_hours(f.account_id)).timezone;
    v_midnight := (now() AT TIME ZONE v_tz)::date::timestamp AT TIME ZONE v_tz;

    IF c.deleted_at IS NOT NULL
       OR EXISTS (SELECT 1 FROM lead_stages s WHERE s.id = c.lead_stage_id AND s.kind = 'closed') THEN
      UPDATE follow_ups SET status = 'cancelled' WHERE id = f.id;
    ELSIF c.opted_out_at IS NOT NULL THEN
      UPDATE follow_ups SET status = 'cancelled' WHERE id = f.id;
      PERFORM raise_need(f.contact_id, 'opted_out');
    ELSIF f.created_at < v_midnight AND v.last_inbound_at >= v_midnight THEN
      -- They are talking to us today: a template would only get in the way.
      UPDATE follow_ups SET status = 'cancelled' WHERE id = f.id;
      PERFORM raise_need(f.contact_id, 'already_chatting');
    ELSIF v.id IS NULL THEN
      UPDATE follow_ups SET status = 'failed', error = 'no chat' WHERE id = f.id;
      PERFORM raise_need(f.contact_id, 'not_delivered');
    ELSE
      UPDATE follow_ups SET status = 'sending', claimed_at = now() WHERE id = f.id;
      RETURN QUERY SELECT f.id, f.account_id, f.contact_id, v.id,
        (SELECT a.owner_user_id FROM accounts a WHERE a.id = f.account_id), f.message, f.send_at, v_tz;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_follow_up(p_id UUID, p_outcome TEXT, p_wamid TEXT, p_error TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_contact UUID;
BEGIN
  IF p_outcome = 'sent' THEN
    UPDATE follow_ups SET status = 'sent', sent_at = now(), wamid = p_wamid
    WHERE id = p_id AND status = 'sending';
    IF FOUND AND EXISTS (SELECT 1 FROM messages WHERE message_id = p_wamid AND status = 'failed') THEN
      PERFORM follow_up_undelivered(p_wamid, 'WhatsApp did not deliver it');
    END IF;
  ELSE
    UPDATE follow_ups SET status = 'failed', error = left(p_error, 500)
    WHERE id = p_id AND status = 'sending' RETURNING contact_id INTO v_contact;
    IF FOUND THEN
      PERFORM raise_need(v_contact, 'not_delivered', coalesce(p_error, 'uncertain'));
    END IF;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- For people in the app
-- ------------------------------------------------------------

-- TRUE when the caller may work with this lead.
CREATE OR REPLACE FUNCTION public.can_work_lead(p_contact_id UUID, p_role account_role_enum DEFAULT 'agent')
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM contacts c
    WHERE c.id = p_contact_id AND c.deleted_at IS NULL
      AND is_account_member(c.account_id, p_role)
      AND (NOT sees_only_own_leads() OR is_my_lead(c.id)));
$$;

CREATE OR REPLACE FUNCTION public.schedule_follow_up(p_contact_id UUID, p_send_at TIMESTAMPTZ, p_message JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c contacts;
BEGIN
  IF NOT can_work_lead(p_contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM contacts WHERE id = p_contact_id;
  IF p_send_at <= now() OR p_send_at > now() + INTERVAL '2 years' THEN
    RAISE EXCEPTION 'the time must be in the future' USING ERRCODE = '22023';
  END IF;
  IF c.opted_out_at IS NOT NULL THEN
    RAISE EXCEPTION 'opted out' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM lead_stages WHERE id = c.lead_stage_id AND kind = 'closed') THEN
    RAISE EXCEPTION 'lead closed' USING ERRCODE = '22023';
  END IF;
  IF NOT coalesce(drip_message_ok(c.account_id, p_message), FALSE) THEN
    RAISE EXCEPTION 'the message needs an approved template' USING ERRCODE = '22023';
  END IF;
  UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = p_contact_id AND status = 'waiting';
  INSERT INTO follow_ups (account_id, contact_id, send_at, message, set_by, created_by)
  VALUES (c.account_id, c.id, p_send_at, p_message, 'member', auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_follow_up(p_contact_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT can_work_lead(p_contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = p_contact_id AND status = 'waiting';
END;
$$;

CREATE OR REPLACE FUNCTION public.take_out_of_drip(p_enrollment_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_contact UUID;
BEGIN
  SELECT contact_id INTO v_contact FROM drip_enrollments
  WHERE id = p_enrollment_id AND status = 'waiting' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT can_work_lead(v_contact) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM end_drip(p_enrollment_id, 'ended', 'taken_out');
  PERFORM raise_need(v_contact, 'taken_out');
END;
$$;

-- The AI read a day in the customer's message. A day a person chose
-- stays; that person is told instead. Returns 'set', 'kept' or 'off'.
CREATE OR REPLACE FUNCTION public.ai_set_follow_up(p_contact_id UUID, p_send_at TIMESTAMPTZ, p_words TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c  contacts;
  st follow_up_settings;
  f  follow_ups;
  tz TEXT;
BEGIN
  SELECT * INTO c FROM contacts WHERE id = p_contact_id FOR UPDATE;
  SELECT * INTO st FROM follow_up_settings WHERE account_id = c.account_id;
  IF NOT coalesce(st.enabled, FALSE) OR c.deleted_at IS NOT NULL OR c.opted_out_at IS NOT NULL
     OR p_send_at <= now()
     OR EXISTS (SELECT 1 FROM lead_stages WHERE id = c.lead_stage_id AND kind = 'closed') THEN
    RETURN 'off';
  END IF;
  SELECT * INTO f FROM follow_ups WHERE contact_id = p_contact_id AND status IN ('waiting', 'sending');
  IF FOUND AND (f.status = 'sending' OR f.set_by = 'member') THEN
    tz := (working_hours(c.account_id)).timezone;
    IF (f.send_at AT TIME ZONE tz)::date <> (p_send_at AT TIME ZONE tz)::date THEN
      PERFORM raise_need(p_contact_id, 'other_date', p_words);
    END IF;
    RETURN 'kept';
  END IF;
  UPDATE follow_ups SET status = 'cancelled' WHERE id = f.id;
  INSERT INTO follow_ups (account_id, contact_id, send_at, message, set_by, customer_words)
  VALUES (c.account_id, c.id, p_send_at, st.message, 'ai', left(p_words, 300));
  RETURN 'set';
END;
$$;

-- What happens next with a lead, for the box in the chat.
CREATE OR REPLACE FUNCTION public.next_follow_up(p_contact_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v JSONB;
BEGIN
  IF NOT can_work_lead(p_contact_id, 'viewer') THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM contacts c JOIN lead_stages s ON s.id = c.lead_stage_id
             WHERE c.id = p_contact_id AND s.kind = 'closed') THEN
    RETURN jsonb_build_object('kind', 'closed');
  END IF;
  SELECT jsonb_build_object('kind', 'date', 'at', send_at, 'set_by', set_by,
                            'words', customer_words, 'message', message)
  INTO v FROM follow_ups WHERE contact_id = p_contact_id AND status IN ('waiting', 'sending');
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT jsonb_build_object('kind', 'needs_you', 'reason', reason, 'detail', detail)
  INTO v FROM needs_you WHERE contact_id = p_contact_id AND resolved_at IS NULL;
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT jsonb_build_object('kind', 'drip', 'at', e.next_at, 'campaign', k.name, 'step', e.step + 1,
                            'last', e.step >= jsonb_array_length(k.steps))
  INTO v FROM drip_enrollments e JOIN drip_campaigns k ON k.id = e.campaign_id AND k.status = 'on'
  WHERE e.contact_id = p_contact_id AND e.status = 'waiting';
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT jsonb_build_object('kind', 'drip', 'campaign', k.name, 'step', 1, 'last', FALSE,
    'at', next_open_time(greatest(d.due_at, now()), k.send_days, k.send_from, k.send_to, k.timezone))
  INTO v
  FROM contacts c
  JOIN drip_campaigns k ON k.account_id = c.account_id AND k.status = 'on'
    AND c.lead_stage_id = ANY (k.stage_ids)
  CROSS JOIN LATERAL drip_candidates(k.id) d
  WHERE c.id = p_contact_id AND d.contact_id = c.id AND d.can_start
  ORDER BY d.due_at LIMIT 1;
  RETURN coalesce(v, jsonb_build_object('kind', 'none'));
END;
$$;

-- Numbers for the Results tab, one row per message.
CREATE OR REPLACE FUNCTION public.drip_step_results(p_campaign_id UUID)
RETURNS TABLE (step INTEGER, sent BIGINT, delivered BIGINT, read BIGINT, replied BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT d.step, count(*),
    count(*) FILTER (WHERE m.status IN ('delivered', 'read')),
    count(*) FILTER (WHERE m.status = 'read'),
    count(*) FILTER (WHERE e.status = 'replied' AND e.step = d.step)
  FROM drip_sends d
  JOIN drip_campaigns k ON k.id = d.campaign_id AND is_account_member(k.account_id)
  JOIN drip_enrollments e ON e.id = d.enrollment_id
  LEFT JOIN messages m ON m.message_id = d.wamid AND m.conversation_id = e.conversation_id
  WHERE d.campaign_id = p_campaign_id AND d.status = 'sent'
  GROUP BY d.step ORDER BY d.step;
$$;

-- How many people would start right away, were it turned on now.
CREATE OR REPLACE FUNCTION public.drip_start_count(p_campaign_id UUID)
RETURNS BIGINT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT count(*) FROM drip_campaigns k
  CROSS JOIN LATERAL drip_candidates(k.id) d
  WHERE k.id = p_campaign_id AND is_account_member(k.account_id)
    AND d.due_at <= now() AND d.can_start;
$$;

CREATE OR REPLACE FUNCTION public.follow_ups_last_check()
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT follow_ups_checked_at FROM app_runtime $$;

-- ------------------------------------------------------------
-- Rights
-- ------------------------------------------------------------
DO $$
DECLARE
  f REGPROCEDURE;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'drip_message_ok', 'chat_waits_for_us', 'raise_need', 'end_drip', 'stop_following_up',
      'follow_up_undelivered', 'drip_try_again', 'track_follow_up_messages', 'chat_moved_on',
      'lead_moved_on', 'follow_up_planned', 'drip_candidates', 'check_follow_ups', 'take_due_drips',
      'settle_drip_send', 'take_due_follow_ups', 'working_hours', 'settle_follow_up',
      'ai_set_follow_up', 'can_work_lead', 'schedule_follow_up', 'cancel_follow_up',
      'take_out_of_drip', 'next_follow_up', 'drip_step_results', 'drip_start_count',
      'follow_ups_last_check')
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION
  public.drip_message_ok(UUID, JSONB),
  public.schedule_follow_up(UUID, TIMESTAMPTZ, JSONB),
  public.cancel_follow_up(UUID),
  public.take_out_of_drip(UUID),
  public.next_follow_up(UUID),
  public.drip_step_results(UUID),
  public.drip_start_count(UUID),
  public.follow_ups_last_check()
TO authenticated;

-- ------------------------------------------------------------
-- The timer (088), with the follow-ups added
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_app_timer()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM remind_due_tasks();

  -- On its own: a fault here must not stop the other jobs. The page shows
  -- when the check last got through.
  BEGIN
    PERFORM check_follow_ups();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'check_follow_ups failed: %', SQLERRM;
  END;

  IF EXISTS (
       SELECT 1 FROM drip_enrollments e
       JOIN drip_campaigns k ON k.id = e.campaign_id AND k.status = 'on'
       JOIN accounts a ON a.id = e.account_id AND a.disabled_at IS NULL
       WHERE e.status = 'waiting' AND e.claimed_at IS NULL AND e.next_at <= now()
     )
     OR EXISTS (
       SELECT 1 FROM follow_ups f JOIN accounts a ON a.id = f.account_id AND a.disabled_at IS NULL
       WHERE f.status = 'waiting' AND f.send_at <= now()
     ) THEN
    PERFORM call_app('/api/drip/cron');
  END IF;

  IF EXISTS (
       SELECT 1 FROM automation_pending_executions e JOIN accounts a ON a.id = e.account_id
       WHERE a.disabled_at IS NULL
         AND ((e.status IN ('pending', 'awaiting_reply') AND e.run_at <= now())
              OR (e.status = 'running' AND e.claimed_at < now() - INTERVAL '15 minutes'))
     )
     OR EXISTS (
       SELECT 1 FROM automation_events e JOIN accounts a ON a.id = e.account_id
       WHERE a.disabled_at IS NULL AND e.claimed_at IS NULL
     )
     OR EXISTS (
       SELECT 1 FROM automations m JOIN accounts a ON a.id = m.account_id
       WHERE a.disabled_at IS NULL AND m.is_active
         AND m.trigger_type = 'time_based' AND m.next_run_at <= now()
     ) THEN
    PERFORM call_app('/api/automations/cron');
  END IF;

  IF EXISTS (SELECT 1 FROM list_timed_out_flow_runs(now(), 1)) THEN
    PERFORM call_app('/api/flows/cron');
  END IF;

  IF EXISTS (
    SELECT 1 FROM broadcasts b JOIN accounts a ON a.id = b.account_id
    WHERE a.disabled_at IS NULL AND b.server_delivery
      AND ((b.status = 'scheduled' AND b.scheduled_at <= now())
           OR (b.status = 'sending'
               AND (b.delivery_lease_until IS NULL OR b.delivery_lease_until < now())))
  ) THEN
    PERFORM call_app('/api/broadcasts/cron');
  END IF;
END;
$$;

-- 047, unchanged but for drip_campaigns: joining another account deletes
-- the old one, which must not take a campaign with it.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM drip_campaigns WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['needs_you', 'follow_ups', 'drip_enrollments'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE %I', t);
    END IF;
  END LOOP;
END $$;
