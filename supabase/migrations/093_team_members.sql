-- ============================================================
-- 093: Team members
--
--   1. What each member may do, and blocking one member
--   2. Who handled a lead and when, and passing a lead on with a reason
--   3. Lead sharing: who gets a new lead, by rules the account sets
--   4. Report card, activity log, invites for one email
-- ============================================================

-- ------------------------------------------------------------
-- 1. Permissions and block
-- ------------------------------------------------------------
ALTER TABLE profiles
  -- Only what differs from the role's default, see member_allows().
  ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(permissions) = 'object'),
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Members who are already here keep what they can do today. The new
-- defaults are for people who join, or change role, from now on.
UPDATE profiles p
SET permissions = CASE p.account_role
  WHEN 'agent' THEN jsonb_build_object('see_all', NOT a.agents_see_own_leads,
    'campaigns', TRUE, 'automations', TRUE, 'delete_deals', TRUE)
  ELSE jsonb_build_object('see_all', NOT a.agents_see_own_leads) END
FROM accounts a
WHERE a.id = p.account_id AND p.account_role IN ('agent', 'viewer') AND p.permissions = '{}';

-- Same rules as memberAllows() in src/lib/auth/permissions.ts.
CREATE OR REPLACE FUNCTION public.member_allows(p_role account_role_enum, p_permissions JSONB, p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT CASE
    WHEN p_role = 'owner' THEN TRUE
    WHEN p_role = 'viewer' AND p_key <> 'see_all' THEN FALSE
    WHEN p_role = 'agent' AND p_key = 'export' THEN FALSE
    WHEN jsonb_typeof(p_permissions->p_key) = 'boolean' THEN (p_permissions->>p_key)::boolean
    ELSE p_role = 'admin' OR (p_role = 'viewer' AND p_key = 'see_all')
      OR (p_role = 'agent' AND p_key = 'transfer')
  END;
$$;
GRANT EXECUTE ON FUNCTION public.member_allows(account_role_enum, JSONB, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.member_can(p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce((
    SELECT p.blocked_at IS NULL AND member_allows(p.account_role, p.permissions, p_key)
    FROM profiles p WHERE p.user_id = auth.uid()), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND a.disabled_at IS NULL
      AND p.blocked_at IS NULL
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION
      'profiles are created by the signup trigger; they cannot be inserted directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.permissions IS DISTINCT FROM OLD.permissions
     OR NEW.blocked_at IS DISTINCT FROM OLD.blocked_at
     OR NEW.blocked_by IS DISTINCT FROM OLD.blocked_by
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- Whether the caller sees only their own leads is set per member now;
-- accounts.agents_see_own_leads is no longer read.
CREATE OR REPLACE FUNCTION public.sees_only_own_leads()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.user_id = auth.uid()
      AND NOT member_allows(p.account_role, p.permissions, 'see_all'));
$$;

-- A blocked member's session can live on for up to an hour. The member
-- functions read the caller's role themselves, so they are stopped here.
CREATE OR REPLACE FUNCTION public.blocked_members_change_nothing()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM profiles WHERE user_id = auth.uid() AND blocked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'you are blocked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS blocked_members_change_nothing ON profiles;
CREATE TRIGGER blocked_members_change_nothing
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.blocked_members_change_nothing();

-- A trigger and not a policy: some of these tables are also written by
-- security definer functions. Server jobs have no auth.uid(). Rows that go
-- because their parent goes (depth > 1) are not the caller's own act.
CREATE OR REPLACE FUNCTION public.require_permission()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND pg_trigger_depth() = 1 AND NOT member_can(TG_ARGV[0]) THEN
    RAISE EXCEPTION 'you may not do this' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END;
$$;
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('broadcasts', 'INSERT OR UPDATE OR DELETE', 'campaigns'),
    ('drip_campaigns', 'INSERT OR UPDATE OR DELETE', 'campaigns'),
    ('follow_up_settings', 'INSERT OR UPDATE OR DELETE', 'campaigns'),
    ('automations', 'INSERT OR UPDATE OR DELETE', 'automations'),
    ('automation_steps', 'INSERT OR UPDATE OR DELETE', 'automations'),
    ('flows', 'INSERT OR UPDATE OR DELETE', 'automations'),
    ('flow_nodes', 'INSERT OR UPDATE OR DELETE', 'automations'),
    ('deals', 'DELETE', 'delete_deals')) AS v(tab, ops, perm)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS require_permission ON public.%I', r.tab);
    EXECUTE format('CREATE TRIGGER require_permission BEFORE %s ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.require_permission(%L)', r.ops, r.tab, r.perm);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- Activity log. Written by triggers and functions only.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_activity (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  actor_id   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Kept as text: the line stays readable when the person is gone.
  actor_name TEXT,
  kind       TEXT NOT NULL CHECK (kind IN ('Team', 'Access', 'Leads', 'Data')),
  action     TEXT NOT NULL,
  detail     JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_team_activity_account ON team_activity (account_id, created_at DESC);
ALTER TABLE team_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE team_activity FROM anon, authenticated;
GRANT SELECT ON TABLE team_activity TO authenticated;
GRANT ALL ON TABLE team_activity TO service_role;
DROP POLICY IF EXISTS team_activity_select ON team_activity;
CREATE POLICY team_activity_select ON team_activity FOR SELECT
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.member_name(p_user_id UUID)
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(nullif(btrim(full_name), ''), email) FROM profiles WHERE user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.log_team(
  p_account_id UUID, p_actor UUID, p_kind TEXT, p_action TEXT, p_detail JSONB DEFAULT '{}'
)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO team_activity (account_id, actor_id, actor_name, kind, action, detail)
  VALUES (p_account_id, p_actor, member_name(p_actor), p_kind, p_action, coalesce(p_detail, '{}'));
$$;

CREATE OR REPLACE FUNCTION public.log_profile_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  k TEXT;
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    -- Joining is logged by redeem_invitation(). An account that is about to
    -- be deleted takes its log with it.
    PERFORM log_team(OLD.account_id, OLD.user_id, 'Team', 'left', '{}');
    RETURN NULL;
  END IF;
  IF NEW.account_role IS DISTINCT FROM OLD.account_role THEN
    IF 'owner' = NEW.account_role THEN
      PERFORM log_team(NEW.account_id, auth.uid(), 'Access', 'new_owner',
        jsonb_build_object('member', member_name(NEW.user_id)));
    ELSIF OLD.account_role <> 'owner' THEN
      PERFORM log_team(NEW.account_id, auth.uid(), 'Access', 'role',
        jsonb_build_object('member', member_name(NEW.user_id), 'role', NEW.account_role));
    END IF;
    RETURN NULL;
  END IF;
  IF (NEW.blocked_at IS NULL) <> (OLD.blocked_at IS NULL) THEN
    PERFORM log_team(NEW.account_id, auth.uid(), 'Access',
      CASE WHEN NEW.blocked_at IS NULL THEN 'unblocked' ELSE 'blocked' END,
      jsonb_build_object('member', member_name(NEW.user_id)));
  END IF;
  FOREACH k IN ARRAY ARRAY['see_all', 'transfer', 'campaigns', 'automations', 'delete_deals', 'export'] LOOP
    IF member_allows(NEW.account_role, NEW.permissions, k)
       <> member_allows(OLD.account_role, OLD.permissions, k) THEN
      PERFORM log_team(NEW.account_id, auth.uid(), 'Access', 'permission',
        jsonb_build_object('member', member_name(NEW.user_id), 'key', k, 'role', NEW.account_role,
                           'on', member_allows(NEW.account_role, NEW.permissions, k)));
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS log_profile_change ON profiles;
CREATE TRIGGER log_profile_change
  AFTER UPDATE OF account_id, account_role, permissions, blocked_at ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.log_profile_change();

CREATE OR REPLACE FUNCTION public.log_api_key_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM log_team(NEW.account_id, coalesce(auth.uid(), NEW.created_by), 'Data', 'key_made',
      jsonb_build_object('name', NEW.name));
  ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    PERFORM log_team(NEW.account_id, auth.uid(), 'Data', 'key_off', jsonb_build_object('name', NEW.name));
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS log_api_key_change ON api_keys;
CREATE TRIGGER log_api_key_change
  AFTER INSERT OR UPDATE OF revoked_at ON api_keys
  FOR EACH ROW EXECUTE FUNCTION public.log_api_key_change();

-- ------------------------------------------------------------
-- 2. Who handled a lead
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_handlers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  user_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  user_name  TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at   TIMESTAMPTZ,
  -- How they got it. 'existing': before this list was kept.
  how        TEXT NOT NULL CHECK (how IN
    ('existing', 'taken', 'given', 'transfer', 'shared', 'late', 'handover')),
  given_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  given_by_name TEXT,
  reason     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_handlers_one_now ON lead_handlers (contact_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lead_handlers_contact ON lead_handlers (contact_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_handlers_user ON lead_handlers (account_id, user_id, started_at DESC);

-- A transfer that waits for a yes.
CREATE TABLE IF NOT EXISTS lead_transfers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  asked_by   UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  to_user    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason     TEXT,
  -- Who says yes: the new person or an admin.
  needs      TEXT NOT NULL CHECK (needs IN ('accept', 'admin')),
  status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'declined', 'cancelled')),
  decided_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_transfers_one_waiting ON lead_transfers (contact_id) WHERE status = 'waiting';

-- Calls were only a line of text in the notes.
CREATE TABLE IF NOT EXISTS contact_calls (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  user_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  talked     BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contact_calls_contact ON contact_calls (contact_id, created_at);
CREATE INDEX IF NOT EXISTS idx_contact_calls_user ON contact_calls (account_id, user_id, created_at);

CREATE OR REPLACE FUNCTION public.is_my_lead(p_contact_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM contacts c WHERE c.id = p_contact_id AND c.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM conversations v
                 WHERE v.contact_id = p_contact_id AND v.assigned_agent_id = auth.uid())
      OR EXISTS (SELECT 1 FROM tasks t
                 WHERE t.contact_id = p_contact_id AND t.assigned_to = auth.uid()
                   AND t.completed_at IS NULL)
      OR EXISTS (SELECT 1 FROM lead_transfers x
                 WHERE x.contact_id = p_contact_id AND x.to_user = auth.uid()
                   AND x.status = 'waiting');
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_handlers', 'lead_transfers', 'contact_calls'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    -- The inner lookup runs under the caller's row security.
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (
      is_account_member(account_id) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id))',
      t || '_select', t);
  END LOOP;
END $$;

INSERT INTO lead_handlers (account_id, contact_id, user_id, user_name, how)
SELECT c.account_id, c.id, c.owner_id, member_name(c.owner_id), 'existing'
FROM contacts c
WHERE c.owner_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM lead_handlers h WHERE h.contact_id = c.id);

-- The one place the list is written, whatever changed the owner. What it
-- cannot know (how, who, why) comes from move_lead() in settings.
CREATE OR REPLACE FUNCTION public.track_lead_handler()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_how TEXT := nullif(current_setting('app.lead_how', TRUE), '');
  v_by  UUID := coalesce(nullif(current_setting('app.lead_by', TRUE), '')::uuid, auth.uid());
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.owner_id IS NOT DISTINCT FROM OLD.owner_id THEN
      RETURN NULL;
    END IF;
    UPDATE lead_handlers SET ended_at = now() WHERE contact_id = NEW.id AND ended_at IS NULL;
    UPDATE lead_transfers SET status = 'cancelled', decided_at = now()
    WHERE contact_id = NEW.id AND status = 'waiting';
    DELETE FROM lead_watch WHERE contact_id = NEW.id;
    DELETE FROM lead_queue WHERE contact_id = NEW.id;
  END IF;
  IF NEW.owner_id IS NOT NULL THEN
    INSERT INTO lead_handlers (account_id, contact_id, user_id, user_name, how, given_by, given_by_name, reason)
    VALUES (NEW.account_id, NEW.id, NEW.owner_id, member_name(NEW.owner_id),
            coalesce(v_how, CASE WHEN v_by = NEW.owner_id THEN 'taken' ELSE 'given' END),
            v_by, member_name(v_by), nullif(current_setting('app.lead_reason', TRUE), ''));
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS track_lead_handler ON contacts;
CREATE TRIGGER track_lead_handler
  AFTER INSERT OR UPDATE OF owner_id ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.track_lead_handler();

-- Whoever gets a chat of a lead nobody has, has the lead.
CREATE OR REPLACE FUNCTION public.chat_gives_lead()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_agent_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id) THEN
    UPDATE contacts SET owner_id = NEW.assigned_agent_id
    WHERE id = NEW.contact_id AND account_id = NEW.account_id AND owner_id IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS chat_gives_lead ON conversations;
CREATE TRIGGER chat_gives_lead
  AFTER INSERT OR UPDATE OF assigned_agent_id ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.chat_gives_lead();

CREATE OR REPLACE FUNCTION public.enforce_conversation_assignee_membership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id
     AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id
  THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = NEW.assigned_agent_id
      AND account_id = NEW.account_id
      AND account_role <> 'viewer'
      AND blocked_at IS NULL
  ) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id
     AND EXISTS (
       SELECT 1 FROM profiles
       WHERE user_id = OLD.assigned_agent_id
         AND account_id = OLD.account_id
     )
  THEN
    NEW.assigned_agent_id := OLD.assigned_agent_id;
  ELSE
    NEW.assigned_agent_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- move_lead() sends its own alert, with the reason.
  IF current_setting('app.lead_move', TRUE) = '1' THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = NEW.assigned_agent_id
      AND account_id = NEW.account_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
      || COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.next_in_line(p_automation_id UUID, p_user_ids UUID[])
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_last    UUID;
  v_ids     UUID[];
  v_online  UUID[];
  v_next    UUID;
BEGIN
  -- Locks the automation, so two chats at the same moment take turns.
  SELECT account_id INTO v_account FROM automations WHERE id = p_automation_id FOR UPDATE;
  IF v_account IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT array_agg(p.user_id ORDER BY p.user_id),
         array_agg(p.user_id ORDER BY p.user_id) FILTER (
           -- Same limit as OFFLINE_AFTER_MS in src/lib/presence.ts.
           WHERE mp.last_seen_at > now() - INTERVAL '75 seconds'
         )
  INTO v_ids, v_online
  FROM profiles p
  LEFT JOIN member_presence mp ON mp.user_id = p.user_id AND mp.account_id = p.account_id
  WHERE p.account_id = v_account
    AND p.account_role IN ('owner', 'admin', 'agent')
    AND p.blocked_at IS NULL
    AND (coalesce(cardinality(p_user_ids), 0) = 0 OR p.user_id = ANY (p_user_ids));

  IF v_ids IS NULL THEN
    RETURN NULL;
  END IF;
  v_ids := coalesce(v_online, v_ids);

  SELECT last_user_id INTO v_last FROM assignment_turns WHERE automation_id = p_automation_id;
  SELECT u INTO v_next FROM unnest(v_ids) u WHERE v_last IS NULL OR u > v_last ORDER BY u LIMIT 1;
  v_next := coalesce(v_next, v_ids[1]);

  INSERT INTO assignment_turns (automation_id, last_user_id) VALUES (p_automation_id, v_next)
  ON CONFLICT (automation_id) DO UPDATE SET last_user_id = excluded.last_user_id, updated_at = now();
  RETURN v_next;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_call(
  p_contact_id UUID, p_talked BOOLEAN, p_note TEXT, p_task TEXT,
  p_due_at TIMESTAMPTZ, p_done UUID[] DEFAULT '{}', p_message JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  IF NOT can_work_lead(p_contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_due_at <= now() OR p_due_at > now() + INTERVAL '2 years' THEN
    RAISE EXCEPTION 'the time must be in the future' USING ERRCODE = '22023';
  END IF;
  IF p_due_at IS NOT NULL AND p_task IS NULL AND p_message IS NULL THEN
    RAISE EXCEPTION 'nothing to do on that day' USING ERRCODE = '22023';
  END IF;
  SELECT account_id INTO v_account FROM contacts WHERE id = p_contact_id;

  INSERT INTO contact_notes (account_id, contact_id, user_id, note_text)
  VALUES (v_account, p_contact_id, auth.uid(), left(p_note, 500));
  INSERT INTO contact_calls (account_id, contact_id, user_id, talked)
  VALUES (v_account, p_contact_id, auth.uid(), p_talked);

  UPDATE tasks SET completed_at = now()
  WHERE contact_id = p_contact_id AND id = ANY (p_done) AND completed_at IS NULL;

  IF p_talked THEN
    -- last_reply_at too: the dashboard and its waiting list go by it.
    UPDATE conversations SET last_call_at = now(), last_reply_at = now()
    WHERE contact_id = p_contact_id AND account_id = v_account AND last_inbound_at IS NOT NULL;
    UPDATE conversations SET last_call_at = now()
    WHERE contact_id = p_contact_id AND account_id = v_account AND last_inbound_at IS NULL;
  END IF;

  IF p_due_at IS NOT NULL THEN
    IF p_task IS NOT NULL THEN
      INSERT INTO tasks (account_id, contact_id, title, due_at, assigned_to, created_by)
      VALUES (v_account, p_contact_id, left(p_task, 300), p_due_at, auth.uid(), auth.uid());
    END IF;
    -- A day a person chose takes over, as in follow_up_planned (089).
    DELETE FROM drip_enrollments
    WHERE contact_id = p_contact_id AND status = 'waiting' AND step = 0 AND claimed_at IS NULL;
    UPDATE drip_enrollments
    SET status = 'ended', end_reason = 'date_set', ended_at = now(), claimed_at = NULL
    WHERE contact_id = p_contact_id AND status = 'waiting';
    UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = p_contact_id AND status = 'waiting';
    -- A question nobody answered stays on the list until someone does.
    UPDATE needs_you SET resolved_at = now()
    WHERE contact_id = p_contact_id AND resolved_at IS NULL AND (p_talked OR reason <> 'unanswered');
    IF p_message IS NOT NULL THEN
      PERFORM schedule_follow_up(p_contact_id, p_due_at, p_message);
    END IF;
  END IF;
END;
$$;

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
  SELECT d.account_id, coalesce((SELECT p.user_id FROM profiles p WHERE p.user_id = d.assigned_to AND p.blocked_at IS NULL), a.owner_user_id), 'task_due', d.contact_id,
         (SELECT v.id FROM conversations v WHERE v.contact_id = d.contact_id AND v.account_id = d.account_id LIMIT 1),
         d.id, 'Task due', d.title
  FROM due d JOIN accounts a ON a.id = d.account_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- The new alerts.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_handover', 'ai_failed', 'task_due',
                  'task_assigned', 'needs_you', 'drip_problem',
                  'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no'));

CREATE OR REPLACE FUNCTION public.lead_alert(
  p_contact_id UUID, p_user_id UUID, p_type TEXT, p_title TEXT, p_body TEXT, p_actor UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO notifications (account_id, user_id, type, contact_id, conversation_id, actor_user_id, title, body)
  SELECT c.account_id, p_user_id, p_type, c.id,
         (SELECT v.id FROM conversations v WHERE v.contact_id = c.id ORDER BY v.last_message_at DESC NULLS LAST LIMIT 1),
         p_actor, p_title, left(p_body, 500)
  FROM contacts c JOIN profiles p ON p.user_id = p_user_id AND p.account_id = c.account_id AND p.blocked_at IS NULL
  WHERE c.id = p_contact_id;
$$;

-- Gives a lead to someone: owner, chat, the last owner's open tasks. The
-- planned follow-up hangs on the lead and goes along by itself. Every way a
-- lead changes hands ends here; who may do it is the caller's business.
CREATE OR REPLACE FUNCTION public.move_lead(
  p_contact_id UUID, p_to UUID, p_how TEXT, p_reason TEXT DEFAULT NULL, p_by UUID DEFAULT NULL, p_alert BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c contacts;
  -- The rules give a lead to a person because a person must answer. By hand,
  -- a chat the AI is answering stays with the AI.
  v_silence_ai BOOLEAN := p_how IN ('shared', 'late');
BEGIN
  SELECT * INTO c FROM contacts WHERE id = p_contact_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lead_move', '1', TRUE), set_config('app.lead_how', p_how, TRUE),
          set_config('app.lead_reason', coalesce(p_reason, ''), TRUE),
          set_config('app.lead_by', coalesce(p_by::text, ''), TRUE);

  UPDATE contacts SET owner_id = p_to, updated_at = now()
  WHERE id = c.id AND owner_id IS DISTINCT FROM p_to;
  UPDATE conversations SET assigned_agent_id = p_to
  WHERE contact_id = c.id AND assigned_agent_id IS DISTINCT FROM p_to
    AND (v_silence_ai
         OR (status <> 'closed' AND (assigned_agent_id IS NOT NULL OR ai_autoreply_disabled
                                     OR NOT ai_answers_for(c.account_id))));
  UPDATE tasks SET assigned_to = p_to
  WHERE contact_id = c.id AND completed_at IS NULL AND assigned_to = c.owner_id AND p_to <> c.owner_id;

  PERFORM set_config('app.lead_move', '', TRUE), set_config('app.lead_how', '', TRUE),
          set_config('app.lead_reason', '', TRUE), set_config('app.lead_by', '', TRUE);

  IF p_alert AND p_to IS DISTINCT FROM p_by THEN
    PERFORM lead_alert(c.id, p_to, 'lead_given', 'New lead for you',
      coalesce(nullif(c.name, ''), c.phone, 'A lead') || coalesce(': ' || nullif(p_reason, ''), ''), p_by);
  END IF;
END;
$$;

-- Who has the lead now.
CREATE OR REPLACE FUNCTION public.lead_handler(p_contact_id UUID)
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(c.owner_id, (
    SELECT v.assigned_agent_id FROM conversations v
    WHERE v.contact_id = c.id AND v.assigned_agent_id IS NOT NULL
    ORDER BY v.last_message_at DESC NULLS LAST LIMIT 1))
  FROM contacts c WHERE c.id = p_contact_id;
$$;

-- An admin passes on any lead; an agent only one they have now.
CREATE OR REPLACE FUNCTION public.can_pass_lead(p_contact_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM contacts c JOIN profiles p ON p.user_id = auth.uid() AND p.account_id = c.account_id
    WHERE c.id = p_contact_id AND c.deleted_at IS NULL
      AND is_account_member(c.account_id, 'agent')
      AND member_can('transfer')
      AND (p.account_role IN ('owner', 'admin') OR lead_handler(c.id) = auth.uid()));
$$;

-- Returns { "moved": n, "waiting": n }.
CREATE OR REPLACE FUNCTION public.transfer_leads(p_contact_ids UUID[], p_to UUID, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_me      profiles;
  v_admin   BOOLEAN;
  v_rules   JSONB;
  v_reason  TEXT := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_mode    TEXT;
  v_id      UUID;
  v_had     UUID;
  v_moved   INTEGER := 0;
  v_waiting INTEGER := 0;
  v_many    BOOLEAN := cardinality(p_contact_ids) > 1;
  v_last    UUID;
BEGIN
  SELECT * INTO v_me FROM profiles WHERE user_id = auth.uid();
  IF v_me.account_id IS NULL OR NOT is_account_member(v_me.account_id, 'agent') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_contact_ids), 0) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'pick 1 to 1000 leads' USING ERRCODE = '22023';
  END IF;
  v_rules := lead_rules(v_me.account_id);
  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE user_id = p_to AND account_id = v_me.account_id
      AND account_role <> 'viewer' AND blocked_at IS NULL
  ) OR lead_person(v_rules, p_to, 'agent')->>'st' = 'leave' THEN
    RAISE EXCEPTION 'this person cannot take leads now' USING ERRCODE = '22023';
  END IF;
  v_admin := v_me.account_role IN ('owner', 'admin');
  v_mode := CASE WHEN v_admin THEN 'direct' ELSE v_rules->>'pass' END;

  FOREACH v_id IN ARRAY (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_contact_ids) x) LOOP
    PERFORM 1 FROM contacts WHERE id = v_id AND account_id = v_me.account_id FOR UPDATE;
    v_had := lead_handler(v_id);
    CONTINUE WHEN v_had = p_to AND EXISTS (SELECT 1 FROM contacts WHERE id = v_id AND owner_id = p_to);
    -- Anyone who answers chats may take a lead nobody has.
    IF v_had IS NULL AND p_to = auth.uid() AND can_work_lead(v_id) THEN
      PERFORM move_lead(v_id, p_to, 'taken', v_reason, auth.uid(), FALSE);
      v_moved := v_moved + 1;
      CONTINUE;
    END IF;
    IF NOT can_pass_lead(v_id) THEN
      RAISE EXCEPTION 'only the person who has this lead, or an admin, can transfer it' USING ERRCODE = '42501';
    END IF;
    IF v_had IS NOT NULL AND v_reason IS NULL AND (v_rules->>'needWhy')::boolean THEN
      RAISE EXCEPTION 'write a reason' USING ERRCODE = '22023';
    END IF;
    IF v_mode = 'direct' THEN
      PERFORM move_lead(v_id, p_to, CASE WHEN v_had IS NULL THEN 'given' ELSE 'transfer' END,
                        v_reason, auth.uid(), NOT v_many);
      v_moved := v_moved + 1;
      v_last := v_id;
      IF NOT v_many THEN
        PERFORM log_team(v_me.account_id, auth.uid(), 'Leads', 'transfer', jsonb_build_object(
          'lead', (SELECT coalesce(nullif(name, ''), phone) FROM contacts WHERE id = v_id),
          'to', member_name(p_to), 'reason', v_reason));
      END IF;
    ELSE
      INSERT INTO lead_transfers (account_id, contact_id, asked_by, to_user, reason, needs)
      VALUES (v_me.account_id, v_id, auth.uid(), p_to, v_reason, v_mode)
      ON CONFLICT (contact_id) WHERE status = 'waiting'
      DO UPDATE SET asked_by = excluded.asked_by, to_user = excluded.to_user, reason = excluded.reason,
                    needs = excluded.needs, created_at = now();
      v_waiting := v_waiting + 1;
      PERFORM lead_alert(v_id, p.user_id, 'lead_transfer_ask', 'Lead transfer waits for you',
        coalesce(v_reason, ''), auth.uid())
      FROM profiles p
      WHERE p.account_id = v_me.account_id
        AND CASE WHEN v_mode = 'accept' THEN p.user_id = p_to ELSE p.account_role IN ('owner', 'admin') END;
    END IF;
  END LOOP;

  IF v_many AND v_moved > 0 AND v_last IS NOT NULL THEN
    PERFORM lead_alert(v_last, p_to, 'lead_given', 'New leads for you', v_moved::text, auth.uid())
    WHERE p_to <> auth.uid();
    PERFORM log_team(v_me.account_id, auth.uid(), 'Leads', 'transfer_many',
      jsonb_build_object('count', v_moved, 'to', member_name(p_to), 'reason', v_reason));
  END IF;
  RETURN jsonb_build_object('moved', v_moved, 'waiting', v_waiting);
END;
$$;

-- Yes or no to a waiting transfer. The one who asked can only take it back.
CREATE OR REPLACE FUNCTION public.decide_transfer(p_transfer_id UUID, p_yes BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  x lead_transfers;
  v_admin BOOLEAN;
  v_may   BOOLEAN;
BEGIN
  SELECT * INTO x FROM lead_transfers WHERE id = p_transfer_id AND status = 'waiting' FOR UPDATE;
  IF NOT FOUND OR NOT is_account_member(x.account_id, 'agent') THEN
    RAISE EXCEPTION 'this transfer is no longer waiting' USING ERRCODE = 'P0002';
  END IF;
  v_admin := is_account_member(x.account_id, 'admin') AND member_can('transfer');
  v_may := v_admin OR (x.needs = 'accept' AND x.to_user = auth.uid());
  IF NOT v_may AND (p_yes OR x.asked_by <> auth.uid()) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE lead_transfers
  SET status = CASE WHEN p_yes THEN 'done' WHEN x.asked_by = auth.uid() THEN 'cancelled' ELSE 'declined' END,
      decided_by = auth.uid(), decided_at = now()
  WHERE id = x.id;
  IF p_yes THEN
    PERFORM move_lead(x.contact_id, x.to_user, 'transfer', x.reason, x.asked_by, x.to_user <> auth.uid());
    PERFORM log_team(x.account_id, x.asked_by, 'Leads', 'transfer', jsonb_build_object(
      'lead', (SELECT coalesce(nullif(name, ''), phone) FROM contacts WHERE id = x.contact_id),
      'to', member_name(x.to_user), 'reason', x.reason));
  ELSIF x.asked_by <> auth.uid() THEN
    PERFORM lead_alert(x.contact_id, x.asked_by, 'lead_transfer_no', 'Lead transfer declined', '', auth.uid());
  END IF;
END;
$$;

-- Set by hand without a reason until now; transfer_leads() takes over.
DROP FUNCTION IF EXISTS public.set_contact_owner(UUID[], UUID);

-- A chat may be taken when nobody has it, or put back by who has it.
-- Giving it to someone else is a transfer.
CREATE OR REPLACE FUNCTION public.chat_change_ok(v conversations, p_agent_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE
    WHEN p_agent_id IS NOT DISTINCT FROM v.assigned_agent_id THEN TRUE
    WHEN p_agent_id IS NULL THEN
      is_account_member(v.account_id, 'admin') OR v.assigned_agent_id = auth.uid()
      OR lead_handler(v.contact_id) = auth.uid()
    WHEN p_agent_id = auth.uid() THEN
      v.assigned_agent_id IS NULL
      AND (is_account_member(v.account_id, 'admin')
           OR coalesce(lead_handler(v.contact_id), auth.uid()) = auth.uid())
    ELSE FALSE END;
$$;

CREATE OR REPLACE FUNCTION public.guard_chat_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  -- Direct writes by people; functions and server jobs check for themselves.
  IF current_user = 'authenticated' AND NOT chat_change_ok(OLD, NEW.assigned_agent_id) THEN
    RAISE EXCEPTION 'this lead is with someone else' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_chat_change ON conversations;
CREATE TRIGGER guard_chat_change
  BEFORE UPDATE OF assigned_agent_id ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.guard_chat_change();

CREATE OR REPLACE FUNCTION public.assign_conversation(p_conversation_id UUID, p_agent_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v conversations;
BEGIN
  SELECT * INTO v FROM conversations WHERE id = p_conversation_id FOR UPDATE;
  IF NOT FOUND OR v.trashed_at IS NOT NULL OR NOT can_work_lead(v.contact_id) THEN
    RAISE EXCEPTION 'conversation not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT chat_change_ok(v, p_agent_id) THEN
    RAISE EXCEPTION 'this lead is with someone else' USING ERRCODE = '42501';
  END IF;
  UPDATE conversations SET assigned_agent_id = p_agent_id WHERE id = v.id
  RETURNING assigned_agent_id INTO v.assigned_agent_id;
  RETURN v.assigned_agent_id;
END;
$$;

-- The list on the lead: people, newest first, then the AI if it spoke
-- before the first of them.
CREATE OR REPLACE FUNCTION public.lead_history(p_contact_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_list  JSONB;
  v_first TIMESTAMPTZ;
  v_ai    JSONB;
  v_from  TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  IF NOT can_work_lead(p_contact_id, 'viewer') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT min(started_at) INTO v_first FROM lead_handlers WHERE contact_id = p_contact_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', h.id, 'userId', h.user_id, 'name', coalesce(member_name(h.user_id), h.user_name),
    'from', h.started_at, 'to', h.ended_at, 'how', h.how, 'by', h.given_by_name, 'reason', h.reason,
    'messages', (SELECT count(*) FROM messages m JOIN conversations v ON v.id = m.conversation_id
                 WHERE v.contact_id = p_contact_id AND m.sender_type = 'agent' AND m.sender_id = h.user_id
                   AND m.created_at >= h.started_at AND m.created_at < coalesce(h.ended_at, 'infinity')),
    'calls', (SELECT count(*) FROM contact_calls k
              WHERE k.contact_id = p_contact_id AND k.user_id = h.user_id
                AND k.created_at >= h.started_at AND k.created_at < coalesce(h.ended_at, 'infinity'))
  ) ORDER BY h.started_at DESC, h.ended_at DESC NULLS FIRST), '[]') INTO v_list
  FROM lead_handlers h WHERE h.contact_id = p_contact_id;

  SELECT min(m.created_at), count(*) INTO v_from, v_count
  FROM messages m JOIN conversations v ON v.id = m.conversation_id
  WHERE v.contact_id = p_contact_id AND m.ai_generated AND m.created_at < coalesce(v_first, 'infinity');
  IF v_count > 0 THEN
    v_ai := jsonb_build_object('id', 'ai', 'how', 'ai', 'from', v_from, 'to', v_first, 'messages', v_count, 'calls', 0);
  END IF;
  RETURN v_list || CASE WHEN v_ai IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_ai) END;
END;
$$;

-- ------------------------------------------------------------
-- Block, and what happens to a member's leads
-- ------------------------------------------------------------

-- The caller, if they may manage this member. Admins are the owner's to manage.
CREATE OR REPLACE FUNCTION public.managed_member(p_user_id UUID)
RETURNS profiles
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_me profiles;
  v    profiles;
BEGIN
  SELECT * INTO v_me FROM profiles WHERE user_id = auth.uid();
  IF v_me.account_id IS NULL OR NOT is_account_member(v_me.account_id, 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM profiles WHERE user_id = p_user_id AND account_id = v_me.account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user is not a member of your account' USING ERRCODE = '42501';
  END IF;
  IF v.user_id = v_me.user_id THEN
    RAISE EXCEPTION 'You cannot do this to yourself' USING ERRCODE = '22023';
  END IF;
  IF v.account_role = 'owner' THEN
    RAISE EXCEPTION 'You cannot do this to the owner' USING ERRCODE = '42501';
  END IF;
  IF v.account_role = 'admin' AND v_me.account_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the owner can add or change an admin' USING ERRCODE = '42501';
  END IF;
  RETURN v;
END;
$$;

-- All their leads, open chats and open tasks go to one person, or (NULL)
-- in equal parts to everyone who takes leads.
CREATE OR REPLACE FUNCTION public.hand_over_member(p_user_id UUID, p_to UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v       profiles := managed_member(p_user_id);
  v_pool  UUID[];
  v_to    UUID;
  v_ids   UUID[];
  v_id    UUID;
  i       INTEGER := 0;
BEGIN
  SELECT array_agg(p.user_id ORDER BY (SELECT count(*) FROM contacts c WHERE c.owner_id = p.user_id), p.user_id)
  INTO v_pool
  FROM profiles p
  WHERE p.account_id = v.account_id AND p.user_id <> p_user_id
    AND p.account_role <> 'viewer' AND p.blocked_at IS NULL
    AND CASE WHEN p_to IS NOT NULL THEN p.user_id = p_to
             -- The owner only when there is nobody else.
             ELSE p.account_role <> 'owner' OR NOT EXISTS (
               SELECT 1 FROM profiles o
               WHERE o.account_id = v.account_id AND o.user_id <> p_user_id
                 AND o.account_role IN ('admin', 'agent') AND o.blocked_at IS NULL) END;
  IF v_pool IS NULL THEN
    RAISE EXCEPTION 'this person cannot take leads now' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(DISTINCT c.id) INTO v_ids
  FROM contacts c
  WHERE c.account_id = v.account_id AND c.deleted_at IS NULL
    AND (c.owner_id = p_user_id
         OR EXISTS (SELECT 1 FROM conversations x
                    WHERE x.contact_id = c.id AND x.assigned_agent_id = p_user_id AND x.status <> 'closed'));
  FOREACH v_id IN ARRAY coalesce(v_ids, '{}') LOOP
    v_to := v_pool[1 + i % cardinality(v_pool)];
    i := i + 1;
    -- The chat may be theirs while someone else has the lead.
    IF EXISTS (SELECT 1 FROM contacts WHERE id = v_id AND owner_id <> p_user_id) THEN
      UPDATE conversations SET assigned_agent_id = v_to
      WHERE contact_id = v_id AND assigned_agent_id = p_user_id AND status <> 'closed';
    ELSE
      PERFORM move_lead(v_id, v_to, 'handover', NULL, auth.uid(), FALSE);
    END IF;
  END LOOP;
  -- Leads in the Trash and tasks on other people's leads.
  UPDATE contacts SET owner_id = NULL WHERE account_id = v.account_id AND owner_id = p_user_id;
  UPDATE tasks t SET assigned_to = coalesce(
    (SELECT p.user_id FROM contacts c JOIN profiles p ON p.user_id = c.owner_id AND p.blocked_at IS NULL
     WHERE c.id = t.contact_id AND c.owner_id <> p_user_id), v_pool[1])
  WHERE t.account_id = v.account_id AND t.assigned_to = p_user_id AND t.completed_at IS NULL;

  IF i > 0 THEN
    INSERT INTO notifications (account_id, user_id, type, actor_user_id, title, body)
    SELECT v.account_id, h.user_id, 'lead_given', auth.uid(), 'New leads for you', count(*)::text
    FROM lead_handlers h
    WHERE h.contact_id = ANY (v_ids) AND h.how = 'handover' AND h.started_at = now() AND h.user_id <> auth.uid()
    GROUP BY h.user_id;
    PERFORM log_team(v.account_id, auth.uid(), 'Leads', 'handover', jsonb_build_object(
      'count', i, 'member', member_name(p_user_id),
      'to', CASE WHEN cardinality(v_pool) = 1 THEN member_name(v_pool[1]) END));
  END IF;
  RETURN i;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  -- Only the owner makes or unmakes admins.
  IF v_caller_role <> 'owner' AND 'admin' IN (v_target_role, p_new_role) THEN
    RAISE EXCEPTION 'Only the owner can add or change an admin' USING ERRCODE = '42501';
  END IF;
  IF p_new_role = v_target_role THEN
    RETURN;
  END IF;
  -- A viewer cannot answer, so nothing may stay with them.
  IF p_new_role = 'viewer' THEN
    PERFORM hand_over_member(p_user_id, NULL);
  END IF;

  UPDATE profiles
  SET account_role = p_new_role, permissions = '{}'
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_permissions(p_user_id UUID, p_permissions JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM managed_member(p_user_id);
  IF NOT permissions_ok(p_permissions) THEN
    RAISE EXCEPTION 'unknown permission' USING ERRCODE = '22023';
  END IF;
  UPDATE profiles SET permissions = permissions || p_permissions WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.permissions_ok(p_permissions JSONB)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT jsonb_typeof(p_permissions) = 'object' AND NOT EXISTS (
    SELECT 1 FROM jsonb_each(p_permissions) e
    WHERE jsonb_typeof(e.value) <> 'boolean'
      OR e.key NOT IN ('see_all', 'transfer', 'campaigns', 'automations', 'delete_deals', 'export'));
$$;

-- Shuts a member out at once. p_keep: their leads stay with them.
CREATE OR REPLACE FUNCTION public.block_member(p_user_id UUID, p_keep BOOLEAN, p_to UUID, p_keys_off BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v profiles := managed_member(p_user_id);
BEGIN
  IF v.blocked_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF NOT p_keep AND v.account_role <> 'viewer' THEN
    PERFORM hand_over_member(p_user_id, p_to);
  END IF;
  UPDATE profiles SET blocked_at = now(), blocked_by = auth.uid() WHERE user_id = p_user_id;
  IF p_keys_off THEN
    UPDATE api_keys SET revoked_at = now()
    WHERE account_id = v.account_id AND created_by = p_user_id AND revoked_at IS NULL;
  END IF;
  -- Their phone must not go on showing customers' messages.
  DELETE FROM push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM member_presence WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.unblock_member(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM managed_member(p_user_id);
  UPDATE profiles SET blocked_at = NULL, blocked_by = NULL WHERE user_id = p_user_id;
END;
$$;

-- Members are blocked, not removed.
REVOKE EXECUTE ON FUNCTION public.remove_account_member(UUID) FROM authenticated;

-- ------------------------------------------------------------
-- 3. Lead sharing
-- ------------------------------------------------------------

-- The rules as src/lib/leads/sharing.ts writes them, checked there. No
-- row: off.
CREATE TABLE IF NOT EXISTS lead_sharing (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  rules      JSONB NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE lead_sharing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE lead_sharing FROM anon, authenticated;
GRANT SELECT ON TABLE lead_sharing TO authenticated;
GRANT ALL ON TABLE lead_sharing TO service_role;
DROP POLICY IF EXISTS lead_sharing_select ON lead_sharing;
CREATE POLICY lead_sharing_select ON lead_sharing FOR SELECT USING (is_account_member(account_id));

-- Came in after hours, waits for the morning.
CREATE TABLE IF NOT EXISTS lead_queue (
  contact_id UUID PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Given by the rules, not answered yet.
CREATE TABLE IF NOT EXISTS lead_watch (
  contact_id UUID PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  since      TIMESTAMPTZ NOT NULL DEFAULT now(),
  alerted_at TIMESTAMPTZ,
  -- Everyone who had it since the customer began to wait.
  tried      UUID[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_lead_queue_account ON lead_queue (account_id);
CREATE INDEX IF NOT EXISTS idx_lead_watch_account ON lead_watch (account_id);
ALTER TABLE lead_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_watch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE lead_queue, lead_watch FROM anon, authenticated;
GRANT ALL ON TABLE lead_queue, lead_watch TO service_role;

-- The account's rules over the recommended ones (same as RECOMMENDED in
-- src/lib/leads/sharing.ts), so a missing key never stops the timer.
CREATE OR REPLACE FUNCTION public.lead_rules(p_account_id UUID)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT '{"when":"ai","how":"least","people":{},"days":[1,2,3,4,5,6],"from":"10:00","till":"19:00",
           "tz":"UTC","night":"wait","nightWho":null,"alert":5,"move":true,"moveMin":15,"tries":2,
           "keep":true,"clock":true,"backup":null,"back":"away","cold":90,"pass":"direct",
           "needWhy":true,"specs":[]}'::jsonb
    || coalesce((SELECT rules FROM lead_sharing WHERE account_id = p_account_id), '{}');
$$;

CREATE OR REPLACE FUNCTION public.lead_person(p_rules JSONB, p_user_id UUID, p_role TEXT)
RETURNS JSONB
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT jsonb_build_object('st', CASE WHEN p_role = 'owner' THEN 'off' ELSE 'on' END,
                            'hrs', 'team', 'lim', 30, 'day', 0, 'sh', 0)
    || coalesce(p_rules->'people'->(p_user_id::text), '{}');
$$;

CREATE OR REPLACE FUNCTION public.lead_open(p_rules JSONB, p_hrs TEXT, p_at TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT (p_rules->'days') @> to_jsonb(extract(dow FROM l.t)::int)
    AND l.t::time >= CASE p_hrs WHEN 'early' THEN '09:00' WHEN 'late' THEN '14:00' ELSE p_rules->>'from' END::time
    AND l.t::time < CASE p_hrs WHEN 'early' THEN '14:00' WHEN 'late' THEN '21:00' ELSE p_rules->>'till' END::time
  FROM (SELECT p_at AT TIME ZONE (p_rules->>'tz') AS t) l;
$$;

-- Minutes between two moments; with "count only working hours", only those
-- the team works.
CREATE OR REPLACE FUNCTION public.lead_minutes(p_rules JSONB, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS NUMERIC
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT CASE WHEN NOT (p_rules->>'clock')::boolean THEN extract(epoch FROM p_to - p_from) / 60
  ELSE (
    SELECT coalesce(sum(greatest(0, extract(epoch FROM
      least(p_to, (d + (p_rules->>'till')::time) AT TIME ZONE (p_rules->>'tz'))
      - greatest(p_from, (d + (p_rules->>'from')::time) AT TIME ZONE (p_rules->>'tz'))) / 60)), 0)
    FROM generate_series(date_trunc('day', greatest(p_from, p_to - INTERVAL '30 days') AT TIME ZONE (p_rules->>'tz')),
                         p_to AT TIME ZONE (p_rules->>'tz'), INTERVAL '1 day') d
    WHERE (p_rules->'days') @> to_jsonb(extract(dow FROM d)::int)) END;
$$;

-- Does a special rule fit this lead? A tag or custom field with that value,
-- the ad's text, what the customer wrote, or the script they write in.
CREATE OR REPLACE FUNCTION public.lead_matches(p_contact_id UUID, p_kind TEXT, p_value TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH words AS (
    SELECT string_agg(m.content_text, ' ') AS txt FROM (
      SELECT m.content_text FROM messages m JOIN conversations v ON v.id = m.conversation_id
      WHERE v.contact_id = p_contact_id AND m.sender_type = 'customer' AND m.content_text IS NOT NULL
      ORDER BY m.created_at DESC LIMIT 30) m
  )
  SELECT btrim(p_value) <> '' AND (
    EXISTS (SELECT 1 FROM contact_tags x JOIN tags t ON t.id = x.tag_id
            WHERE x.contact_id = p_contact_id AND lower(t.name) = lower(btrim(p_value)))
    OR (p_kind = 'Ad' AND EXISTS (
          SELECT 1 FROM contacts c WHERE c.id = p_contact_id AND c.referral_source IS NOT NULL
            AND (position(lower(btrim(p_value)) IN lower(concat_ws(' ', c.referral_source->>'headline',
                   c.referral_source->>'body', c.referral_source->>'source_id'))) > 0)))
    OR (p_kind IN ('Service', 'Language', 'City') AND (
          EXISTS (SELECT 1 FROM contact_custom_values cv JOIN custom_fields f ON f.id = cv.custom_field_id
                  WHERE cv.contact_id = p_contact_id AND lower(f.field_name) = lower(p_kind)
                    AND lower(btrim(cv.value)) = lower(btrim(p_value)))
          OR (SELECT position(' ' || lower(btrim(p_value)) || ' ' IN
                ' ' || regexp_replace(lower(txt), '[[:space:][:punct:]]+', ' ', 'g') || ' ') > 0 FROM words)))
    OR (p_kind = 'Language' AND (SELECT txt ~ CASE lower(btrim(p_value))
          WHEN 'hindi' THEN '[ऀ-ॿ]' WHEN 'marathi' THEN '[ऀ-ॿ]' WHEN 'bengali' THEN '[ঀ-৿]'
          WHEN 'punjabi' THEN '[਀-੿]' WHEN 'gujarati' THEN '[઀-૿]' WHEN 'tamil' THEN '[஀-௿]'
          WHEN 'telugu' THEN '[ఀ-౿]' WHEN 'kannada' THEN '[ಀ-೿]' WHEN 'malayalam' THEN '[ഀ-ൿ]'
          WHEN 'urdu' THEN '[؀-ۿ]' WHEN 'arabic' THEN '[؀-ۿ]' ELSE '$^' END FROM words)));
$$;

-- Who gets the next lead. Changes nothing, so the "Next lead goes to" box
-- asks the same function, with rules not saved yet (p_rules), a made-up lead
-- (p_about) and samples already given (p_sim, oldest first).
-- { "user": id | null, "why": code, "value": text, "people": [...] }
CREATE OR REPLACE FUNCTION public.lead_pick(
  p_account_id UUID, p_rules JSONB, p_contact_id UUID, p_at TIMESTAMPTZ,
  p_exclude UUID[] DEFAULT '{}', p_sim UUID[] DEFAULT '{}', p_about TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_night  BOOLEAN := NOT lead_open(p_rules, 'team', p_at);
  v_people JSONB;
  v_user   UUID;
  v_why    TEXT;
  v_value  TEXT;
  s        JSONB;
BEGIN
  WITH base AS (
    SELECT p.user_id, member_name(p.user_id) AS name, p.blocked_at,
           lead_person(p_rules, p.user_id, p.account_role::text) AS r,
           (SELECT count(*) FROM contacts c LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
            WHERE c.owner_id = p.user_id AND c.account_id = p_account_id AND c.deleted_at IS NULL
              AND coalesce(g.kind, 'open') <> 'closed')
             + cardinality(array_positions(p_sim, p.user_id)) AS open,
           (SELECT count(*) FROM lead_handlers h
            WHERE h.account_id = p_account_id AND h.user_id = p.user_id AND h.how IN ('shared', 'late')
              AND h.started_at >= date_trunc('day', p_at AT TIME ZONE (p_rules->>'tz')) AT TIME ZONE (p_rules->>'tz'))
             + cardinality(array_positions(p_sim, p.user_id)) AS today,
           (SELECT count(*) FROM lead_handlers h
            WHERE h.account_id = p_account_id AND h.user_id = p.user_id AND h.how IN ('shared', 'late')
              AND h.started_at >= p_at - INTERVAL '30 days')
             + cardinality(array_positions(p_sim, p.user_id)) AS got,
           -- The later, the more recent; samples come after everything real.
           coalesce(1e12 + (array_positions(p_sim, p.user_id))[cardinality(array_positions(p_sim, p.user_id))],
             (SELECT extract(epoch FROM max(h.started_at)) FROM lead_handlers h
              WHERE h.account_id = p_account_id AND h.user_id = p.user_id AND h.how IN ('shared', 'late')), 0) AS last
    FROM profiles p
    WHERE p.account_id = p_account_id AND p.account_role <> 'viewer'
  ), stated AS (
    SELECT b.*, CASE
        WHEN blocked_at IS NOT NULL THEN 'blocked'
        WHEN r->>'st' = 'leave' THEN 'leave'
        WHEN r->>'st' = 'off' THEN 'off'
        WHEN (r->>'lim')::int > 0 AND open >= (r->>'lim')::int THEN 'full'
        WHEN (r->>'day')::int > 0 AND today >= (r->>'day')::int THEN 'full_today'
        WHEN NOT v_night AND NOT lead_open(p_rules, r->>'hrs', p_at) THEN 'hours'
        WHEN user_id = ANY (p_exclude) THEN 'had_it'
        ELSE '' END AS state
    FROM base b
  ), free AS (
    SELECT s.*, (r->>'sh')::numeric / greatest(1, sum((r->>'sh')::numeric) OVER ()) * (sum(got) OVER () + 1) - got AS behind
    FROM stated s WHERE state = ''
  ), ranked AS (
    SELECT user_id, row_number() OVER (ORDER BY
      CASE WHEN p_rules->>'how' = 'share' THEN -behind END,
      CASE WHEN p_rules->>'how' = 'least' THEN open END,
      last, name, user_id) AS place
    FROM free
  )
  SELECT jsonb_agg(jsonb_build_object('id', s.user_id, 'name', s.name, 'open', s.open,
           'limit', (s.r->>'lim')::int, 'state', s.state, 'place', k.place) ORDER BY s.name, s.user_id)
  INTO v_people
  FROM stated s LEFT JOIN ranked k USING (user_id);

  IF v_night AND p_rules->>'night' = 'wait' THEN
    RETURN jsonb_build_object('user', NULL, 'why', 'wait', 'people', v_people);
  END IF;
  IF v_night AND p_rules->>'night' = 'one' THEN
    SELECT (e->>'id')::uuid, 'night' INTO v_user, v_why
    FROM jsonb_array_elements(v_people) e
    WHERE e->>'id' = p_rules->>'nightWho' AND e->>'state' NOT IN ('blocked', 'leave', 'had_it');
  END IF;
  IF v_user IS NULL THEN
    FOR s IN SELECT * FROM jsonb_array_elements(p_rules->'specs') LOOP
      IF (CASE WHEN p_contact_id IS NULL THEN lower(btrim(p_about)) = lower(btrim(s->>'v')) AND btrim(p_about) <> ''
               ELSE lead_matches(p_contact_id, s->>'k', s->>'v') END) THEN
        -- The first match wins; if that person is away or full, as usual.
        SELECT (e->>'id')::uuid, 'special', s->>'v' INTO v_user, v_why, v_value
        FROM jsonb_array_elements(v_people) e WHERE e->>'id' = s->>'to' AND e->>'state' = '';
        EXIT;
      END IF;
    END LOOP;
  END IF;
  IF v_user IS NULL THEN
    SELECT (e->>'id')::uuid, p_rules->>'how', e->>'open' INTO v_user, v_why, v_value
    FROM jsonb_array_elements(v_people) e WHERE e->>'place' = '1';
  END IF;
  IF v_user IS NULL THEN
    -- Nobody is free: the backup person, else the owner.
    SELECT p.user_id, 'backup' INTO v_user, v_why
    FROM profiles p
    WHERE p.account_id = p_account_id AND p.blocked_at IS NULL AND p.account_role <> 'viewer'
      AND (p.user_id::text = p_rules->>'backup' OR p.account_role = 'owner')
    ORDER BY (p.user_id::text IS DISTINCT FROM p_rules->>'backup') LIMIT 1;
  END IF;
  RETURN jsonb_build_object('user', v_user, 'why', v_why, 'value', v_value, 'people', v_people);
END;
$$;

-- The box on the page. p_night NULL is not offered: it is one or the other.
CREATE OR REPLACE FUNCTION public.try_lead_rules(p_rules JSONB, p_night BOOLEAN, p_sim UUID[], p_about TEXT)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rules JSONB := lead_rules(my_admin_account()) || p_rules;
  v_at    TIMESTAMPTZ := now();
  i       INTEGER := 0;
BEGIN
  -- The next moment that is a working hour, or that is not.
  WHILE lead_open(v_rules, 'team', v_at) = p_night AND i < 400 LOOP
    v_at := date_trunc('hour', v_at) + INTERVAL '30 minutes' + make_interval(mins => 30 * (i % 2) + 30);
    i := i + 1;
  END LOOP;
  RETURN lead_pick(my_admin_account(), v_rules, NULL, v_at, '{}', coalesce(p_sim, '{}'), coalesce(p_about, ''));
END;
$$;

-- The AI is on, and no automation that answers every message keeps it quiet.
CREATE OR REPLACE FUNCTION public.ai_takes_first(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT ai_answers_for(p_account_id) AND NOT EXISTS (
    SELECT 1 FROM automations WHERE account_id = p_account_id AND is_active
      AND trigger_type IN ('new_message_received', 'keyword_match'));
$$;

-- A person must answer this lead now. Returns who it is with, or NULL when it
-- waits for the morning.
CREATE OR REPLACE FUNCTION public.share_lead(p_contact_id UUID, p_again BOOLEAN DEFAULT FALSE)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c       contacts;
  v_rules JSONB;
  v_pick  JSONB;
  v_to    UUID;
  v_away  BOOLEAN;
BEGIN
  SELECT * INTO c FROM contacts WHERE id = p_contact_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_rules := lead_rules(c.account_id);

  IF c.owner_id IS NOT NULL THEN
    SELECT p.blocked_at IS NOT NULL OR p.account_role = 'viewer'
           OR lead_person(v_rules, p.user_id, p.account_role::text)->>'st' = 'leave'
    INTO v_away FROM profiles p WHERE p.user_id = c.owner_id AND p.account_id = c.account_id;
    IF NOT p_again AND (v_rules->>'back' = 'same' OR (v_rules->>'back' = 'away' AND NOT coalesce(v_away, TRUE))) THEN
      -- Their own person. A blocked one cannot hold the chat, the lead waits.
      UPDATE conversations SET assigned_agent_id = c.owner_id
      WHERE contact_id = c.id AND assigned_agent_id IS NULL;
      RETURN c.owner_id;
    END IF;
  END IF;

  v_pick := lead_pick(c.account_id, v_rules, c.id, now());
  v_to := (v_pick->>'user')::uuid;
  IF v_to IS NULL THEN
    INSERT INTO lead_queue (contact_id, account_id) VALUES (c.id, c.account_id) ON CONFLICT DO NOTHING;
    RETURN NULL;
  END IF;
  PERFORM move_lead(c.id, v_to, 'shared');
  DELETE FROM lead_queue WHERE contact_id = c.id;
  INSERT INTO lead_watch (contact_id, account_id, user_id, tried)
  VALUES (c.id, c.account_id, v_to, ARRAY[v_to])
  ON CONFLICT (contact_id) DO UPDATE
  SET user_id = excluded.user_id, since = now(), alerted_at = NULL, tried = excluded.tried;
  RETURN v_to;
END;
$$;

-- A customer wrote. Never in the way of saving the message.
CREATE OR REPLACE FUNCTION public.share_on_message()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rules JSONB;
  v_owner UUID;
  v_away  BOOLEAN;
BEGIN
  IF NEW.last_inbound_at IS NOT DISTINCT FROM OLD.last_inbound_at
     OR NOT EXISTS (SELECT 1 FROM lead_sharing WHERE account_id = NEW.account_id AND enabled) THEN
    RETURN NULL;
  END IF;
  v_rules := lead_rules(NEW.account_id);
  SELECT owner_id INTO v_owner FROM contacts WHERE id = NEW.contact_id;

  -- Silent for so long that it is a new lead: the AI first, if it does that.
  IF (v_rules->>'cold')::int > 0
     AND OLD.last_inbound_at < NEW.last_inbound_at - make_interval(days => (v_rules->>'cold')::int) THEN
    UPDATE contacts SET owner_id = NULL WHERE id = NEW.contact_id;
    UPDATE conversations
    SET assigned_agent_id = NULL, ai_autoreply_disabled = FALSE, ai_handoff_summary = NULL, ai_reply_count = 0
    WHERE id = NEW.id;
    NEW.assigned_agent_id := NULL;
    NEW.ai_autoreply_disabled := FALSE;
    v_owner := NULL;
  END IF;

  IF NEW.assigned_agent_id IS NOT NULL THEN
    -- With a person. Only someone on leave or blocked hands it on.
    IF v_rules->>'back' = 'same' THEN
      RETURN NULL;
    END IF;
    SELECT p.blocked_at IS NOT NULL OR lead_person(v_rules, p.user_id, p.account_role::text)->>'st' = 'leave'
    INTO v_away FROM profiles p WHERE p.user_id = NEW.assigned_agent_id;
    IF coalesce(v_away, TRUE) THEN
      PERFORM share_lead(NEW.contact_id, TRUE);
    END IF;
    RETURN NULL;
  END IF;

  IF v_rules->>'when' = 'first' OR NEW.ai_autoreply_disabled OR NOT ai_takes_first(NEW.account_id) THEN
    PERFORM share_lead(NEW.contact_id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'share_on_message failed for conversation %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;
-- After the other triggers on these columns (name order).
DROP TRIGGER IF EXISTS share_on_message ON conversations;
CREATE TRIGGER share_on_message
  AFTER UPDATE OF last_inbound_at ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.share_on_message();

-- The AI gave the chat to the team. { "user": id | null, "waits": bool }.
-- p_fallback: the person chosen in AI Agents, used when sharing is off.
CREATE OR REPLACE FUNCTION public.hand_over_lead(p_contact_id UUID, p_conversation_id UUID, p_fallback UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_to      UUID;
BEGIN
  SELECT account_id INTO v_account FROM contacts WHERE id = p_contact_id;
  IF EXISTS (SELECT 1 FROM lead_sharing WHERE account_id = v_account AND enabled) THEN
    PERFORM share_lead(p_contact_id);
    SELECT assigned_agent_id INTO v_to FROM conversations WHERE id = p_conversation_id;
    IF v_to IS NULL AND EXISTS (SELECT 1 FROM lead_queue WHERE contact_id = p_contact_id) THEN
      -- The AI keeps answering until the morning.
      UPDATE conversations SET ai_autoreply_disabled = FALSE WHERE id = p_conversation_id;
      RETURN jsonb_build_object('user', NULL, 'waits', TRUE);
    END IF;
  ELSE
    SELECT p.user_id INTO v_to
    FROM contacts c JOIN profiles p ON p.account_id = c.account_id AND p.user_id IN (c.owner_id, p_fallback)
    WHERE c.id = p_contact_id AND p.blocked_at IS NULL AND p.account_role <> 'viewer'
    ORDER BY (p.user_id IS DISTINCT FROM c.owner_id) LIMIT 1;
    UPDATE conversations SET assigned_agent_id = v_to
    WHERE id = p_conversation_id AND assigned_agent_id IS NULL AND v_to IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('user', v_to, 'waits', FALSE);
END;
$$;

-- Every minute: morning, and leads nobody answers.
CREATE OR REPLACE FUNCTION public.run_lead_sharing()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  a         RECORD;
  w         RECORD;
  v_rules   JSONB;
  v_waiting TIMESTAMPTZ;
  v_mins    NUMERIC;
  v_pick    JSONB;
  v_to      UUID;
BEGIN
  FOR a IN
    SELECT s.account_id FROM lead_sharing s JOIN accounts x ON x.id = s.account_id
    WHERE s.enabled AND x.disabled_at IS NULL
  LOOP
    BEGIN
      v_rules := lead_rules(a.account_id);

      IF lead_open(v_rules, 'team', now()) OR v_rules->>'night' <> 'wait' THEN
        FOR w IN SELECT q.contact_id FROM lead_queue q WHERE q.account_id = a.account_id
                 ORDER BY q.created_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
          DELETE FROM lead_queue WHERE contact_id = w.contact_id;
          -- Someone may have taken it meanwhile.
          IF NOT EXISTS (SELECT 1 FROM conversations WHERE contact_id = w.contact_id AND assigned_agent_id IS NOT NULL) THEN
            PERFORM share_lead(w.contact_id);
          END IF;
        END LOOP;
      END IF;

      FOR w IN SELECT * FROM lead_watch WHERE account_id = a.account_id LIMIT 500 FOR UPDATE SKIP LOCKED LOOP
        -- The first message no person has answered since then.
        SELECT min(m.created_at) INTO v_waiting
        FROM conversations v JOIN messages m ON m.conversation_id = v.id AND m.sender_type = 'customer'
        WHERE v.contact_id = w.contact_id
          AND m.created_at > coalesce(greatest(v.last_call_at, (
            SELECT max(r.created_at) FROM messages r
            WHERE r.conversation_id = v.id AND r.sender_type = 'agent' AND r.status <> 'failed')), '-infinity');
        IF v_waiting IS NULL THEN
          IF (v_rules->>'keep')::boolean THEN
            DELETE FROM lead_watch WHERE contact_id = w.contact_id;
          ELSIF w.alerted_at IS NOT NULL OR cardinality(w.tried) > 1 THEN
            UPDATE lead_watch SET alerted_at = NULL, tried = ARRAY[w.user_id], since = now()
            WHERE contact_id = w.contact_id;
          END IF;
          CONTINUE;
        END IF;
        v_mins := lead_minutes(v_rules, greatest(v_waiting, w.since), now());

        IF w.alerted_at IS NULL AND (v_rules->>'alert')::int > 0 AND v_mins >= (v_rules->>'alert')::int THEN
          PERFORM lead_alert(w.contact_id, w.user_id, 'lead_waiting', 'A lead is waiting for you',
                             round(v_mins)::text);
          UPDATE lead_watch SET alerted_at = now() WHERE contact_id = w.contact_id;
        END IF;

        IF (v_rules->>'move')::boolean AND v_mins >= (v_rules->>'moveMin')::int
           AND (lead_open(v_rules, 'team', now()) OR v_rules->>'night' <> 'wait') THEN
          v_to := NULL;
          IF cardinality(w.tried) <= (v_rules->>'tries')::int THEN
            v_pick := lead_pick(a.account_id, v_rules, w.contact_id, now(), w.tried);
            v_to := (v_pick->>'user')::uuid;
          ELSE
            -- Moved often enough: the backup person, else the owner.
            SELECT p.user_id INTO v_to FROM profiles p
            WHERE p.account_id = a.account_id AND p.blocked_at IS NULL AND p.account_role <> 'viewer'
              AND (p.user_id::text = v_rules->>'backup' OR p.account_role = 'owner')
            ORDER BY (p.user_id::text IS DISTINCT FROM v_rules->>'backup') LIMIT 1;
          END IF;
          IF v_to IS NULL OR v_to = ANY (w.tried) THEN
            -- Nobody left to ask. It stays; "Needs you" goes on reminding.
            DELETE FROM lead_watch WHERE contact_id = w.contact_id;
          ELSE
            PERFORM move_lead(w.contact_id, v_to, 'late', round(v_mins)::text);
            IF cardinality(w.tried) <= (v_rules->>'tries')::int THEN
              INSERT INTO lead_watch (contact_id, account_id, user_id, tried)
              VALUES (w.contact_id, a.account_id, v_to, w.tried || v_to);
            END IF;
          END IF;
        END IF;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'lead sharing failed for account %: %', a.account_id, SQLERRM;
    END;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.run_app_timer()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM remind_due_tasks();

  -- On its own: a fault here must not stop the other jobs. The page shows
  -- when the check last got through.
  BEGIN
    PERFORM check_follow_ups();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'check_follow_ups failed: %', SQLERRM;
  END;

  BEGIN
    PERFORM run_lead_sharing();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'run_lead_sharing failed: %', SQLERRM;
  END;

  IF EXISTS (
       SELECT 1 FROM drip_enrollments e
       JOIN drip_campaigns k ON k.id = e.campaign_id AND k.status = 'on'
       JOIN accounts a ON a.id = e.account_id AND a.disabled_at IS NULL
       WHERE e.status = 'waiting' AND e.claimed_at IS NULL AND e.next_at <= now()
     )
     OR EXISTS (
       SELECT 1 FROM follow_ups f JOIN accounts a ON a.id = f.account_id AND a.disabled_at IS NULL
       WHERE f.status = 'waiting' AND f.send_at <= now()
     ) THEN
    PERFORM call_app('/api/drip/cron');
  END IF;

  IF EXISTS (
       SELECT 1 FROM automation_pending_executions e JOIN accounts a ON a.id = e.account_id
       WHERE a.disabled_at IS NULL
         AND ((e.status IN ('pending', 'awaiting_reply') AND e.run_at <= now())
              OR (e.status = 'running' AND e.claimed_at < now() - INTERVAL '15 minutes'))
     )
     OR EXISTS (
       SELECT 1 FROM automation_events e JOIN accounts a ON a.id = e.account_id
       WHERE a.disabled_at IS NULL AND e.claimed_at IS NULL
     )
     OR EXISTS (
       SELECT 1 FROM automations m JOIN accounts a ON a.id = m.account_id
       WHERE a.disabled_at IS NULL AND m.is_active
         AND m.trigger_type = 'time_based' AND m.next_run_at <= now()
     ) THEN
    PERFORM call_app('/api/automations/cron');
  END IF;

  IF EXISTS (SELECT 1 FROM list_timed_out_flow_runs(now(), 1)) THEN
    PERFORM call_app('/api/flows/cron');
  END IF;

  IF EXISTS (
    SELECT 1 FROM broadcasts b JOIN accounts a ON a.id = b.account_id
    WHERE a.disabled_at IS NULL AND b.server_delivery
      AND ((b.status = 'scheduled' AND b.scheduled_at <= now())
           OR (b.status = 'sending'
               AND (b.delivery_lease_until IS NULL OR b.delivery_lease_until < now())))
  ) THEN
    PERFORM call_app('/api/broadcasts/cron');
  END IF;
END;
$$;

-- Chats that wait for a person and have none.
CREATE OR REPLACE FUNCTION public.leads_without_person(p_account_id UUID)
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT c.id FROM contacts c JOIN conversations v ON v.contact_id = c.id
  LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
  WHERE c.account_id = p_account_id AND c.deleted_at IS NULL AND c.owner_id IS NULL
    AND coalesce(g.kind, 'open') <> 'closed'
    AND v.status <> 'closed' AND v.assigned_agent_id IS NULL
    AND (v.ai_autoreply_disabled OR NOT ai_answers_for(p_account_id));
$$;

-- "Share between agents". Now, whatever the hour: someone pressed a button.
CREATE OR REPLACE FUNCTION public.share_free_leads()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID := my_admin_account();
  v_rules   JSONB := lead_rules(my_admin_account()) || '{"night":"now"}';
  v_id      UUID;
  v_count   INTEGER := 0;
BEGIN
  FOR v_id IN SELECT * FROM leads_without_person(v_account) LIMIT 500 LOOP
    PERFORM move_lead(v_id, (lead_pick(v_account, v_rules, v_id, now())->>'user')::uuid, 'shared', NULL, auth.uid());
    v_count := v_count + 1;
  END LOOP;
  IF v_count > 0 THEN
    PERFORM log_team(v_account, auth.uid(), 'Leads', 'shared_free', jsonb_build_object('count', v_count));
  END IF;
  RETURN v_count;
END;
$$;

-- ------------------------------------------------------------
-- 4. The page
-- ------------------------------------------------------------

-- Everyone in the account; what only admins see is NULL for others.
CREATE OR REPLACE FUNCTION public.team_overview()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_admin   BOOLEAN;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  v_admin := is_account_member(v_account, 'admin');
  RETURN jsonb_build_object(
    'free', CASE WHEN v_admin THEN (SELECT count(*) FROM leads_without_person(v_account)) END,
    'members', (SELECT jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'full_name', coalesce(p.full_name, ''), 'avatar_url', p.avatar_url,
      'email', CASE WHEN v_admin THEN p.email END, 'role', p.account_role, 'joined_at', p.created_at,
      'blocked_at', p.blocked_at, 'permissions', p.permissions,
      'leads', CASE WHEN v_admin THEN (
        SELECT count(*) FROM contacts c LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
        WHERE c.account_id = v_account AND c.owner_id = p.user_id AND c.deleted_at IS NULL
          AND coalesce(g.kind, 'open') <> 'closed') END,
      'chats', CASE WHEN v_admin THEN (
        SELECT count(*) FROM conversations v WHERE v.account_id = v_account
          AND v.assigned_agent_id = p.user_id AND v.status <> 'closed' AND v.trashed_at IS NULL) END,
      'tasks', CASE WHEN v_admin THEN (
        SELECT count(*) FROM tasks t WHERE t.account_id = v_account
          AND t.assigned_to = p.user_id AND t.completed_at IS NULL) END,
      'keys', CASE WHEN v_admin THEN (
        SELECT count(*) FROM api_keys k WHERE k.account_id = v_account
          AND k.created_by = p.user_id AND k.revoked_at IS NULL) END
      ) ORDER BY p.blocked_at IS NOT NULL, p.created_at) FROM profiles p WHERE p.account_id = v_account));
END;
$$;

-- The last 30 days of everyone who answers, so one person can be held
-- against the team. reply: median minutes to answer.
CREATE OR REPLACE FUNCTION public.team_report()
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH acc AS (SELECT my_admin_account() AS id),
  chat AS (
    SELECT m.conversation_id, m.sender_type, m.sender_id, m.created_at,
           -- The last answer before this message, by anyone or anything.
           max(m.created_at) FILTER (WHERE m.sender_type <> 'customer' AND m.status <> 'failed')
             OVER (PARTITION BY m.conversation_id ORDER BY m.created_at, m.id
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS answered
    FROM messages m JOIN conversations v ON v.id = m.conversation_id
    WHERE v.account_id = (SELECT id FROM acc) AND m.created_at >= now() - INTERVAL '31 days'
  ), replies AS (
    SELECT r.sender_id, extract(epoch FROM r.created_at - q.asked) / 60 AS mins
    FROM chat r CROSS JOIN LATERAL (
      SELECT min(c.created_at) AS asked FROM chat c
      WHERE c.conversation_id = r.conversation_id AND c.sender_type = 'customer'
        AND c.created_at < r.created_at AND c.created_at > coalesce(r.answered, '-infinity')) q
    WHERE r.sender_type = 'agent' AND r.sender_id IS NOT NULL
      AND r.created_at >= now() - INTERVAL '30 days' AND q.asked IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'reply', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY mins)::numeric, 1) FROM replies WHERE sender_id = p.user_id),
    'late', (SELECT count(*) FROM tasks t WHERE t.assigned_to = p.user_id AND t.account_id = p.account_id
               AND t.completed_at IS NULL AND t.due_at < now()),
    'calls', (SELECT count(*) FROM contact_calls k WHERE k.user_id = p.user_id AND k.account_id = p.account_id
                AND k.created_at >= now() - INTERVAL '30 days'),
    'won', (SELECT count(*) FROM deals d WHERE d.assigned_to = p.id AND d.account_id = p.account_id
              AND d.status = 'won' AND d.closed_at >= now() - INTERVAL '30 days'),
    'passed', (SELECT count(*) FROM lead_handlers h WHERE h.account_id = p.account_id AND h.given_by = p.user_id
                 AND h.how = 'transfer' AND h.started_at >= now() - INTERVAL '30 days'),
    'received', (SELECT count(*) FROM lead_handlers h WHERE h.account_id = p.account_id AND h.user_id = p.user_id
                   AND h.how IN ('transfer', 'given', 'handover') AND h.started_at >= now() - INTERVAL '30 days')
  )), '[]')
  FROM profiles p WHERE p.account_id = (SELECT id FROM acc) AND p.account_role <> 'viewer';
$$;

-- ------------------------------------------------------------
-- Invites for one email, with what the person may do
-- ------------------------------------------------------------
ALTER TABLE account_invitations
  ADD COLUMN IF NOT EXISTS email TEXT CHECK (email IS NULL OR (email = lower(email) AND email LIKE '%_@_%')),
  ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.check_invitation()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT permissions_ok(NEW.permissions) THEN
    RAISE EXCEPTION 'unknown permission' USING ERRCODE = '22023';
  END IF;
  IF auth.uid() IS NOT NULL AND NEW.role = 'admin' AND NOT is_account_member(NEW.account_id, 'owner') THEN
    RAISE EXCEPTION 'Only the owner can add or change an admin' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM log_team(NEW.account_id, coalesce(auth.uid(), NEW.created_by_user_id), 'Team', 'invited',
      jsonb_build_object('email', NEW.email, 'role', NEW.role));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS check_invitation ON account_invitations;
CREATE TRIGGER check_invitation
  BEFORE INSERT OR UPDATE OF role, permissions, email ON account_invitations
  FOR EACH ROW EXECUTE FUNCTION public.check_invitation();

CREATE OR REPLACE FUNCTION public.peek_invitation(
  p_token_hash TEXT
) RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_account_name TEXT;
BEGIN
  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'reason', 'used');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RETURN json_build_object('ok', false, 'reason', 'expired');
  END IF;

  SELECT name INTO v_account_name
  FROM accounts
  WHERE id = v_inv.account_id;

  RETURN json_build_object(
    'ok', true,
    'account_name', v_account_name,
    'role', v_inv.role,
    'email', v_inv.email,
    'expires_at', v_inv.expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  IF v_inv.email IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.users WHERE id = v_caller_id AND lower(email) = v_inv.email
  ) THEN
    RAISE EXCEPTION 'This invite is for %', v_inv.email USING ERRCODE = '23505';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM drip_campaigns WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role,
      permissions = v_inv.permissions
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;
  PERFORM log_team(v_inv.account_id, v_caller_id, 'Team', 'joined', jsonb_build_object('role', v_inv.role));

  RETURN v_inv.account_id;
END;
$$;

-- ------------------------------------------------------------
-- Who may call what
-- ------------------------------------------------------------
DO $$
DECLARE
  f TEXT;
BEGIN
  -- Called by the app for a signed-in person.
  FOREACH f IN ARRAY ARRAY[
    'member_can(text)', 'transfer_leads(uuid[], uuid, text)', 'decide_transfer(uuid, boolean)',
    'can_pass_lead(uuid)', 'chat_change_ok(conversations, uuid)', 'lead_history(uuid)',
    'hand_over_member(uuid, uuid)', 'set_member_permissions(uuid, jsonb)',
    'block_member(uuid, boolean, uuid, boolean)', 'unblock_member(uuid)', 'managed_member(uuid)',
    'try_lead_rules(jsonb, boolean, uuid[], text)', 'share_free_leads()', 'team_overview()', 'team_report()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
  -- Called by the server or by other functions only.
  FOREACH f IN ARRAY ARRAY[
    'member_name(uuid)', 'log_team(uuid, uuid, text, text, jsonb)', 'log_profile_change()', 'log_api_key_change()',
    'blocked_members_change_nothing()', 'require_permission()', 'track_lead_handler()', 'chat_gives_lead()',
    'lead_alert(uuid, uuid, text, text, text, uuid)', 'move_lead(uuid, uuid, text, text, uuid, boolean)',
    'lead_handler(uuid)', 'lead_rules(uuid)', 'lead_person(jsonb, uuid, text)', 'lead_open(jsonb, text, timestamptz)',
    'lead_minutes(jsonb, timestamptz, timestamptz)', 'lead_matches(uuid, text, text)',
    'lead_pick(uuid, jsonb, uuid, timestamptz, uuid[], uuid[], text)', 'ai_takes_first(uuid)',
    'share_lead(uuid, boolean)', 'share_on_message()', 'hand_over_lead(uuid, uuid, uuid)', 'run_lead_sharing()',
    'leads_without_person(uuid)', 'check_invitation()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
