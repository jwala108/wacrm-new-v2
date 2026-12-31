-- ============================================================
-- Behaviour checks for migration 203: the files of a lead deleted for good,
-- by hand and by the daily cleanup, and those that must stay.
-- One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('58000000-0000-4000-8000-000000000001', 'media@ci.test', '{"full_name":"Media"}');

CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;
-- The file names that are to go now.
CREATE FUNCTION pg_temp.dead() RETURNS TEXT LANGUAGE sql AS $$
  SELECT string_agg(DISTINCT regexp_replace(url, '.*/|[?#].*$', '', 'g'), ',') FROM take_dead_media(100);
$$;

DO $$
DECLARE
  o UUID := '58000000-0000-4000-8000-000000000001';
  a UUID; f TEXT; c UUID[]; v UUID[];
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  f := '/api/media/chat-media/account-' || a || '/';
  FOR i IN 1..3 LOOP
    c[i] := gen_random_uuid();
    v[i] := gen_random_uuid();
    INSERT INTO contacts (id, account_id, user_id, name, phone) VALUES (c[i], a, o, 'L' || i, '91980000010' || i);
    INSERT INTO conversations (id, account_id, user_id, contact_id) VALUES (v[i], a, o, c[i]);
  END LOOP;
  INSERT INTO messages (conversation_id, sender_type, content_type, media_url) VALUES
    (v[1], 'customer', 'image', f || 'inbound/one.jpg'),
    (v[1], 'agent', 'image', f || 'both.jpg'), (v[2], 'agent', 'image', f || 'both.jpg?download=1#p'),
    (v[1], 'agent', 'image', f || 'photo.jpg'),
    -- Not ours: another account's folder, and Meta's own link.
    (v[1], 'agent', 'image', '/api/media/chat-media/account-58000000-0000-4000-8000-0000000000ff/x.jpg'),
    (v[1], 'customer', 'image', '/api/whatsapp/media/123'),
    (v[3], 'customer', 'image', f || 'inbound/back.jpg');
  INSERT INTO ad_clicks (account_id, contact_id, message_id, clicked_at, referral, picture) VALUES
    (a, c[1], 'm1', now(), '{}', f || 'inbound/ad.jpg'), (a, c[2], 'm2', now(), '{}', f || 'inbound/ad.jpg');
  INSERT INTO store_items (account_id, kind, name, price_paise, photo_url) VALUES (a, 'service', 'S', 100, f || 'photo.jpg');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, true);
  PERFORM trash_contacts(c);
  PERFORM pg_temp.eq('in the Trash nothing goes', pg_temp.dead(), NULL);

  PERFORM purge_contacts(c[1:1]);
  PERFORM pg_temp.eq('by hand: only what no one else uses', pg_temp.dead(), 'one.jpg');
  PERFORM pg_temp.eq('what is still used is not asked again', (SELECT count(*) FROM dead_media)::text, '1');
  DELETE FROM dead_media;

  UPDATE contacts SET deleted_at = now() - interval '31 days' WHERE id = c[2];
  PERFORM run_daily_cleanup();
  PERFORM pg_temp.eq('after 30 days: the last user takes it along', pg_temp.dead(), 'ad.jpg,both.jpg');
  DELETE FROM dead_media;

  UPDATE messages SET content_text = 'x' WHERE conversation_id = v[3];
  PERFORM pg_temp.eq('a changed text is no reason', pg_temp.dead(), NULL);
  UPDATE messages SET media_url = NULL WHERE conversation_id = v[3];
  PERFORM pg_temp.eq('a message taken back', pg_temp.dead(), 'back.jpg');

  PERFORM pg_temp.eq('nobody else reads or calls it',
    (has_table_privilege('authenticated', 'dead_media', 'SELECT') OR has_function_privilege('authenticated', 'take_dead_media(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'note_dead_media(uuid,text)', 'EXECUTE'))::text, 'false');
END $$;

ROLLBACK;
