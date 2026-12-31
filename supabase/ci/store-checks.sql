-- ============================================================
-- Behaviour checks for migration 202 (Store): orders and steps, every way
-- money comes in and goes back, documents, who gets which message, and who
-- may read. One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('57000000-0000-4000-8000-000000000001', 'store@ci.test', '{"full_name":"Store"}'),
  ('57000000-0000-4000-8000-000000000002', 'store-other@ci.test', '{"full_name":"Other"}'),
  ('57000000-0000-4000-8000-000000000003', 'store-agent@ci.test', '{"full_name":"Agent"}');

CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;
-- Runs it and says which of our words it refused with.
CREATE FUNCTION pg_temp.no(p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'went through';
EXCEPTION WHEN SQLSTATE '22023' THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.money(p UUID) RETURNS TEXT LANGUAGE sql AS $$
  SELECT format('%s paid, %s due, %s owed, %s back, %s on the way%s', paid_paise, due_paise, owed_paise, refunded_paise, refunding_paise, CASE WHEN refund_failed THEN ', failed' ELSE '' END)
  FROM store_orders WHERE id = p;
$$;
CREATE FUNCTION pg_temp.waiting(p UUID) RETURNS TEXT LANGUAGE sql AS $$
  SELECT string_agg(kind, ',' ORDER BY id) FROM store_sends WHERE order_id = p AND status = 'waiting';
$$;
CREATE TABLE pg_temp.ids (name TEXT PRIMARY KEY, id UUID);
GRANT SELECT ON pg_temp.ids TO authenticated;

DO $$
DECLARE
  o UUID := '57000000-0000-4000-8000-000000000001';
  ag UUID := '57000000-0000-4000-8000-000000000003';
  a UUID; a2 UUID; c UUID; c2 UUID; cx UUID; it UUID; x store_orders; y store_orders; b store_bills; b2 store_bills; r store_refunds; d UUID; d2 UUID; s UUID;
  lines JSONB; sums JSONB; paid JSONB; t TEXT; n BIGINT;
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  SELECT account_id INTO a2 FROM profiles WHERE user_id = '57000000-0000-4000-8000-000000000002';
  UPDATE profiles SET account_id = a, account_role = 'agent' WHERE user_id = ag;
  INSERT INTO contacts (account_id, user_id, name, phone) VALUES (a, o, 'Asha', '919800000001') RETURNING id INTO c;
  INSERT INTO contacts (account_id, user_id, name, phone, owner_id) VALUES (a, o, 'Ravi', '919800000002', o) RETURNING id INTO c2;
  INSERT INTO contacts (account_id, user_id, name, phone) VALUES (a2, '57000000-0000-4000-8000-000000000002', 'Theirs', '919800000003') RETURNING id INTO cx;

  -- ---- the start ----
  lines := '[{"item_id": null, "name": "GST", "quantity": 1, "net_paise": 100000, "total_paise": 118000, "gst_percent": 18, "documents": ["PAN", "Photo"]}]';
  sums := '{"kind": "service", "source": "chat", "subtotal_paise": 100000, "tax_paise": 18000, "delivery_paise": 0, "discount_paise": 0, "total_paise": 118000}';
  PERFORM pg_temp.eq('off before the start', pg_temp.no(format('SELECT make_store_order(%L, %L, %L, %L)', a, c, sums, lines)), 'store_off');
  PERFORM start_store(a, 'services', o);
  PERFORM start_store(a, 'both', o);
  PERFORM start_store(a, 'both', o);
  PERFORM pg_temp.eq('steps once for each kind', (SELECT string_agg(q.kind || q.many, ',' ORDER BY q.kind) FROM (SELECT kind, count(*) AS many FROM store_steps WHERE account_id = a GROUP BY 1) q), 'product4,service5');
  PERFORM pg_temp.eq('Deals hidden at the first start', (SELECT state FROM account_features WHERE account_id = a AND feature = 'deals'), 'hidden');
  PERFORM pg_temp.eq('rupees', (SELECT default_currency FROM accounts WHERE id = a), 'INR');
  INSERT INTO store_items (account_id, kind, name, price_paise) VALUES (a, 'service', 'GST', 118000) RETURNING id INTO it;
  -- The reminders of these checks go at any hour.
  UPDATE store_settings SET pay_days = '{1,3}', document_days = '{1,2}' WHERE account_id = a;

  -- ---- an order ----
  x := make_store_order(a, c, sums || '{"source_key": "wa:1"}', lines);
  y := make_store_order(a, c, sums || '{"source_key": "wa:1"}', lines);
  PERFORM pg_temp.eq('the same tap is the same order', (x.id = y.id)::text, 'true');
  PERFORM pg_temp.eq('its number and first step', x.number || (SELECT name FROM store_steps WHERE id = x.step_id), '1001New');
  PERFORM pg_temp.eq('not a lead of others', pg_temp.no(format('SELECT make_store_order(%L, %L, %L, %L)', a, cx, sums, lines)), 'no_lead');
  PERFORM pg_temp.eq('told once', (SELECT count(*) FROM notifications WHERE account_id = a AND type = 'store_order')::text, '1');
  PERFORM pg_temp.eq('its documents', (SELECT string_agg(name || status, ',' ORDER BY position) FROM store_documents WHERE order_id = x.id), 'PANmissing,Photomissing');

  -- ---- a change, before money ----
  PERFORM change_store_order(x.id, sums || '{"total_paise": 118000}', jsonb_set(lines, '{0,documents}', '["PAN", "Bill"]'), o);
  PERFORM pg_temp.eq('documents follow the items', (SELECT string_agg(name, ',' ORDER BY name) FROM store_documents WHERE order_id = x.id), 'Bill,PAN');

  -- ---- a service that becomes a product, and back ----
  PERFORM change_store_order(x.id, sums || '{"kind": "product"}', lines, o);
  PERFORM pg_temp.eq('other steps', (SELECT q.kind || s.kind || s.position FROM store_orders q JOIN store_steps s ON s.id = q.step_id WHERE q.id = x.id), 'productproduct1');
  PERFORM change_store_order(x.id, sums, jsonb_set(lines, '{0,documents}', '["PAN", "Bill"]'), o);
  PERFORM pg_temp.eq('and back', (SELECT q.kind || s.kind || s.position FROM store_orders q JOIN store_steps s ON s.id = q.step_id WHERE q.id = x.id), 'serviceservice1');

  -- ---- one bill at a time ----
  b := open_store_bill(x.id, 'main', '1', o);
  PERFORM pg_temp.eq('no second bill', pg_temp.no(format('SELECT open_store_bill(%L, %L, %L, NULL)', x.id, 'main', '1')), 'bill_open');
  PERFORM settle_store_bill(b.id, 'wamid.1', NULL);
  PERFORM pg_temp.eq('no change under a bill', pg_temp.no(format('SELECT change_store_order(%L, %L, %L, NULL)', x.id, sums, lines)), 'bill_open');
  PERFORM pg_temp.eq('two reminders', pg_temp.waiting(x.id), 'pay_reminder,pay_reminder');
  PERFORM pg_temp.eq('a short reference', (length(b.reference_id) <= 35)::text, 'true');

  -- ---- paid: once, however often it is seen ----
  paid := '{"found": true, "captured": true, "checking": false, "amount_paise": 118000, "transaction_id": "pay_1", "method": "upi", "refunds": []}';
  PERFORM pg_temp.eq('new money', (sync_store_bill(b.id, paid) - 'status')::text, '{"full_now": true, "paid_now": true, "refund_failed": false}');
  PERFORM pg_temp.eq('seen again', (sync_store_bill(b.id, paid) - 'status')::text, '{"full_now": false, "paid_now": false, "refund_failed": false}');
  PERFORM pg_temp.eq('paid', pg_temp.money(x.id), '118000 paid, 0 due, 0 owed, 0 back, 0 on the way');
  PERFORM pg_temp.eq('goes on to the documents, no payment reminder', pg_temp.waiting(x.id), 'paid,step,document_reminder,document_reminder');
  PERFORM pg_temp.eq('on that step', (SELECT name FROM store_steps WHERE id = (SELECT step_id FROM store_orders WHERE id = x.id)), 'Documents pending');
  PERFORM pg_temp.eq('no change once paid', pg_temp.no(format('SELECT change_store_order(%L, %L, %L, NULL)', x.id, sums, lines)), 'already_paid');
  PERFORM pg_temp.eq('no bill once paid', pg_temp.no(format('SELECT open_store_bill(%L, %L, %L, NULL)', x.id, 'main', '1')), 'already_paid');
  PERFORM pg_temp.eq('no taking out what WhatsApp took', pg_temp.no(format('SELECT undo_store_payment((SELECT id FROM store_payments WHERE order_id = %L), NULL)', x.id)), 'cannot_undo');

  -- ---- refunds ----
  SELECT id INTO d FROM store_payments WHERE order_id = x.id;
  PERFORM pg_temp.eq('not more than was paid', pg_temp.no(format('SELECT start_store_refund(%L, 118001, FALSE, NULL)', d)), 'too_much');
  r := start_store_refund(d, 18000, FALSE, o);
  PERFORM pg_temp.eq('under way', pg_temp.money(x.id), '118000 paid, 0 due, 0 owed, 0 back, 18000 on the way');
  PERFORM pg_temp.eq('what is on the way counts', pg_temp.no(format('SELECT start_store_refund(%L, 100001, FALSE, NULL)', d)), 'too_much');
  -- Meta shows it before our own request was answered: still one refund.
  PERFORM sync_store_bill(b.id, jsonb_set(paid, '{refunds}', '[{"id": "rf_1", "amount_paise": 18000, "status": "done"}]'));
  PERFORM sync_store_bill(b.id, jsonb_set(paid, '{refunds}', '[{"id": "rf_1", "amount_paise": 18000, "status": "done"}]'));
  PERFORM pg_temp.eq('given back once', pg_temp.money(x.id) || (SELECT count(*) FROM store_refunds WHERE order_id = x.id), '118000 paid, 0 due, 0 owed, 18000 back, 0 on the way1');
  r := start_store_refund(d, 1000, FALSE, o);
  PERFORM settle_store_refund(r.id, 'failed', 'rf_2', 'no balance');
  PERFORM pg_temp.eq('failed shows', pg_temp.money(x.id), '118000 paid, 0 due, 0 owed, 18000 back, 0 on the way, failed');
  r := start_store_refund(d, 1000, TRUE, o);
  PERFORM pg_temp.eq('by hand is done at once, and the failed one is closed', pg_temp.money(x.id), '118000 paid, 0 due, 0 owed, 19000 back, 0 on the way');
  -- On Razorpay's own page.
  PERFORM sync_store_bill(b.id, jsonb_set(paid, '{refunds}', '[{"id": "rf_1", "amount_paise": 18000, "status": "done"}, {"id": "rf_9", "amount_paise": 500, "status": "done"}]'));
  PERFORM pg_temp.eq('seen too', pg_temp.money(x.id), '118000 paid, 0 due, 0 owed, 19500 back, 0 on the way');

  -- ---- cancelled, with money in ----
  PERFORM cancel_store_order(x.id, TRUE, o);
  PERFORM pg_temp.eq('the rest is owed', pg_temp.money(x.id), '118000 paid, 0 due, 98500 owed, 19500 back, 0 on the way');
  PERFORM pg_temp.eq('only the cancelled message', pg_temp.waiting(x.id), 'cancelled');
  PERFORM pg_temp.eq('stays cancelled', pg_temp.no(format('SELECT move_store_order(%L, NULL, TRUE, NULL)', x.id)), 'order_ended');

  -- ---- parts by hand, then the bill for the rest ----
  y := make_store_order(a, c2, sums, lines);
  PERFORM take_store_payment(y.id, 18000, 'cash', '', FALSE, o);
  b := open_store_bill(y.id, 'main', '1', o);
  PERFORM pg_temp.eq('the bill asks for the rest', b.amount_paise::text, '100000');
  PERFORM settle_store_bill(b.id, 'wamid.2', NULL);
  -- The bank transfer comes while the bill is out, and then they pay that too.
  PERFORM take_store_payment(y.id, 100000, 'bank', '', FALSE, o);
  PERFORM sync_store_bill(b.id, paid || '{"transaction_id": "pay_2", "amount_paise": 100000}');
  PERFORM pg_temp.eq('paid twice is owed', pg_temp.money(y.id), '218000 paid, 0 due, 100000 owed, 0 back, 0 on the way');
  PERFORM pg_temp.eq('and shown', (SELECT count(*) FROM needs_you WHERE contact_id = c2 AND reason = 'refund_due' AND resolved_at IS NULL)::text, '1');
  UPDATE contacts SET lead_stage_id = (SELECT id FROM lead_stages WHERE account_id = a AND kind = 'closed' ORDER BY position LIMIT 1) WHERE id = c2;
  PERFORM raise_need(c2, 'refund_due');
  PERFORM pg_temp.eq('also for one who bought', (SELECT count(*) FROM needs_you WHERE contact_id = c2 AND reason = 'refund_due' AND resolved_at IS NULL)::text, '1');
  PERFORM undo_store_payment((SELECT id FROM store_payments WHERE order_id = y.id AND method = 'bank'), o);
  PERFORM pg_temp.eq('settled', (SELECT count(*) FROM needs_you WHERE contact_id = c2 AND reason = 'refund_due' AND resolved_at IS NULL)::text, '0');
  PERFORM pg_temp.eq('taken out again', pg_temp.money(y.id), '118000 paid, 0 due, 0 owed, 0 back, 0 on the way');

  -- ---- a bill that was cancelled or ran out, and is paid all the same ----
  y := make_store_order(a, c2, sums, lines);
  b := open_store_bill(y.id, 'main', '1', o);
  PERFORM settle_store_bill(b.id, 'wamid.3', NULL);
  PERFORM end_store_bill(b.id, 'cancelled', NULL, o);
  b2 := open_store_bill(y.id, 'main', '1', o);
  PERFORM settle_store_bill(b2.id, 'wamid.4', NULL);
  PERFORM sync_store_bill(b.id, paid || '{"transaction_id": "pay_3"}');
  PERFORM pg_temp.eq('late money counts', pg_temp.money(y.id), '118000 paid, 0 due, 0 owed, 0 back, 0 on the way');
  UPDATE store_bills SET expires_at = now() - interval '1 minute' WHERE id = b2.id;
  PERFORM pg_temp.eq('runs out', sync_store_bill(b2.id, '{"found": true, "captured": false, "checking": false, "refunds": []}')->>'status', 'expired');

  -- ---- a payment the bank is checking ----
  y := make_store_order(a, c2, sums, lines);
  b := open_store_bill(y.id, 'main', '1', o);
  PERFORM settle_store_bill(b.id, 'wamid.5', NULL);
  -- Handed out, and only then the bank turns out to be looking at it: it waits, as often as it takes.
  UPDATE store_sends SET send_at = now(), tries = 2, status = 'sending' WHERE order_id = y.id AND kind = 'pay_reminder' AND is_last;
  PERFORM settle_store_send((SELECT id FROM store_sends WHERE order_id = y.id AND kind = 'pay_reminder' AND is_last), 'wait', NULL, NULL);
  PERFORM pg_temp.eq('not lost', (SELECT status || tries || (send_at > now()) FROM store_sends WHERE order_id = y.id AND kind = 'pay_reminder' AND is_last), 'waiting1true');
  PERFORM pg_temp.eq('nobody told yet', (SELECT count(*) FROM needs_you WHERE contact_id = c2 AND reason = 'payment_due' AND resolved_at IS NULL)::text, '0');
  UPDATE store_bills SET expires_at = now() - interval '1 minute' WHERE id = b.id;
  PERFORM pg_temp.eq('waits', sync_store_bill(b.id, '{"found": true, "captured": false, "checking": true, "refunds": []}')->>'status', 'checking');
  UPDATE store_sends SET send_at = now() WHERE order_id = y.id AND kind = 'pay_reminder';
  PERFORM pg_temp.eq('no reminder meanwhile', (SELECT count(*) FROM take_store_sends(20, y.id))::text, '0');
  UPDATE store_bills SET checking_from = now() - interval '4 days' WHERE id = b.id;
  PERFORM pg_temp.eq('not for ever', sync_store_bill(b.id, '{"found": true, "captured": false, "checking": true, "refunds": []}')->>'status', 'expired');
  PERFORM pg_temp.eq('the team hears of it', (SELECT count(*) FROM needs_you WHERE contact_id = c2 AND reason = 'payment_due' AND resolved_at IS NULL)::text, '1');
  PERFORM take_store_sends(20, y.id);
  PERFORM pg_temp.eq('its reminders go', pg_temp.waiting(y.id), NULL);
  -- A bill Meta never got.
  b := open_store_bill(y.id, 'main', '1', o);
  PERFORM pg_temp.eq('not given up while it may be on its way', sync_store_bill(b.id, '{"found": false, "captured": false, "checking": false, "refunds": []}')->>'status', 'sending');
  UPDATE store_bills SET created_at = now() - interval '3 minutes' WHERE id = b.id;
  PERFORM pg_temp.eq('unknown there', sync_store_bill(b.id, '{"found": false, "captured": false, "checking": false, "refunds": []}')->>'status', 'failed');
  -- One that arrived, though the answer to us got lost.
  b := open_store_bill(y.id, 'main', '1', o);
  PERFORM pg_temp.eq('found there', sync_store_bill(b.id, '{"found": true, "captured": false, "checking": false, "refunds": []}')->>'status', 'open');
  PERFORM sync_store_bill(b.id, '{"found": true, "captured": false, "checking": false, "refunds": []}');
  PERFORM settle_store_bill(b.id, 'wamid.6', NULL);
  PERFORM pg_temp.eq('reminded like any other, once', pg_temp.waiting(y.id) || (SELECT wamid FROM store_bills WHERE id = b.id), 'pay_reminder,pay_reminderwamid.6');
  PERFORM end_store_bill(b.id, 'cancelled', NULL, o);
  -- The same transaction on another order of the account is not new money.
  b := open_store_bill(y.id, 'main', '1', o);
  PERFORM pg_temp.eq('no money twice', sync_store_bill(b.id, paid)->>'paid_now', 'false');

  -- ---- each message once ----
  y := make_store_order(a, c, sums, lines);
  SELECT id INTO s FROM store_steps WHERE account_id = a AND kind = 'service' AND name = 'Work started';
  PERFORM move_store_order(y.id, s, TRUE, o);
  PERFORM move_store_order(y.id, s, TRUE, o);
  SELECT id INTO n FROM take_store_sends(20, y.id);
  PERFORM pg_temp.eq('given out once', (SELECT count(*) FROM take_store_sends(20, y.id))::text, '0');
  UPDATE store_sends SET claimed_at = now() - interval '11 minutes' WHERE id = n;
  PERFORM take_store_sends(20, y.id);
  PERFORM pg_temp.eq('cut off is not sent again', (SELECT status FROM store_sends WHERE id = n), 'failed');
  UPDATE contacts SET blocked_at = now() WHERE id = c;
  PERFORM move_store_order(y.id, (SELECT id FROM store_steps WHERE account_id = a AND kind = 'service' AND name = 'Applied'), TRUE, o);
  PERFORM pg_temp.eq('nothing to a blocked one', (SELECT count(*) FROM take_store_sends(20, y.id))::text, '0');
  UPDATE contacts SET blocked_at = NULL WHERE id = c;
  PERFORM pg_temp.eq('steps of the other kind are refused', pg_temp.no(format('SELECT move_store_order(%L, (SELECT id FROM store_steps WHERE account_id = %L AND kind = ''product'' LIMIT 1), TRUE, NULL)', y.id, a)), 'no_step');
  PERFORM pg_temp.eq('a step with open orders stays', pg_temp.no(format('SELECT save_store_steps(%L, ''service'', %L)', a,
    '[{"name": "A", "message": "", "message_on": true, "wa_status": "processing", "asks_documents": false, "is_done": false}, {"name": "B", "message": "", "message_on": true, "wa_status": "completed", "asks_documents": false, "is_done": true}]')), 'step_in_use');

  -- Held back for a while: one reminder, not all of them.
  UPDATE accounts SET office_hours = '{"tz": "UTC", "days": [1, 2, 3, 4, 5, 6, 7], "from": "00:00", "to": "23:59:59"}' WHERE id = a;
  PERFORM move_store_order(y.id, (SELECT id FROM store_steps WHERE account_id = a AND kind = 'service' AND asks_documents), FALSE, o);
  UPDATE store_sends SET send_at = now() - make_interval(days => 5 - id::int % 5) WHERE order_id = y.id AND kind = 'document_reminder' AND status = 'waiting';
  PERFORM pg_temp.eq('one reminder at a time', (SELECT count(*) FROM take_store_sends(20, y.id) WHERE kind = 'document_reminder')::text, '1');

  -- ---- documents ----
  SELECT id INTO d FROM store_documents WHERE order_id = y.id AND name = 'PAN';
  SELECT id INTO d2 FROM store_documents WHERE order_id = y.id AND name = 'Photo';
  PERFORM pg_temp.eq('not from another account', pg_temp.no(format('SELECT receive_store_file(%L, %L, %L)', d, a2, '{"path": "no", "name": "a", "mime": "application/pdf", "size": 1, "file_key": "k", "source": "link"}')), 'order_ended');
  FOR n IN 1..5 LOOP PERFORM receive_store_file(d, a, jsonb_build_object('path', 'p' || n, 'name', 'a', 'mime', 'application/pdf', 'size', 1, 'file_key', 'k', 'source', 'link')); END LOOP;
  PERFORM pg_temp.eq('5 each', pg_temp.no(format('SELECT receive_store_file(%L, %L, %L)', d, a, '{"path": "p6", "name": "a", "mime": "application/pdf", "size": 1, "file_key": "k", "source": "link"}')), 'too_many');
  PERFORM receive_store_file(d2, a, '{"path": "q1", "name": "a", "mime": "application/pdf", "size": 1, "file_key": "k", "source": "link"}');
  PERFORM pg_temp.eq('all in: a person looks', (SELECT count(*) FROM needs_you WHERE contact_id = c AND reason = 'documents_in' AND resolved_at IS NULL)::text, '1');
  UPDATE conversations SET last_inbound_at = now() + interval '1 second' WHERE contact_id = c;
  PERFORM raise_need(c, 'no_reply');
  PERFORM pg_temp.eq('a hello does not take it away, nor does a campaign', (SELECT reason FROM needs_you WHERE contact_id = c AND resolved_at IS NULL), 'documents_in');
  PERFORM check_store_document(d2, TRUE, NULL, o);
  PERFORM pg_temp.eq('one is left to look at', (SELECT count(*) FROM needs_you WHERE contact_id = c AND resolved_at IS NULL)::text, '1');
  PERFORM check_store_document(d, FALSE, 'blurred', o);
  PERFORM pg_temp.eq('looked at: it goes', (SELECT count(*) FROM needs_you WHERE contact_id = c AND resolved_at IS NULL)::text, '0');
  PERFORM pg_temp.eq('asked again, and the files are gone', (SELECT status || reason FROM store_documents WHERE id = d) || (SELECT count(*) FROM store_files WHERE document_id = d) || (SELECT count(*) FROM store_dead_files WHERE path LIKE 'p_'), 'againblurred05');
  PERFORM move_store_order(y.id, (SELECT id FROM store_steps WHERE account_id = a AND kind = 'service' AND is_done), FALSE, o);
  PERFORM pg_temp.eq('nothing comes in after the end', pg_temp.no(format('SELECT receive_store_file(%L, %L, %L)', d, a, '{"path": "p7", "name": "a", "mime": "application/pdf", "size": 1, "file_key": "k", "source": "link"}')), 'order_ended');
  PERFORM run_store();
  PERFORM pg_temp.eq('kept for 30 days', (SELECT count(*) FROM store_files WHERE document_id = d2)::text, '1');
  UPDATE store_orders SET ended_at = now() - interval '31 days' WHERE id = y.id;
  PERFORM run_store();
  PERFORM pg_temp.eq('then deleted', (SELECT count(*) FROM store_files WHERE document_id = d2) || (SELECT count(*) FROM store_dead_files WHERE path = 'q1')::text, '01');

  -- ---- switched off by the agency ----
  INSERT INTO account_features (account_id, feature, state) VALUES (a, 'store_payments', 'off');
  UPDATE store_settings SET payment_on = TRUE WHERE account_id = a;
  PERFORM pg_temp.eq('payment stays off', (SELECT payment_on::text FROM store_settings WHERE account_id = a), 'false');
  INSERT INTO account_features (account_id, feature, state) VALUES (a, 'store', 'off');
  UPDATE store_settings SET is_on = TRUE WHERE account_id = a;
  PERFORM pg_temp.eq('Store too', (SELECT is_on::text FROM store_settings WHERE account_id = a) || feature_on(a, 'store_documents'), 'falsefalse');
  DELETE FROM account_features WHERE account_id = a AND feature LIKE 'store%';
  UPDATE store_settings SET is_on = TRUE WHERE account_id = a;

  -- ---- who may read ----
  INSERT INTO pg_temp.ids VALUES ('a', a), ('c', c), ('c2', c2);
  FOREACH t IN ARRAY ARRAY['store_settings', 'store_files', 'store_links', 'store_sends', 'store_dead_files'] LOOP
    PERFORM pg_temp.eq(t, (has_table_privilege('authenticated', t, 'SELECT') OR has_table_privilege('anon', t, 'SELECT'))::text, 'false');
  END LOOP;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'store\_%' LOOP
    PERFORM pg_temp.eq(t || ' is not written by the browser', (has_table_privilege('authenticated', t, 'INSERT, UPDATE, DELETE') OR has_table_privilege('anon', t, 'INSERT, UPDATE, DELETE, SELECT'))::text, 'false');
  END LOOP;
  FOR t IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '(^|_)store(_|$)' AND p.proname NOT IN ('store_money', 'store_need') LOOP
    PERFORM pg_temp.eq(t, (has_function_privilege('authenticated', t, 'EXECUTE') OR has_function_privilege('anon', t, 'EXECUTE'))::text, 'false');
  END LOOP;
  PERFORM pg_temp.eq('joining another account counts the orders', (position('store_orders' IN pg_get_functiondef('redeem_invitation(text)'::regprocedure)) > 0)::text, 'true');
END $$;

-- As people: the owner sees all, a stranger nothing.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "57000000-0000-4000-8000-000000000001", "role": "authenticated"}', TRUE);
SELECT pg_temp.eq('the owner sees both leads', (SELECT count(DISTINCT contact_id) FROM store_orders)::text, '2');
SELECT pg_temp.eq('and the sums', (SELECT (store_money(id) ? 'received')::text FROM pg_temp.ids WHERE name = 'a'), 'true');
SELECT set_config('request.jwt.claims', '{"sub": "57000000-0000-4000-8000-000000000002", "role": "authenticated"}', TRUE);
SELECT pg_temp.eq('a stranger sees nothing', (SELECT (SELECT count(*) FROM store_orders) + (SELECT count(*) FROM store_items) + (SELECT count(*) FROM store_order_items) + (SELECT count(*) FROM store_payments)
  + (SELECT count(*) FROM store_refunds) + (SELECT count(*) FROM store_bills) + (SELECT count(*) FROM store_documents) + (SELECT count(*) FROM store_events) + (SELECT count(*) FROM store_steps))::text, '0');
SELECT pg_temp.eq('nor sums', (SELECT store_money(id)::text FROM pg_temp.ids WHERE name = 'a'), '{"due": 0, "owed": 0, "received": 0}');
RESET ROLE;
-- Where agents see only their own leads, that goes for orders, their money and papers too.
UPDATE accounts SET agents_see_own_leads = TRUE WHERE id = (SELECT id FROM pg_temp.ids WHERE name = 'a');
UPDATE contacts SET owner_id = '57000000-0000-4000-8000-000000000003' WHERE id = (SELECT id FROM pg_temp.ids WHERE name = 'c');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "57000000-0000-4000-8000-000000000003", "role": "authenticated"}', TRUE);
SELECT pg_temp.eq('an agent sees the own lead', (SELECT string_agg(DISTINCT (contact_id = (SELECT id FROM pg_temp.ids WHERE name = 'c'))::text, ',') FROM store_orders), 'true');
SELECT pg_temp.eq('nothing of the others', (SELECT (SELECT count(*) FROM store_payments p WHERE NOT EXISTS (SELECT 1 FROM store_orders o WHERE o.id = p.order_id))
  + (SELECT count(*) FROM store_documents d WHERE NOT EXISTS (SELECT 1 FROM store_orders o WHERE o.id = d.order_id))
  + (SELECT count(*) FROM store_events e WHERE NOT EXISTS (SELECT 1 FROM store_orders o WHERE o.id = e.order_id)))::text, '0');
RESET ROLE;

ROLLBACK;
