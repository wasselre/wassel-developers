-- Flow names after deployed recheck 1 (DBW-3): two flows of one workspace cannot share a name compared without case, outer
-- spaces or repeated spaces inside it ("Rent  collection" is "rent collection"). Replaces the trigger function only.

CREATE OR REPLACE FUNCTION control_private.hq_flow_title_unique() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hq_dev_flows o WHERE o.workspace = NEW.workspace AND o.id <> NEW.id
      AND lower(regexp_replace(btrim(o.title), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(NEW.title), '\s+', ' ', 'g'))) THEN
    RAISE EXCEPTION 'flow_exists' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
