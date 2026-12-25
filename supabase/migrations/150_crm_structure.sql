-- ============================================================
-- 150: one place for each setting.
--   1. The business's own brand and office timing, on accounts
--   2. AI usage tells the lead score, a customer's date and Test chat apart
-- Safe to run again, and safe to run before the code that uses it.
-- ============================================================

-- ------------------------------------------------------------
-- 1. BRAND AND OFFICE TIMING
-- ------------------------------------------------------------
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_name TEXT
    CHECK (length(btrim(brand_name)) BETWEEN 1 AND 40),
  -- A PNG the browser made, at most 256 by 256.
  ADD COLUMN IF NOT EXISTS brand_logo TEXT
    CHECK (brand_logo ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' AND length(brand_logo) <= 300000),
  ADD COLUMN IF NOT EXISTS brand_logo_at TIMESTAMPTZ,
  -- {"days": [1,2], "from": "10:00", "to": "19:00", "tz": "Asia/Kolkata"}; 0 is Sunday.
  ADD COLUMN IF NOT EXISTS office_hours JSONB;

-- As in 077, and office_hours too: a wrong time zone would stop the timer
-- of every account, so it is set only through set_office_hours().
CREATE OR REPLACE FUNCTION public.enforce_account_identity_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
      OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.disabled_at IS DISTINCT FROM OLD.disabled_at
      OR NEW.office_hours IS DISTINCT FROM OLD.office_hours)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'owner_user_id, id, created_at, disabled_at and office_hours cannot be changed directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- The account's working hours: its office timing, else those of its first
-- campaign, else Monday to Saturday, 10 to 7.
CREATE OR REPLACE FUNCTION public.working_hours(
  p_account_id UUID, OUT timezone TEXT, OUT send_days INTEGER[], OUT send_from TIME, OUT send_to TIME
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(o.h->>'tz', nullif(st.timezone, 'UTC'), k.timezone, 'UTC'),
         coalesce((SELECT array_agg(d::int ORDER BY d::int) FROM jsonb_array_elements_text(o.h->'days') d),
                  k.send_days, '{1,2,3,4,5,6}'),
         coalesce((o.h->>'from')::time, k.send_from, '10:00'),
         coalesce((o.h->>'to')::time, k.send_to, '19:00')
  FROM (SELECT p_account_id AS id) a
  LEFT JOIN LATERAL (SELECT x.office_hours AS h FROM accounts x WHERE x.id = a.id) o ON TRUE
  LEFT JOIN follow_up_settings st ON st.account_id = a.id
  LEFT JOIN LATERAL (
    SELECT d.timezone, d.send_days, d.send_from, d.send_to FROM drip_campaigns d
    WHERE d.account_id = a.id ORDER BY d.created_at LIMIT 1) k ON TRUE;
$$;

-- As in 093, with the office timing over the saved one.
CREATE OR REPLACE FUNCTION public.lead_rules(p_account_id UUID)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT '{"when":"ai","how":"least","people":{},"days":[1,2,3,4,5,6],"from":"10:00","till":"19:00",
           "tz":"UTC","night":"wait","nightWho":null,"alert":5,"move":true,"moveMin":15,"tries":2,
           "keep":true,"clock":true,"backup":null,"back":"away","cold":90,"pass":"direct",
           "needWhy":true,"specs":[]}'::jsonb
    || coalesce((SELECT rules FROM lead_sharing WHERE account_id = p_account_id), '{}')
    || coalesce((SELECT jsonb_build_object('days', office_hours->'days', 'from', office_hours->'from',
                                           'till', office_hours->'to', 'tz', office_hours->'tz')
                 FROM accounts WHERE id = p_account_id AND office_hours IS NOT NULL), '{}');
$$;

-- Campaigns that ran in the old timing move along; one with hours of its
-- own keeps them.
CREATE OR REPLACE FUNCTION public.set_office_hours(p_days INTEGER[], p_from TEXT, p_to TEXT, p_tz TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID := (SELECT account_id FROM profiles WHERE user_id = auth.uid());
  v_old RECORD;
  v_days INTEGER[] := (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(p_days) d);
BEGIN
  IF v_account IS NULL OR NOT is_account_member(v_account, 'admin') THEN
    RAISE EXCEPTION 'only the owner and admins set the office timing' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_days IS NULL OR array_position(v_days, NULL) IS NOT NULL OR NOT v_days <@ '{0,1,2,3,4,5,6}'
     OR p_from IS NULL OR p_from !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR p_to IS NULL OR p_to !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR p_from >= p_to
     OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_tz) THEN
    RAISE EXCEPTION 'wrong office timing' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM working_hours(v_account);
  UPDATE drip_campaigns
  SET send_days = v_days, send_from = p_from::time, send_to = p_to::time, timezone = p_tz
  WHERE account_id = v_account AND send_from = v_old.send_from AND send_to = v_old.send_to
    AND timezone = v_old.timezone AND send_days @> v_old.send_days AND send_days <@ v_old.send_days;
  UPDATE accounts
  SET office_hours = jsonb_build_object('days', to_jsonb(v_days), 'from', p_from, 'to', p_to, 'tz', p_tz)
  WHERE id = v_account;
END;
$$;
REVOKE ALL ON FUNCTION public.set_office_hours(INTEGER[], TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_office_hours(INTEGER[], TEXT, TEXT, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 2. AI USAGE
-- ------------------------------------------------------------
ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'stage_check', 'lead_score', 'day_read', 'test_chat'));
