-- Broadcasts are sent by the server, now or at a chosen time.
ALTER TABLE broadcasts
  -- TRUE: the server owns the sending and carries on after a stop. Rows
  -- from before stay FALSE, so nothing old starts moving by itself.
  ADD COLUMN IF NOT EXISTS server_delivery BOOLEAN NOT NULL DEFAULT FALSE,
  -- Media for an image / video / document header, chosen in the wizard.
  ADD COLUMN IF NOT EXISTS header_media_url TEXT;

ALTER TABLE broadcasts DROP CONSTRAINT IF EXISTS broadcasts_status_check;
ALTER TABLE broadcasts ADD CONSTRAINT broadcasts_status_check
  CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled'));

-- 'skipped': opted out (or deleted) between planning and sending.
ALTER TABLE broadcast_recipients DROP CONSTRAINT IF EXISTS broadcast_recipients_status_check;
ALTER TABLE broadcast_recipients ADD CONSTRAINT broadcast_recipients_status_check
  CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed', 'skipped'));

CREATE INDEX IF NOT EXISTS idx_broadcasts_due
  ON broadcasts (scheduled_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_broadcasts_server_sending
  ON broadcasts (id) WHERE status = 'sending' AND server_delivery;
