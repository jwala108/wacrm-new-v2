-- ============================================================
-- 102_ad_audiences_rules.sql — lists of people for Meta, rules for ads
--
-- * ad_audiences: a list in the Meta ad account that follows lead stages.
--   The people are sent every night, never those who asked to stop, are
--   blocked or are in the trash (src/lib/ads/audiences.ts).
-- * ad_rules: checked every hour. A rule tells the owner and admins, or
--   turns the ad off; never more than that. In its first two weeks it only
--   tells, whatever it is set to (src/lib/ads/rules.ts).
-- * ad_lead_counts(): leads per ad since a day, for the server.
--
-- Both tables are written by the server only.
-- ============================================================

CREATE TABLE IF NOT EXISTS ad_audiences (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Lists live in one ad account. After a change of ad account the old ones stay hidden.
  ad_account_id TEXT NOT NULL,
  meta_id       TEXT NOT NULL,
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  stage_ids     UUID[] NOT NULL CHECK (cardinality(stage_ids) BETWEEN 1 AND 50),
  people        INTEGER NOT NULL DEFAULT 0,
  sent_at       TIMESTAMPTZ,
  -- Meta's words when the last sending failed.
  error         TEXT,
  similar_id    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ad_audiences_account ON ad_audiences (account_id);

CREATE TABLE IF NOT EXISTS ad_rules (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Null: any lead. The rule is then "spent this much and brought nobody".
  stage_id   UUID REFERENCES lead_stages(id) ON DELETE CASCADE,
  -- The most one lead of the stage may cost.
  cost       NUMERIC CHECK (cost > 0),
  -- Nothing is judged before the ad spent this much in the last 7 days.
  spent      NUMERIC NOT NULL CHECK (spent > 0),
  action     TEXT NOT NULL DEFAULT 'tell' CHECK (action IN ('tell', 'off')),
  is_on      BOOLEAN NOT NULL DEFAULT TRUE,
  -- Ads it caught at the last look, so the same ad is told about once.
  caught     TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((stage_id IS NULL) = (cost IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_ad_rules_account ON ad_rules (account_id);

ALTER TABLE ad_audiences ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ad_audiences, ad_rules FROM anon, authenticated;
GRANT SELECT ON ad_audiences, ad_rules TO authenticated;
GRANT ALL ON ad_audiences, ad_rules TO service_role;
CREATE POLICY ad_audiences_select ON ad_audiences FOR SELECT USING (is_account_member(account_id, 'admin'));
CREATE POLICY ad_rules_select ON ad_rules FOR SELECT USING (is_account_member(account_id, 'admin'));

-- { ad id: { leads, stages: { stage id: leads that came at least so far } } }
CREATE OR REPLACE FUNCTION public.ad_lead_counts(p_account_id UUID, p_from DATE, p_tz TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH leads AS MATERIALIZED (
    SELECT * FROM lead_progress(p_account_id, p_from::timestamp AT TIME ZONE p_tz) WHERE ad_id IS NOT NULL
  )
  SELECT coalesce(jsonb_object_agg(a.ad_id, jsonb_build_object(
    'leads', a.leads,
    'stages', (SELECT coalesce(jsonb_object_agg(s.id, (SELECT count(*) FROM leads l WHERE l.ad_id = a.ad_id AND l.step >= s.step)), '{}')
               FROM lead_steps(p_account_id) s WHERE s.step IS NOT NULL))), '{}')
  FROM (SELECT ad_id, count(*) AS leads FROM leads GROUP BY ad_id) a;
$$;
REVOKE ALL ON FUNCTION public.ad_lead_counts(UUID, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ad_lead_counts(UUID, DATE, TEXT) TO service_role;

-- Two rules to start with, for accounts in rupees that know a qualified
-- lead: one that tells about a dear one, and one that waits to be switched on.
INSERT INTO ad_rules (account_id, stage_id, cost, spent)
SELECT a.id, s.id, 600, 1000
FROM accounts a
JOIN LATERAL (SELECT id FROM lead_steps(a.id) WHERE step > 1 ORDER BY name ILIKE '%qualif%' DESC, step LIMIT 1) s ON TRUE
WHERE a.default_currency = 'INR' AND NOT EXISTS (SELECT 1 FROM ad_rules r WHERE r.account_id = a.id);
INSERT INTO ad_rules (account_id, spent, is_on)
SELECT a.id, 600, FALSE FROM accounts a
WHERE a.default_currency = 'INR' AND NOT EXISTS (SELECT 1 FROM ad_rules r WHERE r.account_id = a.id AND r.stage_id IS NULL);
