-- ============================================================
-- 098: the Board beside the contacts list
--
-- `list_contacts()` stays as it is and also gives the last message and what
-- all found leads are worth together. The board asks it once per stage, so
-- both views read the same leads with the same filters. Contacts are
-- broadcast live, so that a move shows in both without a reload.
-- ============================================================

CREATE OR REPLACE FUNCTION public.list_contacts(p_tag_ids uuid[] DEFAULT NULL::uuid[], p_search text DEFAULT NULL::text, p_phone_pattern text DEFAULT NULL::text, p_lead_stage_ids uuid[] DEFAULT NULL::uuid[], p_from_ad boolean DEFAULT NULL::boolean, p_meta_status text DEFAULT NULL::text, p_stage_kind text DEFAULT NULL::text, p_owner_id uuid DEFAULT NULL::uuid, p_opted_out boolean DEFAULT NULL::boolean, p_sources text[] DEFAULT NULL::text[], p_added_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_added_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_waiting boolean DEFAULT NULL::boolean, p_sort text DEFAULT 'added'::text, p_desc boolean DEFAULT true, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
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
           OR c.phone ILIKE '%' || p_search || '%' OR c.email ILIKE '%' || p_search || '%')
      AND (p_phone_pattern IS NULL OR c.phone_normalized LIKE p_phone_pattern)
      AND (coalesce(cardinality(p_lead_stage_ids), 0) = 0 OR c.lead_stage_id = ANY (p_lead_stage_ids))
      AND (p_stage_kind IS NULL OR s.kind = p_stage_kind)
      AND (p_owner_id IS NULL OR c.owner_id = p_owner_id
           OR (p_owner_id = '00000000-0000-0000-0000-000000000000' AND c.owner_id IS NULL))
      AND (p_opted_out IS NULL OR (c.opted_out_at IS NOT NULL) = p_opted_out)
      AND (p_from_ad IS NULL OR (c.ctwa_clid IS NOT NULL) = p_from_ad)
      AND (p_meta_status IS NULL
           OR (p_meta_status IN ('sent', 'failed', 'pending') AND c.capi_last_status = p_meta_status)
           OR (p_meta_status = 'not_sent' AND c.ctwa_clid IS NOT NULL
               AND (c.capi_last_status IS NULL OR c.capi_last_status = 'skipped_no_clid')))
      AND (coalesce(cardinality(p_sources), 0) = 0 OR c.lead_source = ANY (p_sources))
      AND (p_added_from IS NULL OR c.created_at >= p_added_from)
      AND (p_added_before IS NULL OR c.created_at < p_added_before)
      AND (p_waiting IS NULL OR coalesce(v.waiting, FALSE) = p_waiting)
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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                 WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'contacts') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE contacts;
  END IF;
END $$;
