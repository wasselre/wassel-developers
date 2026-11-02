-- Official WhatsApp lines, steps 5 and 6 (docs/whatsapp/official-platform.md): broadcasts of an
-- approved template, customers' opt-outs, and automated flows with their runs. A timer calls
-- /api/whatsapp/cloud-tick only while there is due work and the vault holds this company's
-- address (app_origin) and the timer's secret (whatsapp_cloud_tick_secret), so it does nothing
-- until a company is set up for it, and that route stays closed until the reviewed switches
-- in src/lib/isolation/whatsappCloud.ts are on. Additive.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('automations.view', 'sales', false, false, 'See WhatsApp flows and how they run', 'عرض مسارات واتساب الآلية ونتائجها', 50),
  ('automations.manage', 'sales', false, false, 'Build WhatsApp flows and switch them on or off', 'بناء مسارات واتساب الآلية وتشغيلها وإيقافها', 51),
  ('broadcasts.view', 'sales', false, false, 'See WhatsApp broadcasts and their results', 'عرض رسائل واتساب الجماعية ونتائجها', 52),
  ('broadcasts.send', 'sales', false, false, 'Prepare and send WhatsApp broadcasts', 'إعداد رسائل واتساب الجماعية وإرسالها', 53)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions p
  CROSS JOIN (VALUES ('automations.view'), ('automations.manage'), ('broadcasts.view'), ('broadcasts.send')) AS k(key)
 WHERE p.permission_key = 'lines.assign'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- opt-outs
-- A customer who asked to stop, by keyword or through a person. Broadcasts skip them.
CREATE TABLE IF NOT EXISTS public.app_whatsapp_opt_outs (
  chat_wid text PRIMARY KEY CHECK (length(chat_wid) BETWEEN 3 AND 120),
  chat_record_id uuid,
  source text NOT NULL CHECK (source IN ('keyword', 'person')),
  note text CHECK (length(note) <= 300),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  opted_out_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_opt_outs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.app_whatsapp_opt_outs TO authenticated;
GRANT ALL ON public.app_whatsapp_opt_outs TO service_role;
DROP POLICY IF EXISTS app_whatsapp_opt_outs_read ON public.app_whatsapp_opt_outs;
CREATE POLICY app_whatsapp_opt_outs_read ON public.app_whatsapp_opt_outs FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send'))
         OR ((SELECT app_private.has('sales', 'conversations.view')) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id)));
DROP POLICY IF EXISTS app_whatsapp_opt_outs_person ON public.app_whatsapp_opt_outs;
CREATE POLICY app_whatsapp_opt_outs_person ON public.app_whatsapp_opt_outs FOR INSERT TO authenticated
  WITH CHECK (source = 'person' AND (SELECT app_private.has('sales', 'conversations.send'))
    AND recorded_by IS NOT DISTINCT FROM (SELECT app_private.app_user_id())
    AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id AND r.data->>'wid' = chat_wid));
DROP POLICY IF EXISTS app_whatsapp_opt_outs_undo ON public.app_whatsapp_opt_outs;
CREATE POLICY app_whatsapp_opt_outs_undo ON public.app_whatsapp_opt_outs FOR DELETE TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.send')) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));

-- ---------------------------------------------------------------- broadcasts
CREATE TABLE IF NOT EXISTS public.app_whatsapp_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  session_name text NOT NULL REFERENCES public.app_whatsapp_connections(session_name),
  template_name text NOT NULL CHECK (template_name ~ '^[a-z0-9_]+$' AND length(template_name) <= 512),
  template_language text NOT NULL CHECK (template_language ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  -- The body's {{1}}, {{2}}, ... in order; {{name}} in one becomes the customer's name.
  params jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(params) = 'array' AND jsonb_array_length(params) <= 20),
  -- {include_tags: uuid[], exclude_tags: uuid[], wrote_within_days: int | null}
  audience jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(audience) = 'object'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'done', 'cancelled')),
  scheduled_at timestamptz,
  total integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  last_error text CHECK (length(last_error) <= 500)
);
CREATE TABLE IF NOT EXISTS public.app_whatsapp_broadcast_recipients (
  broadcast_id uuid NOT NULL REFERENCES public.app_whatsapp_broadcasts(id) ON DELETE CASCADE,
  chat_wid text NOT NULL CHECK (chat_wid ~ '^[1-9][0-9]{6,14}@c\.us$'),
  chat_record_id uuid,
  name text CHECK (length(name) <= 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  message_id text UNIQUE,
  error jsonb,
  claimed_at timestamptz,
  sent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcast_id, chat_wid)
);
CREATE INDEX IF NOT EXISTS app_whatsapp_broadcast_recipients_due ON public.app_whatsapp_broadcast_recipients(broadcast_id) WHERE status IN ('pending', 'sending');
ALTER TABLE public.app_whatsapp_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_whatsapp_broadcast_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_broadcasts, public.app_whatsapp_broadcast_recipients FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_broadcasts TO authenticated;
GRANT SELECT, INSERT ON public.app_whatsapp_broadcast_recipients TO authenticated;
GRANT UPDATE (status, scheduled_at, total, version, updated_at) ON public.app_whatsapp_broadcasts TO authenticated;
GRANT ALL ON public.app_whatsapp_broadcasts, public.app_whatsapp_broadcast_recipients TO service_role;
DROP POLICY IF EXISTS app_whatsapp_broadcasts_read ON public.app_whatsapp_broadcasts;
CREATE POLICY app_whatsapp_broadcasts_read ON public.app_whatsapp_broadcasts FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send')));
-- Scheduling runs as the person (app_whatsapp_broadcast_schedule) so the audience is only the
-- conversations they can open; these two policies are what that needs.
DROP POLICY IF EXISTS app_whatsapp_broadcasts_schedule ON public.app_whatsapp_broadcasts;
CREATE POLICY app_whatsapp_broadcasts_schedule ON public.app_whatsapp_broadcasts FOR UPDATE TO authenticated
  USING ((SELECT app_private.has('sales', 'broadcasts.send')) AND status = 'draft')
  WITH CHECK (status IN ('draft', 'scheduled'));
DROP POLICY IF EXISTS app_whatsapp_broadcast_recipients_read ON public.app_whatsapp_broadcast_recipients;
CREATE POLICY app_whatsapp_broadcast_recipients_read ON public.app_whatsapp_broadcast_recipients FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send')) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));
DROP POLICY IF EXISTS app_whatsapp_broadcast_recipients_add ON public.app_whatsapp_broadcast_recipients;
CREATE POLICY app_whatsapp_broadcast_recipients_add ON public.app_whatsapp_broadcast_recipients FOR INSERT TO authenticated
  WITH CHECK ((SELECT app_private.has('sales', 'broadcasts.send')) AND status = 'pending' AND message_id IS NULL
    AND EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.id = broadcast_id AND b.status = 'draft')
    AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id AND r.data->>'wid' = chat_wid));

-- Who a broadcast reaches: one-to-one conversations with a phone, holding any of the included
-- tags and none of the excluded ones, who wrote within the days given, minus opt-outs. At least
-- a tag or a number of days is required: there is no "everyone". Runs as the caller.
CREATE OR REPLACE FUNCTION app_private.whatsapp_audience(p_audience jsonb)
RETURNS TABLE (chat_record_id uuid, chat_wid text, name text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH a AS (
    SELECT coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'include_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS inc,
           coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'exclude_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS exc,
           nullif(p_audience->>'wrote_within_days', '')::integer AS days
  )
  SELECT r.id, r.data->>'wid', nullif(btrim(coalesce(cl.data->>'client_name', '')), '')
    FROM a
    JOIN public.records r ON r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
    LEFT JOIN public.records cl ON cl.id = CASE WHEN r.data->>'client_link' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r.data->>'client_link')::uuid END
   WHERE r.data->>'wid' ~ '^[1-9][0-9]{6,14}@c\.us$'
     AND (cardinality(a.inc) > 0 OR a.days IS NOT NULL)
     AND (cardinality(a.inc) = 0 OR EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.inc)))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.exc))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.data->>'wid')
     AND (a.days IS NULL OR EXISTS (SELECT 1 FROM public.chat_messages m
            WHERE m.chat_wid = r.data->>'wid' AND m.flow = 'in' AND m.date >= now() - make_interval(days => a.days)))
$$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_audience(p_audience jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send')) THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('count', (SELECT count(*) FROM app_private.whatsapp_audience(p_audience)),
    'opted_out', (SELECT count(*) FROM public.app_whatsapp_opt_outs));
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_save(p_broadcast jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_whatsapp_broadcasts; v_id uuid;
BEGIN
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = '42501'; END IF;
  IF p_broadcast IS NULL OR jsonb_typeof(p_broadcast) <> 'object' THEN RAISE EXCEPTION 'A broadcast is required'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_broadcast) k WHERE k NOT IN ('id', 'name', 'session_name', 'template_name', 'template_language', 'params', 'audience', 'version'))
    THEN RAISE EXCEPTION 'Only broadcast settings may be saved'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_broadcast->>'session_name' AND c.provider = 'meta_cloud')
    THEN RAISE EXCEPTION 'Broadcasts go out on an official line'; END IF;
  v_id := nullif(p_broadcast->>'id', '')::uuid;
  IF v_id IS NULL THEN
    INSERT INTO public.app_whatsapp_broadcasts(name, session_name, template_name, template_language, params, audience, created_by)
    VALUES (btrim(p_broadcast->>'name'), p_broadcast->>'session_name', p_broadcast->>'template_name', p_broadcast->>'template_language',
            coalesce(p_broadcast->'params', '[]'::jsonb), coalesce(p_broadcast->'audience', '{}'::jsonb), app_private.app_user_id())
    RETURNING * INTO b;
  ELSE
    UPDATE public.app_whatsapp_broadcasts
       SET name = btrim(p_broadcast->>'name'), session_name = p_broadcast->>'session_name', template_name = p_broadcast->>'template_name',
           template_language = p_broadcast->>'template_language', params = coalesce(p_broadcast->'params', '[]'::jsonb),
           audience = coalesce(p_broadcast->'audience', '{}'::jsonb), version = version + 1, updated_at = now()
     WHERE id = v_id AND status = 'draft' AND version = coalesce((p_broadcast->>'version')::integer, 0)
    RETURNING * INTO b;
    IF NOT FOUND THEN RAISE EXCEPTION 'version_mismatch'; END IF;
  END IF;
  RETURN to_jsonb(b);
END $$;

-- Freezes the audience (as the caller sees it) and hands the broadcast to the timer.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_schedule(p_id uuid, p_at timestamptz, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_whatsapp_broadcasts; v_total integer;
BEGIN
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO b FROM public.app_whatsapp_broadcasts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast'; END IF;
  IF b.version <> p_version THEN RAISE EXCEPTION 'version_mismatch'; END IF;
  IF b.status <> 'draft' THEN RAISE EXCEPTION 'Only a draft can be scheduled'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_templates t JOIN public.app_whatsapp_cloud_lines l ON l.waba_id = t.waba_id
                  WHERE l.session_name = b.session_name AND t.name = b.template_name AND t.language = b.template_language AND t.status = 'APPROVED')
    THEN RAISE EXCEPTION 'The template is not approved for this line'; END IF;
  INSERT INTO public.app_whatsapp_broadcast_recipients(broadcast_id, chat_wid, chat_record_id, name)
  SELECT p_id, a.chat_wid, a.chat_record_id, a.name FROM app_private.whatsapp_audience(b.audience) a
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_total = ROW_COUNT;
  IF v_total = 0 THEN RAISE EXCEPTION 'Nobody matches this audience'; END IF;
  UPDATE public.app_whatsapp_broadcasts
     SET status = 'scheduled', scheduled_at = greatest(coalesce(p_at, now()), now()), total = v_total, version = version + 1, updated_at = now()
   WHERE id = p_id RETURNING * INTO b;
  RETURN to_jsonb(b);
END $$;

-- Stops a broadcast that has not finished; what was sent stays sent.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_whatsapp_broadcasts;
BEGIN
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = '42501'; END IF;
  UPDATE public.app_whatsapp_broadcasts SET status = 'cancelled', finished_at = now(), version = version + 1, updated_at = now()
   WHERE id = p_id AND status IN ('draft', 'scheduled', 'sending') RETURNING * INTO b;
  IF NOT FOUND THEN RAISE EXCEPTION 'This broadcast has already finished'; END IF;
  UPDATE public.app_whatsapp_broadcast_recipients SET status = 'skipped', error = '{"reason":"cancelled"}'::jsonb, updated_at = now()
   WHERE broadcast_id = p_id AND status = 'pending';
  RETURN to_jsonb(b);
END $$;

-- The timer's share of due recipients. A recipient claimed by a timer that died is retried
-- after ten minutes; Meta's id on a sent message stops a second send of the same one.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_claim(p_limit integer) RETURNS TABLE (
  broadcast_id uuid, chat_wid text, name text, session_name text, template_name text, template_language text, params jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_whatsapp_broadcast_recipients r SET status = 'skipped', error = '{"reason":"opted_out"}'::jsonb, updated_at = now()
   WHERE r.status = 'pending' AND EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.chat_wid);
  RETURN QUERY
  WITH due AS (
    SELECT r.broadcast_id, r.chat_wid FROM public.app_whatsapp_broadcast_recipients r
      JOIN public.app_whatsapp_broadcasts b ON b.id = r.broadcast_id
     WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now()
       AND (r.status = 'pending' OR (r.status = 'sending' AND r.message_id IS NULL AND r.claimed_at < now() - interval '10 minutes'))
     ORDER BY b.scheduled_at, r.chat_wid
     LIMIT greatest(1, least(p_limit, 500))
     FOR UPDATE OF r SKIP LOCKED
  ), claimed AS (
    UPDATE public.app_whatsapp_broadcast_recipients r SET status = 'sending', claimed_at = now(), updated_at = now()
      FROM due WHERE r.broadcast_id = due.broadcast_id AND r.chat_wid = due.chat_wid
    RETURNING r.broadcast_id, r.chat_wid, r.name
  )
  SELECT c.broadcast_id, c.chat_wid, c.name, b.session_name, b.template_name, b.template_language, b.params
    FROM claimed c JOIN public.app_whatsapp_broadcasts b ON b.id = c.broadcast_id;
  UPDATE public.app_whatsapp_broadcasts b SET status = 'sending', updated_at = now()
   WHERE b.status = 'scheduled' AND EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status = 'sending');
END $$;

-- One recipient's send result. A retryable refusal goes back to pending.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_sent(p_broadcast uuid, p_chat_wid text, p_message_id text, p_error jsonb, p_retry boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_whatsapp_broadcast_recipients
     SET status = CASE WHEN p_message_id IS NOT NULL THEN 'sent' WHEN p_retry THEN 'pending' ELSE 'failed' END,
         message_id = p_message_id, error = p_error, sent_at = CASE WHEN p_message_id IS NOT NULL THEN now() END,
         claimed_at = CASE WHEN p_retry THEN NULL ELSE claimed_at END, updated_at = now()
   WHERE broadcast_id = p_broadcast AND chat_wid = p_chat_wid AND status = 'sending';
  UPDATE public.app_whatsapp_broadcasts b SET status = 'done', finished_at = now(), updated_at = now()
   WHERE b.id = p_broadcast AND b.status = 'sending'
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status IN ('pending', 'sending'));
END $$;

-- A delivery receipt from the webhook; receipts only move forward.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_ack(p_message_id text, p_status text, p_error jsonb DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_whatsapp_broadcast_recipients r
     SET status = p_status, error = coalesce(p_error, r.error), updated_at = now()
   WHERE r.message_id = p_message_id
     AND ((p_status = 'delivered' AND r.status = 'sent') OR (p_status = 'read' AND r.status IN ('sent', 'delivered'))
          OR (p_status = 'failed' AND r.status = 'sent'));
$$;

-- ---------------------------------------------------------------- flows
CREATE TABLE IF NOT EXISTS public.app_whatsapp_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar text NOT NULL DEFAULT '' CHECK (length(name_ar) <= 120),
  name_en text NOT NULL DEFAULT '' CHECK (length(name_en) <= 120),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  -- The official lines it runs on; empty means every one.
  sessions text[] NOT NULL DEFAULT '{}',
  triggers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(triggers) = 'array'),
  graph jsonb NOT NULL DEFAULT '{"version":1,"start":null,"nodes":[]}'::jsonb CHECK (jsonb_typeof(graph) = 'object'),
  -- What runs: the last version switched on, checked by /api/whatsapp/cloud-flow.
  published_triggers jsonb,
  published_graph jsonb,
  published_version integer,
  published_at timestamptz,
  position integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(name_ar) <> '' OR btrim(name_en) <> ''),
  CHECK (pg_column_size(graph) < 524288)
);
CREATE TABLE IF NOT EXISTS public.app_whatsapp_flow_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id uuid NOT NULL REFERENCES public.app_whatsapp_flows(id) ON DELETE CASCADE,
  flow_version integer NOT NULL,
  session_name text NOT NULL,
  chat_wid text NOT NULL CHECK (length(chat_wid) BETWEEN 3 AND 120),
  chat_record_id uuid,
  contact_name text CHECK (length(contact_name) <= 200),
  trigger text NOT NULL CHECK (length(trigger) <= 40),
  status text NOT NULL CHECK (status IN ('running', 'waiting_reply', 'waiting_timer', 'done', 'handed_off', 'failed', 'stopped', 'replaced')),
  state jsonb NOT NULL,
  wake_at timestamptz,
  lease_until timestamptz,
  lease_token uuid,
  last_error text CHECK (length(last_error) <= 500),
  stopped_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
-- One live run per customer per line.
CREATE UNIQUE INDEX IF NOT EXISTS app_whatsapp_flow_runs_live ON public.app_whatsapp_flow_runs(session_name, chat_wid)
  WHERE status IN ('running', 'waiting_reply', 'waiting_timer');
CREATE INDEX IF NOT EXISTS app_whatsapp_flow_runs_due ON public.app_whatsapp_flow_runs(wake_at)
  WHERE status IN ('running', 'waiting_reply', 'waiting_timer') AND wake_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_whatsapp_flow_runs_chat ON public.app_whatsapp_flow_runs(chat_wid, flow_id, started_at DESC);
ALTER TABLE public.app_whatsapp_flows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_whatsapp_flow_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_flows, public.app_whatsapp_flow_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_flows, public.app_whatsapp_flow_runs TO authenticated;
GRANT ALL ON public.app_whatsapp_flows, public.app_whatsapp_flow_runs TO service_role;
DROP POLICY IF EXISTS app_whatsapp_flows_read ON public.app_whatsapp_flows;
CREATE POLICY app_whatsapp_flows_read ON public.app_whatsapp_flows FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'automations.view') OR app_private.has('sales', 'automations.manage') OR app_private.has('sales', 'conversations.send')));
-- A run names a customer, so it is read through their conversation.
DROP POLICY IF EXISTS app_whatsapp_flow_runs_read ON public.app_whatsapp_flow_runs;
CREATE POLICY app_whatsapp_flow_runs_read ON public.app_whatsapp_flow_runs FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.view') OR app_private.has('sales', 'automations.view'))
         AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));

CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_save(p_flow jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.app_whatsapp_flows; v_id uuid; v_sessions text[];
BEGIN
  IF NOT app_private.has('sales', 'automations.manage') THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  IF p_flow IS NULL OR jsonb_typeof(p_flow) <> 'object' THEN RAISE EXCEPTION 'A flow is required'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_flow) k WHERE k NOT IN ('id', 'name_ar', 'name_en', 'sessions', 'triggers', 'graph', 'position', 'version'))
    THEN RAISE EXCEPTION 'Only flow settings may be saved'; END IF;
  v_sessions := coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_flow->'sessions', '[]'::jsonb))), '{}');
  IF EXISTS (SELECT 1 FROM unnest(v_sessions) s WHERE NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = s AND c.provider = 'meta_cloud'))
    THEN RAISE EXCEPTION 'Flows run on official lines only'; END IF;
  v_id := nullif(p_flow->>'id', '')::uuid;
  IF v_id IS NULL THEN
    INSERT INTO public.app_whatsapp_flows(name_ar, name_en, sessions, triggers, graph, position, created_by, updated_by)
    VALUES (btrim(coalesce(p_flow->>'name_ar', '')), btrim(coalesce(p_flow->>'name_en', '')), v_sessions,
            coalesce(p_flow->'triggers', '[]'::jsonb), coalesce(p_flow->'graph', '{"version":1,"start":null,"nodes":[]}'::jsonb),
            coalesce((p_flow->>'position')::integer, 0), app_private.app_user_id(), app_private.app_user_id())
    RETURNING * INTO f;
  ELSE
    UPDATE public.app_whatsapp_flows
       SET name_ar = btrim(coalesce(p_flow->>'name_ar', '')), name_en = btrim(coalesce(p_flow->>'name_en', '')), sessions = v_sessions,
           triggers = coalesce(p_flow->'triggers', triggers), graph = coalesce(p_flow->'graph', graph),
           position = coalesce((p_flow->>'position')::integer, position),
           version = version + 1, updated_by = app_private.app_user_id(), updated_at = now()
     WHERE id = v_id AND version = coalesce((p_flow->>'version')::integer, 0)
    RETURNING * INTO f;
    IF NOT FOUND THEN RAISE EXCEPTION 'version_mismatch'; END IF;
  END IF;
  RETURN to_jsonb(f);
END $$;

-- Service role only: /api/whatsapp/cloud-flow checks the graph and the person, then switches
-- this version on.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_publish(p_id uuid, p_version integer, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.app_whatsapp_flows;
BEGIN
  UPDATE public.app_whatsapp_flows
     SET published_graph = graph, published_triggers = triggers, published_version = version, published_at = now(),
         status = 'active', updated_by = p_user, updated_at = now()
   WHERE id = p_id AND version = p_version RETURNING * INTO f;
  IF NOT FOUND THEN RAISE EXCEPTION 'version_mismatch'; END IF;
  RETURN to_jsonb(f);
END $$;

-- Pausing a flow ends its live runs too, so nothing more is sent from it.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_set_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.app_whatsapp_flows;
BEGIN
  IF NOT app_private.has('sales', 'automations.manage') THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('active', 'paused') THEN RAISE EXCEPTION 'A flow is switched on or paused'; END IF;
  UPDATE public.app_whatsapp_flows SET status = p_status, updated_by = app_private.app_user_id(), updated_at = now()
   WHERE id = p_id AND (p_status = 'paused' OR published_graph IS NOT NULL) RETURNING * INTO f;
  IF NOT FOUND THEN RAISE EXCEPTION 'Switch the flow on from the builder first'; END IF;
  IF p_status = 'paused' THEN
    UPDATE public.app_whatsapp_flow_runs SET status = 'stopped', last_error = 'flow_paused', stopped_by = app_private.app_user_id(),
           ended_at = now(), updated_at = now(), wake_at = NULL
     WHERE flow_id = p_id AND status IN ('running', 'waiting_reply', 'waiting_timer');
  END IF;
  RETURN to_jsonb(f);
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('sales', 'automations.manage') THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.app_whatsapp_flows WHERE id = p_id AND status <> 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Pause the flow before deleting it'; END IF;
END $$;

-- A person stops the flow running in a conversation they can open. Runs as the caller, so
-- the conversation's own row security decides, through this policy.
GRANT UPDATE (status, last_error, stopped_by, ended_at, updated_at, wake_at) ON public.app_whatsapp_flow_runs TO authenticated;
DROP POLICY IF EXISTS app_whatsapp_flow_runs_stop ON public.app_whatsapp_flow_runs;
CREATE POLICY app_whatsapp_flow_runs_stop ON public.app_whatsapp_flow_runs FOR UPDATE TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.send')) AND status IN ('running', 'waiting_reply', 'waiting_timer')
         AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id))
  WITH CHECK (status = 'stopped' AND stopped_by IS NOT DISTINCT FROM (SELECT app_private.app_user_id()));
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_run_stop(p_run uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('sales', 'conversations.send') THEN RAISE EXCEPTION 'Messaging permission required' USING ERRCODE = '42501'; END IF;
  UPDATE public.app_whatsapp_flow_runs SET status = 'stopped', last_error = 'stopped_by_person', stopped_by = app_private.app_user_id(),
         ended_at = now(), updated_at = now(), wake_at = NULL
   WHERE id = p_run AND status IN ('running', 'waiting_reply', 'waiting_timer');
  IF NOT FOUND THEN RAISE EXCEPTION 'No running flow here'; END IF;
END $$;

-- Counts per flow for the builder's list, without naming customers.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_stats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('sales', 'automations.view') OR app_private.has('sales', 'automations.manage')) THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(s.flow_id, jsonb_build_object('started', s.started, 'live', s.live, 'done', s.done, 'handed_off', s.handed_off, 'failed', s.failed, 'last_error', s.last_error))
    FROM (SELECT flow_id, count(*) AS started,
                 count(*) FILTER (WHERE status IN ('running', 'waiting_reply', 'waiting_timer')) AS live,
                 count(*) FILTER (WHERE status = 'done') AS done,
                 count(*) FILTER (WHERE status = 'handed_off') AS handed_off,
                 count(*) FILTER (WHERE status = 'failed') AS failed,
                 (array_agg(last_error ORDER BY updated_at DESC) FILTER (WHERE status = 'failed'))[1] AS last_error
            FROM public.app_whatsapp_flow_runs WHERE started_at > now() - interval '30 days' GROUP BY flow_id) s), '{}'::jsonb);
END $$;

-- The timer's due runs, each leased for two minutes so only one runner walks it.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_runs_due(p_limit integer) RETURNS TABLE (id uuid, lease_token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH due AS (
    SELECT r.id FROM public.app_whatsapp_flow_runs r
     WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND r.wake_at <= now()
       AND (r.lease_until IS NULL OR r.lease_until < now())
     ORDER BY r.wake_at LIMIT greatest(1, least(p_limit, 200))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.app_whatsapp_flow_runs r SET lease_until = now() + interval '2 minutes', lease_token = gen_random_uuid()
    FROM due WHERE r.id = due.id
  RETURNING r.id, r.lease_token;
$$;

-- Leases one run for the webhook; null when another runner holds it.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_run_lease(p_run uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_whatsapp_flow_runs SET lease_until = now() + interval '2 minutes', lease_token = gen_random_uuid()
   WHERE id = p_run AND status IN ('running', 'waiting_reply', 'waiting_timer') AND (lease_until IS NULL OR lease_until < now())
  RETURNING lease_token;
$$;

REVOKE ALL ON FUNCTION app_private.whatsapp_audience(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_audience(jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_audience(jsonb), public.app_whatsapp_broadcast_save(jsonb),
  public.app_whatsapp_broadcast_schedule(uuid, timestamptz, integer), public.app_whatsapp_broadcast_cancel(uuid),
  public.app_whatsapp_flow_save(jsonb), public.app_whatsapp_flow_set_status(uuid, text), public.app_whatsapp_flow_delete(uuid),
  public.app_whatsapp_flow_run_stop(uuid), public.app_whatsapp_flow_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_audience(jsonb), public.app_whatsapp_broadcast_save(jsonb),
  public.app_whatsapp_broadcast_schedule(uuid, timestamptz, integer), public.app_whatsapp_broadcast_cancel(uuid),
  public.app_whatsapp_flow_save(jsonb), public.app_whatsapp_flow_set_status(uuid, text), public.app_whatsapp_flow_delete(uuid),
  public.app_whatsapp_flow_run_stop(uuid), public.app_whatsapp_flow_stats() TO authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_claim(integer), public.app_whatsapp_broadcast_sent(uuid, text, text, jsonb, boolean),
  public.app_whatsapp_broadcast_ack(text, text, jsonb), public.app_whatsapp_flow_publish(uuid, integer, uuid),
  public.app_whatsapp_flow_runs_due(integer), public.app_whatsapp_flow_run_lease(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_claim(integer), public.app_whatsapp_broadcast_sent(uuid, text, text, jsonb, boolean),
  public.app_whatsapp_broadcast_ack(text, text, jsonb), public.app_whatsapp_flow_publish(uuid, integer, uuid),
  public.app_whatsapp_flow_runs_due(integer), public.app_whatsapp_flow_run_lease(uuid) TO service_role;

-- ---------------------------------------------------------------- the timer
-- Is there anything for /api/whatsapp/cloud-tick to do? Flow steps due, broadcast messages due,
-- or templates still waiting for Meta's review (checked at most every ten minutes).
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_flow_runs r WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND r.wake_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_templates t WHERE t.status IN ('PENDING', 'IN_APPEAL') AND t.synced_at < now() - interval '10 minutes')
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_due() TO service_role;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-whatsapp-cloud-tick';
    PERFORM cron.schedule('app-whatsapp-cloud-tick', '* * * * *', $job$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='app_origin'),'/')||'/api/whatsapp/cloud-tick',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='whatsapp_cloud_tick_secret')),
    body:='{}'::jsonb, timeout_milliseconds:=60000)
  where public.app_whatsapp_cloud_due()
    and exists (select 1 from vault.decrypted_secrets where name='whatsapp_cloud_tick_secret')
    and exists (select 1 from vault.decrypted_secrets where name='app_origin');
$job$);
  END IF;
END $cron$;

DO $$ BEGIN
  IF to_regclass('public.app_whatsapp_flow_runs') IS NULL OR to_regclass('public.app_whatsapp_broadcast_recipients') IS NULL
    THEN RAISE EXCEPTION 'broadcast and flow tables missing'; END IF;
END $$;

COMMIT;
