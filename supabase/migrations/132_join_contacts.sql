-- One person, two contacts: Instagram or Messenger gives no phone number, so
-- somebody who is on WhatsApp already is there twice.
--
-- * join_contacts(): everything of one contact moves to the other. It goes by
--   the foreign keys, so a table added later is covered too.
-- * contact_joins: what was moved, so split_contacts() can put it back.

CREATE TABLE IF NOT EXISTS contact_joins (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id  UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- The contact, and its chat, as they were.
  gone        JSONB NOT NULL,
  gone_chat   JSONB,
  -- The contact that stayed, before.
  kept        JSONB NOT NULL,
  -- [{"t": table, "c": column, "ids": [...]}] and [{"t": table, "row": {...}}],
  -- the second for rows the other contact had already.
  moved       JSONB NOT NULL DEFAULT '[]',
  dropped     JSONB NOT NULL DEFAULT '[]',
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_joins_contact_idx ON contact_joins (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS contact_joins_account_idx ON contact_joins (account_id);
ALTER TABLE contact_joins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contact_joins FROM anon, authenticated;
GRANT SELECT (id, account_id, contact_id, created_at) ON contact_joins TO authenticated;
GRANT ALL ON contact_joins TO service_role;
CREATE POLICY contact_joins_select ON contact_joins FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_joins.contact_id));

-- Moves every row that points at p_from. Returns {"moved": [...], "dropped": [...]}.
CREATE OR REPLACE FUNCTION public.move_rows(p_table REGCLASS, p_from UUID, p_to UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  k         RECORD;
  r         RECORD;
  v_ids     JSONB;
  v_moved   JSONB := '[]';
  v_dropped JSONB := '[]';
BEGIN
  FOR k IN
    SELECT x.conrelid::regclass AS t, a.attname AS c,
      EXISTS (SELECT 1 FROM pg_attribute i WHERE i.attrelid = x.conrelid AND i.attname = 'id' AND NOT i.attisdropped) AS has_id
    FROM pg_constraint x JOIN pg_attribute a ON a.attrelid = x.conrelid AND a.attnum = x.conkey[1]
    WHERE x.contype = 'f' AND x.confrelid = p_table AND x.conrelid <> 'contact_joins'::regclass
    -- Chats before what stands in them.
    ORDER BY (x.conrelid <> 'conversations'::regclass), 1, 2
  LOOP
    v_ids := NULL;
    BEGIN
      IF k.has_id THEN
        EXECUTE format('WITH u AS (UPDATE %s SET %I = $2 WHERE %I = $1 RETURNING id) SELECT jsonb_agg(id) FROM u', k.t, k.c, k.c)
        INTO v_ids USING p_from, p_to;
      ELSE
        EXECUTE format('UPDATE %s SET %I = $2 WHERE %I = $1', k.t, k.c, k.c) USING p_from, p_to;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      -- The other one has some of these: one row after the other.
      v_ids := '[]';
      FOR r IN EXECUTE format('SELECT ctid AS place, to_jsonb(x) AS row FROM %s x WHERE %I = $1', k.t, k.c) USING p_from LOOP
        BEGIN
          EXECUTE format('UPDATE %s SET %I = $1 WHERE ctid = $2', k.t, k.c) USING p_to, r.place;
          v_ids := v_ids || coalesce(jsonb_build_array(r.row->'id'), '[]');
        EXCEPTION WHEN unique_violation THEN
          EXECUTE format('DELETE FROM %s WHERE ctid = $1', k.t) USING r.place;
          v_dropped := v_dropped || jsonb_build_array(jsonb_build_object('t', k.t::text, 'row', r.row));
        END;
      END LOOP;
    END;
    IF jsonb_array_length(coalesce(v_ids, '[]')) > 0 AND k.has_id THEN
      v_moved := v_moved || jsonb_build_array(jsonb_build_object('t', k.t::text, 'c', k.c, 'ids', v_ids));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('moved', v_moved, 'dropped', v_dropped);
END;
$$;
REVOKE ALL ON FUNCTION public.move_rows(REGCLASS, UUID, UUID) FROM PUBLIC, anon, authenticated;

-- A stored row, back into its table. One that is there again stays.
CREATE OR REPLACE FUNCTION public.put_row(p_table REGCLASS, p_row JSONB)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_columns TEXT;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ') INTO v_columns FROM pg_attribute
  WHERE attrelid = p_table AND attnum > 0 AND NOT attisdropped AND attgenerated = '' AND p_row ? attname;
  EXECUTE format('INSERT INTO %s (%s) SELECT %s FROM jsonb_populate_record(NULL::%s, $1) ON CONFLICT DO NOTHING', p_table, v_columns, v_columns, p_table)
  USING p_row;
END;
$$;
REVOKE ALL ON FUNCTION public.put_row(REGCLASS, JSONB) FROM PUBLIC, anon, authenticated;

-- p_gone goes into p_keep, with the chosen name, stage and person.
CREATE OR REPLACE FUNCTION public.join_contacts(p_keep UUID, p_gone UUID, p_name TEXT, p_stage_id UUID, p_owner_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  k      contacts;
  g      contacts;
  kc     conversations;
  gc     conversations;
  v_rows JSONB;
  v_chat JSONB := '{"moved": [], "dropped": []}';
  v_id   UUID;
BEGIN
  IF p_keep = p_gone OR NOT can_work_lead(p_keep) OR NOT can_work_lead(p_gone) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM contacts WHERE id IN (p_keep, p_gone) ORDER BY id FOR UPDATE;
  SELECT * INTO k FROM contacts WHERE id = p_keep AND deleted_at IS NULL;
  SELECT * INTO g FROM contacts WHERE id = p_gone AND deleted_at IS NULL AND account_id = k.account_id;
  IF k.id IS NULL OR g.id IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  -- Two numbers, or two Instagram people: one of them could never be reached again.
  IF (k.phone <> '' AND g.phone <> '') OR (k.instagram_id IS NOT NULL AND g.instagram_id IS NOT NULL)
     OR (k.messenger_id IS NOT NULL AND g.messenger_id IS NOT NULL)
     OR (k.meta_page_id <> g.meta_page_id AND coalesce(k.instagram_id, k.messenger_id) IS NOT NULL) THEN
    RAISE EXCEPTION 'two people' USING ERRCODE = '22023';
  END IF;
  IF p_stage_id IS NOT NULL AND p_stage_id NOT IN (coalesce(k.lead_stage_id, p_stage_id), coalesce(g.lead_stage_id, p_stage_id)) THEN
    RAISE EXCEPTION 'not one of the two' USING ERRCODE = '22023';
  END IF;
  IF p_owner_id IS NOT NULL AND p_owner_id IS DISTINCT FROM k.owner_id AND p_owner_id IS DISTINCT FROM g.owner_id THEN
    RAISE EXCEPTION 'not one of the two' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO kc FROM conversations WHERE contact_id = k.id;
  SELECT * INTO gc FROM conversations WHERE contact_id = g.id;
  -- Only one person can have the lead now.
  UPDATE lead_handlers SET ended_at = now() WHERE contact_id = g.id AND ended_at IS NULL;

  IF kc.id IS NOT NULL AND gc.id IS NOT NULL THEN
    v_chat := move_rows('conversations', gc.id, kc.id);
    UPDATE conversations SET
      channel = CASE WHEN coalesce(gc.last_inbound_at, '-infinity') > coalesce(kc.last_inbound_at, '-infinity') THEN gc.channel ELSE kc.channel END,
      status = CASE WHEN 'open' IN (kc.status, gc.status) THEN 'open' ELSE kc.status END,
      unread_count = coalesce(kc.unread_count, 0) + coalesce(gc.unread_count, 0),
      last_message_text = CASE WHEN coalesce(gc.last_message_at, '-infinity') > coalesce(kc.last_message_at, '-infinity') THEN gc.last_message_text ELSE kc.last_message_text END,
      last_message_at = greatest(kc.last_message_at, gc.last_message_at),
      first_inbound_at = least(kc.first_inbound_at, gc.first_inbound_at),
      last_inbound_at = greatest(kc.last_inbound_at, gc.last_inbound_at),
      last_reply_at = greatest(kc.last_reply_at, gc.last_reply_at),
      last_outbound_at = greatest(kc.last_outbound_at, gc.last_outbound_at),
      last_call_at = greatest(kc.last_call_at, gc.last_call_at),
      trashed_at = NULL
    WHERE id = kc.id;
    DELETE FROM conversations WHERE id = gc.id;
  END IF;
  v_rows := move_rows('contacts', g.id, k.id);
  DELETE FROM contacts WHERE id = g.id;

  UPDATE contacts SET
    name = coalesce(nullif(btrim(p_name), ''), k.name, g.name),
    lead_stage_id = coalesce(p_stage_id, k.lead_stage_id),
    phone = coalesce(nullif(k.phone, ''), g.phone),
    email = coalesce(nullif(k.email, ''), g.email),
    company = coalesce(nullif(k.company, ''), g.company),
    avatar_url = coalesce(k.avatar_url, g.avatar_url),
    wa_user_id = coalesce(k.wa_user_id, g.wa_user_id),
    wa_parent_user_id = coalesce(k.wa_parent_user_id, g.wa_parent_user_id),
    wa_username = coalesce(k.wa_username, g.wa_username),
    instagram_id = coalesce(k.instagram_id, g.instagram_id),
    instagram_username = coalesce(k.instagram_username, g.instagram_username),
    messenger_id = coalesce(k.messenger_id, g.messenger_id),
    meta_page_id = coalesce(k.meta_page_id, g.meta_page_id),
    said_phone = NULL,
    lead_value = coalesce(k.lead_value, g.lead_value),
    follow_up_date = coalesce(k.follow_up_date, g.follow_up_date),
    -- STOP on one channel counts for the person.
    opted_out_at = coalesce(k.opted_out_at, g.opted_out_at),
    opted_out_source = coalesce(k.opted_out_source, g.opted_out_source),
    blocked_at = coalesce(k.blocked_at, g.blocked_at),
    blocked_by = coalesce(k.blocked_by, g.blocked_by),
    -- Where the person first came from.
    lead_source = CASE WHEN g.created_at < k.created_at THEN g.lead_source ELSE k.lead_source END,
    referral_source = coalesce(k.referral_source, g.referral_source),
    referral_received_at = coalesce(k.referral_received_at, g.referral_received_at),
    ctwa_clid = CASE WHEN k.ctwa_clid IS NULL OR g.ctwa_clid_at > k.ctwa_clid_at THEN coalesce(g.ctwa_clid, k.ctwa_clid) ELSE k.ctwa_clid END,
    ctwa_clid_at = CASE WHEN k.ctwa_clid IS NULL OR g.ctwa_clid_at > k.ctwa_clid_at THEN coalesce(g.ctwa_clid_at, k.ctwa_clid_at) ELSE k.ctwa_clid_at END,
    created_at = least(k.created_at, g.created_at),
    next_task_at = (SELECT min(due_at) FROM tasks WHERE contact_id = k.id AND completed_at IS NULL)
  WHERE id = k.id;
  IF p_owner_id IS DISTINCT FROM (SELECT owner_id FROM contacts WHERE id = k.id) THEN
    PERFORM move_lead(k.id, p_owner_id, 'given', NULL, auth.uid(), p_owner_id IS NOT NULL);
  END IF;

  INSERT INTO contact_joins (account_id, contact_id, gone, gone_chat, kept, moved, dropped)
  VALUES (k.account_id, k.id, to_jsonb(g), CASE WHEN gc.id IS NOT NULL THEN to_jsonb(gc) END, to_jsonb(k),
          (v_chat->'moved') || (v_rows->'moved'), (v_chat->'dropped') || (v_rows->'dropped'))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_contacts(UUID, UUID, TEXT, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_contacts(UUID, UUID, TEXT, UUID, UUID) TO authenticated;

-- Two contacts again. What was written after the join stays where it is,
-- except messages that came through the other one's own channel.
CREATE OR REPLACE FUNCTION public.split_contacts(p_join_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  j       contact_joins;
  m       JSONB;
  g       contacts;
  b       contacts;
  v_chat  UUID;
  v_kept  UUID;
BEGIN
  SELECT * INTO j FROM contact_joins WHERE id = p_join_id FOR UPDATE;
  IF j.id IS NULL OR NOT can_work_lead(j.contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  -- Joined twice: the last one first.
  IF EXISTS (SELECT 1 FROM contact_joins WHERE contact_id = j.contact_id AND created_at > j.created_at) THEN
    RAISE EXCEPTION 'separate the last one first' USING ERRCODE = '22023';
  END IF;
  g := jsonb_populate_record(NULL::contacts, j.gone);
  b := jsonb_populate_record(NULL::contacts, j.kept);

  -- The ids first: they can belong to one contact only.
  UPDATE contacts c SET
    phone = b.phone, wa_user_id = b.wa_user_id, wa_parent_user_id = b.wa_parent_user_id, wa_username = b.wa_username,
    instagram_id = b.instagram_id, instagram_username = b.instagram_username, messenger_id = b.messenger_id, meta_page_id = b.meta_page_id,
    name = CASE WHEN c.name = g.name THEN b.name ELSE c.name END,
    email = CASE WHEN c.email = g.email THEN b.email ELSE c.email END,
    company = CASE WHEN c.company = g.company THEN b.company ELSE c.company END,
    lead_source = b.lead_source, created_at = b.created_at,
    referral_source = b.referral_source, referral_received_at = b.referral_received_at, ctwa_clid = b.ctwa_clid, ctwa_clid_at = b.ctwa_clid_at
  WHERE c.id = j.contact_id;
  PERFORM put_row('contacts', j.gone);

  SELECT id INTO v_kept FROM conversations WHERE contact_id = j.contact_id;
  IF j.gone_chat IS NOT NULL THEN
    PERFORM put_row('conversations', j.gone_chat);
    v_chat := (j.gone_chat->>'id')::uuid;
    -- The chat itself had moved, there was none on the other side.
    UPDATE conversations SET contact_id = g.id WHERE id = v_chat AND contact_id = j.contact_id;
  END IF;

  FOR m IN SELECT * FROM jsonb_array_elements(j.moved) LOOP
    BEGIN
      EXECUTE format('UPDATE %s SET %I = $1 WHERE id IN (SELECT x::uuid FROM jsonb_array_elements_text($2) x)', (m->>'t')::regclass, m->>'c')
      USING CASE WHEN m->>'c' = 'conversation_id' THEN v_chat ELSE g.id END, m->'ids';
    EXCEPTION WHEN unique_violation OR undefined_table OR undefined_column THEN
      RAISE WARNING 'split_contacts: % stays with %', m->>'t', j.contact_id;
    END;
  END LOOP;
  FOR m IN SELECT * FROM jsonb_array_elements(j.dropped) LOOP
    BEGIN
      PERFORM put_row((m->>'t')::regclass, m->'row');
    EXCEPTION WHEN foreign_key_violation OR undefined_table THEN
      RAISE WARNING 'split_contacts: a row of % is gone', m->>'t';
    END;
  END LOOP;

  IF v_chat IS NOT NULL AND v_kept IS NOT NULL AND v_kept <> v_chat THEN
    -- Instagram's and Messenger's own, written since.
    IF j.gone_chat->>'channel' <> 'whatsapp' THEN
      UPDATE messages SET conversation_id = v_chat
      WHERE conversation_id = v_kept AND created_at > j.created_at AND message_id NOT LIKE 'wamid.%';
    ELSE
      UPDATE messages SET conversation_id = v_chat
      WHERE conversation_id = v_kept AND created_at > j.created_at AND message_id LIKE 'wamid.%';
    END IF;
    UPDATE conversations v SET channel = CASE v.id WHEN v_chat THEN j.gone_chat->>'channel' ELSE
        CASE WHEN b.phone <> '' OR b.wa_user_id IS NOT NULL THEN 'whatsapp' WHEN b.instagram_id IS NOT NULL THEN 'instagram' ELSE 'messenger' END END,
      last_message_at = x.at, last_message_text = x.said, last_inbound_at = x.inbound, last_outbound_at = x.outbound, last_reply_at = x.reply, first_inbound_at = x.first_in
    FROM (
      SELECT m.conversation_id, max(m.created_at) AS at,
        (array_agg(coalesce(m.content_text, '[' || m.content_type || ']') ORDER BY m.created_at DESC))[1] AS said,
        max(m.created_at) FILTER (WHERE m.sender_type = 'customer') AS inbound,
        min(m.created_at) FILTER (WHERE m.sender_type = 'customer') AS first_in,
        max(m.created_at) FILTER (WHERE m.sender_type <> 'customer' AND m.status <> 'failed') AS outbound,
        max(m.created_at) FILTER (WHERE (m.sender_type = 'agent' OR m.ai_generated) AND m.status <> 'failed') AS reply
      FROM messages m WHERE m.conversation_id IN (v_chat, v_kept) GROUP BY 1) x
    WHERE v.id = x.conversation_id;
  END IF;
  UPDATE contacts c SET next_task_at = (SELECT min(due_at) FROM tasks t WHERE t.contact_id = c.id AND t.completed_at IS NULL)
  WHERE c.id IN (g.id, j.contact_id);
  DELETE FROM contact_joins WHERE id = j.id;
  RETURN g.id;
END;
$$;
REVOKE ALL ON FUNCTION public.split_contacts(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.split_contacts(UUID) TO authenticated;
