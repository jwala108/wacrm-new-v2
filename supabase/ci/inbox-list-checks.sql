-- ============================================================
-- Behaviour checks for migrations 090, 101 and 194 (inbox_rows, save_call,
-- blocked people, QR codes). Runs in
-- one transaction and rolls back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a9000000-0000-4000-8000-000000000001', 'inbox-a@ci.test'),
  ('a9000000-0000-4000-8000-000000000002', 'inbox-b@ci.test');

CREATE FUNCTION pg_temp.me(p_user TEXT DEFAULT 'a9000000-0000-4000-8000-000000000001') RETURNS VOID LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.acct() RETURNS UUID LANGUAGE sql AS
  $$ SELECT account_id FROM profiles WHERE user_id = 'a9000000-0000-4000-8000-000000000001' $$;
CREATE FUNCTION pg_temp.stage(p_kind TEXT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT id FROM lead_stages WHERE account_id = pg_temp.acct() AND kind = p_kind ORDER BY position LIMIT 1 $$;
CREATE SEQUENCE pg_temp.n START 15559000000;
CREATE FUNCTION pg_temp.lead(p_name TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE c UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name, lead_stage_id)
  VALUES ('a9000000-0000-4000-8000-000000000001', pg_temp.acct(), nextval('pg_temp.n')::text, p_name, pg_temp.stage('open'))
  RETURNING id INTO c;
  INSERT INTO conversations (user_id, account_id, contact_id)
  VALUES ('a9000000-0000-4000-8000-000000000001', pg_temp.acct(), c);
  RETURN c;
END $$;
CREATE FUNCTION pg_temp.say(p UUID, p_who TEXT, p_ago INTERVAL, p_status TEXT DEFAULT 'delivered') RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at)
  SELECT id, p_who, 'text', 'x', p_status, now() - p_ago FROM conversations WHERE contact_id = p $$;
CREATE FUNCTION pg_temp.r(p UUID) RETURNS JSONB LANGUAGE sql AS
  $$ SELECT inbox_rows()->(SELECT id::text FROM conversations WHERE contact_id = p) $$;
CREATE FUNCTION pg_temp.waits(p UUID) RETURNS TEXT LANGUAGE sql AS
  $$ SELECT (now() - (pg_temp.r(p)->>'waiting_since')::timestamptz)::text $$;
CREATE FUNCTION pg_temp.nxt(p UUID) RETURNS TEXT LANGUAGE sql AS $$ SELECT pg_temp.r(p)->'next'->>'kind' $$;
CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

DO $$
DECLARE
  c UUID; d UUID; k UUID; t UUID; v JSONB;
BEGIN
  PERFORM pg_temp.me();

  -- ---- waiting: since the first message after our answer ----
  c := pg_temp.lead('waits');
  PERFORM pg_temp.eq('nothing said', pg_temp.waits(c), NULL);
  PERFORM pg_temp.eq('added by hand', pg_temp.r(c)->>'source', 'added');
  PERFORM pg_temp.say(c, 'customer', '5 hours'); PERFORM pg_temp.say(c, 'agent', '4 hours');
  PERFORM pg_temp.eq('answered', pg_temp.waits(c), NULL);
  PERFORM pg_temp.eq('our tick', pg_temp.r(c)->>'last_sent', 'delivered');
  PERFORM pg_temp.eq('wrote first', pg_temp.r(c)->>'source', 'direct');
  PERFORM pg_temp.say(c, 'customer', '3 hours'); PERFORM pg_temp.say(c, 'customer', '1 hour');
  PERFORM pg_temp.eq('waiting', pg_temp.waits(c), '03:00:00');
  PERFORM pg_temp.eq('their message last', pg_temp.r(c)->>'last_sent', NULL);
  PERFORM pg_temp.say(c, 'agent', '30 minutes', 'failed');
  PERFORM pg_temp.eq('a failed answer is no answer', pg_temp.waits(c), '03:00:00');

  -- ---- a closed chat: only what came after ----
  d := pg_temp.lead('closed'); PERFORM pg_temp.say(d, 'customer', '2 hours');
  UPDATE conversations SET status = 'closed' WHERE contact_id = d;
  UPDATE conversations SET closed_at = now() - INTERVAL '1 hour' WHERE contact_id = d;
  PERFORM pg_temp.eq('closed', pg_temp.waits(d), NULL);
  PERFORM pg_temp.say(d, 'customer', '10 minutes');
  PERFORM pg_temp.eq('wrote after closing', (pg_temp.waits(d) IS NOT NULL)::text, 'true');

  -- ---- handover: "the team will reply" is no answer ----
  d := pg_temp.lead('handover'); PERFORM pg_temp.say(d, 'customer', '2 hours'); PERFORM pg_temp.say(d, 'bot', '119 minutes');
  UPDATE conversations SET ai_autoreply_disabled = TRUE, ai_handoff_summary = 'x', team_promised_at = now() - INTERVAL '119 minutes' WHERE contact_id = d;
  PERFORM pg_temp.eq('handover waits', pg_temp.waits(d), '02:00:00');

  -- ---- the promise stays until a person answers ----
  k := pg_temp.lead('promise'); PERFORM pg_temp.say(k, 'customer', '3 hours');
  UPDATE conversations SET team_promised_at = now() - INTERVAL '3 hours 1 second' WHERE contact_id = k;
  PERFORM pg_temp.say(k, 'bot', '179 minutes');
  PERFORM pg_temp.eq('an alert before the message counts', pg_temp.r(k)->>'need', 'help');
  PERFORM pg_temp.say(k, 'customer', '2 hours');
  UPDATE conversations SET nothing_to_answer_at = last_inbound_at WHERE contact_id = k;
  PERFORM pg_temp.eq('"ok" does not end it', pg_temp.r(k)->>'need', 'help');
  PERFORM pg_temp.say(k, 'agent', '1 hour');
  PERFORM pg_temp.eq('a person answered', pg_temp.waits(k), NULL);

  -- ---- nothing to answer: only up to that message ----
  k := pg_temp.lead('closing'); PERFORM pg_temp.say(k, 'agent', '6 hours'); PERFORM pg_temp.say(k, 'customer', '5 hours');
  PERFORM raise_need(k, 'unanswered');
  UPDATE conversations SET nothing_to_answer_at = last_inbound_at WHERE contact_id = k;
  PERFORM pg_temp.eq('closing word', pg_temp.waits(k), NULL);
  PERFORM pg_temp.eq('lead panel says the same', lead_waiting_since(k)::text, NULL);
  PERFORM pg_temp.eq('off the needs list', (SELECT count(*) FROM needs_you WHERE contact_id = k AND resolved_at IS NULL)::text, '0');
  PERFORM pg_temp.say(k, 'customer', '1 hour');
  PERFORM pg_temp.eq('writes again', pg_temp.waits(k), '01:00:00');

  -- ---- source and Meta event ----
  UPDATE contacts SET lead_source = 'meta', referral_source = '{"source_type":"ad"}', capi_last_status = 'pending' WHERE id = d;
  PERFORM pg_temp.eq('from an ad', pg_temp.r(d)->>'source', 'meta');
  PERFORM pg_temp.eq('event under way', pg_temp.r(d)->>'meta_event', 'pending');
  UPDATE contacts SET capi_last_status = 'failed' WHERE id = d;
  PERFORM pg_temp.eq('event failed', pg_temp.r(d)->>'meta_event', 'failed');

  -- ---- next step ----
  PERFORM pg_temp.eq('nothing planned', pg_temp.nxt(d), 'none');
  PERFORM raise_need(d, 'no_contact');
  PERFORM pg_temp.eq('needs you', pg_temp.nxt(d), 'needs_you');
  INSERT INTO tasks (account_id, contact_id, title, due_at) VALUES (pg_temp.acct(), d, 'late one', now() - INTERVAL '1 day') RETURNING id INTO t;
  PERFORM pg_temp.eq('late', pg_temp.nxt(d), 'late');
  PERFORM pg_temp.eq('late in the chat too', next_follow_up(d)->>'late', 'true');

  -- ---- a call without an answer ----
  PERFORM save_call(d, FALSE, 'Called, no answer', 'Call back', now() + INTERVAL '2 days', ARRAY[t]);
  PERFORM pg_temp.eq('new day', pg_temp.nxt(d), 'date');
  PERFORM pg_temp.eq('box shows the task', next_follow_up(d)->>'title', 'Call back');
  PERFORM pg_temp.eq('old task done', (SELECT (completed_by IS NOT NULL)::text FROM tasks WHERE id = t), 'true');
  PERFORM pg_temp.eq('noted', (SELECT note_text FROM contact_notes WHERE contact_id = d), 'Called, no answer');
  PERFORM pg_temp.eq('off the list', (SELECT count(*) FROM needs_you WHERE contact_id = d AND resolved_at IS NULL)::text, '0');
  PERFORM pg_temp.eq('still waits', (pg_temp.waits(d) IS NOT NULL)::text, 'true');
  -- ---- and one where we talked ----
  PERFORM save_call(d, TRUE, 'Called, talked', 'Call back', now() + INTERVAL '3 days');
  PERFORM pg_temp.eq('talking answers', pg_temp.waits(d), NULL);
  PERFORM pg_temp.eq('not raised again', (SELECT chat_waits_for_us(x)::text FROM conversations x WHERE contact_id = d), 'false');
  UPDATE conversations SET last_call_at = now() - INTERVAL '20 minutes', last_reply_at = now() - INTERVAL '20 minutes' WHERE contact_id = d;
  PERFORM pg_temp.say(d, 'customer', '5 minutes');
  PERFORM pg_temp.eq('writes after the call', pg_temp.waits(d), '00:05:00');
  BEGIN PERFORM save_call(d, TRUE, 'x', 'x', now() - INTERVAL '1 day'); RAISE EXCEPTION 'took a day in the past';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- ---- a message on that day, with or without the reminder ----
  INSERT INTO message_templates (user_id, account_id, name, language, body_text, status)
  VALUES ('a9000000-0000-4000-8000-000000000001', pg_temp.acct(), 'nudge', 'en', 'Hi', 'APPROVED');
  PERFORM save_call(c, TRUE, 'x', 'Call back', now() + INTERVAL '2 days', '{}', '{"template":"nudge","language":"en"}');
  PERFORM pg_temp.eq('both: message', (SELECT count(*) FROM follow_ups WHERE contact_id = c AND status = 'waiting')::text, '1');
  PERFORM pg_temp.eq('both: reminder', (SELECT count(*) FROM tasks WHERE contact_id = c AND completed_at IS NULL)::text, '1');
  PERFORM save_call(c, TRUE, 'x', NULL, now() + INTERVAL '3 days', '{}', '{"template":"nudge","language":"en"}');
  PERFORM pg_temp.eq('message only: replaced', (SELECT count(*) FROM follow_ups WHERE contact_id = c AND status = 'waiting')::text, '1');
  PERFORM pg_temp.eq('message only: no new reminder', (SELECT count(*) FROM tasks WHERE contact_id = c AND completed_at IS NULL)::text, '1');
  PERFORM save_call(c, TRUE, 'x', 'Call back', now() + INTERVAL '3 days');
  PERFORM pg_temp.eq('reminder only', (SELECT count(*) FROM follow_ups WHERE contact_id = c AND status = 'waiting')::text, '0');
  BEGIN PERFORM save_call(c, TRUE, 'x', NULL, now() + INTERVAL '3 days'); RAISE EXCEPTION 'planned nothing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM save_call(c, TRUE, 'x', NULL, now() + INTERVAL '3 days', '{}', '{"template":"nope","language":"en"}'); RAISE EXCEPTION 'took an unknown template';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- ---- a blocked person waits for nobody and gets nothing ----
  t := pg_temp.lead('blocked');
  PERFORM pg_temp.say(t, 'customer', '5 minutes');
  INSERT INTO follow_ups (account_id, contact_id, send_at, message, set_by)
  VALUES (pg_temp.acct(), t, now() + INTERVAL '1 day', '{}', 'member');
  PERFORM raise_need(t, 'unanswered');
  UPDATE contacts SET blocked_at = now() WHERE id = t;
  PERFORM pg_temp.eq('blocked: does not wait', pg_temp.waits(t), NULL);
  PERFORM pg_temp.eq('blocked: not on the list', pg_temp.r(t)->>'need', NULL);
  PERFORM pg_temp.eq('blocked: date gone', (SELECT status FROM follow_ups WHERE contact_id = t), 'cancelled');
  PERFORM raise_need(t, 'unanswered');
  PERFORM pg_temp.eq('blocked: not raised', (SELECT count(*) FROM needs_you WHERE contact_id = t AND resolved_at IS NULL)::text, '0');
  UPDATE contacts SET blocked_at = NULL WHERE id = t;
  PERFORM pg_temp.eq('unblocked: waits again', pg_temp.waits(t), '00:05:00');

  -- ---- leads of a QR code: only when its text came first ----
  INSERT INTO whatsapp_qr_codes (account_id, phone_number_id, code, name, message, link, image, created_at)
  VALUES (pg_temp.acct(), 'n1', 'Q1', 'Poster', 'I saw the poster', 'x', 'x', now() - INTERVAL '1 hour');
  UPDATE messages SET content_text = ' i saw the POSTER ' WHERE conversation_id = (SELECT id FROM conversations WHERE contact_id = t);
  PERFORM pg_temp.say(c, 'customer', '1 minute');
  UPDATE messages SET content_text = 'I saw the poster'
  WHERE conversation_id = (SELECT id FROM conversations WHERE contact_id = c) AND created_at = now() - INTERVAL '1 minute';
  PERFORM pg_temp.eq('QR leads', (SELECT leads::text FROM qr_code_leads()), '1');

  -- ---- a closed lead has no next step ----
  UPDATE contacts SET lead_stage_id = pg_temp.stage('closed') WHERE id = d;
  PERFORM pg_temp.eq('closed lead', pg_temp.nxt(d), 'closed');

  -- ---- other accounts ----
  PERFORM pg_temp.me('a9000000-0000-4000-8000-000000000002');
  PERFORM pg_temp.eq('another account sees nothing', inbox_rows()::text, '{}');
  PERFORM pg_temp.eq('nor its QR codes', (SELECT count(*)::text FROM qr_code_leads()), '0');
  BEGIN PERFORM save_call(c, TRUE, 'x', 'x', now() + INTERVAL '1 day'); RAISE EXCEPTION 'another account saved a call';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'inbox list checks passed';
END $$;
ROLLBACK;
