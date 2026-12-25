-- One inbox: Instagram and Messenger messages, and the comments under your
-- posts, next to WhatsApp.
--
-- * contacts: who the person is on Instagram or Messenger. Meta gives a
--   different id on each, and never a phone number.
-- * conversations.channel: where the customer wrote last. Answers go there.
-- * messages.about: the comment or story a message belongs to.
-- * meta_pages: what is switched on for a Page, and its Instagram account.
-- * drip_candidates(): leaves out people WhatsApp cannot reach.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS instagram_id TEXT,
  ADD COLUMN IF NOT EXISTS instagram_username TEXT,
  ADD COLUMN IF NOT EXISTS messenger_id TEXT,
  -- The Page these ids belong to: they work with no other one.
  ADD COLUMN IF NOT EXISTS meta_page_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_instagram_idx
  ON contacts (account_id, instagram_id) WHERE instagram_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_messenger_idx
  ON contacts (account_id, messenger_id) WHERE messenger_id IS NOT NULL;

ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_lead_source_known;
ALTER TABLE contacts ADD CONSTRAINT contacts_lead_source_known CHECK (lead_source IN
  ('manual', 'import', 'api', 'whatsapp', 'instagram', 'messenger', 'meta', 'google', 'referral', 'website', 'walkin', 'other'));

-- An ad that leads to Instagram or Messenger is a Meta ad too.
CREATE OR REPLACE FUNCTION public.lead_source_from_ad()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.lead_source IN ('whatsapp', 'instagram', 'messenger')
     AND (NEW.referral_source IS NOT NULL OR NEW.ctwa_clid IS NOT NULL) THEN
    NEW.lead_source := 'meta';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp'
  CONSTRAINT conversations_channel_known CHECK (channel IN ('whatsapp', 'instagram', 'messenger'));

-- {"kind": "comment", "id", "parent_id", "post_url", "post_text"}
-- or {"kind": "story", "url"}. Null for an ordinary message.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS about JSONB;

ALTER TABLE meta_pages
  ADD COLUMN IF NOT EXISTS instagram_id TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS instagram_username TEXT,
  ADD COLUMN IF NOT EXISTS messages_on BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS comments_on BOOLEAN NOT NULL DEFAULT FALSE,
  -- The AI agent answers new chats from here. Never comments.
  ADD COLUMN IF NOT EXISTS ai_on BOOLEAN NOT NULL DEFAULT FALSE,
  -- Why Meta does not send them, in words for the owner.
  ADD COLUMN IF NOT EXISTS messages_problem TEXT;

CREATE OR REPLACE FUNCTION public.drip_candidates(p_campaign_id uuid)
 RETURNS TABLE(contact_id uuid, conversation_id uuid, due_at timestamp with time zone, can_start boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  SELECT DISTINCT ON (c.id) c.id, v.id,
    v.last_outbound_at + make_interval(days => coalesce((k.steps->0->>'wait_days')::int, 1)),
    NOT EXISTS (
      SELECT 1 FROM drip_enrollments e
      WHERE e.contact_id = c.id AND e.campaign_id = k.id AND e.end_reason IS DISTINCT FROM 'date_set'
        AND (k.restart_after_days IS NULL
             OR coalesce(e.ended_at, e.started_at) > now() - make_interval(days => k.restart_after_days)))
  FROM drip_campaigns k
  JOIN contacts c ON c.account_id = k.account_id AND c.lead_stage_id = ANY (k.stage_ids)
    AND c.deleted_at IS NULL AND c.opted_out_at IS NULL AND c.blocked_at IS NULL
    AND (c.phone <> '' OR c.wa_user_id IS NOT NULL)
  JOIN lead_stages s ON s.id = c.lead_stage_id AND s.kind = 'open'
  JOIN conversations v ON v.contact_id = c.id AND v.account_id = c.account_id
    AND v.last_inbound_at IS NOT NULL
    AND v.last_outbound_at >= coalesce(k.turned_on_at, now())
        - CASE WHEN k.include_quiet THEN INTERVAL '30 days' ELSE INTERVAL '0' END
  WHERE k.id = p_campaign_id
    AND NOT EXISTS (SELECT 1 FROM drip_enrollments e WHERE e.contact_id = c.id AND e.status = 'waiting')
    AND NOT EXISTS (SELECT 1 FROM follow_ups f WHERE f.contact_id = c.id AND f.status IN ('waiting', 'sending'))
    AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL)
    -- A person has something planned for them.
    AND NOT EXISTS (SELECT 1 FROM tasks t
                    WHERE t.contact_id = c.id AND t.completed_at IS NULL AND t.due_at > now())
    AND NOT chat_waits_for_us(v)
  ORDER BY c.id, v.last_outbound_at DESC;
$$;
