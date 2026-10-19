-- Rebook from the calls after an appointment (owner, 2026-10-19).
--
-- A missed-appointment call («استعادة موعد فائت») offered «تمت إعادة الجدولة»
-- last; reps recorded «لا يزال مهتمًا» with the new day in the notes, which
-- creates a booking call instead of moving the appointment (Faisal, 18 Oct).
-- Catalog edits (one version row, validated):
--  - no_show_recovery_call: «تمت إعادة الجدولة» (moves the missed appointment
--    to the new time, with its reminders) is the first result.
--  - follow_up_call_after_visit: a new «تم حجز موعد» result for another visit,
--    completed by booking it from the task (requires appointment_created,
--    as on a booking call; sales_complete_from_appointment finds it).
-- The task page (FollowUpWorkspacePage) shows the appointment and the actions
-- that go with it: on these calls «حجز موعد» moves the task's appointment
-- instead of creating a second one.
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));

DO $catalog$
DECLARE live jsonb; edited jsonb; errs text[]; recovery_order text[] := ARRAY['rescheduled', 'still_interested', 'recontact_later', 'no_answer', 'not_interested'];
BEGIN
  SELECT catalog INTO live FROM public.alk_sales_policy WHERE id;
  SELECT jsonb_set(live, '{followup_types}', jsonb_agg(
    CASE
      WHEN t->>'type' = 'no_show_recovery_call' THEN jsonb_set(t, '{allowed_outcomes}', (
        SELECT jsonb_agg(o ORDER BY coalesce(array_position(recovery_order, o->>'value'), 100), n)
          FROM jsonb_array_elements(t->'allowed_outcomes') WITH ORDINALITY x(o, n)))
      WHEN t->>'type' = 'follow_up_call_after_visit' AND NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements(t->'allowed_outcomes') o WHERE o->>'value' = 'appointment_booked') THEN jsonb_set(t, '{allowed_outcomes}', (
        SELECT jsonb_agg(o ORDER BY n) FROM (
          SELECT o, CASE WHEN n = 1 THEN 1 ELSE n + 1 END AS n FROM jsonb_array_elements(t->'allowed_outcomes') WITH ORDINALITY x(o, n)
          UNION ALL
          SELECT jsonb_build_object('value', 'appointment_booked', 'requires', jsonb_build_object('actual_datetime', true, 'appointment_created', true),
            'next_action_preview', jsonb_build_object('kind', 'book_appointment', 'note_ar', 'حجز زيارة أخرى → متابعات تأكيد', 'note_en', 'Book another visit → confirmation follow-ups')), 2
        ) y))
      ELSE t END ORDER BY i))
    INTO edited FROM jsonb_array_elements(live->'followup_types') WITH ORDINALITY z(t, i);
  errs := alkhoyool_private.sales_catalog_validate(edited);
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The sales catalog with rebooking from calls is invalid: %', array_to_string(errs, '; '); END IF;
  IF edited IS DISTINCT FROM live THEN
    UPDATE public.alk_sales_policy SET catalog = edited WHERE id;
    INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
    VALUES (edited, NULL, 'Rebook from the calls after an appointment (owner, migration 20261019100000)');
  END IF;
END $catalog$;

COMMIT;
