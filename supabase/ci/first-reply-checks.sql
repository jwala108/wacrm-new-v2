-- ============================================================
-- Behaviour checks for migration 196 (First reply). Runs in one transaction
-- and rolls back. Time passes by moving what happened into the past.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a1960000-0000-4000-8000-000000000001', 'first-a@ci.test'),
  ('a1960000-0000-4000-8000-000000000002', 'first-b@ci.test');
CREATE FUNCTION pg_temp.acct(p INT DEFAULT 1) RETURNS UUID LANGUAGE sql AS
  $$ SELECT account_id FROM profiles WHERE user_id = ('a1960000-0000-4000-8000-00000000000' || p)::uuid $$;
CREATE FUNCTION pg_temp.stage(p TEXT, a INT DEFAULT 1) RETURNS UUID LANGUAGE sql AS
  $$ SELECT id FROM lead_stages WHERE account_id = pg_temp.acct(a) AND name = p $$;
CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF; END $$;
CREATE SEQUENCE pg_temp.n START 15519600000;

-- A lead who wrote p_ago ago, and whom we answered a minute later.
CREATE FUNCTION pg_temp.lead(p_ago INTERVAL, p_stage TEXT DEFAULT 'Interested') RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE c UUID; v UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name, lead_stage_id)
  VALUES ('a1960000-0000-4000-8000-000000000001', pg_temp.acct(), nextval('pg_temp.n')::text, 'Lead', pg_temp.stage(p_stage)) RETURNING id INTO c;
  INSERT INTO conversations (user_id, account_id, contact_id)
  VALUES ('a1960000-0000-4000-8000-000000000001', pg_temp.acct(), c) RETURNING id INTO v;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at) VALUES
    (v, 'customer', 'text', 'x', 'sent', now() - p_ago), (v, 'bot', 'text', 'y', 'sent', now() - p_ago + INTERVAL '1 minute');
  RETURN c;
END $$;
CREATE FUNCTION pg_temp.due(p UUID) RETURNS TEXT LANGUAGE sql AS
  $$ SELECT (EXISTS (SELECT 1 FROM first_replies_due() WHERE contact_id = p))::text $$;

DO $$
DECLARE
  k UUID; c UUID; d UUID; s UUID; v UUID; r RECORD;
  days INT[] := '{0,1,2,3,4,5,6}';
  tz TEXT := 'Asia/Kolkata';
BEGIN
  -- ---- when: 28 December 2026 is a Monday ----
  FOR r IN SELECT * FROM (VALUES
    ('same day', '2026-12-28 12:00', 240, '2026-12-28 16:00'),
    ('next morning', '2026-12-28 17:00', 240, '2026-12-29 10:00'),
    ('at night', '2026-12-28 23:00', 240, '2026-12-29 10:00'),
    ('before Sunday', '2026-12-26 17:00', 240, '2026-12-26 18:30'),
    ('too late', '2026-12-26 18:30', 240, NULL),
    ('23 hours', '2026-12-28 12:00', 1380, '2026-12-29 11:00')) t(what, last, wait, want)
  LOOP
    PERFORM pg_temp.eq(r.what, (first_reply_at(r.last::timestamp AT TIME ZONE tz, r.wait, '{1,2,3,4,5,6}', '10:00', '19:00', tz) AT TIME ZONE tz)::text,
      r.want::timestamp::text);
  END LOOP;

  -- ---- what can be saved ----
  INSERT INTO message_templates (user_id, account_id, name, language, body_text, status) VALUES
    ('a1960000-0000-4000-8000-000000000001', pg_temp.acct(), 'nudge', 'en', 'Hi', 'APPROVED');
  INSERT INTO first_replies (account_id, stage_id, wait_minutes, send_days, send_from, send_to)
  VALUES (pg_temp.acct(), pg_temp.stage('Interested'), 240, days, '00:00', '23:59:59.999') RETURNING id INTO k;
  BEGIN UPDATE first_replies SET is_on = TRUE WHERE id = k; RAISE EXCEPTION 'on without words'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN UPDATE first_replies SET is_on = TRUE, kind = 'template', template = '{"template":"gone","language":"en"}' WHERE id = k; RAISE EXCEPTION 'on with a wrong template'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE first_replies SET is_on = TRUE, kind = 'template', template = '{"template":"nudge","language":"en","variables":{}}' WHERE id = k;
  BEGIN UPDATE first_replies SET buttons = '{Yes,yes}' WHERE id = k; RAISE EXCEPTION 'same buttons'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN UPDATE first_replies SET wait_minutes = 1440 WHERE id = k; RAISE EXCEPTION 'too long a wait'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN UPDATE first_replies SET stage_id = pg_temp.stage('Interested', 2) WHERE id = k; RAISE EXCEPTION 'stage of another account'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE first_replies SET kind = 'text', body = 'Hi {name}', buttons = '{Yes,No}' WHERE id = k;

  -- ---- who ----
  c := pg_temp.lead('5 hours');
  PERFORM pg_temp.eq('wrote before it was on', pg_temp.due(c), 'false');
  UPDATE first_replies SET turned_on_at = now() - INTERVAL '10 days' WHERE id = k;
  PERFORM pg_temp.eq('quiet long enough', pg_temp.due(c), 'true');
  PERFORM pg_temp.eq('too early', pg_temp.due(pg_temp.lead('3 hours')), 'false');
  PERFORM pg_temp.eq('24 hours nearly over', pg_temp.due(pg_temp.lead('23 hours 50 minutes')), 'false');
  PERFORM pg_temp.eq('another stage', pg_temp.due(pg_temp.lead('5 hours', 'New')), 'false');

  SELECT id INTO v FROM conversations WHERE contact_id = c;
  UPDATE conversations SET status = 'closed' WHERE id = v; PERFORM pg_temp.eq('closed chat', pg_temp.due(c), 'false');
  UPDATE conversations SET status = 'open', channel = 'instagram' WHERE id = v; PERFORM pg_temp.eq('Instagram', pg_temp.due(c), 'false');
  UPDATE conversations SET channel = 'whatsapp', team_promised_at = now() WHERE id = v; PERFORM pg_temp.eq('waits for the team', pg_temp.due(c), 'false');
  UPDATE conversations SET team_promised_at = NULL, last_outbound_at = now() - INTERVAL '5 minutes' WHERE id = v; PERFORM pg_temp.eq('just answered', pg_temp.due(c), 'false');
  UPDATE conversations SET last_outbound_at = now() - INTERVAL '4 hours' WHERE id = v;
  UPDATE contacts SET opted_out_at = now() WHERE id = c; PERFORM pg_temp.eq('asked to stop', pg_temp.due(c), 'false');
  UPDATE contacts SET opted_out_at = NULL WHERE id = c;
  UPDATE needs_you SET resolved_at = now() WHERE contact_id = c;
  INSERT INTO tasks (account_id, contact_id, title, due_at) VALUES (pg_temp.acct(), c, 'call', now() + INTERVAL '1 day');
  PERFORM pg_temp.eq('a task is planned', pg_temp.due(c), 'false');
  DELETE FROM tasks WHERE contact_id = c;
  UPDATE first_replies SET send_from = CASE WHEN localtime < '12:00' THEN '13:00'::time ELSE '01:00' END,
    send_to = CASE WHEN localtime < '12:00' THEN '14:00'::time ELSE '02:00' END WHERE id = k;
  PERFORM pg_temp.eq('closed now', pg_temp.due(c), 'false');
  UPDATE first_replies SET send_from = '00:00', send_to = '23:59:59.999' WHERE id = k;
  INSERT INTO spend_limits (account_id, whatsapp_stopped) VALUES (pg_temp.acct(), TRUE);
  PERFORM pg_temp.eq('over the limit', pg_temp.due(c), 'false');
  UPDATE spend_limits SET whatsapp_stopped = FALSE, ai_stopped = TRUE WHERE account_id = pg_temp.acct();
  PERFORM pg_temp.eq('the AI limit does not stop my text', pg_temp.due(c), 'true');
  UPDATE first_replies SET kind = 'ai' WHERE id = k; PERFORM pg_temp.eq('the AI limit stops the AI', pg_temp.due(c), 'false');
  UPDATE first_replies SET kind = 'text' WHERE id = k;

  -- ---- once ----
  SELECT send_id INTO s FROM take_due_first_replies(50) WHERE contact_id = c;
  IF s IS NULL THEN RAISE EXCEPTION 'not handed out'; END IF;
  PERFORM pg_temp.eq('not handed out twice', (SELECT count(*) FROM take_due_first_replies(50))::text, '0');
  -- Looked at again just before it goes.
  PERFORM pg_temp.eq('still wanted', (SELECT count(*) FROM first_replies_due(s))::text, '1');
  UPDATE first_replies SET is_on = FALSE WHERE id = k; PERFORM pg_temp.eq('switched off meanwhile', (SELECT count(*) FROM first_replies_due(s))::text, '0');
  UPDATE first_replies SET is_on = TRUE WHERE id = k; UPDATE first_replies SET turned_on_at = now() - INTERVAL '10 days' WHERE id = k;
  UPDATE contacts SET lead_stage_id = pg_temp.stage('New') WHERE id = c; PERFORM pg_temp.eq('moved meanwhile', (SELECT count(*) FROM first_replies_due(s))::text, '0');
  UPDATE contacts SET lead_stage_id = pg_temp.stage('Interested') WHERE id = c;
  UPDATE conversations SET last_outbound_at = now() WHERE id = v; PERFORM pg_temp.eq('answered meanwhile', (SELECT count(*) FROM first_replies_due(s))::text, '0');
  UPDATE conversations SET last_outbound_at = now() - INTERVAL '4 hours' WHERE id = v;
  PERFORM settle_first_reply(s, 'no_longer_due', NULL, NULL);
  PERFORM pg_temp.eq('may still go', pg_temp.due(c), 'true');

  SELECT send_id INTO s FROM take_due_first_replies(50) WHERE contact_id = c;
  PERFORM settle_first_reply(s, 'blocked', NULL, 'WhatsApp is not connected');
  PERFORM pg_temp.eq('says why', (SELECT problem FROM first_replies WHERE id = k), 'WhatsApp is not connected');
  PERFORM pg_temp.eq('owner is told', (SELECT count(*) FROM notifications WHERE account_id = pg_temp.acct() AND type = 'first_reply_problem')::text, '1');
  PERFORM pg_temp.eq('waits a little', pg_temp.due(c), 'false');
  UPDATE first_replies SET retry_at = now() WHERE id = k;
  SELECT send_id INTO s FROM take_due_first_replies(50) WHERE contact_id = c;
  PERFORM settle_first_reply(s, 'sent', 'w1', NULL);
  PERFORM pg_temp.eq('problem gone', (SELECT problem FROM first_replies WHERE id = k), NULL);
  PERFORM pg_temp.eq('sent once', pg_temp.due(c), 'false');

  -- Moved on without a word: not a second message for the same silence.
  INSERT INTO first_replies (account_id, stage_id, is_on, send_days, send_from, send_to, body)
  VALUES (pg_temp.acct(), pg_temp.stage('New'), TRUE, days, '00:00', '23:59:59.999', 'x');
  UPDATE first_replies SET turned_on_at = now() - INTERVAL '10 days';
  UPDATE contacts SET lead_stage_id = pg_temp.stage('New') WHERE id = c;
  UPDATE conversations SET last_outbound_at = now() - INTERVAL '4 hours' WHERE id = v;
  PERFORM pg_temp.eq('one for each silence', pg_temp.due(c), 'false');

  -- Joining another account must not delete these with the old one.
  IF position('SELECT 1 FROM first_replies WHERE account_id = v_old_account_id' IN pg_get_functiondef('redeem_invitation(text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'redeem_invitation() does not look at first replies';
  END IF;

  -- Refused by WhatsApp: this person, when it just went to someone else.
  d := pg_temp.lead('5 hours');
  SELECT send_id INTO s FROM take_due_first_replies(50) WHERE contact_id = d;
  PERFORM settle_first_reply(s, 'refused', NULL, 'no');
  PERFORM pg_temp.eq('refused is kept', (SELECT error FROM first_reply_sends WHERE id = s), 'no');
END $$;

-- ---- members ----
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a1960000-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM first_replies) THEN RAISE EXCEPTION 'another account sees them'; END IF;
  BEGIN PERFORM * FROM take_due_first_replies(1); RAISE EXCEPTION 'open to members'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
