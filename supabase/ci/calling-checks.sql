-- ============================================================
-- Behaviour checks for migration 193: who gets which model at what price,
-- every rule before a call, the held money, the account after it, recharges,
-- and who may read. One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('ca000000-0000-4000-8000-000000000001', 'call-agency@ci.test', '{"full_name":"Call Agency"}'),
  ('ca000000-0000-4000-8000-000000000002', 'call-client@ci.test', '{"full_name":"Call Client"}'),
  ('ca000000-0000-4000-8000-000000000003', 'call-platform@ci.test', '{"full_name":"Call Platform"}');

CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

-- The hours a call may be made in; the checks must pass at night as well.
ALTER TABLE call_settings DROP CONSTRAINT call_settings_call_from_check, DROP CONSTRAINT call_settings_call_to_check;

DO $$
DECLARE
  ag UUID; a UUID; p UUID; m UUID; m2 UUID; c UUID; c2 UUID; c3 UUID; k JSONB; k2 JSONB; t TEXT; w UUID; r UUID;
  o UUID := 'ca000000-0000-4000-8000-000000000002';
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  SELECT account_id INTO p FROM profiles WHERE user_id = 'ca000000-0000-4000-8000-000000000003';
  INSERT INTO platform_admins (user_id) VALUES ('ca000000-0000-4000-8000-000000000003');
  INSERT INTO agencies (name) VALUES ('Call agency') RETURNING id INTO ag;
  INSERT INTO agency_members (user_id, agency_id, role) VALUES ('ca000000-0000-4000-8000-000000000001', ag, 'owner');
  UPDATE accounts SET agency_id = ag WHERE id = a;
  INSERT INTO call_connections (provider, org_id, workspace_id, api_key, at_once) VALUES ('sarvam', 'o', 'w', 'x', 3)
  ON CONFLICT (provider) DO UPDATE SET at_once = 3;
  INSERT INTO call_models (name, agent_id, agent_version, cost, price, max_minutes) VALUES ('CI Clear', 'app-1', 2, 3.90, 6, 5) RETURNING id INTO m;
  INSERT INTO call_models (name, agent_id, agent_version, cost, price, permitted) VALUES ('CI Pro', 'app-2', 1, 3.90, 8, TRUE) RETURNING id INTO m2;

  -- Models: without permission only for the platform's own account; the agency's price never under ours.
  PERFORM pg_temp.eq('not permitted', (SELECT string_agg(name || price, ',') FROM call_models_for(a) WHERE name LIKE 'CI %'), 'CI Pro8.00');
  PERFORM pg_temp.eq('platform tries', (SELECT string_agg(name, ',') FROM call_models_for(p) WHERE name LIKE 'CI %'), 'CI Clear,CI Pro');
  UPDATE call_models SET permitted = TRUE WHERE id = m;
  INSERT INTO agency_call_models VALUES (ag, m, 9, TRUE), (ag, m2, 5, TRUE);
  PERFORM pg_temp.eq('prices', (SELECT string_agg(name || price, ',') FROM call_models_for(a) WHERE name LIKE 'CI %'), 'CI Pro8.00,CI Clear9.00');
  UPDATE agency_call_models SET is_on = FALSE WHERE model_id = m2;
  PERFORM pg_temp.eq('agency switched off', (SELECT string_agg(name, ',') FROM call_models_for(a) WHERE name LIKE 'CI %'), 'CI Clear');

  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'Asha', '919800000001', 'website') RETURNING id INTO c;
  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'Old', '919800000002', 'import') RETURNING id INTO c2;
  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'Third', '919800000003', 'website') RETURNING id INTO c3;

  -- The rules, one after the other.
  PERFORM pg_temp.eq('no model', start_ai_call(a, c, o)->>'error', 'no_model');
  INSERT INTO call_settings (account_id, model_id, business, script, call_from, call_to) VALUES (a, m, '', 'Ask', '00:00', '24:00');
  PERFORM pg_temp.eq('no number', start_ai_call(a, c, o)->>'error', 'no_number');
  INSERT INTO call_numbers VALUES ('+917900000001', 'sarvam', 'conn', ag, a);
  PERFORM pg_temp.eq('no business name', start_ai_call(a, c, o)->>'error', 'no_script');
  UPDATE call_settings SET business = 'Shop' WHERE account_id = a;
  PERFORM pg_temp.eq('old lead', start_ai_call(a, c2, o)->>'error', 'ask_first');
  PERFORM pg_temp.eq('lead of others', start_ai_call(a, gen_random_uuid(), o)->>'error', 'no_lead');
  UPDATE call_settings SET call_from = '00:00', call_to = '00:00:01' WHERE account_id = a;
  PERFORM pg_temp.eq('closed', start_ai_call(a, c, o)->>'error', 'closed');
  UPDATE call_settings SET call_to = '24:00' WHERE account_id = a;
  PERFORM pg_temp.eq('client balance', start_ai_call(a, c, o)->>'need', '45.00');
  PERFORM add_call_money(a, NULL, 60, o);
  PERFORM pg_temp.eq('agency balance', start_ai_call(a, c, o)->>'error', 'agency_balance');
  PERFORM add_call_money(NULL, ag, 1000, o);

  -- Held, paid, and only once.
  k := start_ai_call(a, c, o);
  PERFORM pg_temp.eq('starts', k->>'phone' || (k->>'number') || (k->>'agentVersion'), '+919800000001+9179000000012');
  PERFORM pg_temp.eq('held', (SELECT balance || ' ' || held FROM call_balances(ARRAY[a], '{}')), '60.00 45.00');
  PERFORM pg_temp.eq('running', start_ai_call(a, c, o)->>'error', 'running');
  PERFORM pg_temp.eq('held money is gone', start_ai_call(a, c3, o)->>'error', 'no_balance');
  -- A price of today is not the price of this call.
  UPDATE agency_call_models SET price = 20 WHERE model_id = m;
  PERFORM pg_temp.eq('wrong key', finish_ai_call((k->>'call')::uuid, gen_random_uuid(), '{"status":"connected"}')::text, NULL);
  PERFORM finish_ai_call((k->>'call')::uuid, (k->>'key')::uuid, '{"status":"connected","seconds":60.4,"summary":"Wants a demo","interaction":"d/1"}');
  PERFORM pg_temp.eq('61 seconds are 2 minutes', (SELECT minutes || ' ' || charge || ' ' || agency_charge FROM ai_calls WHERE id = (k->>'call')::uuid), '2 18.00 12.00');
  PERFORM pg_temp.eq('told twice', finish_ai_call((k->>'call')::uuid, (k->>'key')::uuid, '{"status":"connected","seconds":600}')::text, 'false');
  PERFORM pg_temp.eq('balances', (SELECT string_agg(balance || '/' || held, ' ' ORDER BY balance) FROM call_balances(ARRAY[a], ARRAY[ag])), '42.00/0 988.00/0');
  UPDATE agency_call_models SET price = 9 WHERE model_id = m;
  PERFORM add_call_money(a, NULL, 100, o);

  -- Nobody answered: free. A result after we gave up still counts. Never below zero.
  k := start_ai_call(a, c, o);
  PERFORM finish_ai_call((k->>'call')::uuid, (k->>'key')::uuid, '{"status":"no_answer"}');
  PERFORM pg_temp.eq('free', (SELECT balance::text FROM call_balances(ARRAY[a], '{}')), '142.00');
  k := start_ai_call(a, c, o);
  UPDATE ai_calls SET created_at = now() - interval '3 hours' WHERE id = (k->>'call')::uuid;
  PERFORM drop_lost_ai_calls();
  PERFORM pg_temp.eq('lost', (SELECT status || ' ' || held FROM ai_calls x, call_balances(ARRAY[a], '{}') WHERE x.id = (k->>'call')::uuid), 'lost 0');
  PERFORM finish_ai_call((k->>'call')::uuid, (k->>'key')::uuid, '{"status":"connected","seconds":6000}');
  PERFORM pg_temp.eq('not below zero', (SELECT balance || ' ' || charge FROM ai_calls x, call_balances(ARRAY[a], '{}') WHERE x.id = (k->>'call')::uuid), '0.00 142.00');
  PERFORM add_call_money(a, NULL, 500, o);
  PERFORM pg_temp.eq('three a day', start_ai_call(a, c, o)->>'error', 'too_many');

  -- The books: a wallet is the sum of its lines.
  PERFORM pg_temp.eq('books', (SELECT string_agg((w.balance - (SELECT sum(l.amount) FROM call_money l WHERE l.wallet_id = w.id))::text, ',') FROM call_wallets w WHERE w.account_id = a OR w.agency_id = ag), '0.00,0.00');

  -- Two at once; a yes is kept; a no on the call holds from then on.
  k := start_ai_call(a, c3, o);
  k2 := start_ai_call(a, c2, o, TRUE);
  PERFORM pg_temp.eq('yes', (SELECT may_call::text FROM call_consents WHERE account_id = a AND phone = '+919800000002'), 'true');
  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'Fourth', '919800000004', 'website') RETURNING id INTO r;
  PERFORM pg_temp.eq('two at once', start_ai_call(a, r, o)->>'error', 'busy');
  PERFORM finish_ai_call((k2->>'call')::uuid, (k2->>'key')::uuid, '{"status":"connected","seconds":5,"noCalls":true,"transcript":[{"who":"lead","text":"no"}]}');
  PERFORM pg_temp.eq('no is a no', start_ai_call(a, c2, o, TRUE)->>'error', 'do_not_call');
  UPDATE contacts SET phone = '14155550100' WHERE id = r;
  PERFORM pg_temp.eq('abroad', start_ai_call(a, r, o)->>'error', 'no_phone');

  -- A lead that goes takes the words along, not the money.
  DELETE FROM contacts WHERE id = c2;
  PERFORM pg_temp.eq('forgotten', (SELECT phone || coalesce(transcript::text, '-') || charge FROM ai_calls WHERE id = (k2->>'call')::uuid), '-9.00');

  -- Off in the agency's switches.
  INSERT INTO account_features (account_id, feature, state) VALUES (a, 'ai_calling', 'off');
  PERFORM pg_temp.eq('off', start_ai_call(a, c3, o)->>'error', 'off');

  -- Razorpay: the right sum, once.
  w := call_wallet(a, NULL);
  UPDATE call_wallets SET balance = 0 WHERE id = w;
  INSERT INTO call_recharges (wallet_id, amount) VALUES (w, 500) RETURNING id INTO r;
  PERFORM pg_temp.eq('not ours', call_recharge_paid(gen_random_uuid(), 'pay_1', 50000)::text, 'false');
  PERFORM call_recharge_paid(r, 'pay_ci', 50000);
  PERFORM call_recharge_paid(r, 'pay_ci', 50000);
  PERFORM pg_temp.eq('recharged once', (SELECT balance::text FROM call_wallets WHERE id = w), '500.00');
  PERFORM pg_temp.eq('no more than there is', add_call_money(a, NULL, -501, o)::text, 'false');

  -- In Billing and usage.
  PERFORM pg_temp.eq('billing', (SELECT calling::text FROM spend_totals(ARRAY[a], current_date - 2, current_date + 1)), '169.00');
  PERFORM pg_temp.eq('totals', (SELECT calls || ' ' || minutes || ' ' || charge FROM call_totals(ag, now() - interval '1 day')), '4 103 169.00');

  FOREACH t IN ARRAY ARRAY['call_connections', 'call_models', 'agency_call_models', 'call_numbers', 'call_settings', 'call_consents',
                           'call_wallets', 'call_recharges', 'ai_calls', 'call_money'] LOOP
    PERFORM pg_temp.eq(t, (has_table_privilege('authenticated', t, 'SELECT') OR has_table_privilege('anon', t, 'SELECT'))::text, 'false');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['start_ai_call(uuid, uuid, uuid, boolean)', 'finish_ai_call(uuid, uuid, jsonb)', 'add_call_money(uuid, uuid, numeric, uuid)',
                           'call_models_for(uuid)', 'call_totals(uuid, timestamptz)', 'spend_totals(uuid[], date, date)'] LOOP
    PERFORM pg_temp.eq(t, has_function_privilege('authenticated', t, 'EXECUTE')::text, 'false');
  END LOOP;
END $$;

-- Joining another account: the guards of 181 and 193 are both there.
DO $$
DECLARE v TEXT := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
BEGIN
  PERFORM pg_temp.eq('visit guard', (v LIKE '%visiting_account() IS NOT NULL%')::text, 'true');
  PERFORM pg_temp.eq('money guard', (v LIKE '%FROM call_wallets WHERE account_id = v_old_account_id AND balance > 0%')::text, 'true');
END $$;

ROLLBACK;
