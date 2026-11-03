-- The company website, part 4 (20261102900000): the owners' area.
--
-- A buyer whose reservation is confirmed (or whose unit is sold to them) signs in on the
-- company's site with a one-time code sent to their mobile, through the channel the
-- reservation link already uses (WhatsApp template, else SMS; api/_lib/site/owners.ts).
-- They see their unit, its payment schedule with what is paid, their documents (the
-- signed reservation, the handover report, payment receipts), the project's
-- construction updates, and they send requests (maintenance, a snag, a question), which
-- reach Sales as a maintenance task and are answered from the Website workspace.
--
-- * Off until a holder of website.owners.manage switches it on.
-- * Codes and sessions keep only hashes. A code lasts ten minutes and five tries;
--   limits per number, per address and for the whole site cap what sending can cost.
--   Asking for a code never tells whether a number belongs to an owner.
-- * A number shared by two clients signs in to nothing: the company must fix the data.
-- * Files leave only through a short signed link made by /api/site after this checks
--   the file is the owner's own.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_site_owner_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  used_at timestamptz,
  ip_hash text CHECK (ip_hash IS NULL OR ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_site_owner_codes_phone ON public.app_site_owner_codes(phone, created_at DESC);
CREATE INDEX app_site_owner_codes_ip ON public.app_site_owner_codes(ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;

-- Asked-for codes, owners or not, so the limits hold for every number.
CREATE TABLE public.app_site_owner_asks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone text NOT NULL,
  ip_hash text,
  sent boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_site_owner_asks_phone ON public.app_site_owner_asks(phone, at DESC);
CREATE INDEX app_site_owner_asks_at ON public.app_site_owner_asks(at DESC);

CREATE TABLE public.app_site_owner_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  phone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ip_hash text CHECK (ip_hash IS NULL OR ip_hash ~ '^[0-9a-f]{64}$'),
  user_agent text CHECK (user_agent IS NULL OR char_length(user_agent) <= 300)
);
CREATE INDEX app_site_owner_sessions_client ON public.app_site_owner_sessions(client_id, created_at DESC);

CREATE TABLE public.app_site_owner_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  reservation_id uuid,
  unit_id uuid,
  project_id uuid,
  category text NOT NULL CHECK (category IN ('maintenance', 'snag', 'question', 'documents', 'other')),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 5 AND 2000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  -- The company's answer, shown to the owner.
  reply text CHECK (reply IS NULL OR char_length(reply) <= 2000),
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  handled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  handled_at timestamptz
);
CREATE INDEX app_site_owner_requests_recent ON public.app_site_owner_requests(created_at DESC, id DESC);
CREATE INDEX app_site_owner_requests_client ON public.app_site_owner_requests(client_id, created_at DESC);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_site_owner_codes', 'app_site_owner_asks', 'app_site_owner_sessions', 'app_site_owner_requests'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY app_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;

-- ---------------------------------------------------------------- who is an owner
-- The one client with this number who holds a confirmed reservation or a bought unit.
CREATE FUNCTION app_private.site_owner_client(p_phone text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
  SELECT array_agg(c.id) INTO ids FROM public.records c JOIN public.models m ON m.id = c.model_id
   WHERE m.name = 'clients' AND public.ksa_phone_canon(c.data->>'phone_number') = p_phone;
  IF coalesce(array_length(ids, 1), 0) <> 1 THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
                  WHERE m.name = 'reservations' AND app_private.sales_id(r.data->'client_id') = ids[1]::text
                    AND r.data->>'reservation_status' IN ('confirmed', 'sold')) THEN
    RETURN NULL;
  END IF;
  RETURN ids[1];
END $$;

CREATE FUNCTION app_private.site_owner_session(p_token_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s public.app_site_owner_sessions;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.app_site_owner_sessions WHERE token_hash = p_token_hash AND ended_at IS NULL AND expires_at > now();
  IF s.token_hash IS NULL THEN RETURN NULL; END IF;
  -- An owner who is no longer one (a cancelled reservation) is signed out.
  IF app_private.site_owner_client(s.phone) IS DISTINCT FROM s.client_id THEN
    UPDATE public.app_site_owner_sessions SET ended_at = now() WHERE token_hash = p_token_hash;
    RETURN NULL;
  END IF;
  IF s.last_seen_at < now() - interval '5 minutes' THEN
    UPDATE public.app_site_owner_sessions SET last_seen_at = now() WHERE token_hash = p_token_hash;
  END IF;
  RETURN s.client_id;
END $$;

-- ---------------------------------------------------------------- what an owner sees
CREATE FUNCTION app_private.site_owner_home(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  s public.app_site_settings; snap jsonb := app_private.site_content(false)->'snapshot'; maps jsonb := app_private.site_maps();
  homes jsonb; docs jsonb; reqs jsonb; updates jsonb; cname text; today date := (now() AT TIME ZONE app_private.site_tz())::date;
BEGIN
  SELECT * INTO s FROM public.app_site_settings WHERE id;
  SELECT coalesce(nullif(c.data->>'client_name', ''), '') INTO cname FROM public.records c WHERE c.id = p_client;

  WITH res AS (
    SELECT r.id, r.data, app_private.site_uuid(app_private.sales_id(r.data->'unit_id')) AS unit_id,
           app_private.site_uuid(app_private.sales_id(r.data->'project_id')) AS project_id
      FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'reservations' AND app_private.sales_id(r.data->'client_id') = p_client::text
       AND r.data->>'reservation_status' IN ('confirmed', 'sold')
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'reservation_id', res.id,
      'status', CASE WHEN res.data->>'reservation_status' = 'sold' OR u.data->>'unit_status' = 'sold' THEN 'sold' ELSE 'reserved' END,
      'unit', CASE WHEN u.id IS NOT NULL THEN app_private.site_unit_json(u.id, u.data, u.updated_at, maps, false) - 'state' END,
      'project', jsonb_strip_nulls(jsonb_build_object('id', res.project_id,
        'name', jsonb_build_object('ar', coalesce(nullif(cfg.c->'name'->>'ar', ''), p.data->>'project_name', ''),
                                   'en', coalesce(nullif(cfg.c->'name'->>'en', ''), nullif(cfg.c->'name'->>'ar', ''), p.data->>'project_name', '')),
        'slug', cfg.c->>'slug', 'cover', coalesce(cfg.c->>'cover', cfg.c->'gallery'->>0),
        'place', app_private.site_place(p.data->'location'),
        'progress', CASE WHEN app_private.site_num(p.data->'construction_progress') BETWEEN 0 AND 100 THEN app_private.site_num(p.data->'construction_progress') END,
        'construction', app_private.site_label(maps->'construction_status', p.data->>'construction_status'),
        'handover', CASE WHEN p.data->>'handover_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(p.data->>'handover_date', 10)
                         WHEN p.data->>'planned_delivery_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(p.data->>'planned_delivery_date', 10) END)),
      'handover', jsonb_strip_nulls(jsonb_build_object(
        'planned', CASE WHEN res.data->>'handover_planned_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(res.data->>'handover_planned_date', 10) END,
        'done', CASE WHEN res.data->>'handover_completed_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(res.data->>'handover_completed_at', 10) END)),
      'deal_value', CASE WHEN coalesce((s.owners->>'payments')::boolean, true) THEN sch.deal_value END,
      'payments', CASE WHEN coalesce((s.owners->>'payments')::boolean, true) AND sch.id IS NOT NULL THEN (
        SELECT jsonb_agg(jsonb_build_object('id', i.id, 'label', jsonb_build_object('ar', i.label_ar, 'en', i.label_en), 'kind', i.kind,
            'due', i.due_date, 'amount', i.amount, 'paid', pay.paid,
            'state', CASE WHEN i.waived_at IS NOT NULL THEN 'waived' WHEN pay.paid >= i.amount THEN 'paid'
                          WHEN i.due_date < today THEN 'overdue' WHEN i.due_date <= today + 30 THEN 'due' ELSE 'upcoming' END)
          ORDER BY i.position)
          FROM public.app_instalments i
          CROSS JOIN LATERAL (SELECT coalesce(sum(pm.amount), 0) AS paid FROM public.app_instalment_payments pm
                                WHERE pm.instalment_id = i.id AND pm.voided_at IS NULL) pay
         WHERE i.schedule_id = sch.id) END)) ORDER BY res.id), '[]'::jsonb)
    INTO homes
    FROM res
    LEFT JOIN public.records u ON u.id = res.unit_id
    LEFT JOIN public.records p ON p.id = res.project_id
    LEFT JOIN LATERAL (SELECT x AS c FROM jsonb_array_elements(coalesce(snap->'projects', '[]'::jsonb)) x WHERE x->>'project_id' = res.project_id::text LIMIT 1) cfg ON true
    LEFT JOIN public.app_instalment_schedules sch ON sch.reservation_id = res.id;

  IF coalesce((s.owners->>'documents')::boolean, true) THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.original_name, 'kind', d.kind, 'mime', f.mime_type, 'bytes', f.size_bytes, 'at', f.created_at)
             ORDER BY f.created_at DESC), '[]'::jsonb)
      INTO docs
      FROM app_private.site_owner_files(p_client) d JOIN public.files f ON f.id = d.file_id;
  END IF;

  IF coalesce((s.owners->>'progress')::boolean, true) THEN
    -- The construction updates the company published on each owned project's page.
    SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', cfg->>'project_id', 'items', b->'props'->'items')), '[]'::jsonb)
      INTO updates
      FROM jsonb_array_elements(coalesce(snap->'projects', '[]'::jsonb)) cfg,
           jsonb_array_elements(CASE WHEN jsonb_typeof(cfg->'blocks') = 'array' THEN cfg->'blocks' ELSE '[]'::jsonb END) b
     WHERE b->>'type' = 'p_progress' AND NOT coalesce((b->>'hidden')::boolean, false)
       AND cfg->>'project_id' IN (SELECT h->'project'->>'id' FROM jsonb_array_elements(homes) h);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', q.id, 'category', q.category, 'message', q.message, 'status', q.status,
      'reply', q.reply, 'created_at', q.created_at, 'updated_at', q.updated_at)) ORDER BY q.created_at DESC), '[]'::jsonb)
    INTO reqs FROM (SELECT * FROM public.app_site_owner_requests WHERE client_id = p_client ORDER BY created_at DESC LIMIT 30) q;

  RETURN jsonb_build_object('name', cname, 'homes', homes, 'documents', coalesce(docs, '[]'::jsonb), 'updates', coalesce(updates, '[]'::jsonb),
    'requests', reqs, 'parts', jsonb_build_object(
      'payments', coalesce((s.owners->>'payments')::boolean, true), 'documents', coalesce((s.owners->>'documents')::boolean, true),
      'progress', coalesce((s.owners->>'progress')::boolean, true), 'requests', coalesce((s.owners->>'requests')::boolean, true)),
    'welcome', coalesce(s.owners->'welcome', jsonb_build_object('ar', '', 'en', '')));
END $$;

-- The files an owner may open: their signed reservations, handover reports and payment receipts.
CREATE FUNCTION app_private.site_owner_files(p_client uuid) RETURNS TABLE(file_id uuid, kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH res AS (
    SELECT r.id, r.data FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'reservations' AND app_private.sales_id(r.data->'client_id') = p_client::text
       AND r.data->>'reservation_status' IN ('confirmed', 'sold')
  )
  SELECT sc.file_id, 'reservation' FROM res JOIN public.app_reservation_signed_copies sc ON sc.transaction_id = res.id
  UNION
  SELECT app_private.site_uuid(res.data->>'handover_report_file_id'), 'handover' FROM res WHERE app_private.site_uuid(res.data->>'handover_report_file_id') IS NOT NULL
  UNION
  SELECT pm.receipt_file_id, 'receipt' FROM res JOIN public.app_instalment_schedules sch ON sch.reservation_id = res.id
    JOIN public.app_instalments i ON i.schedule_id = sch.id
    JOIN public.app_instalment_payments pm ON pm.instalment_id = i.id AND pm.voided_at IS NULL AND pm.receipt_file_id IS NOT NULL
$$;

-- ---------------------------------------------------------------- what /api/site does for owners
CREATE FUNCTION app_private.site_owner_public(p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  s public.app_site_settings; ph text; cid uuid; ip text; c public.app_site_owner_codes; rid uuid; msg text; cat text; req public.app_site_owner_requests;
  fid uuid; f public.files; task uuid; res_row record;
BEGIN
  SELECT * INTO s FROM public.app_site_settings WHERE id;
  IF NOT coalesce((s.owners->>'enabled')::boolean, false) OR NOT s.published THEN RETURN jsonb_build_object('ok', false, 'error', 'owners_off'); END IF;
  ip := CASE WHEN p->>'ip_hash' ~ '^[0-9a-f]{64}$' THEN p->>'ip_hash' END;
  CASE p_action
  WHEN 'owner_code_issue' THEN
    ph := public.ksa_phone_canon(left(coalesce(p->>'phone', ''), 40));
    IF ph IS NULL OR ph !~ '^[0-9]{8,15}$' OR p->>'code_hash' !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_phone'); END IF;
    -- Three codes a number in 15 minutes, ten an address in an hour, 100 for the whole site in an hour.
    IF (SELECT count(*) FROM public.app_site_owner_asks WHERE phone = ph AND at > now() - interval '15 minutes') >= 3
       OR (ip IS NOT NULL AND (SELECT count(*) FROM public.app_site_owner_asks WHERE ip_hash = ip AND at > now() - interval '1 hour') >= 10)
       OR (SELECT count(*) FROM public.app_site_owner_asks WHERE at > now() - interval '1 hour' AND sent) >= 100 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
    END IF;
    cid := app_private.site_owner_client(ph);
    INSERT INTO public.app_site_owner_asks(phone, ip_hash, sent) VALUES (ph, ip, cid IS NOT NULL);
    IF cid IS NULL THEN RETURN jsonb_build_object('ok', true, 'send', false); END IF;
    UPDATE public.app_site_owner_codes SET used_at = now() WHERE phone = ph AND used_at IS NULL;
    INSERT INTO public.app_site_owner_codes(phone, code_hash, client_id, expires_at, ip_hash)
    VALUES (ph, p->>'code_hash', cid, now() + interval '10 minutes', ip);
    RETURN jsonb_build_object('ok', true, 'send', true, 'phone', ph);

  WHEN 'owner_code_verify' THEN
    ph := public.ksa_phone_canon(left(coalesce(p->>'phone', ''), 40));
    IF ph IS NULL OR p->>'token_hash' !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_phone'); END IF;
    SELECT * INTO c FROM public.app_site_owner_codes WHERE phone = ph AND used_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF c.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'code_expired'); END IF;
    IF c.attempts >= 5 THEN
      UPDATE public.app_site_owner_codes SET used_at = now() WHERE id = c.id;
      RETURN jsonb_build_object('ok', false, 'error', 'too_many_tries');
    END IF;
    UPDATE public.app_site_owner_codes SET attempts = attempts + 1 WHERE id = c.id;
    IF c.code_hash IS DISTINCT FROM p->>'code_hash' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'code_wrong', 'remaining', 4 - c.attempts);
    END IF;
    UPDATE public.app_site_owner_codes SET used_at = now() WHERE id = c.id;
    cid := app_private.site_owner_client(ph);
    IF cid IS DISTINCT FROM c.client_id THEN RETURN jsonb_build_object('ok', false, 'error', 'not_an_owner'); END IF;
    INSERT INTO public.app_site_owner_sessions(token_hash, client_id, phone, expires_at, ip_hash, user_agent)
    VALUES (p->>'token_hash', cid, ph, now() + interval '30 days', ip, nullif(left(p->>'user_agent', 300), ''));
    RETURN jsonb_build_object('ok', true);

  WHEN 'owner_end' THEN
    UPDATE public.app_site_owner_sessions SET ended_at = now() WHERE token_hash = p->>'token_hash' AND ended_at IS NULL;
    RETURN jsonb_build_object('ok', true);

  WHEN 'owner_home' THEN
    cid := app_private.site_owner_session(p->>'token_hash');
    IF cid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'signed_out'); END IF;
    RETURN jsonb_build_object('ok', true, 'owner', app_private.site_owner_home(cid));

  WHEN 'owner_file' THEN
    cid := app_private.site_owner_session(p->>'token_hash');
    IF cid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'signed_out'); END IF;
    IF NOT coalesce((s.owners->>'documents')::boolean, true) THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    fid := app_private.site_uuid(p->>'file_id');
    IF fid IS NULL OR NOT EXISTS (SELECT 1 FROM app_private.site_owner_files(cid) x WHERE x.file_id = fid) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;
    SELECT * INTO f FROM public.files WHERE id = fid;
    RETURN jsonb_build_object('ok', true, 'bucket', f.storage_bucket, 'path', f.storage_path, 'name', f.original_name, 'mime', f.mime_type);

  WHEN 'owner_request' THEN
    cid := app_private.site_owner_session(p->>'token_hash');
    IF cid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'signed_out'); END IF;
    IF NOT coalesce((s.owners->>'requests')::boolean, true) THEN RETURN jsonb_build_object('ok', false, 'error', 'requests_off'); END IF;
    cat := CASE WHEN p->>'category' IN ('maintenance', 'snag', 'question', 'documents', 'other') THEN p->>'category' ELSE 'other' END;
    msg := btrim(left(coalesce(p->>'message', ''), 2000));
    IF char_length(msg) < 5 THEN RETURN jsonb_build_object('ok', false, 'error', 'message_short'); END IF;
    IF (SELECT count(*) FROM public.app_site_owner_requests WHERE client_id = cid AND created_at > now() - interval '1 day') >= 10 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
    END IF;
    rid := app_private.site_uuid(p->>'reservation_id');
    SELECT r.id, app_private.site_uuid(app_private.sales_id(r.data->'unit_id')) AS unit_id, app_private.site_uuid(app_private.sales_id(r.data->'project_id')) AS project_id
      INTO res_row FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'reservations' AND app_private.sales_id(r.data->'client_id') = cid::text AND r.data->>'reservation_status' IN ('confirmed', 'sold')
       AND (rid IS NULL OR r.id = rid)
     ORDER BY r.id = rid DESC NULLS LAST, r.created_at LIMIT 1;
    INSERT INTO public.app_site_owner_requests(client_id, reservation_id, unit_id, project_id, category, message)
    VALUES (cid, res_row.id, res_row.unit_id, res_row.project_id, cat, msg) RETURNING * INTO req;
    -- A maintenance task in Sales, so the request lands in someone's work.
    BEGIN
      task := app_private.sales_task(cid, 'maintenance_request', now(), 'owner_request:' || req.id, jsonb_build_object(
        'priority', CASE WHEN cat IN ('maintenance', 'snag') THEN 'high' ELSE 'normal' END,
        'call_list_badge', 'منطقة الملاك: ' || CASE cat WHEN 'maintenance' THEN 'صيانة' WHEN 'snag' THEN 'ملاحظة استلام' WHEN 'question' THEN 'سؤال'
          WHEN 'documents' THEN 'مستندات' ELSE 'طلب' END,
        'owner_request_id', req.id, 'call_list_project_id', res_row.project_id));
      UPDATE public.app_site_owner_requests SET task_id = task WHERE id = req.id;
    EXCEPTION WHEN OTHERS THEN
      -- The request is saved and shows in the Website workspace even when Sales cannot take it.
      RAISE WARNING 'Owner request % has no Sales task: %', req.id, SQLERRM;
    END;
    RETURN jsonb_build_object('ok', true, 'id', req.id);

  ELSE
    RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS400';
  END CASE;
END $$;

-- ---------------------------------------------------------------- the workspace's side
CREATE FUNCTION app_private.site_owner_admin(p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); q public.app_site_owner_requests; lim int; cid uuid;
BEGIN
  CASE p_action
  WHEN 'owner_requests' THEN
    PERFORM app_private.site_require('website.owners.requests');
    lim := least(greatest(coalesce((p->>'limit')::int, 50), 1), 200);
    RETURN jsonb_build_object('requests', coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC, x.id DESC) FROM (
      SELECT r.created_at, r.id, jsonb_strip_nulls(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'updated_at', r.updated_at,
          'category', r.category, 'message', r.message, 'status', r.status, 'reply', r.reply, 'client_id', r.client_id, 'task_id', r.task_id,
          'client_name', (SELECT c.data->>'client_name' FROM public.records c WHERE c.id = r.client_id),
          'client_phone', (SELECT c.data->>'phone_number' FROM public.records c WHERE c.id = r.client_id),
          'project_name', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = r.project_id),
          'unit_code', (SELECT u.data->>'unit_code' FROM public.records u WHERE u.id = r.unit_id), 'handled_at', r.handled_at)) AS j
        FROM public.app_site_owner_requests r
       WHERE (nullif(p->>'status', '') IS NULL OR r.status = p->>'status')
         AND (nullif(p->>'before_at', '') IS NULL OR (r.created_at, r.id) < ((p->>'before_at')::timestamptz, (p->>'before_id')::uuid))
         AND app_private.sees('website', 'website.owners.requests', app_private.site_lead_owner(r.client_id))
       ORDER BY r.created_at DESC, r.id DESC LIMIT lim) x), '[]'::jsonb));

  WHEN 'owner_request_update' THEN
    PERFORM app_private.site_require('website.owners.requests');
    SELECT * INTO q FROM public.app_site_owner_requests WHERE id = app_private.site_uuid(p->>'id') FOR UPDATE;
    IF q.id IS NULL OR NOT app_private.sees('website', 'website.owners.requests', app_private.site_lead_owner(q.client_id)) THEN
      RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'WS403';
    END IF;
    UPDATE public.app_site_owner_requests SET
      status = CASE WHEN p->>'status' IN ('open', 'in_progress', 'done', 'cancelled') THEN p->>'status' ELSE status END,
      reply = CASE WHEN p ? 'reply' THEN nullif(left(btrim(coalesce(p->>'reply', '')), 2000), '') ELSE reply END,
      updated_at = now(), handled_by = me, handled_at = now()
    WHERE id = q.id RETURNING * INTO q;
    RETURN jsonb_build_object('request', to_jsonb(q));

  WHEN 'owner_preview' THEN
    -- What one owner would see, for the workspace's preview.
    PERFORM app_private.site_require('website.owners.manage');
    cid := app_private.site_uuid(p->>'client_id');
    IF cid IS NULL THEN
      SELECT app_private.site_uuid(app_private.sales_id(r.data->'client_id')) INTO cid FROM public.records r JOIN public.models m ON m.id = r.model_id
       WHERE m.name = 'reservations' AND r.data->>'reservation_status' IN ('confirmed', 'sold') ORDER BY r.updated_at DESC LIMIT 1;
    END IF;
    RETURN jsonb_build_object('owner', CASE WHEN cid IS NOT NULL THEN app_private.site_owner_home(cid) END,
      'owners', (SELECT count(DISTINCT app_private.sales_id(r.data->'client_id')) FROM public.records r JOIN public.models m ON m.id = r.model_id
                  WHERE m.name = 'reservations' AND r.data->>'reservation_status' IN ('confirmed', 'sold')),
      'signed_in', (SELECT count(DISTINCT client_id) FROM public.app_site_owner_sessions WHERE ended_at IS NULL AND expires_at > now()));

  ELSE
    RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS400';
  END CASE;
END $$;

DO $revoke$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_owner_client(text)', 'site_owner_session(text)', 'site_owner_home(uuid)', 'site_owner_files(uuid)',
    'site_owner_public(text,jsonb)', 'site_owner_admin(text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION app_private.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $revoke$;

NOTIFY pgrst, 'reload schema';
COMMIT;
