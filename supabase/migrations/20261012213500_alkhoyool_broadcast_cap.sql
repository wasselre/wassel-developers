-- Broadcast audience cap (owner, 2026-10-12): "groups of 200 for the first
-- 800 who never got a broadcast". alk_broadcast_create takes p_max: after the
-- skip rule, a random (stable) sample of at most p_max recipients is kept and
-- the rest stay free for the next broadcast. The skip rule now also accepts
-- "any earlier broadcast" (the page sends 3650 days). The old 7-argument call
-- keeps working without a cap. Tag rules (only these tags / not those) are
-- applied in the page to the clients it sends.
BEGIN;

ALTER TABLE public.alk_broadcasts ADD COLUMN cap_limit integer, ADD COLUMN capped_out integer NOT NULL DEFAULT 0;

CREATE FUNCTION public.alk_broadcast_create(p_id uuid, p_label text, p_project uuid, p_note text, p_clients uuid[], p_filter jsonb, p_skip_days integer, p_max integer)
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

  recent := 0;
  IF p_skip_days > 0 THEN
    WITH gone AS (
      DELETE FROM _bc_contacts t WHERE EXISTS (
        SELECT 1 FROM public.alk_broadcast_recipients br JOIN public.alk_broadcasts b ON b.id = br.broadcast_id
         WHERE br.contact_id = t.contact_id AND br.status = 'tagged' AND coalesce(b.tagged_at, b.created_at) > now() - make_interval(days => p_skip_days))
      RETURNING 1)
    SELECT count(*) INTO recent FROM gone;
  END IF;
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
  RETURN public.alk_broadcast_summary(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_create(p_id uuid, p_label text, p_project uuid, p_note text, p_clients uuid[], p_filter jsonb, p_skip_days integer)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT public.alk_broadcast_create(p_id, p_label, p_project, p_note, p_clients, p_filter, p_skip_days, NULL::integer) $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('id', b.id, 'tag_name', b.tag_name, 'label', b.label, 'project_id', b.project_id,
    'project_name', (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = b.project_id), 'note', b.note, 'status', b.status,
    'client_count', b.client_count, 'recipient_count', b.recipient_count, 'unreachable_count', b.unreachable_count,
    'skipped_recent', b.skipped_recent, 'skip_recent_days', b.skip_recent_days, 'cap_limit', b.cap_limit, 'capped_out', b.capped_out, 'created_at', b.created_at, 'tagged_at', b.tagged_at,
    'created_by_name', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = b.created_by), 'last_error', b.last_error,
    'series_id', b.series_id, 'series_index', b.series_index, 'series_count', b.series_count, 'filter', b.filter,
    'missing', (SELECT jsonb_build_object('recorded', count(*), 'pending', count(*) FILTER (WHERE x.status IN ('pending', 'creating')),
                  'created', count(*) FILTER (WHERE x.status = 'created'), 'failed', count(*) FILTER (WHERE x.status = 'failed'),
                  'no_phone', count(*) FILTER (WHERE x.status = 'no_phone'),
                  'last_error', (SELECT y.error FROM public.alk_broadcast_missing y WHERE y.broadcast_id = b.id AND y.status = 'failed' ORDER BY y.updated_at DESC LIMIT 1))
                  FROM public.alk_broadcast_missing x WHERE x.broadcast_id = b.id),
    'progress', public.alk_broadcast_progress(b.id))
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

REVOKE ALL ON FUNCTION public.alk_broadcast_create(uuid, text, uuid, text, uuid[], jsonb, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_create(uuid, text, uuid, text, uuid[], jsonb, integer, integer) TO authenticated, service_role;

COMMIT;
