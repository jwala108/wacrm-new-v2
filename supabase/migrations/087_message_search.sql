-- Search inside messages.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS idx_messages_text_search
  ON messages USING gin (content_text extensions.gin_trgm_ops);

-- Security definer: row security on messages looks up the chat for every
-- row, before the text index can narrow anything down. The same rules are
-- written out here instead.
CREATE OR REPLACE FUNCTION public.search_messages(p_query TEXT, p_limit INTEGER DEFAULT 30)
RETURNS TABLE (
  message_id      UUID,
  conversation_id UUID,
  contact_name    TEXT,
  contact_phone   TEXT,
  sender_type     TEXT,
  content_text    TEXT,
  created_at      TIMESTAMPTZ
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_own     BOOLEAN := sees_only_own_leads();
  v_text    TEXT := btrim(coalesce(p_query, ''));
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) OR length(v_text) < 2 THEN
    RETURN;
  END IF;
  -- The customer's words, not a pattern.
  v_text := '%' || replace(replace(replace(v_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  RETURN QUERY
  SELECT m.id, v.id, c.name, c.phone, m.sender_type, m.content_text, m.created_at
  FROM messages m
  JOIN conversations v ON v.id = m.conversation_id
  JOIN contacts c ON c.id = v.contact_id
  WHERE m.content_text ILIKE v_text
    AND v.account_id = v_account
    AND v.trashed_at IS NULL
    AND (NOT v_own OR v.assigned_agent_id = auth.uid() OR is_my_lead(v.contact_id))
  ORDER BY m.created_at DESC, m.id
  LIMIT least(greatest(coalesce(p_limit, 30), 1), 100);
END;
$$;

ALTER FUNCTION public.search_messages(TEXT, INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.search_messages(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_messages(TEXT, INTEGER) TO authenticated;
