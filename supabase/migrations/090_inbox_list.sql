-- ============================================================
-- 090: what the inbox list shows about each chat, and calls
--
-- * inbox_rows(): for every chat the caller may see, whether and since
--   when the customer waits, the next follow-up, stage, source, the last
--   Meta event and who wrote last. One call for the whole list.
-- * save_call(): what came of a phone call, and when to follow up next.
-- ============================================================

-- When someone last spoke to the customer on the phone. A talk answers
-- what the customer wrote before it.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_call_at TIMESTAMPTZ;

-- As in 089, plus the phone call.
CREATE OR REPLACE FUNCTION public.chat_waits_for_us(v conversations)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.last_inbound_at IS NOT NULL
    AND (v.last_call_at IS NULL OR v.last_call_at < v.last_inbound_at)
    AND (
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

-- Security definer, as search_messages (087): the same rules as the row
-- security on conversations, checked once instead of for every message.
-- An object keyed by chat, because PostgREST cuts long row sets.
CREATE OR REPLACE FUNCTION public.inbox_rows()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_own     BOOLEAN := sees_only_own_leads();
  v_rows    JSONB;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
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
    'source', CASE WHEN c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL THEN 'meta'
                   WHEN first.sender_type = 'customer' THEN 'direct'
                   ELSE 'added' END,
    'meta_event', CASE WHEN c.capi_last_status IN ('sent', 'failed') THEN c.capi_last_status END,
    'last_sent', CASE WHEN last.sender_type <> 'customer' THEN last.status END))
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
  LEFT JOIN LATERAL (
    -- Since the first message after our last answer. At a handover the
    -- customer has waited at least since then, however often they wrote.
    SELECT least(
      (SELECT min(m.created_at) FROM messages m
       WHERE m.conversation_id = v.id AND m.sender_type = 'customer'
         AND m.created_at > greatest(v.last_call_at, coalesce(
           (SELECT max(a.created_at) FROM messages a
            WHERE a.conversation_id = v.id AND a.sender_type <> 'customer'
              AND a.status IS DISTINCT FROM 'failed' AND a.created_at < v.last_inbound_at),
           '-infinity'))),
      v.last_inbound_at,
      CASE WHEN v.ai_autoreply_disabled AND v.ai_handoff_summary IS NOT NULL
             AND v.ai_paused_at > coalesce(v.last_call_at, '-infinity')
             AND NOT EXISTS (SELECT 1 FROM messages a
                             WHERE a.conversation_id = v.id AND a.sender_type = 'agent'
                               AND a.status IS DISTINCT FROM 'failed' AND a.created_at > v.ai_paused_at)
           THEN v.ai_paused_at END) AS since
    WHERE chat_waits_for_us(v)
      -- Closed: only what the customer wrote after that counts.
      AND (v.status <> 'closed' OR v.last_inbound_at > v.closed_at)) w ON TRUE
  WHERE v.account_id = v_account AND v.trashed_at IS NULL
    AND (NOT v_own OR v.assigned_agent_id = auth.uid() OR is_my_lead(v.contact_id));
  RETURN coalesce(v_rows, '{}');
END;
$$;

-- The box in the chat also knows about tasks now.
CREATE OR REPLACE FUNCTION public.next_follow_up(p_contact_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v      JSONB;
  v_task JSONB;
BEGIN
  IF NOT can_work_lead(p_contact_id, 'viewer') THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM contacts c JOIN lead_stages s ON s.id = c.lead_stage_id
             WHERE c.id = p_contact_id AND s.kind = 'closed') THEN
    RETURN jsonb_build_object('kind', 'closed');
  END IF;
  SELECT jsonb_build_object('kind', 'task', 'at', due_at, 'title', title, 'late', due_at <= now())
  INTO v_task FROM tasks WHERE contact_id = p_contact_id AND completed_at IS NULL
  ORDER BY due_at LIMIT 1;
  IF (v_task->>'late')::boolean THEN RETURN v_task; END IF;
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
  IF v_task IS NOT NULL THEN RETURN v_task; END IF;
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

-- After a phone call. The texts come from the app, in the caller's
-- language. p_due_at NULL: no next step (the lead was just closed).
CREATE OR REPLACE FUNCTION public.save_call(
  p_contact_id UUID, p_talked BOOLEAN, p_note TEXT, p_task TEXT,
  p_due_at TIMESTAMPTZ, p_done UUID[] DEFAULT '{}'
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  IF NOT can_work_lead(p_contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_due_at <= now() OR p_due_at > now() + INTERVAL '2 years' THEN
    RAISE EXCEPTION 'the time must be in the future' USING ERRCODE = '22023';
  END IF;
  SELECT account_id INTO v_account FROM contacts WHERE id = p_contact_id;

  INSERT INTO contact_notes (account_id, contact_id, user_id, note_text)
  VALUES (v_account, p_contact_id, auth.uid(), left(p_note, 500));

  UPDATE tasks SET completed_at = now()
  WHERE contact_id = p_contact_id AND id = ANY (p_done) AND completed_at IS NULL;

  IF p_talked THEN
    -- last_reply_at too: the dashboard and its waiting list go by it.
    UPDATE conversations SET last_call_at = now(), last_reply_at = now()
    WHERE contact_id = p_contact_id AND account_id = v_account AND last_inbound_at IS NOT NULL;
    UPDATE conversations SET last_call_at = now()
    WHERE contact_id = p_contact_id AND account_id = v_account AND last_inbound_at IS NULL;
  END IF;

  IF p_due_at IS NOT NULL THEN
    INSERT INTO tasks (account_id, contact_id, title, due_at, assigned_to, created_by)
    VALUES (v_account, p_contact_id, left(p_task, 300), p_due_at, auth.uid(), auth.uid());
    -- A day a person chose takes over, as in follow_up_planned (089).
    DELETE FROM drip_enrollments
    WHERE contact_id = p_contact_id AND status = 'waiting' AND step = 0 AND claimed_at IS NULL;
    UPDATE drip_enrollments
    SET status = 'ended', end_reason = 'date_set', ended_at = now(), claimed_at = NULL
    WHERE contact_id = p_contact_id AND status = 'waiting';
    UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = p_contact_id AND status = 'waiting';
    -- A question nobody answered stays on the list until someone does.
    UPDATE needs_you SET resolved_at = now()
    WHERE contact_id = p_contact_id AND resolved_at IS NULL AND (p_talked OR reason <> 'unanswered');
  END IF;
END;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.inbox_rows()',
    'public.save_call(uuid, boolean, text, text, timestamptz, uuid[])'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;
