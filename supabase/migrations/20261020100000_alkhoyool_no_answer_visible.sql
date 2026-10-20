-- «لا يوجد رد» with the main call results (owner, 2026-10-20).
--
-- On the after-visit call and the cancelled-reservation follow-up, «لا يوجد رد»
-- was a secondary result behind «نتائج أخرى», so a rep who could not reach the
-- client had nothing to press. It is now a main result on both (catalog
-- `secondary` removed; its next action is unchanged). One catalog version row.
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));

DO $catalog$
DECLARE live jsonb; edited jsonb; errs text[];
BEGIN
  SELECT catalog INTO live FROM public.alk_sales_policy WHERE id;
  SELECT jsonb_set(live, '{followup_types}', jsonb_agg(
    CASE WHEN t->>'type' IN ('follow_up_call_after_visit', 'cancelled_reservation_follow_up') THEN jsonb_set(t, '{allowed_outcomes}', (
      SELECT jsonb_agg(CASE WHEN o->>'value' = 'no_answer' THEN o - 'secondary' ELSE o END ORDER BY n)
        FROM jsonb_array_elements(t->'allowed_outcomes') WITH ORDINALITY x(o, n)))
    ELSE t END ORDER BY i))
    INTO edited FROM jsonb_array_elements(live->'followup_types') WITH ORDINALITY z(t, i);
  errs := alkhoyool_private.sales_catalog_validate(edited);
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The sales catalog with «لا يوجد رد» visible is invalid: %', array_to_string(errs, '; '); END IF;
  IF edited IS DISTINCT FROM live THEN
    UPDATE public.alk_sales_policy SET catalog = edited WHERE id;
    INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
    VALUES (edited, NULL, '«لا يوجد رد» a main result on after-visit and cancelled-reservation calls (owner, migration 20261020100000)');
  END IF;
END $catalog$;

COMMIT;
