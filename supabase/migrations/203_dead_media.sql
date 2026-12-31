-- A lead deleted for good takes its files with it. The database cannot
-- delete from storage, so it notes the links here and the app deletes the files.

-- No unique link: every deletion leaves a note of its own, so that two at
-- the same moment cannot lose one.
CREATE TABLE IF NOT EXISTS dead_media (
  id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  url TEXT NOT NULL,
  at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE dead_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dead_media FROM anon, authenticated;
GRANT ALL ON dead_media TO service_role;

-- Only files in the account's own folder: a message can hold any link.
CREATE OR REPLACE FUNCTION public.note_dead_media(p_account UUID, p_url TEXT) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO dead_media (url)
  SELECT p_url WHERE starts_with(p_url, '/api/media/chat-media/account-' || p_account || '/');
$$;

-- Before the chat goes, not after: then its messages are still there.
CREATE OR REPLACE FUNCTION public.chat_media_gone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM note_dead_media(OLD.account_id, m.media_url)
  FROM messages m WHERE m.conversation_id = OLD.id AND m.media_url IS NOT NULL;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER chat_media_gone BEFORE DELETE ON conversations
  FOR EACH ROW EXECUTE FUNCTION chat_media_gone();

-- The customer took a message back.
CREATE OR REPLACE FUNCTION public.message_media_gone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM note_dead_media(c.account_id, OLD.media_url) FROM conversations c WHERE c.id = OLD.conversation_id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER message_media_gone AFTER UPDATE OF media_url ON messages
  FOR EACH ROW WHEN (OLD.media_url IS NOT NULL AND NEW.media_url IS NULL) EXECUTE FUNCTION message_media_gone();

CREATE OR REPLACE FUNCTION public.ad_picture_gone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM note_dead_media(OLD.account_id, OLD.picture);
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER ad_picture_gone AFTER DELETE ON ad_clicks
  FOR EACH ROW WHEN (OLD.picture IS NOT NULL) EXECUTE FUNCTION ad_picture_gone();

-- One file can stand in many chats: a template's picture, a product photo, an
-- ad seen by many leads. What is still used stays, and its note goes.
CREATE OR REPLACE FUNCTION public.take_dead_media(p_limit INTEGER) RETURNS SETOF dead_media
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- The same file can be written with ?... or as an old public link.
  DELETE FROM dead_media d WHERE regexp_replace(d.url, '[?#].*$', '') IN (
    SELECT regexp_replace(storage_media_proxy_url(u.url), '[?#].*$', '') FROM (
    SELECT media_url AS url FROM messages WHERE media_url IS NOT NULL
    UNION ALL SELECT picture FROM ad_clicks WHERE picture IS NOT NULL
    UNION ALL SELECT header_media_url FROM message_templates WHERE header_media_url IS NOT NULL
    UNION ALL SELECT header_media_url FROM broadcasts WHERE header_media_url IS NOT NULL
    UNION ALL SELECT photo_url FROM store_items WHERE photo_url IS NOT NULL
    UNION ALL SELECT config ->> 'media_url' FROM flow_nodes WHERE config ->> 'media_url' IS NOT NULL
    ) u
  );
  RETURN QUERY SELECT * FROM dead_media ORDER BY id LIMIT p_limit;
END $$;

CREATE OR REPLACE FUNCTION public.run_dead_media() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM dead_media) THEN
    PERFORM call_app('/api/media/cron');
  END IF;
END $$;

DO $$
DECLARE x TEXT;
BEGIN
  FOREACH x IN ARRAY ARRAY['note_dead_media(UUID, TEXT)', 'chat_media_gone()', 'message_media_gone()', 'ad_picture_gone()',
                           'take_dead_media(INTEGER)', 'run_dead_media()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', x);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', x);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.take_dead_media(INTEGER) TO service_role;

SELECT cron.schedule('wacrm-dead-media', '*/5 * * * *', 'SELECT public.run_dead_media()');
