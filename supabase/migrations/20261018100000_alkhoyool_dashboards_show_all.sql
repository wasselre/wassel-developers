-- Dashboards show every client to everyone who may use them (owner decision,
-- 18 October 2026: "for now all users see all results, not only their own").
-- Until now a rep's cards counted only their own clients. One switch,
-- alkhoyool_private.dashboards_show_all(), now returns true; while it does:
--   - every card counts all clients for anyone in the Sales team (and
--     administrators), whatever their own client access;
--   - a client's timeline opens for anyone in the Sales team.
-- Nothing else changes: the client pages, lists, tasks and change history keep
-- their own access rules. To go back to "own clients only", replace the switch
-- with one that returns false; nothing else needs to change.
BEGIN;

CREATE FUNCTION alkhoyool_private.dashboards_show_all() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION alkhoyool_private.dashboards_show_all() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.dashboards_show_all() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_group(p_spec jsonb, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (client_id uuid, t0 timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  g jsonb := coalesce(p_spec->'group', '{"kind":"all"}'); f jsonb := coalesce(p_spec->'filters', '{}');
  kind text := coalesce(g->>'kind', 'all'); ch text := coalesce(g->>'channel', 'any');
  in_period boolean := coalesce((g->>'in_period')::boolean, false);
  m_clients uuid := (SELECT id FROM public.models WHERE name = 'clients');
  all_access boolean := alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_reads_all() OR alkhoyool_private.dashboards_show_all();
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
       AND (CASE WHEN in_period
                 THEN br.broadcast_id IN (SELECT b.id FROM public.alk_broadcasts b WHERE b.status = 'tagged' AND coalesce(b.tagged_at, b.created_at) BETWEEN p_from AND p_to)
                 ELSE br.broadcast_id::text IN (SELECT jsonb_array_elements_text(g->'broadcast_ids')) END)
     GROUP BY br.client_id
    UNION ALL
    SELECT coalesce(e.client_id, l.client_id), min(e.at) FROM public.alk_manychat_signal_events e
      LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = e.account_id AND l.contact_id = e.contact_id
     WHERE kind = 'campaigns' AND coalesce(e.client_id, l.client_id) IS NOT NULL
       AND (CASE WHEN in_period
                 THEN e.campaign IN (SELECT DISTINCT e2.campaign FROM public.alk_manychat_signal_events e2 WHERE e2.campaign IS NOT NULL AND e2.at BETWEEN p_from AND p_to)
                 ELSE e.campaign IN (SELECT jsonb_array_elements_text(g->'campaigns')) END)
     GROUP BY 1)
  SELECT b.id, CASE WHEN kind = 'all' THEN p_from ELSE m.at END
    FROM base b LEFT JOIN members m ON m.id = b.id
   WHERE kind = 'all' OR (m.id IS NOT NULL AND m.at <= p_to);
END $$;

CREATE OR REPLACE FUNCTION public.alk_client_timeline(p_client uuid, p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL, p_limit integer DEFAULT 500)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  IF NOT (alkhoyool_private.can_see_client(p_client) OR (alkhoyool_private.dashboards_show_all() AND alkhoyool_private.sales_member())) THEN
    RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'source', e.source, 'source_id', e.source_id, 'detail', e.detail,
      'by', coalesce(e.actor_label, (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = e.actor_user_id)))
      ORDER BY e.at DESC)
    FROM (SELECT * FROM alkhoyool_private.timeline_events(ARRAY[p_client], coalesce(p_from, '-infinity'), coalesce(p_to, 'infinity'))
           WHERE at IS NOT NULL ORDER BY at DESC LIMIT greatest(1, least(p_limit, 2000))) e), '[]'::jsonb);
END $$;

COMMIT;
