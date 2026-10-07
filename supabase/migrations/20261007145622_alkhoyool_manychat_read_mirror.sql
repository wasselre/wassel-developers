-- Read-only ManyChat mirror for the independent Alkhoyool project.
-- No operational chat_messages/records writes, sales triggers, cron or worker.
CREATE TABLE public.alkhoyool_manychat_contacts (
  account_id text NOT NULL CHECK(account_id = '1569714'),
  contact_id text NOT NULL CHECK(contact_id ~ '^[0-9]+$'),
  display_name text NOT NULL DEFAULT '',
  phone text,
  whatsapp_id text,
  profile jsonb NOT NULL DEFAULT '{}',
  last_activity_at timestamptz,
  last_source_event_id text,
  history_complete boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, contact_id)
);
CREATE INDEX alkhoyool_manychat_contacts_activity ON public.alkhoyool_manychat_contacts(account_id, last_activity_at DESC, contact_id);
CREATE TABLE public.alkhoyool_manychat_items (
  account_id text NOT NULL CHECK(account_id = '1569714'),
  contact_id text NOT NULL CHECK(contact_id ~ '^[0-9]+$'),
  channel text NOT NULL CHECK(channel IN ('facebook','whatsapp','sms','instagram','telegram','tiktok')),
  source_key text NOT NULL,
  item_kind text NOT NULL CHECK(item_kind IN ('message','system')),
  source_message_id text,
  source_event_id text NOT NULL,
  part_index integer NOT NULL DEFAULT 0 CHECK(part_index >= 0),
  direction text CHECK(direction IN ('in','out')),
  sort_id bigint NOT NULL,
  occurred_at timestamptz NOT NULL,
  text_content text NOT NULL DEFAULT '',
  payload jsonb NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, contact_id, channel, source_key),
  FOREIGN KEY(account_id, contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id, contact_id)
);
CREATE INDEX alkhoyool_manychat_items_history ON public.alkhoyool_manychat_items(account_id, contact_id, sort_id DESC, part_index DESC, source_key DESC);
CREATE TABLE public.alkhoyool_manychat_sync (
  account_id text PRIMARY KEY CHECK(account_id = '1569714'),
  state text NOT NULL CHECK(state IN ('idle','syncing','ready','incomplete','error')),
  last_successful_at timestamptz,
  conversations_discovered integer NOT NULL DEFAULT 0 CHECK(conversations_discovered >= 0),
  conversations_completed integer NOT NULL DEFAULT 0 CHECK(conversations_completed >= 0),
  unique_messages integer NOT NULL DEFAULT 0 CHECK(unique_messages >= 0),
  source_inventory_terminal boolean NOT NULL DEFAULT false,
  retained_history_complete boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $mirror_permissions$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alkhoyool_manychat_contacts','alkhoyool_manychat_items','alkhoyool_manychat_sync'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY manychat_admin_read ON public.%I FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_foundation_administrator()))', t);
  END LOOP;
END
$mirror_permissions$;
