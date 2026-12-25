-- ============================================================
-- Behaviour checks for migration 072 (lead stage templates, history,
-- sending rules). Runs inside one transaction and rolls back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a7200000-0000-4000-8000-000000000001', 'stages-a@ci.test');

DO $$
DECLARE
  v_a UUID;
  v_names TEXT;
BEGIN
  SELECT account_id INTO v_a FROM profiles WHERE user_id = 'a7200000-0000-4000-8000-000000000001';
  IF v_a IS NULL THEN
    RAISE EXCEPTION 'signup trigger did not create an account';
  END IF;
  PERFORM set_config('ci.account', v_a::text, true);

  SELECT string_agg(name || ':' || coalesce(meta_event, '-'), ',' ORDER BY position)
  INTO v_names FROM lead_stages WHERE account_id = v_a;
  IF v_names IS DISTINCT FROM
     'New:-,Interested:LeadSubmitted,Qualified:QualifiedLead,Customer:Purchase,Lost:-,Junk:-' THEN
    RAISE EXCEPTION 'new accounts did not get the 072 default stages, got %', v_names;
  END IF;

  INSERT INTO contacts (id, user_id, account_id, phone)
  VALUES ('c7200000-0000-4000-8000-00000000000a', 'a7200000-0000-4000-8000-000000000001', v_a, '15557200001'),
         ('c7200000-0000-4000-8000-00000000000b', 'a7200000-0000-4000-8000-000000000001', v_a, '15557200002');

  -- Sending rules: fixed mode needs a value.
  BEGIN
    INSERT INTO meta_capi_config (account_id, value_mode) VALUES (v_a, 'fixed');
    RAISE EXCEPTION 'value_mode fixed was accepted without a fixed_value';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO meta_capi_config (account_id, value_mode) VALUES (v_a, 'bogus');
    RAISE EXCEPTION 'an unknown value_mode was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO meta_capi_config (account_id, value_mode, fixed_value) VALUES (v_a, 'fixed', 2500);
  IF (SELECT skip_backward_moves FROM meta_capi_config WHERE account_id = v_a) IS NOT TRUE
     OR (SELECT confirm_before_send FROM meta_capi_config WHERE account_id = v_a) IS NOT FALSE THEN
    RAISE EXCEPTION 'sending rule defaults are wrong';
  END IF;
END;
$$;

-- ---- history, written as the signed-in member -------------------------
SELECT set_config('request.jwt.claims', '{"sub":"a7200000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
  v_row lead_stage_history%ROWTYPE;
BEGIN
  UPDATE contacts
  SET lead_stage_id = (SELECT id FROM lead_stages WHERE account_id = v_a AND name = 'Qualified')
  WHERE id = 'c7200000-0000-4000-8000-00000000000a';

  SELECT * INTO v_row FROM lead_stage_history WHERE contact_id = 'c7200000-0000-4000-8000-00000000000a';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a stage change was not recorded in lead_stage_history';
  END IF;
  IF v_row.from_stage_name IS DISTINCT FROM 'New' OR v_row.to_stage_name IS DISTINCT FROM 'Qualified'
     OR v_row.changed_by IS DISTINCT FROM 'a7200000-0000-4000-8000-000000000001'::uuid THEN
    RAISE EXCEPTION 'history row is wrong: % -> % by %', v_row.from_stage_name, v_row.to_stage_name, v_row.changed_by;
  END IF;

  -- An unrelated update writes no history.
  UPDATE contacts SET name = 'Renamed' WHERE id = 'c7200000-0000-4000-8000-00000000000a';
  IF (SELECT count(*) FROM lead_stage_history WHERE contact_id = 'c7200000-0000-4000-8000-00000000000a') <> 1 THEN
    RAISE EXCEPTION 'a non-stage update wrote history';
  END IF;

  BEGIN
    INSERT INTO lead_stage_history (account_id, contact_id) VALUES (v_a, 'c7200000-0000-4000-8000-00000000000a');
    RAISE EXCEPTION 'a member wrote to lead_stage_history directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM apply_lead_stage_template(v_a, '[{"name":"x"}]'::jsonb);
    RAISE EXCEPTION 'a member called apply_lead_stage_template directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

RESET ROLE;

-- ---- templates (service role) -----------------------------------------
DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
  v_qualified UUID;
  v_names TEXT;
BEGIN
  SELECT id INTO v_qualified FROM lead_stages WHERE account_id = v_a AND name = 'Qualified';
  -- contact b sits in "Lost", which the template drops.
  UPDATE contacts SET lead_stage_id = (SELECT id FROM lead_stages WHERE account_id = v_a AND name = 'Lost')
  WHERE id = 'c7200000-0000-4000-8000-00000000000b';

  PERFORM apply_lead_stage_template(v_a, '[
    {"name":"Enquiry","color":"#3b82f6","meta_event":null},
    {"name":"qualified","color":"#22c55e","meta_event":"QualifiedLead"},
    {"name":"Site visit","color":"#f59e0b","meta_event":"InitiateCheckout"},
    {"name":"Booked","color":"#a855f7","meta_event":"Purchase"}
  ]'::jsonb);

  SELECT string_agg(name || ':' || coalesce(meta_event, '-') || CASE WHEN is_default THEN '*' ELSE '' END, ',' ORDER BY position)
  INTO v_names FROM lead_stages WHERE account_id = v_a;
  IF v_names IS DISTINCT FROM 'Enquiry:-*,Qualified:QualifiedLead,Site visit:InitiateCheckout,Booked:Purchase' THEN
    RAISE EXCEPTION 'template did not produce the expected stages, got %', v_names;
  END IF;

  IF (SELECT lead_stage_id FROM contacts WHERE id = 'c7200000-0000-4000-8000-00000000000a') IS DISTINCT FROM v_qualified THEN
    RAISE EXCEPTION 'a contact in a stage kept by name lost its stage';
  END IF;
  IF (SELECT s.name FROM contacts c JOIN lead_stages s ON s.id = c.lead_stage_id
      WHERE c.id = 'c7200000-0000-4000-8000-00000000000b') IS DISTINCT FROM 'Enquiry' THEN
    RAISE EXCEPTION 'a contact in a dropped stage did not move to the new default';
  END IF;

  BEGIN
    PERFORM apply_lead_stage_template(v_a, '[]'::jsonb);
    RAISE EXCEPTION 'an empty template was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;

-- ---- 073: latest Meta status on the contact, filters, saved views ----
DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
BEGIN
  UPDATE contacts SET ctwa_clid = 'CLID-A', lead_source = 'meta' WHERE id = 'c7200000-0000-4000-8000-00000000000a';

  INSERT INTO capi_events_log (id, account_id, contact_id, event_name, ctwa_clid, status, created_at)
  VALUES ('e7300000-0000-4000-8000-000000000001', v_a, 'c7200000-0000-4000-8000-00000000000a',
          'QualifiedLead', 'CLID-A', 'pending', now() - interval '1 minute');
  IF (SELECT capi_last_status FROM contacts WHERE id = 'c7200000-0000-4000-8000-00000000000a') IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'a new event did not set capi_last_status';
  END IF;

  UPDATE capi_events_log SET status = 'failed' WHERE id = 'e7300000-0000-4000-8000-000000000001';
  IF (SELECT capi_last_status FROM contacts WHERE id = 'c7200000-0000-4000-8000-00000000000a') IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'a status change did not reach the contact';
  END IF;

  -- A newer event wins; then a retry of the OLDER one must not overwrite it.
  INSERT INTO capi_events_log (id, account_id, contact_id, event_name, ctwa_clid, status)
  VALUES ('e7300000-0000-4000-8000-000000000002', v_a, 'c7200000-0000-4000-8000-00000000000a',
          'Purchase', 'CLID-A', 'sent');
  UPDATE capi_events_log SET status = 'sent' WHERE id = 'e7300000-0000-4000-8000-000000000001';
  UPDATE capi_events_log SET status = 'failed' WHERE id = 'e7300000-0000-4000-8000-000000000001';
  IF (SELECT capi_last_event || ':' || capi_last_status FROM contacts WHERE id = 'c7200000-0000-4000-8000-00000000000a')
     IS DISTINCT FROM 'Purchase:sent' THEN
    RAISE EXCEPTION 'an older event overwrote the newest status';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claims', '{"sub":"a7200000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
  v_n BIGINT;
BEGIN
  SELECT count(*) INTO v_n FROM filter_contacts(NULL, NULL, NULL, NULL, TRUE, NULL, NULL, 25, 0);
  IF v_n <> 1 THEN RAISE EXCEPTION 'from_ad filter returned % rows, expected 1', v_n; END IF;

  SELECT count(*) INTO v_n FROM filter_contacts(NULL, NULL, NULL, NULL, FALSE, NULL, NULL, 25, 0);
  IF v_n <> 1 THEN RAISE EXCEPTION 'organic filter returned % rows, expected 1', v_n; END IF;

  SELECT count(*) INTO v_n FROM filter_contacts(NULL, NULL, NULL, NULL, NULL, 'sent', NULL, 25, 0);
  IF v_n <> 1 THEN RAISE EXCEPTION 'meta_status sent returned % rows, expected 1', v_n; END IF;

  SELECT count(*) INTO v_n FROM filter_contacts(NULL, NULL, NULL, NULL, NULL, 'not_sent', NULL, 25, 0);
  IF v_n <> 0 THEN RAISE EXCEPTION 'meta_status not_sent returned % rows, expected 0', v_n; END IF;

  SELECT count(*) INTO v_n FROM filter_contacts(
    NULL, NULL, NULL,
    ARRAY(SELECT id FROM lead_stages WHERE account_id = v_a AND name = 'Enquiry'), NULL, NULL, NULL, 25, 0);
  IF v_n <> 1 THEN RAISE EXCEPTION 'lead stage filter returned % rows, expected 1', v_n; END IF;

  SELECT total_count INTO v_n FROM filter_contacts(NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, 0);
  IF v_n <> 2 THEN RAISE EXCEPTION 'total_count is %, expected 2 with a page size of 1', v_n; END IF;

  INSERT INTO contact_views (account_id, name, filters) VALUES (v_a, 'Ad leads', '{"from_ad":true}');
  IF (SELECT created_by FROM contact_views WHERE name = 'Ad leads') IS DISTINCT FROM
     'a7200000-0000-4000-8000-000000000001'::uuid THEN
    RAISE EXCEPTION 'a saved view did not record its author';
  END IF;
  BEGIN
    INSERT INTO contact_views (account_id, name, filters, created_by)
    VALUES (v_a, 'Spoofed', '{}', 'b0000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'a member saved a view as someone else';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO contact_views (account_id, name, filters) VALUES (v_a, 'Bad', '[]');
    RAISE EXCEPTION 'a non-object filters value was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$$;

RESET ROLE;

-- ---- 074: per-ad report --------------------------------------------
DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
BEGIN
  UPDATE contacts SET referral_source = '{"source_type":"ad","source_id":"AD-1","headline":"Spring offer"}'
  WHERE id = 'c7200000-0000-4000-8000-00000000000a';
  INSERT INTO contacts (id, user_id, account_id, phone, ctwa_clid, referral_source)
  VALUES ('c7200000-0000-4000-8000-00000000000c', 'a7200000-0000-4000-8000-000000000001', v_a, '15557200003',
          'CLID-C', '{"source_type":"ad","source_id":"AD-1"}');
  UPDATE capi_events_log SET value = 5000, currency = 'INR' WHERE id = 'e7300000-0000-4000-8000-000000000002';
END;
$$;

SELECT set_config('request.jwt.claims', '{"sub":"a7200000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  r RECORD;
BEGIN
  SELECT * INTO r FROM ctwa_ad_report(NULL, NULL) WHERE ad_id = 'AD-1';
  IF NOT FOUND THEN RAISE EXCEPTION 'ad report has no row for AD-1'; END IF;
  IF r.leads <> 2 OR r.headline IS DISTINCT FROM 'Spring offer' THEN
    RAISE EXCEPTION 'ad report leads/headline wrong: % / %', r.leads, r.headline;
  END IF;
  IF r.purchases <> 1 OR r.purchase_value <> 5000 OR r.currency IS DISTINCT FROM 'INR' THEN
    RAISE EXCEPTION 'ad report purchase totals wrong: % / % %', r.purchases, r.purchase_value, r.currency;
  END IF;
  IF r.events_sent <> 1 OR r.events_failed <> 1 THEN
    RAISE EXCEPTION 'ad report event counts wrong: sent % failed %', r.events_sent, r.events_failed;
  END IF;
  IF (SELECT sum(value::int) FROM jsonb_each_text(r.stage_counts)) <> 2 THEN
    RAISE EXCEPTION 'ad report stage counts do not add up: %', r.stage_counts;
  END IF;
  IF EXISTS (SELECT 1 FROM ctwa_ad_report(now() + interval '1 day', NULL)) THEN
    RAISE EXCEPTION 'ad report ignored p_since';
  END IF;
END;
$$;

RESET ROLE;

-- ---- 106 to 108: events by kind of lead, source, Google --------------
DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
  v_u UUID := 'a7200000-0000-4000-8000-000000000001';
  s RECORD;
BEGIN
  IF (SELECT count(*) FROM ad_events WHERE account_id = v_a AND is_on) <> 8 THEN
    RAISE EXCEPTION 'the event list was not filled';
  END IF;
  SELECT form_event, web_event, (SELECT label FROM ad_events WHERE id = google_event) AS google INTO s
  FROM lead_stages WHERE account_id = v_a AND name = 'Booked';
  IF (s.form_event, s.web_event, s.google) IS DISTINCT FROM ('Purchase', 'Purchase', 'Converted lead') THEN
    RAISE EXCEPTION 'a stage did not get the usual events: %', s;
  END IF;

  -- One's own event: renamed everywhere, kept while a stage uses it.
  INSERT INTO ad_events (account_id, platform, name) VALUES (v_a, 'meta', 'Demo booked');
  UPDATE lead_stages SET form_event = 'Demo booked' WHERE account_id = v_a AND name = 'Site visit';
  UPDATE ad_events SET name = 'Demo done' WHERE account_id = v_a AND name = 'Demo booked';
  IF (SELECT form_event FROM lead_stages WHERE account_id = v_a AND name = 'Site visit') <> 'Demo done' THEN
    RAISE EXCEPTION 'renaming an event did not reach the stage';
  END IF;
  BEGIN
    DELETE FROM ad_events WHERE account_id = v_a AND name = 'Demo done';
    RAISE EXCEPTION 'an event in use was deleted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'event_in_use' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE ad_events SET name = 'Leads' WHERE account_id = v_a AND name = 'Lead';
    RAISE EXCEPTION 'an event of Meta was renamed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'event_fixed' THEN RAISE; END IF;
  END;

  -- A Google lead form and a Meta one each leave their click on the contact.
  INSERT INTO contacts (id, user_id, account_id, phone, lead_source) VALUES
    ('c7200000-0000-4000-8000-0000000000d1', v_u, v_a, '15557200011', 'google'),
    ('c7200000-0000-4000-8000-0000000000d2', v_u, v_a, '15557200012', 'meta');
  INSERT INTO form_leads (account_id, contact_id, leadgen_id, page_id, form_id, lead_at, source, web) VALUES
    (v_a, 'c7200000-0000-4000-8000-0000000000d1', 'g1', 'g', 'g', now(), 'google', '{"google":"gclid:abc"}'),
    (v_a, 'c7200000-0000-4000-8000-0000000000d2', '900', 'p', 'f', now(), 'meta', NULL);
  IF (SELECT string_agg(click_kind(ctwa_clid) || ' ' || ctwa_clid, ',' ORDER BY phone) FROM contacts WHERE phone LIKE '1555720001%')
     <> 'google gclid:abc,form lead:900' THEN
    RAISE EXCEPTION 'the click of a form did not reach the contact';
  END IF;

  -- Three leads with the same first message; two of them with ad details.
  INSERT INTO contacts (id, user_id, account_id, phone, lead_source) VALUES
    ('c7200000-0000-4000-8000-0000000000e1', v_u, v_a, '15557200021', 'meta'),
    ('c7200000-0000-4000-8000-0000000000e2', v_u, v_a, '15557200022', 'meta'),
    ('c7200000-0000-4000-8000-0000000000e3', v_u, v_a, '15557200023', 'whatsapp');
  INSERT INTO conversations (id, user_id, account_id, contact_id)
  VALUES ('d7200000-0000-4000-8000-0000000000e3', v_u, v_a, 'c7200000-0000-4000-8000-0000000000e3');
  INSERT INTO messages (conversation_id, sender_type, content_text, message_id)
  VALUES ('d7200000-0000-4000-8000-0000000000e3', 'customer', 'Can I get the full details? ', 'w3');
  INSERT INTO ad_clicks (account_id, contact_id, message_id, clicked_at, referral, first_text)
  VALUES (v_a, 'c7200000-0000-4000-8000-0000000000e1', 'w1', now(), '{"source_id":"A9"}', 'Can I get the full details?');
  IF mark_maybe_ad('c7200000-0000-4000-8000-0000000000e3') THEN
    RAISE EXCEPTION 'one lead was enough to suspect an ad';
  END IF;
  INSERT INTO ad_clicks (account_id, contact_id, message_id, clicked_at, referral, first_text)
  VALUES (v_a, 'c7200000-0000-4000-8000-0000000000e2', 'w2', now(), '{"source_id":"A9"}', 'can i get the full details?');
  IF NOT mark_maybe_ad('c7200000-0000-4000-8000-0000000000e3') THEN
    RAISE EXCEPTION 'a lead that looks like an ad lead was not marked';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claims', '{"sub":"a7200000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  c contacts;
BEGIN
  -- A person's choice stays, whatever comes later.
  UPDATE contacts SET lead_source = 'whatsapp' WHERE id = 'c7200000-0000-4000-8000-0000000000e2';
  UPDATE contacts SET referral_source = '{"source_type":"ad"}' WHERE id = 'c7200000-0000-4000-8000-0000000000e2' RETURNING * INTO c;
  IF c.lead_source <> 'whatsapp' OR c.source_set_by IS NULL THEN
    RAISE EXCEPTION 'the source chosen by hand was lost: % %', c.lead_source, c.source_set_by;
  END IF;
  UPDATE contacts SET lead_source = 'meta' WHERE id = 'c7200000-0000-4000-8000-0000000000e3' RETURNING * INTO c;
  IF c.source_hint IS NOT NULL THEN
    RAISE EXCEPTION 'the question about the source stayed after the answer';
  END IF;
  BEGIN
    PERFORM 1 FROM google_ads_config;
    RAISE EXCEPTION 'a member can read the Google connection';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

-- Migration 140: why a lead was closed goes when it changes stage again.
DO $$
DECLARE
  v_a UUID := current_setting('ci.account')::uuid;
  v_lead CONSTANT UUID := 'c7200000-0000-4000-8000-0000000000e2';
  v_lost UUID;
  c contacts;
BEGIN
  SELECT id INTO v_lost FROM lead_stages WHERE account_id = v_a AND kind = 'closed' AND NOT is_default LIMIT 1;
  UPDATE contacts SET lead_stage_id = v_lost, closed_reason = 'too_expensive' WHERE id = v_lead RETURNING * INTO c;
  IF c.closed_reason IS DISTINCT FROM 'too_expensive' THEN
    RAISE EXCEPTION 'the reason given with the stage was lost';
  END IF;
  UPDATE contacts SET lead_stage_id = (SELECT id FROM lead_stages WHERE account_id = v_a AND is_default)
  WHERE id = v_lead RETURNING * INTO c;
  IF c.closed_reason IS NOT NULL THEN
    RAISE EXCEPTION 'an open lead kept its reason for closing';
  END IF;
END;
$$;

ROLLBACK;
