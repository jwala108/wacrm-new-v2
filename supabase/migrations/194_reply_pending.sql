-- Which chats wait for our answer (the "Reply pending" mark).
--
-- Until now only who wrote last counted. So an "ok" or "thanks" waited
-- for ever, and a promise that the team will reply got lost when the AI
-- wrote again or its alert was a moment older than the message.

-- The newest customer message that needs no answer: a closing word, one the
-- AI chose to leave, or one a person marked. Its own time, not the time of
-- the mark, so that a message that arrives in between is not hidden.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS nothing_to_answer_at TIMESTAMPTZ;
-- When the customer was last told that a person will reply.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS team_promised_at TIMESTAMPTZ;

UPDATE conversations v SET team_promised_at = x.at
FROM (
  SELECT c.id, greatest(
    CASE WHEN c.ai_autoreply_disabled AND c.ai_handoff_summary IS NOT NULL THEN c.ai_paused_at END,
    (SELECT max(n.created_at) FROM notifications n
     WHERE n.conversation_id = c.id AND n.type IN ('ai_failed', 'ai_handover'))) AS at
  FROM conversations c) x
WHERE x.id = v.id AND x.at IS NOT NULL AND v.team_promised_at IS NULL;

-- Kept only by a person: an answer in the chat or a call where we talked.
CREATE OR REPLACE FUNCTION public.team_promise_open(v conversations)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.team_promised_at IS NOT NULL
    AND v.team_promised_at > coalesce(v.last_call_at, '-infinity')
    AND NOT EXISTS (SELECT 1 FROM messages m
                    WHERE m.conversation_id = v.id AND m.sender_type = 'agent'
                      AND m.status IS DISTINCT FROM 'failed' AND m.created_at > v.team_promised_at);
$$;

CREATE OR REPLACE FUNCTION public.chat_waits_for_us(v conversations)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.last_inbound_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = v.contact_id AND c.blocked_at IS NOT NULL)
    AND (v.last_inbound_at > coalesce(greatest(v.last_outbound_at, v.last_call_at, v.nothing_to_answer_at), '-infinity')
         OR team_promise_open(v));
$$;

-- Since the first message after our last answer, or since the promise when
-- that is older. NULL when the chat does not wait.
CREATE OR REPLACE FUNCTION public.chat_waiting_since(v conversations)
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT least(
    (SELECT min(m.created_at) FROM messages m
     WHERE m.conversation_id = v.id AND m.sender_type = 'customer'
       AND m.created_at > greatest(v.last_call_at, v.nothing_to_answer_at, coalesce(
         (SELECT max(a.created_at) FROM messages a
          WHERE a.conversation_id = v.id AND a.sender_type <> 'customer'
            AND a.status IS DISTINCT FROM 'failed' AND a.created_at < v.last_inbound_at),
         '-infinity'))),
    v.last_inbound_at,
    CASE WHEN team_promise_open(v) THEN v.team_promised_at END)
  WHERE chat_waits_for_us(v)
    -- Closed: only what the customer wrote after that counts.
    AND (v.status <> 'closed' OR v.last_inbound_at > v.closed_at);
$$;
REVOKE ALL ON FUNCTION public.team_promise_open(conversations), public.chat_waiting_since(conversations)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lead_waiting_since(p_contact_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT chat_waiting_since(v) FROM conversations v
  WHERE v.contact_id = p_contact_id AND v.trashed_at IS NULL AND can_work_lead(p_contact_id, 'viewer')
  LIMIT 1;
$$;

-- Nothing to answer any more: off the "Needs you" list too.
CREATE OR REPLACE FUNCTION public.answer_not_needed()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT chat_waits_for_us(NEW) THEN
    UPDATE needs_you SET resolved_at = now()
    WHERE contact_id = NEW.contact_id AND reason = 'unanswered' AND resolved_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.answer_not_needed() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER answer_not_needed
  AFTER UPDATE OF nothing_to_answer_at, team_promised_at ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.answer_not_needed();

CREATE OR REPLACE FUNCTION public.inbox_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_account UUID;
  v_own     BOOLEAN := sees_only_own_leads();
  v_rows    JSONB;
BEGIN
  SELECT p.account_id INTO v_account FROM current_member() p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN '{}';
  END IF;

  WITH planned AS (
    -- People a running campaign will write to, but has not started with.
    SELECT d.contact_id, min(next_open_time(greatest(d.due_at, now()),
             k.send_days, k.send_from, k.send_to, k.timezone)) AS at
    FROM drip_campaigns k CROSS JOIN LATERAL drip_candidates(k.id) d
    WHERE k.account_id = v_account AND k.status = 'on' AND d.can_start
    GROUP BY d.contact_id
  )
  SELECT jsonb_object_agg(v.id, jsonb_build_object(
    'waiting_since', w.since,
    'next', CASE
      WHEN s.kind = 'closed' THEN jsonb_build_object('kind', 'closed')
      WHEN c.next_task_at <= now() THEN jsonb_build_object('kind', 'late', 'at', c.next_task_at)
      WHEN f.send_at IS NOT NULL THEN jsonb_build_object('kind', 'date', 'at', f.send_at)
      WHEN n.id IS NOT NULL THEN jsonb_build_object('kind', 'needs_you', 'at', n.created_at,
                                                    'reason', n.reason, 'detail', n.detail)
      WHEN coalesce(e.next_at, c.next_task_at, p.at) IS NOT NULL
        THEN jsonb_build_object('kind', 'date', 'at', coalesce(e.next_at, c.next_task_at, p.at))
      ELSE jsonb_build_object('kind', 'none') END,
    'stage', s.name,
    'source', CASE WHEN c.lead_source IN ('meta', 'google') THEN c.lead_source
                   WHEN first.sender_type = 'customer' THEN 'direct'
                   ELSE 'added' END,
    'check_source', c.source_hint IS NOT NULL,
    'event_to', c.capi_last_platform,
    'meta_event', CASE WHEN c.capi_last_status IN ('sent', 'failed', 'waiting', 'pending') THEN c.capi_last_status END,
    'last_sent', CASE WHEN last.sender_type <> 'customer' THEN last.status END,
    'need', CASE
      WHEN c.blocked_at IS NOT NULL THEN NULL
      WHEN w.since IS NOT NULL THEN CASE
        WHEN team_promise_open(v) THEN 'help' ELSE 'reply' END
      WHEN v.status = 'closed' OR s.kind = 'closed' THEN NULL
      WHEN c.next_task_at <= now() OR (n.id IS NOT NULL AND f.id IS NULL) THEN 'late'
      WHEN last.sender_type <> 'customer' AND last.status = 'failed' THEN 'failed' END))
  INTO v_rows
  FROM conversations v
  JOIN contacts c ON c.id = v.contact_id AND c.deleted_at IS NULL
  LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
  LEFT JOIN follow_ups f ON f.contact_id = c.id AND f.status IN ('waiting', 'sending')
  LEFT JOIN needs_you n ON n.contact_id = c.id AND n.resolved_at IS NULL
  LEFT JOIN LATERAL (
    SELECT min(x.next_at) AS next_at FROM drip_enrollments x
    JOIN drip_campaigns k ON k.id = x.campaign_id AND k.status = 'on'
    WHERE x.contact_id = c.id AND x.status = 'waiting') e ON TRUE
  LEFT JOIN planned p ON p.contact_id = c.id
  LEFT JOIN LATERAL (
    SELECT m.sender_type FROM messages m
    WHERE m.conversation_id = v.id ORDER BY m.created_at LIMIT 1) first ON TRUE
  LEFT JOIN LATERAL (
    SELECT m.sender_type, m.status FROM messages m
    WHERE m.conversation_id = v.id ORDER BY m.created_at DESC LIMIT 1) last ON TRUE
  LEFT JOIN LATERAL (SELECT chat_waiting_since(v) AS since) w ON TRUE
  WHERE v.account_id = v_account AND v.trashed_at IS NULL
    AND (NOT v_own OR v.assigned_agent_id = auth.uid() OR is_my_lead(v.contact_id));
  RETURN coalesce(v_rows, '{}');
END;
$function$;
