-- Lead owner, an optional "agents see only their own leads", and a Trash
-- that keeps deleted contacts for 30 days.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS owner_id   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_account_owner ON contacts (account_id, owner_id);
CREATE INDEX IF NOT EXISTS idx_contacts_trash ON contacts (deleted_at) WHERE deleted_at IS NOT NULL;

-- Copy of contacts.deleted_at, so the inbox needs no lookup per chat.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS trashed_at TIMESTAMPTZ;

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS agents_see_own_leads BOOLEAN NOT NULL DEFAULT FALSE;

-- ------------------------------------------------------------
-- Who sees what
-- ------------------------------------------------------------

-- TRUE when the caller is an agent or viewer of an account that shows
-- them only their own leads. Policies call it as (SELECT ...), so it runs
-- once per query.
CREATE OR REPLACE FUNCTION public.sees_only_own_leads()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid()
      AND a.agents_see_own_leads
      AND p.account_role IN ('agent', 'viewer')
  );
$$;

-- Own lead: I am its owner, its chat is assigned to me, or I have an open
-- task for it. Security
-- definer, because the contacts and conversations policies would
-- otherwise ask each other forever.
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
                   AND t.completed_at IS NULL);
$$;

ALTER FUNCTION public.sees_only_own_leads() OWNER TO postgres;
ALTER FUNCTION public.is_my_lead(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sees_only_own_leads() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_my_lead(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sees_only_own_leads() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_my_lead(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS contacts_select ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (
  deleted_at IS NULL
  AND is_account_member(account_id)
  AND (NOT (SELECT sees_only_own_leads()) OR owner_id = auth.uid() OR is_my_lead(id))
);
DROP POLICY IF EXISTS contacts_update ON contacts;
CREATE POLICY contacts_update ON contacts FOR UPDATE USING (
  deleted_at IS NULL
  AND is_account_member(account_id, 'agent')
  AND (NOT (SELECT sees_only_own_leads()) OR owner_id = auth.uid() OR is_my_lead(id))
) WITH CHECK (is_account_member(account_id, 'agent'));
-- Contacts leave through the Trash functions below.
DROP POLICY IF EXISTS contacts_delete ON contacts;

DROP POLICY IF EXISTS conversations_select ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT USING (
  trashed_at IS NULL
  AND is_account_member(account_id)
  AND (NOT (SELECT sees_only_own_leads()) OR assigned_agent_id = auth.uid() OR is_my_lead(contact_id))
);
DROP POLICY IF EXISTS conversations_update ON conversations;
CREATE POLICY conversations_update ON conversations FOR UPDATE USING (
  trashed_at IS NULL
  AND is_account_member(account_id, 'agent')
  AND (NOT (SELECT sees_only_own_leads()) OR assigned_agent_id = auth.uid() OR is_my_lead(contact_id))
) WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS conversations_delete ON conversations;
CREATE POLICY conversations_delete ON conversations FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Tables that carry a contact follow its visibility. The inner lookup
-- runs under the caller's row security.
DROP POLICY IF EXISTS contact_notes_select ON contact_notes;
CREATE POLICY contact_notes_select ON contact_notes FOR SELECT USING (
  is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);
DROP POLICY IF EXISTS contact_notes_update ON contact_notes;
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE USING (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);
DROP POLICY IF EXISTS contact_notes_delete ON contact_notes;
CREATE POLICY contact_notes_delete ON contact_notes FOR DELETE USING (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);

-- Deals: also mine when the deal itself is assigned to me.
CREATE OR REPLACE FUNCTION public.is_my_deal(p_assigned_to UUID, p_contact_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM profiles p WHERE p.id = p_assigned_to AND p.user_id = auth.uid())
      OR is_my_lead(p_contact_id);
$$;
ALTER FUNCTION public.is_my_deal(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_my_deal(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_my_deal(UUID, UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS deals_select ON deals;
CREATE POLICY deals_select ON deals FOR SELECT USING (
  is_account_member(account_id)
  AND (NOT (SELECT sees_only_own_leads()) OR is_my_deal(assigned_to, contact_id))
);
DROP POLICY IF EXISTS deals_update ON deals;
CREATE POLICY deals_update ON deals FOR UPDATE USING (
  is_account_member(account_id, 'agent')
  AND (NOT (SELECT sees_only_own_leads()) OR is_my_deal(assigned_to, contact_id))
) WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS deals_delete ON deals;
CREATE POLICY deals_delete ON deals FOR DELETE USING (
  is_account_member(account_id, 'agent')
  AND (NOT (SELECT sees_only_own_leads()) OR is_my_deal(assigned_to, contact_id))
);

-- ------------------------------------------------------------
-- Rules on the contact row
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contacts_owner_and_trash_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user = 'authenticated' THEN
      NEW.deleted_at := NULL;
      NEW.deleted_by := NULL;
      -- Otherwise the person could not see the contact they just added.
      IF NEW.owner_id IS NULL AND sees_only_own_leads() THEN
        NEW.owner_id := auth.uid();
      END IF;
    END IF;
  ELSIF current_user = 'authenticated'
     AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
          OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
          OR NEW.owner_id IS DISTINCT FROM OLD.owner_id) THEN
    RAISE EXCEPTION 'owner and Trash are changed through their own functions'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.owner_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id)
     AND NOT EXISTS (
       SELECT 1 FROM profiles WHERE user_id = NEW.owner_id AND account_id = NEW.account_id
     ) THEN
    RAISE EXCEPTION 'the owner must be a member of this account' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.contacts_owner_and_trash_rules() OWNER TO postgres;
DROP TRIGGER IF EXISTS contacts_owner_and_trash_rules ON contacts;
CREATE TRIGGER contacts_owner_and_trash_rules
  BEFORE INSERT OR UPDATE OF owner_id, deleted_at, deleted_by ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.contacts_owner_and_trash_rules();

CREATE OR REPLACE FUNCTION public.contacts_mirror_trash()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    UPDATE conversations SET trashed_at = NEW.deleted_at WHERE contact_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.contacts_mirror_trash() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.contacts_mirror_trash() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS contacts_mirror_trash ON contacts;
CREATE TRIGGER contacts_mirror_trash
  AFTER UPDATE OF deleted_at ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.contacts_mirror_trash();

-- ------------------------------------------------------------
-- Owner
-- ------------------------------------------------------------

-- An assigned chat silences the AI agent, so a lead's chat goes straight
-- to its owner only where the agent is not answering. Where it is, the
-- owner gets the chat at handover.
CREATE OR REPLACE FUNCTION public.ai_answers_for(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM ai_configs
    WHERE account_id = p_account_id AND is_active AND auto_reply_enabled
  );
$$;
ALTER FUNCTION public.ai_answers_for(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ai_answers_for(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_answers_for(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.assign_new_chat_to_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_agent_id IS NULL AND NOT ai_answers_for(NEW.account_id) THEN
    SELECT c.owner_id INTO NEW.assigned_agent_id
    FROM contacts c
    JOIN profiles p ON p.user_id = c.owner_id AND p.account_id = c.account_id
    WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.assign_new_chat_to_owner() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assign_new_chat_to_owner() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS assign_new_chat_to_owner ON conversations;
CREATE TRIGGER assign_new_chat_to_owner
  BEFORE INSERT ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.assign_new_chat_to_owner();

-- Give contacts to a member (NULL = nobody). Their open chats move along,
-- unless someone else is already on the chat or the AI agent is.
CREATE OR REPLACE FUNCTION public.set_contact_owner(p_contact_ids UUID[], p_owner_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_ids     UUID[];
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account, 'agent') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_contact_ids), 0) > 1000 THEN
    RAISE EXCEPTION 'too many contacts at once' USING ERRCODE = '22023';
  END IF;
  IF p_owner_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = p_owner_id AND account_id = v_account AND account_role <> 'viewer'
  ) THEN
    RAISE EXCEPTION 'the owner must be a member who can answer chats' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(c.id) INTO v_ids
  FROM contacts c
  WHERE c.id = ANY (p_contact_ids)
    AND c.account_id = v_account
    AND c.deleted_at IS NULL
    AND (NOT sees_only_own_leads() OR is_my_lead(c.id));
  IF v_ids IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE conversations v
  SET assigned_agent_id = p_owner_id
  FROM contacts c
  WHERE c.id = v.contact_id
    AND v.contact_id = ANY (v_ids)
    AND v.status <> 'closed'
    AND v.assigned_agent_id IS DISTINCT FROM p_owner_id
    AND (
      (v.assigned_agent_id IS NOT NULL AND v.assigned_agent_id = c.owner_id)
      OR (v.assigned_agent_id IS NULL
          AND (v.ai_autoreply_disabled OR NOT ai_answers_for(v_account)))
    );

  UPDATE contacts SET owner_id = p_owner_id, updated_at = now()
  WHERE id = ANY (v_ids) AND owner_id IS DISTINCT FROM p_owner_id;
  RETURN cardinality(v_ids);
END;
$$;
ALTER FUNCTION public.set_contact_owner(UUID[], UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_contact_owner(UUID[], UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_contact_owner(UUID[], UUID) TO authenticated;

-- Assign a chat by hand. A function, because someone who sees only their
-- own leads may pass a chat on and lose sight of it in the same step.
-- Returns who the chat is with now: NULL when the member has left.
CREATE OR REPLACE FUNCTION public.assign_conversation(p_conversation_id UUID, p_agent_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assigned UUID;
BEGIN
  UPDATE conversations v
  SET assigned_agent_id = p_agent_id
  WHERE v.id = p_conversation_id
    AND v.trashed_at IS NULL
    AND is_account_member(v.account_id, 'agent')
    AND (NOT sees_only_own_leads() OR v.assigned_agent_id = auth.uid() OR is_my_lead(v.contact_id))
  RETURNING v.assigned_agent_id INTO v_assigned;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_assigned;
END;
$$;
ALTER FUNCTION public.assign_conversation(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assign_conversation(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_conversation(UUID, UUID) TO authenticated;

-- The automation step. A lead without an owner gets the member as owner.
CREATE OR REPLACE FUNCTION public.assign_contact_chat(
  p_account_id UUID, p_contact_id UUID, p_agent_id UUID, p_from_assignment BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_from_assignment THEN
    PERFORM set_config('app.assigned_by_assignment', '1', TRUE);
  END IF;
  UPDATE contacts SET owner_id = p_agent_id
  WHERE id = p_contact_id AND account_id = p_account_id AND owner_id IS NULL
    AND EXISTS (
      SELECT 1 FROM profiles
      WHERE user_id = p_agent_id AND account_id = p_account_id AND account_role <> 'viewer'
    );
  UPDATE conversations SET assigned_agent_id = p_agent_id
  WHERE contact_id = p_contact_id AND account_id = p_account_id;
  PERFORM set_config('app.assigned_by_assignment', '', TRUE);
END;
$$;
ALTER FUNCTION public.assign_contact_chat(UUID, UUID, UUID, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assign_contact_chat(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_contact_chat(UUID, UUID, UUID, BOOLEAN) TO service_role;

-- A member who leaves lets go of their leads; their open tasks go to the
-- account owner, so nothing is forgotten.
CREATE OR REPLACE FUNCTION public.release_member_leads()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    UPDATE contacts SET owner_id = NULL
    WHERE account_id = OLD.account_id AND owner_id = OLD.user_id;
    UPDATE tasks t SET assigned_to = a.owner_user_id
    FROM accounts a
    WHERE a.id = OLD.account_id AND t.account_id = a.id
      AND t.assigned_to = OLD.user_id AND t.completed_at IS NULL
      AND a.owner_user_id <> OLD.user_id;
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.release_member_leads() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.release_member_leads() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS release_member_leads ON profiles;
CREATE TRIGGER release_member_leads
  AFTER UPDATE OF account_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.release_member_leads();

-- ------------------------------------------------------------
-- Trash (owner and admin)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_admin_account()
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account, 'admin') THEN
    RAISE EXCEPTION 'only an owner or admin can do this' USING ERRCODE = '42501';
  END IF;
  RETURN v_account;
END;
$$;
ALTER FUNCTION public.my_admin_account() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.my_admin_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_admin_account() TO authenticated;

CREATE OR REPLACE FUNCTION public.trash_contacts(p_contact_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE contacts SET deleted_at = now(), deleted_by = auth.uid()
  WHERE account_id = my_admin_account() AND id = ANY (p_contact_ids) AND deleted_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_contacts(p_contact_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE contacts SET deleted_at = NULL, deleted_by = NULL
  WHERE account_id = my_admin_account() AND id = ANY (p_contact_ids) AND deleted_at IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_contacts(p_contact_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  DELETE FROM contacts
  WHERE account_id = my_admin_account() AND id = ANY (p_contact_ids) AND deleted_at IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_trashed_contacts(p_limit INTEGER, p_offset INTEGER)
RETURNS TABLE (id UUID, name TEXT, phone TEXT, deleted_at TIMESTAMPTZ, deleted_by_name TEXT, total_count BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.name, c.phone, c.deleted_at, p.full_name, count(*) OVER ()
  FROM contacts c
  LEFT JOIN profiles p ON p.user_id = c.deleted_by AND p.account_id = c.account_id
  WHERE c.account_id = my_admin_account() AND c.deleted_at IS NOT NULL
  ORDER BY c.deleted_at DESC, c.id
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0);
$$;

-- Adding or importing a number that sits in the Trash brings it back; the
-- number stays unique in the account, so there can be no second contact.
CREATE OR REPLACE FUNCTION public.restore_contacts_by_phone(p_phones TEXT[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_count   INTEGER;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account, 'agent') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE contacts
  SET deleted_at = NULL, deleted_by = NULL,
      owner_id = CASE WHEN sees_only_own_leads() THEN auth.uid() ELSE owner_id END
  WHERE account_id = v_account AND deleted_at IS NOT NULL AND phone_normalized = ANY (p_phones);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'trash_contacts(uuid[])', 'restore_contacts(uuid[])', 'purge_contacts(uuid[])',
    'list_trashed_contacts(integer, integer)', 'restore_contacts_by_phone(text[])'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- Contacts list: filter by owner and by opt-out
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts(
  p_tag_ids UUID[],
  p_search TEXT,
  p_phone_pattern TEXT,
  p_lead_stage_ids UUID[],
  p_from_ad BOOLEAN,
  p_meta_status TEXT,
  p_stage_kind TEXT,
  p_limit INT,
  p_offset INT,
  p_owner_id UUID DEFAULT NULL,
  p_opted_out BOOLEAN DEFAULT NULL
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT c.id, c.created_at
    FROM contacts c
    WHERE (
        p_tag_ids IS NULL OR cardinality(p_tag_ids) = 0
        OR EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ANY (p_tag_ids))
      )
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
      AND (p_phone_pattern IS NULL OR c.phone_normalized LIKE p_phone_pattern)
      AND (
        p_lead_stage_ids IS NULL OR cardinality(p_lead_stage_ids) = 0
        OR c.lead_stage_id = ANY (p_lead_stage_ids)
      )
      AND (
        p_stage_kind IS NULL
        OR (p_stage_kind IN ('open', 'closed')
            AND EXISTS (
              SELECT 1 FROM lead_stages s
              WHERE s.id = c.lead_stage_id AND s.kind = p_stage_kind
            ))
      )
      -- The all-zero id stands for "no owner".
      AND (p_owner_id IS NULL OR c.owner_id = p_owner_id
           OR (p_owner_id = '00000000-0000-0000-0000-000000000000' AND c.owner_id IS NULL))
      AND (p_opted_out IS NULL OR (c.opted_out_at IS NOT NULL) = p_opted_out)
      AND (p_from_ad IS NULL OR (c.ctwa_clid IS NOT NULL) = p_from_ad)
      AND (
        p_meta_status IS NULL
        OR (p_meta_status IN ('sent', 'failed', 'pending') AND c.capi_last_status = p_meta_status)
        OR (p_meta_status = 'not_sent' AND c.ctwa_clid IS NOT NULL
            AND (c.capi_last_status IS NULL OR c.capi_last_status = 'skipped_no_clid'))
      )
  ),
  page AS (
    SELECT id, count(*) OVER () AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT, UUID, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT, UUID, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT, UUID, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT, UUID, BOOLEAN) TO authenticated;

-- ------------------------------------------------------------
-- Dashboard: the lists of waiting and failed chats follow the same rules
-- (otherwise as in 068)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_overview(
  p_days INTEGER,
  p_tz TEXT DEFAULT 'UTC'
) RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz TEXT := 'UTC';
  v_now TIMESTAMPTZ := now();
  v_start TIMESTAMPTZ;
  v_prev_start TIMESTAMPTZ;
  v_prev_end TIMESTAMPTZ;
  v_unit TEXT;
  v_step INTERVAL;
  v_target INTEGER;
  v_own BOOLEAN := sees_only_own_leads();
  v_attention JSONB;
  v_replies JSONB;
  v_volume JSONB;
  v_kpis JSONB;
  v_pipeline JSONB;
  v_campaigns JSONB;
  v_setup JSONB;
BEGIN
  SELECT p.account_id INTO v_account
  FROM profiles p
  WHERE p.user_id = auth.uid();

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;

  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;

  IF p_tz IS NOT NULL THEN
    BEGIN
      PERFORM v_now AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;

  v_start := (date_trunc('day', v_now AT TIME ZONE v_tz) - make_interval(days => p_days - 1)) AT TIME ZONE v_tz;
  v_prev_start := v_start - make_interval(days => p_days);
  v_prev_end := v_now - make_interval(days => p_days);
  v_unit := CASE WHEN p_days = 1 THEN 'hour' ELSE 'day' END;
  v_step := CASE WHEN p_days = 1 THEN interval '1 hour' ELSE interval '1 day' END;

  SELECT a.reply_target_minutes INTO v_target FROM accounts a WHERE a.id = v_account;
  v_target := COALESCE(v_target, 5);

  WITH awaiting AS (
    SELECT
      c.id,
      c.contact_id,
      c.assigned_agent_id,
      c.last_message_text,
      c.last_inbound_at,
      (c.ai_autoreply_disabled AND c.ai_handoff_summary IS NOT NULL) AS handed_off,
      COALESCE((
        SELECT min(m.created_at)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sender_type = 'customer'
          AND m.created_at > COALESCE(c.last_reply_at, '-infinity'::timestamptz)
      ), c.last_inbound_at) AS waiting_since
    FROM conversations c
    WHERE c.account_id = v_account
      AND c.status <> 'closed'
      AND c.last_inbound_at IS NOT NULL
      AND c.trashed_at IS NULL
      AND (NOT v_own OR c.assigned_agent_id = auth.uid() OR is_my_lead(c.contact_id))
      AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
  ),
  failed AS (
    SELECT m.id, m.conversation_id, m.content_text, m.error_code, m.error_title, m.created_at,
           ct.name AS contact_name, ct.phone AS contact_phone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.account_id = v_account
      AND m.sender_type <> 'customer'
      AND m.status = 'failed'
      AND c.trashed_at IS NULL
      AND (NOT v_own OR c.assigned_agent_id = auth.uid() OR is_my_lead(c.contact_id))
      AND m.created_at >= v_now - interval '24 hours'
  )
  SELECT jsonb_build_object(
    'waiting', (SELECT count(*) FROM awaiting),
    'oldestWaitingSince', (SELECT min(waiting_since) FROM awaiting),
    'waitingOverTarget', (SELECT count(*) FROM awaiting WHERE waiting_since < v_now - make_interval(mins => v_target)),
    'unassigned', (
      SELECT count(*) FROM conversations c
      WHERE c.account_id = v_account AND c.status = 'open' AND c.assigned_agent_id IS NULL
        AND c.trashed_at IS NULL
        AND (NOT v_own OR c.assigned_agent_id = auth.uid() OR is_my_lead(c.contact_id))
    ),
    'windowsClosing', (
      SELECT count(*) FROM awaiting
      WHERE last_inbound_at > v_now - interval '24 hours'
        AND last_inbound_at <= v_now - interval '22 hours'
    ),
    'failed', (SELECT count(*) FROM failed),
    'failedMessages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'conversationId', f.conversation_id,
        'contactName', f.contact_name,
        'contactPhone', f.contact_phone,
        'preview', left(f.content_text, 120),
        'errorCode', f.error_code,
        'errorTitle', f.error_title,
        'at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM (SELECT * FROM failed ORDER BY created_at DESC LIMIT 10) f
    ), '[]'::jsonb),
    'queue', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'conversationId', q.id,
        'contactName', ct.name,
        'contactPhone', ct.phone,
        'avatarUrl', ct.avatar_url,
        'preview', left(q.last_message_text, 120),
        'waitingSince', q.waiting_since,
        'windowClosesAt', q.last_inbound_at + interval '24 hours',
        'assignedAgentId', q.assigned_agent_id,
        'handedOff', COALESCE(q.handed_off, false)
      ) ORDER BY q.waiting_since)
      FROM (SELECT * FROM awaiting ORDER BY waiting_since LIMIT 6) q
      LEFT JOIN contacts ct ON ct.id = q.contact_id
    ), '[]'::jsonb)
  ) INTO v_attention;

  WITH msgs AS (
    SELECT m.id, m.conversation_id, m.sender_type, m.ai_generated, m.status, m.created_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account
      AND m.created_at >= v_prev_start - interval '1 day'
  ),
  streams AS (
    SELECT
      'human'::text AS kind,
      conversation_id,
      created_at,
      sender_type = 'customer' AS is_customer,
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS prev_customer
    FROM msgs
    WHERE sender_type = 'customer' OR (sender_type = 'agent' AND status <> 'failed')
    UNION ALL
    SELECT
      'ai'::text,
      conversation_id,
      created_at,
      sender_type = 'customer',
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id)
    FROM msgs
    WHERE sender_type = 'customer' OR (ai_generated AND status <> 'failed')
  ),
  turns AS (
    SELECT
      s.kind,
      s.created_at AS asked_at,
      r.sender_id AS reply_agent,
      extract(epoch FROM r.created_at - s.created_at) / 60.0 AS minutes
    FROM streams s
    CROSS JOIN LATERAL (
      SELECT m2.sender_id, m2.created_at
      FROM messages m2
      WHERE m2.conversation_id = s.conversation_id
        AND m2.created_at > s.created_at
        AND m2.status <> 'failed'
        AND CASE WHEN s.kind = 'human' THEN m2.sender_type = 'agent' ELSE m2.ai_generated END
      ORDER BY m2.created_at, m2.id
      LIMIT 1
    ) r
    WHERE s.is_customer
      AND s.prev_customer IS NOT TRUE
      AND s.created_at >= v_prev_start
  ),
  members AS (
    SELECT p.user_id, p.full_name, p.avatar_url, p.account_role
    FROM profiles p
    WHERE p.account_id = v_account
  )
  SELECT jsonb_build_object(
    'medianHuman', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_start
    ),
    'medianHumanPrevious', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_prev_start AND asked_at < v_prev_end
    ),
    'team', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'userId', mb.user_id,
        'name', mb.full_name,
        'avatarUrl', mb.avatar_url,
        'role', mb.account_role,
        'presence', mp.status,
        'lastSeenAt', mp.last_seen_at,
        'open', (
          SELECT count(*) FROM conversations c
          WHERE c.account_id = v_account AND c.status <> 'closed' AND c.assigned_agent_id = mb.user_id
        ),
        'replies', (
          SELECT count(*) FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        ),
        'medianMinutes', (
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
          FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        )
      ) ORDER BY mb.full_name NULLS LAST)
      FROM members mb
      LEFT JOIN member_presence mp ON mp.user_id = mb.user_id AND mp.account_id = v_account
    ), '[]'::jsonb),
    'ai', jsonb_build_object(
      'replies', (
        SELECT count(*)
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE c.account_id = v_account AND m.ai_generated AND m.created_at >= v_start
      ),
      'medianMinutes', (
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
        FROM turns WHERE kind = 'ai' AND asked_at >= v_start
      )
    )
  ) INTO v_replies;

  WITH buckets AS (
    SELECT b
    FROM generate_series(
      date_trunc(v_unit, v_start AT TIME ZONE v_tz),
      date_trunc(v_unit, v_now AT TIME ZONE v_tz),
      v_step
    ) AS b
  ),
  period_msgs AS (
    SELECT m.sender_type, m.created_at AT TIME ZONE v_tz AS local_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account
      AND m.created_at >= v_start
  ),
  msg_counts AS (
    SELECT date_trunc(v_unit, local_at) AS b,
           count(*) FILTER (WHERE sender_type = 'customer') AS incoming,
           count(*) FILTER (WHERE sender_type <> 'customer') AS outgoing
    FROM period_msgs
    GROUP BY 1
  ),
  conv_counts AS (
    SELECT date_trunc(v_unit, created_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND created_at >= v_start
    GROUP BY 1
  ),
  resolved_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND status = 'closed' AND closed_at >= v_start
    GROUP BY 1
  ),
  won_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM deals
    WHERE account_id = v_account AND status = 'won' AND closed_at >= v_start
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        't', to_char(bk.b, 'YYYY-MM-DD"T"HH24:MI'),
        'incoming', COALESCE(mc.incoming, 0),
        'outgoing', COALESCE(mc.outgoing, 0),
        'newConversations', COALESCE(cc.n, 0),
        'resolved', COALESCE(rc.n, 0),
        'dealsWon', COALESCE(wc.n, 0)
      ) ORDER BY bk.b)
      FROM buckets bk
      LEFT JOIN msg_counts mc ON mc.b = bk.b
      LEFT JOIN conv_counts cc ON cc.b = bk.b
      LEFT JOIN resolved_counts rc ON rc.b = bk.b
      LEFT JOIN won_counts wc ON wc.b = bk.b
    ), '[]'::jsonb),
    'hourly', (
      SELECT jsonb_agg(COALESCE(h.n, 0) ORDER BY hr.hour)
      FROM generate_series(0, 23) AS hr(hour)
      LEFT JOIN (
        SELECT extract(hour FROM local_at)::int AS hour, count(*) AS n
        FROM period_msgs
        WHERE sender_type = 'customer'
        GROUP BY 1
      ) h ON h.hour = hr.hour
    )
  ) INTO v_volume;

  SELECT jsonb_build_object(
    'newConversations', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND created_at >= v_start
    ),
    'newConversationsPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND created_at >= v_prev_start AND created_at < v_prev_end
    ),
    'resolved', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND status = 'closed' AND closed_at >= v_start
    ),
    'resolvedPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND status = 'closed' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWon', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND status = 'won' AND closed_at >= v_start
    ),
    'dealsWonPrevious', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWonValue', (
      SELECT COALESCE(sum(value), 0) FROM deals
      WHERE account_id = v_account AND status = 'won' AND closed_at >= v_start
    ),
    'broadcastDelivered', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastRead', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastDeliveredPrevious', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    ),
    'broadcastReadPrevious', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    )
  ) INTO v_kpis;

  SELECT jsonb_build_object(
    'pipelines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name) ORDER BY pl.created_at, pl.id)
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'pipelineId', s.pipeline_id,
        'name', s.name,
        'color', s.color,
        'dealCount', (SELECT count(*) FROM deals d WHERE d.account_id = v_account AND d.stage_id = s.id AND d.status = 'open'),
        'totalValue', (SELECT COALESCE(sum(d.value), 0) FROM deals d WHERE d.account_id = v_account AND d.stage_id = s.id AND d.status = 'open')
      ) ORDER BY s.position, s.created_at)
      FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stats', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pipelineId', pl.id,
        'won', (
          SELECT count(*) FROM deals d
          WHERE d.account_id = v_account AND d.pipeline_id = pl.id AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'lost', (
          SELECT count(*) FROM deals d
          WHERE d.account_id = v_account AND d.pipeline_id = pl.id AND d.status = 'lost' AND d.closed_at >= v_start
        ),
        'avgDaysToWin', (
          SELECT avg(extract(epoch FROM d.closed_at - d.created_at) / 86400.0) FROM deals d
          WHERE d.account_id = v_account AND d.pipeline_id = pl.id AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'idleDeals', (
          SELECT count(*) FROM deals d
          WHERE d.account_id = v_account AND d.pipeline_id = pl.id AND d.status = 'open' AND d.updated_at < v_now - interval '7 days'
        )
      ))
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb)
  ) INTO v_pipeline;

  SELECT jsonb_build_object(
    'latestBroadcast', (
      SELECT jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'status', b.status,
        'at', COALESCE(b.scheduled_at, b.created_at),
        'recipients', b.total_recipients,
        'delivered', b.delivered_count,
        'read', b.read_count,
        'replied', b.replied_count,
        'failed', b.failed_count
      )
      FROM broadcasts b
      WHERE b.account_id = v_account AND b.status IN ('sending', 'sent', 'failed')
      ORDER BY COALESCE(b.scheduled_at, b.created_at) DESC
      LIMIT 1
    ),
    'automationRuns', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start
    ),
    'automationFailed', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start AND status = 'failed'
    ),
    'flowFailed', (
      SELECT count(*) FROM flow_runs
      WHERE account_id = v_account AND status = 'failed' AND ended_at >= v_start
    ),
    'topFailingFlow', (
      SELECT jsonb_build_object('id', f.id, 'name', f.name, 'failed', count(*))
      FROM flow_runs r
      JOIN flows f ON f.id = r.flow_id
      WHERE r.account_id = v_account AND r.status = 'failed' AND r.ended_at >= v_start
      GROUP BY f.id, f.name
      ORDER BY count(*) DESC, f.name
      LIMIT 1
    ),
    'templatesApproved', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'templatesRejected', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'REJECTED'
    )
  ) INTO v_campaigns;

  SELECT jsonb_build_object(
    'whatsappConnected', EXISTS (
      SELECT 1 FROM whatsapp_config WHERE account_id = v_account AND status = 'connected'
    ),
    'hasContacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = v_account),
    'hasApprovedTemplate', EXISTS (
      SELECT 1 FROM message_templates WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'memberCount', (SELECT count(*) FROM profiles WHERE account_id = v_account),
    'hasConversations', EXISTS (SELECT 1 FROM conversations WHERE account_id = v_account)
  ) INTO v_setup;

  RETURN jsonb_build_object(
    'generatedAt', v_now,
    'timeZone', v_tz,
    'days', p_days,
    'unit', v_unit,
    'periodStart', v_start,
    'previousStart', v_prev_start,
    'previousEnd', v_prev_end,
    'replyTargetMinutes', v_target,
    'attention', v_attention,
    'replies', v_replies,
    'volume', v_volume,
    'kpis', v_kpis,
    'pipeline', v_pipeline,
    'campaigns', v_campaigns,
    'setup', v_setup
  );
END;
$$;

ALTER FUNCTION public.dashboard_overview(INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dashboard_overview(INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_overview(INTEGER, TEXT) TO authenticated;

-- Who may be alerted about a customer message: the member the chat is
-- assigned to; for a chat nobody has, everyone who can see it. Only those
-- with a device and "every message" on.
CREATE OR REPLACE FUNCTION public.people_to_push_message(p_conversation_id UUID)
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.user_id
  FROM conversations v
  JOIN contacts c ON c.id = v.contact_id
  JOIN accounts a ON a.id = v.account_id AND a.disabled_at IS NULL
  JOIN profiles p ON p.account_id = v.account_id
  JOIN push_preferences pref ON pref.user_id = p.user_id AND pref.every_message
  WHERE v.id = p_conversation_id
    AND (
      p.user_id = v.assigned_agent_id
      OR (v.assigned_agent_id IS NULL
          AND (NOT a.agents_see_own_leads
               OR p.account_role IN ('owner', 'admin')
               OR c.owner_id = p.user_id))
    )
    AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.user_id);
$$;
ALTER FUNCTION public.people_to_push_message(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.people_to_push_message(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.people_to_push_message(UUID) TO service_role;
