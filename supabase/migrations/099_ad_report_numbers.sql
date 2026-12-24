-- The ad report can also show the stages beside the path (Lost, Junk): how
-- many leads of each ad are in them now. Only adds keys to what ad_leads()
-- answers, so the version before this one keeps working.

CREATE OR REPLACE FUNCTION public.ad_leads(p_from date, p_to date, p_tz text DEFAULT 'UTC'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_account UUID;
  v_tz      TEXT;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  SELECT p.tz, p.starts, p.ends INTO v_tz, v_start, v_end FROM report_period(p_from, p_to, p_tz) p;

  RETURN (
    WITH leads AS MATERIALIZED (
      SELECT * FROM lead_progress(v_account, least(v_start, now() - interval '180 days')) WHERE ad_id IS NOT NULL
    ), st AS (SELECT * FROM lead_steps(v_account) WHERE step IS NOT NULL),
    side AS (SELECT s.id, s.name, s.place, x.color FROM lead_steps(v_account) s JOIN lead_stages x ON x.id = s.id WHERE s.step IS NULL)
    SELECT jsonb_build_object(
      -- Spend is for the whole account, so it says nothing next to a part of the leads.
      'onlyOwn', sees_only_own_leads(),
      'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'target', st.target_cost,
                                                             'color', (SELECT x.color FROM lead_stages x WHERE x.id = st.id))
                                           ORDER BY step) FROM st), '[]'),
      -- Lost, Junk and the like: not a step towards the sale, so only who is there now.
      'others', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'color', color) ORDER BY place) FROM side), '[]'),
      'ads', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', a.ad_id, 'headline', a.headline, 'body', a.body,
          'leads', a.leads, 'won', a.won, 'lost', a.lost,
          'reached', (SELECT jsonb_agg((SELECT count(*) FROM leads l
                        WHERE l.ad_id = a.ad_id AND l.lead_at >= v_start AND l.lead_at < v_end AND l.step >= st.step) ORDER BY st.step) FROM st),
          'inOthers', coalesce((SELECT jsonb_agg((SELECT count(*) FROM leads l
                        WHERE l.ad_id = a.ad_id AND l.lead_at >= v_start AND l.lead_at < v_end AND l.stage_id = side.id) ORDER BY side.place) FROM side), '[]'))
          ORDER BY a.leads DESC, a.last_at DESC)
        FROM (
          SELECT ad_id, max(lead_at) AS last_at,
            (array_agg(headline ORDER BY lead_at DESC) FILTER (WHERE headline IS NOT NULL))[1] AS headline,
            (array_agg(body ORDER BY lead_at DESC) FILTER (WHERE body IS NOT NULL))[1] AS body,
            count(*) FILTER (WHERE lead_at >= v_start AND lead_at < v_end) AS leads,
            count(*) FILTER (WHERE lead_at >= v_start AND lead_at < v_end AND result = 'won') AS won,
            count(*) FILTER (WHERE lead_at >= v_start AND lead_at < v_end AND result = 'lost') AS lost
          FROM leads GROUP BY ad_id ORDER BY 5 DESC, 2 DESC LIMIT 200) a), '[]'))
  );
END;
$function$;
