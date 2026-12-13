-- A client who is already with a colleague, and the owner a manager chooses (owner, 13 Dec 2026).
--
-- Today a number that belongs to a colleague's client is refused ("This phone already belongs to a client"): the
-- employee cannot tell whose client it is, and cannot log the visit of the person standing in front of them.
-- 1. app_sales_client_with_colleague(phone): for a FULL number only, says who the client is with. The owner's name is
--    the only thing it tells: no client name, stage, notes or budget. Every new number is logged, and one person may
--    look up 20 numbers in 10 minutes and 100 in a day; a number asked again within 2 hours counts once.
-- 2. app_sales_colleague_visit: logs the visit on that client and tells the owner (their cover while they are away, or
--    their manager). The client stays with the owner, and so does the after-visit call. It works only after a lookup by
--    the same person, so nobody can log visits on numbers they did not ask about.
-- 3. app_sales_owner_choices: the employees a manager may choose as the owner on «عميل جديد»; sales_save refuses any
--    other. Choosing needs the existing key clients.reassign. No new permission. No existing record changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_sales_phone_lookups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- The number is not kept: a digest tells the same person's same number again, and four digits name it in the log.
  number_key text NOT NULL,
  last_digits text NOT NULL,
  client_id uuid,
  state text NOT NULL CHECK (state IN ('free', 'yours', 'colleague', 'no_owner', 'retired')),
  visit_id uuid
);
CREATE INDEX app_sales_phone_lookups_user_at ON public.app_sales_phone_lookups (user_id, at DESC);
ALTER TABLE public.app_sales_phone_lookups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_sales_phone_lookups FROM PUBLIC, anon, authenticated;

-- A whole number as people type it: a Saudi mobile, or an international number with its country code.
CREATE OR REPLACE FUNCTION app_private.full_phone(p_phone text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN c ~ '^9665[0-9]{8}$' THEN c
              WHEN btrim(coalesce(p_phone, '')) ~ '^(\+|00)' AND c !~ '^966' AND c ~ '^[1-9][0-9]{9,14}$' THEN c END
    FROM (SELECT public.ksa_phone_canon(p_phone) AS c) x
$$;
REVOKE ALL ON FUNCTION app_private.full_phone(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.phone_lookup_key(p_user uuid, p_number text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT encode(sha256(convert_to(p_user::text || ':' || p_number, 'UTF8')), 'hex')
$$;
REVOKE ALL ON FUNCTION app_private.phone_lookup_key(uuid, text) FROM PUBLIC, anon, authenticated;

-- 1. Who is this number's client with?
CREATE OR REPLACE FUNCTION public.app_sales_client_with_colleague(p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); num text := app_private.full_phone(p_phone); key text; cid uuid; c jsonb; owner uuid; found_state text;
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() OR NOT app_private.has('sales', 'clients.edit') THEN
    RAISE EXCEPTION 'Permission required to add a client' USING ERRCODE = '42501'; END IF;
  IF num IS NULL THEN RETURN jsonb_build_object('state', 'incomplete'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-lookup:' || me::text, 0));
  key := app_private.phone_lookup_key(me, num);
  IF NOT EXISTS (SELECT 1 FROM public.app_sales_phone_lookups l WHERE l.user_id = me AND l.number_key = key AND l.at > now() - interval '2 hours')
     AND ((SELECT count(*) FROM public.app_sales_phone_lookups l WHERE l.user_id = me AND l.at > now() - interval '10 minutes') >= 20
       OR (SELECT count(*) FROM public.app_sales_phone_lookups l WHERE l.user_id = me AND l.at > now() - interval '1 day') >= 100) THEN
    RETURN jsonb_build_object('state', 'limit');
  END IF;
  SELECT r.id, r.data INTO cid, c FROM public.records r
   WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'clients') AND public.ksa_phone_canon(r.data->>'phone_number') = num
   -- Two clients with one number (older data): the one in use, then the oldest.
   ORDER BY (coalesce(r.data->>'is_retired', 'false') = 'true'), r.created_at, r.id LIMIT 1;
  owner := app_private.lz_uuid(app_private.sales_id(c->'client_owner'));
  found_state := CASE WHEN cid IS NULL THEN 'free'
                      WHEN app_private.sales_client_access(cid) THEN 'yours'
                      WHEN coalesce(c->>'is_retired', 'false') = 'true' THEN 'retired'
                      WHEN owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = owner AND u.is_active) THEN 'no_owner'
                      ELSE 'colleague' END;
  IF EXISTS (SELECT 1 FROM public.app_sales_phone_lookups l WHERE l.user_id = me AND l.number_key = key AND l.at > now() - interval '2 hours') THEN
    UPDATE public.app_sales_phone_lookups l SET client_id = cid, state = found_state
     WHERE l.id = (SELECT x.id FROM public.app_sales_phone_lookups x WHERE x.user_id = me AND x.number_key = key ORDER BY x.at DESC LIMIT 1);
  ELSE
    INSERT INTO public.app_sales_phone_lookups(user_id, number_key, last_digits, client_id, state) VALUES (me, key, right(num, 4), cid, found_state);
  END IF;
  -- Only the owner's name leaves this function, and only for a colleague's client.
  RETURN jsonb_build_object('state', found_state) || CASE WHEN found_state = 'colleague' THEN (
    SELECT jsonb_build_object('owner_name_ar', coalesce(nullif(u.name_ar, ''), u.name_en), 'owner_name_en', coalesce(nullif(u.name_en, ''), u.name_ar))
      FROM public.users u WHERE u.id = owner) ELSE '{}'::jsonb END;
END $$;
REVOKE ALL ON FUNCTION public.app_sales_client_with_colleague(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_sales_client_with_colleague(text) TO authenticated;

-- 2. Log the visit on the colleague's client, and tell them.
CREATE OR REPLACE FUNCTION public.app_sales_colleague_visit(p_visit uuid, p_phone text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); num text := app_private.full_phone(p_phone); ws uuid := app_private.workspace_of_kind('sales'); visits uuid;
  seen public.app_sales_phone_lookups; c jsonb; owner uuid; cover uuid; tell uuid; told text; at timestamptz; project uuid; project_name text; d jsonb; old public.records;
  mine_en text; mine_ar text; who text;
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() OR NOT app_private.has('sales', 'clients.edit') THEN
    RAISE EXCEPTION 'Permission required to record a visit' USING ERRCODE = '42501'; END IF;
  IF p_visit IS NULL OR num IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Choose the client and the visit details'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  SELECT m.id INTO visits FROM public.models m WHERE m.name = 'visits';
  -- The button pressed twice, or a retry after a lost answer: the same visit, told once.
  SELECT * INTO old FROM public.records r WHERE r.id = p_visit;
  IF old.id IS NOT NULL THEN
    IF old.model_id = visits AND old.created_by_user_id = me AND EXISTS (SELECT 1 FROM public.app_sales_phone_lookups l WHERE l.visit_id = p_visit AND l.user_id = me) THEN
      RETURN jsonb_build_object('status', 'saved', 'visit_id', p_visit, 'again', true); END IF;
    RAISE EXCEPTION 'This visit is already saved' USING ERRCODE = '23505';
  END IF;
  SELECT l.* INTO seen FROM public.app_sales_phone_lookups l
   WHERE l.user_id = me AND l.number_key = app_private.phone_lookup_key(me, num) AND l.at > now() - interval '2 hours' ORDER BY l.at DESC LIMIT 1;
  IF seen.id IS NULL OR seen.client_id IS NULL OR seen.state NOT IN ('colleague', 'no_owner') THEN
    RAISE EXCEPTION 'Look the number up again before recording the visit' USING ERRCODE = '42501'; END IF;
  SELECT r.data INTO c FROM public.records r WHERE r.id = seen.client_id FOR UPDATE;
  IF c IS NULL OR public.ksa_phone_canon(c->>'phone_number') IS DISTINCT FROM num OR coalesce(c->>'is_retired', 'false') = 'true' THEN
    RAISE EXCEPTION 'Look the number up again before recording the visit' USING ERRCODE = '42501'; END IF;

  BEGIN at := (p_data->>'scheduled_datetime')::timestamptz; EXCEPTION WHEN OTHERS THEN at := NULL; END;
  IF at IS NULL OR at > now() + interval '1 day' OR at < now() - interval '31 days' THEN RAISE EXCEPTION 'Choose the time of the visit'; END IF;
  project := app_private.lz_uuid(app_private.sales_id(p_data->'project_id'));
  SELECT r.data->>'project_name' INTO project_name FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('our_projects', 'all_projects') WHERE r.id = project;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose the project that was visited'; END IF;
  d := jsonb_build_object('client_id', seen.client_id, 'name', c->>'client_name', 'phone', c->>'phone_number', 'scheduled_datetime', p_data->>'scheduled_datetime',
    'project_id', project, 'sales_representative', me, 'received_for_colleague', true);
  IF nullif(p_data->>'visit_result', '') IS NOT NULL THEN
    -- Only the results the company's visit form offers.
    IF NOT EXISTS (SELECT 1 FROM public.models m, jsonb_path_query(m.schema, '$.sections[*].fields[*] ? (@.name == "visit_result").options[*].value') v
        WHERE m.id = visits AND v #>> '{}' = p_data->>'visit_result') THEN RAISE EXCEPTION 'Choose the result of the visit'; END IF;
    d := d || jsonb_build_object('visit_result', p_data->>'visit_result');
  END IF;
  IF jsonb_typeof(p_data->'units') = 'array' AND jsonb_array_length(p_data->'units') > 0 THEN
    IF jsonb_array_length(p_data->'units') > 20 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_data->'units') x
        WHERE NOT EXISTS (SELECT 1 FROM public.records u JOIN public.models m ON m.id = u.model_id AND m.name = 'units' WHERE u.id = app_private.lz_uuid(x))) THEN
      RAISE EXCEPTION 'Choose the units that were visited'; END IF;
    d := d || jsonb_build_object('units', p_data->'units');
  END IF;
  -- The engine does the rest as for any visit: the appointment, the stage, and the after-visit call to the owner.
  INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (p_visit, visits, d, me);
  UPDATE public.app_sales_phone_lookups SET visit_id = p_visit WHERE id = seen.id;

  owner := app_private.lz_uuid(app_private.sales_id(c->'client_owner'));
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = owner AND u.is_active) THEN owner := NULL; END IF;
  SELECT a.cover_user_id INTO cover FROM public.app_member_absences a WHERE a.workspace_id = ws AND a.user_id = owner AND a.starts_at <= now() AND now() < a.ends_at
   AND a.cover_user_id IS NOT NULL AND a.cover_user_id <> me ORDER BY a.starts_at DESC LIMIT 1;
  tell := coalesce(cover, owner, app_private.ws_supervisor(ws, me));
  told := CASE WHEN tell IS NULL THEN NULL WHEN tell = cover THEN 'cover' WHEN tell = owner THEN 'owner' ELSE 'manager' END;
  SELECT coalesce(nullif(u.name_en, ''), u.name_ar), coalesce(nullif(u.name_ar, ''), u.name_en) INTO mine_en, mine_ar FROM public.users u WHERE u.id = me;
  who := coalesce(nullif(c->>'client_name', ''), c->>'phone_number');
  IF tell IS NOT NULL AND tell <> me THEN
    PERFORM app_private.lz_notify(tell, 'colleague_visit',
      mine_en || CASE told WHEN 'owner' THEN ' received your client ' WHEN 'cover' THEN ' received a client of the colleague you cover: ' ELSE ' received a client who has no owner: ' END || who,
      'استقبل ' || mine_ar || CASE told WHEN 'owner' THEN ' عميلك ' WHEN 'cover' THEN ' عميلاً لدى زميلك الذي تنوب عنه: ' ELSE ' عميلاً بلا مسؤول: ' END || who,
      concat_ws(' · ', nullif(project_name, ''), 'The visit is recorded on this client.'), concat_ws(' · ', nullif(project_name, ''), 'سُجلت الزيارة على هذا العميل.'),
      '/model/clients/' || seen.client_id, 'colleague_visit:' || p_visit, now());
  ELSE told := NULL;
  END IF;
  RETURN jsonb_build_object('status', 'saved', 'visit_id', p_visit, 'told', told);
END $$;
REVOKE ALL ON FUNCTION public.app_sales_colleague_visit(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_sales_colleague_visit(uuid, text, jsonb) TO authenticated;

-- 3. The owner a manager chooses for a new client.
CREATE OR REPLACE FUNCTION public.app_sales_owner_choices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE followup uuid;
BEGIN
  IF NOT app_private.sales_member() OR NOT app_private.has('sales', 'clients.reassign') THEN RETURN '[]'::jsonb; END IF;
  followup := app_private.sales_task_type_id(app_private.workspace_of_kind('sales'), 'followup');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'name_ar', coalesce(nullif(u.name_ar, ''), u.name_en),
      'name_en', coalesce(nullif(u.name_en, ''), u.name_ar)) ORDER BY u.name_en, u.id), '[]'::jsonb)
    FROM public.users u WHERE u.is_active AND app_private.sales_routable(u.id, followup));
END $$;
REVOKE ALL ON FUNCTION public.app_sales_owner_choices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_sales_owner_choices() TO authenticated;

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
SELECT pg_temp.fn_patch('app_private.sales_save(uuid,uuid,jsonb,uuid,integer)',
  $p$THEN RAISE EXCEPTION 'Permanent ownership is assigned automatically'; END IF;$p$,
  $p$THEN RAISE EXCEPTION 'Permanent ownership is assigned automatically'; END IF;
 IF nullif(app_private.sales_id(p_data->'client_owner'),'') IS NOT NULL AND NOT app_private.sales_routable(app_private.lz_uuid(app_private.sales_id(p_data->'client_owner')),app_private.sales_task_type_id(app_private.workspace_of_kind('sales'),'followup')) THEN RAISE EXCEPTION 'Choose an active sales employee as the owner'; END IF;$p$);

COMMIT;
