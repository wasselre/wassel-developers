-- A client who says no for a real reason is Lost, not "Not qualified" (owner, 13 Dec 2026).
--
-- Until now «غير مهتم» on six follow-up types (booking call, WhatsApp, confirmation, missed visit, call result and
-- evening introduction) moved every client to «غير مؤهل», whatever the employee chose as the loss reason. So a buyer
-- who refused the price was counted with wrong numbers. Now the reason decides:
--  - not serious, wrong number, duplicate: «غير مؤهل», as before;
--  - any other reason, a company's own included: «خاسر».
-- After a visit and after a cancelled reservation the result was already «خاسر» for every reason; that stays.
--
-- 1. The catalog learns one new setting, client_update_preview.stage_by_lost_reason {reason: stage}, used by
--    sales_next_action and checked by sales_check_outcome. Both are patched in place, so earlier fixes stay.
-- 2. The catalog takes it only where an outcome still has the standard rule. A company's own edit is left alone.
-- 3. app_private.client_wants_to_buy: a lost client who wants to buy but the offer did not fit. The same reasons are
--    in src/lib/salesProcess/lostReasons.ts; lostReasons.test.ts keeps the two lists equal.
--    The job that notes which projects a client asks about (client_interest_detect_links) skips Lost clients but not
--    Not qualified ones; it keeps including these buyers.
-- 4. This file moves no client: a migration carries no change to business rows. It creates
--    app_private.not_interested_lost_fix(p_apply), which a maintainer runs once per company after the release. Alone it
--    counts the clients the old rule put in «غير مؤهل» although their reason was real; with p_apply it moves them to
--    «خاسر». Only the stage changes: status, reason, date and open tasks stay, and each move is in the client's change
--    history (app_record_history). Until it runs, those clients still read «غير مؤهل».
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;
SELECT pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));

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

-- 1. The engine and its validator.
SELECT pg_temp.fn_patch('app_private.sales_next_action(jsonb,uuid,timestamptz)',
  $p$  stage := recipe->'client_update_preview'->>'stage';$p$,
  $p$  stage := coalesce(nullif(recipe->'client_update_preview'->'stage_by_lost_reason'->>(p_data->>'lost_reason'), ''),
    recipe->'client_update_preview'->>'stage');$p$);

SELECT pg_temp.fn_patch('app_private.sales_check_outcome(jsonb,text,text[],text[],text[],text[])',
  $p$x WHERE x NOT IN ('stage','status','note_ar','note_en')) THEN$p$,
  $p$x WHERE x NOT IN ('stage','stage_by_lost_reason','status','note_ar','note_en')) THEN$p$,
  $p$client_update_preview has stage, status and notes only$p$,
  $p$client_update_preview has stage, stage_by_lost_reason, status and notes only$p$,
  $p$      e := e || format('%s: unknown stage "%s"', path, o->'client_update_preview'->>'stage');
    END IF;$p$,
  $p$      e := e || format('%s: unknown stage "%s"', path, o->'client_update_preview'->>'stage');
    END IF;
    IF jsonb_typeof(o->'client_update_preview') = 'object' AND o->'client_update_preview' ? 'stage_by_lost_reason' THEN
      IF jsonb_typeof(o->'client_update_preview'->'stage_by_lost_reason') <> 'object' THEN
        e := e || format('%s: stage_by_lost_reason must list a stage for each loss reason', path);
      ELSE
        IF (o->'requires'->'lost_reason') IS DISTINCT FROM 'true'::jsonb OR nullif(o->'client_update_preview'->>'stage','') IS NULL THEN
          e := e || format('%s: stage_by_lost_reason needs a required loss reason and a stage for the other reasons', path); END IF;
        IF EXISTS (SELECT 1 FROM jsonb_each(o->'client_update_preview'->'stage_by_lost_reason') r
            WHERE char_length(r.key) NOT BETWEEN 1 AND 60 OR jsonb_typeof(r.value) <> 'string' OR NOT (r.value #>> '{}') = ANY (p_stages)) THEN
          e := e || format('%s: stage_by_lost_reason has an unknown stage', path); END IF;
      END IF;
    END IF;$p$);

-- 2. The catalog: only outcomes that still have the standard rule.
DO $catalog$
DECLARE live jsonb; edited jsonb; errs text[];
BEGIN
  SELECT catalog INTO live FROM public.app_sales_policy WHERE id;
  SELECT jsonb_set(live, '{followup_types}', jsonb_agg(jsonb_set(t, '{allowed_outcomes}', (
      SELECT jsonb_agg(CASE WHEN o->>'value' = 'not_interested' AND o->'client_update_preview' = '{"stage":"غير مؤهل","status":"غير مهتم"}'::jsonb
                             AND o->'requires'->'lost_reason' = 'true'::jsonb
          THEN jsonb_set(o, '{client_update_preview}', '{"stage":"خاسر","status":"غير مهتم",
            "stage_by_lost_reason":{"not_serious":"غير مؤهل","invalid_number":"غير مؤهل","duplicate":"غير مؤهل"}}'::jsonb)
          ELSE o END ORDER BY n)
        FROM jsonb_array_elements(t->'allowed_outcomes') WITH ORDINALITY x(o, n))) ORDER BY i))
    INTO edited FROM jsonb_array_elements(live->'followup_types') WITH ORDINALITY z(t, i);
  errs := app_private.sales_catalog_validate(edited);
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The sales catalog with the stage by loss reason is invalid: %', array_to_string(errs, '; '); END IF;
  IF edited IS DISTINCT FROM live THEN
    UPDATE public.app_sales_policy SET catalog = edited WHERE id;
    INSERT INTO public.app_sales_policy_versions(catalog, saved_by, note)
    VALUES (edited, NULL, 'Not interested: the loss reason decides between Lost and Not qualified (owner, migration 20261213200000)');
  END IF;
END $catalog$;

-- 3. One place that says who still wants to buy. Never null; callers do their own access check.
CREATE OR REPLACE FUNCTION app_private.client_wants_to_buy(p_client jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_client->>'client_stage' = 'خاسر'
    AND coalesce(p_client->>'is_retired', 'false') <> 'true'
    AND p_client->>'lost_reason' IN ('price', 'location', 'unit_not_suitable', 'timing_issue', 'financing_issue'), false)
$$;
REVOKE ALL ON FUNCTION app_private.client_wants_to_buy(jsonb) FROM PUBLIC, anon, authenticated;

-- Those who still want to buy keep being read for the projects they ask about, as before this change.
-- Nothing sends a message from this list today. The old CRM registered its clients in project companies' portals and
-- wrote to their officers (docs/product/port-ledger.md, ED-74, deferred). If that is ever built, whether these lost
-- clients take part needs the owner's own decision.
SELECT pg_temp.fn_patch('public.client_interest_detect_links(integer)',
  $p$AND COALESCE(cl.data->>'client_stage', '') NOT IN ('خاسر', 'مغلق ناجح', 'يريد إيجار')$p$,
  $p$AND (COALESCE(cl.data->>'client_stage', '') NOT IN ('خاسر', 'مغلق ناجح', 'يريد إيجار') OR app_private.client_wants_to_buy(cl.data))$p$);

-- 4. Clients already recorded under the old rule: count them, or move them all or none. Run by hand, never from here.
--      SELECT app_private.not_interested_lost_fix();      -- {"count": n, "moved": 0, "clients": [ids]}
--      SELECT app_private.not_interested_lost_fix(true);  -- {"count": n, "moved": n, "clients": [ids]}
CREATE OR REPLACE FUNCTION app_private.not_interested_lost_fix(p_apply boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, public, app_private, pg_temp SET lock_timeout = '5s' AS $$
DECLARE moving uuid[]; moved int := 0; logged int; clients uuid := (SELECT id FROM public.models WHERE name = 'clients');
  cancels boolean := EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.records'::regclass AND tgname = 'records_supersede_followups' AND tgenabled <> 'D');
BEGIN
  IF p_apply THEN PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0)); END IF;
  -- The result that set the stage: the client's latest task with a loss reason. A wrong number or a duplicate stays.
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO moving FROM public.records c
   CROSS JOIN LATERAL (
     SELECT f.data FROM public.records f JOIN public.models m ON m.id = f.model_id AND m.name = 'followups'
      WHERE app_private.sales_id(f.data->'client_id') = c.id::text AND f.data->>'followup_status' = 'completed' AND nullif(f.data->>'lost_reason', '') IS NOT NULL
      ORDER BY coalesce(nullif(f.data->>'actual_datetime', '')::timestamptz, f.created_at) DESC, f.created_at DESC LIMIT 1) last
   WHERE c.model_id = clients AND c.data->>'client_stage' = 'غير مؤهل'
     AND last.data->>'call_result' = 'not_interested'
     AND last.data->>'lost_reason' NOT IN ('not_serious', 'invalid_number', 'duplicate');
  IF p_apply AND cardinality(moving) > 0 THEN
    -- Where records_supersede_followups is on, moving to a closed stage cancels the client's open tasks; it can also
    -- start workflows. Nothing happened to these clients today, so neither may run: only the stage is put right.
    IF cancels THEN ALTER TABLE public.records DISABLE TRIGGER records_supersede_followups; END IF;
    PERFORM set_config('wassell.system_write', 'not_interested_lost', true);
    UPDATE public.records SET data = data || '{"client_stage":"خاسر"}'::jsonb WHERE id = ANY (moving);
    GET DIAGNOSTICS moved = ROW_COUNT;
    PERFORM set_config('wassell.system_write', '', true);
    IF cancels THEN ALTER TABLE public.records ENABLE TRIGGER records_supersede_followups; END IF;
    -- The history never stops a save, so check here that every move was written down.
    SELECT count(DISTINCT h.record_id) INTO logged FROM public.app_record_history h
     WHERE h.record_id = ANY (moving) AND h.at >= now() AND 'client_stage' = ANY (h.changed) AND h.after->>'client_stage' = 'خاسر';
    IF logged <> moved OR moved <> cardinality(moving) THEN
      RAISE EXCEPTION 'Not interested: % clients to move, % moved, % in the change history', cardinality(moving), moved, logged; END IF;
  END IF;
  RETURN jsonb_build_object('count', cardinality(moving), 'moved', moved, 'clients', to_jsonb(moving));
END $$;
REVOKE ALL ON FUNCTION app_private.not_interested_lost_fix(boolean) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
