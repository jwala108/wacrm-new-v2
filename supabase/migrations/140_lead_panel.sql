-- ============================================================
-- 140: one lead panel in the Inbox, Contacts, Tasks and Ad events.
-- ============================================================

-- Why a lead was closed. It belongs to the stage it was given for.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS closed_reason TEXT
  CHECK (closed_reason IN ('not_interested', 'wrong_number', 'no_whatsapp', 'too_expensive', 'other'));

CREATE OR REPLACE FUNCTION public.forget_closed_reason()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.closed_reason := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS forget_closed_reason ON contacts;
CREATE TRIGGER forget_closed_reason BEFORE UPDATE OF lead_stage_id ON contacts
  FOR EACH ROW WHEN (NEW.lead_stage_id IS DISTINCT FROM OLD.lead_stage_id AND NEW.closed_reason IS NOT DISTINCT FROM OLD.closed_reason)
  EXECUTE FUNCTION forget_closed_reason();

-- "Undo" right after a call was noted takes the call off the count as well.
DROP POLICY IF EXISTS contact_calls_undo ON contact_calls;
CREATE POLICY contact_calls_undo ON contact_calls FOR DELETE
  USING (user_id = auth.uid() AND created_at > now() - interval '2 minutes');
GRANT DELETE ON contact_calls TO authenticated;

-- As in 134: the date of a planned message counts beside the next task, so the
-- list shows, and sorts by, whichever comes first.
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
      greatest(v.we_at, v.they_at, k.at) AS last_at, least(c.next_task_at, u.send_at) AS next_at,
      CASE p_sort WHEN 'name' THEN lower(nullif(btrim(c.name), '')) WHEN 'source' THEN c.lead_source END AS by_text,
      CASE p_sort
        WHEN 'stage' THEN s.position
        WHEN 'last' THEN extract(epoch FROM greatest(v.we_at, v.they_at, k.at))
        WHEN 'score' THEN (q.score->>'value')::INT
        WHEN 'task' THEN extract(epoch FROM least(c.next_task_at, u.send_at))
        WHEN 'added' THEN extract(epoch FROM c.created_at) END AS by_number
    FROM contacts c
    LEFT JOIN chats v ON v.contact_id = c.id
    LEFT JOIN calls k ON k.contact_id = c.id
    LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
    LEFT JOIN scores q ON q.contact_id = c.id
    LEFT JOIN follow_ups u ON u.contact_id = c.id AND u.status IN ('waiting', 'sending')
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
    'last_text', v.last_message_text, 'next_at', g.next_at, 'total_value', coalesce(g.total_value, 0),
    'last_from', CASE WHEN g.last_at IS NULL THEN NULL WHEN g.last_at = g.they_at THEN 'customer' ELSE 'us' END,
    'window_ends_at', CASE WHEN g.they_at > now() - interval '24 hours' THEN g.they_at + interval '24 hours' END),
    g.total
  FROM page g JOIN contacts c ON c.id = g.id LEFT JOIN conversations v ON v.id = g.chat_id
  ORDER BY g.place;
END;
$function$;

-- Since when this customer waits for our answer, as in inbox_rows (101).
CREATE OR REPLACE FUNCTION public.lead_waiting_since(p_contact_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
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
         THEN v.ai_paused_at END)
  FROM conversations v
  WHERE v.contact_id = p_contact_id AND v.trashed_at IS NULL AND can_work_lead(p_contact_id, 'viewer')
    AND chat_waits_for_us(v) AND (v.status <> 'closed' OR v.last_inbound_at > v.closed_at)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.lead_waiting_since(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_waiting_since(UUID) TO authenticated;
