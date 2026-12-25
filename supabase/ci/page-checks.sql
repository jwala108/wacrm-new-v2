-- ============================================================
-- Behaviour checks for migrations 110 to 113 (form rules, imports, comment
-- answers, joining contacts, the report and filters by form). Runs inside one transaction and rolls back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a1100000-0000-4000-8000-000000000001', 'pages-a@ci.test'),
  ('a1100000-0000-4000-8000-000000000002', 'pages-b@ci.test');

CREATE FUNCTION pg_temp.is(p_what TEXT, p_got ANYELEMENT, p_want ANYELEMENT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

DO $$
DECLARE
  o UUID := 'a1100000-0000-4000-8000-000000000001';
  b UUID := 'a1100000-0000-4000-8000-000000000002';
  a UUID;
  v_hot UUID;
  v_tag UUID;
  v_field UUID;
  r JSONB;
  c contacts;
  i UUID;
  n INTEGER;
  v_import form_imports;
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  UPDATE profiles SET account_id = a, account_role = 'agent' WHERE user_id = b;
  PERFORM set_config('ci.account', a::text, true);
  INSERT INTO meta_pages (account_id, page_id, name, leads_on, instagram_id, instagram_on)
  VALUES (a, '9001', 'Shop', TRUE, '9101', TRUE);
  INSERT INTO meta_forms (account_id, page_id, form_id, name) VALUES (a, '9001', 'f1', 'Demat');
  SELECT id INTO v_hot FROM lead_stages WHERE account_id = a AND name = 'Interested';
  INSERT INTO tags (account_id, user_id, name) VALUES (a, o, 'Form') RETURNING id INTO v_tag;
  INSERT INTO custom_fields (account_id, user_id, field_name, field_type) VALUES (a, o, 'City', 'text') RETURNING id INTO v_field;

  -- Every rule at once, for a new person.
  r := add_form_lead(a, o, jsonb_build_object('id', 'l1', 'page_id', '9001', 'form_id', 'f1', 'form_name', 'Demat', 'at', now(),
    'phone', '919800000001', 'phones', '["919800000001"]'::jsonb, 'name', 'Neha', 'consent', FALSE,
    'rules', jsonb_build_object('stage_id', v_hot, 'tag_ids', jsonb_build_array(v_tag), 'to', jsonb_build_object('kind', 'turns', 'people', jsonb_build_array(o, b)),
      'values', jsonb_build_object(v_field::text, 'Pune'), 'call_minutes', 10, 'message', '{"template":"hi","language":"en","variables":{}}'::jsonb,
      'message_at', 'now', 'call_if_failed', TRUE)), FALSE);
  SELECT * INTO c FROM contacts WHERE id = (r->>'contact_id')::uuid;
  PERFORM pg_temp.is('stage', c.lead_stage_id, v_hot);
  PERFORM pg_temp.is('owner', c.owner_id, o);
  PERFORM pg_temp.is('tag', (SELECT count(*) FROM contact_tags WHERE contact_id = c.id), 1::bigint);
  PERFORM pg_temp.is('field', (SELECT value FROM contact_custom_values WHERE contact_id = c.id), 'Pune');
  PERFORM pg_temp.is('task', (SELECT count(*) FROM tasks WHERE contact_id = c.id AND assigned_to = o), 1::bigint);
  PERFORM pg_temp.is('send now', r->>'send_now', 'true');
  -- The message goes out once, and a failed one keeps the task there is.
  PERFORM pg_temp.is('taken', (SELECT count(*) FROM take_form_messages()), 1::bigint);
  PERFORM pg_temp.is('taken again', (SELECT count(*) FROM take_form_messages()), 0::bigint);
  PERFORM settle_form_message((r->>'id')::uuid, NULL, 'not on WhatsApp');
  PERFORM pg_temp.is('one task', (SELECT count(*) FROM tasks WHERE contact_id = c.id), 1::bigint);

  -- The next one in turn, no consent, no task yet.
  r := add_form_lead(a, o, jsonb_build_object('id', 'l2', 'page_id', '9001', 'form_id', 'f1', 'at', now(), 'phone', '919800000002', 'phones', '["919800000002"]'::jsonb,
    'consent', FALSE, 'rules', jsonb_build_object('to', jsonb_build_object('kind', 'turns', 'people', jsonb_build_array(o, b)), 'need_consent', TRUE,
      'message', '{"template":"hi","language":"en","variables":{}}'::jsonb, 'message_at', 'now')), FALSE);
  PERFORM pg_temp.is('second in turn', (SELECT owner_id FROM contacts WHERE id = (r->>'contact_id')::uuid), b);
  PERFORM pg_temp.is('no consent', (SELECT message_state FROM form_leads WHERE leadgen_id = 'l2'), 'no_consent');

  -- Twice the same lead.
  PERFORM pg_temp.is('same lead', add_form_lead(a, o, '{"id":"l2","at":"2026-01-01"}'::jsonb, FALSE), NULL::jsonb);

  -- In Contacts already: the stage stays, or moves.
  UPDATE contacts SET created_at = now() - interval '5 days' WHERE id = c.id;
  UPDATE form_leads SET lead_at = now() - interval '5 days' WHERE leadgen_id = 'l1';
  SELECT id INTO i FROM lead_stages WHERE account_id = a AND name = 'Qualified';
  PERFORM add_form_lead(a, o, jsonb_build_object('id', 'l3', 'form_id', 'f1', 'page_id', '9001', 'at', now(), 'phone', '919800000001', 'phones', '["919800000001"]'::jsonb,
    'rules', jsonb_build_object('stage_id', i, 'keep', 'keep')), FALSE);
  PERFORM pg_temp.is('stage kept', (SELECT lead_stage_id FROM contacts WHERE id = c.id), v_hot);
  PERFORM add_form_lead(a, o, jsonb_build_object('id', 'l4', 'form_id', 'f1', 'page_id', '9001', 'at', now() - interval '3 days', 'phone', '919800000001', 'phones', '["919800000001"]'::jsonb,
    'rules', jsonb_build_object('stage_id', i, 'keep', 'move')), FALSE);
  PERFORM pg_temp.is('stage moved', (SELECT lead_stage_id FROM contacts WHERE id = c.id), i);

  -- One that cannot come in, then corrected.
  PERFORM keep_form_lead(a, jsonb_build_object('id', 'l5', 'form_id', 'f1', 'page_id', '9001', 'form_name', 'Demat', 'name', 'Raj', 'typed_phone', '12', 'at', now()), 'bad_phone', TRUE);
  PERFORM pg_temp.is('admins told', (SELECT count(*) FROM notifications WHERE account_id = a AND type = 'lead_failed'), 1::bigint);
  PERFORM add_form_lead(a, o, jsonb_build_object('id', 'l5', 'again', TRUE, 'form_id', 'f1', 'page_id', '9001', 'at', now(), 'phone', '919800000005', 'phones', '["919800000005"]'::jsonb), FALSE);
  PERFORM pg_temp.is('corrected', (SELECT count(*) FROM form_leads WHERE leadgen_id = 'l5' AND problem IS NULL AND contact_id IS NOT NULL), 1::bigint);

  -- Old leads come in quietly and go out again; who was here stays.
  INSERT INTO form_imports (account_id, page_id, form_ids, since, until, created_by) VALUES (a, '9001', '{f1}', now() - interval '30 days', now(), o) RETURNING id INTO i;
  n := (SELECT count(*) FROM notifications);
  PERFORM add_form_lead(a, o, jsonb_build_object('id', 'o1', 'form_id', 'f1', 'page_id', '9001', 'at', now() - interval '20 days', 'phone', '919800000011', 'phones', '["919800000011"]'::jsonb, 'import_id', i,
    'rules', '{"call_minutes":10,"message":{"template":"hi","language":"en","variables":{}}}'::jsonb), TRUE);
  PERFORM add_form_lead(a, o, jsonb_build_object('id', 'o2', 'form_id', 'f1', 'page_id', '9001', 'at', now() - interval '20 days', 'phone', '919800000001', 'phones', '["919800000001"]'::jsonb, 'import_id', i), TRUE);
  PERFORM pg_temp.is('quiet', (SELECT count(*) FROM notifications), n::bigint);
  PERFORM pg_temp.is('no message', (SELECT count(*) FROM form_leads WHERE import_id = i AND message_state IS NOT NULL), 0::bigint);
  v_import := close_form_import(i, 2);
  PERFORM pg_temp.is('came in', v_import.added, 1);
  PERFORM pg_temp.is('already', v_import.known, 1);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, true);
  PERFORM pg_temp.is('history', (SELECT jsonb_array_length(form_lead_history('9001', 'all', NULL, NULL, 'Asia/Kolkata')->'rows')), 6);
  PERFORM pg_temp.is('history search', (SELECT jsonb_array_length(form_lead_history('9001', 'all', NULL, '98000 00002', 'Asia/Kolkata')->'rows')), 1);
  PERFORM pg_temp.is('taken out', undo_form_import(i), 1);
  PERFORM pg_temp.is('stays', (SELECT count(*) FROM contacts WHERE phone = '919800000001'), 1::bigint);
END $$;

-- ---- comments ------------------------------------------------------------
DO $$
DECLARE
  a UUID := current_setting('ci.account')::uuid;
  o UUID := 'a1100000-0000-4000-8000-000000000001';
  c UUID; v UUID; r UUID;
BEGIN
  INSERT INTO contacts (account_id, user_id, name, phone, instagram_id, meta_page_id, lead_source) VALUES (a, o, 'neha.s', '', 'ig-neha', '9001', 'instagram') RETURNING id INTO c;
  INSERT INTO conversations (account_id, user_id, contact_id, channel) VALUES (a, o, c, 'instagram') RETURNING id INTO v;
  INSERT INTO comment_rules (account_id, page_id, words) VALUES (a, '9001', '{price}') RETURNING id INTO r;
  IF plan_comment_answer(r, 'k1', 'post1', c, v) IS NULL THEN RAISE EXCEPTION 'first comment not answered'; END IF;
  IF plan_comment_answer(r, 'k2', 'post1', c, v) IS NOT NULL THEN RAISE EXCEPTION 'same post answered twice'; END IF;
  IF plan_comment_answer(r, 'k3', 'post2', c, v) IS NULL THEN RAISE EXCEPTION 'other post not answered'; END IF;
  PERFORM pg_temp.is('due answers', (SELECT count(*) FROM take_comment_answers()), 2::bigint);
  UPDATE meta_pages SET chats_to = jsonb_build_object('kind', 'person', 'people', jsonb_build_array(o)) WHERE page_id = '9001';
  PERFORM pg_temp.is('chat given', give_new_chat('9001', c), o);
END $$;

-- ---- joining, and separating again ----------------------------------------
DO $$
DECLARE
  a UUID := current_setting('ci.account')::uuid;
  o UUID := 'a1100000-0000-4000-8000-000000000001';
  w contacts; g contacts; vw UUID; vg UUID; j UUID;
  t UUID := (SELECT id FROM tags WHERE account_id = a);
BEGIN
  SELECT * INTO w FROM contacts WHERE phone = '919800000001';
  SELECT * INTO g FROM contacts WHERE instagram_id = 'ig-neha';
  INSERT INTO conversations (account_id, user_id, contact_id, channel) VALUES (a, o, w.id, 'whatsapp') RETURNING id INTO vw;
  SELECT id INTO vg FROM conversations WHERE contact_id = g.id;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, message_id, status, created_at) VALUES
    (vw, 'customer', 'text', 'on whatsapp', 'wamid.1', 'delivered', now() - interval '2 hours'),
    (vg, 'customer', 'text', 'on instagram', 'ig.1', 'delivered', now() - interval '1 hour');
  INSERT INTO contact_tags (contact_id, tag_id) VALUES (g.id, t);
  INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES (g.id, o, a, 'asks for price');

  BEGIN
    PERFORM join_contacts(w.id, (SELECT id FROM contacts WHERE phone = '919800000002'), NULL, NULL, NULL);
    RAISE EXCEPTION 'two numbers were joined';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  j := join_contacts(w.id, g.id, 'Neha Sharma', w.lead_stage_id, g.owner_id);
  PERFORM pg_temp.is('one contact', (SELECT count(*) FROM contacts WHERE id = g.id), 0::bigint);
  PERFORM pg_temp.is('ids', (SELECT instagram_id || name FROM contacts WHERE id = w.id), 'ig-nehaNeha Sharma');
  PERFORM pg_temp.is('one chat', (SELECT count(*) FROM messages WHERE conversation_id = vw), 2::bigint);
  PERFORM pg_temp.is('last channel', (SELECT channel FROM conversations WHERE id = vw), 'instagram');
  PERFORM pg_temp.is('one tag', (SELECT count(*) FROM contact_tags WHERE contact_id = w.id), 1::bigint);
  PERFORM pg_temp.is('note', (SELECT count(*) FROM contact_notes WHERE contact_id = w.id), 1::bigint);
  PERFORM pg_temp.is('comments', (SELECT count(*) FROM comment_answers WHERE contact_id = w.id AND conversation_id = vw), 2::bigint);

  PERFORM split_contacts(j);
  PERFORM pg_temp.is('back', (SELECT instagram_id || name FROM contacts WHERE id = g.id), 'ig-nehaneha.s');
  PERFORM pg_temp.is('ids gone', (SELECT instagram_id FROM contacts WHERE id = w.id), NULL::text);
  PERFORM pg_temp.is('chat back', (SELECT string_agg(content_text, ',') FROM messages WHERE conversation_id = vg), 'on instagram');
  PERFORM pg_temp.is('channel back', (SELECT channel FROM conversations WHERE id = vw), 'whatsapp');
  PERFORM pg_temp.is('tag back', (SELECT count(*) FROM contact_tags WHERE contact_id = g.id), 1::bigint);
  PERFORM pg_temp.is('tag stays', (SELECT count(*) FROM contact_tags WHERE contact_id = w.id), 1::bigint);
  PERFORM pg_temp.is('note back', (SELECT count(*) FROM contact_notes WHERE contact_id = g.id), 1::bigint);
END $$;

-- ---- the report and the filters by form ------------------------------------
DO $$
DECLARE
  a UUID := current_setting('ci.account')::uuid;
  o UUID := 'a1100000-0000-4000-8000-000000000001';
  b UUID := 'a1100000-0000-4000-8000-000000000002';
  c UUID; v UUID; f JSONB; n INTEGER; q UUID;
BEGIN
  SELECT id INTO q FROM lead_stages WHERE account_id = a AND name = 'Qualified';
  FOR n IN 1..3 LOOP
    INSERT INTO contacts (account_id, user_id, name, phone, owner_id) VALUES (a, o, 'Report ' || n, '91970000000' || n, CASE n WHEN 1 THEN b END) RETURNING id INTO c;
    INSERT INTO form_leads (account_id, contact_id, leadgen_id, page_id, form_id, form_name, ad_id, ad_name, campaign_id, campaign_name, platform, answers, lead_at)
    VALUES (a, c, 'r' || n, '9001', 'fr', 'Report form', 'ad1', 'Ad one', 'cp1', 'December', CASE n WHEN 1 THEN 'ig' ELSE 'fb' END, '[]', now() - interval '3 hours');
    INSERT INTO conversations (account_id, user_id, contact_id) VALUES (a, o, c) RETURNING id INTO v;
    -- What the CRM sends by itself is no answer.
    INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at) VALUES
      (v, 'bot', 'text', 'welcome', 'sent', now() - interval '179 minutes'),
      (v, 'agent', 'text', 'hello', 'sent', now() - interval '3 hours' + make_interval(mins => n * 10));
    IF n = 1 THEN UPDATE contacts SET lead_stage_id = q WHERE id = c; END IF;
  END LOOP;
  -- A test lead and an old one do not count.
  INSERT INTO form_leads (account_id, leadgen_id, page_id, form_id, answers, lead_at, is_test) VALUES (a, 'rt', '9001', 'fr', '[]', now(), TRUE);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, TRUE);
  SELECT x INTO f FROM jsonb_array_elements(form_results(current_date - 1, current_date + 1, 'UTC')->'forms') x WHERE x->>'id' = 'fr';
  PERFORM pg_temp.is('report', concat_ws(' ', f->>'leads', f->>'qualified', f->>'first_answer', f->'ads'->0->>'leads'), '3 1 20.0 3');
  PERFORM pg_temp.is('by form', (SELECT count(*) FROM list_contacts(p_form => '{"form_id": "fr"}')), 3::bigint);
  PERFORM pg_temp.is('by platform', (SELECT count(*) FROM list_contacts(p_form => '{"form_id": "fr", "platform": "ig"}')), 1::bigint);
  PERFORM pg_temp.is('by field', (SELECT count(*) FROM list_contacts(p_form => jsonb_build_object('field_id', (SELECT id FROM custom_fields WHERE account_id = a LIMIT 1), 'value', 'pun'))), 1::bigint);
  PERFORM pg_temp.is('campaigns', form_filters()->'campaigns', '[{"id": "cp1", "name": "December"}]'::jsonb);
  -- Somebody who sees only their own leads.
  UPDATE accounts SET agents_see_own_leads = TRUE WHERE id = a;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, TRUE);
  SELECT x INTO f FROM jsonb_array_elements(form_results(current_date - 1, current_date + 1, 'UTC')->'forms') x WHERE x->>'id' = 'fr';
  PERFORM pg_temp.is('own leads only', f->>'leads', '1');
END $$;

ROLLBACK;
