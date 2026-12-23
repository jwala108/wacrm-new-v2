-- Follow-up tasks: what to do for a contact, when, and who does it.
CREATE TABLE IF NOT EXISTS tasks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id          UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  title               TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  due_at              TIMESTAMPTZ NOT NULL,
  assigned_to         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  completed_at        TIMESTAMPTZ,
  completed_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reminded_at         TIMESTAMPTZ,
  -- The customer wrote after the task was made. The task stays open.
  customer_replied_at TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_account_open_due
  ON tasks (account_id, due_at) WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_contact ON tasks (contact_id, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_to_remind
  ON tasks (due_at) WHERE completed_at IS NULL AND reminded_at IS NULL;

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;

-- The contact lookup runs under the caller's own row security, so a task
-- is visible exactly when its contact is.
DROP POLICY IF EXISTS tasks_select ON tasks;
CREATE POLICY tasks_select ON tasks FOR SELECT USING (
  is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = tasks.contact_id)
);
DROP POLICY IF EXISTS tasks_insert ON tasks;
CREATE POLICY tasks_insert ON tasks FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = tasks.contact_id AND c.account_id = tasks.account_id)
);
DROP POLICY IF EXISTS tasks_update ON tasks;
CREATE POLICY tasks_update ON tasks FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = tasks.contact_id AND c.account_id = tasks.account_id)
  );
DROP POLICY IF EXISTS tasks_delete ON tasks;
CREATE POLICY tasks_delete ON tasks FOR DELETE USING (is_account_member(account_id, 'agent'));

REVOKE ALL ON TABLE tasks FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tasks TO authenticated;
GRANT ALL ON TABLE tasks TO service_role;

CREATE OR REPLACE FUNCTION public.tasks_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_to IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to)
     AND NOT EXISTS (
       SELECT 1 FROM profiles WHERE user_id = NEW.assigned_to AND account_id = NEW.account_id
     ) THEN
    RAISE EXCEPTION 'the task must go to a member of this account' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Moved to another time: remind again then, and what the customer
    -- wrote so far has been dealt with.
    IF NEW.due_at IS DISTINCT FROM OLD.due_at THEN
      NEW.reminded_at := NULL;
      NEW.customer_replied_at := NULL;
    END IF;
    IF NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL THEN
      NEW.completed_by := coalesce(auth.uid(), NEW.completed_by);
    ELSIF NEW.completed_at IS NULL THEN
      NEW.completed_by := NULL;
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.tasks_before_write() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tasks_before_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tasks_before_write ON tasks;
CREATE TRIGGER tasks_before_write
  BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.tasks_before_write();

-- The contacts table shows the next open task. Kept on the contact so the
-- list needs no join.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS next_task_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.tasks_sync_contact()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact UUID := coalesce(NEW.contact_id, OLD.contact_id);
BEGIN
  UPDATE contacts c
  SET next_task_at = (
    SELECT min(t.due_at) FROM tasks t WHERE t.contact_id = v_contact AND t.completed_at IS NULL
  )
  WHERE c.id = v_contact;
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.tasks_sync_contact() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tasks_sync_contact() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tasks_sync_contact ON tasks;
CREATE TRIGGER tasks_sync_contact
  AFTER INSERT OR DELETE OR UPDATE OF due_at, completed_at ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.tasks_sync_contact();

-- Notifications for tasks.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_handover', 'ai_failed', 'task_due', 'task_assigned'));

CREATE OR REPLACE FUNCTION public.notify_task_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Nobody needs telling about a task they gave themselves.
  IF NEW.assigned_to IS NULL
     OR auth.uid() IS NULL
     OR NEW.assigned_to = auth.uid()
     OR NEW.completed_at IS NOT NULL
     OR (TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to) THEN
    RETURN NULL;
  END IF;
  INSERT INTO notifications
    (account_id, user_id, type, contact_id, conversation_id, actor_user_id, task_id, title, body)
  VALUES (
    NEW.account_id, NEW.assigned_to, 'task_assigned', NEW.contact_id,
    (SELECT id FROM conversations WHERE contact_id = NEW.contact_id AND account_id = NEW.account_id LIMIT 1),
    auth.uid(), NEW.id, 'New task for you', NEW.title
  );
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.notify_task_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_task_assigned() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS notify_task_assigned ON tasks;
CREATE TRIGGER notify_task_assigned
  AFTER INSERT OR UPDATE OF assigned_to ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.notify_task_assigned();

-- Reminders for tasks whose time has come. Called every minute (088).
CREATE OR REPLACE FUNCTION public.remind_due_tasks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH due AS (
    UPDATE tasks t
    SET reminded_at = now()
    FROM contacts c, accounts a
    WHERE t.completed_at IS NULL
      AND t.reminded_at IS NULL
      AND t.due_at <= now()
      AND c.id = t.contact_id
      AND a.id = t.account_id
      AND a.disabled_at IS NULL
    RETURNING t.*
  )
  INSERT INTO notifications (account_id, user_id, type, contact_id, conversation_id, task_id, title, body)
  SELECT d.account_id, coalesce(d.assigned_to, a.owner_user_id), 'task_due', d.contact_id,
         (SELECT v.id FROM conversations v WHERE v.contact_id = d.contact_id AND v.account_id = d.account_id LIMIT 1),
         d.id, 'Task due', d.title
  FROM due d JOIN accounts a ON a.id = d.account_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

ALTER FUNCTION public.remind_due_tasks() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.remind_due_tasks() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remind_due_tasks() TO service_role;

-- The follow-up dates people already set become tasks. A date had no
-- time; 04:30 UTC is 10:00 in India. Past ones are marked as reminded so
-- the switch does not set off a pile of alerts.
INSERT INTO tasks (account_id, contact_id, title, due_at, assigned_to, created_by, reminded_at)
SELECT c.account_id, c.id, 'Follow up',
       (c.follow_up_date + TIME '04:30') AT TIME ZONE 'UTC',
       CASE WHEN p.user_id IS NOT NULL THEN c.user_id ELSE a.owner_user_id END,
       NULL,
       CASE WHEN (c.follow_up_date + TIME '04:30') AT TIME ZONE 'UTC' <= now() THEN now() END
FROM contacts c
JOIN accounts a ON a.id = c.account_id
LEFT JOIN profiles p ON p.user_id = c.user_id AND p.account_id = c.account_id
WHERE c.follow_up_date IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.contact_id = c.id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'tasks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE tasks;
  END IF;
END $$;
