-- Marketing opt-out. The customer still gets answers when they write;
-- broadcasts and automatic marketing leave them out.
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS opted_out_at TIMESTAMPTZ,
  -- keyword: wrote STOP. whatsapp: used WhatsApp's own setting.
  -- manual: a team member marked it.
  ADD COLUMN IF NOT EXISTS opted_out_source TEXT;

ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_opted_out_source_known;
ALTER TABLE contacts ADD CONSTRAINT contacts_opted_out_source_known
  CHECK (opted_out_source IS NULL OR opted_out_source IN ('keyword', 'whatsapp', 'manual'));

CREATE INDEX IF NOT EXISTS idx_contacts_account_opted_out
  ON contacts (account_id) WHERE opted_out_at IS NOT NULL;
