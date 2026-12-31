-- ============================================================
-- 202_store
--   Store: a price list, orders with steps, payment in WhatsApp (Razorpay),
--   refunds, and a list of documents to collect.
--
-- Money is whole paise. What was paid is only what store_payments says; the
-- sums on an order are kept by a trigger and written nowhere else.
-- Members read what belongs to leads they may see. All writing goes through
-- the server, after its own check of the role. Files, links to send files and
-- the settings (they hold a secret link) are read by the server only.
-- ============================================================

-- 1. Settings, steps, price list ------------------------------
CREATE TABLE IF NOT EXISTS store_settings (
  account_id        UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN ('services', 'products', 'both')),
  is_on             BOOLEAN NOT NULL DEFAULT TRUE,
  documents_on      BOOLEAN NOT NULL DEFAULT TRUE,
  payment_on        BOOLEAN NOT NULL DEFAULT FALSE,
  -- The name of the payment configuration in WhatsApp Manager.
  configuration     TEXT CHECK (length(configuration) <= 60),
  payment_problem   TEXT,
  -- On every bill by law: {name, address_line1, address_line2, city, zone_code, postal_code}
  seller            JSONB NOT NULL DEFAULT '{}',
  delivery_paise    BIGINT NOT NULL DEFAULT 0 CHECK (delivery_paise BETWEEN 0 AND 10000000),
  pay_days          INTEGER[] NOT NULL DEFAULT '{1,3}' CHECK (cardinality(pay_days) <= 5),
  document_days     INTEGER[] NOT NULL DEFAULT '{1,3,7}' CHECK (cardinality(document_days) <= 5),
  delete_after_days INTEGER NOT NULL DEFAULT 30 CHECK (delete_after_days BETWEEN 0 AND 3650),
  ai_sells          BOOLEAN NOT NULL DEFAULT TRUE,
  catalog_id        TEXT CHECK (catalog_id ~ '^[0-9]{5,30}$'),
  feed_token        TEXT NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(24), 'hex'),
  next_number       INTEGER NOT NULL DEFAULT 1001,
  rules_ok_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  rules_ok_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_steps (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('service', 'product')),
  name       TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  position   INTEGER NOT NULL,
  message_on BOOLEAN NOT NULL DEFAULT TRUE,
  message    TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 700),
  -- What the bill in WhatsApp shows from here on.
  wa_status  TEXT NOT NULL DEFAULT 'processing' CHECK (wa_status IN ('processing', 'shipped', 'completed')),
  -- The order comes here by itself when its documents may be asked for.
  asks_documents BOOLEAN NOT NULL DEFAULT FALSE,
  is_done    BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS store_steps_account_idx ON store_steps (account_id, kind, position);

CREATE TABLE IF NOT EXISTS store_items (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('service', 'product')),
  name         TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  price_paise  BIGINT NOT NULL CHECK (price_paise BETWEEN 100 AND 10000000000),
  gst_percent  NUMERIC(4, 2) NOT NULL DEFAULT 0 CHECK (gst_percent BETWEEN 0 AND 40),
  gst_included BOOLEAN NOT NULL DEFAULT TRUE,
  description  TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 600),
  photo_url    TEXT CHECK (length(photo_url) <= 1000),
  -- Size, colour: [{"id", "name", "price_paise" or null, "in_stock"}]
  options      JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) <= 10),
  in_stock     BOOLEAN NOT NULL DEFAULT TRUE,
  is_on        BOOLEAN NOT NULL DEFAULT TRUE,
  -- What is needed from the customer: ["PAN card", ...]
  documents    JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents) = 'array' AND jsonb_array_length(documents) <= 20),
  sku          TEXT CHECK (length(sku) BETWEEN 1 AND 60),
  -- Room for Shopify and the like.
  source       TEXT NOT NULL DEFAULT 'crm',
  outside_id   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_items_account_idx ON store_items (account_id, name);
CREATE UNIQUE INDEX IF NOT EXISTS store_items_sku_once ON store_items (account_id, sku);
CREATE UNIQUE INDEX IF NOT EXISTS store_items_outside_once ON store_items (account_id, source, outside_id);

-- 2. Orders ---------------------------------------------------
CREATE TABLE IF NOT EXISTS store_orders (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  number          INTEGER NOT NULL,
  -- The money stays on record when the lead is deleted for good.
  contact_id      UUID REFERENCES contacts(id) ON DELETE SET NULL,
  customer        JSONB NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('service', 'product')),
  step_id         UUID REFERENCES store_steps(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  subtotal_paise  BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  tax_paise       BIGINT NOT NULL CHECK (tax_paise >= 0),
  delivery_paise  BIGINT NOT NULL DEFAULT 0 CHECK (delivery_paise >= 0),
  discount_paise  BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  total_paise     BIGINT NOT NULL CHECK (total_paise >= 0),
  -- Kept by store_sums().
  paid_paise      BIGINT NOT NULL DEFAULT 0,
  refunded_paise  BIGINT NOT NULL DEFAULT 0,
  refunding_paise BIGINT NOT NULL DEFAULT 0,
  refund_failed   BOOLEAN NOT NULL DEFAULT FALSE,
  bill_status     TEXT,
  -- Still to pay, and paid too much; the same rules as src/lib/store/money.ts.
  due_paise       BIGINT GENERATED ALWAYS AS (CASE WHEN status = 'cancelled' THEN 0 ELSE greatest(0, total_paise - paid_paise) END) STORED,
  owed_paise      BIGINT GENERATED ALWAYS AS (greatest(0, paid_paise - refunded_paise - refunding_paise - CASE WHEN status = 'cancelled' THEN 0 ELSE total_paise END)) STORED,
  address         JSONB,
  address_wamid   TEXT,
  note            TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  -- Something to look at before a bill may go out.
  problem         TEXT,
  source          TEXT NOT NULL CHECK (source IN ('team', 'chat', 'cart', 'ai')),
  source_key      TEXT,
  outside_id      TEXT,
  created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at        TIMESTAMPTZ,
  CHECK (total_paise = subtotal_paise + tax_paise + delivery_paise - discount_paise)
);
CREATE UNIQUE INDEX IF NOT EXISTS store_orders_number_once ON store_orders (account_id, number);
CREATE UNIQUE INDEX IF NOT EXISTS store_orders_source_once ON store_orders (account_id, source_key);
CREATE INDEX IF NOT EXISTS store_orders_list_idx ON store_orders (account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS store_orders_contact_idx ON store_orders (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS store_orders_address_idx ON store_orders (address_wamid) WHERE address_wamid IS NOT NULL;

-- As they were on the day of the order.
CREATE TABLE IF NOT EXISTS store_order_items (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id     UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  item_id      UUID REFERENCES store_items(id) ON DELETE SET NULL,
  option_id    TEXT,
  name         TEXT NOT NULL,
  quantity     INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
  -- One piece, without GST; and the whole line with it.
  net_paise    BIGINT NOT NULL CHECK (net_paise >= 0),
  total_paise  BIGINT NOT NULL CHECK (total_paise >= 0),
  gst_percent  NUMERIC(4, 2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS store_order_items_order_idx ON store_order_items (order_id);

-- Who did what, and when; also each time a document was opened.
CREATE TABLE IF NOT EXISTS store_events (
  id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  detail   JSONB NOT NULL DEFAULT '{}',
  actor    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_events_order_idx ON store_events (order_id, id DESC);

-- 3. Money ----------------------------------------------------
CREATE TABLE IF NOT EXISTS store_bills (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Meta knows the bill by this.
  reference_id  TEXT NOT NULL UNIQUE CHECK (reference_id ~ '^[A-Za-z0-9._-]{1,35}$'),
  configuration TEXT NOT NULL,
  -- The number it went out from; a lookup must ask there.
  phone_number_id TEXT NOT NULL,
  amount_paise  BIGINT NOT NULL CHECK (amount_paise > 0),
  status        TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'open', 'checking', 'paid', 'cancelled', 'expired', 'failed')),
  wamid         TEXT,
  -- Why the last try to pay, or to send it, did not work.
  problem       TEXT,
  checking_from TIMESTAMPTZ,
  next_check_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '10 minutes',
  expires_at    TIMESTAMPTZ NOT NULL,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One order, one open bill.
CREATE UNIQUE INDEX IF NOT EXISTS store_bills_one_open ON store_bills (order_id) WHERE status IN ('sending', 'open', 'checking');
CREATE INDEX IF NOT EXISTS store_bills_order_idx ON store_bills (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS store_bills_check_idx ON store_bills (next_check_at) WHERE status IN ('sending', 'open', 'checking');
CREATE INDEX IF NOT EXISTS store_bills_wamid_idx ON store_bills (wamid);

CREATE TABLE IF NOT EXISTS store_payments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  account_id     UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Set: paid in WhatsApp. Else a person wrote it down.
  bill_id        UUID REFERENCES store_bills(id) ON DELETE CASCADE,
  method         TEXT NOT NULL CHECK (length(method) <= 30),
  transaction_id TEXT,
  amount_paise   BIGINT NOT NULL CHECK (amount_paise > 0),
  note           TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  taken_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((bill_id IS NULL) = (transaction_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS store_payments_once ON store_payments (account_id, transaction_id);
CREATE INDEX IF NOT EXISTS store_payments_order_idx ON store_payments (order_id);
CREATE INDEX IF NOT EXISTS store_payments_account_idx ON store_payments (account_id, created_at DESC);

-- pending: asked for, not at the bank yet. failed: still to be given back.
-- closed: failed, and asked for again as another refund.
CREATE TABLE IF NOT EXISTS store_refunds (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id    UUID NOT NULL REFERENCES store_payments(id) ON DELETE CASCADE,
  order_id      UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  amount_paise  BIGINT NOT NULL CHECK (amount_paise > 0),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed', 'closed')),
  by_hand       BOOLEAN NOT NULL DEFAULT FALSE,
  outside_id    TEXT,
  problem       TEXT,
  asked_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  next_check_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '10 minutes',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at       TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS store_refunds_once ON store_refunds (account_id, outside_id);
CREATE INDEX IF NOT EXISTS store_refunds_order_idx ON store_refunds (order_id);
CREATE INDEX IF NOT EXISTS store_refunds_check_idx ON store_refunds (next_check_at) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.store_sums() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order UUID := coalesce(NEW.order_id, OLD.order_id);
BEGIN
  UPDATE store_orders o SET
    paid_paise = coalesce((SELECT sum(p.amount_paise) FROM store_payments p WHERE p.order_id = o.id), 0),
    refunded_paise = coalesce((SELECT sum(r.amount_paise) FROM store_refunds r WHERE r.order_id = o.id AND r.status = 'done'), 0),
    refunding_paise = coalesce((SELECT sum(r.amount_paise) FROM store_refunds r WHERE r.order_id = o.id AND r.status = 'pending'), 0),
    refund_failed = EXISTS (SELECT 1 FROM store_refunds r WHERE r.order_id = o.id AND r.status = 'failed'),
    bill_status = (SELECT b.status FROM store_bills b WHERE b.order_id = o.id ORDER BY b.created_at DESC LIMIT 1)
  WHERE o.id = v_order;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER store_sums AFTER INSERT OR UPDATE OR DELETE ON store_payments FOR EACH ROW EXECUTE FUNCTION store_sums();
CREATE OR REPLACE TRIGGER store_sums AFTER INSERT OR UPDATE OR DELETE ON store_refunds FOR EACH ROW EXECUTE FUNCTION store_sums();
CREATE OR REPLACE TRIGGER store_sums AFTER INSERT OR UPDATE OF status OR DELETE ON store_bills FOR EACH ROW EXECUTE FUNCTION store_sums();

-- 4. Documents ------------------------------------------------
CREATE TABLE IF NOT EXISTS store_documents (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  position   INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'missing' CHECK (status IN ('missing', 'received', 'ok', 'again')),
  -- Why it is needed again; the customer reads it.
  reason     TEXT CHECK (length(reason) <= 200),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS store_documents_once ON store_documents (order_id, lower(name));

-- The bytes are in the bucket, locked with a key of their own. That key is
-- here, itself locked with ENCRYPTION_KEY.
CREATE TABLE IF NOT EXISTS store_files (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES store_documents(id) ON DELETE CASCADE,
  path        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL CHECK (length(name) <= 200),
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  file_key    TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('link', 'chat', 'team')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_files_document_idx ON store_files (document_id);

-- However a row goes, its file goes too: the app takes it from here.
CREATE TABLE IF NOT EXISTS store_dead_files (path TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION public.store_file_gone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO store_dead_files (path) VALUES (OLD.path) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER store_file_gone AFTER DELETE ON store_files FOR EACH ROW EXECUTE FUNCTION store_file_gone();

-- Only the hash is kept. Opening it shows what is missing, never a file.
CREATE TABLE IF NOT EXISTS store_links (
  token_hash TEXT PRIMARY KEY,
  order_id   UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days',
  agreed_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS store_links_order_idx ON store_links (order_id);

-- A lead deleted for good takes its documents with it.
CREATE OR REPLACE FUNCTION public.store_lead_gone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM store_documents WHERE order_id = NEW.id;
  DELETE FROM store_links WHERE order_id = NEW.id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER store_lead_gone AFTER UPDATE OF contact_id ON store_orders
  FOR EACH ROW WHEN (OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL) EXECUTE FUNCTION store_lead_gone();

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('store-documents', 'store-documents', FALSE, 5242880, ARRAY['application/octet-stream'])
ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
-- No policy on storage.objects names it, so only the server gets in.

-- 5. Messages to send -----------------------------------------
CREATE TABLE IF NOT EXISTS store_sends (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  order_id   UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('step', 'paid', 'refunded', 'cancelled', 'documents', 'pay_reminder', 'document_reminder')),
  bill_id    UUID REFERENCES store_bills(id) ON DELETE CASCADE,
  step_id    UUID REFERENCES store_steps(id) ON DELETE CASCADE,
  detail     TEXT,
  -- After it the lead goes to "Needs you".
  is_last    BOOLEAN NOT NULL DEFAULT FALSE,
  send_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'dropped')),
  tries      INTEGER NOT NULL DEFAULT 0,
  claimed_at TIMESTAMPTZ,
  wamid      TEXT,
  problem    TEXT
);
CREATE INDEX IF NOT EXISTS store_sends_due_idx ON store_sends (send_at) WHERE status IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS store_sends_order_idx ON store_sends (order_id, id DESC);

-- 6. Functions ------------------------------------------------
-- The ready steps; the client changes them as it likes.
CREATE OR REPLACE FUNCTION public.start_store(p_account UUID, p_kind TEXT, p_user UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Orders take the place of deals, where nobody uses those. The agency can show them again.
  IF NOT EXISTS (SELECT 1 FROM store_settings WHERE account_id = p_account) AND NOT EXISTS (SELECT 1 FROM deals WHERE account_id = p_account) THEN
    INSERT INTO account_features (account_id, feature, state) VALUES (p_account, 'deals', 'hidden') ON CONFLICT DO NOTHING;
    -- Store counts in rupees. An account that never set a currency still says dollars.
    UPDATE accounts SET default_currency = 'INR' WHERE id = p_account AND default_currency = 'USD'
      AND NOT EXISTS (SELECT 1 FROM contacts WHERE account_id = p_account AND lead_value IS NOT NULL);
  END IF;
  INSERT INTO store_settings (account_id, kind, rules_ok_by, rules_ok_at) VALUES (p_account, p_kind, p_user, now())
  ON CONFLICT (account_id) DO UPDATE SET kind = EXCLUDED.kind, is_on = TRUE, rules_ok_by = p_user, rules_ok_at = now();
  IF p_kind <> 'products' AND NOT EXISTS (SELECT 1 FROM store_steps WHERE account_id = p_account AND kind = 'service') THEN
    INSERT INTO store_steps (account_id, kind, name, position, message, wa_status, asks_documents, is_done) VALUES
      (p_account, 'service', 'New', 1, 'Hi {name}, your order #{number} for {items} is with us.', 'processing', FALSE, FALSE),
      (p_account, 'service', 'Documents pending', 2, 'We need a few documents for order #{number}: {documents}. Please send them here: {link}', 'processing', TRUE, FALSE),
      (p_account, 'service', 'Work started', 3, 'We have started work on your order #{number}.', 'processing', FALSE, FALSE),
      (p_account, 'service', 'Applied', 4, 'Your application for {items} is filed. We will tell you when it is through.', 'processing', FALSE, FALSE),
      (p_account, 'service', 'Done', 5, 'Your order #{number} is complete. Thank you, {name}.', 'completed', FALSE, TRUE);
  END IF;
  IF p_kind <> 'services' AND NOT EXISTS (SELECT 1 FROM store_steps WHERE account_id = p_account AND kind = 'product') THEN
    INSERT INTO store_steps (account_id, kind, name, position, message, wa_status, is_done) VALUES
      (p_account, 'product', 'New', 1, 'Hi {name}, your order #{number} for {items} is with us.', 'processing', FALSE),
      (p_account, 'product', 'Packing', 2, 'We are packing your order #{number}.', 'processing', FALSE),
      (p_account, 'product', 'Shipped', 3, 'Your order #{number} is on its way.', 'shipped', FALSE),
      (p_account, 'product', 'Delivered', 4, 'Your order #{number} is delivered. Thank you, {name}.', 'completed', TRUE);
  END IF;
END $$;

-- All steps of a kind at once, in their order. Open orders on a step keep it from going.
CREATE OR REPLACE FUNCTION public.save_store_steps(p_account UUID, p_kind TEXT, p_steps JSONB) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; v_keep UUID[] := '{}'; v_id UUID;
BEGIN
  FOR r IN SELECT x.value AS s, x.ordinality AS n FROM jsonb_array_elements(p_steps) WITH ORDINALITY x LOOP
    UPDATE store_steps SET name = r.s->>'name', position = r.n, message_on = (r.s->>'message_on')::boolean, message = r.s->>'message',
      wa_status = r.s->>'wa_status', asks_documents = (r.s->>'asks_documents')::boolean, is_done = (r.s->>'is_done')::boolean
    WHERE id = (r.s->>'id')::uuid AND account_id = p_account AND kind = p_kind RETURNING id INTO v_id;
    IF NOT FOUND THEN
      INSERT INTO store_steps (account_id, kind, name, position, message_on, message, wa_status, asks_documents, is_done)
      VALUES (p_account, p_kind, r.s->>'name', r.n, (r.s->>'message_on')::boolean, r.s->>'message', r.s->>'wa_status', (r.s->>'asks_documents')::boolean, (r.s->>'is_done')::boolean)
      RETURNING id INTO v_id;
    END IF;
    v_keep := v_keep || v_id;
  END LOOP;
  IF EXISTS (SELECT 1 FROM store_orders o JOIN store_steps s ON s.id = o.step_id
             WHERE s.account_id = p_account AND s.kind = p_kind AND s.id <> ALL (v_keep) AND o.status = 'open') THEN
    RAISE EXCEPTION 'step_in_use' USING ERRCODE = '22023';
  END IF;
  DELETE FROM store_steps WHERE account_id = p_account AND kind = p_kind AND id <> ALL (v_keep);
END $$;

-- To the one who has the chat or the lead, else to the owner.
CREATE OR REPLACE FUNCTION public.store_notify(p_order UUID, p_type TEXT, p_body TEXT) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO notifications (account_id, user_id, type, contact_id, conversation_id, title, body)
  SELECT o.account_id, coalesce(v.assigned_agent_id, c.owner_id, a.owner_user_id), p_type, o.contact_id, v.id, '#' || o.number, left(p_body, 200)
  FROM store_orders o JOIN accounts a ON a.id = o.account_id LEFT JOIN contacts c ON c.id = o.contact_id
  LEFT JOIN LATERAL (SELECT x.id, x.assigned_agent_id FROM conversations x WHERE x.contact_id = o.contact_id ORDER BY x.last_message_at DESC NULLS LAST LIMIT 1) v ON TRUE
  WHERE o.id = p_order;
$$;

-- Everything that follows money coming in, however it came.
CREATE OR REPLACE FUNCTION public.after_store_payment(p_order UUID, p_amount BIGINT, p_tell BOOLEAN, p_by_hand BOOLEAN) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o store_orders;
BEGIN
  SELECT * INTO o FROM store_orders WHERE id = p_order;
  IF p_tell THEN INSERT INTO store_sends (account_id, order_id, kind, detail) VALUES (o.account_id, o.id, 'paid', p_amount::text); END IF;
  IF NOT p_by_hand THEN PERFORM store_notify(o.id, 'store_paid', o.customer->>'name'); END IF;
  IF o.paid_paise >= o.total_paise THEN
    UPDATE store_sends SET status = 'dropped' WHERE order_id = o.id AND kind = 'pay_reminder' AND status = 'waiting';
  END IF;
  IF o.status = 'cancelled' OR o.paid_paise - o.refunded_paise - o.refunding_paise > o.total_paise THEN
    PERFORM raise_need(o.contact_id, 'refund_due', '#' || o.number);
  ELSIF o.status = 'open' AND o.paid_paise >= o.total_paise THEN
    PERFORM move_store_order(o.id, NULL, TRUE, NULL);
  END IF;
END $$;

-- p_lines: [{item_id, option_id, name, quantity, net_paise, total_paise, gst_percent, documents}], sums as
-- worked out by src/lib/store/money.ts. The same source_key twice is the same order.
CREATE OR REPLACE FUNCTION public.make_store_order(p_account UUID, p_contact UUID, p_order JSONB, p_lines JSONB)
RETURNS store_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order store_orders;
  v_kind  TEXT := p_order->>'kind';
  v_set   store_settings;
BEGIN
  SELECT * INTO v_set FROM store_settings WHERE account_id = p_account AND is_on FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'store_off' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_order FROM store_orders WHERE account_id = p_account AND source_key = p_order->>'source_key';
  IF FOUND THEN RETURN v_order; END IF;
  UPDATE store_settings SET next_number = next_number + 1 WHERE account_id = p_account;
  INSERT INTO store_orders (account_id, number, contact_id, customer, kind, step_id, subtotal_paise, tax_paise, delivery_paise, discount_paise,
    total_paise, address, note, problem, source, source_key, created_by)
  SELECT p_account, v_set.next_number, c.id, jsonb_build_object('name', c.name, 'phone', c.phone), v_kind,
    (SELECT s.id FROM store_steps s WHERE s.account_id = p_account AND s.kind = v_kind ORDER BY s.position LIMIT 1),
    (p_order->>'subtotal_paise')::bigint, (p_order->>'tax_paise')::bigint, (p_order->>'delivery_paise')::bigint, (p_order->>'discount_paise')::bigint,
    (p_order->>'total_paise')::bigint, nullif(p_order->'address', 'null'), coalesce(p_order->>'note', ''), p_order->>'problem',
    p_order->>'source', p_order->>'source_key', (p_order->>'created_by')::uuid
  FROM contacts c WHERE c.id = p_contact AND c.account_id = p_account AND c.deleted_at IS NULL
  RETURNING * INTO v_order;
  IF v_order.id IS NULL THEN RAISE EXCEPTION 'no_lead' USING ERRCODE = '22023'; END IF;
  PERFORM store_lines(v_order.id, p_lines);
  INSERT INTO store_events (order_id, kind, detail, actor) VALUES (v_order.id, 'made', jsonb_build_object('source', v_order.source), v_order.created_by);
  IF v_order.source <> 'team' THEN PERFORM store_notify(v_order.id, 'store_order', v_order.customer->>'name'); END IF;
  -- They bought: no campaign runs on beside it.
  UPDATE drip_enrollments SET status = 'ended', end_reason = 'taken_out', ended_at = now(), claimed_at = NULL
  WHERE contact_id = p_contact AND status = 'waiting';
  RETURN v_order;
END $$;

CREATE OR REPLACE FUNCTION public.store_lines(p_order UUID, p_lines JSONB) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM store_order_items WHERE order_id = p_order;
  INSERT INTO store_order_items (order_id, item_id, option_id, name, quantity, net_paise, total_paise, gst_percent)
  SELECT p_order, (l.value->>'item_id')::uuid, l.value->>'option_id', l.value->>'name', (l.value->>'quantity')::int,
    (l.value->>'net_paise')::bigint, (l.value->>'total_paise')::bigint, (l.value->>'gst_percent')::numeric
  FROM jsonb_array_elements(p_lines) WITH ORDINALITY l ORDER BY l.ordinality;
  -- What nobody asks for any more, unless something was sent for it.
  DELETE FROM store_documents d WHERE d.order_id = p_order AND d.status = 'missing' AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lines) l, jsonb_array_elements_text(coalesce(l.value->'documents', '[]')) x WHERE lower(btrim(x)) = lower(d.name));
  INSERT INTO store_documents (order_id, name, position)
  SELECT p_order, left(btrim(x.value), 60), (l.ordinality * 100 + x.ordinality)::int
  FROM jsonb_array_elements(p_lines) WITH ORDINALITY l,
    jsonb_array_elements_text(coalesce(l.value->'documents', '[]')) WITH ORDINALITY x
  WHERE btrim(x.value) <> '' ORDER BY l.ordinality, x.ordinality
  ON CONFLICT DO NOTHING;
$$;

-- Other items or sums. Not while a bill is out, and not once money came in.
CREATE OR REPLACE FUNCTION public.change_store_order(p_order UUID, p_sums JSONB, p_lines JSONB, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o store_orders; v_kind TEXT;
BEGIN
  SELECT * INTO o FROM store_orders WHERE id = p_order FOR UPDATE;
  v_kind := coalesce(p_sums->>'kind', o.kind);
  IF o.status <> 'open' THEN RAISE EXCEPTION 'order_ended' USING ERRCODE = '22023'; END IF;
  IF o.paid_paise > 0 THEN RAISE EXCEPTION 'already_paid' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM store_bills WHERE order_id = o.id AND status IN ('sending', 'open', 'checking')) THEN
    RAISE EXCEPTION 'bill_open' USING ERRCODE = '22023';
  END IF;
  UPDATE store_orders SET subtotal_paise = (p_sums->>'subtotal_paise')::bigint, tax_paise = (p_sums->>'tax_paise')::bigint,
    delivery_paise = (p_sums->>'delivery_paise')::bigint, discount_paise = (p_sums->>'discount_paise')::bigint,
    total_paise = (p_sums->>'total_paise')::bigint, problem = NULL, kind = v_kind,
    -- A product goes other steps than a service: from the first one.
    step_id = CASE WHEN v_kind = o.kind THEN o.step_id
      ELSE (SELECT s.id FROM store_steps s WHERE s.account_id = o.account_id AND s.kind = v_kind ORDER BY s.position LIMIT 1) END
  WHERE id = o.id;
  IF v_kind <> o.kind THEN
    UPDATE store_sends SET status = 'dropped' WHERE order_id = o.id AND kind IN ('step', 'document_reminder') AND status = 'waiting';
  END IF;
  PERFORM store_lines(o.id, p_lines);
  INSERT INTO store_events (order_id, kind, detail, actor)
  VALUES (o.id, 'changed', jsonb_build_object('from', o.total_paise, 'to', (p_sums->>'total_paise')::bigint), p_actor);
END $$;

-- A reminder's time: so many days on, and inside the office hours.
CREATE OR REPLACE FUNCTION public.store_reminder_at(p_account UUID, p_days INTEGER) RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT next_open_time(now() + make_interval(days => p_days), w.send_days, w.send_from, w.send_to, w.timezone) FROM working_hours(p_account) w;
$$;

CREATE OR REPLACE FUNCTION public.plan_store_reminders(p_order UUID, p_kind TEXT, p_bill UUID DEFAULT NULL) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE store_sends SET status = 'dropped' WHERE order_id = p_order AND kind = p_kind AND status = 'waiting';
  INSERT INTO store_sends (account_id, order_id, kind, bill_id, send_at, is_last)
  SELECT o.account_id, o.id, p_kind, p_bill, store_reminder_at(o.account_id, d.n), d.n = max(d.n) OVER ()
  FROM store_orders o JOIN store_settings s ON s.account_id = o.account_id,
    LATERAL (SELECT DISTINCT unnest(CASE p_kind WHEN 'pay_reminder' THEN s.pay_days ELSE s.document_days END) AS n) d
  WHERE o.id = p_order ORDER BY d.n;
$$;

-- p_step NULL: the step that asks for documents, if the order is before it
-- and something is missing. Else the step a person chose.
CREATE OR REPLACE FUNCTION public.move_store_order(p_order UUID, p_step UUID, p_tell BOOLEAN, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o store_orders; s store_steps; v_from store_steps;
BEGIN
  SELECT * INTO o FROM store_orders WHERE id = p_order FOR UPDATE;
  IF o.status = 'cancelled' THEN RAISE EXCEPTION 'order_ended' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_from FROM store_steps WHERE id = o.step_id;
  IF p_step IS NULL THEN
    SELECT x.* INTO s FROM store_steps x JOIN store_settings k ON k.account_id = x.account_id AND k.documents_on
    WHERE x.account_id = o.account_id AND x.kind = o.kind AND x.asks_documents AND x.position > coalesce(v_from.position, 0)
      AND EXISTS (SELECT 1 FROM store_documents d WHERE d.order_id = o.id AND d.status IN ('missing', 'again'))
    ORDER BY x.position LIMIT 1;
    IF NOT FOUND THEN RETURN; END IF;
  ELSE
    SELECT * INTO s FROM store_steps WHERE id = p_step AND account_id = o.account_id AND kind = o.kind;
    IF NOT FOUND THEN RAISE EXCEPTION 'no_step' USING ERRCODE = '22023'; END IF;
  END IF;
  IF s.id = o.step_id THEN RETURN; END IF;
  UPDATE store_orders SET step_id = s.id, status = CASE WHEN s.is_done THEN 'done' ELSE 'open' END,
    ended_at = CASE WHEN s.is_done THEN now() END WHERE id = o.id;
  INSERT INTO store_events (order_id, kind, detail, actor) VALUES (o.id, 'step', jsonb_build_object('name', s.name), p_actor);
  -- An older step's message that has not gone yet would be wrong now.
  UPDATE store_sends SET status = 'dropped' WHERE order_id = o.id AND kind = 'step' AND status = 'waiting';
  IF p_tell AND s.message_on AND btrim(s.message) <> '' AND (NOT s.asks_documents
     OR EXISTS (SELECT 1 FROM store_documents d WHERE d.order_id = o.id AND d.status IN ('missing', 'again'))) THEN
    INSERT INTO store_sends (account_id, order_id, kind, step_id) VALUES (o.account_id, o.id, 'step', s.id);
  END IF;
  IF s.asks_documents THEN PERFORM plan_store_reminders(o.id, 'document_reminder'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_store_order(p_order UUID, p_tell BOOLEAN, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o store_orders;
BEGIN
  SELECT * INTO o FROM store_orders WHERE id = p_order FOR UPDATE;
  IF o.status = 'cancelled' THEN RETURN; END IF;
  UPDATE store_orders SET status = 'cancelled', ended_at = now() WHERE id = o.id;
  UPDATE store_sends SET status = 'dropped' WHERE order_id = o.id AND status = 'waiting';
  INSERT INTO store_events (order_id, kind, actor) VALUES (o.id, 'cancelled', p_actor);
  IF p_tell THEN INSERT INTO store_sends (account_id, order_id, kind) VALUES (o.account_id, o.id, 'cancelled'); END IF;
END $$;

-- The one open bill of an order, for what is still due.
CREATE OR REPLACE FUNCTION public.open_store_bill(p_order UUID, p_configuration TEXT, p_phone_number_id TEXT, p_actor UUID) RETURNS store_bills
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o store_orders; b store_bills; v_days INTEGER;
BEGIN
  SELECT * INTO o FROM store_orders WHERE id = p_order FOR UPDATE;
  IF o.status = 'cancelled' THEN RAISE EXCEPTION 'order_ended' USING ERRCODE = '22023'; END IF;
  IF o.paid_paise >= o.total_paise THEN RAISE EXCEPTION 'already_paid' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM store_bills WHERE order_id = o.id AND status IN ('sending', 'open', 'checking')) THEN
    RAISE EXCEPTION 'bill_open' USING ERRCODE = '22023';
  END IF;
  -- Two days after the last reminder it runs out.
  SELECT coalesce((SELECT max(d) FROM unnest(pay_days) d), 3) + 2 INTO v_days FROM store_settings WHERE account_id = o.account_id;
  INSERT INTO store_bills (order_id, account_id, reference_id, configuration, phone_number_id, amount_paise, expires_at, created_by)
  VALUES (o.id, o.account_id, o.number || '-' || replace(gen_random_uuid()::text, '-', '')::varchar(20), p_configuration, p_phone_number_id,
    o.total_paise - o.paid_paise, now() + make_interval(days => v_days), p_actor)
  RETURNING * INTO b;
  RETURN b;
END $$;

-- Meta took the message, or did not.
CREATE OR REPLACE FUNCTION public.settle_store_bill(p_bill UUID, p_wamid TEXT, p_problem TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b store_bills;
BEGIN
  UPDATE store_bills SET status = CASE WHEN p_wamid IS NULL THEN 'failed' ELSE 'open' END, wamid = p_wamid, problem = left(p_problem, 300)
  WHERE id = p_bill AND status = 'sending' RETURNING * INTO b;
  IF NOT FOUND THEN
    -- The lookup was quicker and has done the rest.
    UPDATE store_bills SET wamid = p_wamid WHERE id = p_bill AND wamid IS NULL AND p_wamid IS NOT NULL;
    RETURN;
  END IF;
  INSERT INTO store_events (order_id, kind, detail, actor)
  VALUES (b.order_id, CASE WHEN p_wamid IS NULL THEN 'bill_failed' ELSE 'bill' END, jsonb_build_object('amount', b.amount_paise, 'problem', left(p_problem, 300)), b.created_by);
  IF p_wamid IS NOT NULL THEN PERFORM plan_store_reminders(b.order_id, 'pay_reminder', b.id); END IF;
END $$;

-- What Meta's lookup says about a bill, never the webhook alone:
-- {captured, checking, amount_paise, transaction_id, method, problem,
--  refunds: [{id, amount_paise, status: pending|done|failed}]}
-- May run as often as it likes. Says what is new: {paid_now, full_now, refund_failed}.
CREATE OR REPLACE FUNCTION public.sync_store_bill(p_bill UUID, p_seen JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  b store_bills; o store_orders; r JSONB; v_payment UUID; v_new BOOLEAN := FALSE; v_refund store_refunds; v_failed BOOLEAN := FALSE; v_was BIGINT; v_sending BOOLEAN;
BEGIN
  SELECT * INTO b FROM store_bills WHERE id = p_bill;
  -- Always the order first, so that two at once wait for each other.
  SELECT * INTO o FROM store_orders WHERE id = b.order_id FOR UPDATE;
  SELECT * INTO b FROM store_bills WHERE id = p_bill FOR UPDATE;
  v_was := o.paid_paise;
  v_sending := b.status = 'sending';

  IF (p_seen->>'captured')::boolean THEN
    INSERT INTO store_payments (order_id, account_id, bill_id, method, transaction_id, amount_paise)
    VALUES (o.id, o.account_id, b.id, coalesce(p_seen->>'method', 'online'), p_seen->>'transaction_id', (p_seen->>'amount_paise')::bigint)
    ON CONFLICT (account_id, transaction_id) DO NOTHING RETURNING id INTO v_payment;
    v_new := v_payment IS NOT NULL;
    -- Also one that was cancelled or had run out: the money is here.
    UPDATE store_bills SET status = 'paid', problem = NULL WHERE id = b.id AND status <> 'paid';
    IF v_new THEN
      INSERT INTO store_events (order_id, kind, detail)
      VALUES (o.id, 'paid', jsonb_build_object('amount', (p_seen->>'amount_paise')::bigint, 'method', coalesce(p_seen->>'method', 'online')));
    ELSE
      SELECT id INTO v_payment FROM store_payments WHERE account_id = o.account_id AND transaction_id = p_seen->>'transaction_id';
    END IF;
    FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_seen->'refunds', '[]')) LOOP
      SELECT * INTO v_refund FROM store_refunds WHERE account_id = o.account_id AND outside_id = r->>'id';
      IF NOT FOUND THEN
        -- Ours, but the answer to our request got lost.
        SELECT * INTO v_refund FROM store_refunds WHERE payment_id = v_payment AND outside_id IS NULL AND NOT by_hand
          AND status = 'pending' AND amount_paise = (r->>'amount_paise')::bigint ORDER BY created_at LIMIT 1;
      END IF;
      IF v_refund.id IS NULL THEN
        -- Given back on Razorpay's own page.
        INSERT INTO store_refunds (payment_id, order_id, account_id, amount_paise, status, outside_id, done_at)
        VALUES (v_payment, o.id, o.account_id, (r->>'amount_paise')::bigint, r->>'status', r->>'id', CASE WHEN r->>'status' = 'done' THEN now() END)
        RETURNING * INTO v_refund;
        INSERT INTO store_events (order_id, kind, detail) VALUES (o.id, 'refund', jsonb_build_object('amount', v_refund.amount_paise));
      ELSIF v_refund.status = 'pending' THEN
        PERFORM settle_store_refund(v_refund.id, r->>'status', r->>'id', NULL);
        v_failed := v_failed OR r->>'status' = 'failed';
      END IF;
    END LOOP;
  ELSIF b.status IN ('sending', 'open', 'checking') THEN
    UPDATE store_bills SET
      status = CASE
        -- A payment under way is waited for, 3 days at most.
        WHEN (p_seen->>'checking')::boolean AND coalesce(b.checking_from, now()) > now() - interval '3 days' THEN 'checking'
        WHEN b.expires_at < now() THEN 'expired'
        WHEN b.status = 'sending' AND NOT coalesce((p_seen->>'found')::boolean, TRUE) THEN
          -- It may be on its way to Meta this moment.
          CASE WHEN b.created_at < now() - interval '2 minutes' THEN 'failed' ELSE 'sending' END
        ELSE 'open' END,
      checking_from = CASE WHEN (p_seen->>'checking')::boolean THEN coalesce(b.checking_from, now()) END,
      problem = left(p_seen->>'problem', 300),
      next_check_at = now() + least(interval '6 hours', greatest(interval '10 minutes', now() - b.created_at))
    WHERE id = b.id RETURNING status INTO b.status;
    -- It did arrive, only the answer to us got lost.
    IF v_sending AND b.status IN ('open', 'checking') THEN
      INSERT INTO store_events (order_id, kind, detail, actor) VALUES (o.id, 'bill', jsonb_build_object('amount', b.amount_paise), b.created_by);
      PERFORM plan_store_reminders(o.id, 'pay_reminder', b.id);
    END IF;
    IF b.status = 'expired' THEN
      INSERT INTO store_events (order_id, kind) VALUES (o.id, 'bill_expired');
      -- The last reminder tells the team; here it never went.
      IF o.status <> 'cancelled' AND EXISTS (SELECT 1 FROM store_sends WHERE bill_id = b.id AND is_last AND status IN ('waiting', 'sending')) THEN
        PERFORM raise_need(o.contact_id, 'payment_due', '#' || o.number);
      END IF;
    END IF;
  END IF;

  IF v_new THEN PERFORM after_store_payment(o.id, (p_seen->>'amount_paise')::bigint, o.status <> 'cancelled', FALSE); END IF;
  IF v_failed THEN PERFORM raise_need(o.contact_id, 'refund_due', '#' || o.number); END IF;
  SELECT * INTO o FROM store_orders WHERE id = o.id;
  RETURN jsonb_build_object('paid_now', v_new, 'full_now', v_new AND o.paid_paise >= o.total_paise AND v_was < o.total_paise,
    'refund_failed', v_failed, 'status', (SELECT status FROM store_bills WHERE id = b.id));
END $$;

CREATE OR REPLACE FUNCTION public.end_store_bill(p_bill UUID, p_status TEXT, p_problem TEXT, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b store_bills;
BEGIN
  UPDATE store_bills SET status = p_status, problem = left(p_problem, 300)
  WHERE id = p_bill AND status IN ('sending', 'open', 'checking') AND p_status IN ('cancelled', 'failed') RETURNING * INTO b;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE store_sends SET status = 'dropped' WHERE bill_id = b.id AND status = 'waiting';
  INSERT INTO store_events (order_id, kind, detail, actor)
  VALUES (b.order_id, CASE p_status WHEN 'cancelled' THEN 'bill_cancelled' ELSE 'bill_failed' END, jsonb_build_object('problem', left(p_problem, 300)), p_actor);
END $$;

-- Cash, bank, or anything that did not come through the bill.
CREATE OR REPLACE FUNCTION public.take_store_payment(p_order UUID, p_amount BIGINT, p_method TEXT, p_note TEXT, p_tell BOOLEAN, p_actor UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o store_orders; v_was BIGINT;
BEGIN
  SELECT * INTO o FROM store_orders WHERE id = p_order FOR UPDATE;
  IF o.status = 'cancelled' THEN RAISE EXCEPTION 'order_ended' USING ERRCODE = '22023'; END IF;
  v_was := o.paid_paise;
  INSERT INTO store_payments (order_id, account_id, method, amount_paise, note, taken_by) VALUES (o.id, o.account_id, p_method, p_amount, coalesce(p_note, ''), p_actor);
  INSERT INTO store_events (order_id, kind, detail, actor) VALUES (o.id, 'paid', jsonb_build_object('amount', p_amount, 'method', p_method), p_actor);
  PERFORM after_store_payment(o.id, p_amount, p_tell, TRUE);
  RETURN jsonb_build_object('paid_now', TRUE, 'full_now', v_was < o.total_paise AND v_was + p_amount >= o.total_paise);
END $$;

-- Written down by mistake. Never one that came through WhatsApp.
CREATE OR REPLACE FUNCTION public.undo_store_payment(p_payment UUID, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p store_payments;
BEGIN
  DELETE FROM store_payments x WHERE x.id = p_payment AND x.bill_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM store_refunds r WHERE r.payment_id = x.id) RETURNING * INTO p;
  IF NOT FOUND THEN RAISE EXCEPTION 'cannot_undo' USING ERRCODE = '22023'; END IF;
  INSERT INTO store_events (order_id, kind, detail, actor) VALUES (p.order_id, 'payment_removed', jsonb_build_object('amount', p.amount_paise, 'method', p.method), p_actor);
END $$;

-- Never more than this payment still holds.
CREATE OR REPLACE FUNCTION public.start_store_refund(p_payment UUID, p_amount BIGINT, p_by_hand BOOLEAN, p_actor UUID) RETURNS store_refunds
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p store_payments; r store_refunds;
BEGIN
  SELECT * INTO p FROM store_payments WHERE id = p_payment;
  PERFORM 1 FROM store_orders WHERE id = p.order_id FOR UPDATE;
  IF p.id IS NULL OR p_amount IS NULL OR p_amount < 1
     OR p_amount > p.amount_paise - coalesce((SELECT sum(amount_paise) FROM store_refunds WHERE payment_id = p.id AND status IN ('pending', 'done')), 0) THEN
    RAISE EXCEPTION 'too_much' USING ERRCODE = '22023';
  END IF;
  UPDATE store_refunds SET status = 'closed' WHERE payment_id = p.id AND status = 'failed';
  INSERT INTO store_refunds (payment_id, order_id, account_id, amount_paise, by_hand, status, done_at, asked_by)
  VALUES (p.id, p.order_id, p.account_id, p_amount, p_by_hand OR p.bill_id IS NULL,
    CASE WHEN p_by_hand OR p.bill_id IS NULL THEN 'done' ELSE 'pending' END, CASE WHEN p_by_hand OR p.bill_id IS NULL THEN now() END, p_actor)
  RETURNING * INTO r;
  INSERT INTO store_events (order_id, kind, detail, actor) VALUES (p.order_id, 'refund', jsonb_build_object('amount', p_amount, 'by_hand', r.by_hand), p_actor);
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.settle_store_refund(p_refund UUID, p_status TEXT, p_outside TEXT, p_problem TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r store_refunds;
BEGIN
  UPDATE store_refunds SET status = p_status, outside_id = coalesce(outside_id, p_outside), problem = left(p_problem, 300),
    done_at = CASE WHEN p_status = 'done' THEN now() END, next_check_at = now() + interval '1 hour'
  WHERE id = p_refund AND status = 'pending' RETURNING * INTO r;
  IF NOT FOUND OR p_status = 'pending' THEN RETURN; END IF;
  INSERT INTO store_events (order_id, kind, detail)
  VALUES (r.order_id, CASE p_status WHEN 'done' THEN 'refunded' ELSE 'refund_failed' END, jsonb_build_object('amount', r.amount_paise, 'problem', left(p_problem, 300)));
  IF p_status = 'done' THEN INSERT INTO store_sends (account_id, order_id, kind, detail) VALUES (r.account_id, r.order_id, 'refunded', r.amount_paise::text); END IF;
END $$;

-- Bills to ask Meta about: open ones, and those a refund is under way for.
CREATE OR REPLACE FUNCTION public.take_store_checks(p_limit INTEGER) RETURNS SETOF store_bills
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT id FROM store_bills WHERE status IN ('sending', 'open', 'checking') AND next_check_at <= now()
    ORDER BY next_check_at LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE store_bills b SET next_check_at = now() + interval '10 minutes' FROM due WHERE b.id = due.id RETURNING b.*;
  RETURN QUERY
  WITH due AS (
    SELECT id FROM store_refunds WHERE status = 'pending' AND next_check_at <= now()
    ORDER BY next_check_at LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), mine AS (
    UPDATE store_refunds r SET next_check_at = now() + interval '1 hour' FROM due WHERE r.id = due.id RETURNING r.payment_id
  )
  SELECT DISTINCT b.* FROM mine JOIN store_payments p ON p.id = mine.payment_id JOIN store_bills b ON b.id = p.bill_id;
END $$;

-- A file came in for one document. 5 for each: front, back, more pages.
CREATE OR REPLACE FUNCTION public.receive_store_file(p_document UUID, p_account UUID, p_file JSONB) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d store_documents; o store_orders;
BEGIN
  SELECT x.* INTO d FROM store_documents x JOIN store_orders y ON y.id = x.order_id AND y.account_id = p_account WHERE x.id = p_document;
  SELECT * INTO o FROM store_orders WHERE id = d.order_id FOR UPDATE;
  IF d.id IS NULL OR o.status <> 'open' THEN RAISE EXCEPTION 'order_ended' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(*) FROM store_files WHERE document_id = d.id) >= 5 THEN RAISE EXCEPTION 'too_many' USING ERRCODE = '22023'; END IF;
  INSERT INTO store_files (account_id, document_id, path, name, mime, size, file_key, source)
  VALUES (p_account, d.id, p_file->>'path', p_file->>'name', p_file->>'mime', (p_file->>'size')::int, p_file->>'file_key', p_file->>'source');
  UPDATE store_documents SET status = 'received', reason = NULL, changed_at = now() WHERE id = d.id;
  INSERT INTO store_events (order_id, kind, detail) VALUES (o.id, 'file', jsonb_build_object('name', d.name));
  IF NOT EXISTS (SELECT 1 FROM store_documents WHERE order_id = o.id AND status IN ('missing', 'again')) THEN
    UPDATE store_sends SET status = 'dropped' WHERE order_id = o.id AND kind = 'document_reminder' AND status = 'waiting';
    IF d.status IN ('missing', 'again') THEN PERFORM raise_need(o.contact_id, 'documents_in', '#' || o.number); END IF;
  END IF;
END $$;

-- p_ok FALSE: what was sent is deleted and asked for again.
CREATE OR REPLACE FUNCTION public.check_store_document(p_document UUID, p_ok BOOLEAN, p_reason TEXT, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d store_documents;
BEGIN
  UPDATE store_documents SET status = CASE WHEN p_ok THEN 'ok' ELSE 'again' END, reason = CASE WHEN p_ok THEN NULL ELSE left(p_reason, 200) END, changed_at = now()
  WHERE id = p_document RETURNING * INTO d;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO store_events (order_id, kind, detail, actor)
  VALUES (d.order_id, CASE WHEN p_ok THEN 'file_ok' ELSE 'file_again' END, jsonb_build_object('name', d.name, 'reason', left(p_reason, 200)), p_actor);
  IF p_ok THEN RETURN; END IF;
  DELETE FROM store_files WHERE document_id = d.id;
  -- Several asked again in a row are one message.
  UPDATE store_sends SET status = 'dropped' WHERE order_id = d.order_id AND kind = 'documents' AND status = 'waiting';
  INSERT INTO store_sends (account_id, order_id, kind, send_at) SELECT account_id, id, 'documents', now() + interval '1 minute' FROM store_orders WHERE id = d.order_id;
  PERFORM plan_store_reminders(d.order_id, 'document_reminder');
END $$;

CREATE OR REPLACE FUNCTION public.delete_store_files(p_order UUID, p_actor UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INTEGER;
BEGIN
  DELETE FROM store_files f USING store_documents d WHERE d.id = f.document_id AND d.order_id = p_order;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM store_links WHERE order_id = p_order;
  IF n > 0 THEN INSERT INTO store_events (order_id, kind, detail, actor) VALUES (p_order, 'files_deleted', jsonb_build_object('count', n), p_actor); END IF;
END $$;

-- Who may still get this message. A reminder also keeps to the office hours,
-- waits while a payment is under way, and stops for one who wants no messages.
CREATE OR REPLACE FUNCTION public.store_send_state(p_send store_sends) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN c.id IS NULL OR c.deleted_at IS NOT NULL OR c.blocked_at IS NOT NULL OR a.disabled_at IS NOT NULL OR NOT s.is_on THEN 'drop'
    WHEN o.status = 'cancelled' AND p_send.kind NOT IN ('cancelled', 'refunded') THEN 'drop'
    WHEN p_send.kind IN ('pay_reminder', 'document_reminder') AND c.opted_out_at IS NOT NULL THEN 'drop'
    WHEN p_send.kind = 'pay_reminder' AND (o.paid_paise >= o.total_paise OR b.status IS NULL OR b.status NOT IN ('open', 'checking')) THEN 'drop'
    WHEN p_send.kind IN ('document_reminder', 'documents') AND (o.status <> 'open' OR NOT s.documents_on
      OR NOT EXISTS (SELECT 1 FROM store_documents d WHERE d.order_id = o.id AND d.status IN ('missing', 'again'))) THEN 'drop'
    WHEN EXISTS (SELECT 1 FROM spend_limits l WHERE l.account_id = o.account_id AND l.whatsapp_stopped) THEN 'wait'
    WHEN p_send.kind = 'pay_reminder' AND b.status = 'checking' THEN 'wait'
    WHEN p_send.kind IN ('pay_reminder', 'document_reminder')
      AND (SELECT next_open_time(now(), w.send_days, w.send_from, w.send_to, w.timezone) FROM working_hours(o.account_id) w) > now() THEN 'wait'
    ELSE 'send' END
  FROM store_orders o JOIN accounts a ON a.id = o.account_id JOIN store_settings s ON s.account_id = o.account_id
  LEFT JOIN contacts c ON c.id = o.contact_id LEFT JOIN store_bills b ON b.id = p_send.bill_id
  WHERE o.id = p_send.order_id;
$$;

-- Each message is handed out once. One that was cut off is never sent again:
-- the customer may have it.
CREATE OR REPLACE FUNCTION public.take_store_sends(p_limit INTEGER, p_order UUID DEFAULT NULL) RETURNS SETOF store_sends
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE store_sends SET status = 'failed', problem = 'The sending was cut off' WHERE status = 'sending' AND claimed_at < now() - interval '10 minutes';
  UPDATE store_sends x SET status = 'dropped' WHERE x.status = 'waiting' AND x.send_at <= now()
    AND (p_order IS NULL OR x.order_id = p_order) AND (store_send_state(x) = 'drop'
      -- Held back for days, then all due at once: one reminder is enough.
      OR (x.kind IN ('pay_reminder', 'document_reminder') AND EXISTS (SELECT 1 FROM store_sends y
        WHERE y.order_id = x.order_id AND y.kind = x.kind AND y.status = 'waiting' AND y.send_at <= now() AND (y.send_at, y.id) > (x.send_at, x.id))));
  RETURN QUERY
  WITH due AS (
    SELECT x.id FROM store_sends x WHERE x.status = 'waiting' AND x.send_at <= now() AND (p_order IS NULL OR x.order_id = p_order)
      AND store_send_state(x) = 'send'
    ORDER BY x.send_at, x.id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE store_sends x SET status = 'sending', claimed_at = now(), tries = x.tries + 1 FROM due WHERE x.id = due.id RETURNING x.*;
END $$;

-- again: WhatsApp was not reachable, so a reminder tries later, 3 times in all.
-- wait: a payment is being checked; looks again later, as often as it takes.
-- dropped: not wanted any more, seen at the last moment.
CREATE OR REPLACE FUNCTION public.settle_store_send(p_send BIGINT, p_outcome TEXT, p_wamid TEXT, p_problem TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x store_sends; v_contact UUID; v_number INTEGER;
BEGIN
  UPDATE store_sends SET
    status = CASE WHEN p_outcome IN ('sent', 'dropped') THEN p_outcome WHEN p_outcome = 'wait' OR (p_outcome = 'again' AND tries < 3) THEN 'waiting' ELSE 'failed' END,
    send_at = CASE WHEN p_outcome = 'wait' OR (p_outcome = 'again' AND tries < 3) THEN now() + interval '30 minutes' ELSE send_at END,
    tries = CASE WHEN p_outcome = 'wait' THEN tries - 1 ELSE tries END,
    wamid = p_wamid, problem = left(p_problem, 300)
  WHERE id = p_send AND status = 'sending' RETURNING * INTO x;
  IF NOT FOUND OR x.status IN ('waiting', 'dropped') THEN RETURN; END IF;
  SELECT contact_id, number INTO v_contact, v_number FROM store_orders WHERE id = x.order_id;
  INSERT INTO store_events (order_id, kind, detail)
  VALUES (x.order_id, CASE x.status WHEN 'sent' THEN 'message' ELSE 'message_failed' END, jsonb_build_object('what', x.kind, 'problem', x.problem));
  IF x.is_last THEN
    PERFORM raise_need(v_contact, CASE x.kind WHEN 'pay_reminder' THEN 'payment_due' ELSE 'documents_due' END, '#' || v_number);
  ELSIF x.status = 'failed' THEN
    PERFORM raise_need(v_contact, 'order_check', '#' || v_number || ': ' || coalesce(x.problem, ''));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.run_store() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o RECORD;
BEGIN
  FOR o IN SELECT DISTINCT x.id FROM store_orders x JOIN store_settings s ON s.account_id = x.account_id
           JOIN store_documents d ON d.order_id = x.id JOIN store_files f ON f.document_id = d.id
           WHERE x.status <> 'open' AND x.ended_at < now() - make_interval(days => s.delete_after_days) LIMIT 200 LOOP
    PERFORM delete_store_files(o.id, NULL);
  END LOOP;
  DELETE FROM store_links WHERE expires_at < now() - interval '1 day';
  IF EXISTS (SELECT 1 FROM store_sends x WHERE x.status = 'waiting' AND x.send_at <= now() AND store_send_state(x) <> 'wait')
     OR EXISTS (SELECT 1 FROM store_sends x WHERE x.status = 'sending' AND x.claimed_at < now() - interval '10 minutes')
     OR EXISTS (SELECT 1 FROM store_bills WHERE status IN ('sending', 'open', 'checking') AND next_check_at <= now())
     OR EXISTS (SELECT 1 FROM store_refunds WHERE status = 'pending' AND next_check_at <= now())
     OR EXISTS (SELECT 1 FROM store_dead_files) THEN
    PERFORM call_app('/api/store/cron');
  END IF;
END $$;
SELECT cron.schedule('wacrm-store', '* * * * *', 'SELECT public.run_store()');

-- 7. Who reads what -------------------------------------------
DO $$
DECLARE x TEXT;
BEGIN
  FOREACH x IN ARRAY ARRAY['store_settings', 'store_steps', 'store_items', 'store_orders', 'store_order_items', 'store_events', 'store_bills',
                           'store_payments', 'store_refunds', 'store_documents', 'store_files', 'store_dead_files', 'store_links', 'store_sends'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', x);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', x);
    EXECUTE format('GRANT ALL ON %I TO service_role', x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['store_steps', 'store_items', 'store_orders', 'store_order_items', 'store_events', 'store_bills', 'store_payments', 'store_refunds', 'store_documents'] LOOP
    EXECUTE format('GRANT SELECT ON %I TO authenticated', x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['store_steps', 'store_items'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', x || '_select', x);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', x || '_select', x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['store_order_items', 'store_events', 'store_bills', 'store_payments', 'store_refunds', 'store_documents'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', x || '_select', x);
    -- store_orders has its own policy, which counts here too.
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (EXISTS (SELECT 1 FROM store_orders o WHERE o.id = %I.order_id))', x || '_select', x, x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY[
    'store_sums()', 'store_file_gone()', 'store_lead_gone()',
    'start_store(UUID, TEXT, UUID)', 'save_store_steps(UUID, TEXT, JSONB)', 'make_store_order(UUID, UUID, JSONB, JSONB)', 'store_lines(UUID, JSONB)', 'change_store_order(UUID, JSONB, JSONB, UUID)',
    'store_reminder_at(UUID, INTEGER)', 'plan_store_reminders(UUID, TEXT, UUID)', 'move_store_order(UUID, UUID, BOOLEAN, UUID)', 'cancel_store_order(UUID, BOOLEAN, UUID)',
    'open_store_bill(UUID, TEXT, TEXT, UUID)', 'settle_store_bill(UUID, TEXT, TEXT)', 'sync_store_bill(UUID, JSONB)', 'end_store_bill(UUID, TEXT, TEXT, UUID)',
    'take_store_payment(UUID, BIGINT, TEXT, TEXT, BOOLEAN, UUID)', 'store_notify(UUID, TEXT, TEXT)', 'after_store_payment(UUID, BIGINT, BOOLEAN, BOOLEAN)', 'undo_store_payment(UUID, UUID)', 'start_store_refund(UUID, BIGINT, BOOLEAN, UUID)',
    'settle_store_refund(UUID, TEXT, TEXT, TEXT)', 'take_store_checks(INTEGER)', 'receive_store_file(UUID, UUID, JSONB)', 'check_store_document(UUID, BOOLEAN, TEXT, UUID)',
    'delete_store_files(UUID, UUID)', 'store_send_state(store_sends)', 'take_store_sends(INTEGER, UUID)', 'settle_store_send(BIGINT, TEXT, TEXT, TEXT)', 'run_store()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', x);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', x);
  END LOOP;
END $$;
DROP POLICY IF EXISTS store_orders_select ON store_orders;
-- The lead's own policy decides. An order whose lead is gone: owner and admins.
CREATE POLICY store_orders_select ON store_orders FOR SELECT USING (
  is_account_member(account_id) AND (EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id) OR (contact_id IS NULL AND is_account_member(account_id, 'admin'))));

-- The three sums on top of Payments, of the leads this person may see.
CREATE OR REPLACE FUNCTION public.store_money(p_account UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'received', (SELECT coalesce(sum(amount_paise), 0) FROM store_payments WHERE account_id = p_account AND created_at >= m.at)
              - (SELECT coalesce(sum(amount_paise), 0) FROM store_refunds WHERE account_id = p_account AND status = 'done' AND done_at >= m.at),
    'due', (SELECT coalesce(sum(due_paise), 0) FROM store_orders WHERE account_id = p_account AND status <> 'cancelled'),
    'owed', (SELECT coalesce(sum(owed_paise), 0) FROM store_orders WHERE account_id = p_account)
          + (SELECT coalesce(sum(amount_paise), 0) FROM store_refunds WHERE account_id = p_account AND status = 'failed'
             AND NOT EXISTS (SELECT 1 FROM store_orders o WHERE o.id = order_id AND o.owed_paise > 0)))
  -- Rupees only, so the month of India.
  FROM (SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AS at) m;
$$;
REVOKE ALL ON FUNCTION public.store_money(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.store_money(UUID) TO authenticated, service_role;

-- 8. What the rest of the CRM must know -----------------------
ALTER TABLE needs_you DROP CONSTRAINT IF EXISTS needs_you_reason_check;
ALTER TABLE needs_you ADD CONSTRAINT needs_you_reason_check CHECK (reason IN (
  'no_reply', 'unanswered', 'not_delivered', 'opted_out', 'taken_out', 'quiet_again', 'no_contact', 'date_no_reply', 'already_chatting', 'other_date',
  'payment_due', 'documents_due', 'documents_in', 'refund_due', 'order_check'));

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'conversation_assigned', 'ai_handover', 'ai_failed', 'task_due', 'task_assigned', 'needs_you', 'drip_problem', 'hot_lead',
  'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no', 'leads_stopped', 'leads_quiet', 'lead_failed', 'form_new',
  'leads_unmessaged', 'message_failed', 'features_changed', 'first_reply_problem', 'store_order', 'store_paid', 'store_problem'));

-- What only the team can settle. It stays when the customer writes, and also for one who bought already.
CREATE OR REPLACE FUNCTION store_need(p_reason TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT p_reason IN ('payment_due', 'documents_due', 'documents_in', 'refund_due', 'order_check');
$$;
REVOKE ALL ON FUNCTION public.store_need(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.store_need(TEXT) TO authenticated, service_role;

-- And it goes by itself once it is settled.
CREATE OR REPLACE FUNCTION store_need_settled() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_contact UUID; v_checked BOOLEAN := FALSE;
BEGIN
  IF TG_TABLE_NAME = 'store_orders' THEN
    v_contact := NEW.contact_id;
    v_checked := (OLD.problem IS NOT NULL AND NEW.problem IS NULL) OR (OLD.status = 'open' AND NEW.status <> 'open') OR (OLD.due_paise > 0 AND NEW.due_paise = 0)
      OR (NEW.bill_status = 'open' AND OLD.bill_status IS DISTINCT FROM 'open');
  ELSE
    SELECT o.contact_id INTO v_contact FROM store_orders o WHERE o.id = NEW.order_id;
  END IF;
  UPDATE needs_you n SET resolved_at = now()
  WHERE n.contact_id = v_contact AND n.resolved_at IS NULL AND CASE n.reason
    WHEN 'refund_due' THEN NOT EXISTS (SELECT 1 FROM store_orders o WHERE o.contact_id = v_contact AND (o.owed_paise > 0 OR o.refund_failed))
    WHEN 'payment_due' THEN NOT EXISTS (SELECT 1 FROM store_orders o WHERE o.contact_id = v_contact AND o.due_paise > 0)
    WHEN 'documents_in' THEN NOT EXISTS (SELECT 1 FROM store_documents d JOIN store_orders o ON o.id = d.order_id
      WHERE o.contact_id = v_contact AND o.status = 'open' AND d.status = 'received')
    WHEN 'documents_due' THEN NOT EXISTS (SELECT 1 FROM store_documents d JOIN store_orders o ON o.id = d.order_id
      WHERE o.contact_id = v_contact AND o.status = 'open' AND d.status IN ('missing', 'again'))
    WHEN 'order_check' THEN v_checked
    ELSE FALSE END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.store_need_settled() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER store_need_settled AFTER UPDATE ON store_orders FOR EACH ROW EXECUTE FUNCTION store_need_settled();
CREATE OR REPLACE TRIGGER store_need_settled AFTER UPDATE OF status ON store_documents FOR EACH ROW EXECUTE FUNCTION store_need_settled();

-- Without Store there is no payment and no document either.
CREATE OR REPLACE FUNCTION feature_on(p_account UUID, p_feature TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM account_features f WHERE f.account_id = p_account AND f.state = 'off'
      AND (f.feature = p_feature OR (f.feature = 'ads' AND p_feature IN ('ad_reports', 'audiences', 'ad_rules'))
           OR (f.feature = 'store' AND p_feature IN ('store_payments', 'store_documents'))));
$$;

-- These functions are long and changed by many: the new lines go into them as they stand.
DO $$
DECLARE
  v_def TEXT; v_old TEXT; v_new TEXT; v_was TEXT;
BEGIN
  v_def := pg_get_functiondef('public.feature_switches()'::regprocedure);
  v_old := $x$('api_keys', 'webhook_endpoints'$x$;
  v_new := $x$('store', 'store_settings', 'account_id', 'is_on', 'true', 'false', TRUE),
    ('store_payments', 'store_settings', 'account_id', 'payment_on', 'true', 'false', TRUE),
    ('store_documents', 'store_settings', 'account_id', 'documents_on', 'true', 'false', TRUE),
    $x$;
  IF position('store_settings' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'feature_switches() is not as expected'; END IF;
    EXECUTE replace(v_def, v_old, v_new || v_old);
  END IF;

  v_def := pg_get_functiondef('public.agencies_first_packages()'::regprocedure);
  IF position('"store"' IN v_def) = 0 THEN
    IF position('{"ads":"off"' IN v_def) = 0 THEN RAISE EXCEPTION 'agencies_first_packages() is not as expected'; END IF;
    EXECUTE replace(v_def, '{"ads":"off"', '{"store":"off","ads":"off"');
  END IF;

  -- A campaign keeps quiet while Store has a message planned for the person.
  FOREACH v_old IN ARRAY ARRAY['public.drip_candidates(uuid)', 'public.first_replies_due(uuid)'] LOOP
    v_def := pg_get_functiondef(v_old::regprocedure);
    IF position('store_sends' IN v_def) = 0 THEN
      v_new := $x$AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL)$x$;
      IF position(v_new IN v_def) = 0 THEN RAISE EXCEPTION '% is not as expected', v_old; END IF;
      EXECUTE replace(v_def, v_new, v_new || $x$
    AND NOT EXISTS (SELECT 1 FROM store_sends q JOIN store_orders so ON so.id = q.order_id WHERE so.contact_id = c.id AND q.status IN ('waiting', 'sending'))$x$);
    END IF;
  END LOOP;

  -- One who bought is a closed lead, which nobody follows up; but papers that came in and money that is owed must show.
  FOR v_old, v_was, v_new IN VALUES
    ('public.raise_need(uuid, text, text)', $x$s.kind IS DISTINCT FROM 'closed'$x$, $x$(s.kind IS DISTINCT FROM 'closed' OR store_need(p_reason))$x$),
    ('public.raise_need(uuid, text, text)', $x$detail = EXCLUDED.detail
$x$, $x$detail = EXCLUDED.detail
  WHERE NOT store_need(needs_you.reason) OR store_need(EXCLUDED.reason)
$x$),
    ('public.stop_following_up(uuid, text)', $x$WHERE contact_id = p_contact_id AND resolved_at IS NULL$x$, $x$WHERE contact_id = p_contact_id AND resolved_at IS NULL AND (p_reason = 'deleted' OR NOT store_need(reason))$x$),
    ('public.chat_moved_on()', $x$resolved_at IS NULL AND reason <> 'unanswered'$x$, $x$resolved_at IS NULL AND reason <> 'unanswered' AND NOT store_need(reason)$x$),
    ('public.next_follow_up(uuid)', $x$WHERE c.id = p_contact_id AND s.kind = 'closed'$x$, $x$WHERE c.id = p_contact_id AND s.kind = 'closed'
             AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.contact_id = c.id AND n.resolved_at IS NULL AND store_need(n.reason))$x$),
    ('public.inbox_rows()', $x$WHEN s.kind = 'closed' THEN jsonb$x$, $x$WHEN s.kind = 'closed' AND store_need(n.reason) IS NOT TRUE THEN jsonb$x$),
    ('public.inbox_rows()', $x$WHEN v.status = 'closed' OR s.kind = 'closed' THEN NULL$x$, $x$WHEN store_need(n.reason) THEN 'late'
      WHEN v.status = 'closed' OR s.kind = 'closed' THEN NULL$x$)
  LOOP
    v_def := pg_get_functiondef(v_old::regprocedure);
    IF position(v_new IN v_def) = 0 THEN
      IF position(v_was IN v_def) = 0 THEN RAISE EXCEPTION '% is not as expected', v_old; END IF;
      EXECUTE replace(v_def, v_was, v_new);
    END IF;
  END LOOP;

  -- Joining another account deletes the old one, which must not take these with it.
  v_def := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
  v_old := 'UNION ALL SELECT 1 FROM drip_campaigns WHERE account_id = v_old_account_id';
  v_new := 'UNION ALL SELECT 1 FROM store_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM store_orders WHERE account_id = v_old_account_id';
  IF position('store_orders' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'redeem_invitation() is not as expected'; END IF;
    EXECUTE replace(v_def, v_old, v_old || E'\n    ' || v_new);
  END IF;
END $$;
CREATE OR REPLACE TRIGGER zz_keep_feature_off BEFORE INSERT OR UPDATE ON store_settings FOR EACH ROW EXECUTE FUNCTION keep_feature_off();
UPDATE agency_packages SET features = features || '{"store":"off"}' WHERE name = 'Basic' AND NOT features ? 'store';
