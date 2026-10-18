-- Visit times with their offset (2026-10-18), as 20261018170000 did for
-- appointment times.
--
-- The visit forms prefilled a UTC time (the date picker showed it three hours
-- early) and saved a picked time without an offset ("2026-10-18T19:00"), which
-- the engine casts with ::timestamptz, as UTC: the one-visit-per-day rule
-- (sales_guard), the visit-to-appointment match (sales_effects) and the visit
-- day in reports would be three hours off. The forms now prefill and save
-- Riyadh time with its offset.
--
-- Trigger aa_alk_record_time_visits (before aa_alk_sales_guard): a visit's
-- scheduled_datetime written any other way (the generic record form, a UTC "Z"
-- time) is saved as workspace wall clock with its offset
-- ("YYYY-MM-DDTHH:MM:SS+03:00", alkhoyool_private.appointment_text). A value
-- that is not a time is left for the guard. Other models are untouched.
--
-- No existing value changes: on 2026-10-18 the 282 visits had 262 times with
-- "+03:00" and 20 empty, none in another form. The check below fails the
-- migration if that is no longer true, so it never runs without its rewrite.
-- sales_effects is not replaced.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.record_time_offset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
-- TG_ARGV[0]: the model; TG_ARGV[1]: its time field.
DECLARE field text := TG_ARGV[1]; v text := btrim(NEW.data->>TG_ARGV[1]); fixed text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = TG_ARGV[0]) THEN RETURN NEW; END IF;
  IF v !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' THEN RETURN NEW; END IF;
  BEGIN
    fixed := alkhoyool_private.appointment_text(v, alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales')));
  EXCEPTION WHEN others THEN
    RETURN NEW; -- not a time: the sales guard refuses it
  END;
  IF fixed IS DISTINCT FROM NEW.data->>field THEN
    NEW.data := jsonb_set(NEW.data, ARRAY[field], to_jsonb(fixed));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.record_time_offset() FROM PUBLIC;

DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
              WHERE m.name = 'visits' AND nullif(btrim(r.data->>'scheduled_datetime'), '') IS NOT NULL
                AND r.data->>'scheduled_datetime' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$') THEN
    RAISE EXCEPTION 'Visit times without an offset exist: rewrite them in this migration first';
  END IF;
END $check$;

DROP TRIGGER IF EXISTS aa_alk_record_time_visits ON public.records;
CREATE TRIGGER aa_alk_record_time_visits BEFORE INSERT OR UPDATE ON public.records
  FOR EACH ROW WHEN ((NEW.data->>'scheduled_datetime') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$')
  EXECUTE FUNCTION alkhoyool_private.record_time_offset('visits', 'scheduled_datetime');

COMMIT;
