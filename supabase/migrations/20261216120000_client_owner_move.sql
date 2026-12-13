-- Moving clients to another employee, and who gets the credit for their deals (owner, 13 Dec 2026; Sales review point 1).
--
-- What a move does, all or nothing:
--   * The client, the old employee's open tasks, coming appointments, running message series, messages not sent yet and
--     replies still waiting go to the new employee. Finished calls, visits and sales are never touched.
--   * Open deals (requested, confirmed) go to the new employee to work on. So does what is left on a closed one: a sale
--     not handed over yet, or a cancelled deal whose money is not settled.
--   * What already happened keeps counting for whoever had it: new leads, qualified clients, booked appointments,
--     reservation requests, confirmed reservations and sales.
--   * For each open deal the manager chooses who the coming sale counts for. The new employee, unless they choose the old.
--
-- The credit is three fields on the reservation, written only here: request_credit, reservation_credit, sale_credit. An
-- empty one means the deal's employee (sales_rep), so a deal that never moved counts exactly as before. sales_rep stays
-- what it was: who works on the deal. Who may touch a deal does not change.
--
-- The first call and the reply of a customer who came on a person's own WhatsApp line (20261214130000): an open first call
-- moves with the client, and its reply with it. creation_line stays, it says where the customer came from; from then on
-- line_first_caller finds the new employee, because they have the call and own the client. What the customer writes to the
-- old employee's own number later still arrives there, and the summary says so; the client's owner answers it, on that line
-- as on every other (owner's rule, 13 Dec 2026). Only a client without an owner goes by the line.
--
-- Who: clients.reassign, for the clients that person may see. No new permission. No existing record changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the log
-- One row per client, deal and appointment moved, and per credit corrected later. The board reads it to know who had a
-- record at a moment in the past.
CREATE TABLE public.app_sales_owner_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  reference uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('client', 'deal', 'appointment', 'credit')),
  client_id uuid NOT NULL,
  record_id uuid NOT NULL,
  from_user uuid,
  to_user uuid,
  -- A deal's sale: who it counts for after this row.
  sale_for uuid,
  moved_by uuid NOT NULL REFERENCES public.users(id),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX app_sales_owner_moves_record ON public.app_sales_owner_moves (record_id, at);
CREATE INDEX app_sales_owner_moves_client ON public.app_sales_owner_moves (client_id, at DESC);
CREATE UNIQUE INDEX app_sales_owner_moves_once ON public.app_sales_owner_moves (reference, kind, record_id);
ALTER TABLE public.app_sales_owner_moves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_sales_owner_moves FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- who it counts for
-- A deal's credit: 'requested', 'confirmed' or 'sold'.
CREATE OR REPLACE FUNCTION app_private.deal_credit(p_deal jsonb, p_what text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT coalesce(app_private.inventory_id(CASE p_what WHEN 'requested' THEN p_deal->'request_credit' WHEN 'confirmed' THEN p_deal->'reservation_credit'
    WHEN 'sold' THEN p_deal->'sale_credit' END), app_private.inventory_id(p_deal->'sales_rep'))
$$;

-- Who had this client or appointment at that moment? p_now_with: who has it today.
CREATE OR REPLACE FUNCTION app_private.held_by_at(p_record uuid, p_at timestamptz, p_now_with uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.who FROM (
    (SELECT m.from_user AS who, 0 AS n FROM public.app_sales_owner_moves m
      WHERE m.record_id = p_record AND m.kind IN ('client', 'appointment') AND m.at > p_at ORDER BY m.at, m.id LIMIT 1)
    UNION ALL SELECT p_now_with, 1) x ORDER BY x.n LIMIT 1
$$;
REVOKE ALL ON FUNCTION app_private.deal_credit(jsonb, text), app_private.held_by_at(uuid, timestamptz, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- The manager's board: the three reservation lines, and the three that followed today's owner.
SELECT pg_temp.fn_patch('app_private.board_events(uuid,timestamptz,timestamptz,timestamptz)',
  $p$SELECT 'new_lead'::text AS m, c.id AS rid, c.id AS cid, c.created_at AS t, o.owner AS who, NULL::text AS st$p$,
  $p$SELECT 'new_lead'::text AS m, c.id AS rid, c.id AS cid, c.created_at AS t, app_private.held_by_at(c.id, c.created_at, o.owner) AS who, NULL::text AS st$p$,
  $p$SELECT 'qualified', q.client_id, q.client_id, q.at, o.owner, q.stage$p$,
  $p$SELECT 'qualified', q.client_id, q.client_id, q.at, app_private.held_by_at(q.client_id, q.at, o.owner), q.stage$p$,
  $p$           app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')), coalesce(a.data->>'appointment_status', 'scheduled')$p$,
  $p$           app_private.held_by_at(a.id, x.t, app_private.as_uuid(app_private.sales_id(a.data->'sales_rep'))), coalesce(a.data->>'appointment_status', 'scheduled')$p$,
  $p$SELECT 'reservation_requested', r.id, app_private.inventory_id(r.data->'client_id'), r.created_at, app_private.inventory_id(r.data->'sales_rep'),$p$,
  $p$SELECT 'reservation_requested', r.id, app_private.inventory_id(r.data->'client_id'), r.created_at, app_private.deal_credit(r.data, 'requested'),$p$,
  $p$SELECT 'reservation', r.id, app_private.inventory_id(r.data->'client_id'), x.t, app_private.inventory_id(r.data->'sales_rep'),$p$,
  $p$SELECT 'reservation', r.id, app_private.inventory_id(r.data->'client_id'), x.t, app_private.deal_credit(r.data, 'confirmed'),$p$,
  $p$SELECT 'sale', r.id, app_private.inventory_id(r.data->'client_id'), x.t, app_private.inventory_id(r.data->'sales_rep'),$p$,
  $p$SELECT 'sale', r.id, app_private.inventory_id(r.data->'client_id'), x.t, app_private.deal_credit(r.data, 'sold'),$p$);

-- The home page's team table counts booked appointments too.
SELECT pg_temp.fn_patch((SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'app_home_period'),
  $p$SELECT coalesce(app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')), a.created_by_user_id), 'booked' FROM$p$,
  $p$SELECT coalesce(app_private.held_by_at(a.id, a.created_at, app_private.as_uuid(app_private.sales_id(a.data->'sales_rep'))), a.created_by_user_id), 'booked' FROM$p$);

-- Editing a draft builds its data again: the credit stays. An empty credit is written as null, not removed.
SELECT pg_temp.fn_patch('app_private.keep_server_keys()',
  $p$    keys := keys || ARRAY['maqsam_segments', 'transcription_text'];
  END IF;$p$,
  $p$    keys := keys || ARRAY['maqsam_segments', 'transcription_text'];
  END IF;
  -- Not for records_boot: the browser does see these three. Who a deal counts for (20261216120000) is written only by a
  -- move or a correction, and no edit of the deal may lose it.
  IF model_name = 'reservations' THEN
    keys := keys || ARRAY['request_credit', 'reservation_credit', 'sale_credit'];
  END IF;$p$);

-- ---------------------------------------------------------------- who answers on a person's own line
-- Whoever has the open first call. Then the client's own employee, whoever the line belongs to; only a client without one
-- goes by the line. On leave: their cover, or without one the person on duty (20261214220000). Null: the usual routing (a
-- shared line, or somebody who is gone).
CREATE OR REPLACE FUNCTION app_private.line_reply_holder(p_session text, p_client uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN k.keeper IS NULL THEN NULL
              WHEN app_private.line_available(app_private.line_call_holder(p_client), p_at) THEN app_private.line_call_holder(p_client)
              WHEN NOT app_private.sales_can_take(k.keeper) THEN NULL
              ELSE coalesce(app_private.line_stand_in(k.keeper, p_at),
                (SELECT r.assigned_user_id FROM app_private.response_route(app_private.workspace_of_kind('sales'), p_client, p_at) r WHERE app_private.line_available(r.assigned_user_id, p_at)),
                k.keeper) END
    FROM (SELECT (SELECT coalesce(app_private.lz_client_owner(p_client), l.owner_user_id) FROM public.app_whatsapp_connections l
                   WHERE l.session_name = p_session AND l.owner_user_id IS NOT NULL) AS keeper) k
$$;
-- What the assistant hands over on that line, when its settings name nobody: the same person. On leave: their cover, or the
-- person on duty. Null: the usual routing (a shared line, somebody who is gone, or nobody on duty).
CREATE OR REPLACE FUNCTION app_private.line_handover_person(p_session text, p_client uuid, p_at timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.sales_can_take(k.keeper) THEN
      coalesce(app_private.line_stand_in(k.keeper, p_at), (SELECT r.assigned_user_id FROM app_private.response_route(app_private.workspace_of_kind('sales'), p_client, p_at) r)) END
    FROM (SELECT (SELECT coalesce(app_private.lz_client_owner(p_client), l.owner_user_id) FROM public.app_whatsapp_connections l
                   WHERE l.session_name = p_session AND l.owner_user_id IS NOT NULL) AS keeper) k
$$;
-- Off shift, their deadline counts from their own next shift, as it does for the line's owner.
SELECT pg_temp.fn_patch('app_private.line_response_due(uuid,text,uuid,timestamptz)',
  $p$CASE WHEN p_company LIKE 'waha:%' THEN app_private.line_customer_owner(substr(p_company, 6)) END;$p$,
  $p$CASE WHEN p_company LIKE 'waha:%' AND app_private.wa_line_owned(p_company) THEN coalesce(app_private.lz_client_owner(p_client), app_private.line_customer_owner(substr(p_company, 6))) END;$p$);

-- ---------------------------------------------------------------- who may, and what would move
CREATE OR REPLACE FUNCTION app_private.owner_move_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor();
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() OR NOT app_private.has('sales', 'clients.reassign') THEN
    RAISE EXCEPTION 'permission_required: clients.reassign' USING ERRCODE = '42501'; END IF;
  RETURN me;
END $$;

-- An active Sales employee who may hold planned follow-ups: the same people as «عميل جديد» offers.
CREATE OR REPLACE FUNCTION app_private.owner_move_can_take(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.sales_can_take(p_user)
    AND app_private.sales_routable(p_user, app_private.sales_task_type_id(app_private.workspace_of_kind('sales'), 'followup')), false)
$$;

-- What a move of this client touches at this moment. The summary shows it and the move uses it, so they can't disagree.
CREATE OR REPLACE FUNCTION app_private.owner_move_scan(p_client uuid, p_to uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c jsonb; had uuid; ws uuid := app_private.workspace_of_kind('sales');
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); am uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  v_tasks jsonb; v_appts jsonb; v_runs jsonb; v_outbox jsonb; v_replies jsonb; v_deals jsonb; v_line jsonb;
BEGIN
  SELECT r.data INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients' WHERE r.id = p_client;
  IF c IS NULL THEN RETURN NULL; END IF;
  had := app_private.lz_uuid(app_private.sales_id(c->'client_owner'));

  -- Open tasks the old employee has, and those somebody does in their place while they are away. A task another person has
  -- by the duty rule is that person's.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'due', x.due, 'late', coalesce(x.due < p_at, false),
      'first_call', coalesce(t.data->>'sales_event_key' = 'initial:' || p_client::text, false)) ORDER BY x.due, t.id), '[]') INTO v_tasks
    FROM public.records t, LATERAL (SELECT app_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due) x
   WHERE t.model_id = fm AND app_private.sales_id(t.data->'client_id') = p_client::text
     AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     AND (app_private.lz_uuid(app_private.sales_id(t.data->'sales_rep')) IS NOT DISTINCT FROM had OR app_private.lz_uuid(t.data->>'covering_for') = had);

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', x.due) ORDER BY x.due, a.id), '[]') INTO v_appts
    FROM public.records a, LATERAL (SELECT app_private.ts_or(a.data->>'appointment_date', NULL) AS due) x
   WHERE a.model_id = am AND app_private.sales_id(a.data->'client_id') = p_client::text
     AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
     AND x.due >= p_at AND app_private.lz_uuid(app_private.sales_id(a.data->'sales_rep')) IS NOT DISTINCT FROM had;

  SELECT coalesce(jsonb_agg(s.id ORDER BY s.id), '[]') INTO v_runs FROM public.app_sales_sequence_runs s
   WHERE s.client_id = p_client AND s.status = 'active' AND s.owner_user_id IS DISTINCT FROM p_to;
  SELECT coalesce(jsonb_agg(o.id ORDER BY o.id), '[]') INTO v_outbox FROM public.app_customer_outbox o
   WHERE o.client_id = p_client AND o.status IN ('held_capability_off', 'queued') AND app_private.lz_uuid(app_private.sales_id(o.payload->'owner')) = had;

  -- A reply on somebody's own line goes to the new employee. On a shared line the duty rule gives it out: it goes to them
  -- only if they may hold it now, or the clock would take it back within a minute.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'due', o.due_at,
      'moves', app_private.wa_line_owned(o.company_number) OR app_private.response_eligible(ws, p_to, o.coverage, p_at)) ORDER BY o.id), '[]') INTO v_replies
    FROM public.app_response_obligations o WHERE o.client_id = p_client AND o.status IN ('open', 'late_open') AND o.assigned_user_id = had;

  -- 'open': the manager chooses who the sale counts for. 'rest': a closed deal with something left to do; nothing to choose.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.k, 'status', d.data->>'reservation_status', 'unit_id', app_private.inventory_id(d.data->'unit_id'),
      'unit_number', u.data->>'unit_number', 'project_name', p.data->>'project_name', 'employee', app_private.inventory_id(d.data->'sales_rep'),
      'sale_for', app_private.deal_credit(d.data, 'sold')) ORDER BY d.k, d.created_at, d.id), '[]') INTO v_deals
    FROM (SELECT r.id, r.data, r.created_at, CASE
            WHEN r.data->>'reservation_status' IN ('draft', 'confirmed') THEN 'open'
            WHEN r.data->>'reservation_status' = 'sold' AND nullif(r.data->>'handover_completed_at', '') IS NULL THEN 'rest'
            WHEN r.data->>'reservation_status' IN ('cancelled', 'expired') AND EXISTS (SELECT 1 FROM app_private.deal_money_rows(r.id) m WHERE NOT m.settled) THEN 'rest' END AS k
            FROM public.records r WHERE r.model_id = rm AND app_private.sales_id(r.data->'client_id') = p_client::text) d
    LEFT JOIN public.records u ON u.id = app_private.inventory_id(d.data->'unit_id')
    LEFT JOIN public.records p ON p.id = app_private.inventory_id(coalesce(d.data->'project_master_id', d.data->'project_id'))
   WHERE d.k IS NOT NULL;

  -- The WhatsApp line this client writes to, when it is the old employee's own number.
  SELECT jsonb_build_object('label_ar', l.label_ar, 'label_en', l.label_en) INTO v_line
    FROM public.app_whatsapp_connections l
   WHERE l.owner_user_id = had AND (l.session_name = c->>'creation_line'
      OR 'waha:' || l.session_name = (SELECT x.company_number FROM public.app_contacts x WHERE x.client_id = p_client AND x.channel = 'whatsapp' ORDER BY x.arrived_at DESC LIMIT 1))
   ORDER BY l.session_name LIMIT 1;

  RETURN jsonb_build_object('client_id', p_client, 'client_name', coalesce(nullif(c->>'client_name', ''), c->>'phone_number'), 'from', had,
    'retired', coalesce(c->>'is_retired', 'false') = 'true',
    'tasks', v_tasks, 'appointments', v_appts, 'series', v_runs, 'messages', v_outbox, 'replies', v_replies, 'deals', v_deals, 'old_line', v_line,
    -- What the manager decided on: the client's employee, and the deals. A task finished meanwhile simply isn't moved.
    'stamp', md5(jsonb_build_array(had, v_deals, coalesce(c->>'is_retired', 'false'))::text));
END $$;

-- Sharing clients out: by project first, then by today's load, as a new client is (sales_allocate_pick_data), counting what
-- this same list already gave each person. Nobody who is on leave now, and never the employee the client leaves.
CREATE OR REPLACE FUNCTION app_private.owner_move_share(p_clients uuid[], p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); tt uuid; today date; fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
  team jsonb; given jsonb := '{}'; shared jsonb := '{}'; cid uuid; c jsonb; project text; picked text; n int;
BEGIN
  tt := app_private.sales_task_type_id(ws, 'followup'); today := (p_at AT TIME ZONE app_private.ws_tz(ws))::date;
  SELECT coalesce(jsonb_object_agg(m.user_id, jsonb_build_object('projects', to_jsonb(coalesce(a.project_ids, '{}'::uuid[])), 'limit', coalesce(app_private.ws_capacity(ws, m.user_id, tt), 100000),
      'load', (SELECT count(*) FROM public.app_sales_allocations l JOIN public.records x ON x.id = l.task_id WHERE l.agent_id = m.user_id AND l.working_day = today
        AND ((app_private.sales_config()->>'cancelled_tasks_count')::boolean OR coalesce(x.data->>'followup_status', 'open') <> 'cancelled')))), '{}') INTO team
    FROM public.app_workspace_members m LEFT JOIN public.app_sales_agents a ON a.user_id = m.user_id
   WHERE m.workspace_id = ws AND m.status = 'active' AND coalesce(a.available, true) AND app_private.owner_move_can_take(m.user_id) AND app_private.line_available(m.user_id, p_at);
  FOREACH cid IN ARRAY p_clients LOOP
    SELECT r.data INTO c FROM public.records r WHERE r.id = cid;
    project := nullif(c->>'main_project_id', '');
    SELECT count(*) INTO n FROM public.records t WHERE t.model_id = fm AND app_private.sales_id(t.data->'client_id') = cid::text
      AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled');
    picked := (SELECT x.k FROM (
        SELECT e.key AS k, (e.value->>'load')::int + coalesce((given->>e.key)::int, 0) AS load, (e.value->>'limit')::int AS most,
               coalesce(e.value->'projects' ? project, false) AS mine FROM jsonb_each(team) e
         WHERE e.key IS DISTINCT FROM app_private.sales_id(c->'client_owner')) x
     ORDER BY CASE WHEN x.load >= x.most THEN 3 WHEN x.mine THEN 1 ELSE 2 END, x.load, x.k LIMIT 1);
    IF picked IS NOT NULL THEN
      shared := shared || jsonb_build_object(cid, picked);
      given := given || jsonb_build_object(picked, coalesce((given->>picked)::int, 0) + greatest(n, 1));
    END IF;
  END LOOP;
  RETURN shared;
END $$;

-- The employees a client can go to, with what they have open now.
CREATE OR REPLACE FUNCTION public.app_sales_owner_move_people() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
BEGIN
  PERFORM app_private.owner_move_actor();
  RETURN (WITH load AS (SELECT app_private.sales_id(t.data->'sales_rep') AS who, count(*) AS n FROM public.records t
      WHERE t.model_id = fm AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled') GROUP BY 1)
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'name_ar', coalesce(nullif(u.name_ar, ''), u.name_en), 'name_en', coalesce(nullif(u.name_en, ''), u.name_ar),
        'open_tasks', coalesce(load.n, 0),
        'away_until', (SELECT max(a.ends_at) FROM public.app_member_absences a WHERE a.workspace_id = ws AND a.user_id = u.id AND a.starts_at <= now() AND now() < a.ends_at))
        ORDER BY u.name_en, u.id), '[]'::jsonb)
      FROM public.users u JOIN public.app_workspace_members m ON m.user_id = u.id AND m.workspace_id = ws AND m.status = 'active' LEFT JOIN load ON load.who = u.id::text
     WHERE app_private.owner_move_can_take(u.id));
END $$;

-- One employee's clients, to choose which ones move. The employee may already be gone.
CREATE OR REPLACE FUNCTION public.app_sales_owner_clients(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cm uuid := (SELECT id FROM public.models WHERE name = 'clients'); cat jsonb := (SELECT p.catalog FROM public.app_sales_policy p WHERE p.id);
BEGIN
  PERFORM app_private.owner_move_actor();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', coalesce(nullif(r.data->>'client_name', ''), r.data->>'phone_number'), 'stage', r.data->>'client_stage',
      'retired', coalesce(r.data->>'is_retired', 'false') = 'true', 'closed', coalesce(app_private.sales_closed_stage(cat, r.data->>'client_stage'), false)) ORDER BY r.data->>'client_name', r.id), '[]'::jsonb)
    FROM public.records r WHERE r.model_id = cm AND app_private.sales_id(r.data->'client_owner') = p_user::text AND app_private.sales_client_access(r.id));
END $$;

-- What would move, for one client or many. Writes nothing. p_to null: share them out across the team.
CREATE OR REPLACE FUNCTION public.app_sales_owner_move_summary(p_clients uuid[], p_to uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_now timestamptz := now(); tz text := app_private.ws_tz(app_private.workspace_of_kind('sales')); today date; fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
  shared jsonb; cid uuid; target uuid; s jsonb; list jsonb := '[]'; people uuid[]; load jsonb;
BEGIN
  PERFORM app_private.owner_move_actor();
  today := (v_now AT TIME ZONE tz)::date;
  IF coalesce(cardinality(p_clients), 0) = 0 THEN RAISE EXCEPTION 'choose_clients: Choose the clients to move' USING ERRCODE = 'WS422'; END IF;
  IF cardinality(p_clients) > 500 THEN RAISE EXCEPTION 'too_many: Move at most 500 clients at once' USING ERRCODE = 'WS422'; END IF;
  IF p_to IS NOT NULL AND NOT app_private.owner_move_can_take(p_to) THEN RAISE EXCEPTION 'owner_unavailable: Choose an active sales employee' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_clients) x WHERE NOT coalesce(app_private.sales_client_access(x), false)) THEN RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
  IF p_to IS NULL THEN shared := app_private.owner_move_share(p_clients, v_now); END IF;
  FOREACH cid IN ARRAY p_clients LOOP
    target := coalesce(p_to, app_private.lz_uuid(shared->>cid::text));
    s := app_private.owner_move_scan(cid, target, v_now);
    IF s IS NULL THEN RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
    list := list || jsonb_build_array(s || jsonb_build_object('to', target));
  END LOOP;

  SELECT array_agg(DISTINCT app_private.lz_uuid(z.who)) INTO people FROM (
    SELECT r->>'from' AS who FROM jsonb_array_elements(list) r UNION SELECT r->>'to' FROM jsonb_array_elements(list) r
    UNION SELECT d->>'employee' FROM jsonb_array_elements(list) r, jsonb_array_elements(r->'deals') d
    UNION SELECT d->>'sale_for' FROM jsonb_array_elements(list) r, jsonb_array_elements(r->'deals') d) z WHERE z.who IS NOT NULL;

  -- Open tasks each receiver has and gets, by day; what is late counts today.
  WITH got AS (SELECT r->>'to' AS who, greatest(coalesce(((t->>'due')::timestamptz AT TIME ZONE tz)::date, today), today) AS day, 0 AS has, 1 AS gets
      FROM jsonb_array_elements(list) r, jsonb_array_elements(r->'tasks') t WHERE r->>'to' IS NOT NULL),
    has AS (SELECT app_private.sales_id(t.data->'sales_rep') AS who, greatest(coalesce((app_private.ts_or(t.data->>'scheduled_datetime', NULL) AT TIME ZONE tz)::date, today), today) AS day, 1 AS has, 0 AS gets
      FROM public.records t WHERE t.model_id = fm AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
        AND app_private.sales_id(t.data->'sales_rep') IN (SELECT r->>'to' FROM jsonb_array_elements(list) r)),
    days AS (SELECT z.who, z.day, sum(z.has) AS has, sum(z.gets) AS gets FROM (SELECT * FROM got UNION ALL SELECT * FROM has) z GROUP BY 1, 2)
  SELECT coalesce(jsonb_object_agg(y.who, y.per), '{}') INTO load
    FROM (SELECT d.who, jsonb_agg(jsonb_build_object('day', d.day, 'has', d.has, 'gets', d.gets) ORDER BY d.day) AS per FROM days d GROUP BY d.who) y;

  RETURN jsonb_build_object('at', v_now, 'clients', list, 'load', load,
    'people', (SELECT coalesce(jsonb_object_agg(u.id, jsonb_build_object('name_ar', coalesce(nullif(u.name_ar, ''), u.name_en), 'name_en', coalesce(nullif(u.name_en, ''), u.name_ar))), '{}')
      FROM public.users u WHERE u.id = ANY (people)));
END $$;

-- ---------------------------------------------------------------- the move
-- p_moves: [{client_id, to, stamp, deals: [{id, sale_for}]}], as the summary showed them. p_reference: one press is one move.
CREATE OR REPLACE FUNCTION app_private.owner_move_run(p_moves jsonb, p_reference uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.owner_move_actor(); ws uuid := app_private.workspace_of_kind('sales'); v_now timestamptz; rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  mv jsonb; cid uuid; had uuid; target uuid; s jsonb; d jsonb; pick jsonb; t record; deal public.records; had_deal uuid; sale uuid; sale_was uuid; credit jsonb;
  taker uuid; reply_to uuid; ids uuid[]; locked uuid[]; moved_replies int; totals jsonb; who record; client_label text;
  changed constant text := 'client_changed: This client changed, look again';
BEGIN
  IF p_reference IS NULL THEN RAISE EXCEPTION 'reference is required'; END IF;
  IF jsonb_typeof(p_moves) IS DISTINCT FROM 'array' OR jsonb_array_length(p_moves) = 0 THEN RAISE EXCEPTION 'choose_clients: Choose the clients to move' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_array_length(p_moves) > 500 THEN RAISE EXCEPTION 'too_many: Move at most 500 clients at once' USING ERRCODE = 'WS422'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-owner-move:' || p_reference::text, 0));
  IF EXISTS (SELECT 1 FROM public.app_sales_owner_moves m WHERE m.reference = p_reference) THEN
    IF EXISTS (SELECT 1 FROM public.app_sales_owner_moves m WHERE m.reference = p_reference AND m.moved_by <> me) THEN RAISE EXCEPTION 'This reference is used'; END IF;
    RETURN jsonb_build_object('again', true, 'clients', (SELECT count(*) FROM public.app_sales_owner_moves m WHERE m.reference = p_reference AND m.kind = 'client'));
  END IF;
  SELECT array_agg(app_private.lz_uuid(x->>'client_id')) INTO ids FROM jsonb_array_elements(p_moves) x;
  IF array_position(ids, NULL) IS NOT NULL OR cardinality(ids) <> (SELECT count(DISTINCT i) FROM unnest(ids) i) THEN RAISE EXCEPTION 'Name each client once'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT coalesce(app_private.sales_client_access(x), false)) THEN RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;

  -- The order every deal step keeps: the units, then the reservations, and only then the sales lock.
  PERFORM 1 FROM public.records u WHERE u.id IN (SELECT app_private.inventory_id(r.data->'unit_id') FROM public.records r
    WHERE r.model_id = rm AND app_private.sales_id(r.data->'client_id') = ANY (ids::text[])) ORDER BY u.id FOR UPDATE;
  SELECT coalesce(array_agg(l.id), '{}') INTO locked FROM (SELECT r.id FROM public.records r
    WHERE r.model_id = rm AND app_private.sales_id(r.data->'client_id') = ANY (ids::text[]) ORDER BY r.id FOR UPDATE) l;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  -- A deal made while this waited has no lock yet: look again.
  IF EXISTS (SELECT 1 FROM public.records r WHERE r.model_id = rm AND app_private.sales_id(r.data->'client_id') = ANY (ids::text[]) AND NOT r.id = ANY (locked)) THEN
    RAISE EXCEPTION '%', changed USING ERRCODE = 'WS409'; END IF;
  -- Somebody saving the client, a task, an appointment or a reply this second holds it and now waits for the lock above.
  -- This does not wait for them: their save goes through, and the manager looks again.
  BEGIN
    PERFORM 1 FROM public.records c WHERE c.id = ANY (ids) ORDER BY c.id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.records x WHERE x.model_id IN (SELECT m.id FROM public.models m WHERE m.name IN ('followups', 'appointments', 'financing', 'ownership_transfer'))
      AND app_private.sales_id(x.data->'client_id') = ANY (ids::text[]) ORDER BY x.id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.app_response_obligations o WHERE o.client_id = ANY (ids) AND o.status IN ('open', 'late_open') ORDER BY o.id FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION '%', changed USING ERRCODE = 'WS409'; END;
  v_now := clock_timestamp();

  FOR mv IN SELECT x FROM jsonb_array_elements(p_moves) x ORDER BY x->>'client_id' LOOP
    cid := app_private.lz_uuid(mv->>'client_id'); target := app_private.lz_uuid(mv->>'to');
    IF NOT app_private.owner_move_can_take(target) THEN RAISE EXCEPTION 'owner_unavailable: Choose an active sales employee' USING ERRCODE = 'WS422'; END IF;
    s := app_private.owner_move_scan(cid, target, v_now);
    had := app_private.lz_uuid(s->>'from');
    IF s IS NULL OR s->>'stamp' IS DISTINCT FROM mv->>'stamp' THEN RAISE EXCEPTION '%', changed USING ERRCODE = 'WS409'; END IF;
    IF target IS NOT DISTINCT FROM had THEN RAISE EXCEPTION 'same_owner: This client is already with this employee' USING ERRCODE = 'WS422'; END IF;

    UPDATE public.records SET data = data || jsonb_build_object('client_owner', target, 'ownership_project_id', data->'main_project_id', 'routing_project_changed', false), updated_at = now() WHERE id = cid;

    -- Tasks keep their time: the client may have been promised it. On leave then: the cover does it, as for any task.
    PERFORM set_config('alk.sales_reassigning', 'true', true);
    FOR t IN SELECT (x->>'id')::uuid AS id, greatest((x->>'due')::timestamptz, v_now) AS due FROM jsonb_array_elements(s->'tasks') x LOOP
      taker := (SELECT a.cover_user_id FROM public.app_member_absences a WHERE a.workspace_id = ws AND a.user_id = target AND a.starts_at <= t.due AND t.due < a.ends_at
         AND app_private.sales_can_take(a.cover_user_id) ORDER BY a.starts_at DESC LIMIT 1);
      UPDATE public.records r SET data = r.data || jsonb_build_object('sales_rep', coalesce(taker, target), 'routing_reason', 'owner_moved', 'coverage', taker IS NOT NULL,
          'covering_for', CASE WHEN taker IS NOT NULL THEN target END, 'moved_from_rep', r.data->'sales_rep', 'owner_moved_at', v_now)
          || CASE WHEN r.data ? 'service_duty_holder' THEN jsonb_build_object('service_duty_holder', coalesce(taker, target)) ELSE '{}'::jsonb END, updated_at = now() WHERE r.id = t.id;
      UPDATE public.app_sales_allocations SET agent_id = coalesce(taker, target), reason = 'owner_moved' WHERE task_id = t.id;
    END LOOP;
    PERFORM set_config('alk.sales_reassigning', '', true);

    FOR t IN SELECT (x->>'id')::uuid AS id FROM jsonb_array_elements(s->'appointments') x LOOP
      UPDATE public.records SET data = data || jsonb_build_object('sales_rep', target), updated_at = now() WHERE id = t.id;
      INSERT INTO public.app_sales_owner_moves(at, reference, kind, client_id, record_id, from_user, to_user, moved_by) VALUES (v_now, p_reference, 'appointment', cid, t.id, had, target, me);
    END LOOP;

    -- A cancelled one is not moved. A corrected outcome (20261216100000) may bring it back for the new employee: the booking
    -- itself still counts for whoever made it.
    INSERT INTO public.app_sales_owner_moves(at, reference, kind, client_id, record_id, from_user, to_user, moved_by, detail)
    SELECT v_now, p_reference, 'appointment', cid, a.id, had, had, me, '{"stays": true}'::jsonb FROM public.records a JOIN public.models m ON m.id = a.model_id AND m.name = 'appointments'
     WHERE app_private.sales_id(a.data->'client_id') = cid::text AND a.data->>'appointment_status' = 'cancelled' AND app_private.lz_uuid(app_private.sales_id(a.data->'sales_rep')) = had;

    UPDATE public.app_sales_sequence_runs SET owner_user_id = target WHERE id::text IN (SELECT jsonb_array_elements_text(s->'series'));
    UPDATE public.app_customer_outbox SET payload = payload || jsonb_build_object('owner', target) WHERE id::text IN (SELECT jsonb_array_elements_text(s->'messages'));

    -- Replies: on a person's own line to whoever answers there now; the first call's reply goes with the call.
    moved_replies := 0;
    FOR t IN SELECT o.id, o.status, o.company_number, o.assigned_user_id FROM jsonb_array_elements(s->'replies') x JOIN public.app_response_obligations o ON o.id::text = x->>'id' WHERE (x->>'moves')::boolean LOOP
      reply_to := CASE WHEN app_private.wa_line_owned(t.company_number) THEN coalesce(app_private.line_reply_holder(substr(t.company_number, 6), cid, v_now), target) ELSE target END;
      UPDATE public.app_response_obligations SET assigned_user_id = reply_to, backup_user_id = NULL, updated_at = now(),
        events = events || jsonb_build_array(jsonb_build_object('at', v_now, 'event', 'reassigned', 'rule', 'owner_moved', 'user', reply_to, 'previous', t.assigned_user_id, 'by', me)) WHERE id = t.id;
      moved_replies := moved_replies + 1;
      IF t.status = 'open' THEN PERFORM app_private.duty_notify_obligation(ws, t.id, reply_to, v_now); END IF;
    END LOOP;

    -- Deals. The stamp says these are the ones the manager saw; a choice for any other is refused.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(mv->'deals', '[]')) x
        WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s->'deals') y WHERE y->>'id' = x->>'id' AND y->>'kind' = 'open')) THEN RAISE EXCEPTION '%', changed USING ERRCODE = 'WS409'; END IF;
    FOR d IN SELECT x FROM jsonb_array_elements(s->'deals') x LOOP
      SELECT * INTO deal FROM public.records r WHERE r.id = (d->>'id')::uuid;
      had_deal := app_private.inventory_id(deal.data->'sales_rep'); sale_was := app_private.deal_credit(deal.data, 'sold');
      -- What already happened keeps its name; written once, so a later move finds it there.
      credit := jsonb_build_object('request_credit', app_private.deal_credit(deal.data, 'requested'));
      IF nullif(deal.data->>'confirmed_at', '') IS NOT NULL THEN credit := credit || jsonb_build_object('reservation_credit', app_private.deal_credit(deal.data, 'confirmed')); END IF;
      IF d->>'status' NOT IN ('draft', 'confirmed', 'sold') THEN
        -- A cancelled deal goes along for its money only: there is no sale to count for anybody.
        sale := NULL; sale_was := NULL;
      ELSIF d->>'kind' = 'rest' THEN
        sale := sale_was;
        credit := credit || jsonb_build_object('sale_credit', sale);
      ELSE
        pick := (SELECT x FROM jsonb_array_elements(coalesce(mv->'deals', '[]')) x WHERE x->>'id' = d->>'id' LIMIT 1);
        sale := coalesce(app_private.lz_uuid(pick->>'sale_for'), target);
        IF sale <> target AND sale IS DISTINCT FROM had_deal AND sale IS DISTINCT FROM had AND sale IS DISTINCT FROM sale_was THEN
          RAISE EXCEPTION 'credit_person: The sale counts for the new employee or the one before' USING ERRCODE = 'WS422'; END IF;
        -- Empty means the deal's employee. The last move decides, so an older choice never stays by accident.
        credit := credit || jsonb_build_object('sale_credit', CASE WHEN sale <> target THEN sale END);
      END IF;
      PERFORM set_config('app.inventory_action', 'on', true);
      UPDATE public.records SET data = data || credit || jsonb_build_object('sales_rep', target), updated_at = now() WHERE id = deal.id;
      PERFORM set_config('app.inventory_action', 'off', true);
      -- Its unfinished financing and transfer name the same employee as the deal.
      IF d->>'status' IN ('draft', 'confirmed', 'sold') THEN
        UPDATE public.records r SET data = r.data || jsonb_build_object('sales_rep', target), updated_at = now() FROM public.models m
         WHERE m.id = r.model_id AND m.name IN ('financing', 'ownership_transfer') AND r.data->>'reservation_id' = deal.id::text
           AND coalesce(r.data->>'financing_status', r.data->>'transfer_status', '') <> 'completed';
      END IF;
      INSERT INTO public.app_sales_owner_moves(at, reference, kind, client_id, record_id, from_user, to_user, sale_for, moved_by, detail)
      VALUES (v_now, p_reference, 'deal', cid, deal.id, had_deal, target, sale, me, jsonb_build_object('status', d->>'status', 'kind', d->>'kind', 'sale_before', sale_was));
    END LOOP;

    INSERT INTO public.app_sales_owner_moves(at, reference, kind, client_id, record_id, from_user, to_user, moved_by, detail)
    VALUES (v_now, p_reference, 'client', cid, cid, had, target, me, jsonb_build_object('tasks', jsonb_array_length(s->'tasks'), 'appointments', jsonb_array_length(s->'appointments'),
      'series', jsonb_array_length(s->'series'), 'messages', jsonb_array_length(s->'messages'), 'replies', moved_replies, 'deals', jsonb_array_length(s->'deals')));
  END LOOP;

  -- One notice for each person who got clients.
  FOR who IN SELECT m.to_user AS id, count(*) AS n, (array_agg(m.client_id ORDER BY m.id))[1] AS one, sum((m.detail->>'tasks')::int) AS tasks
      FROM public.app_sales_owner_moves m WHERE m.reference = p_reference AND m.kind = 'client' AND m.to_user <> me GROUP BY m.to_user LOOP
    client_label := (SELECT coalesce(nullif(r.data->>'client_name', ''), r.data->>'phone_number') FROM public.records r WHERE r.id = who.one);
    PERFORM app_private.lz_notify(who.id, 'clients_moved',
      CASE WHEN who.n = 1 THEN 'A client was moved to you: ' || client_label ELSE who.n || ' clients were moved to you' END,
      CASE WHEN who.n = 1 THEN 'نُقل إليك العميل ' || client_label WHEN who.n = 2 THEN 'نُقل إليك عميلان' WHEN who.n <= 10 THEN 'نُقل إليك ' || who.n || ' عملاء' ELSE 'نُقل إليك ' || who.n || ' عميلاً' END,
      'Open tasks: ' || who.tasks, 'المهام المفتوحة: ' || who.tasks,
      CASE WHEN who.n = 1 THEN '/model/clients/' || who.one ELSE '/sales-workspace/work-queue' END, 'clients_moved:' || p_reference || ':' || who.id, v_now);
  END LOOP;

  SELECT jsonb_build_object('again', false, 'clients', count(*), 'tasks', sum((m.detail->>'tasks')::int), 'appointments', sum((m.detail->>'appointments')::int),
      'replies', sum((m.detail->>'replies')::int), 'deals', sum((m.detail->>'deals')::int))
    INTO totals FROM public.app_sales_owner_moves m WHERE m.reference = p_reference AND m.kind = 'client';
  RETURN totals;
END $$;

-- A background job that holds one of these rows and waits for the sales lock: the database ends one of the two. Then
-- nothing moved, and the manager is asked to look again, as for any other change.
CREATE OR REPLACE FUNCTION public.app_sales_owner_move(p_moves jsonb, p_reference uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.owner_move_run(p_moves, p_reference);
EXCEPTION WHEN deadlock_detected OR lock_not_available THEN
  RAISE EXCEPTION 'client_changed: This client changed, look again' USING ERRCODE = 'WS409';
END $$;

-- An employee's own new reservation is allowed for their own client. That was asked before this lock: while it waited, the
-- client may have moved, and the new deal would stay with somebody who can't work on it.
SELECT pg_temp.fn_patch('app_private.sales_guard()',
  $p$ PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction',0));
 IF n='clients' THEN$p$,
  $p$ PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction',0));
 IF n='reservations' AND TG_OP='INSERT' AND app_private.sales_actor() IS NOT NULL AND app_private.inventory_id(NEW.data->'sales_rep')=app_private.sales_actor()
   AND NOT (app_private.is_foundation_administrator() OR app_private.has('sales','reservations.manage') OR app_private.has('inventory','projects.edit'))
   AND NOT app_private.inventory_own_client(app_private.inventory_id(NEW.data->'client_id')) THEN
   RAISE EXCEPTION 'client_changed: This client changed, look again' USING ERRCODE='WS409'; END IF;
 IF n='clients' THEN$p$);

-- ---------------------------------------------------------------- correcting who the sale counts for
-- Until the deal is sold, by the same people. Only somebody who has or had the deal. p_expected: who it counted for on the
-- screen.
CREATE OR REPLACE FUNCTION public.app_sales_deal_credit_save(p_deal uuid, p_person uuid, p_expected uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.owner_move_actor(); rm uuid := (SELECT id FROM public.models WHERE name = 'reservations'); deal public.records; cid uuid; rep uuid; now_for uuid;
BEGIN
  PERFORM 1 FROM public.records u WHERE u.id = (SELECT app_private.inventory_id(r.data->'unit_id') FROM public.records r WHERE r.id = p_deal AND r.model_id = rm) FOR UPDATE;
  SELECT * INTO deal FROM public.records r WHERE r.id = p_deal AND r.model_id = rm FOR UPDATE;
  cid := app_private.inventory_id(deal.data->'client_id');
  IF deal.id IS NULL OR NOT coalesce(app_private.sales_client_access(cid), false) THEN RAISE EXCEPTION 'Deal not found' USING ERRCODE = '42501'; END IF;
  IF coalesce(deal.data->>'reservation_status', '') NOT IN ('draft', 'confirmed') THEN RAISE EXCEPTION 'deal_closed: The credit is fixed once the deal is sold or closed' USING ERRCODE = 'WS409'; END IF;
  rep := app_private.inventory_id(deal.data->'sales_rep'); now_for := app_private.deal_credit(deal.data, 'sold');
  IF now_for IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'client_changed: This client changed, look again' USING ERRCODE = 'WS409'; END IF;
  IF p_person IS NULL OR (p_person IS DISTINCT FROM rep AND NOT EXISTS (SELECT 1 FROM public.app_sales_owner_moves m WHERE m.record_id = p_deal AND m.kind = 'deal' AND p_person IN (m.from_user, m.to_user))) THEN
    RAISE EXCEPTION 'credit_person: Choose an employee who has or had this deal' USING ERRCODE = 'WS422'; END IF;
  IF p_person = now_for THEN RETURN jsonb_build_object('sale_for', now_for, 'changed', false); END IF;
  PERFORM set_config('app.inventory_action', 'on', true);
  UPDATE public.records SET data = data || jsonb_build_object('sale_credit', CASE WHEN p_person IS DISTINCT FROM rep THEN p_person END), updated_at = now() WHERE id = p_deal;
  PERFORM set_config('app.inventory_action', 'off', true);
  INSERT INTO public.app_sales_owner_moves(reference, kind, client_id, record_id, from_user, to_user, sale_for, moved_by, detail)
  VALUES (gen_random_uuid(), 'credit', cid, p_deal, rep, rep, p_person, me, jsonb_build_object('sale_before', now_for));
  RETURN jsonb_build_object('sale_for', p_person, 'changed', true);
END $$;

REVOKE ALL ON FUNCTION app_private.owner_move_actor(), app_private.owner_move_can_take(uuid), app_private.owner_move_scan(uuid, uuid, timestamptz), app_private.owner_move_run(jsonb, uuid),
  app_private.owner_move_share(uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_sales_owner_move_people(), public.app_sales_owner_clients(uuid), public.app_sales_owner_move_summary(uuid[], uuid),
  public.app_sales_owner_move(jsonb, uuid), public.app_sales_deal_credit_save(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_sales_owner_move_people(), public.app_sales_owner_clients(uuid), public.app_sales_owner_move_summary(uuid[], uuid),
  public.app_sales_owner_move(jsonb, uuid), public.app_sales_deal_credit_save(uuid, uuid, uuid) TO authenticated;
COMMIT;
