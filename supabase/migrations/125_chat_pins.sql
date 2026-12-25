-- ============================================================
-- 125: pinned chats. Each member pins for themselves; a pin only moves the
-- chat to the top of that member's inbox.
-- ============================================================

CREATE TABLE IF NOT EXISTS chat_pins (
  user_id         UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_pins_conversation ON chat_pins (conversation_id);

ALTER TABLE chat_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON chat_pins FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON chat_pins TO authenticated;
GRANT ALL ON chat_pins TO service_role;

DROP POLICY IF EXISTS chat_pins_select ON chat_pins;
CREATE POLICY chat_pins_select ON chat_pins FOR SELECT USING (user_id = auth.uid());
-- The lookup runs under the caller's row security: only chats they can see.
DROP POLICY IF EXISTS chat_pins_insert ON chat_pins;
CREATE POLICY chat_pins_insert ON chat_pins FOR INSERT WITH CHECK (
  user_id = auth.uid() AND EXISTS (SELECT 1 FROM conversations v WHERE v.id = chat_pins.conversation_id)
);
DROP POLICY IF EXISTS chat_pins_delete ON chat_pins;
CREATE POLICY chat_pins_delete ON chat_pins FOR DELETE USING (user_id = auth.uid());
