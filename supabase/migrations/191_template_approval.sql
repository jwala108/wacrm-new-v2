-- ============================================================
-- 191_template_approval
--   1. What each blank of a template is, so broadcasts, drips and the inbox
--      can fill it by themselves
--   2. The category we asked Meta for: `category` is what Meta decided
--   3. The bell rings when Meta approves, rejects, pauses or recategorises
-- ============================================================

-- 1. and 2. ---------------------------------------------------
-- blanks: { "1": "name", "2": "date", "3": "other" }, the keys of {{1}}, {{2}}.
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS blanks JSONB,
  ADD COLUMN IF NOT EXISTS category_asked TEXT;

-- 3. ----------------------------------------------------------
-- A `needs_you` row, like ad_alert. `body` is the template's name.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS template_alert TEXT
  CHECK (template_alert IN ('approved', 'rejected', 'paused', 'disabled', 'marketing', 'utility'));

CREATE OR REPLACE FUNCTION public.tell_about_template()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_alert TEXT;
  v_title TEXT;
BEGIN
  -- Before Meta has it, every change is the person's own.
  IF OLD.meta_template_id IS NULL THEN RETURN NULL; END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_alert := CASE NEW.status
      WHEN 'APPROVED' THEN 'approved' WHEN 'REJECTED' THEN 'rejected'
      WHEN 'PAUSED' THEN 'paused' WHEN 'DISABLED' THEN 'disabled' END;
  END IF;
  -- Bad news about the money comes before the news that it was approved.
  IF NEW.category IS DISTINCT FROM OLD.category
     AND NEW.category_asked IS NOT DISTINCT FROM OLD.category_asked
     AND v_alert IS DISTINCT FROM 'rejected' THEN
    v_alert := CASE NEW.category WHEN 'Marketing' THEN 'marketing' WHEN 'Utility' THEN 'utility' ELSE v_alert END;
  END IF;
  IF v_alert IS NULL THEN RETURN NULL; END IF;

  -- Stored in English; people see a translation.
  v_title := CASE v_alert
    WHEN 'approved' THEN 'Template approved' WHEN 'rejected' THEN 'Meta said no to a template'
    WHEN 'paused' THEN 'Meta paused a template' WHEN 'disabled' THEN 'Meta switched a template off'
    WHEN 'marketing' THEN 'Meta made a template Marketing' ELSE 'Meta made a template Utility' END;

  INSERT INTO notifications (account_id, user_id, type, template_alert, title, body)
  SELECT NEW.account_id, p.user_id, 'needs_you', v_alert, v_title, NEW.name
  FROM profiles p
  WHERE p.account_id = NEW.account_id AND p.account_role IN ('owner', 'admin') AND p.blocked_at IS NULL;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tell_about_template() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tell_about_template ON message_templates;
CREATE TRIGGER tell_about_template
  AFTER UPDATE OF status, category ON message_templates
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.category IS DISTINCT FROM NEW.category)
  EXECUTE FUNCTION public.tell_about_template();
