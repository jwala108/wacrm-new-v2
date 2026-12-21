-- ============================================================
-- 074_ctwa_ad_report
--
-- Per-ad results for click-to-WhatsApp leads: how many leads each ad
-- brought, where they are now, and what reached Meta. Ads are keyed by
-- the first-touch referral (referral_source.source_id, 063), so a lead
-- is counted once, under the ad that brought it in.
--
-- SECURITY INVOKER: RLS on contacts / capi_events_log scopes it to the
-- caller's account.
-- ============================================================

CREATE OR REPLACE FUNCTION public.ctwa_ad_report(
  p_since TIMESTAMPTZ,
  p_until TIMESTAMPTZ
)
RETURNS TABLE (
  ad_id TEXT,
  headline TEXT,
  source_url TEXT,
  leads BIGINT,
  -- { "<lead_stage_id>": count, ... }
  stage_counts JSONB,
  events_sent BIGINT,
  events_failed BIGINT,
  purchases BIGINT,
  purchase_value NUMERIC,
  currency TEXT,
  last_lead_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH ad_leads AS (
    SELECT
      c.id,
      c.lead_stage_id,
      coalesce(nullif(c.referral_source->>'source_id', ''), '(unknown)') AS ad_id,
      c.referral_source->>'headline' AS headline,
      c.referral_source->>'source_url' AS source_url,
      coalesce(c.referral_received_at, c.created_at) AS lead_at
    FROM contacts c
    WHERE (c.ctwa_clid IS NOT NULL OR c.referral_source->>'source_type' = 'ad')
      AND coalesce(c.referral_received_at, c.created_at) >= coalesce(p_since, '-infinity'::timestamptz)
      AND coalesce(c.referral_received_at, c.created_at) < coalesce(p_until, 'infinity'::timestamptz)
  ),
  per_stage AS (
    SELECT ad_id, jsonb_object_agg(coalesce(lead_stage_id::text, 'none'), n) AS stage_counts
    FROM (SELECT ad_id, lead_stage_id, count(*) AS n FROM ad_leads GROUP BY 1, 2) s
    GROUP BY ad_id
  ),
  per_event AS (
    SELECT
      a.ad_id,
      count(*) FILTER (WHERE l.status = 'sent') AS events_sent,
      count(*) FILTER (WHERE l.status = 'failed') AS events_failed,
      count(*) FILTER (WHERE l.status = 'sent' AND l.event_name = 'Purchase') AS purchases,
      coalesce(sum(l.value) FILTER (WHERE l.status = 'sent' AND l.event_name = 'Purchase'), 0) AS purchase_value,
      max(l.currency) FILTER (WHERE l.event_name = 'Purchase') AS currency
    FROM ad_leads a
    JOIN capi_events_log l ON l.contact_id = a.id
    GROUP BY a.ad_id
  )
  SELECT
    a.ad_id,
    max(a.headline),
    max(a.source_url),
    count(*),
    ps.stage_counts,
    coalesce(pe.events_sent, 0),
    coalesce(pe.events_failed, 0),
    coalesce(pe.purchases, 0),
    coalesce(pe.purchase_value, 0),
    pe.currency,
    max(a.lead_at)
  FROM ad_leads a
  JOIN per_stage ps ON ps.ad_id = a.ad_id
  LEFT JOIN per_event pe ON pe.ad_id = a.ad_id
  GROUP BY a.ad_id, ps.stage_counts, pe.events_sent, pe.events_failed, pe.purchases, pe.purchase_value, pe.currency
  ORDER BY count(*) DESC, a.ad_id
  LIMIT 200;
$$;

ALTER FUNCTION public.ctwa_ad_report(TIMESTAMPTZ, TIMESTAMPTZ) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ctwa_ad_report(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ctwa_ad_report(TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
GRANT EXECUTE ON FUNCTION public.ctwa_ad_report(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
