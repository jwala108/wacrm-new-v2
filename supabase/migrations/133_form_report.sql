-- Contacts by lead form, and what each form brought.
--
-- * list_contacts(): as in 098 and 108, plus p_form: {"form_id", "campaign_id",
--   "platform", "field_id", "value"}, each may be missing. `value` is a LIKE
--   pattern the app has escaped.
-- * form_filters(): the forms and campaigns there are to choose from.
-- * form_results(): Ads > Reports > Forms, without the spend, which Meta has.

DROP FUNCTION IF EXISTS public.list_contacts(uuid[], text, text, uuid[], boolean, text, text, uuid, boolean, text[], timestamp with time zone, timestamp with time zone, boolean, text, boolean, integer, integer);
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
    'last_text', v.last_message_text, 'total_value', coalesce(g.total_value, 0),
    'last_from', CASE WHEN g.last_at IS NULL THEN NULL WHEN g.last_at = g.they_at THEN 'customer' ELSE 'us' END,
    'window_ends_at', CASE WHEN g.they_at > now() - interval '24 hours' THEN g.they_at + interval '24 hours' END),
    g.total
  FROM page g JOIN contacts c ON c.id = g.id LEFT JOIN conversations v ON v.id = g.chat_id
  ORDER BY g.place;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_contacts(uuid[], text, text, uuid[], boolean, text, text, uuid, boolean, text[], timestamp with time zone, timestamp with time zone, boolean, text, boolean, integer, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_contacts(uuid[], text, text, uuid[], boolean, text, text, uuid, boolean, text[], timestamp with time zone, timestamp with time zone, boolean, text, boolean, integer, integer, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.form_filters()
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH l AS (
    SELECT f.* FROM form_leads f JOIN contacts c ON c.id = f.contact_id AND c.deleted_at IS NULL
    WHERE is_account_member(f.account_id) AND f.account_id = (SELECT p.account_id FROM profiles p WHERE p.user_id = auth.uid())
      AND (NOT sees_only_own_leads() OR c.owner_id = auth.uid() OR is_my_lead(c.id))
  )
  SELECT jsonb_build_object(
    'forms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.form_id, 'name', x.name) ORDER BY lower(x.name)) FROM (
      SELECT form_id, coalesce((array_agg(form_name ORDER BY lead_at DESC) FILTER (WHERE form_name IS NOT NULL))[1], form_id) AS name FROM l GROUP BY form_id) x), '[]'),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.campaign_id, 'name', x.name) ORDER BY lower(x.name)) FROM (
      SELECT campaign_id, coalesce((array_agg(campaign_name ORDER BY lead_at DESC) FILTER (WHERE campaign_name IS NOT NULL))[1], campaign_id) AS name FROM l WHERE campaign_id IS NOT NULL GROUP BY campaign_id) x), '[]'));
$$;
REVOKE ALL ON FUNCTION public.form_filters() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.form_filters() TO authenticated;

-- One row for each form and ad. Test leads and old leads somebody brought do
-- not count. `first_answer`: minutes until a member or the AI agent wrote, or
-- a member called; what the CRM sends by itself is no answer.
CREATE OR REPLACE FUNCTION public.form_results(p_from DATE, p_to DATE, p_tz TEXT DEFAULT 'UTC')
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
  v_step    INTEGER;
  v_stage   TEXT;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  SELECT p.starts, p.ends INTO v_start, v_end FROM report_period(p_from, p_to, p_tz) p;
  SELECT s.step, s.name INTO v_step, v_stage FROM lead_steps(v_account) s JOIN lead_stages x ON x.id = s.id
  WHERE s.step IS NOT NULL AND (x.meta_event = 'QualifiedLead' OR s.name ILIKE 'qualif%')
  ORDER BY (x.meta_event = 'QualifiedLead') DESC NULLS LAST, s.step LIMIT 1;

  RETURN (
    WITH way AS MATERIALIZED (
      SELECT * FROM lead_progress(v_account, '-infinity')
    ), l AS MATERIALIZED (
      SELECT f.form_id, f.form_name, f.ad_id, f.ad_name, f.contact_id, f.lead_at,
        f.lead_at >= v_start AND f.lead_at < v_end AS inside, w.step, w.result
      FROM form_leads f LEFT JOIN way w ON w.contact_id = f.contact_id
      WHERE f.account_id = v_account AND f.source = 'meta' AND NOT f.is_test AND f.import_id IS NULL AND f.lead_at < v_end
        -- A lead that could not come in was paid for all the same.
        AND (w.contact_id IS NOT NULL OR (f.contact_id IS NULL AND NOT sees_only_own_leads()))
    ), answered AS (
      SELECT l.form_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.at - l.lead_at) / 60) AS minutes
      FROM l CROSS JOIN LATERAL (
        SELECT min(x.at) AS at FROM (
          SELECT min(m.created_at) AS at FROM conversations v JOIN messages m ON m.conversation_id = v.id
          WHERE v.contact_id = l.contact_id AND m.created_at > l.lead_at AND (m.sender_type = 'agent' OR m.ai_generated) AND m.status <> 'failed'
          UNION ALL
          SELECT min(k.created_at) FROM contact_calls k WHERE k.contact_id = l.contact_id AND k.created_at > l.lead_at) x) a
      WHERE l.inside AND a.at IS NOT NULL GROUP BY l.form_id
    ), forms AS (
      SELECT form_id, (array_agg(form_name ORDER BY lead_at DESC) FILTER (WHERE form_name IS NOT NULL))[1] AS name,
        count(*) FILTER (WHERE inside) AS leads,
        count(DISTINCT contact_id) FILTER (WHERE inside AND step >= v_step) AS qualified,
        count(DISTINCT contact_id) FILTER (WHERE inside AND result = 'won') AS customers
      FROM l GROUP BY form_id
    ), ads AS (
      SELECT form_id, ad_id, (array_agg(ad_name ORDER BY lead_at DESC) FILTER (WHERE ad_name IS NOT NULL))[1] AS name,
        max(lead_at) AS last_at,
        count(*) FILTER (WHERE inside) AS leads,
        count(DISTINCT contact_id) FILTER (WHERE inside AND step >= v_step) AS qualified,
        count(DISTINCT contact_id) FILTER (WHERE inside AND result = 'won') AS customers
      FROM l WHERE ad_id IS NOT NULL GROUP BY form_id, ad_id
    )
    SELECT jsonb_build_object('only_own', sees_only_own_leads(), 'qualified_stage', v_stage,
      'forms', coalesce(jsonb_agg(jsonb_build_object('id', f.form_id, 'name', coalesce(f.name, f.form_id), 'leads', f.leads,
        'qualified', f.qualified, 'customers', f.customers, 'first_answer', round(a.minutes::numeric, 1),
        'ads', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.ad_id, 'name', d.name, 'leads', d.leads, 'qualified', d.qualified, 'customers', d.customers)
                         ORDER BY d.leads DESC, d.last_at DESC) FROM ads d WHERE d.form_id = f.form_id), '[]'))
        ORDER BY f.leads DESC, f.name), '[]'))
    FROM forms f LEFT JOIN answered a ON a.form_id = f.form_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.form_results(DATE, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.form_results(DATE, DATE, TEXT) TO authenticated;
