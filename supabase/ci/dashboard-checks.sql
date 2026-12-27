-- ============================================================
-- Behaviour checks for migrations 092, 096 and 097 (lead_progress, inbox_rows "need",
-- dashboard_board, ad_leads, dashboard_today, dashboard_leads). Runs in one transaction and rolls back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('ab000000-0000-4000-8000-000000000001', 'board-a@ci.test'),
  ('ab000000-0000-4000-8000-000000000002', 'board-b@ci.test');

CREATE FUNCTION pg_temp.me(p_user TEXT DEFAULT 'ab000000-0000-4000-8000-000000000001') RETURNS VOID LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.acct() RETURNS UUID LANGUAGE sql AS
  $$ SELECT account_id FROM profiles WHERE user_id = 'ab000000-0000-4000-8000-000000000001' $$;
CREATE FUNCTION pg_temp.stage(p_kind TEXT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT id FROM lead_stages WHERE account_id = pg_temp.acct() AND kind = p_kind ORDER BY position LIMIT 1 $$;
CREATE SEQUENCE pg_temp.n START 15559000000;
CREATE FUNCTION pg_temp.lead(p_name TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE c UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name, lead_stage_id)
  VALUES ('ab000000-0000-4000-8000-000000000001', pg_temp.acct(), nextval('pg_temp.n')::text, p_name, pg_temp.stage('open'))
  RETURNING id INTO c;
  INSERT INTO conversations (user_id, account_id, contact_id)
  VALUES ('ab000000-0000-4000-8000-000000000001', pg_temp.acct(), c);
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

CREATE FUNCTION pg_temp.named(p_name TEXT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT id FROM lead_stages WHERE account_id = pg_temp.acct() AND name = p_name $$;
CREATE FUNCTION pg_temp.move(p UUID, p_stage TEXT) RETURNS VOID LANGUAGE sql AS
  $$ UPDATE contacts SET lead_stage_id = pg_temp.named(p_stage) WHERE id = p $$;
CREATE FUNCTION pg_temp.from_ad(p UUID, p_ad TEXT, p_ago INTERVAL DEFAULT '1 minute') RETURNS VOID LANGUAGE sql AS
  $$ UPDATE contacts SET lead_source = 'meta', referral_source = jsonb_build_object('source_type', 'ad', 'source_id', p_ad, 'headline', 'H ' || p_ad),
       ctwa_clid = 'clid', referral_received_at = now() - p_ago WHERE id = p $$;
CREATE FUNCTION pg_temp.today() RETURNS DATE LANGUAGE sql AS
  $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;
CREATE FUNCTION pg_temp.b(p_days INTEGER DEFAULT 7) RETURNS JSONB LANGUAGE sql AS
  $$ SELECT dashboard_board(pg_temp.today() - p_days + 1, pg_temp.today(), 'Asia/Kolkata') $$;
CREATE FUNCTION pg_temp.ads(p_days INTEGER) RETURNS JSONB LANGUAGE sql AS
  $$ SELECT ad_leads(pg_temp.today() - p_days + 1, pg_temp.today(), 'Asia/Kolkata') $$;
CREATE FUNCTION pg_temp.funnel() RETURNS TEXT LANGUAGE sql AS
  $$ SELECT string_agg(x->>'name' || ' ' || (x->>'count'), ', ') FROM jsonb_array_elements(pg_temp.b()->'funnel'->'stages') x $$;
CREATE FUNCTION pg_temp.asides() RETURNS TEXT LANGUAGE sql AS
  $$ SELECT string_agg(x->>'name' || ' ' || (x->>'count'), ', ') FROM jsonb_array_elements(pg_temp.b()->'funnel'->'asides') x $$;
CREATE FUNCTION pg_temp.need(p TEXT) RETURNS TEXT LANGUAGE sql AS
  $$ SELECT coalesce(pg_temp.b()->'needs'->p->>'count', '0') $$;

DO $$
DECLARE
  a UUID; b UUID; c UUID; d UUID; v JSONB; n INTEGER;
BEGIN
  PERFORM pg_temp.me();
  PERFORM pg_temp.eq('no leads', pg_temp.funnel(), 'New 0, Interested 0, Qualified 0, Customer 0');
  PERFORM pg_temp.eq('asides', pg_temp.asides(), 'Lost 0, Junk 0');

  -- ---- the funnel ----
  a := pg_temp.lead('stays'); b := pg_temp.lead('qualified, then lost'); c := pg_temp.lead('straight to customer');
  PERFORM pg_temp.move(b, 'Qualified'); PERFORM pg_temp.move(b, 'Lost');
  UPDATE contacts SET lead_value = 500 WHERE id = c; PERFORM pg_temp.move(c, 'Customer');
  PERFORM pg_temp.eq('lost still counts, customer counts everywhere', pg_temp.funnel(), 'New 3, Interested 2, Qualified 2, Customer 1');
  PERFORM pg_temp.eq('beside it', pg_temp.asides(), 'Lost 1, Junk 0');
  PERFORM pg_temp.eq('sales', pg_temp.b()->'funnel'->>'sales', '500.00');
  PERFORM pg_temp.move(c, 'Interested');
  PERFORM pg_temp.eq('moved back by hand', pg_temp.funnel(), 'New 3, Interested 2, Qualified 1, Customer 0');
  PERFORM pg_temp.move(c, 'Customer');
  INSERT INTO lead_stages (account_id, name, position, kind) VALUES (pg_temp.acct(), 'Busy', 9, 'open');
  PERFORM pg_temp.move(a, 'Busy');
  PERFORM pg_temp.eq('a stage after the sale is no step', pg_temp.funnel(), 'New 3, Interested 2, Qualified 2, Customer 1');
  PERFORM pg_temp.eq('but is shown', pg_temp.asides(), 'Lost 1, Junk 0, Busy 1');
  INSERT INTO lead_stages (account_id, name, position, kind) VALUES (pg_temp.acct(), 'Demo', 2, 'open');
  PERFORM pg_temp.eq('a new stage on the way', (jsonb_array_length(pg_temp.b()->'funnel'->'stages'))::text, '5');
  DELETE FROM lead_stages WHERE id = pg_temp.named('Demo');

  -- ---- new leads ----
  UPDATE contacts SET created_at = now() - INTERVAL '10 days' WHERE id = a;
  v := pg_temp.b()->'leads';
  PERFORM pg_temp.eq('this period', v->>'total', '2');
  PERFORM pg_temp.eq('the one before', v->>'before', '1');
  PERFORM pg_temp.eq('bars add up', (SELECT sum(x::int)::text FROM jsonb_array_elements_text(v->'now') x), '2');
  PERFORM pg_temp.eq('bars before add up', (SELECT sum(x::int)::text FROM jsonb_array_elements_text(v->'prev') x), '1');
  PERFORM pg_temp.eq('added by hand', v->'sources'->>'added', '2');
  PERFORM pg_temp.eq('30 days', pg_temp.b(30)->'leads'->>'total', '3');
  PERFORM pg_temp.eq('90 days', (SELECT sum(x::int)::text FROM jsonb_array_elements_text(pg_temp.b(90)->'leads'->'now') x), '3');
  PERFORM pg_temp.eq('today has 8 bars', jsonb_array_length(pg_temp.b(1)->'bars')::text, '8');

  -- ---- what a chat needs ----
  d := pg_temp.lead('waits'); PERFORM pg_temp.say(d, 'customer', '1 hour');
  PERFORM pg_temp.eq('reply', pg_temp.r(d)->>'need', 'reply');
  UPDATE conversations SET ai_autoreply_disabled = TRUE, ai_handoff_summary = 'asks for a person' WHERE contact_id = d;
  UPDATE conversations SET ai_paused_at = now() - INTERVAL '30 minutes', team_promised_at = now() - INTERVAL '30 minutes' WHERE contact_id = d;
  PERFORM pg_temp.eq('the bot gave up', pg_temp.r(d)->>'need', 'help');
  PERFORM pg_temp.eq('counted', pg_temp.need('help'), '1');
  PERFORM pg_temp.eq('by name', pg_temp.b()->'needs'->'help'->'names'->>0, 'waits');
  PERFORM pg_temp.say(d, 'agent', '20 minutes'); PERFORM pg_temp.eq('answered', pg_temp.r(d)->>'need', NULL);
  PERFORM pg_temp.say(d, 'customer', '10 minutes');
  PERFORM pg_temp.eq('a person already took over', pg_temp.r(d)->>'need', 'reply');
  PERFORM pg_temp.say(d, 'agent', '5 minutes', 'failed'); PERFORM pg_temp.eq('one thing per chat', pg_temp.r(d)->>'need', 'reply');
  d := pg_temp.lead('failed'); PERFORM pg_temp.say(d, 'agent', '5 minutes', 'failed');
  PERFORM pg_temp.eq('not delivered', pg_temp.r(d)->>'need', 'failed');
  INSERT INTO tasks (account_id, contact_id, title, due_at) VALUES (pg_temp.acct(), d, 'call', now() - INTERVAL '1 hour');
  PERFORM pg_temp.eq('late', pg_temp.r(d)->>'need', 'late');
  PERFORM pg_temp.eq('late in the plan', pg_temp.b()->'plan'->>'late', '1');
  PERFORM pg_temp.move(d, 'Junk'); PERFORM pg_temp.eq('closed lead', pg_temp.r(d)->>'need', NULL);

  -- ---- replies ----
  d := pg_temp.lead('talks'); PERFORM pg_temp.say(d, 'customer', '50 minutes'); PERFORM pg_temp.say(d, 'customer', '45 minutes');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, ai_generated, created_at)
  SELECT id, 'bot', 'text', 'x', 'delivered', TRUE, now() - INTERVAL '40 minutes' FROM conversations WHERE contact_id = d;
  v := pg_temp.b()->'replies';
  PERFORM pg_temp.eq('bot answers', (SELECT sum(x::int)::text FROM jsonb_array_elements_text(v->'bot') x), '1');
  PERFORM pg_temp.eq('counted from the first question', round((v->>'botMinutes')::numeric)::text, '10');
  PERFORM pg_temp.eq('last hour', pg_temp.b()->'status'->'bot'->'hours'->>23, '1');

  -- ---- ads ----
  PERFORM pg_temp.from_ad(b, '111'); PERFORM pg_temp.from_ad(c, '111'); PERFORM pg_temp.from_ad(a, '222', '20 days');
  v := pg_temp.ads(7);
  PERFORM pg_temp.eq('best first', v->'ads'->0->>'id', '111');
  PERFORM pg_temp.eq('reached', v->'ads'->0->>'reached', '[2, 2, 2, 1]');
  PERFORM pg_temp.eq('won and lost', (v->'ads'->0->>'won') || (v->'ads'->0->>'lost'), '11');
  PERFORM pg_temp.eq('an ad without new leads is known', v->'ads'->1->>'leads', '0');
  PERFORM pg_temp.eq('in 30 days', pg_temp.ads(30)->'ads'->1->>'leads', '1');
  PERFORM pg_temp.eq('from ads', pg_temp.b()->'leads'->'sources'->>'meta', '2');
  UPDATE lead_stages SET target_cost = 180 WHERE id = pg_temp.named('New');
  PERFORM pg_temp.eq('target', pg_temp.ads(7)->'stages'->0->>'target', '180.00');
  BEGIN UPDATE lead_stages SET target_cost = 0 WHERE id = pg_temp.named('New'); RAISE EXCEPTION 'took a target of 0';
  EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM ad_leads(pg_temp.today(), pg_temp.today(), 'not/a zone');
  BEGIN PERFORM ad_leads(pg_temp.today(), pg_temp.today() - 1, 'UTC'); RAISE EXCEPTION 'took a period backwards';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- ---- today ----
  v := dashboard_today(pg_temp.today() - 6, pg_temp.today(), 'Asia/Kolkata');
  PERFORM pg_temp.eq('a goal is not set', v->'goal'->>'goal', NULL);
  PERFORM pg_temp.eq('every stage has a colour', (SELECT count(*)::text FROM jsonb_object_keys(v->'colors')),
    (SELECT count(*)::text FROM lead_stages WHERE account_id = pg_temp.acct()));
  PERFORM pg_temp.eq('step 1 lists every lead', (SELECT count(*)::text FROM dashboard_leads(pg_temp.today() - 6, pg_temp.today(), 1, 'Asia/Kolkata')),
    pg_temp.b()->'funnel'->'stages'->0->>'count');
  PERFORM pg_temp.eq('step 2 lists those who came that far', (SELECT count(*)::text FROM dashboard_leads(pg_temp.today() - 6, pg_temp.today(), 2, 'Asia/Kolkata')),
    pg_temp.b()->'funnel'->'stages'->1->>'count');
  d := pg_temp.lead('waits long'); PERFORM pg_temp.say(d, 'customer', '3 hours');
  n := (v->'waiting'->>'count')::int;
  v := dashboard_today(pg_temp.today() - 6, pg_temp.today(), 'Asia/Kolkata');
  PERFORM pg_temp.eq('waits over an hour', v->'waiting'->>'count', (n + 1)::text);
  UPDATE accounts SET sales_goal = 5000 WHERE id = pg_temp.acct();
  PERFORM pg_temp.eq('goal', dashboard_today(pg_temp.today(), pg_temp.today(), 'Asia/Kolkata')->'goal'->>'goal', '5000');
  BEGIN UPDATE accounts SET sales_goal = 0 WHERE id = pg_temp.acct(); RAISE EXCEPTION 'took a goal of 0';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- ---- a period that is over ----
  UPDATE contacts SET created_at = t.at, referral_received_at = t.at
  FROM (VALUES (a, '2026-01-04 18:29+00'::timestamptz), (b, '2026-01-04 18:30+00'), (c, '2026-01-06 18:29+00')) x(id, at)
  CROSS JOIN LATERAL (SELECT current_date - 40 + (x.at - '2026-01-05 00:00+00') AS at) t WHERE contacts.id = x.id;
  v := dashboard_board(current_date - 40, current_date - 39, 'Asia/Kolkata');
  PERFORM pg_temp.eq('both ends in the viewer''s day', v->'leads'->>'total', '2');
  PERFORM pg_temp.eq('one lead a day', v->'leads'->>'now', '[1, 1]');
  PERFORM pg_temp.eq('all of the period before', v->'leads'->>'before', '1');
  PERFORM pg_temp.eq('nothing said then', v->'replies'->>'bot', '[0, 0]');
  PERFORM pg_temp.eq('ads', ad_leads(current_date - 40, current_date - 39, 'Asia/Kolkata')->'ads'->0->>'leads', '2');
  PERFORM pg_temp.eq('stages beside the path', (SELECT string_agg(x->>'name', ', ') FROM jsonb_array_elements(ad_leads(current_date - 40, current_date - 39)->'others') x),
    (SELECT string_agg(name, ', ' ORDER BY place) FROM lead_steps((SELECT account_id FROM contacts WHERE id = a)) WHERE step IS NULL));
  PERFORM pg_temp.eq('sources', (SELECT sum(won + talking + lost)::text
    FROM lead_source_results(current_date - 40, current_date - 39, 'Asia/Kolkata')), '2');
  FOR n IN SELECT unnest(ARRAY[2, 7, 10, 11, 14, 31, 365]) LOOP
    PERFORM pg_temp.eq(n || ' days fit the bars', (jsonb_array_length(pg_temp.b(n)->'bars') BETWEEN 2 AND 10)::text, 'true');
  END LOOP;

  -- ---- other accounts, and the inner functions ----
  PERFORM pg_temp.me('ab000000-0000-4000-8000-000000000002');
  PERFORM pg_temp.eq('sees nothing', (pg_temp.b()->'leads'->>'total') || jsonb_array_length(pg_temp.ads(7)->'ads')::text, '00');
  PERFORM pg_temp.eq('no one else''s people', (SELECT count(*)::text FROM dashboard_leads(pg_temp.today() - 6, pg_temp.today(), 1, 'UTC')), '0');
  IF has_function_privilege('authenticated', 'lead_progress(uuid, timestamptz)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'lead_steps(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'any account can be read'; END IF;
  RAISE NOTICE 'dashboard checks passed';
END $$;
ROLLBACK;
