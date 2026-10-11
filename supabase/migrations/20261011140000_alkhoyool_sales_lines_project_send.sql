-- Salespeople's own WhatsApp lines and "Send project" (owner decisions,
-- 2026-10-11; docs/whatsapp/sales-lines.md).
--   A. A WhatsApp line (WAHA session) can belong to a member: owner_user_id on
--      alk_whatsapp_connections (sales lines only). Project sends from a task go
--      out on the sender's own line only.
--   B. Project messages: one per project, Arabic and English, exactly the
--      ManyChat flow texts (no AI), editable in Settings → Sales → Project
--      messages, with the files sent after the text (brochure, photos).
--   C. A ledger of project sends (what, from which line, to whom, from which
--      task, every message id) prepared and finished by the reviewed
--      /api/whatsapp/send-project route; the task keeps the evidence.
--   D. Owner decision 3 = A: an owned sales line is measured like the official
--      line. Its messages are captured by Level Zero (clients found or created
--      by phone, reply deadlines from the first message, answered by the
--      owner's reply), obligations stay with the line's owner.
BEGIN;

-- ================================================================ A. line owners
ALTER TABLE public.alk_whatsapp_connections ADD COLUMN owner_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.alk_whatsapp_connections ADD CONSTRAINT alk_whatsapp_owner_sales CHECK (owner_user_id IS NULL OR purpose = 'sales');
CREATE UNIQUE INDEX alk_whatsapp_connections_owner ON public.alk_whatsapp_connections(owner_user_id) WHERE owner_user_id IS NOT NULL;

-- The member's own line, ready to send (paired with its registered phone and
-- approved for inbound, so its messages are also captured).
CREATE FUNCTION alkhoyool_private.sales_line_of(p_user uuid) RETURNS public.alk_whatsapp_connections
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT c.* FROM public.alk_whatsapp_connections c WHERE c.owner_user_id = p_user AND c.purpose = 'sales' LIMIT 1 $$;

CREATE FUNCTION alkhoyool_private.sales_line_ready(c public.alk_whatsapp_connections) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
-- The line's own active whatsapp_numbers row is required: the gateway sends an
-- unknown or inactive device on the default line, which must never happen here.
AS $$ SELECT coalesce(c.session_name IS NOT NULL AND c.pairing_enabled AND c.inbound_enabled AND c.paired_phone IS NOT NULL AND c.paired_phone = c.expected_phone
  AND EXISTS (SELECT 1 FROM public.whatsapp_numbers n WHERE n.device_id = c.session_name AND n.is_active AND NOT coalesce(n.is_operations, false)), false) $$;

-- Sales managers set or clear a sales line's owner (an active Sales member).
CREATE FUNCTION public.alk_whatsapp_line_owner_save(p_session text, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.alk_whatsapp_connections; ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.alk_whatsapp_connections WHERE session_name = p_session FOR UPDATE;
  IF c.session_name IS NULL THEN RAISE EXCEPTION 'Unknown WhatsApp line'; END IF;
  IF c.purpose <> 'sales' THEN RAISE EXCEPTION 'Only a sales line belongs to a salesperson'; END IF;
  IF p_user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m JOIN public.users u ON u.id = m.user_id AND u.is_active
      WHERE m.workspace_id = ws AND m.user_id = p_user AND m.status = 'active') THEN RAISE EXCEPTION 'The owner must be an active Sales member'; END IF;
  IF p_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_whatsapp_connections x WHERE x.owner_user_id = p_user AND x.session_name <> p_session) THEN
    RAISE EXCEPTION 'This member already has a WhatsApp line'; END IF;
  UPDATE public.alk_whatsapp_connections SET owner_user_id = p_user, version = version + 1, updated_at = now() WHERE session_name = p_session RETURNING * INTO c;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (alkhoyool_private.app_user_id(), ws, 'whatsapp_line_owner_save', jsonb_build_object('session', p_session, 'owner', p_user));
  RETURN to_jsonb(c);
END $$;

-- ================================================================ B. project messages
CREATE TABLE public.alk_project_messages (
  project_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  body_ar text NOT NULL DEFAULT '' CHECK (char_length(body_ar) <= 4000),
  body_en text NOT NULL DEFAULT '' CHECK (char_length(body_en) <= 4000),
  -- Sent after the text, in this order (files linked to the project).
  file_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(file_ids) <= 6),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manychat','manual')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);

-- Files of a project that may go to a customer: the project's own PDFs and
-- images (not unit floor plans, not archived, not internal or restricted).
CREATE FUNCTION alkhoyool_private.project_sendable_files(p_project uuid) RETURNS TABLE (id uuid, name text, mime text, category text, size_bytes bigint, bucket text, path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT DISTINCT ON (f.id) f.id, coalesce(nullif(f.title,''), f.original_name), f.mime_type, coalesce(f.primary_category, f.document_type), f.size_bytes::bigint,
         f.storage_bucket, f.storage_path
    FROM public.files f
   WHERE (f.record_id = p_project OR EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = f.id AND l.record_id = p_project))
     AND f.archived_at IS NULL AND f.storage_path IS NOT NULL
     AND (f.mime_type = 'application/pdf' OR f.mime_type LIKE 'image/%')
     AND coalesce(f.primary_category,'') NOT IN ('floor_plan','social_media','design_template')
     AND coalesce(f.confidentiality,'') NOT IN ('internal_only','internal','restricted','confidential','do_not_use')
     AND coalesce(f.size_bytes, 0) <= 16 * 1024 * 1024
   ORDER BY f.id $$;

-- Settings: every project with its message and its sendable files.
CREATE FUNCTION public.alk_project_messages_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF alkhoyool_private.app_user_id() IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', r.id, 'name', r.data->>'project_name',
      'body_ar', coalesce(pm.body_ar, ''), 'body_en', coalesce(pm.body_en, ''), 'file_ids', coalesce(to_jsonb(pm.file_ids), '[]'::jsonb),
      'source', pm.source, 'updated_at', pm.updated_at,
      'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'category', f.category, 'size_bytes', f.size_bytes) ORDER BY f.category, f.name)
                FROM alkhoyool_private.project_sendable_files(r.id) f), '[]'::jsonb)) ORDER BY r.data->>'project_name')
    FROM public.records r JOIN public.models m ON m.id = r.model_id LEFT JOIN public.alk_project_messages pm ON pm.project_id = r.id
   WHERE m.name = 'all_projects'), '[]'::jsonb);
END $$;

CREATE FUNCTION public.alk_project_message_save(p_project uuid, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); me uuid := alkhoyool_private.app_user_id(); ids uuid[];
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  PERFORM alkhoyool_private.require(ws, 'workspace.settings.manage');
  IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_project AND m.name = 'all_projects') THEN
    RAISE EXCEPTION 'Unknown project'; END IF;
  SELECT coalesce(array_agg(x::uuid ORDER BY o), '{}') INTO ids FROM jsonb_array_elements_text(coalesce(p_payload->'file_ids', '[]'::jsonb)) WITH ORDINALITY t(x, o);
  IF cardinality(ids) > 6 THEN RAISE EXCEPTION 'At most 6 files per project message'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) i WHERE i NOT IN (SELECT f.id FROM alkhoyool_private.project_sendable_files(p_project) f)) THEN
    RAISE EXCEPTION 'A selected file cannot be sent to customers (not this project''s, archived, internal, a floor plan, or too large)'; END IF;
  INSERT INTO public.alk_project_messages(project_id, body_ar, body_en, file_ids, source, updated_at, updated_by)
  VALUES (p_project, coalesce(p_payload->>'body_ar',''), coalesce(p_payload->>'body_en',''), ids, 'manual', now(), me)
  ON CONFLICT (project_id) DO UPDATE SET body_ar = excluded.body_ar, body_en = excluded.body_en, file_ids = excluded.file_ids,
    source = 'manual', updated_at = now(), updated_by = me;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (me, ws, 'project_message_save', jsonb_build_object('project', p_project, 'files', to_jsonb(ids)));
  RETURN public.alk_project_messages_settings();
END $$;

-- ================================================================ C. project sends
CREATE TABLE public.alk_project_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE CHECK (char_length(reference) BETWEEN 8 AND 80),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  sent_by uuid NOT NULL REFERENCES public.users(id),
  session_name text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  lang text NOT NULL CHECK (lang IN ('ar','en')),
  customer_phone text NOT NULL,
  body text NOT NULL,
  file_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','partial','failed')),
  results jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX alk_project_sends_client ON public.alk_project_sends(client_id, created_at DESC);
CREATE INDEX alk_project_sends_line ON public.alk_project_sends(session_name, created_at DESC);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_project_messages','alk_project_sends'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;
GRANT SELECT ON public.alk_project_messages, public.alk_project_sends TO authenticated;
CREATE POLICY alk_project_messages_read ON public.alk_project_messages FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.sales_member()));
CREATE POLICY alk_project_sends_read ON public.alk_project_sends FOR SELECT TO authenticated
  USING (alkhoyool_private.response_visible(client_id, sent_by, NULL));

-- What the task's "Send project" panel needs: the caller's line, the
-- projects with their messages and files, and this client's earlier sends.
CREATE FUNCTION public.alk_project_send_context(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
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
    'sends', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'project_id', s.project_id, 'project_name', r.data->>'project_name', 'lang', s.lang,
        'status', s.status, 'files', cardinality(s.file_ids), 'created_at', s.created_at, 'sent_by', s.sent_by, 'error', s.error) ORDER BY s.created_at DESC)
      FROM public.alk_project_sends s JOIN public.records r ON r.id = s.project_id WHERE s.client_id = p_client), '[]'::jsonb));
END $$;

-- Called by /api/whatsapp/send-project (service role) after it verified the
-- caller's session. Checks everything and records the send as 'sending';
-- returns the exact plan (text, files) or the earlier send for the same
-- reference (idempotent). A line sends at most 30 projects an hour.
CREATE FUNCTION public.alk_project_send_prepare(p_user uuid, p_client uuid, p_task uuid, p_project uuid, p_lang text, p_body text,
  p_file_ids uuid[], p_reference text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); line public.alk_whatsapp_connections; prior public.alk_project_sends;
  c jsonb; v_phone text; pm public.alk_project_messages; v_body text; files jsonb; sid uuid; t jsonb;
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
  SELECT r.data INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_client AND m.name = 'clients';
  IF c IS NULL THEN RAISE EXCEPTION 'Unknown client'; END IF;
  v_phone := public.ksa_phone_canon(c->>'phone_number');
  IF v_phone IS NULL OR v_phone !~ '^[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'The client has no valid phone number'; END IF;
  IF p_task IS NOT NULL THEN
    SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
    IF t IS NULL OR alkhoyool_private.sales_id(t->'client_id') IS DISTINCT FROM p_client::text THEN RAISE EXCEPTION 'The task does not belong to this client'; END IF;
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
END $$;

-- The route reports what happened. The task (when given) keeps the evidence.
CREATE FUNCTION public.alk_project_send_finish(p_send uuid, p_results jsonb, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s public.alk_project_sends; ok int; total int; v_status text;
BEGIN
  SELECT * INTO s FROM public.alk_project_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'sending' THEN RAISE EXCEPTION 'Unknown or finished send'; END IF;
  total := 1 + cardinality(s.file_ids);
  SELECT count(*) INTO ok FROM jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) x WHERE x->>'outcome' = 'accepted';
  v_status := CASE WHEN ok = 0 THEN 'failed' WHEN ok < total THEN 'partial' ELSE 'sent' END;
  UPDATE public.alk_project_sends SET status = v_status, results = coalesce(p_results, '[]'::jsonb), error = left(p_error, 500), finished_at = now()
   WHERE id = s.id RETURNING * INTO s;
  IF s.task_id IS NOT NULL AND ok > 0 THEN
    UPDATE public.records SET data = data || jsonb_build_object('project_sends', coalesce(data->'project_sends', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'send_id', s.id, 'project_id', s.project_id, 'lang', s.lang, 'at', s.finished_at, 'by', s.sent_by, 'status', v_status, 'files', cardinality(s.file_ids))),
        'last_project_sent_at', s.finished_at, 'last_project_sent_id', s.project_id)
     WHERE id = s.task_id;
  END IF;
  RETURN to_jsonb(s);
END $$;

-- ================================================================ D. owned lines measured like the official line
-- A message on an owned sales line (WAHA chat_messages): Level Zero contact,
-- client found or created by phone (a new client belongs to the line's
-- owner), reply deadline from the first message (no ManyChat signal on this
-- line), obligation kept by the owner; the owner's reply answers it.
CREATE FUNCTION alkhoyool_private.capture_line_message(p public.chat_messages) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); line public.alk_whatsapp_connections; v_phone text; company text; at timestamptz;
  cid uuid; err text; contact uuid; ob public.alk_response_obligations; oid uuid; sr jsonb; inbound boolean; owner_name text; existed boolean;
BEGIN
  SELECT * INTO line FROM public.alk_whatsapp_connections c WHERE c.session_name = p.device_id AND c.purpose = 'sales' AND c.owner_user_id IS NOT NULL AND c.inbound_enabled;
  IF line.session_name IS NULL OR ws IS NULL THEN RETURN NULL; END IF;
  at := coalesce(p.date, p.created_at, now());
  IF NOT alkhoyool_private.capture_on(ws, at) THEN RETURN NULL; END IF;
  IF coalesce(p.chat_wid,'') !~ '@(c\.us|s\.whatsapp\.net)$' THEN RETURN NULL; END IF;     -- direct chats only
  IF coalesce(p.kind,'') IN ('reaction','revoked','protocol','ciphertext','e2e_notification','notification_template','call_log','system') THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'chat_messages' AND source_id = p.id) THEN RETURN NULL; END IF;
  inbound := p.flow = 'in';
  v_phone := public.ksa_phone_canon(coalesce(CASE WHEN inbound THEN nullif(p.from_phone,'') ELSE nullif(p.to_phone,'') END, split_part(p.chat_wid, '@', 1)));
  IF v_phone IS NULL THEN RETURN NULL; END IF;
  company := 'waha:' || line.session_name;
  owner_name := (SELECT coalesce(nullif(u.name_ar,''), u.name_en) FROM public.users u WHERE u.id = line.owner_user_id);
  IF inbound THEN
    existed := alkhoyool_private.lz_client_by_phone(v_phone) IS NOT NULL;
    BEGIN
      cid := alkhoyool_private.sales_intake('waha:' || line.session_name || ':' || p.id, 'whatsapp', jsonb_build_object('phone', v_phone, 'at', at));
    EXCEPTION WHEN OTHERS THEN err := 'assignment_exception: ' || SQLERRM; cid := NULL;
    END;
    IF cid IS NOT NULL AND NOT existed THEN
      UPDATE public.records SET data = data || jsonb_build_object('client_owner', line.owner_user_id, 'creation_line', line.session_name)
       WHERE id = cid AND nullif(alkhoyool_private.sales_id(data->'client_owner'),'') IS NULL;
    END IF;
  ELSE
    cid := alkhoyool_private.lz_client_by_phone(v_phone);
  END IF;
  INSERT INTO public.alk_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, exception, detail)
  VALUES (ws, 'whatsapp', CASE WHEN inbound THEN 'inbound' ELSE 'outbound' END, company, v_phone, at, 'chat_messages', p.id, cid,
    alkhoyool_private.lz_client_owner(cid), CASE WHEN NOT inbound THEN true END, CASE WHEN NOT inbound THEN line.owner_user_id END,
    CASE WHEN NOT inbound THEN owner_name END, CASE WHEN NOT inbound THEN at END, CASE WHEN inbound THEN 'message' ELSE 'reply' END, err,
    jsonb_build_object('line', line.session_name, 'kind', p.kind, 'text', left(p.body, 200), 'send_source', p.send_source))
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL THEN RETURN NULL; END IF;

  IF inbound THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('alk-response:'||ws::text||':'||company||':'||v_phone, 0));
    SELECT * INTO ob FROM public.alk_response_obligations WHERE workspace_id = ws AND company_number = company AND customer_phone = v_phone
       AND status IN ('open','late_open') FOR UPDATE;
    IF ob.id IS NOT NULL THEN
      UPDATE public.alk_response_obligations SET source_ids = array_append(source_ids, contact), last_arrival_at = greatest(last_arrival_at, at),
        client_id = coalesce(client_id, cid), updated_at = now() WHERE id = ob.id;
      oid := ob.id;
    ELSE
      sr := alkhoyool_private.sr_rule(ws, 'message_reply');
      oid := alkhoyool_private.response_open(ws, 'whatsapp', company, v_phone, cid, ARRAY[contact], at, at, 'first_message', sr->>'key', NULL);
      UPDATE public.alk_response_obligations SET assigned_user_id = line.owner_user_id, backup_user_id = NULL,
        events = events || jsonb_build_array(jsonb_build_object('at', at, 'event', 'assigned', 'rule', 'line_owner', 'user', line.owner_user_id, 'line', line.session_name))
       WHERE id = oid AND assigned_user_id IS DISTINCT FROM line.owner_user_id AND status IN ('open','late_open');
    END IF;
    UPDATE public.alk_contacts SET obligation_id = oid WHERE id = contact;
  ELSE
    PERFORM alkhoyool_private.response_satisfy(ws, v_phone, company, at, line.owner_user_id, owner_name, 'human_reply', contact);
  END IF;
  RETURN contact;
END $$;

CREATE FUNCTION alkhoyool_private.capture_line_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  BEGIN
    PERFORM alkhoyool_private.capture_line_message(NEW);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'chat_messages', 'message', NEW.id,
      'device', NEW.device_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_capture_line AFTER INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.flow IN ('in','out')) EXECUTE FUNCTION alkhoyool_private.capture_line_trigger();

-- The escalation tick never moves an owned line's message to someone else:
-- only the line's owner can answer from that number.
DO $tick$
DECLARE d text; old_text text := 'IF r.assigned_user_id IS NOT NULL AND r.assigned_user_id IS DISTINCT FROM o.assigned_user_id';
BEGIN
  SELECT pg_get_functiondef('alkhoyool_private.response_tick(timestamptz)'::regprocedure) INTO d;
  IF position(old_text IN d) = 0 THEN RAISE EXCEPTION 'Reassignment condition not found in response_tick'; END IF;
  EXECUTE replace(d, old_text, 'IF o.company_number NOT LIKE ''waha:%'' AND r.assigned_user_id IS NOT NULL AND r.assigned_user_id IS DISTINCT FROM o.assigned_user_id');
END $tick$;

-- ================================================================ seed: the ManyChat project messages (exact texts)
DO $seed$
DECLARE x record; pid uuid;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('سما الخيول العربية',
     E'مشروع سما الخيول العربية - أدوار\n- حي العليا\n- عدد الوحدات 31\n- تبدأ المساحات من 151 الى 343 متر مربع\n- غرف النوم :2-3 بالإضافة الى غرفة خادمة\n- جناح نوم رئيسي، غرفة ماستر\n- وحدات مكونة من دور ودور ونصف\n- موقف خاص - مصعد - غرفة خادمة - غرفة غسيل - تراس - مساحات خارجية - حدائق خاصة - مدخل خاص - سمارت هوم\n- سنة صيانة مجانية',
     E'Samma Alkhoyool Project - Floors:\n- Al Olaya\n- 31 Units.\n- Average unit area: 172 - 258 sqm.\n- Bedrooms: 2 to 3 + Maid''s room.'),
    ('الخيول 58',
     E'مشروع الخيول 58 - فلل\nالمساحات: 250 - 400 متر مربع\nمسطحات البناء: 405 - 425 متر مربع\nغرف النوم: 3 - 4 بالإضافة لغرفة خادمة\nالموقع: https://mc.ht/s/UWEgouS\nالأسعار: تبدأ من 3,189,000',
     E'Al Khoyool 58 - Villas:\n- Land areas: 250 - 400 sqm.\n- Unit area: 405 - 425 sqm.\n- Bedrooms: 3 to 4 + maid''s room.\n- location: https://mc.ht/s/qwi5eBh\n- Prices start from: 3,189,000 SAR'),
    ('سكينة',
     E'مجتمع سكينة\n- وحدات بمدخل مستقل و مشترك\n- وحدات مكونه من دور و دورين\nالمساحات: 127 - 206\nغرف النوم: 2 - 3\nالمواقف: مواقف خارجية و في القبو\nالموقع: https://maps.app.goo.gl/isi8rgNPUgL2kKyX7\nالأسعار: تبدأ من 1,060,000 ريال',
     E'Sakina Project:\n- Unit area: 127 - 206 sqm.\n- Bedrooms: 2 to 3.\n- Parking: Outdoor and basement.\n- location: https://mc.ht/s/DqPtDXJ\n- Prices start from: 1,060,000 SAR.'),
    ('ديار الخيول', E'مشروع ديار الخيول العربية - أدوار\n- حي النفل', '')
  ) v(name, ar, en) LOOP
    pid := alkhoyool_private.mc_project_by_name(x.name);
    CONTINUE WHEN pid IS NULL;
    INSERT INTO public.alk_project_messages(project_id, body_ar, body_en, file_ids, source)
    VALUES (pid, x.ar, x.en,
      -- Default files: the project's brochures, then its hero image (at most 3).
      coalesce((SELECT array_agg(f.id ORDER BY CASE f.category WHEN 'brochure' THEN 0 WHEN 'hero_image' THEN 1 ELSE 2 END, f.name)
                  FROM (SELECT * FROM alkhoyool_private.project_sendable_files(pid) s WHERE s.category IN ('brochure','hero_image')
                        ORDER BY CASE s.category WHEN 'brochure' THEN 0 ELSE 1 END, s.name LIMIT 3) f), '{}'),
      'manychat')
    ON CONFLICT (project_id) DO NOTHING;
  END LOOP;
END $seed$;

-- ================================================================ grants
REVOKE ALL ON FUNCTION alkhoyool_private.sales_line_of(uuid), alkhoyool_private.sales_line_ready(public.alk_whatsapp_connections),
  alkhoyool_private.project_sendable_files(uuid), alkhoyool_private.capture_line_message(public.chat_messages), alkhoyool_private.capture_line_trigger()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.alk_whatsapp_line_owner_save(text, uuid), public.alk_project_messages_settings(), public.alk_project_message_save(uuid, jsonb),
  public.alk_project_send_context(uuid), public.alk_project_send_prepare(uuid, uuid, uuid, uuid, text, text, uuid[], text),
  public.alk_project_send_finish(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_whatsapp_line_owner_save(text, uuid), public.alk_project_messages_settings(), public.alk_project_message_save(uuid, jsonb),
  public.alk_project_send_context(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_project_send_prepare(uuid, uuid, uuid, uuid, text, text, uuid[], text), public.alk_project_send_finish(uuid, jsonb, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.alk_project_send_prepare(uuid, uuid, uuid, uuid, text, text, uuid[], text), public.alk_project_send_finish(uuid, jsonb, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
