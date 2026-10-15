-- One timeline per client (owner, 2026-10-15). Everything that happened to a
-- client, from every source, with its time, who did it and the record it came
-- from — so any number on a dashboard can be traced to the events behind it.
--
-- Sources: the client record; WhatsApp messages (ManyChat copy) and bot
-- signals (button taps, tags, fields); broadcasts; Maqsam calls; tasks
-- (created, assigned, done, cancelled); appointments, visits, reservations;
-- and changes kept by the change history (stage, status, owner, reschedules…)
-- since 20261016090000. Nothing is copied: the timeline reads the sources.
BEGIN;

-- Fields whose changes appear on the timeline (other changes stay in the record's history).
CREATE TABLE public.alk_timeline_fields (
  model_name text NOT NULL,
  field text NOT NULL,
  PRIMARY KEY (model_name, field)
);
INSERT INTO public.alk_timeline_fields VALUES
  ('clients', 'client_stage'), ('clients', 'client_status'), ('clients', 'client_owner'), ('clients', 'main_project_id'),
  ('clients', 'lost_reason'), ('clients', 'is_retired'), ('clients', 'phone_number'),
  ('followups', 'sales_rep'), ('followups', 'scheduled_datetime'), ('followups', 'followup_status'),
  ('appointments', 'appointment_status'), ('appointments', 'appointment_date'),
  ('reservations', 'reservation_status'), ('reservations', 'payment_status');
ALTER TABLE public.alk_timeline_fields ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_timeline_fields FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_timeline_fields TO service_role;

-- kind: client_created | whatsapp_in | whatsapp_out | whatsapp_staff | bot_signal | broadcast |
--       call_in | call_out | task_created | task_assigned | task_done | task_cancelled |
--       appointment | visit | reservation | change
CREATE FUNCTION alkhoyool_private.timeline_events(p_clients uuid[], p_from timestamptz, p_to timestamptz)
RETURNS TABLE (client_id uuid, at timestamptz, kind text, actor_user_id uuid, actor_label text, source text, source_id text, detail jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  WITH c AS (SELECT DISTINCT unnest(p_clients) AS id),
  ct AS (SELECT array_agg(id::text) AS ids FROM c),
  m AS (SELECT id, name FROM public.models WHERE name IN ('clients', 'followups', 'phone_calls', 'appointments', 'visits', 'reservations')),
  links AS MATERIALIZED (SELECT l.contact_id, l.client_id FROM public.alkhoyool_manychat_client_links l JOIN c ON c.id = l.client_id WHERE l.account_id = '1569714'),
  small AS (SELECT cardinality(p_clients) <= 500 AS yes)
  -- the client record
  SELECT r.id, r.created_at, 'client_created', r.created_by_user_id, NULL::text, 'records', r.id::text,
         jsonb_build_object('imported', r.data ? 'source_import', 'source', r.data->>'creation_source', 'sources', r.data->'client_sources')
    FROM public.records r JOIN c ON c.id = r.id WHERE r.model_id = (SELECT id FROM m WHERE name = 'clients') AND r.created_at BETWEEN p_from AND p_to
  UNION ALL
  -- WhatsApp (few clients: per contact; many clients: by time)
  SELECT l.client_id, i.occurred_at,
         CASE WHEN i.direction = 'in' THEN 'whatsapp_in' WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN 'whatsapp_staff' ELSE 'whatsapp_out' END,
         NULL, CASE WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN coalesce(i.payload->>'authorLabel', 'ManyChat Live Chat') END,
         'alkhoyool_manychat_items', i.source_key,
         jsonb_build_object('text', left(i.text_content, 160), 'type', i.payload->'model'->>'type', 'template', i.payload->'model'->'content'->>'name',
                            'reply', jsonb_typeof(i.payload->'model'->'reply') = 'object')
    FROM links l JOIN public.alkhoyool_manychat_items i ON i.account_id = '1569714' AND i.contact_id = l.contact_id AND i.channel = 'whatsapp'
     AND i.item_kind = 'message' AND i.occurred_at BETWEEN p_from AND p_to
   WHERE (SELECT yes FROM small)
  UNION ALL
  SELECT l.client_id, i.occurred_at,
         CASE WHEN i.direction = 'in' THEN 'whatsapp_in' WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN 'whatsapp_staff' ELSE 'whatsapp_out' END,
         NULL, CASE WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN coalesce(i.payload->>'authorLabel', 'ManyChat Live Chat') END,
         'alkhoyool_manychat_items', i.source_key,
         jsonb_build_object('text', left(i.text_content, 160), 'type', i.payload->'model'->>'type', 'template', i.payload->'model'->'content'->>'name',
                            'reply', jsonb_typeof(i.payload->'model'->'reply') = 'object')
    FROM public.alkhoyool_manychat_items i JOIN links l ON l.contact_id = i.contact_id
   WHERE NOT (SELECT yes FROM small) AND i.account_id = '1569714' AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.occurred_at BETWEEN p_from AND p_to
  UNION ALL
  -- bot signals: button taps, tags and fields mapped to a meaning
  SELECT coalesce(e.client_id, l.client_id), e.at, 'bot_signal', NULL, NULL, 'alk_manychat_signal_events', e.source_key,
         jsonb_build_object('meaning', e.meaning, 'label', e.label, 'campaign', e.campaign, 'project_id', e.project_id)
    FROM public.alk_manychat_signal_events e LEFT JOIN links l ON l.contact_id = e.contact_id
   WHERE e.at BETWEEN p_from AND p_to AND (e.client_id IN (SELECT id FROM c) OR (e.client_id IS NULL AND l.client_id IS NOT NULL))
  UNION ALL
  -- broadcasts (when the client's tag was added)
  SELECT br.client_id, br.tagged_at, 'broadcast', b.created_by, NULL, 'alk_broadcasts', b.id::text,
         jsonb_build_object('label', b.label, 'tag', b.tag_name, 'broadcast_id', b.id)
    FROM public.alk_broadcast_recipients br JOIN c ON c.id = br.client_id JOIN public.alk_broadcasts b ON b.id = br.broadcast_id
   WHERE br.status = 'tagged' AND br.tagged_at BETWEEN p_from AND p_to
  UNION ALL
  -- calls
  SELECT alkhoyool_private.as_uuid(public._link_client_id_of(r.data)), (r.data->>'call_time')::timestamptz,
         CASE WHEN r.data->>'direction' = 'inbound' THEN 'call_in' ELSE 'call_out' END, NULL, r.data->>'agent_name', 'records', r.id::text,
         jsonb_build_object('connected', coalesce(r.data->>'status', '') = 'completed', 'status', r.data->>'status', 'state', r.data->>'maqsam_state',
                            'seconds', (r.data->>'duration_seconds')::numeric, 'task_id', nullif(r.data->>'linked_followup_id', ''))
    FROM public.records r
   WHERE r.model_id = (SELECT id FROM m WHERE name = 'phone_calls') AND public._link_client_id_of(r.data) = ANY ((SELECT ids FROM ct)::text[])
     AND r.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}T' AND (r.data->>'call_time')::timestamptz BETWEEN p_from AND p_to
  UNION ALL
  -- tasks: created, done, cancelled
  SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')), x.at, x.kind, x.actor, NULL, 'records', t.id::text,
         jsonb_build_object('type', alkhoyool_private.sales_id(t.data->'followup_type'), 'status', coalesce(t.data->>'followup_status', 'open'),
                            'result', t.data->>'call_result', 'reason', coalesce(t.data->>'cancel_reason', t.data->>'routing_reason'),
                            'rep', alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')), 'due', t.data->>'scheduled_datetime',
                            'automatic', t.created_by_user_id IS NULL, 'broadcast_id', t.data->>'broadcast_id', 'imported', t.data ? 'source_import')
    FROM public.records t
    CROSS JOIN LATERAL (VALUES
      ('task_created', t.created_at, t.created_by_user_id),
      ('task_done', CASE WHEN t.data->>'followup_status' = 'completed' AND t.data->>'actual_datetime' ~ '^\d{4}-\d{2}-\d{2}' THEN (t.data->>'actual_datetime')::timestamptz END,
                    alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'completed_by_user'))),
      ('task_cancelled', CASE WHEN t.data->>'followup_status' = 'cancelled' AND t.data->>'cancelled_at' ~ '^\d{4}-\d{2}-\d{2}' THEN (t.data->>'cancelled_at')::timestamptz END, NULL::uuid)
    ) x(kind, at, actor)
   WHERE t.model_id = (SELECT id FROM m WHERE name = 'followups') AND alkhoyool_private.sales_id(t.data->'client_id') = ANY ((SELECT ids FROM ct)::text[])
     AND x.at BETWEEN p_from AND p_to
  UNION ALL
  -- task assignments (who a task was given to, and why)
  SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')), a.allocated_at, 'task_assigned', a.agent_id, NULL, 'alk_sales_allocations', a.task_id::text,
         jsonb_build_object('reason', a.reason, 'type', alkhoyool_private.sales_id(t.data->'followup_type'), 'working_day', a.working_day)
    FROM public.alk_sales_allocations a JOIN public.records t ON t.id = a.task_id
   WHERE alkhoyool_private.sales_id(t.data->'client_id') = ANY ((SELECT ids FROM ct)::text[]) AND a.allocated_at BETWEEN p_from AND p_to
  UNION ALL
  -- appointments, visits, reservations
  SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(r.data->'client_id')), r.created_at,
         CASE mm.name WHEN 'appointments' THEN 'appointment' WHEN 'visits' THEN 'visit' ELSE 'reservation' END,
         r.created_by_user_id, NULL, 'records', r.id::text,
         CASE mm.name
           WHEN 'appointments' THEN jsonb_build_object('date', r.data->>'appointment_date', 'status', r.data->>'appointment_status', 'project_id', r.data->>'project_id',
                                                      'task_id', r.data->>'source_followup_id', 'imported', r.data ? 'source_import')
           WHEN 'visits' THEN jsonb_build_object('result', r.data->>'visit_result', 'date', r.data->>'scheduled_datetime', 'project_id', r.data->>'project_id',
                                                'rep', r.data->'sales_representative', 'imported', r.data ? 'source_import')
           ELSE jsonb_build_object('status', r.data->>'reservation_status', 'payment', r.data->>'payment_status', 'unit_id', r.data->>'unit_id',
                                   'price', r.data->>'agreed_price') END
    FROM public.records r JOIN m mm ON mm.id = r.model_id AND mm.name IN ('appointments', 'visits', 'reservations')
   WHERE alkhoyool_private.sales_id(r.data->'client_id') = ANY ((SELECT ids FROM ct)::text[]) AND r.created_at BETWEEN p_from AND p_to
  UNION ALL
  -- changes kept by the change history (one event per field that matters)
  SELECT h.client_id, h.at, 'change', h.actor_user_id, NULL, 'alk_record_history', h.id::text,
         jsonb_build_object('model', h.model_name, 'record_id', h.record_id, 'field', f.field, 'before', h.before->f.field, 'after', h.after->f.field)
    FROM public.alk_record_history h JOIN c ON c.id = h.client_id
    JOIN public.alk_timeline_fields f ON f.model_name = h.model_name AND f.field = ANY (h.changed)
   WHERE h.op = 'update' AND h.at BETWEEN p_from AND p_to
$$;

-- A client's timeline, newest first, with people's names.
CREATE FUNCTION public.alk_client_timeline(p_client uuid, p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL, p_limit integer DEFAULT 500)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  IF NOT alkhoyool_private.can_see_client(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'source', e.source, 'source_id', e.source_id, 'detail', e.detail,
      'by', coalesce(e.actor_label, (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = e.actor_user_id)))
      ORDER BY e.at DESC)
    FROM (SELECT * FROM alkhoyool_private.timeline_events(ARRAY[p_client], coalesce(p_from, '-infinity'), coalesce(p_to, 'infinity'))
           WHERE at IS NOT NULL ORDER BY at DESC LIMIT greatest(1, least(p_limit, 2000))) e), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.timeline_events(uuid[], timestamptz, timestamptz), public.alk_client_timeline(uuid, timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.timeline_events(uuid[], timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_client_timeline(uuid, timestamptz, timestamptz, integer) TO authenticated, service_role;

COMMIT;
