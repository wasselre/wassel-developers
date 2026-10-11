-- Broadcast groups (owner, 2026-10-11): a prepared audience can be split into
-- groups of a chosen size. Each group is its own broadcast with its own tag
-- (BC-<date>-<group name>-1, -2, …), so the team can send one group at a time
-- and compare them. Recipients are spread in a stable random order, so groups
-- are alike. Only an audience whose tags were never added can be split.
BEGIN;

ALTER TABLE public.alk_broadcasts
  ADD COLUMN series_id uuid,
  ADD COLUMN series_index integer,
  ADD COLUMN series_count integer;
ALTER TABLE public.alk_broadcasts DROP CONSTRAINT alk_broadcasts_label_check;
ALTER TABLE public.alk_broadcasts ADD CONSTRAINT alk_broadcasts_label_check CHECK (char_length(label) BETWEEN 1 AND 70);
CREATE INDEX alk_broadcasts_series ON public.alk_broadcasts (series_id, series_index) WHERE series_id IS NOT NULL;

CREATE FUNCTION public.alk_broadcast_split(p_id uuid, p_group_size integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b public.alk_broadcasts;
  n integer; total integer; k integer; gid uuid;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  SELECT * INTO b FROM public.alk_broadcasts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  -- A repeated press returns the groups already made.
  IF b.series_id IS NOT NULL THEN
    RETURN (SELECT jsonb_agg(public.alk_broadcast_summary(x.id) ORDER BY x.series_index) FROM public.alk_broadcasts x WHERE x.series_id = b.series_id);
  END IF;
  IF b.status <> 'ready' OR b.tagging_started_at IS NOT NULL THEN RAISE EXCEPTION 'not_splittable'; END IF;
  IF p_group_size IS NULL OR p_group_size < 1 OR p_group_size > 20000 THEN RAISE EXCEPTION 'invalid_group_size'; END IF;
  SELECT count(*) INTO total FROM public.alk_broadcast_recipients WHERE broadcast_id = p_id;
  n := ceil(total::numeric / p_group_size)::int;
  IF n <= 1 THEN RETURN jsonb_build_array(public.alk_broadcast_summary(p_id)); END IF;
  IF n > 200 THEN RAISE EXCEPTION 'too_many_groups'; END IF;
  IF EXISTS (SELECT 1 FROM public.alk_broadcasts x, generate_series(1, n) i WHERE lower(x.tag_name) = lower(b.tag_name || '-' || i)) THEN
    RAISE EXCEPTION 'tag_exists'; END IF;

  CREATE TEMP TABLE _bc_groups ON COMMIT DROP AS
    SELECT contact_id, ceil(row_number() OVER (ORDER BY md5(contact_id || p_id::text), contact_id)::numeric / p_group_size)::int AS grp
      FROM public.alk_broadcast_recipients WHERE broadcast_id = p_id;

  FOR k IN 2..n LOOP
    gid := gen_random_uuid();
    INSERT INTO public.alk_broadcasts (id, workspace_id, tag_name, label, project_id, note, filter, client_count, recipient_count,
                                       unreachable_count, skipped_recent, skip_recent_days, created_by, created_at, series_id, series_index, series_count)
    VALUES (gid, b.workspace_id, b.tag_name || '-' || k, b.label || '-' || k, b.project_id, b.note, b.filter, 0, 0,
            0, 0, b.skip_recent_days, b.created_by, b.created_at - make_interval(secs => k / 1000.0), p_id, k, n);  -- lists as 1, 2, 3 (newest first)
    UPDATE public.alk_broadcast_recipients r SET broadcast_id = gid
      FROM _bc_groups x WHERE r.broadcast_id = p_id AND r.contact_id = x.contact_id AND x.grp = k;
    UPDATE public.alk_broadcasts SET
      recipient_count = (SELECT count(*) FROM public.alk_broadcast_recipients WHERE broadcast_id = gid),
      client_count = (SELECT count(DISTINCT client_id) FROM public.alk_broadcast_recipients WHERE broadcast_id = gid)
     WHERE id = gid;
  END LOOP;
  -- The first group keeps the audience notes (unreachable / skipped clients).
  UPDATE public.alk_broadcasts SET tag_name = b.tag_name || '-1', label = b.label || '-1', series_id = p_id, series_index = 1, series_count = n,
         recipient_count = (SELECT count(*) FROM public.alk_broadcast_recipients WHERE broadcast_id = p_id),
         client_count = (SELECT count(DISTINCT client_id) FROM public.alk_broadcast_recipients WHERE broadcast_id = p_id)
   WHERE id = p_id;
  RETURN (SELECT jsonb_agg(public.alk_broadcast_summary(x.id) ORDER BY x.series_index) FROM public.alk_broadcasts x WHERE x.series_id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('id', b.id, 'tag_name', b.tag_name, 'label', b.label, 'project_id', b.project_id,
    'project_name', (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = b.project_id), 'note', b.note, 'status', b.status,
    'client_count', b.client_count, 'recipient_count', b.recipient_count, 'unreachable_count', b.unreachable_count,
    'skipped_recent', b.skipped_recent, 'skip_recent_days', b.skip_recent_days, 'created_at', b.created_at, 'tagged_at', b.tagged_at,
    'created_by_name', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = b.created_by), 'last_error', b.last_error,
    'series_id', b.series_id, 'series_index', b.series_index, 'series_count', b.series_count,
    'progress', public.alk_broadcast_progress(b.id))
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

REVOKE ALL ON FUNCTION public.alk_broadcast_split(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_split(uuid, integer) TO authenticated, service_role;

COMMIT;
