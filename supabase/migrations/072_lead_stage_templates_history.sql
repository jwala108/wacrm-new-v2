-- ============================================================
-- 072_lead_stage_templates_history
--
-- Follow-ups to 071 (CTWA Conversions API):
--
--   1. Default stages gain "Interested" (LeadSubmitted) and "Lost".
--      New accounts get them; existing accounts get them only while
--      their stages are still the untouched 071 set.
--   2. apply_lead_stage_template() swaps an account's stages for a
--      ready-made set in one transaction, keeping every contact on a
--      valid stage.
--   3. meta_capi_config: how a Purchase value is chosen, whether agents
--      must confirm before an event is sent, and whether moving a lead
--      BACK to an earlier stage sends anything.
--   4. lead_stage_history: who moved a contact, from where, to where.
-- ============================================================

-- ------------------------------------------------------------
-- 1. NEW DEFAULT STAGE SET
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_default_lead_stages(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM lead_stages WHERE account_id = p_account_id) THEN
    RETURN;
  END IF;
  INSERT INTO lead_stages (account_id, name, color, position, meta_event, is_default)
  VALUES
    (p_account_id, 'New',        '#3b82f6', 0, NULL,            TRUE),
    (p_account_id, 'Interested', '#f59e0b', 1, 'LeadSubmitted', FALSE),
    (p_account_id, 'Qualified',  '#22c55e', 2, 'QualifiedLead', FALSE),
    (p_account_id, 'Customer',   '#a855f7', 3, 'Purchase',      FALSE),
    (p_account_id, 'Lost',       '#ef4444', 4, NULL,            FALSE),
    (p_account_id, 'Junk',       '#9ca3af', 5, NULL,            FALSE);
END;
$$;

ALTER FUNCTION public.seed_default_lead_stages(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_default_lead_stages(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_default_lead_stages(UUID) TO service_role;

-- Accounts whose stages are exactly the four 071 defaults, unchanged
-- (names, events, order): add the two new stages and renumber. Anyone
-- who customised their stages is left alone.
DO $$
DECLARE
  a RECORD;
BEGIN
  FOR a IN
    SELECT account_id
    FROM lead_stages
    GROUP BY account_id
    HAVING count(*) = 4
       AND string_agg(name || ':' || coalesce(meta_event, '-'), ',' ORDER BY position)
           = 'New:-,Qualified:QualifiedLead,Junk:-,Customer:Purchase'
  LOOP
    UPDATE lead_stages SET position = CASE name
        WHEN 'New' THEN 0 WHEN 'Qualified' THEN 2 WHEN 'Customer' THEN 3 WHEN 'Junk' THEN 5
      END
    WHERE account_id = a.account_id;

    INSERT INTO lead_stages (account_id, name, color, position, meta_event, is_default)
    VALUES
      (a.account_id, 'Interested', '#f59e0b', 1, 'LeadSubmitted', FALSE),
      (a.account_id, 'Lost',       '#ef4444', 4, NULL,            FALSE)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- 2. TEMPLATES
--
-- p_stages: [{ "name", "color", "meta_event" }, ...] in order; the
-- first is the default. Stages are matched by name (case-insensitive)
-- so a contact in "Qualified" stays in "Qualified" when both sets have
-- it. Contacts whose stage disappears move to the new default. The
-- template definitions live in the app (src/lib/capi/templates.ts);
-- only the server calls this, after checking the caller is an admin.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_lead_stage_template(
  p_account_id UUID,
  p_stages JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_pos INTEGER := 0;
  v_id UUID;
  v_keep UUID[] := '{}';
  v_default UUID;
BEGIN
  IF jsonb_typeof(p_stages) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_stages) = 0
     OR jsonb_array_length(p_stages) > 30 THEN
    RAISE EXCEPTION 'template must be a non-empty array of at most 30 stages'
      USING ERRCODE = '22023';
  END IF;

  -- The default moves to the template's first stage; clear it first so
  -- the one-default unique index never sees two.
  UPDATE lead_stages SET is_default = FALSE
  WHERE account_id = p_account_id AND is_default;

  -- Park existing positions out of the way of the new ones.
  UPDATE lead_stages SET position = position + 1000
  WHERE account_id = p_account_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_stages) LOOP
    SELECT id INTO v_id FROM lead_stages
    WHERE account_id = p_account_id
      AND lower(name) = lower(btrim(v_item->>'name'));

    IF v_id IS NULL THEN
      INSERT INTO lead_stages (account_id, name, color, position, meta_event, is_default)
      VALUES (
        p_account_id,
        btrim(v_item->>'name'),
        coalesce(v_item->>'color', '#3b82f6'),
        v_pos,
        nullif(v_item->>'meta_event', ''),
        v_pos = 0
      )
      RETURNING id INTO v_id;
    ELSE
      UPDATE lead_stages
      SET color = coalesce(v_item->>'color', color),
          position = v_pos,
          meta_event = nullif(v_item->>'meta_event', ''),
          is_default = (v_pos = 0)
      WHERE id = v_id;
    END IF;

    IF v_pos = 0 THEN v_default := v_id; END IF;
    v_keep := v_keep || v_id;
    v_pos := v_pos + 1;
    v_id := NULL;
  END LOOP;

  UPDATE contacts SET lead_stage_id = v_default
  WHERE account_id = p_account_id
    AND (lead_stage_id IS NULL OR NOT (lead_stage_id = ANY (v_keep)));

  DELETE FROM lead_stages
  WHERE account_id = p_account_id AND NOT (id = ANY (v_keep));
END;
$$;

ALTER FUNCTION public.apply_lead_stage_template(UUID, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_lead_stage_template(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_lead_stage_template(UUID, JSONB) TO service_role;

-- ------------------------------------------------------------
-- 3. SENDING RULES
-- ------------------------------------------------------------
ALTER TABLE meta_capi_config
  -- Where a Purchase value comes from:
  --   auto       lead value, else the latest open deal, else 0 (071 behaviour)
  --   lead_value only the contact's lead value
  --   deal       only the latest open deal
  --   fixed      always fixed_value
  ADD COLUMN IF NOT EXISTS value_mode TEXT NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS fixed_value NUMERIC(12,2),
  -- Ask the agent "send X to Meta?" before a stage change that sends one.
  ADD COLUMN IF NOT EXISTS confirm_before_send BOOLEAN NOT NULL DEFAULT FALSE,
  -- Moving a lead to an EARLIER stage (lower position) sends nothing.
  ADD COLUMN IF NOT EXISTS skip_backward_moves BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE meta_capi_config DROP CONSTRAINT IF EXISTS meta_capi_config_value_mode_known;
ALTER TABLE meta_capi_config ADD CONSTRAINT meta_capi_config_value_mode_known
  CHECK (value_mode IN ('auto', 'lead_value', 'deal', 'fixed'));

ALTER TABLE meta_capi_config DROP CONSTRAINT IF EXISTS meta_capi_config_fixed_value_ok;
ALTER TABLE meta_capi_config ADD CONSTRAINT meta_capi_config_fixed_value_ok
  CHECK (
    (fixed_value IS NULL OR fixed_value >= 0)
    AND (value_mode <> 'fixed' OR fixed_value IS NOT NULL)
  );

-- ------------------------------------------------------------
-- 4. STAGE HISTORY
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  from_stage_id UUID REFERENCES lead_stages(id) ON DELETE SET NULL,
  to_stage_id UUID REFERENCES lead_stages(id) ON DELETE SET NULL,
  -- Names at the time of the move, so history still reads after a stage
  -- is renamed or deleted.
  from_stage_name TEXT,
  to_stage_name TEXT,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lead_stage_history_contact
  ON lead_stage_history(contact_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_stage_history_account
  ON lead_stage_history(account_id, changed_at DESC);

ALTER TABLE lead_stage_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_stage_history_select ON lead_stage_history;
CREATE POLICY lead_stage_history_select ON lead_stage_history FOR SELECT
  USING (is_account_member(account_id));

-- Written only by the trigger below.
REVOKE INSERT, UPDATE, DELETE ON TABLE lead_stage_history FROM anon, authenticated;
GRANT SELECT ON TABLE lead_stage_history TO authenticated;
GRANT ALL ON TABLE lead_stage_history TO service_role;

CREATE OR REPLACE FUNCTION public.contacts_log_lead_stage_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.lead_stage_id IS DISTINCT FROM OLD.lead_stage_id THEN
    INSERT INTO lead_stage_history (
      account_id, contact_id, from_stage_id, to_stage_id,
      from_stage_name, to_stage_name, changed_by
    )
    VALUES (
      NEW.account_id, NEW.id, OLD.lead_stage_id, NEW.lead_stage_id,
      (SELECT name FROM lead_stages WHERE id = OLD.lead_stage_id),
      (SELECT name FROM lead_stages WHERE id = NEW.lead_stage_id),
      -- NULL for service-role writes (webhook, templates).
      (SELECT id FROM auth.users WHERE id = auth.uid())
    );
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.contacts_log_lead_stage_change() OWNER TO postgres;

DROP TRIGGER IF EXISTS contacts_log_lead_stage_change ON contacts;
CREATE TRIGGER contacts_log_lead_stage_change
  AFTER UPDATE OF lead_stage_id ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.contacts_log_lead_stage_change();
