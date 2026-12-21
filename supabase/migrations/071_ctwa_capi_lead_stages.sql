-- ============================================================
-- 071_ctwa_capi_lead_stages
--
-- Click-to-WhatsApp (CTWA) Conversions API support.
--
--   1. lead_stages        — per-account, user-editable lead stages. Each
--                           stage can optionally map to one Meta
--                           Business Messaging event (QualifiedLead, ...).
--   2. contacts columns   — lead_stage_id, lead_value, and the latest
--                           ctwa_clid (+ when it was captured).
--   3. meta_capi_config   — per-account dataset id / on-off switch.
--   4. capi_events_log    — audit + dedupe ledger for every event sent.
--
-- Meta does NOT dedupe Business Messaging events, so the unique index
-- on capi_events_log is the only thing standing between a double click
-- on a stage dropdown and a double-counted conversion.
-- ============================================================

-- ------------------------------------------------------------
-- 1. LEAD STAGES
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  position INTEGER NOT NULL DEFAULT 0,
  -- Meta event sent when a contact is moved INTO this stage. NULL = the
  -- stage is CRM-only and nothing is sent to Meta (e.g. "Junk").
  meta_event TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lead_stages_name_not_blank CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  CONSTRAINT lead_stages_color_hex CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  CONSTRAINT lead_stages_meta_event_known CHECK (
    meta_event IS NULL OR meta_event IN (
      'LeadSubmitted', 'QualifiedLead', 'Purchase', 'InitiateCheckout',
      'AddToCart', 'ViewContent', 'OrderCreated', 'OrderShipped'
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_stages_account_name
  ON lead_stages(account_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_lead_stages_account_position
  ON lead_stages(account_id, position);
-- Exactly one default stage per account (new contacts land here).
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_stages_one_default
  ON lead_stages(account_id) WHERE is_default;

ALTER TABLE lead_stages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_stages_select ON lead_stages;
CREATE POLICY lead_stages_select ON lead_stages FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS lead_stages_insert ON lead_stages;
CREATE POLICY lead_stages_insert ON lead_stages FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS lead_stages_update ON lead_stages;
CREATE POLICY lead_stages_update ON lead_stages FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS lead_stages_delete ON lead_stages;
CREATE POLICY lead_stages_delete ON lead_stages FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Seed the starter stages for one account. Idempotent.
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
    (p_account_id, 'New',       '#3b82f6', 0, NULL,            TRUE),
    (p_account_id, 'Qualified', '#22c55e', 1, 'QualifiedLead', FALSE),
    (p_account_id, 'Junk',      '#9ca3af', 2, NULL,            FALSE),
    (p_account_id, 'Customer',  '#a855f7', 3, 'Purchase',      FALSE);
END;
$$;

ALTER FUNCTION public.seed_default_lead_stages(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_default_lead_stages(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_default_lead_stages(UUID) TO service_role;

-- Every new account (signup, "leave account", ...) gets the starter set,
-- without touching handle_new_user() or any membership RPC.
CREATE OR REPLACE FUNCTION public.accounts_seed_lead_stages()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.seed_default_lead_stages(NEW.id);
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.accounts_seed_lead_stages() OWNER TO postgres;

DROP TRIGGER IF EXISTS accounts_seed_lead_stages ON accounts;
CREATE TRIGGER accounts_seed_lead_stages
  AFTER INSERT ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.accounts_seed_lead_stages();

-- Existing accounts.
DO $$
DECLARE
  a RECORD;
BEGIN
  FOR a IN SELECT id FROM accounts LOOP
    PERFORM public.seed_default_lead_stages(a.id);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- 2. CONTACT COLUMNS
-- ------------------------------------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS lead_stage_id UUID REFERENCES lead_stages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lead_stage_changed_at TIMESTAMPTZ,
  -- Optional deal value used as the Purchase event value.
  ADD COLUMN IF NOT EXISTS lead_value NUMERIC(12,2),
  -- Latest click-to-WhatsApp click id. referral_source keeps the FIRST
  -- touch for reporting; this is the one conversions are attributed to.
  ADD COLUMN IF NOT EXISTS ctwa_clid TEXT,
  ADD COLUMN IF NOT EXISTS ctwa_clid_at TIMESTAMPTZ;

ALTER TABLE contacts
  DROP CONSTRAINT IF EXISTS contacts_lead_value_nonneg;
ALTER TABLE contacts
  ADD CONSTRAINT contacts_lead_value_nonneg
  CHECK (lead_value IS NULL OR lead_value >= 0);

ALTER TABLE contacts
  DROP CONSTRAINT IF EXISTS contacts_ctwa_clid_len;
ALTER TABLE contacts
  ADD CONSTRAINT contacts_ctwa_clid_len
  CHECK (ctwa_clid IS NULL OR length(ctwa_clid) BETWEEN 1 AND 512);

CREATE INDEX IF NOT EXISTS idx_contacts_account_lead_stage
  ON contacts(account_id, lead_stage_id);

-- A contact may only point at a stage of its own account (the same class
-- of hole deals had before 068), and a NULL stage on insert falls back to
-- the account's default so every insert path (webhook, CSV import, API)
-- is covered without each one knowing about stages.
CREATE OR REPLACE FUNCTION public.contacts_enforce_lead_stage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stage_account UUID;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.lead_stage_id IS NULL AND NEW.account_id IS NOT NULL THEN
    SELECT id INTO NEW.lead_stage_id
    FROM lead_stages
    WHERE account_id = NEW.account_id AND is_default
    LIMIT 1;
  END IF;

  IF NEW.lead_stage_id IS NOT NULL THEN
    SELECT account_id INTO v_stage_account FROM lead_stages WHERE id = NEW.lead_stage_id;
    IF v_stage_account IS DISTINCT FROM NEW.account_id THEN
      RAISE EXCEPTION 'lead stage does not belong to the contact''s account'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.lead_stage_id IS DISTINCT FROM OLD.lead_stage_id THEN
    NEW.lead_stage_changed_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.contacts_enforce_lead_stage() OWNER TO postgres;

DROP TRIGGER IF EXISTS contacts_enforce_lead_stage ON contacts;
CREATE TRIGGER contacts_enforce_lead_stage
  BEFORE INSERT OR UPDATE OF lead_stage_id ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.contacts_enforce_lead_stage();

-- Backfill: existing contacts start in the default stage, and any click
-- id captured before this migration moves into the new column.
UPDATE contacts c
SET ctwa_clid = left(c.referral_source->>'ctwa_clid', 512),
    ctwa_clid_at = COALESCE(c.referral_received_at, c.created_at)
WHERE c.ctwa_clid IS NULL
  AND c.referral_source ? 'ctwa_clid'
  AND length(btrim(c.referral_source->>'ctwa_clid')) > 0;

UPDATE contacts c
SET lead_stage_id = s.id
FROM lead_stages s
WHERE c.lead_stage_id IS NULL
  AND s.account_id = c.account_id
  AND s.is_default;

-- ------------------------------------------------------------
-- 3. PER-ACCOUNT META CONVERSIONS SETTINGS
--
-- No token column on purpose: events are sent with the account's
-- existing WhatsApp access token (already encrypted in
-- whatsapp_config). It must carry whatsapp_business_manage_events.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS meta_capi_config (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  dataset_id TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  test_event_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT meta_capi_config_dataset_digits CHECK (dataset_id IS NULL OR dataset_id ~ '^[0-9]{5,32}$'),
  CONSTRAINT meta_capi_config_test_code_len CHECK (test_event_code IS NULL OR length(test_event_code) <= 64),
  CONSTRAINT meta_capi_config_enabled_needs_dataset CHECK (NOT is_enabled OR dataset_id IS NOT NULL)
);

ALTER TABLE meta_capi_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meta_capi_config_select ON meta_capi_config;
CREATE POLICY meta_capi_config_select ON meta_capi_config FOR SELECT
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS meta_capi_config_insert ON meta_capi_config;
CREATE POLICY meta_capi_config_insert ON meta_capi_config FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS meta_capi_config_update ON meta_capi_config;
CREATE POLICY meta_capi_config_update ON meta_capi_config FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS meta_capi_config_delete ON meta_capi_config;
CREATE POLICY meta_capi_config_delete ON meta_capi_config FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 4. EVENT LOG (audit + dedupe)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS capi_events_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES lead_stages(id) ON DELETE SET NULL,
  event_name TEXT NOT NULL,
  ctwa_clid TEXT,
  event_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  value NUMERIC(12,2),
  currency TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'skipped_no_clid')),
  attempts INTEGER NOT NULL DEFAULT 0,
  fbtrace_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One event per (contact, event, click). NULL clids (skipped rows)
-- never collide, so an organic lead can still be logged repeatedly.
CREATE UNIQUE INDEX IF NOT EXISTS idx_capi_events_dedupe
  ON capi_events_log(account_id, contact_id, event_name, ctwa_clid);
CREATE INDEX IF NOT EXISTS idx_capi_events_contact
  ON capi_events_log(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_capi_events_account_status
  ON capi_events_log(account_id, status, created_at DESC);

ALTER TABLE capi_events_log ENABLE ROW LEVEL SECURITY;

-- Members can read the log (to see "sent / failed" next to a contact).
-- Nobody writes it through PostgREST: only the server (service role).
DROP POLICY IF EXISTS capi_events_log_select ON capi_events_log;
CREATE POLICY capi_events_log_select ON capi_events_log FOR SELECT
  USING (is_account_member(account_id));

REVOKE INSERT, UPDATE, DELETE ON TABLE capi_events_log FROM anon, authenticated;
