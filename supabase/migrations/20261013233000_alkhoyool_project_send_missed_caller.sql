-- Send a project's WhatsApp message while registering a missed call (owner,
-- 2026-10-13). A missed call from a number that is not a client yet
-- («تسجيل نتيجة المكالمة», docs/call-result.md) has no client profile, and a
-- project send needed one. A send may now target that task instead: the
-- caller's phone comes from the task, and the send stays on the task. Once the
-- number becomes a client, the client's send history includes it.
BEGIN;

ALTER TABLE public.alk_project_sends ALTER COLUMN client_id DROP NOT NULL;
ALTER TABLE public.alk_project_sends ADD CONSTRAINT alk_project_sends_target CHECK (client_id IS NOT NULL OR task_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS alk_project_sends_task ON public.alk_project_sends(task_id) WHERE task_id IS NOT NULL;

-- Sends shown for a client: their own, and those made from their tasks before
-- the number was a client.
CREATE OR REPLACE FUNCTION alkhoyool_private.project_sends_json(p_client uuid, p_task uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'project_id', s.project_id, 'project_name', r.data->>'project_name', 'lang', s.lang,
      'status', s.status, 'files', cardinality(s.file_ids), 'created_at', s.created_at, 'sent_by', s.sent_by, 'error', s.error) ORDER BY s.created_at DESC)
    FROM public.alk_project_sends s JOIN public.records r ON r.id = s.project_id
    WHERE (p_client IS NOT NULL AND (s.client_id = p_client OR EXISTS (SELECT 1 FROM public.records t WHERE t.id = s.task_id AND t.data->>'client_id' = p_client::text)))
       OR (p_task IS NOT NULL AND s.task_id = p_task)), '[]'::jsonb);
$$;

CREATE OR REPLACE FUNCTION public.alk_project_send_context(p_client uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE me uuid := alkhoyool_private.app_user_id(); line public.alk_whatsapp_connections; c jsonb;
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501'; END IF;
  IF NOT (alkhoyool_private.response_visible(p_client, NULL, NULL) OR alkhoyool_private.sales_client_scope(p_client, 'clients.view')) THEN
    RAISE EXCEPTION 'You cannot see this client''s conversations' USING ERRCODE = '42501'; END IF;
  line := alkhoyool_private.sales_line_of(me);
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_client;
  RETURN jsonb_build_object(
    'line', CASE WHEN line.session_name IS NULL THEN NULL ELSE jsonb_build_object('session', line.session_name, 'phone', line.expected_phone,
      'label_ar', line.label_ar, 'label_en', line.label_en, 'ready', alkhoyool_private.sales_line_ready(line)) END,
    'client', jsonb_build_object('id', p_client, 'name', c->>'client_name', 'phone', c->>'phone_number', 'main_project_id', c->>'main_project_id',
      'interest_project_id', (SELECT i.project_id FROM public.alk_client_project_interest i WHERE i.client_id = p_client ORDER BY i.level DESC, i.last_at DESC LIMIT 1)),
    'projects', public.alk_project_messages_settings(),
    'sends', alkhoyool_private.project_sends_json(p_client, NULL));
END $function$;

-- The same, for a missed-call task whose number is not a client yet.
CREATE OR REPLACE FUNCTION public.alk_project_send_context_task(p_task uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE me uuid := alkhoyool_private.app_user_id(); line public.alk_whatsapp_connections; t public.records;
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t.id IS NULL OR NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN
    RAISE EXCEPTION 'You cannot see this client''s conversations' USING ERRCODE = '42501'; END IF;
  IF nullif(alkhoyool_private.sales_id(t.data->'client_id'), '') IS NOT NULL THEN
    RETURN public.alk_project_send_context(alkhoyool_private.sales_id(t.data->'client_id')::uuid); END IF;
  line := alkhoyool_private.sales_line_of(me);
  RETURN jsonb_build_object(
    'line', CASE WHEN line.session_name IS NULL THEN NULL ELSE jsonb_build_object('session', line.session_name, 'phone', line.expected_phone,
      'label_ar', line.label_ar, 'label_en', line.label_en, 'ready', alkhoyool_private.sales_line_ready(line)) END,
    'client', jsonb_build_object('id', NULL, 'name', coalesce(nullif(t.data->>'caller_known_name', ''), nullif(t.data->>'caller_name', '')),
      'phone', coalesce(t.data->>'caller_phone', t.data->>'client_phone'), 'main_project_id', NULL, 'interest_project_id', NULL),
    'projects', public.alk_project_messages_settings(),
    'sends', alkhoyool_private.project_sends_json(NULL, p_task));
END $function$;

CREATE OR REPLACE FUNCTION public.alk_project_send_prepare(p_user uuid, p_client uuid, p_task uuid, p_project uuid, p_lang text, p_body text, p_file_ids uuid[], p_reference text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); line public.alk_whatsapp_connections; prior public.alk_project_sends;
  c jsonb; v_phone text; pm public.alk_project_messages; v_body text; files jsonb; sid uuid; t jsonb; scope text;
BEGIN
  SELECT * INTO prior FROM public.alk_project_sends WHERE reference = p_reference;
  IF prior.id IS NOT NULL THEN
    IF prior.sent_by <> p_user THEN RAISE EXCEPTION 'reference_in_use'; END IF;
    RETURN jsonb_build_object('replay', true, 'send', to_jsonb(prior));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.alk_workspace_members m ON m.user_id = u.id AND m.workspace_id = ws AND m.status = 'active'
                  WHERE u.id = p_user AND u.is_active) THEN RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501'; END IF;
  line := alkhoyool_private.sales_line_of(p_user);
  IF line.session_name IS NULL THEN RAISE EXCEPTION 'No WhatsApp line is linked to you' USING ERRCODE = 'P0001'; END IF;
  IF NOT alkhoyool_private.sales_line_ready(line) THEN RAISE EXCEPTION 'Your WhatsApp line is not linked yet' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(*) FROM public.alk_project_sends s WHERE s.session_name = line.session_name AND s.created_at > now() - interval '1 hour') >= 30 THEN
    RAISE EXCEPTION 'Your line sent 30 projects in the last hour; wait before sending more' USING ERRCODE = 'P0001'; END IF;
  IF p_client IS NULL THEN
    -- A missed call from a number that is not a client yet: its task, its caller.
    SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
    IF t IS NULL OR alkhoyool_private.sales_id(t->'followup_type') IS DISTINCT FROM 'register_call_result'
       OR nullif(alkhoyool_private.sales_id(t->'client_id'), '') IS NOT NULL THEN RAISE EXCEPTION 'Unknown client'; END IF;
    -- The caller's own task, or anyone who sees every follow-up.
    scope := alkhoyool_private.user_scope(ws, p_user, 'followups.view');
    IF scope IS DISTINCT FROM 'all' AND alkhoyool_private.sales_id(t->'sales_rep') IS DISTINCT FROM p_user::text THEN
      RAISE EXCEPTION 'Sales record access denied' USING ERRCODE = '42501'; END IF;
    v_phone := public.ksa_phone_canon(coalesce(t->>'caller_phone', t->>'client_phone'));
    IF v_phone IS NULL OR v_phone !~ '^[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'The client has no valid phone number'; END IF;
  ELSE
    SELECT r.data INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_client AND m.name = 'clients';
    IF c IS NULL THEN RAISE EXCEPTION 'Unknown client'; END IF;
    v_phone := public.ksa_phone_canon(c->>'phone_number');
    IF v_phone IS NULL OR v_phone !~ '^[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'The client has no valid phone number'; END IF;
    IF p_task IS NOT NULL THEN
      SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
      IF t IS NULL OR alkhoyool_private.sales_id(t->'client_id') IS DISTINCT FROM p_client::text THEN RAISE EXCEPTION 'The task does not belong to this client'; END IF;
    END IF;
  END IF;
  IF p_lang NOT IN ('ar','en') THEN RAISE EXCEPTION 'Choose Arabic or English'; END IF;
  SELECT * INTO pm FROM public.alk_project_messages WHERE project_id = p_project;
  v_body := btrim(coalesce(nullif(btrim(coalesce(p_body,'')),''), CASE p_lang WHEN 'ar' THEN pm.body_ar ELSE pm.body_en END, ''));
  IF v_body = '' THEN RAISE EXCEPTION 'This project has no message in this language yet' USING ERRCODE = 'P0001'; END IF;
  IF char_length(v_body) > 4000 THEN RAISE EXCEPTION 'The message is too long'; END IF;
  IF cardinality(coalesce(p_file_ids, '{}')) > 6 THEN RAISE EXCEPTION 'At most 6 files'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'bucket', f.bucket, 'path', f.path) ORDER BY o.ord), '[]'::jsonb)
    INTO files FROM unnest(coalesce(p_file_ids, '{}')) WITH ORDINALITY o(fid, ord) JOIN alkhoyool_private.project_sendable_files(p_project) f ON f.id = o.fid;
  IF jsonb_array_length(files) <> cardinality(coalesce(p_file_ids, '{}')) THEN RAISE EXCEPTION 'A selected file cannot be sent to customers'; END IF;
  INSERT INTO public.alk_project_sends(reference, workspace_id, sent_by, session_name, client_id, task_id, project_id, lang, customer_phone, body, file_ids)
  VALUES (p_reference, ws, p_user, line.session_name, p_client, p_task, p_project, p_lang, v_phone, v_body, coalesce(p_file_ids, '{}'))
  RETURNING id INTO sid;
  RETURN jsonb_build_object('replay', false, 'send_id', sid, 'session', line.session_name, 'phone', '+' || v_phone, 'body', v_body, 'files', files);
END $function$;

REVOKE ALL ON FUNCTION alkhoyool_private.project_sends_json(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.alk_project_send_context_task(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.alk_project_send_context_task(uuid) TO authenticated;

COMMIT;
