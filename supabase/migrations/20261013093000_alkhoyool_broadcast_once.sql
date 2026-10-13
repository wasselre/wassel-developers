-- A client gets at most one broadcast tag, ever (owner, 2026-10-13: "after
-- creating a tag today for a client it should never create a new one
-- tomorrow"). Anyone already in a broadcast, prepared or tagged, is left out
-- of every new audience by contact and by client, whatever the filters or the
-- skip choice. A trigger on the recipient list enforces it for every path
-- (preparing, creating ManyChat contacts, retries). A failed tag does not count.
--
-- Also: stored results went stale. Samma-d2-g-4 kept totals computed while its
-- tags were still being added (54 tagged, 0 taps) because the list refreshed
-- only 5 of 6 broadcasts per open. Totals are now cleared whenever a
-- broadcast's status or recipients change, and the list refreshes up to 20.
BEGIN;

CREATE FUNCTION alkhoyool_private.broadcast_totals_stale() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.recipient_count IS DISTINCT FROM OLD.recipient_count OR NEW.tagged_at IS DISTINCT FROM OLD.tagged_at THEN
    NEW.totals_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a_alk_broadcast_totals_stale BEFORE UPDATE ON public.alk_broadcasts
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.broadcast_totals_stale();
UPDATE public.alk_broadcasts SET totals_at = NULL;

CREATE OR REPLACE FUNCTION public.alk_broadcasts_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE stale uuid;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  FOR stale IN SELECT id FROM public.alk_broadcasts
                WHERE status <> 'ready' AND (totals_at IS NULL OR (totals_at < now() - interval '15 minutes' AND totals_at < coalesce(tagged_at, created_at) + interval '8 days'))
                ORDER BY totals_at NULLS FIRST, created_at DESC LIMIT 20 LOOP
    PERFORM alkhoyool_private.broadcast_refresh(stale);
  END LOOP;
  RETURN coalesce((SELECT jsonb_agg(public.alk_broadcast_summary(b.id) || jsonb_build_object('totals', b.totals, 'totals_at', b.totals_at) ORDER BY b.created_at DESC)
                     FROM (SELECT * FROM public.alk_broadcasts ORDER BY created_at DESC LIMIT 60) b), '[]'::jsonb);
END $$;

CREATE FUNCTION alkhoyool_private.broadcast_once() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.alk_broadcast_recipients br
              WHERE br.broadcast_id <> NEW.broadcast_id AND br.status IN ('pending', 'tagging', 'tagged')
                AND (br.contact_id = NEW.contact_id OR (NEW.client_id IS NOT NULL AND br.client_id = NEW.client_id))) THEN
    RETURN NULL; -- already in another broadcast: never twice
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a_alk_broadcast_once BEFORE INSERT ON public.alk_broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.broadcast_once();

CREATE OR REPLACE FUNCTION public.alk_broadcast_create(p_id uuid, p_label text, p_project uuid, p_note text, p_clients uuid[], p_filter jsonb, p_skip_days integer, p_max integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  ws uuid := alkhoyool_private.broadcast_manager();
  me uuid := alkhoyool_private.app_user_id();
  label text := regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g');
  tag text;
  existing public.alk_broadcasts;
  clients integer; reachable integer; recent integer; capped integer := 0;
BEGIN
  SELECT * INTO existing FROM public.alk_broadcasts WHERE id = p_id;
  IF FOUND THEN
    IF existing.created_by IS DISTINCT FROM me THEN RAISE EXCEPTION 'request_conflict'; END IF;
    RETURN public.alk_broadcast_summary(p_id);
  END IF;
  IF label = '' OR char_length(label) > 60 OR label ~ '[,[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_label'; END IF;
  IF p_skip_days IS NULL OR p_skip_days < 0 OR p_skip_days > 3650 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  IF p_max IS NOT NULL AND (p_max < 1 OR p_max > 20000) THEN RAISE EXCEPTION 'invalid_max'; END IF;
  IF p_clients IS NULL OR cardinality(p_clients) = 0 OR cardinality(p_clients) > 50000 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  IF p_filter IS NOT NULL AND (jsonb_typeof(p_filter) <> 'object' OR char_length(p_filter::text) > 20000) THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  IF p_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_project AND m.name = 'all_projects') THEN
    RAISE EXCEPTION 'unknown_project'; END IF;
  tag := 'BC-' || to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') || '-' || label;
  IF EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE lower(tag_name) = lower(tag)) THEN RAISE EXCEPTION 'tag_exists'; END IF;

  -- Real, non-retired clients only.
  CREATE TEMP TABLE _bc_clients ON COMMIT DROP AS
    SELECT DISTINCT r.id FROM unnest(p_clients) c(id) JOIN public.records r ON r.id = c.id JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'clients' AND coalesce(r.data->>'is_retired', 'false') <> 'true';
  SELECT count(*) INTO clients FROM _bc_clients;
  IF clients = 0 THEN RAISE EXCEPTION 'audience_empty'; END IF;

  -- Their WhatsApp contacts in ManyChat (one row per contact).
  CREATE TEMP TABLE _bc_contacts ON COMMIT DROP AS
    SELECT DISTINCT ON (l.contact_id) l.contact_id, l.client_id
      FROM _bc_clients c JOIN public.alkhoyool_manychat_client_links l ON l.client_id = c.id AND l.account_id = '1569714'
      JOIN public.alkhoyool_manychat_contacts k ON k.account_id = l.account_id AND k.contact_id = l.contact_id AND coalesce(k.whatsapp_id, '') <> ''
     ORDER BY l.contact_id, l.linked_at DESC NULLS LAST;
  SELECT count(DISTINCT client_id) INTO reachable FROM _bc_contacts;

  -- Never twice: anyone already in a broadcast (prepared or tagged), by contact or by client, is left out.
  WITH gone AS (
    DELETE FROM _bc_contacts t WHERE EXISTS (
      SELECT 1 FROM public.alk_broadcast_recipients br
       WHERE br.status IN ('pending', 'tagging', 'tagged') AND (br.contact_id = t.contact_id OR br.client_id = t.client_id))
    RETURNING 1)
  SELECT count(*) INTO recent FROM gone;
  IF NOT EXISTS (SELECT 1 FROM _bc_contacts) THEN RAISE EXCEPTION 'audience_empty'; END IF;
  -- A cap keeps a random (stable) sample; the rest stay free for the next broadcast.
  IF p_max IS NOT NULL THEN
    WITH keep AS (SELECT contact_id FROM _bc_contacts ORDER BY md5(contact_id || p_id::text), contact_id LIMIT p_max),
    gone AS (DELETE FROM _bc_contacts t WHERE t.contact_id NOT IN (SELECT contact_id FROM keep) RETURNING 1)
    SELECT count(*) INTO capped FROM gone;
  END IF;
  IF (SELECT count(*) FROM _bc_contacts) > 20000 THEN RAISE EXCEPTION 'audience_too_large'; END IF;

  INSERT INTO public.alk_broadcasts (id, workspace_id, tag_name, label, project_id, note, filter, client_count, recipient_count, unreachable_count, skipped_recent, skip_recent_days, created_by, cap_limit, capped_out)
  VALUES (p_id, ws, tag, label, p_project, nullif(btrim(coalesce(p_note, '')), ''), p_filter, clients, (SELECT count(*) FROM _bc_contacts), clients - reachable, recent, p_skip_days, me, p_max, capped);
  INSERT INTO public.alk_broadcast_recipients (broadcast_id, contact_id, client_id) SELECT p_id, contact_id, client_id FROM _bc_contacts;
  -- The guard trigger may still leave someone out (a broadcast prepared at the same moment).
  UPDATE public.alk_broadcasts SET recipient_count = (SELECT count(*) FROM public.alk_broadcast_recipients WHERE broadcast_id = p_id) WHERE id = p_id;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_missing_record(p_id uuid, p_clients uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF NOT EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE id = p_id) THEN RAISE EXCEPTION 'not_found'; END IF;
  IF p_clients IS NULL OR cardinality(p_clients) > 50000 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  INSERT INTO public.alk_broadcast_missing (broadcast_id, client_id, phone, status, error)
  SELECT p_id, r.id, alkhoyool_private.broadcast_whatsapp_phone(r.raw),
         CASE WHEN alkhoyool_private.broadcast_whatsapp_phone(r.raw) IS NULL THEN 'no_phone' ELSE 'pending' END,
         alkhoyool_private.broadcast_phone_problem(r.raw)
    FROM (SELECT DISTINCT r.id, r.data->>'phone_number' AS raw
            FROM unnest(p_clients) c(id) JOIN public.records r ON r.id = c.id JOIN public.models m ON m.id = r.model_id
           WHERE m.name = 'clients' AND coalesce(r.data->>'is_retired', 'false') <> 'true') r
   WHERE NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links l JOIN public.alkhoyool_manychat_contacts k
                       ON k.account_id = l.account_id AND k.contact_id = l.contact_id AND coalesce(k.whatsapp_id, '') <> ''
                      WHERE l.client_id = r.id)
     -- Never twice: a client already in any broadcast is not offered again.
     AND NOT EXISTS (SELECT 1 FROM public.alk_broadcast_recipients br WHERE br.client_id = r.id AND (br.broadcast_id = p_id OR br.status IN ('pending', 'tagging', 'tagged')))
  ON CONFLICT DO NOTHING;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.broadcast_once(), alkhoyool_private.broadcast_totals_stale() FROM PUBLIC, anon, authenticated;

COMMIT;
