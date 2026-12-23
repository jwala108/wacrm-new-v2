-- Two triggers that could be chosen but never ran, and a round-robin that
-- always gave the chat to the same person.

-- Work waiting for the automation engine: one row per automation run to
-- start. Service role only.
CREATE TABLE IF NOT EXISTS automation_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  trigger_type    TEXT NOT NULL CHECK (trigger_type IN ('conversation_assigned', 'time_based')),
  -- Set for time_based: only this automation runs.
  automation_id   UUID REFERENCES automations(id) ON DELETE CASCADE,
  contact_id      UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  agent_id        UUID,
  claimed_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_automation_events_waiting
  ON automation_events (created_at) WHERE claimed_at IS NULL;

ALTER TABLE automation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE automation_events FROM anon, authenticated;
GRANT ALL ON TABLE automation_events TO service_role;

-- When a time_based automation runs next. Set by the app, which knows the
-- days, time and time zone.
ALTER TABLE automations ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_automations_next_run
  ON automations (next_run_at) WHERE is_active AND trigger_type = 'time_based';

CREATE OR REPLACE FUNCTION public.queue_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_agent_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id)
     -- An automation that itself runs on assignment assigned this chat;
     -- queueing it again would go round in circles.
     OR current_setting('app.assigned_by_assignment', TRUE) = '1' THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM automations
    WHERE account_id = NEW.account_id
      AND trigger_type = 'conversation_assigned'
      AND is_active
  ) THEN
    RETURN NULL;
  END IF;
  INSERT INTO automation_events (account_id, trigger_type, contact_id, conversation_id, agent_id)
  VALUES (NEW.account_id, 'conversation_assigned', NEW.contact_id, NEW.id, NEW.assigned_agent_id);
  PERFORM call_app('/api/automations/cron');
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.queue_conversation_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_conversation_assigned() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS queue_conversation_assigned ON conversations;
CREATE TRIGGER queue_conversation_assigned
  AFTER INSERT OR UPDATE OF assigned_agent_id ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.queue_conversation_assigned();

-- Take a batch of waiting events. Blocked accounts' events stay. An event
-- claimed long ago belongs to a run that died and is dropped, not
-- repeated: a customer may already have got its message.
CREATE OR REPLACE FUNCTION public.claim_automation_events(p_limit INTEGER)
RETURNS SETOF automation_events
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM automation_events WHERE claimed_at < now() - INTERVAL '15 minutes';
  RETURN QUERY
  UPDATE automation_events e
  SET claimed_at = now()
  WHERE e.id IN (
    SELECT w.id FROM automation_events w
    JOIN accounts a ON a.id = w.account_id AND a.disabled_at IS NULL
    WHERE w.claimed_at IS NULL
    ORDER BY w.created_at
    LIMIT greatest(p_limit, 0)
    FOR UPDATE OF w SKIP LOCKED
  )
  RETURNING e.*;
END;
$$;

ALTER FUNCTION public.claim_automation_events(INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_automation_events(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_automation_events(INTEGER) TO service_role;

-- Whose turn it was last, per automation.
CREATE TABLE IF NOT EXISTS assignment_turns (
  automation_id UUID PRIMARY KEY REFERENCES automations(id) ON DELETE CASCADE,
  last_user_id  UUID NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE assignment_turns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE assignment_turns FROM anon, authenticated;
GRANT ALL ON TABLE assignment_turns TO service_role;

-- Next member in line. p_user_ids NULL or empty = everyone. Viewers never
-- get a chat. Members who are offline are passed over, unless all are.
CREATE OR REPLACE FUNCTION public.next_in_line(p_automation_id UUID, p_user_ids UUID[])
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_last    UUID;
  v_ids     UUID[];
  v_online  UUID[];
  v_next    UUID;
BEGIN
  -- Locks the automation, so two chats at the same moment take turns.
  SELECT account_id INTO v_account FROM automations WHERE id = p_automation_id FOR UPDATE;
  IF v_account IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT array_agg(p.user_id ORDER BY p.user_id),
         array_agg(p.user_id ORDER BY p.user_id) FILTER (
           -- Same limit as OFFLINE_AFTER_MS in src/lib/presence.ts.
           WHERE mp.last_seen_at > now() - INTERVAL '75 seconds'
         )
  INTO v_ids, v_online
  FROM profiles p
  LEFT JOIN member_presence mp ON mp.user_id = p.user_id AND mp.account_id = p.account_id
  WHERE p.account_id = v_account
    AND p.account_role IN ('owner', 'admin', 'agent')
    AND (coalesce(cardinality(p_user_ids), 0) = 0 OR p.user_id = ANY (p_user_ids));

  IF v_ids IS NULL THEN
    RETURN NULL;
  END IF;
  v_ids := coalesce(v_online, v_ids);

  SELECT last_user_id INTO v_last FROM assignment_turns WHERE automation_id = p_automation_id;
  SELECT u INTO v_next FROM unnest(v_ids) u WHERE v_last IS NULL OR u > v_last ORDER BY u LIMIT 1;
  v_next := coalesce(v_next, v_ids[1]);

  INSERT INTO assignment_turns (automation_id, last_user_id) VALUES (p_automation_id, v_next)
  ON CONFLICT (automation_id) DO UPDATE SET last_user_id = excluded.last_user_id, updated_at = now();
  RETURN v_next;
END;
$$;

ALTER FUNCTION public.next_in_line(UUID, UUID[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.next_in_line(UUID, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_in_line(UUID, UUID[]) TO service_role;
