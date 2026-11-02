-- From lead to keys, part 6 (wave 4, docs/sales/lead-to-keys.md): the in-app side of a reservation
-- requested on the company website. The website's own form and visit booking are the website's
-- phase 2; this is where they plug in, and how such a request becomes a reservation.
--
-- 1. app_private.reservation_request_create(p jsonb) is called inside the website's intake once it
--    has the client (after app_private.sales_intake). It keeps the request: the unit, the client,
--    what the customer wrote and where it came from. It never raises for a business reason: a unit
--    that is no longer open keeps the request as unit_unavailable, so the client is still called.
--    The same source_ref twice keeps one request. When the client has no open task, the client's
--    owner gets one (sales_request), so the request has an owner and a next step; when that cannot
--    be made the request says so and an alert is raised.
-- 2. Sales sees the requests in its scope (app_reservation_requests): reservation_requests.view, own,
--    team or all by the client's owner, like deals.
-- 3. Starting one is the reservation tool, opened on the request: the draft it creates carries
--    source_request_id, which marks the request started and links the two (inventory_action,
--    draft_reservation; it needs reservation_requests.manage). From there it is the usual chain:
--    the customer link, the signature, the receipt and the confirmation.
-- 4. A request can be declined with a reason (reservation_requests.manage), which is kept with who
--    and when.
-- Seeded so the people who see deals see these requests, with the same scope, and may act on them.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.lk_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int; n int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    n := (length(def) - length(replace(def, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF n <> 1 THEN RAISE EXCEPTION '%: expected this text once, found it % times: %', p_sig, n, left(p_pairs[i], 200); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('reservation_requests.view', 'sales', true, false, 'See reservation requests from the website', 'عرض طلبات الحجز من الموقع', 50),
  ('reservation_requests.manage', 'sales', false, false, 'Start or decline a reservation request from the website', 'بدء طلب الحجز من الموقع أو رفضه', 51)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT rp.role_id, k.key, CASE WHEN k.key = 'reservation_requests.view' THEN rp.scope ELSE 'all' END
  FROM public.app_workspace_role_permissions rp
  CROSS JOIN (VALUES ('reservation_requests.view'), ('reservation_requests.manage')) k(key)
 WHERE rp.permission_key = 'deals.view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the requests
CREATE TABLE public.app_reservation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('website')),
  -- The source's own id for the request, e.g. website:<lead id>: the same one twice is one request.
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  client_id uuid NOT NULL REFERENCES public.records(id),
  unit_id uuid REFERENCES public.records(id),
  project_id uuid REFERENCES public.records(id),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'unit_unavailable', 'started', 'declined')),
  -- As the customer wrote them: name, phone, message, language.
  submitted jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(submitted) = 'object'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  task_id uuid,
  task_error text CHECK (char_length(task_error) <= 300),
  reservation_id uuid REFERENCES public.records(id),
  started_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  started_at timestamptz,
  declined_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  declined_at timestamptz,
  decline_reason text CHECK (char_length(decline_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_reservation_requests_client ON public.app_reservation_requests(client_id);
CREATE INDEX app_reservation_requests_open ON public.app_reservation_requests(requested_at DESC) WHERE status IN ('new', 'unit_unavailable');
ALTER TABLE public.app_reservation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_reservation_requests FROM PUBLIC, anon, authenticated;

-- The website's intake calls this once it has the client. p: client_id, unit_id, source ('website'),
-- source_ref, name, phone, message, lang, requested_at.
CREATE FUNCTION app_private.reservation_request_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE src text := coalesce(nullif(p->>'source', ''), 'website'); ref text := nullif(btrim(coalesce(p->>'source_ref', '')), '');
  c public.records; u public.records; req public.app_reservation_requests; st text; at_ timestamptz; task uuid; terr text;
BEGIN
  IF src NOT IN ('website') THEN RAISE EXCEPTION 'request_source: Unknown reservation request source' USING ERRCODE = 'WS422'; END IF;
  IF ref IS NULL OR char_length(ref) > 200 THEN RAISE EXCEPTION 'request_ref: A reservation request needs its source reference' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO req FROM public.app_reservation_requests WHERE source_ref = ref;
  IF req.id IS NOT NULL THEN RETURN jsonb_build_object('request_id', req.id, 'status', req.status, 'duplicate', true); END IF;
  SELECT r.* INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients' WHERE r.id = app_private.lz_uuid(p->>'client_id');
  IF c.id IS NULL THEN RAISE EXCEPTION 'client_not_found: The reservation request needs an existing client' USING ERRCODE = 'WS422'; END IF;
  SELECT r.* INTO u FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units' WHERE r.id = app_private.lz_uuid(p->>'unit_id');
  st := CASE WHEN u.id IS NOT NULL AND coalesce(u.data->>'management_hold', 'false') <> 'true'
              AND u.data->>'unit_status' IN ('available', 'under_offer', 'requested_reservation') THEN 'new' ELSE 'unit_unavailable' END;
  BEGIN at_ := nullif(p->>'requested_at', '')::timestamptz; EXCEPTION WHEN OTHERS THEN at_ := NULL; END;
  INSERT INTO public.app_reservation_requests(source, source_ref, client_id, unit_id, project_id, status, submitted, requested_at)
  VALUES (src, ref, c.id, u.id, app_private.inventory_id(u.data->'project_id'), st,
    jsonb_strip_nulls(jsonb_build_object('name', left(p->>'name', 120), 'phone', left(p->>'phone', 20), 'message', left(p->>'message', 1000),
      'lang', CASE WHEN p->>'lang' IN ('ar', 'en') THEN p->>'lang' END)),
    least(coalesce(at_, now()), now()))
  ON CONFLICT (source_ref) DO NOTHING RETURNING * INTO req;
  IF req.id IS NULL THEN
    SELECT * INTO req FROM public.app_reservation_requests WHERE source_ref = ref;
    RETURN jsonb_build_object('request_id', req.id, 'status', req.status, 'duplicate', true);
  END IF;
  -- An owner and a next step: the client's owner gets a task unless the client already has one open.
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.records t JOIN public.models m ON m.id = t.model_id AND m.name = 'followups'
                    WHERE app_private.sales_id(t.data->'client_id') = c.id::text AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')) THEN
      task := app_private.sales_task(c.id, 'sales_request', now(), 'reservation_request:' || req.id::text,
        jsonb_build_object('reservation_request_id', req.id, 'unit_id', u.id, 'next_action_rule', 'website:reservation_request', 'due_explicit', true));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    terr := left(SQLERRM, 300);
    PERFORM app_private.lz_alert('reservation_request_task_failed', 'error', jsonb_build_object('request_id', req.id, 'error', SQLERRM));
  END;
  UPDATE public.app_reservation_requests SET task_id = task, task_error = terr WHERE id = req.id;
  RETURN jsonb_build_object('request_id', req.id, 'status', st, 'task_id', task, 'task_error', terr);
END $$;

-- The requests in the caller's scope: still open ones, and the rest for 30 days ('all': everything).
CREATE FUNCTION public.app_reservation_requests(p_status text DEFAULT 'open') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'reservation_requests.view')) THEN
    RAISE EXCEPTION 'permission_required: reservation_requests.view' USING ERRCODE = 'WS403';
  END IF;
  IF coalesce(p_status, 'open') NOT IN ('open', 'all') THEN RAISE EXCEPTION 'unknown_window: Unknown view' USING ERRCODE = 'WS422'; END IF;
  SELECT coalesce(jsonb_agg(z.row ORDER BY z.requested_at DESC, z.id), '[]'::jsonb) INTO out_ FROM (
    SELECT r.id, r.requested_at, jsonb_build_object('id', r.id, 'status', r.status, 'source', r.source, 'requested_at', r.requested_at,
      'submitted', r.submitted, 'task_id', r.task_id, 'task_error', r.task_error, 'started_at', r.started_at,
      'declined_at', r.declined_at, 'decline_reason', r.decline_reason,
      'client', jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en'),
        'phone', coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile')),
      'unit', jsonb_build_object('id', u.id, 'number', u.data->>'unit_number', 'status', u.data->>'unit_status'),
      'project', jsonb_build_object('id', pj.id, 'name', pj.data->>'project_name'),
      'owner', jsonb_build_object('id', o.id, 'name_ar', o.name_ar, 'name_en', o.name_en),
      'reservation', CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('id', t.id, 'status', t.data->>'reservation_status') END) AS row
    FROM public.app_reservation_requests r
    LEFT JOIN public.records c ON c.id = r.client_id
    LEFT JOIN public.records u ON u.id = r.unit_id
    LEFT JOIN public.records pj ON pj.id = coalesce(r.project_id, app_private.inventory_id(u.data->'project_id'))
    LEFT JOIN public.users o ON o.id = app_private.lz_uuid(app_private.sales_id(c.data->'client_owner'))
    LEFT JOIN public.records t ON t.id = r.reservation_id
    WHERE app_private.sales_client_scope(r.client_id, 'reservation_requests.view')
      AND (p_status = 'all' OR r.status IN ('new', 'unit_unavailable') OR r.updated_at > now() - interval '30 days')) z;
  RETURN jsonb_build_object('can_manage', app_private.is_foundation_administrator() OR app_private.has('sales', 'reservation_requests.manage'), 'requests', out_);
END $$;

-- Declining a request: a reason, kept with who and when.
CREATE FUNCTION public.app_reservation_request_action(p_action text, p_id uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE req public.app_reservation_requests; why text := nullif(left(btrim(coalesce(p_payload->>'reason', '')), 500), ''); actor uuid := app_private.sales_actor();
BEGIN
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'reservation_requests.manage')) THEN
    RAISE EXCEPTION 'permission_required: reservation_requests.manage' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO req FROM public.app_reservation_requests WHERE id = p_id FOR UPDATE;
  IF req.id IS NULL OR NOT app_private.sales_client_scope(req.client_id, 'reservation_requests.view') THEN
    RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404';
  END IF;
  IF p_action = 'decline' THEN
    IF req.status NOT IN ('new', 'unit_unavailable') THEN RAISE EXCEPTION 'request_closed: This request was already started or declined' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the request is declined' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_reservation_requests SET status = 'declined', declined_by = actor, declined_at = now(), decline_reason = why, updated_at = now() WHERE id = req.id;
    RETURN jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- a draft started from a request
SELECT pg_temp.lk_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$       d:=d||jsonb_build_object('source_followup_id',p_payload->>'source_followup_id');
     END IF;$old$,
  $new$       d:=d||jsonb_build_object('source_followup_id',p_payload->>'source_followup_id');
     END IF;
     -- A reservation requested on the website (app_reservation_requests), started by a person.
     IF nullif(p_payload->>'source_request_id','') IS NOT NULL THEN
       IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales','reservation_requests.manage')) THEN
         RAISE EXCEPTION 'permission_required: reservation_requests.manage' USING ERRCODE='WS403';
       END IF;
       IF NOT EXISTS(SELECT 1 FROM public.app_reservation_requests q WHERE q.id=app_private.lz_uuid(p_payload->>'source_request_id') AND q.client_id=client
           AND q.status IN ('new','unit_unavailable')) THEN
         RAISE EXCEPTION 'request_closed: This reservation request is for another client, or was already started or declined' USING ERRCODE='WS409';
       END IF;
       d:=d||jsonb_build_object('source_request_id',p_payload->>'source_request_id');
     END IF;$new$,
  $old$   IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=new_tx_id AND model_id=mid AND data @> d) THEN RAISE EXCEPTION 'Record save was blocked; refresh before retrying'; END IF;$old$,
  $new$   IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=new_tx_id AND model_id=mid AND data @> d) THEN RAISE EXCEPTION 'Record save was blocked; refresh before retrying'; END IF;
   IF mid=rm AND p_transaction IS NULL AND nullif(p_payload->>'source_request_id','') IS NOT NULL THEN
     UPDATE public.app_reservation_requests q SET status='started', reservation_id=new_tx_id, started_by=actor, started_at=now(), updated_at=now()
      WHERE q.id=app_private.lz_uuid(p_payload->>'source_request_id') AND q.status IN ('new','unit_unavailable');
   END IF;$new$);

REVOKE ALL ON FUNCTION app_private.reservation_request_create(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.reservation_request_create(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.app_reservation_requests(text), public.app_reservation_request_action(text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_reservation_requests(text), public.app_reservation_request_action(text, uuid, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
