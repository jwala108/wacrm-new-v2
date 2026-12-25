-- ============================================================
-- 101_whatsapp_tools.sql — block a number, QR codes, marketing route
--
-- * contacts.blocked_at: Meta no longer lets this person write. Ends
--   what runs by itself for them and keeps it from starting again.
-- * whatsapp_qr_codes: name, picture and lead count of each code. Meta
--   keeps only the code and its text.
-- * whatsapp_config.marketing_route: send marketing templates through
--   Meta's /marketing_messages. Off until an admin switches it on.
--
-- drip_candidates(), raise_need(), chat_waits_for_us() and inbox_rows()
-- are as before, except that they pass over blocked people.
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS marketing_route BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.contact_blocked()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM stop_following_up(NEW.id, 'taken_out');
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.contact_blocked() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER contact_blocked AFTER UPDATE OF blocked_at ON contacts
  FOR EACH ROW WHEN (NEW.blocked_at IS NOT NULL AND OLD.blocked_at IS NULL)
  EXECUTE FUNCTION public.contact_blocked();

CREATE OR REPLACE FUNCTION public.drip_candidates(p_campaign_id uuid)
 RETURNS TABLE(contact_id uuid, conversation_id uuid, due_at timestamp with time zone, can_start boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT ON (c.id) c.id, v.id,
    v.last_outbound_at + make_interval(days => coalesce((k.steps->0->>'wait_days')::int, 1)),
    NOT EXISTS (
      SELECT 1 FROM drip_enrollments e
      WHERE e.contact_id = c.id AND e.campaign_id = k.id AND e.end_reason IS DISTINCT FROM 'date_set'
        AND (k.restart_after_days IS NULL
             OR coalesce(e.ended_at, e.started_at) > now() - make_interval(days => k.restart_after_days)))
  FROM drip_campaigns k
  JOIN contacts c ON c.account_id = k.account_id AND c.lead_stage_id = ANY (k.stage_ids)
    AND c.deleted_at IS NULL AND c.opted_out_at IS NULL AND c.blocked_at IS NULL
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
$function$;

CREATE OR REPLACE FUNCTION public.raise_need(p_contact_id uuid, p_reason text, p_detail text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  WHERE c.id = p_contact_id AND c.deleted_at IS NULL AND c.blocked_at IS NULL AND s.kind IS DISTINCT FROM 'closed'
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
$function$;

CREATE OR REPLACE FUNCTION public.chat_waits_for_us(v conversations)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT v.last_inbound_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = v.contact_id AND c.blocked_at IS NOT NULL)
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
$function$;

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
    'last_sent', CASE WHEN last.sender_type <> 'customer' THEN last.status END,
    'need', CASE
      WHEN c.blocked_at IS NOT NULL THEN NULL
      WHEN w.since IS NOT NULL THEN CASE
        WHEN EXISTS (SELECT 1 FROM notifications x
                     WHERE x.conversation_id = v.id AND x.type = 'ai_failed'
                       AND x.created_at >= v.last_inbound_at)
          OR (v.ai_autoreply_disabled AND v.ai_handoff_summary IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM messages a
                              WHERE a.conversation_id = v.id AND a.sender_type = 'agent'
                                AND a.status IS DISTINCT FROM 'failed' AND a.created_at > v.ai_paused_at))
          THEN 'help' ELSE 'reply' END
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
$function$;

CREATE TABLE IF NOT EXISTS whatsapp_qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Codes belong to a number. After a change of number the old ones stay hidden.
  phone_number_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 140),
  link TEXT NOT NULL,
  image TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The message tells which code a lead came from.
  UNIQUE (phone_number_id, message)
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_qr_codes_account ON whatsapp_qr_codes (account_id);
ALTER TABLE whatsapp_qr_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY whatsapp_qr_codes_select ON whatsapp_qr_codes FOR SELECT USING (is_account_member(account_id));
REVOKE ALL ON whatsapp_qr_codes FROM anon, authenticated;
GRANT SELECT ON whatsapp_qr_codes TO authenticated;
GRANT ALL ON whatsapp_qr_codes TO service_role;

-- People whose very first message was the text of the code.
CREATE OR REPLACE FUNCTION public.qr_code_leads()
RETURNS TABLE (id UUID, leads BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT q.id, count(DISTINCT v.contact_id)
  FROM whatsapp_qr_codes q
  JOIN profiles p ON p.user_id = auth.uid() AND p.account_id = q.account_id
  LEFT JOIN (messages m JOIN conversations v ON v.id = m.conversation_id)
    ON v.account_id = q.account_id AND m.sender_type = 'customer' AND m.created_at >= q.created_at
    AND lower(btrim(m.content_text)) = lower(btrim(q.message))
    AND NOT EXISTS (SELECT 1 FROM messages e WHERE e.conversation_id = v.id AND e.created_at < m.created_at)
  WHERE is_account_member(q.account_id)
  GROUP BY q.id;
$$;
REVOKE EXECUTE ON FUNCTION public.qr_code_leads() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qr_code_leads() TO authenticated;
