-- Contacts the ManyChat collector must read by ID (owner, 2026-10-12). The
-- collector discovers conversations through ManyChat's Inbox thread list, and
-- contacts the app created through the API never appear there: 39 of the 117
-- people who tapped the 11 October broadcast were invisible to the app. After
-- each Inbox scan the collector now reads a few watched contacts directly
-- (details + messages), each about every 30 minutes, while they are watched:
--   • contacts the app created for a broadcast — 30 days;
--   • recipients of a broadcast tagged in the last 8 days whose conversation
--     the collector has never read.
BEGIN;

CREATE TABLE public.alk_manychat_watch (
  account_id text NOT NULL DEFAULT '1569714' CHECK (account_id = '1569714'),
  contact_id text NOT NULL CHECK (contact_id ~ '^[0-9]{1,20}$'),
  reason text NOT NULL CHECK (reason IN ('created_by_app', 'broadcast_recipient')),
  until timestamptz NOT NULL,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, contact_id)
);
CREATE INDEX alk_manychat_watch_due ON public.alk_manychat_watch (until, checked_at);
ALTER TABLE public.alk_manychat_watch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_manychat_watch FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_manychat_watch TO service_role;

-- A contact the app creates is watched for 30 days.
CREATE FUNCTION alkhoyool_private.watch_created_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'created' AND NEW.contact_id ~ '^[0-9]{1,20}$' THEN
    INSERT INTO public.alk_manychat_watch (contact_id, reason, until) VALUES (NEW.contact_id, 'created_by_app', now() + interval '30 days')
    ON CONFLICT (account_id, contact_id) DO UPDATE SET until = greatest(public.alk_manychat_watch.until, excluded.until);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_watch_created_contact AFTER INSERT OR UPDATE OF status, contact_id ON public.alk_broadcast_missing
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.watch_created_contact();

-- Service role (collector): the next watched contacts to read. Recent
-- broadcast recipients the collector never read are added first.
CREATE FUNCTION public.alk_manychat_watch_due(p_limit integer) RETURNS TABLE (contact_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  INSERT INTO public.alk_manychat_watch (contact_id, reason, until)
  SELECT DISTINCT ON (r.contact_id) r.contact_id, 'broadcast_recipient', coalesce(b.tagged_at, b.created_at) + interval '8 days'
    FROM public.alk_broadcast_recipients r JOIN public.alk_broadcasts b ON b.id = r.broadcast_id
    JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = r.contact_id
   WHERE r.status = 'tagged' AND r.contact_id ~ '^[0-9]{1,20}$' AND coalesce(b.tagged_at, b.created_at) > now() - interval '8 days' AND NOT k.history_complete
   ORDER BY r.contact_id, coalesce(b.tagged_at, b.created_at) DESC
  ON CONFLICT (account_id, contact_id) DO UPDATE SET until = greatest(public.alk_manychat_watch.until, excluded.until);
  RETURN QUERY
    SELECT w.contact_id FROM public.alk_manychat_watch w
     WHERE w.until > now() AND (w.checked_at IS NULL OR w.checked_at < now() - interval '30 minutes')
     ORDER BY w.checked_at NULLS FIRST, w.contact_id
     LIMIT greatest(0, least(p_limit, 20));
END $$;

-- Service role (collector): this contact was just read.
CREATE FUNCTION public.alk_manychat_watch_checked(p_contact text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ UPDATE public.alk_manychat_watch SET checked_at = now() WHERE account_id = '1569714' AND contact_id = p_contact $$;

-- Contacts already created for broadcasts.
INSERT INTO public.alk_manychat_watch (contact_id, reason, until)
SELECT DISTINCT m.contact_id, 'created_by_app', m.updated_at + interval '30 days'
  FROM public.alk_broadcast_missing m WHERE m.status = 'created' AND m.contact_id ~ '^[0-9]{1,20}$'
ON CONFLICT DO NOTHING;

REVOKE ALL ON FUNCTION alkhoyool_private.watch_created_contact(), public.alk_manychat_watch_due(integer), public.alk_manychat_watch_checked(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_manychat_watch_due(integer), public.alk_manychat_watch_checked(text) TO service_role;

COMMIT;
