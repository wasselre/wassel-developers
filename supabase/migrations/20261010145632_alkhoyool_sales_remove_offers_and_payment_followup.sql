-- Sales catalog cleanup (owner decisions, 2026-10-10), forward-only:
-- * Price offers leave the sales journey: the offer_follow_up task type, every
--   request_offer outcome, the offer_issued milestone, offer context blocks
--   and every stage/supersede reference to offers are removed from the LIVE
--   catalog. Production has no offer records and no offer follow-up tasks.
-- * reservation_payment_follow_up is retired: the Reservation process
--   (reservation_document_follow_up) replaces it wherever it was referenced
--   (stages, supersede lists, the confirmed-without-a-payment-method task and
--   the financing "cancel the purchase" step). Production has no such tasks.
-- * A cancelled or expired reservation (milestone reservation_closed) leads
--   back to the after-visit call the next day when the live catalog has no
--   task of its own there (process "Reservation" → "After the visit").
-- Every other live edit is preserved: the catalog is edited in place, never
-- replaced by the seed. The result must pass the editor's validator.
-- Both task types are deactivated (history keeps its rows and labels), the
-- validator no longer accepts create_offer or offer_issued, and issuing a
-- legacy offer no longer creates a follow-up. The engine already tolerates a
-- missing offer_issued milestone: an offer record only updates the client's
-- status and creates no task.
-- Nothing is sent, scheduled or activated. See docs/level-zero.md
-- ("Sales process canvases") and docs/sales/process.md.
BEGIN;

-- ---------------------------------------------------------------- the edit
-- A list of follow-up types without offers (and without duplicates once the
-- retired payment follow-up became the document follow-up). Anything that is
-- not a list (e.g. supersedes "all") is returned unchanged.
CREATE FUNCTION alkhoyool_private.sales_types_without_offers(a jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN jsonb_typeof(a) IS DISTINCT FROM 'array' THEN a ELSE coalesce((
  SELECT jsonb_agg(to_jsonb(d.v) ORDER BY d.o) FROM (
    SELECT z.v, min(z.ord) AS o FROM jsonb_array_elements_text(a) WITH ORDINALITY z(v, ord) WHERE z.v <> 'offer_follow_up' GROUP BY z.v) d), '[]'::jsonb) END $$;

-- The catalog without price offers and without the retired payment
-- follow-up. Pure: the same input always gives the same output, and a
-- catalog that is already clean comes back unchanged.
CREATE FUNCTION alkhoyool_private.sales_catalog_without_offers(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, alkhoyool_private, pg_temp
AS $$
DECLARE c jsonb; t jsonb; types jsonb := '[]'; s jsonb; stages jsonb := '[]'; ms jsonb := '{}'; m record; o jsonb; outs jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR jsonb_typeof(p->'followup_types') IS DISTINCT FROM 'array' THEN RETURN p; END IF;
  -- 1. The two task types leave the catalog.
  c := jsonb_set(p, '{followup_types}', coalesce((SELECT jsonb_agg(x ORDER BY i) FROM jsonb_array_elements(p->'followup_types') WITH ORDINALITY y(x, i)
    WHERE coalesce(x->>'type','') NOT IN ('offer_follow_up','reservation_payment_follow_up')), '[]'::jsonb));
  -- 2. Wherever the payment follow-up was referenced, the document follow-up takes over.
  c := replace(c::text, '"reservation_payment_follow_up"', '"reservation_document_follow_up"')::jsonb;
  -- 3. Follow-up types: no request_offer outcome, no offer context blocks, no offer supersedes.
  FOR t IN SELECT value FROM jsonb_array_elements(c->'followup_types') LOOP
    IF jsonb_typeof(t) = 'object' THEN
      IF jsonb_typeof(t->'allowed_outcomes') = 'array' THEN
        SELECT coalesce(jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'supersedes' THEN jsonb_set(x, '{supersedes}', alkhoyool_private.sales_types_without_offers(x->'supersedes')) ELSE x END ORDER BY i), '[]'::jsonb)
          INTO outs FROM jsonb_array_elements(t->'allowed_outcomes') WITH ORDINALITY y(x, i) WHERE coalesce(x->>'value','') <> 'request_offer';
        t := jsonb_set(t, '{allowed_outcomes}', outs);
      END IF;
      IF jsonb_typeof(t->'system_outcomes') = 'array' THEN
        SELECT coalesce(jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'supersedes' THEN jsonb_set(x, '{supersedes}', alkhoyool_private.sales_types_without_offers(x->'supersedes')) ELSE x END ORDER BY i), '[]'::jsonb)
          INTO outs FROM jsonb_array_elements(t->'system_outcomes') WITH ORDINALITY y(x, i) WHERE coalesce(x->>'value','') <> 'request_offer';
        t := jsonb_set(t, '{system_outcomes}', outs);
      END IF;
      IF jsonb_typeof(t->'context_blocks') = 'array' THEN
        t := jsonb_set(t, '{context_blocks}', coalesce((SELECT jsonb_agg(x ORDER BY i) FROM jsonb_array_elements(t->'context_blocks') WITH ORDINALITY y(x, i)
          WHERE coalesce(x #>> '{}','') NOT IN ('offer_details','offer_readiness')), '[]'::jsonb));
      END IF;
    END IF;
    types := types || jsonb_build_array(t);
  END LOOP;
  c := jsonb_set(c, '{followup_types}', types);
  -- 4. Stages list no offer follow-up (and the document follow-up once).
  IF jsonb_typeof(c->'stages') = 'array' THEN
    FOR s IN SELECT value FROM jsonb_array_elements(c->'stages') LOOP
      IF jsonb_typeof(s) = 'object' AND s ? 'followup_types' THEN s := jsonb_set(s, '{followup_types}', alkhoyool_private.sales_types_without_offers(s->'followup_types')); END IF;
      stages := stages || jsonb_build_array(s);
    END LOOP;
    c := jsonb_set(c, '{stages}', stages);
  END IF;
  -- 5. Milestones: no offer_issued, no offer supersedes; a closed reservation
  --    leads back to the after-visit call when it creates nothing of its own.
  IF jsonb_typeof(c->'milestones') = 'object' THEN
    FOR m IN SELECT key, value FROM jsonb_each(c->'milestones') WHERE key <> 'offer_issued' LOOP
      o := m.value;
      IF jsonb_typeof(o) = 'object' AND o ? 'supersedes' THEN o := jsonb_set(o, '{supersedes}', alkhoyool_private.sales_types_without_offers(o->'supersedes')); END IF;
      IF m.key = 'reservation_closed' AND jsonb_typeof(o) = 'object' AND coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(o->'creates') = 'array' THEN o->'creates' END), 0) = 0
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(c->'followup_types') x WHERE x->>'type' = 'follow_up_call_after_visit') THEN
        o := o || '{"creates":[{"type":"follow_up_call_after_visit","key":"closed","delay_days":1}]}'::jsonb;
      END IF;
      ms := ms || jsonb_build_object(m.key, o);
    END LOOP;
    c := jsonb_set(c, '{milestones}', ms);
  END IF;
  RETURN c;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_types_without_offers(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_catalog_without_offers(jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- validator
-- create_offer and offer_issued are no longer catalog vocabulary. Only these
-- list entries change; the latest bodies (20261010023419) are kept.
DO $validator$
DECLARE d text; old_text text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'sales_check_action';
  old_text := '''schedule_recontact'',''create_offer'',''start_sequence''';
  IF d IS NULL OR position(old_text IN d) = 0 THEN RAISE EXCEPTION 'Next-action kinds not found in sales_check_action'; END IF;
  EXECUTE replace(d, old_text, '''schedule_recontact'',''start_sequence''');
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'sales_catalog_validate';
  old_text := '''visit_recorded'',''offer_issued'',''reservation_created''';
  IF d IS NULL OR position(old_text IN d) = 0 THEN RAISE EXCEPTION 'Milestone keys not found in sales_catalog_validate'; END IF;
  EXECUTE replace(d, old_text, '''visit_recorded'',''reservation_created''');
END $validator$;

-- ---------------------------------------------------------------- inventory
-- Issuing a (legacy) price offer no longer creates an offer follow-up task.
-- Only that condition changes; the latest body (20261010023419 with the entry
-- check of 20261010033907) is kept.
DO $inventory$
DECLARE d text; old_text text := 'IF fm IS NOT NULL AND kind=''offer'' THEN';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'inventory_action';
  IF d IS NULL THEN RETURN; END IF;
  IF position(old_text IN d) = 0 THEN RAISE EXCEPTION 'Legacy offer follow-up not found in inventory_action'; END IF;
  EXECUTE replace(d, old_text, 'IF fm IS NOT NULL AND kind=''offer'' AND false THEN');
END $inventory$;

-- ---------------------------------------------------------------- task types, catalog, timings
DO $cleanup$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); live jsonb; cleaned jsonb; errs text[]; cfg jsonb;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  SELECT catalog, config INTO live, cfg FROM public.alk_sales_policy WHERE id;
  IF live IS NULL THEN RETURN; END IF;
  -- History keeps the rows; nothing can route or create these types any more.
  UPDATE public.alk_task_types SET active = false
   WHERE workspace_id = ws AND key IN ('offer_follow_up','reservation_payment_follow_up') AND active;
  cleaned := alkhoyool_private.sales_catalog_without_offers(live);
  IF cleaned::text ~ '"(offer_follow_up|reservation_payment_follow_up|create_offer|offer_issued|request_offer)"' THEN
    RAISE EXCEPTION 'The live sales catalog still refers to price offers or the payment follow-up after the cleanup (a live edit uses them); reconcile it in Settings first: %',
      (SELECT string_agg(DISTINCT m[1], ', ') FROM regexp_matches(cleaned::text, '"(offer_follow_up|reservation_payment_follow_up|create_offer|offer_issued|request_offer)"', 'g') m);
  END IF;
  -- Timings may not name a type the catalog no longer has.
  cfg := cfg
    || jsonb_build_object('live_response_types', alkhoyool_private.sales_types_without_offers(
         (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(coalesce(cfg->'live_response_types', '[]'::jsonb)) x WHERE x #>> '{}' <> 'reservation_payment_follow_up')))
    || jsonb_build_object('live_response_new_only', alkhoyool_private.sales_types_without_offers(
         (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(coalesce(cfg->'live_response_new_only', '[]'::jsonb)) x WHERE x #>> '{}' <> 'reservation_payment_follow_up')))
    || CASE WHEN cfg->>'backstop_followup_type' IN ('offer_follow_up','reservation_payment_follow_up') THEN '{"backstop_followup_type":"whatsapp_follow_up"}'::jsonb ELSE '{}'::jsonb END
    || CASE WHEN cfg->>'backstop_no_show_type' IN ('offer_follow_up','reservation_payment_follow_up') THEN '{"backstop_no_show_type":"no_show_recovery_call"}'::jsonb ELSE '{}'::jsonb END;
  IF cleaned IS DISTINCT FROM live THEN
    UPDATE public.alk_sales_policy SET catalog = cleaned WHERE id;
  END IF;
  UPDATE public.alk_sales_policy SET config = alkhoyool_private.sales_policy_normalize(cfg) WHERE id AND config IS DISTINCT FROM alkhoyool_private.sales_policy_normalize(cfg);
  errs := alkhoyool_private.sales_catalog_validate(cleaned);
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The cleaned sales catalog is invalid: %', array_to_string(errs, '; '); END IF;
  IF cleaned IS DISTINCT FROM live THEN
    INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
    VALUES (cleaned, NULL, 'Price offers removed and the reservation payment follow-up retired (migration 20261010145632)');
  END IF;
END $cleanup$;

NOTIFY pgrst, 'reload schema';
COMMIT;
