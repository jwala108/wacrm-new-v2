-- ============================================================
-- 135: no lead is left without a message.
--
-- A lead waits in one list (Tasks > Not messaged) from the moment it comes in
-- until a message has reached it, or a person has marked a stage on it.
-- ============================================================

ALTER TABLE contacts
  -- When the first message of ours arrived, on any channel.
  ADD COLUMN IF NOT EXISTS reached_at  TIMESTAMPTZ,
  -- When a person took the lead off the list, who and why.
  ADD COLUMN IF NOT EXISTS cleared_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cleared_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cleared_why TEXT CHECK (cleared_why IN ('wrong_number', 'no_whatsapp', 'not_interested', 'other'));

-- Days until the owner of the lead, and the admins, are reminded; 0 is never.
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS unmessaged_owner_days INTEGER NOT NULL DEFAULT 1 CHECK (unmessaged_owner_days BETWEEN 0 AND 30),
  ADD COLUMN IF NOT EXISTS unmessaged_admin_days INTEGER NOT NULL DEFAULT 2 CHECK (unmessaged_admin_days BETWEEN 0 AND 30),
  ADD COLUMN IF NOT EXISTS retry_form_messages   BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE form_leads
  ADD COLUMN IF NOT EXISTS message_retried  BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS message_taken_at TIMESTAMPTZ;

DROP INDEX IF EXISTS form_leads_message_idx;
CREATE INDEX form_leads_message_idx ON form_leads (message_due_at) WHERE message_state IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS contacts_unreached_idx ON contacts (account_id, created_at) WHERE reached_at IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS broadcast_recipients_contact_idx ON broadcast_recipients (contact_id, created_at DESC);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'conversation_assigned', 'ai_handover', 'ai_failed', 'task_due', 'task_assigned', 'needs_you', 'drip_problem',
  'hot_lead', 'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no',
  'leads_stopped', 'leads_quiet', 'lead_failed', 'form_new', 'leads_unmessaged', 'message_failed'));

-- ---- a message arrived ------------------------------------------------------

-- Meta tells of delivery for WhatsApp; the other channels only ever say "sent".
CREATE OR REPLACE FUNCTION public.message_arrived(p_sender TEXT, p_status TEXT, p_id TEXT, p_auto TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
AS $$
  SELECT p_sender <> 'customer' AND p_auto IS DISTINCT FROM 'comment'
    AND (p_status IN ('delivered', 'read') OR (p_status = 'sent' AND p_id NOT LIKE 'wamid.%'));
$$;

CREATE OR REPLACE FUNCTION public.note_contact_reached()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'messages' THEN
    UPDATE contacts c SET reached_at = now() FROM conversations v
    WHERE v.id = NEW.conversation_id AND c.id = v.contact_id AND c.reached_at IS NULL;
  ELSE
    UPDATE contacts SET reached_at = now() WHERE id = NEW.contact_id AND reached_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS messages_contact_reached ON messages;
CREATE TRIGGER messages_contact_reached AFTER INSERT OR UPDATE OF status, auto ON messages
  FOR EACH ROW WHEN (message_arrived(NEW.sender_type, NEW.status, NEW.message_id, NEW.auto))
  EXECUTE FUNCTION note_contact_reached();
DROP TRIGGER IF EXISTS broadcast_contact_reached ON broadcast_recipients;
CREATE TRIGGER broadcast_contact_reached AFTER INSERT OR UPDATE OF status ON broadcast_recipients
  FOR EACH ROW WHEN (NEW.contact_id IS NOT NULL AND NEW.status IN ('delivered', 'read', 'replied'))
  EXECUTE FUNCTION note_contact_reached();

-- ---- a person marked a stage ------------------------------------------------

CREATE OR REPLACE FUNCTION public.note_stage_marked()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE contacts SET cleared_at = now(), cleared_by = NEW.changed_by, cleared_why = NULL
  WHERE id = NEW.contact_id AND reached_at IS NULL AND cleared_at IS NULL;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS stage_marked ON lead_stage_history;
CREATE TRIGGER stage_marked AFTER INSERT ON lead_stage_history
  FOR EACH ROW WHEN (NEW.changed_by IS NOT NULL) EXECUTE FUNCTION note_stage_marked();

-- What there is already. Old contacts must not fire the "updated" of everyone.
ALTER TABLE contacts DISABLE TRIGGER set_updated_at;
UPDATE contacts c SET reached_at = x.at FROM (
  SELECT contact_id, min(at) AS at FROM (
    SELECT v.contact_id, m.created_at AS at FROM messages m JOIN conversations v ON v.id = m.conversation_id
    WHERE message_arrived(m.sender_type, m.status, m.message_id, m.auto)
    UNION ALL
    SELECT contact_id, created_at FROM broadcast_recipients WHERE contact_id IS NOT NULL AND status IN ('delivered', 'read', 'replied')) y
  GROUP BY 1) x
WHERE x.contact_id = c.id AND c.reached_at IS NULL;
UPDATE contacts c SET cleared_at = x.changed_at, cleared_by = x.changed_by FROM (
  SELECT DISTINCT ON (contact_id) contact_id, changed_at, changed_by FROM lead_stage_history
  WHERE changed_by IS NOT NULL ORDER BY contact_id, changed_at DESC) x
WHERE x.contact_id = c.id AND c.reached_at IS NULL AND c.cleared_at IS NULL;
-- Added by hand and already at a later stage: somebody chose that stage.
UPDATE contacts c SET cleared_at = c.created_at, cleared_by = c.user_id FROM lead_stages s
WHERE s.id = c.lead_stage_id AND NOT s.is_default AND c.lead_source = 'manual' AND c.reached_at IS NULL AND c.cleared_at IS NULL;
ALTER TABLE contacts ENABLE TRIGGER set_updated_at;

-- ---- how each lead without a message stands ---------------------------------

-- state: todo, on_way (give it a day) or handled (stage marked, stopped,
-- blocked, or wrote to us: then it waits in the Inbox). why: only for todo.
CREATE OR REPLACE FUNCTION public.unreached_leads(p_account_id UUID)
RETURNS TABLE (contact_id UUID, state TEXT, why TEXT, problem TEXT, tried_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT c.id, x.state,
    CASE WHEN x.state = 'todo' THEN CASE
      WHEN c.phone_normalized !~ '^[1-9]\d{7,14}$' THEN 'bad_number'
      WHEN t.failed AND t.code = 131026 THEN 'no_whatsapp'
      WHEN t.failed AND t.code IN (131049, 130472) THEN 'limit'
      WHEN t.failed THEN 'failed'
      WHEN t.at IS NOT NULL THEN 'not_arrived'
      WHEN f.message_state = 'failed' THEN 'failed'
      WHEN f.message_state = 'no_consent' THEN 'no_consent'
      ELSE 'none' END END,
    CASE WHEN t.failed THEN t.problem WHEN t.at IS NULL AND f.message_state = 'failed' THEN f.message_error END,
    t.at
  FROM contacts c
  LEFT JOIN conversations v ON v.contact_id = c.id
  LEFT JOIN LATERAL (
    SELECT CASE WHEN l.message_state = 'failed' AND l.message_taken_at < c.phone_set_at THEN NULL ELSE l.message_state END AS message_state, l.message_error
    FROM form_leads l WHERE l.contact_id = c.id ORDER BY l.lead_at DESC LIMIT 1) f ON TRUE
  LEFT JOIN LATERAL (
    (SELECT m.created_at AS at, m.status = 'failed' AS failed, m.error_code AS code, coalesce(m.error_details, m.error_title) AS problem
     FROM messages m
     WHERE m.conversation_id = v.id AND m.sender_type <> 'customer' AND m.auto IS DISTINCT FROM 'comment'
       AND m.created_at >= coalesce(c.phone_set_at, '-infinity')
     ORDER BY m.created_at DESC LIMIT 1)
    UNION ALL
    -- A broadcast is not written into the chat, and keeps only the words of a failure.
    (SELECT coalesce(b.sent_at, b.created_at), b.status = 'failed', substring(b.error_message FROM '\m1[0-9]{5}\M')::int, b.error_message
     FROM broadcast_recipients b
     WHERE b.contact_id = c.id AND b.status <> 'skipped' AND coalesce(b.sent_at, b.created_at) >= coalesce(c.phone_set_at, '-infinity')
     ORDER BY b.created_at DESC LIMIT 1)
    ORDER BY 1 DESC LIMIT 1) t ON TRUE
  CROSS JOIN LATERAL (SELECT CASE
    WHEN c.cleared_at IS NOT NULL OR c.opted_out_at IS NOT NULL OR c.blocked_at IS NOT NULL OR v.last_inbound_at IS NOT NULL THEN 'handled'
    WHEN f.message_state IN ('waiting', 'sending') OR (NOT t.failed AND t.at > now() - interval '24 hours') THEN 'on_way'
    ELSE 'todo' END AS state) x
  WHERE c.account_id = p_account_id AND c.deleted_at IS NULL AND c.reached_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.unreached_leads(UUID) FROM PUBLIC, anon, authenticated;

-- The list for the Tasks page. Somebody who is no admin sees their own leads
-- and those of nobody; `p_mine` leaves only their own.
CREATE OR REPLACE FUNCTION public.unmessaged_leads(
  p_mine BOOLEAN DEFAULT FALSE, p_done BOOLEAN DEFAULT FALSE, p_search TEXT DEFAULT NULL,
  p_source TEXT DEFAULT NULL, p_why TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_admin   BOOLEAN;
  v_own     BOOLEAN := sees_only_own_leads();
  v_text    TEXT := '%' || replace(replace(replace(btrim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digits  TEXT := regexp_replace(coalesce(p_search, ''), '\D', '', 'g');
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  v_admin := is_account_member(v_account, 'admin');
  RETURN (
    WITH seen AS MATERIALIZED (
      SELECT c.id, c.name, c.phone, c.email, c.created_at, c.owner_id, c.lead_stage_id, c.cleared_at, c.cleared_by, c.cleared_why,
        u.state, u.why, u.problem, coalesce(f.form_id, c.lead_source) AS source, coalesce(f.form_name, f.form_id) AS form_name
      FROM unreached_leads(v_account) u
      JOIN contacts c ON c.id = u.contact_id
      LEFT JOIN LATERAL (SELECT l.form_id, l.form_name FROM form_leads l WHERE l.contact_id = c.id ORDER BY l.lead_at DESC LIMIT 1) f ON TRUE
      WHERE (c.owner_id = auth.uid() OR (NOT p_mine AND (v_admin OR (c.owner_id IS NULL AND NOT v_own) OR (v_own AND is_my_lead(c.id)))))
    ), listed AS (
      SELECT * FROM seen WHERE CASE WHEN p_done THEN cleared_at IS NOT NULL ELSE state = 'todo' END
    ), chosen AS (
      SELECT * FROM listed
      WHERE (p_source IS NULL OR source = p_source) AND (p_why IS NULL OR why = p_why)
        AND (btrim(coalesce(p_search, '')) = '' OR name ILIKE v_text OR email ILIKE v_text
             OR (length(v_digits) > 2 AND regexp_replace(phone, '\D', '', 'g') LIKE '%' || v_digits || '%'))
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM chosen),
      'todo', (SELECT count(*) FROM seen WHERE state = 'todo'),
      'on_way', (SELECT count(*) FROM seen WHERE state = 'on_way'),
      'whys', coalesce((SELECT jsonb_object_agg(why, n) FROM (SELECT why, count(*) AS n FROM listed WHERE why IS NOT NULL GROUP BY 1) w), '{}'),
      'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('key', source, 'name', name, 'count', n) ORDER BY n DESC, source)
        FROM (SELECT source, max(form_name) AS name, count(*) AS n FROM listed GROUP BY 1) s), '[]'),
      'ids', (SELECT coalesce(jsonb_agg(id ORDER BY created_at DESC), '[]') FROM chosen WHERE NOT p_done),
      'rows', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'state' || jsonb_build_object('owner', member_name(r.owner_id), 'cleared_name', member_name(r.cleared_by))
          ORDER BY CASE WHEN p_done THEN r.cleared_at ELSE r.created_at END DESC, r.id)
        FROM (SELECT * FROM chosen ORDER BY CASE WHEN p_done THEN cleared_at ELSE created_at END DESC, id
              LIMIT least(greatest(p_limit, 1), 1000) OFFSET greatest(p_offset, 0)) r), '[]')));
END;
$$;
REVOKE ALL ON FUNCTION public.unmessaged_leads(BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unmessaged_leads(BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;

-- Off the list, with a reason if there is one; or, with p_back, on it again.
CREATE OR REPLACE FUNCTION public.clear_unmessaged(p_contact_ids UUID[], p_why TEXT DEFAULT NULL, p_back BOOLEAN DEFAULT FALSE)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE contacts SET
    cleared_at = CASE WHEN NOT p_back THEN now() END,
    cleared_by = CASE WHEN NOT p_back THEN auth.uid() END,
    cleared_why = CASE WHEN NOT p_back THEN p_why END
  WHERE id = ANY (p_contact_ids) AND reached_at IS NULL AND can_work_lead(id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_unmessaged(UUID[], TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_unmessaged(UUID[], TEXT, BOOLEAN) TO authenticated;

-- Settings > Facebook & Instagram > Message status: one line per form, and
-- one per other source. A person who filled two forms counts on both lines.
CREATE OR REPLACE FUNCTION public.message_status()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID := my_admin_account();
BEGIN
  RETURN (
    WITH leads AS MATERIALIZED (
      SELECT c.id, c.lead_source, coalesce(u.state, 'got') AS state, u.why, c.cleared_why
      FROM contacts c LEFT JOIN unreached_leads(v_account) u ON u.contact_id = c.id
      WHERE c.account_id = v_account AND c.deleted_at IS NULL
    ), forms AS MATERIALIZED (
      SELECT DISTINCT ON (contact_id, form_id) contact_id, form_id, form_name, landing_page_id IS NOT NULL AS landing, lead_at
      FROM form_leads WHERE account_id = v_account AND contact_id IS NOT NULL AND NOT is_test ORDER BY contact_id, form_id, lead_at DESC
    ), said AS (
      SELECT f.form_id AS key, f.form_name AS name, CASE WHEN f.landing THEN 'landing' ELSE 'form' END AS kind, f.lead_at, l.*
      FROM forms f JOIN leads l ON l.id = f.contact_id
      UNION ALL
      SELECT l.lead_source, NULL, 'source', NULL, l.* FROM leads l WHERE NOT EXISTS (SELECT 1 FROM forms f WHERE f.contact_id = l.id)
    ), outside AS (
      -- Could not come into Contacts at all, they are in Lead history.
      SELECT form_id, max(form_name) AS name, count(*) AS n FROM form_leads
      WHERE account_id = v_account AND problem IS NOT NULL AND contact_id IS NULL AND NOT is_test GROUP BY 1
    ), lines AS (
      SELECT key, (array_agg(name ORDER BY lead_at DESC NULLS LAST))[1] AS name, min(kind) AS kind, count(*) AS leads,
        count(*) FILTER (WHERE state = 'got') AS got, count(*) FILTER (WHERE state = 'on_way') AS on_way,
        count(*) FILTER (WHERE state = 'todo') AS todo, count(*) FILTER (WHERE state = 'handled') AS handled,
        count(*) FILTER (WHERE why IN ('bad_number', 'no_whatsapp') OR cleared_why IN ('wrong_number', 'no_whatsapp')) AS wrong
      FROM said GROUP BY key
    )
    SELECT jsonb_build_object(
      'all', (SELECT jsonb_build_object('leads', count(*), 'got', count(*) FILTER (WHERE state = 'got'),
        'on_way', count(*) FILTER (WHERE state = 'on_way'), 'todo', count(*) FILTER (WHERE state = 'todo'),
        'handled', count(*) FILTER (WHERE state = 'handled')) FROM leads),
      'outside', (SELECT coalesce(sum(n), 0) FROM outside),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('key', coalesce(l.key, o.form_id), 'name', coalesce(l.name, o.name),
          'kind', coalesce(l.kind, 'form'), 'leads', coalesce(l.leads, 0), 'got', coalesce(l.got, 0), 'on_way', coalesce(l.on_way, 0),
          'todo', coalesce(l.todo, 0), 'handled', coalesce(l.handled, 0), 'wrong', coalesce(l.wrong, 0), 'outside', coalesce(o.n, 0))
          ORDER BY coalesce(l.kind, 'form') = 'source', coalesce(l.todo, 0) DESC, coalesce(l.leads, 0) DESC)
        FROM lines l FULL JOIN outside o ON o.form_id = l.key AND l.kind <> 'source'), '[]')));
END;
$$;
REVOKE ALL ON FUNCTION public.message_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.message_status() TO authenticated;

-- ---- reminders --------------------------------------------------------------

-- Once a working day: one line for each person, with how many leads wait.
CREATE OR REPLACE FUNCTION public.remind_unmessaged()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH late AS MATERIALIZED (
    SELECT a.id AS account_id, c.owner_id, a.unmessaged_owner_days AS owner_days, a.unmessaged_admin_days AS admin_days, now() - c.created_at AS age
    FROM accounts a CROSS JOIN LATERAL unreached_leads(a.id) u JOIN contacts c ON c.id = u.contact_id
    WHERE a.disabled_at IS NULL AND u.state = 'todo' AND (a.unmessaged_owner_days > 0 OR a.unmessaged_admin_days > 0)
      AND in_work_time(a.id, 0) <= now()
  )
  INSERT INTO notifications (account_id, user_id, type, title, body)
  SELECT l.account_id, p.user_id, 'leads_unmessaged', 'Leads without a message', count(*)::text
  FROM late l JOIN profiles p ON p.account_id = l.account_id AND p.blocked_at IS NULL
  WHERE ((l.owner_days > 0 AND l.owner_id = p.user_id AND l.age > make_interval(days => l.owner_days))
         OR (l.admin_days > 0 AND p.account_role IN ('owner', 'admin') AND l.age > make_interval(days => l.admin_days)))
    AND NOT EXISTS (SELECT 1 FROM notifications n
                    WHERE n.user_id = p.user_id AND n.type = 'leads_unmessaged' AND n.created_at > now() - interval '20 hours')
  GROUP BY 1, 2;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.remind_unmessaged() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('wacrm-unmessaged', '11 * * * *', 'SELECT public.remind_unmessaged()');

-- ---- the first message to a form lead: one more try ---------------------------

-- 131000, 131016, 1 and 2: Meta's own trouble. 4, 80007, 130429, 131056: too fast.
CREATE OR REPLACE FUNCTION public.passing_fault(p_code INTEGER)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
AS $$ SELECT coalesce(p_code IN (1, 2, 4, 80007, 130429, 131000, 131016, 131056), FALSE); $$;

DROP FUNCTION IF EXISTS public.settle_form_message(UUID, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.settle_form_message(p_id UUID, p_wamid TEXT, p_error TEXT, p_code INTEGER DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  f form_leads;
BEGIN
  UPDATE form_leads l SET
    message_state = CASE WHEN p_error IS NULL THEN 'sent' WHEN x.again THEN 'waiting' ELSE 'failed' END,
    message_due_at = CASE WHEN x.again THEN now() + interval '15 minutes' ELSE message_due_at END,
    message_retried = message_retried OR x.again,
    message_wamid = coalesce(p_wamid, message_wamid), message_error = left(p_error, 500)
  FROM (SELECT i.id, p_error IS NOT NULL AND passing_fault(p_code) AND NOT i.message_retried AND a.retry_form_messages AS again
        FROM form_leads i JOIN accounts a ON a.id = i.account_id WHERE i.id = p_id) x
  WHERE l.id = x.id RETURNING l.* INTO f;
  IF f.message_state IS DISTINCT FROM 'failed' THEN RETURN; END IF;

  IF f.call_if_failed AND f.task_id IS NULL THEN
    UPDATE form_leads SET task_id = form_call_task(f.contact_id, in_work_time(f.account_id, 10), 'WhatsApp could not deliver')
    WHERE id = f.id;
  END IF;
  -- The person whose lead it is, else the admins. If all fail at once, one bell an hour is enough.
  INSERT INTO notifications (account_id, user_id, type, contact_id, title, body)
  SELECT f.account_id, p.user_id, 'message_failed', c.id, 'First message did not arrive', left(p_error, 500)
  FROM contacts c JOIN profiles p ON p.account_id = c.account_id AND p.blocked_at IS NULL
    AND (p.user_id = c.owner_id OR (c.owner_id IS NULL AND p.account_role IN ('owner', 'admin')))
  WHERE c.id = f.contact_id AND NOT EXISTS (
    SELECT 1 FROM notifications n WHERE n.user_id = p.user_id AND n.type = 'message_failed' AND n.created_at > now() - interval '1 hour');
END;
$$;
REVOKE ALL ON FUNCTION public.settle_form_message(UUID, TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_form_message(UUID, TEXT, TEXT, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.form_message_undelivered()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM settle_form_message(f.id, NULL, coalesce(NEW.error_details, NEW.error_title, 'WhatsApp did not deliver it'), NEW.error_code)
  FROM form_leads f WHERE f.message_wamid = NEW.message_id AND f.message_state = 'sent';
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.take_form_messages(p_id UUID DEFAULT NULL)
RETURNS TABLE (id UUID, account_id UUID, contact_id UUID, message JSONB, answers JSONB, call_if_failed BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  -- Taken, but the server stopped before it told how it went. Maybe the
  -- customer has it, so it is never sent again by itself.
  PERFORM settle_form_message(f.id, NULL, 'It is not known whether the message went out')
  FROM form_leads f WHERE f.message_state = 'sending' AND coalesce(f.message_taken_at, f.message_due_at) < now() - interval '10 minutes';
  -- Opted out, blocked or deleted meanwhile: no first message.
  UPDATE form_leads f SET message_state = NULL FROM contacts c
  WHERE c.id = f.contact_id AND f.message_state = 'waiting' AND f.message_due_at <= now()
    AND (c.opted_out_at IS NOT NULL OR c.blocked_at IS NOT NULL OR c.deleted_at IS NOT NULL);
  RETURN QUERY
  UPDATE form_leads f SET message_state = 'sending', message_taken_at = now()
  WHERE f.id IN (
    SELECT w.id FROM form_leads w JOIN accounts a ON a.id = w.account_id AND a.disabled_at IS NULL
    WHERE w.message_state = 'waiting' AND w.message_due_at <= now() AND (p_id IS NULL OR w.id = p_id)
    ORDER BY w.message_due_at LIMIT 50 FOR UPDATE OF w SKIP LOCKED)
  RETURNING f.id, f.account_id, f.contact_id, f.message, f.answers, f.call_if_failed;
END;
$$;

-- As in 131: a message whose sending stopped halfway wakes the app too.
CREATE OR REPLACE FUNCTION public.run_form_leads()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Half a minute less: a check that started late must not skip a turn.
  IF EXISTS (SELECT 1 FROM meta_pages p JOIN accounts a ON a.id = p.account_id AND a.disabled_at IS NULL
             WHERE (p.leads_on AND coalesce(p.leads_tried_at, '-infinity') < now() - make_interval(mins => p.check_minutes) + interval '30 seconds')
                OR (p.connected_at IS NULL AND (p.leads_on OR p.messages_on OR p.instagram_on OR p.comments_on)))
     OR EXISTS (SELECT 1 FROM form_leads WHERE message_state IN ('waiting', 'sending') AND message_due_at <= now())
     OR EXISTS (SELECT 1 FROM comment_answers WHERE state = 'waiting' AND due_at <= now()) THEN
    PERFORM call_app('/api/meta-pages/cron');
  END IF;
END;
$function$;
