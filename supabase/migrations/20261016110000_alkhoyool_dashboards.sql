-- Dashboards each manager builds (owner, 2026-10-15). A dashboard is a list
-- of cards; every card answers one question:
--   who    — a group of clients: everyone, new arrivals (by first contact),
--            broadcasts, ManyChat campaigns; narrowed by stage, owner, project;
--   when   — a period;
--   what   — clients, events, tasks, task results, a funnel or a journey;
--   by     — a breakdown (type, status, result, person, day, week, stage…).
-- Numbers come from the client timeline (20261016100000), and every number
-- opens the clients behind it. A person only ever counts clients they may see.
BEGIN;

CREATE TABLE public.alk_dashboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  shared boolean NOT NULL DEFAULT false,
  cards jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(cards) = 'array' AND jsonb_array_length(cards) <= 24),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_dashboards_owner ON public.alk_dashboards (owner_user_id);
ALTER TABLE public.alk_dashboards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_dashboards FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_dashboards TO service_role;

CREATE FUNCTION alkhoyool_private.dashboard_user() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_member()) THEN
    RAISE EXCEPTION 'Permission required: sales dashboards' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END $$;

CREATE FUNCTION public.alk_dashboards_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'shared', d.shared, 'cards', d.cards, 'mine', d.owner_user_id = me,
      'owner', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = d.owner_user_id), 'updated_at', d.updated_at)
      ORDER BY (d.owner_user_id = me) DESC, d.updated_at DESC)
    FROM public.alk_dashboards d WHERE d.owner_user_id = me OR d.shared), '[]'::jsonb);
END $$;

-- Create or update (owner only). p_id comes from the browser, so a repeated save is one dashboard.
CREATE FUNCTION public.alk_dashboard_save(p_id uuid, p_name text, p_shared boolean, p_cards jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user(); d public.alk_dashboards;
BEGIN
  IF p_cards IS NULL OR jsonb_typeof(p_cards) <> 'array' OR jsonb_array_length(p_cards) > 24 OR length(p_cards::text) > 100000 THEN RAISE EXCEPTION 'invalid_cards'; END IF;
  IF btrim(coalesce(p_name, '')) = '' OR char_length(btrim(p_name)) > 80 THEN RAISE EXCEPTION 'invalid_name'; END IF;
  SELECT * INTO d FROM public.alk_dashboards WHERE id = p_id;
  IF FOUND AND d.owner_user_id <> me THEN RAISE EXCEPTION 'Permission required: only its owner edits a dashboard' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.alk_dashboards AS x (id, owner_user_id, name, shared, cards) VALUES (p_id, me, btrim(p_name), coalesce(p_shared, false), p_cards)
  ON CONFLICT (id) DO UPDATE SET name = excluded.name, shared = excluded.shared, cards = excluded.cards, updated_at = now();
  RETURN (SELECT jsonb_build_object('id', id, 'name', name, 'shared', shared, 'cards', cards, 'mine', true, 'updated_at', updated_at) FROM public.alk_dashboards WHERE id = p_id);
END $$;

CREATE FUNCTION public.alk_dashboard_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  DELETE FROM public.alk_dashboards WHERE id = p_id AND owner_user_id = me;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
END $$;

-- ------------------------------------------------------------------ the group
-- Clients the caller may see, with the moment each joined the group (t0).
--   all          — every client; t0 = the period start
--   new_arrivals — first contact in the period: first WhatsApp message, first call
--                  in, or a client created in the app (not imported); channel any|whatsapp|call|created
--   broadcasts   — recipients of these app broadcasts; t0 = when their tag was added
--   campaigns    — clients with these ManyChat campaigns (taps); t0 = their first tap
-- filters (current client fields): stages, statuses, owners, projects.
CREATE FUNCTION alkhoyool_private.dashboard_group(p_spec jsonb, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (client_id uuid, t0 timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  g jsonb := coalesce(p_spec->'group', '{"kind":"all"}'); f jsonb := coalesce(p_spec->'filters', '{}');
  kind text := coalesce(g->>'kind', 'all'); ch text := coalesce(g->>'channel', 'any');
  m_clients uuid := (SELECT id FROM public.models WHERE name = 'clients');
  all_access boolean := alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_reads_all();
BEGIN
  RETURN QUERY
  WITH base AS (
    SELECT r.id, r.data, r.created_at FROM public.records r
     WHERE r.model_id = m_clients AND coalesce(r.data->>'is_retired', 'false') <> 'true'
       AND (all_access OR alkhoyool_private.sales_record_access(r.model_id, r.id, r.data))
       AND (NOT (f ? 'stages') OR r.data->>'client_stage' IN (SELECT jsonb_array_elements_text(f->'stages')))
       AND (NOT (f ? 'statuses') OR r.data->>'client_status' IN (SELECT jsonb_array_elements_text(f->'statuses')))
       AND (NOT (f ? 'owners') OR alkhoyool_private.sales_id(r.data->'client_owner') IN (SELECT jsonb_array_elements_text(f->'owners')))
       AND (NOT (f ? 'projects') OR alkhoyool_private.sales_id(r.data->'main_project_id') IN (SELECT jsonb_array_elements_text(f->'projects')))),
  firsts AS MATERIALIZED (
    -- first inbound WhatsApp message ever, for contacts who wrote in the period
    SELECT l.client_id AS id, f.at, 'whatsapp' AS via
      FROM (SELECT DISTINCT i2.contact_id FROM public.alkhoyool_manychat_items i2
             WHERE kind = 'new_arrivals' AND ch IN ('any', 'whatsapp')
               AND i2.account_id = '1569714' AND i2.channel = 'whatsapp' AND i2.item_kind = 'message' AND i2.direction = 'in'
               AND i2.occurred_at BETWEEN p_from AND p_to) cand
      JOIN public.alkhoyool_manychat_client_links l ON l.account_id = '1569714' AND l.contact_id = cand.contact_id
      CROSS JOIN LATERAL (SELECT i.occurred_at AS at FROM public.alkhoyool_manychat_items i
                           WHERE i.account_id = '1569714' AND i.contact_id = cand.contact_id AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.direction = 'in'
                           ORDER BY i.occurred_at LIMIT 1) f
    UNION ALL
    SELECT alkhoyool_private.as_uuid(public._link_client_id_of(c.data)), min((c.data->>'call_time')::timestamptz), 'call'
      FROM public.records c WHERE kind = 'new_arrivals' AND ch IN ('any', 'call') AND c.model_id = (SELECT id FROM public.models WHERE name = 'phone_calls')
       AND c.data->>'direction' = 'inbound' AND c.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}T' AND public._link_client_id_of(c.data) IS NOT NULL
     GROUP BY 1
    UNION ALL
    SELECT r.id, r.created_at, 'created' FROM base r WHERE kind = 'new_arrivals' AND ch IN ('any', 'created') AND NOT (r.data ? 'source_import')),
  arrivals AS MATERIALIZED (SELECT id, min(at) AS at FROM firsts GROUP BY id),
  -- each group computed once, then matched to the clients the person may see
  members AS MATERIALIZED (
    SELECT a.id, a.at FROM arrivals a WHERE kind = 'new_arrivals' AND a.at BETWEEN p_from AND p_to
    UNION ALL
    SELECT br.client_id, min(br.tagged_at) FROM public.alk_broadcast_recipients br
     WHERE kind = 'broadcasts' AND br.status = 'tagged' AND br.client_id IS NOT NULL
       AND br.broadcast_id::text IN (SELECT jsonb_array_elements_text(g->'broadcast_ids')) GROUP BY br.client_id
    UNION ALL
    SELECT coalesce(e.client_id, l.client_id), min(e.at) FROM public.alk_manychat_signal_events e
      LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = e.account_id AND l.contact_id = e.contact_id
     WHERE kind = 'campaigns' AND e.campaign IN (SELECT jsonb_array_elements_text(g->'campaigns')) AND coalesce(e.client_id, l.client_id) IS NOT NULL
     GROUP BY 1)
  SELECT b.id, CASE WHEN kind = 'all' THEN p_from ELSE m.at END
    FROM base b LEFT JOIN members m ON m.id = b.id
   WHERE kind = 'all' OR (m.id IS NOT NULL AND m.at <= p_to);
END $$;

-- ------------------------------------------------------------------ a card
-- p_spec: {group, filters, period:{from,to}, measure, breakdown, kinds}
-- measure: clients | events | tasks | task_results | funnel | journey
-- Returns {clients, rows:[{key, value, clients}], …}. With p_key, returns the
-- clients behind that row instead (up to 500).
CREATE FUNCTION public.alk_dashboard_card(p_spec jsonb, p_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  p_from timestamptz := coalesce(nullif(p_spec->'period'->>'from', '')::timestamptz, now() - interval '7 days');
  p_to timestamptz := coalesce(nullif(p_spec->'period'->>'to', '')::timestamptz, now());
  measure text := coalesce(p_spec->>'measure', 'clients');
  bk text := coalesce(p_spec->>'breakdown', 'none');
  ids uuid[]; out jsonb; total integer;
BEGIN
  IF p_to - p_from > interval '400 days' OR p_to < p_from THEN RAISE EXCEPTION 'invalid_period'; END IF;
  DROP TABLE IF EXISTS _dg, _de, _dk;
  CREATE TEMP TABLE _dg ON COMMIT DROP AS SELECT * FROM alkhoyool_private.dashboard_group(p_spec, p_from, p_to);
  SELECT array_agg(client_id), count(*) INTO ids, total FROM _dg;
  CREATE TEMP TABLE _de ON COMMIT DROP AS
    SELECT e.* FROM alkhoyool_private.timeline_events(coalesce(ids, '{}'), (SELECT coalesce(min(t0), p_from) FROM _dg), p_to) e
      JOIN _dg g ON g.client_id = e.client_id AND e.at >= g.t0 AND e.at <= p_to
     WHERE e.at IS NOT NULL AND (NOT (p_spec ? 'kinds') OR e.kind IN (SELECT jsonb_array_elements_text(p_spec->'kinds')));

  -- one row per (client, key) for the chosen measure and breakdown
  CREATE TEMP TABLE _dk (client_id uuid, key text, n integer) ON COMMIT DROP;
  IF measure = 'clients' THEN
    INSERT INTO _dk SELECT g.client_id,
        CASE bk WHEN 'stage' THEN coalesce(r.data->>'client_stage', '—') WHEN 'status' THEN coalesce(r.data->>'client_status', '—')
                WHEN 'owner' THEN coalesce(alkhoyool_private.sales_id(r.data->'client_owner'), '—')
                WHEN 'day' THEN to_char(g.t0 AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') WHEN 'week' THEN to_char(date_trunc('week', g.t0 AT TIME ZONE 'Asia/Riyadh'), 'YYYY-MM-DD')
                ELSE 'all' END, 1
      FROM _dg g JOIN public.records r ON r.id = g.client_id;
  ELSIF measure = 'events' THEN
    INSERT INTO _dk SELECT e.client_id,
        CASE bk WHEN 'day' THEN to_char(e.at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') WHEN 'week' THEN to_char(date_trunc('week', e.at AT TIME ZONE 'Asia/Riyadh'), 'YYYY-MM-DD')
                WHEN 'person' THEN coalesce(e.actor_user_id::text, e.actor_label, 'system') WHEN 'none' THEN 'all' ELSE e.kind END, count(*)::int
      FROM _de e GROUP BY 1, 2;
  ELSIF measure = 'tasks' THEN
    INSERT INTO _dk SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')),
        CASE bk WHEN 'type' THEN coalesce(alkhoyool_private.sales_id(t.data->'followup_type'), '—')
                WHEN 'person' THEN coalesce(alkhoyool_private.sales_id(t.data->'sales_rep'), '—')
                WHEN 'result' THEN coalesce(t.data->>'call_result', CASE WHEN coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress') THEN 'open' ELSE '—' END)
                WHEN 'day' THEN to_char(t.created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD')
                WHEN 'week' THEN to_char(date_trunc('week', t.created_at AT TIME ZONE 'Asia/Riyadh'), 'YYYY-MM-DD')
                ELSE CASE WHEN coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
                            AND t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now() THEN 'overdue'
                          ELSE coalesce(t.data->>'followup_status', 'open') END END, count(*)::int
      FROM _de e JOIN public.records t ON t.id::text = e.source_id
     WHERE e.kind = 'task_created' GROUP BY 1, 2;
  ELSIF measure = 'task_results' THEN
    INSERT INTO _dk SELECT e.client_id, CASE bk WHEN 'person' THEN coalesce(e.actor_user_id::text, '—') ELSE coalesce(e.detail->>'result', '—') END, count(*)::int
      FROM _de e WHERE e.kind = 'task_done' GROUP BY 1, 2;
  ELSIF measure = 'funnel' THEN
    -- Steps a client reached (not necessarily in order): each is "did it at least once".
    INSERT INTO _dk SELECT g.client_id, s.key, 1 FROM _dg g CROSS JOIN LATERAL (
      SELECT '1_in_group' AS key
      UNION ALL SELECT '2_contacted' WHERE EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id AND (e.kind IN ('whatsapp_staff', 'call_out', 'task_done')))
      UNION ALL SELECT '3_reached' WHERE EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id
                  AND ((e.kind IN ('call_in', 'call_out') AND (e.detail->>'connected')::boolean)
                    OR (e.kind = 'task_done' AND coalesce(e.detail->>'result', '') NOT IN ('', 'no_answer', 'no_response'))))
      UNION ALL SELECT '4_interested' WHERE EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id
                  AND ((e.kind = 'task_done' AND e.detail->>'result' IN ('interested', 'appointment_booked', 'still_interested'))
                    OR (e.kind = 'bot_signal' AND e.detail->>'meaning' IN ('register_interest', 'visit_request', 'sales_request'))))
      UNION ALL SELECT '5_booked' WHERE EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id AND e.kind = 'appointment')
      UNION ALL SELECT '6_visited' WHERE EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id AND e.kind = 'visit')
      UNION ALL SELECT '7_reserved' WHERE EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id AND e.kind = 'reservation')) s;
  ELSIF measure = 'journey' THEN
    -- group → task type → status/result (key "type|outcome"); clients with no task are "none|none".
    INSERT INTO _dk SELECT g.client_id, coalesce(j.key, 'none|none'), coalesce(j.n, 1) FROM _dg g LEFT JOIN LATERAL (
      SELECT coalesce(alkhoyool_private.sales_id(t.data->'followup_type'), '—') || '|' ||
             CASE WHEN t.data->>'followup_status' = 'completed' THEN 'done:' || coalesce(t.data->>'call_result', '—')
                  ELSE coalesce(t.data->>'followup_status', 'open') END AS key, count(*)::int AS n
        FROM _de e JOIN public.records t ON t.id::text = e.source_id
       WHERE e.client_id = g.client_id AND e.kind = 'task_created' GROUP BY 1) j ON true;
  ELSE
    RAISE EXCEPTION 'invalid_measure';
  END IF;

  IF p_key IS NOT NULL THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', c.id, 'name', c.data->>'client_name', 'phone', c.data->>'phone_number',
        'stage', c.data->>'client_stage', 'status', c.data->>'client_status',
        'owner', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = alkhoyool_private.as_uuid(alkhoyool_private.sales_id(c.data->'client_owner'))),
        'since', g.t0, 'n', k.n) ORDER BY k.n DESC, c.data->>'client_name')
      FROM (SELECT client_id, sum(n)::int AS n FROM _dk WHERE key = p_key GROUP BY 1 LIMIT 500) k
      JOIN _dg g ON g.client_id = k.client_id JOIN public.records c ON c.id = k.client_id), '[]'::jsonb);
  END IF;

  SELECT jsonb_build_object('clients', total, 'from', p_from, 'to', p_to, 'measure', measure, 'breakdown', bk,
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', key, 'value', value, 'clients', clients,
          'label', CASE WHEN bk IN ('owner', 'person') THEN (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id::text = z.key) END)
        ORDER BY CASE WHEN measure = 'funnel' OR bk IN ('day', 'week') THEN key END, value DESC), '[]'::jsonb),
      'events', (SELECT count(*) FROM _de))
    INTO out
    FROM (SELECT key, sum(n)::int AS value, count(DISTINCT client_id)::int AS clients FROM _dk WHERE client_id IS NOT NULL GROUP BY key) z;
  RETURN out;
END $$;

-- Groups a manager can pick from: recent broadcasts and ManyChat campaigns.
CREATE FUNCTION public.alk_dashboard_options() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.dashboard_user();
  RETURN jsonb_build_object(
    'broadcasts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'label', b.label, 'tag', b.tag_name, 'at', coalesce(b.tagged_at, b.created_at)) ORDER BY b.created_at DESC)
                              FROM public.alk_broadcasts b WHERE b.status = 'tagged'), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('name', campaign, 'clients', n, 'last', last) ORDER BY last DESC)
                             FROM (SELECT campaign, count(DISTINCT contact_id) n, max(at) last FROM public.alk_manychat_signal_events WHERE campaign IS NOT NULL GROUP BY 1) z), '[]'::jsonb),
    'owners', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email)) ORDER BY u.name_ar)
                          FROM public.users u WHERE u.is_active), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.dashboard_user(), alkhoyool_private.dashboard_group(jsonb, timestamptz, timestamptz),
  public.alk_dashboards_list(), public.alk_dashboard_save(uuid, text, boolean, jsonb), public.alk_dashboard_delete(uuid),
  public.alk_dashboard_card(jsonb, text), public.alk_dashboard_options() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_dashboards_list(), public.alk_dashboard_save(uuid, text, boolean, jsonb), public.alk_dashboard_delete(uuid),
  public.alk_dashboard_card(jsonb, text), public.alk_dashboard_options() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.dashboard_user(), alkhoyool_private.dashboard_group(jsonb, timestamptz, timestamptz) TO service_role;

COMMIT;
