-- ============================================================
-- 205_customer_names: the name a customer gives in the chat becomes the
-- contact's name, unless somebody of the team typed one.
--   1. Who a name is from
--   2. What it was before, for the lead's history
--   3. Chats that are read for a name alone
-- Safe to run twice.
-- ============================================================

-- 1. WHO A NAME IS FROM ---------------------------------------
-- Names from before today could be typed: they stay. Except the ones that are
-- only the number, and the ones that are still as on the lead form.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'contacts' AND column_name = 'name_by_team') THEN
    ALTER TABLE contacts ADD COLUMN name_by_team BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE contacts ALTER COLUMN name_by_team SET DEFAULT FALSE;
    ALTER TABLE contacts DISABLE TRIGGER USER;
    UPDATE contacts c SET name_by_team = FALSE
    WHERE coalesce(c.name, '') !~ '[[:alpha:]]'
       OR EXISTS (SELECT 1 FROM form_leads f, jsonb_array_elements(f.answers) x
                  WHERE f.contact_id = c.id AND lower(btrim(x->>'value')) = lower(btrim(c.name)));
    ALTER TABLE contacts ENABLE TRIGGER USER;
  END IF;
END $$;
COMMENT ON COLUMN contacts.name_by_team IS 'Typed by a person of the team: what the customer writes never replaces it.';

-- Everything a signed-in person saves counts as typed by the team. The app's
-- own writes say it themselves (public API, automations).
CREATE OR REPLACE FUNCTION public.mark_typed_name()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.name IS DISTINCT FROM OLD.name) THEN
    NEW.name_by_team := coalesce(btrim(NEW.name), '') ~ '[[:alpha:]]';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER mark_typed_name BEFORE INSERT OR UPDATE OF name ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.mark_typed_name();

-- 2. WHAT IT WAS BEFORE ---------------------------------------
CREATE TABLE IF NOT EXISTS contact_name_changes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  old_name   TEXT,
  new_name   TEXT NOT NULL,
  -- The customer's own words.
  quote      TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_name_changes_contact_idx ON contact_name_changes (contact_id, changed_at DESC);
ALTER TABLE contact_name_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contact_name_changes FROM anon, authenticated;
GRANT SELECT ON contact_name_changes TO authenticated;
GRANT ALL ON contact_name_changes TO service_role;
DROP POLICY IF EXISTS contact_name_changes_select ON contact_name_changes;
CREATE POLICY contact_name_changes_select ON contact_name_changes FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_name_changes.contact_id));

-- True when the name was changed.
CREATE OR REPLACE FUNCTION public.save_customer_name(p_contact UUID, p_account UUID, p_name TEXT, p_quote TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_old TEXT;
BEGIN
  SELECT name INTO v_old FROM contacts
  WHERE id = p_contact AND account_id = p_account AND NOT name_by_team FOR UPDATE;
  IF NOT FOUND OR lower(btrim(coalesce(v_old, ''))) = lower(btrim(p_name)) THEN RETURN FALSE; END IF;
  UPDATE contacts SET name = btrim(p_name) WHERE id = p_contact;
  INSERT INTO contact_name_changes (account_id, contact_id, old_name, new_name, quote)
  VALUES (p_account, p_contact, v_old, btrim(p_name), p_quote);
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.save_customer_name(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_customer_name(UUID, UUID, TEXT, TEXT) TO service_role;

-- 3. CHATS READ FOR A NAME ALONE ------------------------------
-- As in 195, plus chats where no stage rule is left to look for, when we have
-- just asked for the name. The same words are in asksForName() of the app.
CREATE OR REPLACE FUNCTION public.stage_checks_due()
RETURNS TABLE (contact_id UUID, account_id UUID, conversation_id UUID, said_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT c.id, c.account_id, v.id, v.last_inbound_at
  FROM conversations v
  JOIN contacts c ON c.id = v.contact_id AND c.deleted_at IS NULL
  JOIN accounts a ON a.id = c.account_id AND a.disabled_at IS NULL
  JOIN ai_configs k ON k.account_id = c.account_id AND k.is_active
  LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
  LEFT JOIN lead_stage_reads d ON d.conversation_id = v.id
  WHERE v.trashed_at IS NULL
    AND v.last_inbound_at BETWEEN now() - interval '3 days' AND now() - interval '1 minute'
    AND ((g.meta_event IS DISTINCT FROM 'Purchase'
          AND EXISTS (SELECT 1 FROM ai_stage_rules r
                      WHERE r.account_id = c.account_id AND r.mode <> 'manual' AND btrim(r.rule) <> ''
                        AND r.lead_stage_id IS DISTINCT FROM c.lead_stage_id))
      OR (NOT c.name_by_team
          AND EXISTS (SELECT 1 FROM messages m
                      WHERE m.conversation_id = v.id AND m.sender_type <> 'customer'
                        AND m.created_at BETWEEN v.last_inbound_at - interval '1 day' AND v.last_inbound_at
                        AND m.content_text ~* '(\m(name|naam|nombre|nome)\M|नाम|이름|성함)')))
    AND (d.read_until IS NULL OR d.read_until < v.last_inbound_at)
    -- Also the pause after a failed try.
    AND (d.claimed_at IS NULL OR d.claimed_at < now() - interval '15 minutes')
  ORDER BY v.last_inbound_at DESC;
$$;
REVOKE ALL ON FUNCTION public.stage_checks_due() FROM PUBLIC, anon, authenticated;
