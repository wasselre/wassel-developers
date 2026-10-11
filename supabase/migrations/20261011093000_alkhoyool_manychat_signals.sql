-- ManyChat → Alkhoyool app (owner decisions, 2026-10-11; docs/manychat-signals.md).
--
-- The ManyChat mirror already copies every tag added and field set, with its
-- time. This migration turns those events into what the app needs:
--   A. ManyChat signals: a mapping from a ManyChat tag ID (or field ID and
--      value) to a meaning, a project and an interest level, edited in
--      Settings → Workspaces → Sales → ManyChat. Mapped by ID, never by name
--      (several names are misleading).
--   B. Project interest per client and project: the highest level reached
--      (1 viewed, 2 location, 3 registered interest, 4 visit request, 5 sales
--      request), first/last time, model, campaign, number of sales requests.
--   C. Sales requests: a time-stamped request opens a "sales_request" task
--      for the duty holder (owner first), due by the official WhatsApp rule,
--      and records the first reply by a person (ManyChat message, a call tap
--      on the task, or an outbound call) and who replied.
--   D. ManyChat users ↔ members: each member's ManyChat email
--      (alk_member_profiles.manychat_email) matched to the ManyChat team list
--      (alkhoyool_manychat_agents); replies are credited to that member.
--   E. Maintenance: a maintenance tag moves a new number's sales first call
--      to a customer-service maintenance task.
--   F. Registration form: the name replaces an automatic client name; a
--      different phone is kept as "Other phone", or listed as a possible
--      duplicate when it belongs to another client.
--   G. Rule 1's "asks for a salesperson" signal can be "any mapped sales
--      request" (kind 'mapped'); the seed switches an unconfigured signal to it.
--
-- Signals, interest, agents and the registration form are client enrichment
-- and run whenever the mirror receives events. Tasks (sales requests,
-- maintenance) and reply clocks run only while Level Zero capture is on.
-- Nothing is sent to customers; replying stays in ManyChat.
BEGIN;

-- ================================================================ A. tables
CREATE TABLE public.alk_manychat_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('tag','field')),
  source_id text NOT NULL CHECK (source_id ~ '^[0-9]{1,20}$'),
  -- Fields only: '' = any non-empty value, else the exact value (case-insensitive).
  field_value text NOT NULL DEFAULT '' CHECK (char_length(field_value) <= 120),
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 200),
  meaning text NOT NULL CHECK (meaning IN ('project_view','location','register_interest','visit_request','sales_request',
    'maintenance','campaign','registration_name','registration_phone','ignore')),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  model text CHECK (model IS NULL OR char_length(model) BETWEEN 1 AND 40),
  campaign text CHECK (campaign IS NULL OR char_length(campaign) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (workspace_id, source_kind, source_id, field_value)
);

-- Every mapped ManyChat event once (idempotent replay); the client timeline.
CREATE TABLE public.alk_manychat_signal_events (
  source_key text PRIMARY KEY,
  account_id text NOT NULL,
  contact_id text NOT NULL,
  client_id uuid REFERENCES public.records(id) ON DELETE CASCADE,
  signal_id uuid REFERENCES public.alk_manychat_signals(id) ON DELETE SET NULL,
  meaning text NOT NULL,
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  model text,
  campaign text,
  value text,
  label text,
  at timestamptz NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_manychat_signal_events_client ON public.alk_manychat_signal_events(client_id, at DESC);
CREATE INDEX alk_manychat_signal_events_contact ON public.alk_manychat_signal_events(account_id, contact_id, at DESC);

CREATE TABLE public.alk_client_project_interest (
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  level smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
  -- {"1": first time level 1 was reached, …}
  level_at jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_at timestamptz NOT NULL,
  last_at timestamptz NOT NULL,
  model text,
  campaign text,
  sales_requests int NOT NULL DEFAULT 0,
  signals int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, project_id)
);
CREATE INDEX alk_client_project_interest_project ON public.alk_client_project_interest(project_id, level DESC);

CREATE TABLE public.alk_sales_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.records(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  customer_phone text NOT NULL,
  account_id text NOT NULL,
  contact_id text NOT NULL,
  requested_at timestamptz NOT NULL,
  source_key text NOT NULL UNIQUE,
  signal_label text,
  -- Further requests before the first reply attach here.
  repeats int NOT NULL DEFAULT 0,
  last_requested_at timestamptz,
  task_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  due_at timestamptz,
  inside_hours boolean,
  assigned_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  first_reply_at timestamptz,
  replied_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  replier_label text,
  reply_via text CHECK (reply_via IS NULL OR reply_via IN ('manychat','call_tap','call')),
  reply_source text,
  reply_manychat_user_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_sales_requests_phone ON public.alk_sales_requests(workspace_id, customer_phone, requested_at DESC);
CREATE INDEX alk_sales_requests_client ON public.alk_sales_requests(client_id, requested_at DESC);
CREATE INDEX alk_sales_requests_open ON public.alk_sales_requests(workspace_id, requested_at) WHERE first_reply_at IS NULL;

-- ManyChat team members (live-chat users): seen as message senders and in
-- assignment events; emails come from ManyChat's team list.
CREATE TABLE public.alkhoyool_manychat_agents (
  account_id text NOT NULL CHECK (account_id = '1569714'),
  manychat_user_id text NOT NULL CHECK (manychat_user_id ~ '^[0-9]{1,20}$'),
  name text,
  email text CHECK (email IS NULL OR (email = lower(btrim(email)) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  email_source text CHECK (email_source IS NULL OR email_source IN ('team_list')),
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, manychat_user_id)
);
CREATE INDEX alkhoyool_manychat_agents_email ON public.alkhoyool_manychat_agents(email) WHERE email IS NOT NULL;

ALTER TABLE public.alk_member_profiles ADD COLUMN manychat_email text
  CHECK (manychat_email IS NULL OR (manychat_email = lower(btrim(manychat_email)) AND manychat_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));
CREATE UNIQUE INDEX alk_member_profiles_manychat_email ON public.alk_member_profiles(workspace_id, manychat_email) WHERE manychat_email IS NOT NULL;

-- Possible duplicate clients found from ManyChat (a registration phone that
-- belongs to another client). Clients sharing one phone are computed live.
CREATE TABLE public.alk_client_duplicates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  other_client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  phone text NOT NULL,
  source text NOT NULL CHECK (source IN ('registration_phone')),
  source_key text NOT NULL UNIQUE,
  detected_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed')),
  resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  note text CHECK (note IS NULL OR char_length(note) <= 500)
);
CREATE UNIQUE INDEX alk_client_duplicates_pair ON public.alk_client_duplicates(client_id, other_client_id, phone);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_manychat_signals','alk_manychat_signal_events','alk_client_project_interest','alk_sales_requests',
    'alkhoyool_manychat_agents','alk_client_duplicates'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;
-- Reads follow the client: whoever may see the client's conversations sees
-- its interest, timeline and requests; managers see all. Writes only through
-- the functions below.
GRANT SELECT ON public.alk_client_project_interest, public.alk_manychat_signal_events, public.alk_sales_requests TO authenticated;
CREATE POLICY alk_interest_read ON public.alk_client_project_interest FOR SELECT TO authenticated
  USING (alkhoyool_private.response_visible(client_id, NULL, NULL));
CREATE POLICY alk_signal_events_read ON public.alk_manychat_signal_events FOR SELECT TO authenticated
  USING (client_id IS NOT NULL AND alkhoyool_private.response_visible(client_id, NULL, NULL));
CREATE POLICY alk_sales_requests_read ON public.alk_sales_requests FOR SELECT TO authenticated
  USING (alkhoyool_private.response_visible(client_id, assigned_user_id, replied_by));

-- ================================================================ helpers
CREATE FUNCTION alkhoyool_private.mc_level(p_meaning text) RETURNS smallint
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_meaning WHEN 'project_view' THEN 1 WHEN 'location' THEN 2 WHEN 'register_interest' THEN 3
  WHEN 'visit_request' THEN 4 WHEN 'sales_request' THEN 5 END::smallint $$;

CREATE FUNCTION alkhoyool_private.mc_project_by_name(p_name text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id
  WHERE m.name = 'all_projects' AND btrim(r.data->>'project_name') = p_name ORDER BY r.created_at, r.id LIMIT 1 $$;

-- The client of a ManyChat contact: its automatic link, else the phone.
CREATE FUNCTION alkhoyool_private.mc_client(p_account text, p_contact text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.alkhoyool_manychat_contacts; v_phone text; cid uuid;
BEGIN
  SELECT l.client_id INTO cid FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = p_account AND l.contact_id = p_contact;
  IF cid IS NOT NULL THEN RETURN cid; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p_account AND contact_id = p_contact;
  v_phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  IF v_phone IS NULL THEN RETURN NULL; END IF;
  RETURN alkhoyool_private.lz_client_by_phone(v_phone);
END $$;

-- The mapping row a ManyChat system event matches (NULL = not mapped).
-- tag_added: model.tag_id. user_cuf_set: model.field_id and value (a cleared
-- or false value never matches).
CREATE FUNCTION alkhoyool_private.mc_signal_for(p_ws uuid, p public.alkhoyool_manychat_items) RETURNS public.alk_manychat_signals
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s public.alk_manychat_signals; m jsonb := coalesce(p.payload->'model', '{}'::jsonb); v text;
BEGIN
  IF p.payload->>'sourceEventType' = 'tag_added' THEN
    SELECT * INTO s FROM public.alk_manychat_signals x WHERE x.workspace_id = p_ws AND x.active AND x.source_kind = 'tag'
       AND x.source_id = coalesce(m->>'tag_id', m->>'id', m->'tag'->>'id');
  ELSIF p.payload->>'sourceEventType' = 'user_cuf_set' THEN
    v := btrim(coalesce(m->>'value', ''));
    IF v = '' OR lower(v) IN ('false','no','0','null') THEN RETURN NULL; END IF;
    SELECT * INTO s FROM public.alk_manychat_signals x WHERE x.workspace_id = p_ws AND x.active AND x.source_kind = 'field'
       AND x.source_id = coalesce(m->>'field_id', m->>'id') AND (x.field_value = '' OR lower(x.field_value) = lower(v))
     ORDER BY (x.field_value <> '') DESC LIMIT 1;
  END IF;
  RETURN s;
END $$;

-- ================================================================ B. project interest
-- Rebuilds the interest rows of the given clients from their signal events
-- (set-based; NULL = every client with events). A signal without its own
-- project uses the contact's latest project-bearing signal before it.
CREATE FUNCTION alkhoyool_private.mc_interest_rebuild(p_clients uuid[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n int;
BEGIN
  DELETE FROM public.alk_client_project_interest i WHERE p_clients IS NULL OR i.client_id = ANY (p_clients);
  WITH ev AS (
    SELECT e.*, coalesce(e.project_id, (
        SELECT p.project_id FROM public.alk_manychat_signal_events p
         WHERE p.account_id = e.account_id AND p.contact_id = e.contact_id AND p.project_id IS NOT NULL AND p.at <= e.at
           AND p.meaning <> 'maintenance' ORDER BY p.at DESC LIMIT 1)) AS project
      FROM public.alk_manychat_signal_events e
     WHERE e.client_id IS NOT NULL AND (p_clients IS NULL OR e.client_id = ANY (p_clients))
       AND e.meaning IN ('project_view','location','register_interest','visit_request','sales_request','campaign')
  ), lv AS (
    SELECT ev.*, alkhoyool_private.mc_level(ev.meaning) AS lvl FROM ev WHERE ev.project IS NOT NULL
  ), agg AS (
    SELECT client_id, project, max(lvl) AS level, min(at) FILTER (WHERE lvl IS NOT NULL) AS first_at, max(at) FILTER (WHERE lvl IS NOT NULL) AS last_at,
           count(*) FILTER (WHERE lvl IS NOT NULL) AS signals, count(*) FILTER (WHERE meaning = 'sales_request') AS requests,
           (array_agg(model ORDER BY at DESC) FILTER (WHERE model IS NOT NULL))[1] AS model,
           (array_agg(campaign ORDER BY at DESC) FILTER (WHERE campaign IS NOT NULL))[1] AS campaign
      FROM lv GROUP BY client_id, project
  ), firsts AS (
    SELECT client_id, project, jsonb_object_agg(lvl::text, first_at) AS level_at
      FROM (SELECT client_id, project, lvl, min(at) AS first_at FROM lv WHERE lvl IS NOT NULL GROUP BY 1, 2, 3) f GROUP BY 1, 2
  )
  INSERT INTO public.alk_client_project_interest(client_id, project_id, level, level_at, first_at, last_at, model, campaign, sales_requests, signals, updated_at)
  SELECT a.client_id, a.project, a.level, coalesce(f.level_at, '{}'::jsonb), a.first_at, a.last_at, a.model, a.campaign, a.requests, a.signals, now()
    FROM agg a LEFT JOIN firsts f ON f.client_id = a.client_id AND f.project = a.project
   WHERE a.level IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = a.client_id) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = a.project);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ================================================================ D. ManyChat users ↔ members
-- The app user behind a ManyChat user: the ManyChat team list's email equals
-- an active member's ManyChat email (Sales workspace).
CREATE FUNCTION alkhoyool_private.mc_agent_user(p_account text, p_manychat_user text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT p.user_id FROM public.alkhoyool_manychat_agents a
  JOIN public.alk_member_profiles p ON p.manychat_email = a.email AND p.workspace_id = alkhoyool_private.workspace_of_kind('sales')
  JOIN public.users u ON u.id = p.user_id AND u.is_active
  WHERE a.account_id = p_account AND a.manychat_user_id = p_manychat_user AND a.email IS NOT NULL LIMIT 1 $$;

CREATE FUNCTION alkhoyool_private.mc_agent_seen(p_account text, p_user text, p_name text, p_at timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_account <> '1569714' OR coalesce(p_user, '') !~ '^[0-9]{1,20}$' THEN RETURN; END IF;
  INSERT INTO public.alkhoyool_manychat_agents(account_id, manychat_user_id, name, first_seen_at, last_seen_at)
  VALUES (p_account, p_user, nullif(btrim(p_name), ''), p_at, p_at)
  ON CONFLICT (account_id, manychat_user_id) DO UPDATE SET
    name = CASE WHEN excluded.last_seen_at >= coalesce(alkhoyool_manychat_agents.last_seen_at, '-infinity') THEN coalesce(excluded.name, alkhoyool_manychat_agents.name) ELSE alkhoyool_manychat_agents.name END,
    first_seen_at = least(alkhoyool_manychat_agents.first_seen_at, excluded.first_seen_at),
    last_seen_at = greatest(alkhoyool_manychat_agents.last_seen_at, excluded.last_seen_at), updated_at = now()
  WHERE alkhoyool_manychat_agents.last_seen_at IS DISTINCT FROM greatest(alkhoyool_manychat_agents.last_seen_at, excluded.last_seen_at)
     OR alkhoyool_manychat_agents.first_seen_at IS DISTINCT FROM least(alkhoyool_manychat_agents.first_seen_at, excluded.first_seen_at)
     OR (alkhoyool_manychat_agents.name IS NULL AND excluded.name IS NOT NULL);
END $$;

-- One captured ManyChat reply (alk_contacts source id): credit its member,
-- the obligation it answered and that obligation's messages. True if credited.
CREATE FUNCTION alkhoyool_private.mc_credit_reply(p_source_id text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.alk_contacts; uid uuid;
BEGIN
  SELECT * INTO c FROM public.alk_contacts WHERE source_table = 'alkhoyool_manychat_items' AND source_id = p_source_id AND outcome = 'reply';
  IF c.id IS NULL OR c.responded_by IS NOT NULL THEN RETURN false; END IF;
  uid := alkhoyool_private.mc_agent_user(c.detail->>'manychat_account_id', c.detail->>'sender_source_id');
  IF uid IS NULL THEN RETURN false; END IF;
  UPDATE public.alk_contacts SET responded_by = uid WHERE id = c.id;
  UPDATE public.alk_response_obligations o SET responded_by = uid, updated_at = now()
   WHERE o.responded_by IS NULL AND o.events @> jsonb_build_array(jsonb_build_object('event', 'responded', 'contact', c.id));
  UPDATE public.alk_contacts x SET responded_by = uid
   WHERE x.direction = 'inbound' AND x.responded_by IS NULL AND x.obligation_id IN (SELECT o.id FROM public.alk_response_obligations o
     WHERE o.events @> jsonb_build_array(jsonb_build_object('event', 'responded', 'contact', c.id)));
  UPDATE public.alk_sales_requests SET replied_by = uid WHERE replied_by IS NULL AND reply_source = 'alk_contacts:' || c.id;
  RETURN true;
END $$;

-- Credits ManyChat replies whose app user was unknown when they arrived
-- (an email added later). Returns the number of replies credited.
CREATE FUNCTION alkhoyool_private.mc_recredit() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n int := 0; r record;
BEGIN
  FOR r IN SELECT c.source_id FROM public.alk_contacts c
            WHERE c.source_table = 'alkhoyool_manychat_items' AND c.outcome = 'reply' AND c.responded_by IS NULL
              AND nullif(c.detail->>'sender_source_id','') IS NOT NULL LOOP
    IF alkhoyool_private.mc_credit_reply(r.source_id) THEN n := n + 1; END IF;
  END LOOP;
  UPDATE public.alk_sales_requests s SET replied_by = alkhoyool_private.mc_agent_user(s.account_id, s.reply_manychat_user_id)
   WHERE s.replied_by IS NULL AND s.reply_manychat_user_id IS NOT NULL AND alkhoyool_private.mc_agent_user(s.account_id, s.reply_manychat_user_id) IS NOT NULL;
  RETURN n;
END $$;

-- ================================================================ C. sales requests
-- A person replied to the customer (ManyChat message, a call tap on the
-- request's task, an outbound call): every unanswered request of that phone
-- made at or before the reply is answered by it.
CREATE FUNCTION alkhoyool_private.mc_request_replied(p_ws uuid, p_phone text, p_at timestamptz, p_by uuid, p_label text, p_via text,
  p_source text, p_manychat_user text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n int;
BEGIN
  IF p_phone IS NULL THEN RETURN 0; END IF;
  UPDATE public.alk_sales_requests SET first_reply_at = p_at, replied_by = p_by, replier_label = p_label, reply_via = p_via,
      reply_source = p_source, reply_manychat_user_id = p_manychat_user
   WHERE workspace_id = p_ws AND customer_phone = p_phone AND first_reply_at IS NULL AND requested_at <= p_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- The customer asked for a salesperson at p_at (a mapped sales_request
-- event). A request still waiting for its first reply takes it as a repeat;
-- otherwise a new request opens a sales_request task (owner first, else the
-- WhatsApp-replies duty holder), due by the official WhatsApp rule, and the
-- routed person is notified in the app. A person's reply already captured
-- after the request answers it at once. Only while capture is on.
CREATE FUNCTION alkhoyool_private.mc_sales_request(p_ws uuid, p public.alkhoyool_manychat_items, p_cid uuid, p_phone text, p_project uuid,
  p_label text, p_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); open_req public.alk_sales_requests; rid uuid; task uuid; t jsonb;
  answered record; tz text; v_name text; rep uuid; d record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-request:'||p_ws::text||':'||p_phone, 0));
  IF EXISTS (SELECT 1 FROM public.alk_sales_requests WHERE source_key = p_key) THEN RETURN NULL; END IF;
  SELECT * INTO open_req FROM public.alk_sales_requests WHERE workspace_id = p_ws AND customer_phone = p_phone AND first_reply_at IS NULL
     AND requested_at <= p.occurred_at ORDER BY requested_at DESC LIMIT 1 FOR UPDATE;
  IF open_req.id IS NOT NULL THEN
    UPDATE public.alk_sales_requests SET repeats = repeats + 1, last_requested_at = greatest(coalesce(last_requested_at, requested_at), p.occurred_at),
      project_id = coalesce(project_id, p_project), client_id = coalesce(client_id, p_cid) WHERE id = open_req.id;
    RETURN open_req.id;
  END IF;

  -- Without the rule the request is recorded unmeasured (no deadline).
  IF sr IS NOT NULL THEN SELECT * INTO d FROM alkhoyool_private.sr_due(p_ws, sr, p.occurred_at);
  ELSE SELECT NULL::timestamptz AS scheduled_at, NULL::timestamptz AS due_at, NULL::boolean AS inside INTO d; END IF;
  INSERT INTO public.alk_sales_requests(workspace_id, client_id, project_id, customer_phone, account_id, contact_id, requested_at, source_key, signal_label,
    due_at, inside_hours)
  VALUES (p_ws, p_cid, p_project, p_phone, p.account_id, p.contact_id, p.occurred_at, p_key, p_label, d.due_at, d.inside)
  RETURNING id INTO rid;

  IF p_cid IS NOT NULL THEN
    task := alkhoyool_private.sales_task(p_cid, 'sales_request', coalesce(d.scheduled_at, p.occurred_at), 'sales_request:'||rid::text,
      jsonb_build_object('priority', 'high', 'sales_request_id', rid, 'sales_request_project_id', p_project, 'sales_request_signal', p_label,
        'due_explicit', true, 'scheduled_datetime', coalesce(d.scheduled_at, p.occurred_at))
      || CASE WHEN sr IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('service_rule', sr->>'key', 'service_what', 'sales_request',
        'service_arrived_at', p.occurred_at, 'service_due_at', d.due_at, 'service_inside_hours', d.inside,
        'service_responsible', sr->>'responsible', 'service_duty', alkhoyool_private.sr_duty(sr)) END);
    SELECT r.data INTO t FROM public.records r WHERE r.id = task;
    rep := nullif(alkhoyool_private.sales_id(t->'sales_rep'), '')::uuid;
    UPDATE public.alk_sales_requests SET task_id = task, assigned_user_id = rep WHERE id = rid;
    IF rep IS NOT NULL THEN
      tz := alkhoyool_private.ws_tz(p_ws);
      v_name := coalesce(nullif(t->>'client_name',''), t->>'client_phone', '');
      PERFORM alkhoyool_private.lz_notify(rep, 'level_zero_sales_request', 'Customer asked for a salesperson: ' || v_name,
        'العميل يطلب موظف مبيعات: ' || v_name,
        CASE WHEN d.due_at IS NULL THEN 'Reply on ManyChat.' ELSE 'Reply on ManyChat by ' || to_char(d.due_at AT TIME ZONE tz, 'HH24:MI') || '.' END,
        CASE WHEN d.due_at IS NULL THEN 'رد عليه في ManyChat.' ELSE 'رد عليه في ManyChat قبل ' || to_char(d.due_at AT TIME ZONE tz, 'HH24:MI') || '.' END,
        '/sales-workspace/work-queue', 'sales_request:' || rid || ':' || rep, now());
    END IF;
  END IF;

  -- A reply collected before the request (out of order).
  SELECT c.arrived_at, c.responded_by, c.responder_label, c.id, c.outcome, c.channel, c.detail->>'sender_source_id' mc_user INTO answered
    FROM public.alk_contacts c
   WHERE c.workspace_id = p_ws AND c.customer_phone = p_phone AND c.arrived_at >= p.occurred_at
     AND ((c.outcome = 'reply' AND c.channel = 'whatsapp') OR c.outcome IN ('outbound_answered','outbound_unanswered'))
   ORDER BY c.arrived_at LIMIT 1;
  IF answered.id IS NOT NULL THEN
    PERFORM alkhoyool_private.mc_request_replied(p_ws, p_phone, answered.arrived_at,
      coalesce(answered.responded_by, alkhoyool_private.mc_agent_user(p.account_id, answered.mc_user)), answered.responder_label,
      CASE WHEN answered.channel = 'whatsapp' THEN 'manychat' ELSE 'call' END, 'alk_contacts:' || answered.id, answered.mc_user);
  END IF;

  -- Rule 1's clock: "any mapped sales request".
  IF sr->'clock_signal'->>'kind' = 'mapped' THEN
    PERFORM alkhoyool_private.response_signal(p_ws, 'manychat:'||p.account_id, p_phone, p_cid, p.occurred_at, p_key);
  END IF;
  RETURN rid;
END $$;

-- ================================================================ E. maintenance
-- A maintenance tag: a new number's sales first call (still unanswered, from
-- the last 24 hours) is cancelled and a maintenance task goes to customer
-- service. Existing clients keep their sales work and get the maintenance task.
CREATE FUNCTION alkhoyool_private.mc_maintenance(p_cid uuid, p_at timestamptz, p_project uuid, p_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE c jsonb;
BEGIN
  IF p_cid IS NULL THEN RETURN NULL; END IF;
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_cid;
  UPDATE public.records r SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'maintenance',
      'cancelled_at', now())
   WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'followups')
     AND alkhoyool_private.sales_id(r.data->'client_id') = p_cid::text
     AND r.data->>'sales_event_key' = 'initial:' || p_cid::text
     AND alkhoyool_private.sales_id(r.data->'followup_type') = 'appointment_booking_call'
     AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress','scheduled')
     AND NOT coalesce((r.data->>'initial_contact_satisfied')::boolean, false)
     AND coalesce(nullif(r.data->>'service_arrived_at','')::timestamptz, r.created_at) >= p_at - interval '24 hours';
  RETURN alkhoyool_private.sales_task(p_cid, 'maintenance_request', p_at, 'maintenance:' || p_key,
    jsonb_build_object('priority', 'high', 'maintenance_project_id', p_project, 'service_responsible', 'role:customer_service', 'due_explicit', true));
END $$;

-- ================================================================ F. registration form
CREATE FUNCTION alkhoyool_private.mc_registration(p_ws uuid, p_cid uuid, p_kind text, p_value text, p_at timestamptz, p_key text, p_display text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c jsonb; v_phone text; other uuid; v text := btrim(coalesce(p_value, ''));
BEGIN
  IF p_cid IS NULL OR v = '' THEN RETURN; END IF;
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_cid;
  IF c IS NULL THEN RETURN; END IF;
  IF p_kind = 'registration_name' THEN
    -- Only an automatic name (the WhatsApp display name or the phone) is replaced.
    IF char_length(v) BETWEEN 2 AND 80 AND v !~ '[0-9]' AND c->>'creation_source' IN ('whatsapp','whatsapp_ad')
       AND (btrim(coalesce(c->>'client_name','')) IN ('', btrim(coalesce(p_display,'')), coalesce(c->>'phone_number',''))
            OR coalesce(c->>'client_name_source','') = 'manychat_registration') THEN
      UPDATE public.records SET data = data || jsonb_build_object('client_name', v, 'client_name_source', 'manychat_registration') WHERE id = p_cid
        AND data->>'client_name' IS DISTINCT FROM v;
    END IF;
  ELSIF p_kind = 'registration_phone' THEN
    v_phone := public.ksa_phone_canon(v);
    IF v_phone IS NULL OR v_phone !~ '^9665[0-9]{8}$' OR v_phone = public.ksa_phone_canon(c->>'phone_number') THEN RETURN; END IF;
    SELECT r.id INTO other FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'clients' AND r.id <> p_cid AND public.ksa_phone_canon(r.data->>'phone_number') = v_phone ORDER BY r.created_at, r.id LIMIT 1;
    IF other IS NOT NULL THEN
      INSERT INTO public.alk_client_duplicates(workspace_id, client_id, other_client_id, phone, source, source_key, detected_at)
      VALUES (p_ws, p_cid, other, v_phone, 'registration_phone', p_key, p_at) ON CONFLICT DO NOTHING;
    ELSIF public.ksa_phone_canon(c->>'other_phone') IS DISTINCT FROM v_phone THEN
      UPDATE public.records SET data = data || jsonb_build_object('other_phone', v_phone, 'other_phone_source', 'manychat_registration') WHERE id = p_cid;
    END IF;
  END IF;
END $$;

-- ================================================================ the mirror trigger
-- Applies one ManyChat system event: records the mapped signal once, rebuilds
-- the client's interest, and (while capture is on) opens sales requests and
-- maintenance tasks. Never breaks the collector.
CREATE FUNCTION alkhoyool_private.mc_apply_event(p public.alkhoyool_manychat_items, p_side_effects boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); s public.alk_manychat_signals; key text; cid uuid; ct public.alkhoyool_manychat_contacts;
  v_phone text; m jsonb := coalesce(p.payload->'model', '{}'::jsonb); val text; proj uuid; label text; inserted text;
BEGIN
  IF ws IS NULL OR p.item_kind <> 'system' THEN RETURN NULL; END IF;
  s := alkhoyool_private.mc_signal_for(ws, p);
  IF s.id IS NULL OR s.meaning = 'ignore' THEN RETURN NULL; END IF;
  key := p.account_id||':'||p.contact_id||':'||p.source_event_id;
  cid := alkhoyool_private.mc_client(p.account_id, p.contact_id);
  val := CASE WHEN s.source_kind = 'field' THEN btrim(coalesce(m->>'value','')) END;
  label := coalesce(nullif(s.label,''), m->>'title', m->>'tag_name', m->>'field_caption');
  proj := s.project_id;
  INSERT INTO public.alk_manychat_signal_events(source_key, account_id, contact_id, client_id, signal_id, meaning, project_id, model, campaign, value, label, at)
  VALUES (key, p.account_id, p.contact_id, cid, s.id, s.meaning, proj, s.model,
    CASE WHEN s.meaning = 'campaign' THEN coalesce(s.campaign, nullif(val,''), label) END, val, label, p.occurred_at)
  ON CONFLICT (source_key) DO NOTHING RETURNING source_key INTO inserted;
  IF inserted IS NULL THEN RETURN NULL; END IF;
  IF cid IS NOT NULL THEN PERFORM alkhoyool_private.mc_interest_rebuild(ARRAY[cid]); END IF;

  IF s.meaning IN ('registration_name','registration_phone') THEN
    SELECT * INTO ct FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
    PERFORM alkhoyool_private.mc_registration(ws, cid, s.meaning, val, p.occurred_at, key, ct.display_name);
  END IF;

  IF NOT p_side_effects OR p.channel <> 'whatsapp' OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN s.meaning; END IF;
  IF s.meaning = 'sales_request' THEN
    SELECT * INTO ct FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
    v_phone := coalesce(public.ksa_phone_canon(ct.whatsapp_id), public.ksa_phone_canon(ct.phone));
    IF v_phone IS NOT NULL THEN
      proj := coalesce(proj, (SELECT e.project_id FROM public.alk_manychat_signal_events e WHERE e.account_id = p.account_id AND e.contact_id = p.contact_id
        AND e.project_id IS NOT NULL AND e.at <= p.occurred_at AND e.meaning <> 'maintenance' ORDER BY e.at DESC LIMIT 1));
      PERFORM alkhoyool_private.mc_sales_request(ws, p, cid, v_phone, proj, label, 'manychat:'||key);
    END IF;
  ELSIF s.meaning = 'maintenance' THEN
    PERFORM alkhoyool_private.mc_maintenance(cid, p.occurred_at, proj, key);
  END IF;
  RETURN s.meaning;
END $$;

CREATE FUNCTION alkhoyool_private.mc_item_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m jsonb := coalesce(NEW.payload->'model', '{}'::jsonb);
BEGIN
  BEGIN
    -- ManyChat users seen: a person's message, or an assignment.
    IF NEW.item_kind = 'message' AND NEW.direction = 'out' AND NEW.payload->>'bot' = 'false' THEN
      PERFORM alkhoyool_private.mc_agent_seen(NEW.account_id, NEW.payload->'senderSource'->>'user_id', NEW.payload->'senderSource'->>'user_name', NEW.occurred_at);
      -- Level Zero's capture (the earlier trigger) recorded the reply and
      -- answered the obligation without an app user: credit the member.
      PERFORM alkhoyool_private.mc_credit_reply(NEW.account_id||':'||NEW.contact_id||':'||NEW.source_event_id);
    ELSIF NEW.item_kind = 'system' AND NEW.payload->>'sourceEventType' IN ('assign','reassign','unassign') THEN
      PERFORM alkhoyool_private.mc_agent_seen(NEW.account_id, m->>'to_user_id', m->>'to_user_name', NEW.occurred_at);
      PERFORM alkhoyool_private.mc_agent_seen(NEW.account_id, m->>'from_user_id', m->>'from_user_name', NEW.occurred_at);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'agent', 'contact_id', NEW.contact_id,
      'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  IF NEW.item_kind = 'system' AND NEW.payload->>'sourceEventType' IN ('tag_added','user_cuf_set') THEN
    BEGIN
      PERFORM alkhoyool_private.mc_apply_event(NEW, true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'signal', 'contact_id', NEW.contact_id,
        'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
  END IF;
  RETURN NULL;
END $$;
-- After zz_alk_capture_contact (triggers fire in name order).
CREATE TRIGGER zz_alk_manychat_signals AFTER INSERT ON public.alkhoyool_manychat_items
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.mc_item_trigger();

-- A person's reply or call recorded by Level Zero answers the phone's open
-- sales requests; a ManyChat reply is credited to the member by ManyChat email.
CREATE FUNCTION alkhoyool_private.mc_contact_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE uid uuid; mc_user text := NEW.detail->>'sender_source_id'; acct text := NEW.detail->>'manychat_account_id';
BEGIN
  BEGIN
    IF NEW.outcome = 'reply' AND NEW.channel = 'whatsapp' THEN
      uid := coalesce(NEW.responded_by, alkhoyool_private.mc_agent_user(acct, mc_user));
      PERFORM alkhoyool_private.mc_request_replied(NEW.workspace_id, NEW.customer_phone, NEW.arrived_at, uid, NEW.responder_label, 'manychat',
        'alk_contacts:' || NEW.id, mc_user);
    ELSIF NEW.outcome IN ('outbound_answered','outbound_unanswered') THEN
      PERFORM alkhoyool_private.mc_request_replied(NEW.workspace_id, NEW.customer_phone, NEW.arrived_at, NEW.responded_by, NEW.responder_label, 'call',
        'alk_contacts:' || NEW.id, NULL);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'reply', 'contact', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_sales_request_reply AFTER INSERT ON public.alk_contacts
  FOR EACH ROW WHEN (NEW.outcome IN ('reply','outbound_answered','outbound_unanswered')) EXECUTE FUNCTION alkhoyool_private.mc_contact_trigger();

-- Tapping Call on the request's task counts as the reply.
CREATE FUNCTION alkhoyool_private.mc_call_tap_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE req public.alk_sales_requests; uid uuid := nullif(NEW.data->>'call_started_by','')::uuid;
BEGIN
  SELECT * INTO req FROM public.alk_sales_requests WHERE id = nullif(NEW.data->>'sales_request_id','')::uuid;
  IF req.id IS NULL THEN RETURN NULL; END IF;
  PERFORM alkhoyool_private.mc_request_replied(req.workspace_id, req.customer_phone, (NEW.data->>'call_started_at')::timestamptz, uid,
    (SELECT coalesce(nullif(u.name_en,''), u.name_ar) FROM public.users u WHERE u.id = uid), 'call_tap', 'task:' || NEW.id, NULL);
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_sales_request_call_tap AFTER UPDATE ON public.records
  FOR EACH ROW WHEN (NEW.data ? 'sales_request_id' AND OLD.data->>'call_started_at' IS NULL AND NEW.data->>'call_started_at' IS NOT NULL)
  EXECUTE FUNCTION alkhoyool_private.mc_call_tap_trigger();

-- A contact linked to a client later (new client, phone change): its earlier
-- signals move to that client and the interest is rebuilt.
CREATE FUNCTION alkhoyool_private.mc_link_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE old_clients uuid[];
BEGIN
  BEGIN
    SELECT array_agg(DISTINCT client_id) INTO old_clients FROM public.alk_manychat_signal_events
     WHERE account_id = NEW.account_id AND contact_id = NEW.contact_id AND client_id IS DISTINCT FROM NEW.client_id AND client_id IS NOT NULL;
    UPDATE public.alk_manychat_signal_events SET client_id = NEW.client_id
     WHERE account_id = NEW.account_id AND contact_id = NEW.contact_id AND client_id IS DISTINCT FROM NEW.client_id;
    PERFORM alkhoyool_private.mc_interest_rebuild(array_append(coalesce(old_clients, '{}'), NEW.client_id));
    UPDATE public.alk_sales_requests SET client_id = NEW.client_id WHERE account_id = NEW.account_id AND contact_id = NEW.contact_id AND client_id IS NULL;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'link', 'contact_id', NEW.contact_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_manychat_link_signals AFTER INSERT OR UPDATE OF client_id ON public.alkhoyool_manychat_client_links
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.mc_link_trigger();

-- ================================================================ H. calls linked to their task
-- A call captured by Level Zero (Maqsam import → call_logs → alk_contacts;
-- the agent comes from the member's Maqsam account) is attached to the
-- client's open call task it belongs to: the oldest open first call, missed-
-- call callback or sales request that existed before the call. The task keeps
-- every call (call_log_ids) and its first call (first_call_at/by/id); the
-- person still records the result. Outbound calls only; answered inbound
-- calls are the customer calling back and are linked the same way.
CREATE FUNCTION alkhoyool_private.mc_call_task_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE task record;
BEGIN
  BEGIN
    IF NEW.client_id IS NULL THEN RETURN NULL; END IF;
    SELECT r.id, r.data INTO task FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'client_id') = NEW.client_id::text
       AND alkhoyool_private.sales_id(r.data->'followup_type') IN ('appointment_booking_call','missed_call_callback','sales_request','evening_intro_call')
       AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress','scheduled')
       AND coalesce(nullif(r.data->>'service_arrived_at','')::timestamptz, r.created_at) <= NEW.arrived_at
     ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF r;
    IF task.id IS NULL OR coalesce(task.data->'call_log_ids', '[]'::jsonb) ? NEW.source_id THEN RETURN NULL; END IF;
    UPDATE public.records SET data = data || jsonb_build_object(
        'call_log_ids', coalesce(data->'call_log_ids', '[]'::jsonb) || to_jsonb(NEW.source_id),
        'last_call_at', NEW.arrived_at, 'last_call_by', NEW.responded_by, 'last_call_outcome', NEW.outcome)
      || CASE WHEN data ? 'first_call_at' THEN '{}'::jsonb ELSE jsonb_build_object('first_call_at', NEW.arrived_at, 'first_call_by', NEW.responded_by,
           'first_call_id', NEW.source_id, 'first_call_outcome', NEW.outcome) END
     WHERE id = task.id;
    UPDATE public.alk_contacts SET task_id = coalesce(task_id, task.id) WHERE id = NEW.id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'call_task', 'contact', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_call_task_link AFTER INSERT ON public.alk_contacts
  FOR EACH ROW WHEN (NEW.channel = 'call' AND NEW.outcome IN ('outbound_answered','outbound_unanswered','answered') AND NEW.source_table = 'call_logs')
  EXECUTE FUNCTION alkhoyool_private.mc_call_task_trigger();

-- ================================================================ I. task alerts on the phone (Web Push)
-- Every Sales in-app notification (a sales request, a duty call, a missed
-- call to call back, a digest …) is also queued as a phone push to each of
-- the person's registered devices, through the existing call-alert delivery
-- queue and Edge sender (drained every 10 seconds by its scheduler; one
-- delivery per notification and device, at most three attempts). Gate:
-- alk_workspaces.settings.push.enabled (Sales). Devices register in Profile.
ALTER TABLE alkhoyool_private.maqsam_incoming_deliveries DROP CONSTRAINT maqsam_incoming_deliveries_phase_check;
ALTER TABLE alkhoyool_private.maqsam_incoming_deliveries ADD CONSTRAINT maqsam_incoming_deliveries_phase_check
  CHECK (phase IN ('ringing','ended','test','notification'));
ALTER TABLE alkhoyool_private.maqsam_incoming_deliveries ADD COLUMN notification_id uuid;
CREATE UNIQUE INDEX maqsam_incoming_deliveries_notification ON alkhoyool_private.maqsam_incoming_deliveries(notification_id, subscription_id)
  WHERE notification_id IS NOT NULL;

CREATE FUNCTION alkhoyool_private.mc_notification_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ar boolean;
BEGIN
  BEGIN
    IF NOT coalesce((SELECT (w.settings->'push'->>'enabled')::boolean FROM public.alk_workspaces w WHERE w.kind = 'sales' LIMIT 1), false) THEN RETURN NULL; END IF;
    SELECT coalesce(u.preferred_language, 'ar') <> 'en' INTO ar FROM public.users u WHERE u.id = NEW.user_id AND u.is_active;
    IF ar IS NULL THEN RETURN NULL; END IF;
    INSERT INTO alkhoyool_private.maqsam_incoming_deliveries(user_id, subscription_id, phase, payload, expires_at, notification_id)
    SELECT NEW.user_id, ps.id, 'notification',
      jsonb_build_object('kind', 'sales_notification', 'notificationKind', NEW.kind,
        'title', CASE WHEN ar THEN coalesce(NEW.title_ar, NEW.title_en) ELSE coalesce(NEW.title_en, NEW.title_ar) END,
        'body', CASE WHEN ar THEN coalesce(NEW.body_ar, NEW.body_en, '') ELSE coalesce(NEW.body_en, NEW.body_ar, '') END,
        'url', CASE WHEN NEW.url LIKE '/%' AND NEW.url NOT LIKE '//%' THEN NEW.url ELSE '/' END,
        'tag', coalesce(NEW.dedupe_key, NEW.id::text)),
      clock_timestamp() + interval '10 minutes', NEW.id
      FROM public.push_subscriptions ps JOIN public.users u ON u.id = ps.user_id AND u.auth_uid = ps.auth_uid AND u.is_active
     WHERE ps.user_id = NEW.user_id
    ON CONFLICT (notification_id, subscription_id) WHERE notification_id IS NOT NULL DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('sales_push_failed', 'error', jsonb_build_object('notification', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_sales_notification_push AFTER INSERT ON public.notifications
  FOR EACH ROW WHEN (NEW.workspace = 'sales' AND NEW.read_at IS NULL) EXECUTE FUNCTION alkhoyool_private.mc_notification_push();
UPDATE public.alk_workspaces SET settings = jsonb_set(settings, '{push}', jsonb_build_object('enabled', true)) WHERE kind = 'sales' AND NOT settings ? 'push';

-- ================================================================ G. rule 1's signal: "any mapped sales request"
CREATE OR REPLACE FUNCTION alkhoyool_private.sr_signal_configured(p_rule jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(p_rule->>'clock_start' = 'salesperson_requested' AND CASE p_rule->'clock_signal'->>'kind'
    WHEN 'tag' THEN coalesce(p_rule->'clock_signal'->>'value','') <> ''
    WHEN 'event' THEN coalesce(p_rule->'clock_signal'->>'event_type','') <> ''
    WHEN 'mapped' THEN true ELSE false END, false) $$;

-- The rule editor accepts kind 'mapped' (the mapping decides, no value).
DO $norm$
DECLARE d text; old_kinds text := 'IF coalesce(sig->>''kind'',''none'') NOT IN (''none'',''tag'',''event'') THEN RAISE EXCEPTION ''Service rule %: the signal kind is none, tag or event'', label; END IF;';
  old_type text := '''event_type'', coalesce(nullif(sig->>''event_type'',''''), CASE WHEN sig->>''kind'' = ''tag'' THEN ''tag_added'' ELSE '''' END),';
BEGIN
  SELECT pg_get_functiondef('alkhoyool_private.sr_normalize(uuid,jsonb)'::regprocedure) INTO d;
  IF position(old_kinds IN d) = 0 OR position(old_type IN d) = 0 THEN RAISE EXCEPTION 'Signal validation not found in sr_normalize'; END IF;
  d := replace(d, old_kinds, 'IF coalesce(sig->>''kind'',''none'') NOT IN (''none'',''tag'',''event'',''mapped'') THEN RAISE EXCEPTION ''Service rule %: the signal kind is none, tag, event or mapped'', label; END IF;');
  d := replace(d, old_type, '''event_type'', CASE WHEN sig->>''kind'' = ''mapped'' THEN '''' ELSE coalesce(nullif(sig->>''event_type'',''''), CASE WHEN sig->>''kind'' = ''tag'' THEN ''tag_added'' ELSE '''' END) END,');
  EXECUTE d;
END $norm$;

-- The single-tag/event matcher leaves "mapped" to the signals above.
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_manychat_signal(p public.alkhoyool_manychat_items) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); sr jsonb; sig jsonb; m jsonb; val text; v text; c public.alkhoyool_manychat_contacts; phone text; cid uuid;
BEGIN
  IF ws IS NULL OR p.channel <> 'whatsapp' OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN NULL; END IF;
  sr := alkhoyool_private.sr_rule(ws, 'message_reply');
  IF NOT alkhoyool_private.sr_signal_configured(sr) OR sr->'clock_signal'->>'kind' = 'mapped' THEN RETURN NULL; END IF;
  sig := sr->'clock_signal';
  IF coalesce(p.payload->>'sourceEventType','') <> coalesce(nullif(sig->>'event_type',''), 'tag_added') THEN RETURN NULL; END IF;
  m := coalesce(p.payload->'model', '{}'::jsonb);
  IF sig->>'kind' = 'tag' THEN
    val := lower(btrim(sig->>'value'));
    IF NOT coalesce(val = ANY (ARRAY[lower(m->>'tag_id'), lower(m->>'id'), lower(m->>'tag_name'), lower(m->>'name'), lower(m->>'title'),
        lower(m->'tag'->>'id'), lower(m->'tag'->>'name')]), false) THEN RETURN NULL; END IF;
  ELSIF coalesce(sig->>'field','') <> '' THEN
    v := m #>> string_to_array(sig->>'field', '.');
    IF v IS NULL OR (coalesce(sig->>'value','') <> '' AND lower(v) <> lower(sig->>'value')) THEN RETURN NULL; END IF;
  END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
  phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  IF phone IS NULL THEN RETURN NULL; END IF;
  cid := coalesce((SELECT l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = p.account_id AND l.contact_id = p.contact_id),
    alkhoyool_private.lz_client_by_phone(phone));
  RETURN alkhoyool_private.response_signal(ws, 'manychat:'||p.account_id, phone, cid, p.occurred_at,
    'manychat:'||p.account_id||':'||p.contact_id||':'||p.source_event_id);
END $$;

-- ================================================================ settings RPCs
-- Everything the ManyChat settings tab shows (workspace configurers).
CREATE FUNCTION public.alk_manychat_settings(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace;
  IF w.id IS NULL OR w.kind <> 'sales' THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.can_configure(w.id) THEN RAISE EXCEPTION 'You cannot configure this workspace' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'signals', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('events', (SELECT count(*) FROM public.alk_manychat_signal_events e WHERE e.signal_id = s.id))
        ORDER BY s.meaning, s.label, s.source_id) FROM public.alk_manychat_signals s WHERE s.workspace_id = w.id), '[]'::jsonb),
    -- Tags on contacts with no mapping row, most used first.
    'unmapped_tags', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'contacts')::int DESC) FROM (
        SELECT jsonb_build_object('tag_id', t->>'tag_id', 'name', max(t->>'tag_name'), 'contacts', count(*)) x
          FROM public.alkhoyool_manychat_contacts c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.profile->'tags') = 'array' THEN c.profile->'tags' ELSE '[]'::jsonb END) t
         WHERE (t->>'tag_id') ~ '^[0-9]{1,20}$'
           AND NOT EXISTS (SELECT 1 FROM public.alk_manychat_signals s WHERE s.workspace_id = w.id AND s.source_kind = 'tag' AND s.source_id = t->>'tag_id')
         GROUP BY t->>'tag_id') q), '[]'::jsonb),
    'fields', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'contacts')::int DESC) FROM (
        SELECT jsonb_build_object('field_id', f->>'field_id', 'caption', max(f->'field'->>'caption'), 'type', max(f->'field'->>'type'), 'contacts', count(*)) x
          FROM public.alkhoyool_manychat_contacts c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.profile->'fields') = 'array' THEN c.profile->'fields' ELSE '[]'::jsonb END) f
         WHERE (f->>'field_id') ~ '^[0-9]{1,20}$' AND nullif(f->>'value','') IS NOT NULL GROUP BY f->>'field_id') q), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.data->>'project_name') ORDER BY r.data->>'project_name')
        FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'all_projects'), '[]'::jsonb),
    'agents', coalesce((SELECT jsonb_agg(jsonb_build_object('manychat_user_id', a.manychat_user_id, 'name', a.name, 'email', a.email,
        'last_seen_at', a.last_seen_at, 'user_id', alkhoyool_private.mc_agent_user(a.account_id, a.manychat_user_id)) ORDER BY a.last_seen_at DESC NULLS LAST)
        FROM public.alkhoyool_manychat_agents a), '[]'::jsonb),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'manychat_email', p.manychat_email,
        'manychat_user_id', (SELECT a.manychat_user_id FROM public.alkhoyool_manychat_agents a WHERE a.email = p.manychat_email LIMIT 1),
        'maqsam_email', (SELECT v.provider_email FROM public.alk_maqsam_voice_agents v WHERE v.user_id = m.user_id),
        'maqsam_enabled', coalesce((SELECT v.enabled FROM public.alk_maqsam_voice_agents v WHERE v.user_id = m.user_id), false)))
        FROM public.alk_workspace_members m LEFT JOIN public.alk_member_profiles p ON p.workspace_id = m.workspace_id AND p.user_id = m.user_id
        WHERE m.workspace_id = w.id AND m.status = 'active'), '[]'::jsonb),
    'duplicates', alkhoyool_private.mc_duplicates(w.id),
    'team_list_at', (SELECT max(a.updated_at) FROM public.alkhoyool_manychat_agents a WHERE a.email_source = 'team_list'));
END $$;

-- Possible duplicate clients: registration phones of another client, and
-- clients sharing one phone (capture cannot choose between them).
CREATE FUNCTION alkhoyool_private.mc_duplicates(p_ws uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT jsonb_build_object(
  'registration', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'client_id', d.client_id, 'client_name', a.data->>'client_name',
      'other_client_id', d.other_client_id, 'other_client_name', b.data->>'client_name', 'phone', d.phone, 'detected_at', d.detected_at) ORDER BY d.detected_at DESC)
    FROM public.alk_client_duplicates d JOIN public.records a ON a.id = d.client_id JOIN public.records b ON b.id = d.other_client_id
    WHERE d.workspace_id = p_ws AND d.status = 'open'), '[]'::jsonb),
  'shared_phone', coalesce((SELECT jsonb_agg(jsonb_build_object('phone', g.phone, 'clients', g.clients) ORDER BY g.phone) FROM (
      SELECT public.ksa_phone_canon(r.data->>'phone_number') phone,
             jsonb_agg(jsonb_build_object('id', r.id, 'name', r.data->>'client_name') ORDER BY r.created_at) clients
        FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'clients' AND public.ksa_phone_canon(r.data->>'phone_number') IS NOT NULL
       GROUP BY 1 HAVING count(*) > 1 LIMIT 200) g), '[]'::jsonb)) $$;

CREATE FUNCTION public.alk_manychat_settings_save(p_workspace uuid, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); x jsonb := coalesce(p_payload, '{}'::jsonb); sid uuid; uid uuid;
  v_meaning text; v_kind text; v_source text; v_value text; v_project uuid; v_email text; n int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace FOR UPDATE;
  IF w.id IS NULL OR w.kind <> 'sales' THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;

  IF p_action = 'signal_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    v_kind := x->>'source_kind'; v_source := btrim(coalesce(x->>'source_id','')); v_value := btrim(coalesce(x->>'field_value',''));
    v_meaning := x->>'meaning'; v_project := nullif(x->>'project_id','')::uuid;
    IF v_kind NOT IN ('tag','field') THEN RAISE EXCEPTION 'A signal is a ManyChat tag or field'; END IF;
    IF v_source !~ '^[0-9]{1,20}$' THEN RAISE EXCEPTION 'Use the ManyChat tag or field ID (digits)'; END IF;
    IF v_kind = 'tag' THEN v_value := ''; END IF;
    IF v_meaning IS NULL OR v_meaning NOT IN ('project_view','location','register_interest','visit_request','sales_request','maintenance','campaign',
        'registration_name','registration_phone','ignore') THEN RAISE EXCEPTION 'Choose what the signal means'; END IF;
    IF v_meaning IN ('registration_name','registration_phone') AND v_kind <> 'field' THEN RAISE EXCEPTION 'Registration name and phone are ManyChat fields'; END IF;
    IF v_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = v_project AND m.name = 'all_projects') THEN
      RAISE EXCEPTION 'Unknown project'; END IF;
    sid := nullif(x->>'id','')::uuid;
    IF sid IS NULL THEN
      INSERT INTO public.alk_manychat_signals(workspace_id, source_kind, source_id, field_value, label, meaning, project_id, model, campaign, active, updated_by)
      VALUES (w.id, v_kind, v_source, v_value, left(btrim(coalesce(x->>'label','')), 200), v_meaning, v_project, nullif(btrim(coalesce(x->>'model','')),''),
        nullif(btrim(coalesce(x->>'campaign','')),''), coalesce((x->>'active')::boolean, true), me)
      ON CONFLICT (workspace_id, source_kind, source_id, field_value) DO UPDATE SET label = excluded.label, meaning = excluded.meaning, project_id = excluded.project_id,
        model = excluded.model, campaign = excluded.campaign, active = excluded.active, updated_at = now(), updated_by = me
      RETURNING id INTO sid;
    ELSE
      UPDATE public.alk_manychat_signals SET source_kind = v_kind, source_id = v_source, field_value = v_value, label = left(btrim(coalesce(x->>'label','')), 200),
        meaning = v_meaning, project_id = v_project, model = nullif(btrim(coalesce(x->>'model','')),''), campaign = nullif(btrim(coalesce(x->>'campaign','')),''),
        active = coalesce((x->>'active')::boolean, true), updated_at = now(), updated_by = me
       WHERE id = sid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown signal'; END IF;
    END IF;
    -- Past events follow the saved meaning and project (tasks are never created from the past).
    PERFORM alkhoyool_private.mc_signal_reload(sid, false);

  ELSIF p_action = 'signal_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    sid := nullif(x->>'id','')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.alk_manychat_signals WHERE id = sid AND workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown signal'; END IF;
    PERFORM alkhoyool_private.mc_signal_reload(sid, true);
    DELETE FROM public.alk_manychat_signals WHERE id = sid AND workspace_id = w.id;

  ELSIF p_action = 'member_email_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.members.manage');
    uid := nullif(x->>'user_id','')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'The email belongs to an active member of this workspace'; END IF;
    v_email := nullif(lower(btrim(coalesce(x->>'manychat_email',''))), '');
    IF v_email IS NOT NULL AND v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RAISE EXCEPTION 'Enter the email the member signs in to ManyChat with'; END IF;
    IF v_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_member_profiles p WHERE p.workspace_id = w.id AND p.manychat_email = v_email AND p.user_id <> uid) THEN
      RAISE EXCEPTION 'Another member already uses this ManyChat email'; END IF;
    INSERT INTO public.alk_member_profiles(workspace_id, user_id, manychat_email) VALUES (w.id, uid, v_email)
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET manychat_email = excluded.manychat_email, updated_at = now();
    PERFORM alkhoyool_private.mc_recredit();

  ELSIF p_action = 'member_maqsam_save' THEN
    -- The member's Maqsam login: their calls are credited to them (call import,
    -- Level Zero capture) and their phone opens as that Maqsam agent. Clearing
    -- it removes the mapping.
    PERFORM alkhoyool_private.require(w.id, 'workspace.members.manage');
    uid := nullif(x->>'user_id','')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'The Maqsam account belongs to an active member of this workspace'; END IF;
    v_email := nullif(lower(btrim(coalesce(x->>'maqsam_email',''))), '');
    IF v_email IS NULL THEN
      DELETE FROM public.alk_maqsam_voice_agents WHERE user_id = uid;
    ELSE
      IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RAISE EXCEPTION 'Enter the email the member signs in to Maqsam with'; END IF;
      IF EXISTS (SELECT 1 FROM public.alk_maqsam_voice_agents v WHERE v.provider_email = v_email AND v.user_id <> uid) THEN
        RAISE EXCEPTION 'Another member already uses this Maqsam account'; END IF;
      INSERT INTO public.alk_maqsam_voice_agents(user_id, provider_email, enabled) VALUES (uid, v_email, coalesce((x->>'maqsam_enabled')::boolean, true))
      ON CONFLICT (user_id) DO UPDATE SET provider_email = excluded.provider_email, enabled = excluded.enabled;
    END IF;

  ELSIF p_action = 'duplicate_dismiss' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    UPDATE public.alk_client_duplicates SET status = 'dismissed', resolved_by = me, resolved_at = now(), note = left(nullif(btrim(coalesce(x->>'note','')),''), 500)
     WHERE id = nullif(x->>'id','')::uuid AND workspace_id = w.id AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown or already reviewed duplicate'; END IF;
  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action;
  END IF;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, w.id, 'manychat_' || p_action, x);
  RETURN public.alk_manychat_settings(w.id);
END $$;

-- ManyChat's team list (user ID, name, email) — from the collector or a
-- reviewed import. Service role only.
CREATE FUNCTION public.alk_manychat_agents_import(p_rows jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r jsonb; n int := 0; v_email text;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'Expected a list of ManyChat team members'; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    CONTINUE WHEN coalesce(r->>'manychat_user_id','') !~ '^[0-9]{1,20}$';
    v_email := nullif(lower(btrim(coalesce(r->>'email',''))), '');
    IF v_email IS NOT NULL AND v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN v_email := NULL; END IF;
    INSERT INTO public.alkhoyool_manychat_agents(account_id, manychat_user_id, name, email, email_source)
    VALUES ('1569714', r->>'manychat_user_id', nullif(btrim(r->>'name'),''), v_email, CASE WHEN v_email IS NOT NULL THEN 'team_list' END)
    ON CONFLICT (account_id, manychat_user_id) DO UPDATE SET name = coalesce(excluded.name, alkhoyool_manychat_agents.name),
      email = coalesce(excluded.email, alkhoyool_manychat_agents.email), email_source = coalesce(excluded.email_source, alkhoyool_manychat_agents.email_source),
      updated_at = now();
    n := n + 1;
  END LOOP;
  PERFORM alkhoyool_private.mc_recredit();
  RETURN n;
END $$;

-- ================================================================ the client profile
-- Project interest, sales requests and the ManyChat timeline of one client,
-- for whoever may see the client's conversations.
CREATE FUNCTION public.alk_client_manychat(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  IF alkhoyool_private.app_user_id() IS NULL OR NOT (alkhoyool_private.response_visible(p_client, NULL, NULL) OR alkhoyool_private.is_system_owner()) THEN
    RAISE EXCEPTION 'You cannot see this client''s conversations' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'interest', coalesce((SELECT jsonb_agg(to_jsonb(i) || jsonb_build_object('project_name', r.data->>'project_name') ORDER BY i.level DESC, i.last_at DESC)
      FROM public.alk_client_project_interest i JOIN public.records r ON r.id = i.project_id WHERE i.client_id = p_client), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'requested_at', s.requested_at, 'repeats', s.repeats, 'project_name', r.data->>'project_name',
        'signal_label', s.signal_label, 'due_at', s.due_at, 'inside_hours', s.inside_hours, 'first_reply_at', s.first_reply_at, 'reply_via', s.reply_via,
        'replied_by', s.replied_by, 'replier_label', s.replier_label, 'assigned_user_id', s.assigned_user_id, 'task_id', s.task_id,
        'task_status', t.data->>'followup_status', 'task_result', t.data->>'call_result') ORDER BY s.requested_at DESC)
      FROM public.alk_sales_requests s LEFT JOIN public.records r ON r.id = s.project_id LEFT JOIN public.records t ON t.id = s.task_id
      WHERE s.client_id = p_client), '[]'::jsonb),
    'timeline', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'at') DESC) FROM (
        SELECT jsonb_build_object('at', e.at, 'kind', e.meaning, 'project_name', r.data->>'project_name', 'label', e.label, 'value', e.value,
          'model', e.model, 'campaign', e.campaign) x
          FROM public.alk_manychat_signal_events e LEFT JOIN public.records r ON r.id = e.project_id WHERE e.client_id = p_client
        UNION ALL
        SELECT jsonb_build_object('at', s.first_reply_at, 'kind', 'reply', 'label', s.replier_label, 'value', s.reply_via,
          'minutes', round(extract(epoch FROM s.first_reply_at - s.requested_at) / 60.0, 1))
          FROM public.alk_sales_requests s WHERE s.client_id = p_client AND s.first_reply_at IS NOT NULL
        ORDER BY 1 DESC LIMIT 200) q), '[]'::jsonb),
    'fields', coalesce((SELECT jsonb_agg(jsonb_build_object('caption', f->'field'->>'caption', 'value', f->>'value') ORDER BY f->'field'->>'caption')
      FROM public.alkhoyool_manychat_client_links l JOIN public.alkhoyool_manychat_contacts c ON c.account_id = l.account_id AND c.contact_id = l.contact_id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(c.profile->'fields') = 'array' THEN c.profile->'fields' ELSE '[]'::jsonb END) f
      WHERE l.client_id = p_client AND nullif(f->>'value','') IS NOT NULL), '[]'::jsonb),
    'tags', coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('tag_id', t->>'tag_id', 'name', t->>'tag_name'))
      FROM public.alkhoyool_manychat_client_links l JOIN public.alkhoyool_manychat_contacts c ON c.account_id = l.account_id AND c.contact_id = l.contact_id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(c.profile->'tags') = 'array' THEN c.profile->'tags' ELSE '[]'::jsonb END) t
      WHERE l.client_id = p_client), '[]'::jsonb));
END $$;

-- ================================================================ the board: sales requests
CREATE FUNCTION public.alk_sales_requests_report(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); me uuid := alkhoyool_private.app_user_id();
  all_rows boolean := alkhoyool_private.sales_manager() OR alkhoyool_private.has('sales', 'followups.assign'); target int; now_at timestamptz := now();
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501'; END IF;
  IF p_to <= p_from OR p_to - p_from > interval '93 days' THEN RAISE EXCEPTION 'Choose a range of at most 93 days'; END IF;
  target := coalesce((alkhoyool_private.sr_rule(ws, 'message_reply')->>'target_pct')::int, 95);
  RETURN (WITH r AS (
    SELECT s.*, u.name_en, u.name_ar, coalesce(s.first_reply_at <= s.due_at, false) AS on_time,
           s.first_reply_at IS NULL AND s.due_at < now_at AS late_open,
           extract(epoch FROM s.first_reply_at - s.requested_at) / 60.0 AS minutes
      FROM public.alk_sales_requests s LEFT JOIN public.users u ON u.id = coalesce(s.replied_by, s.assigned_user_id)
     WHERE s.workspace_id = ws AND s.requested_at >= p_from AND s.requested_at < p_to
       AND (all_rows OR s.assigned_user_id = me OR s.replied_by = me))
  SELECT jsonb_build_object('target_pct', target,
    'count', count(*), 'replied', count(*) FILTER (WHERE first_reply_at IS NOT NULL),
    'on_time', count(*) FILTER (WHERE on_time), 'measured', count(*) FILTER (WHERE due_at IS NOT NULL AND (first_reply_at IS NOT NULL OR due_at < now_at)),
    'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes))::numeric, 1),
    'waiting', count(*) FILTER (WHERE first_reply_at IS NULL),
    'by_person', coalesce((SELECT jsonb_agg(p ORDER BY p->>'name') FROM (SELECT jsonb_build_object('user_id', coalesce(replied_by, assigned_user_id),
        'name', coalesce(nullif(max(name_en),''), max(name_ar), max(replier_label)), 'count', count(*), 'on_time', count(*) FILTER (WHERE on_time),
        'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes))::numeric, 1)) p FROM r GROUP BY coalesce(replied_by, assigned_user_id)) z), '[]'::jsonb),
    'by_project', coalesce((SELECT jsonb_agg(p) FROM (SELECT jsonb_build_object('project_id', r.project_id, 'name', pr.data->>'project_name', 'count', count(*),
        'on_time', count(*) FILTER (WHERE on_time)) p FROM r LEFT JOIN public.records pr ON pr.id = r.project_id GROUP BY r.project_id, pr.data->>'project_name') z), '[]'::jsonb),
    'late', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'client_id', r.client_id, 'client_name', c.data->>'client_name', 'requested_at', r.requested_at,
        'due_at', r.due_at, 'first_reply_at', r.first_reply_at, 'task_id', r.task_id, 'person', coalesce(nullif(r.name_en,''), r.name_ar, r.replier_label)) ORDER BY r.requested_at DESC)
      FROM r LEFT JOIN public.records c ON c.id = r.client_id WHERE r.late_open OR (r.first_reply_at IS NOT NULL AND NOT r.on_time AND r.due_at IS NOT NULL)), '[]'::jsonb))
    FROM r);
END $$;

-- ================================================================ catch-up and backfill (release script, service role)
-- 1. Past ManyChat events → signal events (no tasks), then interest for every
--    client. Safe to run again.
CREATE FUNCTION alkhoyool_private.mc_load_events(p_since timestamptz, p_signal uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); n_tags int; n_fields int;
BEGIN
  INSERT INTO public.alk_manychat_signal_events(source_key, account_id, contact_id, client_id, signal_id, meaning, project_id, model, campaign, value, label, at)
  SELECT i.account_id||':'||i.contact_id||':'||i.source_event_id, i.account_id, i.contact_id, l.client_id, s.id, s.meaning, s.project_id, s.model,
         CASE WHEN s.meaning = 'campaign' THEN coalesce(s.campaign, nullif(s.label,''), i.payload->'model'->>'title') END, NULL,
         coalesce(nullif(s.label,''), i.payload->'model'->>'title'), i.occurred_at
    FROM public.alkhoyool_manychat_items i
    JOIN public.alk_manychat_signals s ON s.workspace_id = ws AND s.active AND s.meaning <> 'ignore' AND s.source_kind = 'tag'
     AND s.source_id = coalesce(i.payload->'model'->>'tag_id', i.payload->'model'->>'id') AND (p_signal IS NULL OR s.id = p_signal)
    LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = i.account_id AND l.contact_id = i.contact_id
   WHERE i.item_kind = 'system' AND i.payload->>'sourceEventType' = 'tag_added' AND (p_since IS NULL OR i.occurred_at >= p_since)
  ON CONFLICT (source_key) DO NOTHING;
  GET DIAGNOSTICS n_tags = ROW_COUNT;
  INSERT INTO public.alk_manychat_signal_events(source_key, account_id, contact_id, client_id, signal_id, meaning, project_id, model, campaign, value, label, at)
  SELECT DISTINCT ON (i.account_id, i.contact_id, i.source_event_id)
         i.account_id||':'||i.contact_id||':'||i.source_event_id, i.account_id, i.contact_id, l.client_id, s.id, s.meaning, s.project_id, s.model,
         CASE WHEN s.meaning = 'campaign' THEN coalesce(s.campaign, btrim(i.payload->'model'->>'value')) END, btrim(i.payload->'model'->>'value'),
         coalesce(nullif(s.label,''), i.payload->'model'->>'field_caption'), i.occurred_at
    FROM public.alkhoyool_manychat_items i
    JOIN public.alk_manychat_signals s ON s.workspace_id = ws AND s.active AND s.meaning NOT IN ('ignore','registration_name','registration_phone')
     AND s.source_kind = 'field' AND s.source_id = coalesce(i.payload->'model'->>'field_id', i.payload->'model'->>'id')
     AND (s.field_value = '' OR lower(s.field_value) = lower(btrim(i.payload->'model'->>'value'))) AND (p_signal IS NULL OR s.id = p_signal)
    LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = i.account_id AND l.contact_id = i.contact_id
   WHERE i.item_kind = 'system' AND i.payload->>'sourceEventType' = 'user_cuf_set' AND (p_since IS NULL OR i.occurred_at >= p_since)
     AND btrim(coalesce(i.payload->'model'->>'value','')) <> '' AND lower(btrim(i.payload->'model'->>'value')) NOT IN ('false','no','0','null')
   ORDER BY i.account_id, i.contact_id, i.source_event_id, (s.field_value <> '') DESC
  ON CONFLICT (source_key) DO NOTHING;
  GET DIAGNOSTICS n_fields = ROW_COUNT;
  RETURN jsonb_build_object('tag_events', n_tags, 'field_events', n_fields);
END $$;

CREATE FUNCTION public.alk_manychat_backfill_signals(p_since timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r jsonb;
BEGIN
  SET LOCAL statement_timeout = '600s';
  r := alkhoyool_private.mc_load_events(p_since, NULL);
  RETURN r || jsonb_build_object('interest_rows', alkhoyool_private.mc_interest_rebuild(NULL));
END $$;

-- A mapping saved or removed in Settings: its past events are read again and
-- the interest of every client they touch is rebuilt.
CREATE FUNCTION alkhoyool_private.mc_signal_reload(p_signal uuid, p_delete boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE touched uuid[];
BEGIN
  SELECT array_agg(DISTINCT client_id) INTO touched FROM public.alk_manychat_signal_events WHERE signal_id = p_signal AND client_id IS NOT NULL;
  DELETE FROM public.alk_manychat_signal_events WHERE signal_id = p_signal;
  IF NOT p_delete THEN
    PERFORM alkhoyool_private.mc_load_events(NULL, p_signal);
    touched := coalesce(touched, '{}') || ARRAY(SELECT DISTINCT client_id FROM public.alk_manychat_signal_events WHERE signal_id = p_signal AND client_id IS NOT NULL);
  END IF;
  IF touched IS NOT NULL AND cardinality(touched) > 0 THEN PERFORM alkhoyool_private.mc_interest_rebuild(touched); END IF;
END $$;

-- 2. ManyChat users from past messages and assignments.
CREATE FUNCTION public.alk_manychat_backfill_agents() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT account_id, uid, max(name) name, min(at) first_at, max(at) last_at FROM (
      SELECT i.account_id, i.payload->'senderSource'->>'user_id' uid, i.payload->'senderSource'->>'user_name' name, i.occurred_at at
        FROM public.alkhoyool_manychat_items i WHERE i.item_kind = 'message' AND i.direction = 'out' AND i.payload->>'bot' = 'false' AND i.payload ? 'senderSource'
      UNION ALL
      SELECT i.account_id, i.payload->'model'->>'to_user_id', i.payload->'model'->>'to_user_name', i.occurred_at
        FROM public.alkhoyool_manychat_items i WHERE i.item_kind = 'system' AND i.payload->>'sourceEventType' IN ('assign','reassign')) x
     WHERE uid ~ '^[0-9]{1,20}$' GROUP BY account_id, uid LOOP
    PERFORM alkhoyool_private.mc_agent_seen(r.account_id, r.uid, r.name, r.first_at);
    PERFORM alkhoyool_private.mc_agent_seen(r.account_id, r.uid, r.name, r.last_at);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- 3. Contacts with no client and a WhatsApp message in the last p_days days
--    become clients. Those whose first message arrived since p_outage_from
--    (the collector outage) also get their first call, due at once and
--    flagged; the others get a client record only. Batched by p_limit.
CREATE FUNCTION public.alk_manychat_backfill_clients(p_days int, p_outage_from timestamptz, p_limit int DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r record; created int := 0; with_task int := 0; skipped int := 0; cid uuid; v_phone text; mid uuid := (SELECT id FROM public.models WHERE name = 'clients');
  first_at timestamptz; task uuid;
BEGIN
  IF p_days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'Choose 1–365 days'; END IF;
  FOR r IN SELECT c.* FROM public.alkhoyool_manychat_contacts c
            WHERE NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = c.account_id AND l.contact_id = c.contact_id)
              AND coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone)) ~ '^9665[0-9]{8}$'
              AND EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items i WHERE i.account_id = c.account_id AND i.contact_id = c.contact_id
                            AND i.item_kind = 'message' AND i.direction = 'in' AND i.channel = 'whatsapp' AND i.occurred_at >= now() - make_interval(days => p_days))
            ORDER BY c.last_activity_at DESC NULLS LAST LIMIT p_limit LOOP
    v_phone := coalesce(public.ksa_phone_canon(r.whatsapp_id), public.ksa_phone_canon(r.phone));
    IF alkhoyool_private.lz_client_by_phone(v_phone) IS NOT NULL OR EXISTS (SELECT 1 FROM public.records x WHERE x.model_id = mid
         AND public.ksa_phone_canon(x.data->>'phone_number') = v_phone) THEN skipped := skipped + 1; CONTINUE; END IF;
    SELECT min(i.occurred_at) INTO first_at FROM public.alkhoyool_manychat_items i WHERE i.account_id = r.account_id AND i.contact_id = r.contact_id
       AND i.item_kind = 'message' AND i.direction = 'in' AND i.channel = 'whatsapp';
    IF p_outage_from IS NOT NULL AND first_at >= p_outage_from THEN
      BEGIN
        cid := alkhoyool_private.sales_intake('manychat_catch_up:' || r.account_id || ':' || r.contact_id, 'whatsapp',
          jsonb_build_object('phone', v_phone, 'at', first_at, 'name', nullif(r.display_name,'')));
      EXCEPTION WHEN OTHERS THEN skipped := skipped + 1; CONTINUE; END;
      UPDATE public.records SET data = data || jsonb_build_object('arrived_during_outage', true)
       WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups') AND alkhoyool_private.sales_id(data->'client_id') = cid::text
         AND data->>'sales_event_key' = 'initial:' || cid::text;
      with_task := with_task + 1;
    ELSE
      cid := gen_random_uuid();
      INSERT INTO public.records(id, model_id, data) VALUES (cid, mid, jsonb_build_object('client_name', coalesce(nullif(btrim(r.display_name),''), v_phone),
        'phone_number', v_phone, 'initial_action', 'none', 'creation_source', 'whatsapp', 'client_sources', jsonb_build_array('whatsapp'),
        'manychat_catch_up', true, 'first_contact_at', first_at));
    END IF;
    created := created + 1;
  END LOOP;
  RETURN jsonb_build_object('created', created, 'with_first_call', with_task, 'skipped', skipped);
END $$;

-- ================================================================ catalog: two task types
-- Appended exactly as src/lib/salesProcess/config.ts generates them
-- (config/sales-catalog.json). Neither moves the client's stage or status.
UPDATE public.alk_sales_policy SET catalog = jsonb_set(catalog, '{followup_types}', (catalog->'followup_types') || $types$[
{"type":"sales_request","label_ar":"طلب موظف مبيعات","label_en":"Sales request","objective_ar":"الرد على العميل الذي طلب موظف مبيعات في ManyChat خلال المهلة، ثم تسجيل النتيجة","objective_en":"Reply on ManyChat to the customer who asked for a salesperson, within the deadline, then record the result","primary_channel":"whatsapp","context_blocks":["latest_whatsapp","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"callback_reached","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none","note_en":"Record the sales outcome on the client’s own task","note_ar":"سجّل نتيجة البيع على مهمة العميل نفسها"},"waiting":"existing_work"},{"value":"no_answer","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":0,"note_en":"No answer — follow up on WhatsApp","note_ar":"لم يرد — متابعة عبر واتساب"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"sales_request","use_field":"reschedule_contact_date"}}]},
{"type":"maintenance_request","label_ar":"طلب صيانة","label_en":"Maintenance request","objective_ar":"متابعة طلب الصيانة أو الاستفسار الذي أرسله العميل في ManyChat","objective_en":"Follow up the maintenance request or inquiry the customer sent on ManyChat","primary_channel":"whatsapp","context_blocks":["latest_whatsapp"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"answer_given","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none"},"waiting":"existing_work"},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"maintenance_request","use_field":"reschedule_contact_date"}}]}
]$types$::jsonb)
WHERE id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(catalog->'followup_types') t WHERE t->>'type' IN ('sales_request','maintenance_request'));

-- Registered as Sales task types: sales requests → customer service and
-- agents (the duty holder replies); maintenance → customer service.
DO $types$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); t record; tid uuid;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  FOR t IN SELECT * FROM (VALUES ('sales_request', 'Sales request', 'طلب موظف مبيعات', ARRAY['customer_service','agent'], 60),
                                 ('maintenance_request', 'Maintenance request', 'طلب صيانة', ARRAY['customer_service'], 61)) v(key, en, ar, roles, sort) LOOP
    tid := NULL;
    INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
    VALUES (ws, t.key, t.en, t.ar, 'work', 1, 'days', t.sort)
    ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tid;
    IF tid IS NOT NULL THEN
      INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
      SELECT tid, r.id FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key = ANY (t.roles) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END $types$;

INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
SELECT catalog, NULL, 'ManyChat signals: sales request and maintenance request (migration 20261011093000)' FROM public.alk_sales_policy WHERE id;

-- Follow-up model: the two task types; client model: "Other phone".
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb; added boolean;
BEGIN
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'followups' AND schema ? 'sections' LOOP
    new_sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(m.schema->'sections') LOOP
      new_fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields','[]')) LOOP
        IF f->>'name' = 'followup_type' AND jsonb_typeof(f->'options') = 'array' THEN
          options := f->'options';
          FOR item IN SELECT value FROM jsonb_array_elements('[{"value":"sales_request","label_ar":"طلب موظف مبيعات","label_en":"Sales request"},
              {"value":"maintenance_request","label_ar":"طلب صيانة","label_en":"Maintenance request"}]'::jsonb) LOOP
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value' = item->>'value') THEN
              options := options || jsonb_build_array(item || jsonb_build_object('id', gen_random_uuid()));
            END IF;
          END LOOP;
          f := jsonb_set(f, '{options}', options);
        END IF;
        new_fields := new_fields || jsonb_build_array(f);
      END LOOP;
      new_sections := new_sections || jsonb_build_array(jsonb_set(s, '{fields}', new_fields));
    END LOOP;
    UPDATE public.models SET schema = jsonb_set(m.schema, '{sections}', new_sections) WHERE id = m.id;
  END LOOP;
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'clients' AND schema ? 'sections' LOOP
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(m.schema->'sections') sx, jsonb_array_elements(coalesce(sx->'fields','[]')) fx WHERE fx->>'name' = 'other_phone') THEN CONTINUE; END IF;
    new_sections := '[]'; added := false;
    FOR s IN SELECT value FROM jsonb_array_elements(m.schema->'sections') LOOP
      IF NOT added AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(s->'fields','[]')) fx WHERE fx->>'name' = 'phone_number') THEN
        s := jsonb_set(s, '{fields}', (s->'fields') || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'other_phone', 'type', 'phone',
          'order', 2, 'width', 'half', 'label_ar', 'رقم آخر', 'label_en', 'Other phone', 'required', false, 'section_id', s->>'id', 'show_in_table', false,
          'default_country_code', '+966')));
        added := true;
      END IF;
      new_sections := new_sections || jsonb_build_array(s);
    END LOOP;
    UPDATE public.models SET schema = jsonb_set(m.schema, '{sections}', new_sections) WHERE id = m.id;
  END LOOP;
END $model$;

-- ================================================================ seed: the mapping from the flow audit (by ID)
DO $seed$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); x record;
  p58 uuid := alkhoyool_private.mc_project_by_name('الخيول 58'); p70 uuid := alkhoyool_private.mc_project_by_name('الخيول 70');
  p25 uuid := alkhoyool_private.mc_project_by_name('الخيول 25'); psak uuid := alkhoyool_private.mc_project_by_name('سكينة');
  psama uuid := alkhoyool_private.mc_project_by_name('سما الخيول العربية'); pdiyar uuid := alkhoyool_private.mc_project_by_name('ديار الخيول');
  pup uuid := alkhoyool_private.mc_project_by_name('ابتاون لايت');
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  FOR x IN SELECT * FROM (VALUES
    -- project shown (level 1)
    ('tag','48389296','','الخيول 58','project_view','58',NULL,NULL), ('tag','48389608','','سكينة','project_view','sak',NULL,NULL),
    ('tag','48389446','','الخيول 70','project_view','70',NULL,NULL), ('tag','48389578','','ابتاون لايت','project_view','up',NULL,NULL),
    ('tag','48388892','','الخيول 25','project_view','25',NULL,NULL), ('tag','89349520','','سما الخيول','project_view','sama',NULL,NULL),
    ('tag','89349526','','ديار الخيول','project_view','diyar',NULL,NULL),
    ('tag','56002087','','BCast - ALK 58 - 1 - بيانات المشروع','project_view','58',NULL,'BCast ALK 58 (1)'),
    ('tag','56002065','','BCast - ALK 58 - 1 - الوحدات المتاحة','project_view','58',NULL,'BCast ALK 58 (1)'),
    ('tag','58291344','','Bcast58(3)1- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'), ('tag','58291714','','Bcast58(3)2,3- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'),
    ('tag','58291881','','Bcast58(3)4,5- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'), ('tag','58292069','','Bcast58(3)6,7- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'),
    ('tag','58292236','','Bcast58(3)8,9- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'), ('tag','58292421','','Bcast58(3)10,11- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'),
    ('tag','58292550','','Bcast58(3)12,13- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'), ('tag','58292740','','Bcast58(3)14,15- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'),
    ('tag','58292873','','Bcast58(3)16,17- بيانات المشروع','project_view','58',NULL,'Bcast58(3)'), ('tag','60157081','','Bcast58(4)1,2- بيانات المشروع','project_view','58',NULL,'Bcast58(4)'),
    ('field','15043260','','ضغط بيانات المشروع','project_view',NULL,NULL,NULL),
    ('field','14968824','سما الخيول','المشروع = سما الخيول','project_view','sama',NULL,NULL), ('field','14968824','Samma','المشروع = Samma','project_view','sama',NULL,NULL),
    ('field','14968824','ديار الخيول','المشروع = ديار الخيول','project_view','diyar',NULL,NULL),
    -- location opened (level 2)
    ('tag','53222218','','الخيول 58 - بيانات المشروع - موقع المشروع','location','58',NULL,NULL), ('tag','53222222','','سكينة - بيانات المشروع - موقع المشروع','location','sak',NULL,NULL),
    ('tag','53222215','','الخيول 70 - بيانات المشروع - موقع المشروع','location','70',NULL,NULL), ('tag','53222230','','ابتاون لايت - بيانات المشروع - موقع المشروع','location','up',NULL,NULL),
    ('tag','53222214','','الخيول 25 - بيانات المشروع - موقع المشروع','location','25',NULL,NULL), ('tag','98482493','','ضغط موقع المشروع - سما الخيول','location','sama',NULL,NULL),
    ('tag','58291434','','Bcast58(3)1- فتح الموقع','location','58',NULL,'Bcast58(3)'), ('tag','58292093','','Bcast58(3)6,7- فتح الموقع','location','58',NULL,'Bcast58(3)'),
    ('tag','58292262','','Bcast58(3)8,9- فتح الموقع','location','58',NULL,'Bcast58(3)'), ('tag','58292577','','Bcast58(3)12,13- فتح الموقع','location','58',NULL,'Bcast58(3)'),
    ('tag','58292771','','Bcast58(3)14,15- فتح الموقع','location','58',NULL,'Bcast58(3)'), ('tag','58292890','','Bcast58(3)16,17- فتح الموقع','location','58',NULL,'Bcast58(3)'),
    ('tag','60157189','','Bcast58(4)1,2 - فتح الموقع','location','58',NULL,'Bcast58(4)'),
    -- registered interest (level 3); the shared model tags take the contact's latest project
    ('tag','98092221','','سما الخيول - مهتم - النموذج A','register_interest',NULL,'A',NULL), ('tag','98092257','','سما الخيول - مهتم - النموذج AC','register_interest',NULL,'AC',NULL),
    ('tag','98092288','','سما الخيول - مهتم - النموذج B','register_interest',NULL,'B',NULL), ('tag','98152178','','سما الخيول - مهتم - النموذج - غير ذلك','register_interest',NULL,'غير ذلك',NULL),
    ('tag','98274682','','ديار الخيول - مهتم - غير ذلك','register_interest','diyar','غير ذلك',NULL), ('tag','98274116','','ديار الخيول - مهتم - النموذج A','register_interest','diyar','A',NULL),
    ('tag','98274160','','ديار الخيول - مهتم - النموذج B','register_interest','diyar','B',NULL),
    -- asked for a visit (level 4)
    ('tag','53222260','','الخيول 58 - بيانات المشروع - أرغب بزيارة المشروع','visit_request','58',NULL,NULL), ('tag','53222270','','سكينة - بيانات المشروع - أرغب بزيارة المشروع','visit_request','sak',NULL,NULL),
    ('tag','53222262','','الخيول 70 - بيانات المشروع - أرغب بزيارة المشروع','visit_request','70',NULL,NULL), ('tag','53222279','','ابتاون لايت - بيانات المشروع - أرغب بزيارة المشروع','visit_request','up',NULL,NULL),
    ('tag','53222265','','الخيول 25 - بيانات المشروع - أرغب بزيارة المشروع','visit_request','25',NULL,NULL),
    ('tag','58310296','','الخيول 58 - بيانات المشروع - رز حجز موعد','visit_request','58',NULL,NULL), ('tag','58310259','','الخيول 58 - بيانات المشروع - فتح رابط حجز موعد','visit_request','58',NULL,NULL),
    ('tag','98455361','','حجز موعد زيارة - سما الخيول - Samma-Priv-1','visit_request','sama',NULL,'Samma-Priv-1'), ('tag','64763799','','Visit is booked','visit_request',NULL,NULL,NULL),
    ('field','15043267','','ضغط حجز موعد زيارة','visit_request',NULL,NULL,NULL),
    ('tag','58291389','','Bcast58(3)1- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'), ('tag','58291418','','Bcast58(3)1- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58291923','','Bcast58(3)4,5- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'), ('tag','58291884','','Bcast58(3)4,5- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58292115','','Bcast58(3)6,7- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'), ('tag','58292078','','Bcast58(3)6,7- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58292289','','Bcast58(3)8,9- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'), ('tag','58292248','','Bcast58(3)8,9- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58292456','','Bcast58(3)10,11- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'), ('tag','58292601','','Bcast58(3)12,13- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58292561','','Bcast58(3)12,13- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'), ('tag','58292785','','Bcast58(3)14,15- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58292759','','Bcast58(3)14,15- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'), ('tag','58292901','','Bcast58(3)16,17- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(3)'),
    ('tag','58292881','','Bcast58(3)16,17- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(3)'), ('tag','60157245','','Bcast58(4)1,2- حجز موعد زيارة','visit_request','58',NULL,'Bcast58(4)'),
    ('tag','60157135','','Bcast58(4)1,2- فتح رابط حجز موعد','visit_request','58',NULL,'Bcast58(4)'),
    -- asked for a salesperson (level 5). SAMA's is the tag named «مهتم».
    ('tag','53222191','','الخيول 58 - بيانات المشروع - مبيعات -','sales_request','58',NULL,NULL), ('tag','53222196','','سكينة - بيانات المشروع - مبيعات','sales_request','sak',NULL,NULL),
    ('tag','53222178','','الخيول 70 - بيانات المشروع - مبيعات','sales_request','70',NULL,NULL), ('tag','53222202','','ابتاون لايت - بيانات المشروع - مبيعات','sales_request','up',NULL,NULL),
    ('tag','53222175','','الخيول 25 - بيانات المشروع - مبيعات','sales_request','25',NULL,NULL), ('tag','96578433','','سما الخيول - مهتم («التحدث مع المبيعات»)','sales_request','sama',NULL,NULL),
    ('tag','96586150','','ديار الخيول («التحدث مع المبيعات»)','sales_request','diyar',NULL,NULL),
    ('tag','53223510','','الخيول 58 - أرغب بزيارة المشروع - تحدث مع المبيعات','sales_request','58',NULL,NULL), ('tag','53223518','','سكينة - أرغب بزيارة المشروع - تحدث مع المبيعات','sales_request','sak',NULL,NULL),
    ('tag','53223507','','الخيول 70 - أرغب بزيارة المشروع - تحدث مع المبيعات','sales_request','70',NULL,NULL), ('tag','53223531','','ابتاون لايت - أرغب بزيارة المشروع - تحدث مع المبيعات','sales_request','up',NULL,NULL),
    ('tag','53222972','','الخيول 25 - أرغب بزيارة المشروع - تحدث مع المبيعات','sales_request','25',NULL,NULL),
    ('tag','53223105','','الخيول 25 - الوحدات محجوزة - أرغب بالتواصل','sales_request','25',NULL,NULL), ('tag','53223190','','الخيول 25 - الوحدات محجوزة - أرغب بالتواصل - تحدث مع المبيعات','sales_request','25',NULL,NULL),
    ('tag','53223242','','الخيول 25 - الوحدات محجوزة - لا أرغب بالتواصل - المبيعات','sales_request','25',NULL,NULL),
    ('tag','98455404','','تحدث مع المبيعات - سما الخيول العربية - Samma-Priv1','sales_request','sama',NULL,'Samma-Priv-1'), ('tag','50598407','','مبيعات - عام','sales_request',NULL,NULL,NULL),
    ('field','15043268','','ضغط تحدث مع المبيعات','sales_request',NULL,NULL,NULL),
    ('tag','58291460','','Bcast58(3)1- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'), ('tag','58291770','','Bcast58(3)2,3- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'),
    ('tag','58291938','','Bcast58(3)4,5 - تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'), ('tag','58292126','','Bcast58(3)6,7 - تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'),
    ('tag','58292316','','Bcast58(3)8,9- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'), ('tag','58292473','','Bcast58(3)10,11- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'),
    ('tag','58292679','','Bcast58(3)12,13- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'), ('tag','58292798','','Bcast58(3)14,15- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'),
    ('tag','58292910','','Bcast58(3)16,17- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(3)'), ('tag','60157276','','Bcast58(4)1,2- تحدث مع المبيعات','sales_request','58',NULL,'Bcast58(4)'),
    -- maintenance
    ('tag','51347265','','صيانة - عام','maintenance',NULL,NULL,NULL), ('tag','53235351','','صيانة - طلب صيانة','maintenance',NULL,NULL,NULL),
    ('tag','53278457','','صيانة - إستفسار','maintenance',NULL,NULL,NULL), ('tag','53235395','','صيانة - مراجعة طلب سابق','maintenance',NULL,NULL,NULL),
    ('tag','53278705','','الصيانة - ابتاون لايت','maintenance','up',NULL,NULL), ('tag','53278681','','الصيانة - الخيول 58','maintenance','58',NULL,NULL),
    ('tag','53278687','','الصيانة - الخيول 70','maintenance','70',NULL,NULL), ('tag','53278717','','الصيانة - سكينة','maintenance','sak',NULL,NULL),
    -- campaigns (no level: broadcast tags are added when sent)
    ('field','14750067','','الحملة','campaign',NULL,NULL,NULL),
    ('tag','98455507','','Samma-Priv-1','campaign','sama',NULL,'Samma-Priv-1'), ('tag','98469997','','Samma-Priv-2','campaign','sama',NULL,'Samma-Priv-2'),
    ('tag','98470763','','Samma-General.2','campaign','sama',NULL,'Samma-General.2'), ('tag','98469579','','Samma-OldCst-1','campaign','sama',NULL,'Samma-OldCst-1'),
    ('tag','98470267','','Samma-OldCst-2','campaign','sama',NULL,'Samma-OldCst-2'), ('tag','55779025','','حملة سكينة - 1','campaign','sak',NULL,'حملة سكينة - 1'),
    ('tag','55378416','','إعلان الإنستاقرام','campaign',NULL,NULL,'إعلان الإنستاقرام'),
    -- the registration form
    ('field','15018444','','تسجيل اهتمام - الاسم','registration_name',NULL,NULL,NULL), ('field','15018445','','تسجيل اهتمام - رقم التواصل','registration_phone',NULL,NULL,NULL),
    -- known flow steps that mean nothing for sales (back, no thanks, bookkeeping)
    ('tag','89349521','','سما الخيول - بيانات المشروع - مبيعات (يُضاف عند «العودة» و«لا شكرا»)','ignore',NULL,NULL,NULL),
    ('tag','53223570','','الخيول 58 - بيانات المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223935','','الخيول 58 - بيانات المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223430','','الخيول 58 - أرغب بزيارة المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223480','','الخيول 58 - أرغب بزيارة المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223640','','سكينة - بيانات المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223952','','سكينة - بيانات المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223443','','سكينة - أرغب بزيارة المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223490','','سكينة - أرغب بزيارة المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223575','','الخيول 70 - بيانات المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223938','','الخيول 70 - بيانات المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223425','','الخيول 70 - أرغب بزيارة المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223482','','الخيول 70 - أرغب بزيارة المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223647','','ابتاون لايت - بيانات المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223957','','ابتاون لايت - بيانات المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53223449','','ابتاون لايت - أرغب بزيارة المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223498','','ابتاون لايت - أرغب بزيارة المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53222943','','الخيول 25 - بيانات المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53222901','','الخيول 25 - بيانات المشروع - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53222995','','الخيول 25 - أرغب بزيارة المشروع - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223160','','الخيول 25 - الوحدات محجوزة - أرغب بالتواصل - العودة للمشاريع','ignore',NULL,NULL,NULL),
    ('tag','53223146','','الخيول 25 - الوحدات محجوزة - أرغب بالتواصل - لا شكرا','ignore',NULL,NULL,NULL), ('tag','53223126','','الخيول 25 - الوحدات محجوزة - لا أرغب بالتواصل','ignore',NULL,NULL,NULL),
    ('tag','53223221','','الخيول 25 - الوحدات محجوزة - لا أرغب بالتواصل - العودة للمشاريع','ignore',NULL,NULL,NULL), ('tag','53223207','','الخيول 25 - الوحدات محجوزة - لا أرغب بالتواصل - لا شكرا','ignore',NULL,NULL,NULL),
    ('tag','53222831','','المشاريع المتاحة - عام','ignore',NULL,NULL,NULL), ('tag','91389526','','تم الترحيب مؤخرا','ignore',NULL,NULL,NULL),
    ('tag','89349790','','English','ignore',NULL,NULL,NULL), ('tag','86414369','','IMPORT','ignore',NULL,NULL,NULL), ('tag','98389732','','Test-BD','ignore',NULL,NULL,NULL),
    ('tag','98464746','','حملة تجريبية - AA','ignore',NULL,NULL,NULL)
  ) v(kind, source_id, field_value, label, meaning, proj, model, campaign) LOOP
    INSERT INTO public.alk_manychat_signals(workspace_id, source_kind, source_id, field_value, label, meaning, project_id, model, campaign)
    VALUES (ws, x.kind, x.source_id, x.field_value, x.label, x.meaning,
      CASE x.proj WHEN '58' THEN p58 WHEN '70' THEN p70 WHEN '25' THEN p25 WHEN 'sak' THEN psak WHEN 'sama' THEN psama WHEN 'diyar' THEN pdiyar WHEN 'up' THEN pup END,
      x.model, x.campaign)
    ON CONFLICT (workspace_id, source_kind, source_id, field_value) DO NOTHING;
  END LOOP;
  -- Rule 1: an unconfigured "asks for a salesperson" signal becomes "any mapped sales request".
  UPDATE public.alk_service_rules SET clock_signal = jsonb_build_object('kind', 'mapped', 'value', '', 'event_type', '', 'field', '',
      'human_session_hours', coalesce((clock_signal->>'human_session_hours')::int, 24)), signal_seen_at = NULL, updated_at = now()
   WHERE workspace_id = ws AND what = 'message_reply' AND NOT alkhoyool_private.sr_signal_configured(to_jsonb(alk_service_rules));
END $seed$;

-- ================================================================ grants
REVOKE ALL ON FUNCTION alkhoyool_private.mc_level(text), alkhoyool_private.mc_project_by_name(text), alkhoyool_private.mc_client(text,text),
  alkhoyool_private.mc_signal_for(uuid, public.alkhoyool_manychat_items), alkhoyool_private.mc_interest_rebuild(uuid[]), alkhoyool_private.mc_agent_user(text,text),
  alkhoyool_private.mc_agent_seen(text,text,text,timestamptz), alkhoyool_private.mc_recredit(), alkhoyool_private.mc_credit_reply(text),
  alkhoyool_private.mc_load_events(timestamptz,uuid), alkhoyool_private.mc_signal_reload(uuid,boolean),
  alkhoyool_private.mc_request_replied(uuid,text,timestamptz,uuid,text,text,text,text),
  alkhoyool_private.mc_sales_request(uuid, public.alkhoyool_manychat_items, uuid, text, uuid, text, text), alkhoyool_private.mc_maintenance(uuid,timestamptz,uuid,text),
  alkhoyool_private.mc_registration(uuid,uuid,text,text,timestamptz,text,text), alkhoyool_private.mc_apply_event(public.alkhoyool_manychat_items, boolean),
  alkhoyool_private.mc_item_trigger(), alkhoyool_private.mc_contact_trigger(), alkhoyool_private.mc_call_tap_trigger(), alkhoyool_private.mc_link_trigger(),
  alkhoyool_private.mc_duplicates(uuid), alkhoyool_private.mc_call_task_trigger(), alkhoyool_private.mc_notification_push() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.alk_manychat_settings(uuid), public.alk_manychat_settings_save(uuid,text,jsonb), public.alk_client_manychat(uuid),
  public.alk_sales_requests_report(timestamptz,timestamptz), public.alk_manychat_agents_import(jsonb), public.alk_manychat_backfill_signals(timestamptz),
  public.alk_manychat_backfill_agents(), public.alk_manychat_backfill_clients(int,timestamptz,int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_manychat_settings(uuid), public.alk_manychat_settings_save(uuid,text,jsonb), public.alk_client_manychat(uuid),
  public.alk_sales_requests_report(timestamptz,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_manychat_agents_import(jsonb), public.alk_manychat_backfill_signals(timestamptz), public.alk_manychat_backfill_agents(),
  public.alk_manychat_backfill_clients(int,timestamptz,int) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.alk_manychat_agents_import(jsonb), public.alk_manychat_backfill_signals(timestamptz), public.alk_manychat_backfill_agents(),
  public.alk_manychat_backfill_clients(int,timestamptz,int) TO service_role;

-- Replying from the app is off (owner, 2026-10-11: replies are written in ManyChat).
UPDATE public.alkhoyool_manychat_reply_settings SET requests_enabled = false, worker_enabled = false WHERE requests_enabled OR worker_enabled;

NOTIFY pgrst, 'reload schema';
COMMIT;
