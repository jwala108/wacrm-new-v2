-- ============================================================
-- Behaviour checks for migration 089 (drip campaigns, messages on a
-- chosen day, "Needs you"). Runs in one transaction and rolls back.
-- Time passes by moving what happened into the past: go_on().
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a8900000-0000-4000-8000-000000000001', 'drip-a@ci.test'),
  ('a8900000-0000-4000-8000-000000000002', 'drip-b@ci.test');

CREATE FUNCTION pg_temp.acct() RETURNS UUID LANGUAGE sql AS
  $$ SELECT account_id FROM profiles WHERE user_id = 'a8900000-0000-4000-8000-000000000001' $$;
CREATE FUNCTION pg_temp.stage(p TEXT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT id FROM lead_stages WHERE account_id = pg_temp.acct() AND name = p $$;
CREATE SEQUENCE pg_temp.n START 15558900000;

-- A lead in "Interested" who wrote, and whom we answered.
CREATE FUNCTION pg_temp.lead(p_name TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE c UUID; v UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name, lead_stage_id)
  VALUES ('a8900000-0000-4000-8000-000000000001', pg_temp.acct(), nextval('pg_temp.n')::text, p_name, pg_temp.stage('Interested'))
  RETURNING id INTO c;
  INSERT INTO conversations (user_id, account_id, contact_id)
  VALUES ('a8900000-0000-4000-8000-000000000001', pg_temp.acct(), c) RETURNING id INTO v;
  RETURN c;
END $$;
CREATE FUNCTION pg_temp.say(p_contact UUID, p_who TEXT, p_wamid TEXT DEFAULT NULL) RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, message_id, status, created_at)
  SELECT id, p_who, 'text', 'x', p_wamid, 'sent', clock_timestamp() FROM conversations WHERE contact_id = p_contact $$;
CREATE FUNCTION pg_temp.go_on(p INTERVAL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE messages m SET created_at = m.created_at - p FROM conversations v WHERE v.id = m.conversation_id AND v.account_id = pg_temp.acct();
  UPDATE conversations SET last_inbound_at = last_inbound_at - p, last_outbound_at = last_outbound_at - p, ai_paused_at = ai_paused_at - p, team_promised_at = team_promised_at - p, nothing_to_answer_at = nothing_to_answer_at - p WHERE account_id = pg_temp.acct();
  UPDATE contacts SET created_at = created_at - p WHERE account_id = pg_temp.acct();
  UPDATE drip_campaigns SET turned_on_at = turned_on_at - p WHERE account_id = pg_temp.acct();
  UPDATE drip_enrollments SET next_at = next_at - p, started_at = started_at - p, ended_at = ended_at - p, claimed_at = claimed_at - p WHERE account_id = pg_temp.acct();
  UPDATE drip_sends SET created_at = created_at - p WHERE account_id = pg_temp.acct();
  UPDATE follow_ups SET send_at = send_at - p, created_at = created_at - p, sent_at = sent_at - p, claimed_at = claimed_at - p WHERE account_id = pg_temp.acct();
  UPDATE needs_you SET created_at = created_at - p, nudged_at = nudged_at - p, resolved_at = resolved_at - p WHERE account_id = pg_temp.acct();
  UPDATE tasks SET due_at = due_at - p WHERE account_id = pg_temp.acct();
  UPDATE notifications SET created_at = created_at - p WHERE account_id = pg_temp.acct();
  SET LOCAL session_replication_role = origin;
END $$;
-- Check, take and send whatever is due, as the app does. Returns how many.
CREATE FUNCTION pg_temp.run(p_outcome TEXT DEFAULT 'sent') RETURNS INT LANGUAGE plpgsql AS $$
DECLARE r RECORD; n INT := 0; w TEXT;
BEGIN
  PERFORM check_follow_ups();
  FOR r IN SELECT * FROM take_due_drips(100) LOOP
    n := n + 1; w := 'w-' || r.send_id;
    IF p_outcome = 'sent' THEN PERFORM pg_temp.say(r.contact_id, 'bot', w); END IF;
    PERFORM settle_drip_send(r.send_id, p_outcome, w, 'because');
  END LOOP;
  RETURN n;
END $$;
CREATE FUNCTION pg_temp.need(p UUID) RETURNS TEXT LANGUAGE sql AS
  $$ SELECT reason FROM needs_you WHERE contact_id = p AND resolved_at IS NULL $$;
CREATE FUNCTION pg_temp.state(p UUID) RETURNS TEXT LANGUAGE sql AS
  $$ SELECT status || ':' || step || coalesce(':' || end_reason, '') FROM drip_enrollments WHERE contact_id = p ORDER BY started_at DESC, status = 'waiting' DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

DO $$
DECLARE
  a UUID := pg_temp.acct();
  msg JSONB := '{"template":"nudge","language":"en","variables":{"1":{"type":"field","value":"name"}}}';
  k UUID; c UUID; d UUID; e UUID; old_lead UUID; old_waiting UUID; n INT; t TEXT;
BEGIN
  INSERT INTO message_templates (user_id, account_id, name, language, body_text, status) VALUES
    ('a8900000-0000-4000-8000-000000000001', a, 'nudge', 'en', 'Hi {{1}}', 'APPROVED'),
    ('a8900000-0000-4000-8000-000000000001', a, 'waiting', 'en', 'Hi', 'PENDING');

  -- ---- sending hours ----
  PERFORM pg_temp.eq('Saturday evening goes to Monday', next_open_time('2026-12-26 20:00+05:30', '{1,2,3,4,5}', '10:00', '19:00', 'Asia/Kolkata')::text,
    ('2026-12-28 10:00+05:30'::timestamptz)::text);
  PERFORM pg_temp.eq('early goes to opening', next_open_time('2026-12-28 07:00+05:30', '{1}', '10:00', '19:00', 'Asia/Kolkata')::text,
    ('2026-12-28 10:00+05:30'::timestamptz)::text);
  PERFORM pg_temp.eq('open stays', next_open_time('2026-12-28 11:07+05:30', '{1}', '10:00', '19:00', 'Asia/Kolkata')::text,
    ('2026-12-28 11:07+05:30'::timestamptz)::text);

  -- ---- turning on needs everything ----
  INSERT INTO drip_campaigns (account_id, name, send_days, send_from, send_to)
  VALUES (a, 'Main', '{0,1,2,3,4,5,6}', '00:00', '24:00') RETURNING id INTO k;
  BEGIN UPDATE drip_campaigns SET status = 'on' WHERE id = k; RAISE EXCEPTION 'turned on empty';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE drip_campaigns SET stage_ids = ARRAY[pg_temp.stage('Interested')],
    steps = jsonb_build_array(jsonb_build_object('wait_days', 1, 'message', msg || '{"template":"waiting"}')) WHERE id = k;
  BEGIN UPDATE drip_campaigns SET status = 'on' WHERE id = k; RAISE EXCEPTION 'turned on with an unapproved template';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE drip_campaigns SET steps = jsonb_build_array(
    jsonb_build_object('wait_days', 1, 'message', msg), jsonb_build_object('wait_days', 3, 'message', msg)) WHERE id = k;

  old_lead := pg_temp.lead('old'); PERFORM pg_temp.say(old_lead, 'customer'); PERFORM pg_temp.say(old_lead, 'agent');
  old_waiting := pg_temp.lead('old waiting'); PERFORM pg_temp.say(old_waiting, 'customer');
  PERFORM pg_temp.go_on('5 days');
  UPDATE drip_campaigns SET status = 'on' WHERE id = k;

  -- ---- the plain course: both messages, then "Needs you" ----
  c := pg_temp.lead('quiet'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.eq('nothing yet', pg_temp.run()::text, '0');
  PERFORM pg_temp.go_on('23 hours'); PERFORM pg_temp.eq('still nothing', pg_temp.run()::text, '0');
  PERFORM pg_temp.go_on('2 hours'); PERFORM pg_temp.eq('first message', pg_temp.run()::text, '1');
  PERFORM pg_temp.eq('old lead left out', pg_temp.state(old_lead), NULL);
  PERFORM pg_temp.eq('only once', pg_temp.run()::text, '0');
  PERFORM pg_temp.go_on('2 days'); PERFORM pg_temp.eq('not before 3 days', pg_temp.run()::text, '0');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.eq('second message', pg_temp.run()::text, '1');
  PERFORM pg_temp.eq('waits for an answer', pg_temp.state(c), 'waiting:2');
  PERFORM pg_temp.go_on('49 hours'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('ended', pg_temp.state(c), 'ended:2:no_reply');
  PERFORM pg_temp.eq('needs you', pg_temp.need(c), 'no_reply');
  PERFORM pg_temp.eq('told', (SELECT count(*) FROM notifications WHERE contact_id = c AND type = 'needs_you')::text, '1');
  -- The nudge a day later, one line per person.
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('nudged', (SELECT string_agg(body, ',') FROM notifications WHERE account_id = a AND type = 'needs_you' AND contact_id IS NULL), '1');
  -- A person writes: off the list. Quiet again too soon: back on it.
  PERFORM pg_temp.say(c, 'agent'); PERFORM pg_temp.eq('resolved', pg_temp.need(c), NULL);
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.eq('no restart', pg_temp.run()::text, '0');
  PERFORM pg_temp.eq('quiet again', pg_temp.need(c), 'quiet_again');
  -- After 30 days it may start over.
  PERFORM pg_temp.say(c, 'agent'); PERFORM pg_temp.go_on('31 days'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('starts over', pg_temp.state(c), 'waiting:1');
  UPDATE contacts SET lead_stage_id = pg_temp.stage('Customer') WHERE id = c;
  PERFORM pg_temp.eq('closed ends it', pg_temp.state(c), 'ended:1:stage');
  PERFORM pg_temp.eq('closed needs nobody', pg_temp.need(c), NULL);

  -- ---- waiting for an answer since before it was turned on ----
  UPDATE contacts SET lead_stage_id = pg_temp.stage('Lost') WHERE id = old_lead;
  PERFORM pg_temp.run(); PERFORM pg_temp.eq('left out', pg_temp.need(old_waiting), NULL);
  UPDATE drip_campaigns SET include_quiet = TRUE WHERE id = k;
  PERFORM pg_temp.run(); PERFORM pg_temp.eq('included', pg_temp.need(old_waiting), 'unanswered');
  PERFORM pg_temp.eq('gets no message', pg_temp.state(old_waiting), NULL);
  UPDATE drip_campaigns SET include_quiet = FALSE WHERE id = k;
  UPDATE contacts SET lead_stage_id = pg_temp.stage('Lost') WHERE id = old_waiting;

  -- ---- a reply stops it, and an unanswered one is flagged ----
  c := pg_temp.lead('replier'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run(); PERFORM pg_temp.say(c, 'customer');
  PERFORM pg_temp.eq('replied', pg_temp.state(c), 'replied:1');
  PERFORM pg_temp.run(); PERFORM pg_temp.eq('not at once', pg_temp.need(c), NULL);
  PERFORM pg_temp.go_on('61 minutes'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('unanswered', pg_temp.need(c), 'unanswered');
  PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.eq('writing again does not hide it', pg_temp.need(c), 'unanswered');
  -- Choosing a day settles it, taking the day away brings it back.
  INSERT INTO follow_ups (account_id, contact_id, send_at, message, set_by, created_at)
  VALUES (a, c, now() + interval '9 days', msg, 'member', clock_timestamp());
  PERFORM pg_temp.go_on('61 minutes');
  PERFORM pg_temp.run(); PERFORM pg_temp.eq('a day settles it', pg_temp.need(c), NULL);
  UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = c;
  PERFORM pg_temp.run(); PERFORM pg_temp.eq('no day, back again', pg_temp.need(c), 'unanswered');
  PERFORM pg_temp.say(c, 'bot'); PERFORM pg_temp.run(); PERFORM pg_temp.eq('answered', pg_temp.need(c), NULL);

  -- ---- a team message restarts the wait ----
  c := pg_temp.lead('team'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run(); PERFORM pg_temp.go_on('2 days'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('2 days'); PERFORM pg_temp.run(); PERFORM pg_temp.eq('waits longer', pg_temp.state(c), 'waiting:1');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run(); PERFORM pg_temp.eq('then goes', pg_temp.state(c), 'waiting:2');
  UPDATE contacts SET opted_out_at = now() WHERE id = c;
  PERFORM pg_temp.eq('opted out', pg_temp.state(c) || pg_temp.need(c), 'ended:2:opted_outopted_out');

  -- ---- STOP as a reply ----
  c := pg_temp.lead('stop'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run(); PERFORM pg_temp.say(c, 'customer');
  UPDATE contacts SET opted_out_at = now() WHERE id = c; PERFORM pg_temp.say(c, 'bot'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('stop', pg_temp.state(c) || ' ' || pg_temp.need(c), 'ended:1:opted_out opted_out');

  -- ---- not delivered: one retry a day later, then a person ----
  c := pg_temp.lead('undelivered'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run();
  UPDATE messages SET status = 'failed' WHERE message_id = (SELECT s.wamid FROM drip_sends s JOIN drip_enrollments x ON x.id = s.enrollment_id WHERE x.contact_id = c);
  PERFORM pg_temp.eq('back a step', pg_temp.state(c), 'waiting:0');
  PERFORM pg_temp.eq('not at once', pg_temp.run()::text, '0');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.eq('second try', pg_temp.run('failed')::text, '1');
  PERFORM pg_temp.eq('person', pg_temp.state(c) || ' ' || pg_temp.need(c), 'ended:0:failed not_delivered');

  -- ---- a fault that is not about the person ----
  c := pg_temp.lead('blocked'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run('refused');
  PERFORM pg_temp.eq('kept', pg_temp.state(c), 'waiting:0');
  PERFORM pg_temp.eq('problem shown', (SELECT problem FROM drip_campaigns WHERE id = k), 'because');
  PERFORM pg_temp.eq('owner told', (SELECT count(*) FROM notifications WHERE account_id = a AND type = 'drip_problem')::text, '1');
  PERFORM pg_temp.go_on('2 hours'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('sent later', pg_temp.state(c) || coalesce((SELECT problem FROM drip_campaigns WHERE id = k), ''), 'waiting:1');

  -- ---- the app died in the middle: never twice ----
  PERFORM pg_temp.go_on('73 hours'); PERFORM * FROM take_due_drips(100);
  PERFORM pg_temp.go_on('16 minutes'); PERFORM pg_temp.eq('not again', pg_temp.run()::text, '0');
  PERFORM pg_temp.eq('uncertain', pg_temp.need(c), 'not_delivered');

  -- ---- turned off: nothing goes; on again: it goes on ----
  c := pg_temp.lead('off'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run();
  UPDATE drip_campaigns SET status = 'off' WHERE id = k;
  PERFORM pg_temp.go_on('4 days'); PERFORM pg_temp.eq('off', pg_temp.run()::text, '0');
  UPDATE drip_campaigns SET status = 'on' WHERE id = k; PERFORM pg_temp.eq('on', pg_temp.run()::text, '1');

  -- ---- a handover message is not an answer ----
  c := pg_temp.lead('handover'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'bot');
  UPDATE conversations SET ai_autoreply_disabled = TRUE, ai_handoff_summary = 's' WHERE contact_id = c;
  -- The trigger stamps now(), which stands still in this transaction.
  UPDATE conversations SET ai_paused_at = clock_timestamp(), team_promised_at = clock_timestamp() WHERE contact_id = c;
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('no campaign', pg_temp.state(c), NULL); PERFORM pg_temp.eq('handover', pg_temp.need(c), 'unanswered');

  -- ---- moved to a stage outside the campaign; no contact for 14 days ----
  c := pg_temp.lead('stage'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run();
  UPDATE contacts SET lead_stage_id = pg_temp.stage('Qualified') WHERE id = c;
  PERFORM pg_temp.eq('left', pg_temp.state(c), 'ended:1:stage');
  d := pg_temp.lead('never'); DELETE FROM conversations WHERE contact_id = d;
  PERFORM pg_temp.go_on('13 days'); PERFORM pg_temp.run(); PERFORM pg_temp.eq('13 days', pg_temp.need(d), NULL);
  PERFORM pg_temp.go_on('2 days'); PERFORM pg_temp.run();
  PERFORM pg_temp.eq('no contact', pg_temp.need(c) || ' ' || pg_temp.need(d), 'no_contact no_contact');

  -- ---- a day the customer named ----
  c := pg_temp.lead('dated'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM pg_temp.eq('off by default', ai_set_follow_up(c, now() + interval '7 days', 'in a week'), 'off');
  INSERT INTO follow_up_settings (account_id, enabled, message) VALUES (a, TRUE, msg);
  PERFORM pg_temp.go_on('25 hours'); PERFORM pg_temp.run(); PERFORM pg_temp.say(c, 'customer');
  PERFORM pg_temp.eq('set', ai_set_follow_up(c, now() + interval '7 days', 'in a week'), 'set'); PERFORM pg_temp.say(c, 'bot');
  PERFORM pg_temp.eq('the later day counts', ai_set_follow_up(c, now() + interval '10 days', 'in ten days'), 'set');
  PERFORM pg_temp.eq('one only', (SELECT count(*) FROM follow_ups WHERE contact_id = c AND status = 'waiting')::text, '1');
  PERFORM pg_temp.go_on('9 days'); PERFORM pg_temp.eq('campaign holds back', pg_temp.run()::text, '0');
  PERFORM pg_temp.eq('not yet', (SELECT count(*) FROM take_due_follow_ups(10))::text, '0');
  PERFORM pg_temp.go_on('25 hours');
  SELECT follow_up_id INTO e FROM take_due_follow_ups(10); PERFORM settle_follow_up(e, 'sent', 'w-f1', NULL); PERFORM pg_temp.say(c, 'bot', 'w-f1');
  PERFORM pg_temp.eq('sent', (SELECT status FROM follow_ups WHERE id = e), 'sent');
  PERFORM pg_temp.eq('once', (SELECT count(*) FROM take_due_follow_ups(10))::text, '0');
  UPDATE drip_campaigns SET status = 'off' WHERE id = k;
  PERFORM pg_temp.go_on('49 hours'); PERFORM pg_temp.run(); PERFORM pg_temp.eq('no answer', pg_temp.need(c), 'date_no_reply');

  -- ---- already talking that day ----
  c := pg_temp.lead('talking'); PERFORM pg_temp.say(c, 'customer'); PERFORM pg_temp.say(c, 'agent');
  PERFORM ai_set_follow_up(c, now() + interval '2 days', 'x'); PERFORM pg_temp.go_on('49 hours'); PERFORM pg_temp.say(c, 'customer');
  PERFORM pg_temp.eq('no template', (SELECT count(*) FROM take_due_follow_ups(10))::text, '0');
  PERFORM pg_temp.eq('told', pg_temp.need(c), 'already_chatting');

  PERFORM set_config('ci.k', k::text, true); PERFORM set_config('ci.c', c::text, true);
END $$;

-- ---- as a signed-in member -------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"a8900000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  c UUID := current_setting('ci.c')::uuid; k UUID := current_setting('ci.k')::uuid;
  msg JSONB := '{"template":"nudge","language":"en"}';
BEGIN
  PERFORM schedule_follow_up(c, now() + interval '3 days', msg);
  IF next_follow_up(c)->>'set_by' <> 'member' THEN RAISE EXCEPTION 'box is wrong: %', next_follow_up(c); END IF;
  BEGIN PERFORM schedule_follow_up(c, now() - interval '1 day', msg); RAISE EXCEPTION 'a past day was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT count(*) FROM needs_you) = 0 OR (SELECT count(*) FROM drip_enrollments) = 0 THEN RAISE EXCEPTION 'member sees nothing'; END IF;
  IF (SELECT count(*) FROM drip_step_results(k)) <> 2 THEN RAISE EXCEPTION 'results are missing'; END IF;
  UPDATE drip_campaigns SET turned_on_at = NULL, name = 'Renamed' WHERE id = k;
  IF (SELECT turned_on_at IS NULL OR name <> 'Renamed' FROM drip_campaigns WHERE id = k) THEN RAISE EXCEPTION 'editing is wrong'; END IF;
  BEGIN PERFORM ai_set_follow_up(c, now() + interval '1 day', 'x'); RAISE EXCEPTION 'a member can act as the AI';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM needs_you; RAISE EXCEPTION 'a member can empty the list';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$
DECLARE c UUID := current_setting('ci.c')::uuid;
BEGIN
  PERFORM pg_temp.eq('a person''s day stays', ai_set_follow_up(c, now() + interval '9 days', 'later'), 'kept');
  PERFORM pg_temp.eq('told', pg_temp.need(c), 'other_date');
  UPDATE contacts SET lead_stage_id = pg_temp.stage('Lost') WHERE id = c;
  IF EXISTS (SELECT 1 FROM follow_ups WHERE contact_id = c AND status = 'waiting') THEN RAISE EXCEPTION 'closed lead still gets a message'; END IF;
END $$;

-- ---- another account ---------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"a8900000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM drip_campaigns) OR EXISTS (SELECT 1 FROM drip_enrollments) OR EXISTS (SELECT 1 FROM needs_you)
     OR EXISTS (SELECT 1 FROM follow_ups) OR EXISTS (SELECT 1 FROM drip_step_results(current_setting('ci.k')::uuid)) THEN
    RAISE EXCEPTION 'another account can see this one';
  END IF;
  IF next_follow_up(current_setting('ci.c')::uuid) IS NOT NULL THEN RAISE EXCEPTION 'another account sees the box'; END IF;
  BEGIN PERFORM cancel_follow_up(current_setting('ci.c')::uuid); RAISE EXCEPTION 'another account can cancel';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

ROLLBACK;
