-- Answered inbound calls credited to the person on the inbound-calls duty
-- (owner, 2026-10-11). Maqsam names no agent for calls answered on a
-- forwarded mobile (its segments say "external"): none of the 308 answered
-- inbound Maqsam calls has an agent. When Maqsam names nobody, the call is
-- credited to whoever held the inbound_calls duty at that moment — only when
-- exactly one person held it (several holders: nobody can tell who answered,
-- so it stays unassigned) and only while capture is on (the duty roster did
-- not exist before go-live, so older calls are left as they are).
--
-- The phone_calls record gets agent_name = that person (and agent_credit =
-- 'duty:inbound_calls' for traceability); the call_logs row gets
-- agent_user_id / agent_name. A credit is kept when the importer rewrites the
-- record later. Calls Maqsam attributes, unanswered calls and outbound calls
-- are never touched.
BEGIN;

CREATE FUNCTION alkhoyool_private.call_duty_holder(p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ids uuid[];
BEGIN
  IF ws IS NULL OR p_at IS NULL OR NOT alkhoyool_private.capture_on(ws, p_at) THEN RETURN NULL; END IF;
  SELECT array_agg(DISTINCT h.user_id) INTO ids FROM alkhoyool_private.duty_holders(ws, 'inbound_calls', p_at) h WHERE h.user_id IS NOT NULL;
  IF coalesce(array_length(ids, 1), 0) <> 1 THEN RETURN NULL; END IF;
  RETURN ids[1];
END $$;

-- phone_calls records (Maqsam import): answered inbound, no agent named.
CREATE FUNCTION alkhoyool_private.call_record_duty_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE u uuid; at timestamptz;
BEGIN
  IF NEW.data->>'maqsam_state' IS DISTINCT FROM 'serviced' OR coalesce(NEW.data->>'maqsam_agents', '') <> ''
     OR coalesce(NEW.data->>'agent_name', '') <> '' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.data->>'agent_credit' = 'duty:inbound_calls' AND coalesce(OLD.data->>'agent_name', '') <> '' THEN
    NEW.data := NEW.data || jsonb_build_object('agent_name', OLD.data->>'agent_name', 'agent_credit', 'duty:inbound_calls');
    RETURN NEW;
  END IF;
  BEGIN at := (NEW.data->>'call_time')::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN NEW; END;
  u := alkhoyool_private.call_duty_holder(at);
  IF u IS NOT NULL THEN
    NEW.data := NEW.data || jsonb_build_object('agent_name', u::text, 'agent_credit', 'duty:inbound_calls');
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- never block an import
END $$;
CREATE TRIGGER ac_alk_call_duty_credit BEFORE INSERT OR UPDATE OF data ON public.records
  FOR EACH ROW WHEN (NEW.data->>'provider' = 'maqsam' AND NEW.data->>'direction' = 'inbound')
  EXECUTE FUNCTION alkhoyool_private.call_record_duty_credit();

-- call_logs (the Level Zero capture reads agent_user_id).
CREATE FUNCTION alkhoyool_private.call_log_duty_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE u uuid;
BEGIN
  IF NEW.agent_user_id IS NOT NULL OR NEW.status IS DISTINCT FROM 'completed' THEN RETURN NEW; END IF;
  u := alkhoyool_private.call_duty_holder(coalesce(NEW.pickup_time, NEW.creation_time));
  IF u IS NOT NULL THEN
    NEW.agent_user_id := u;
    NEW.agent_name := coalesce(NEW.agent_name, (SELECT coalesce(nullif(x.name_ar, ''), x.name_en) FROM public.users x WHERE x.id = u));
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;
CREATE TRIGGER ac_alk_call_log_duty_credit BEFORE INSERT OR UPDATE ON public.call_logs
  FOR EACH ROW WHEN (NEW.provider = 'maqsam' AND NEW.direction = 'inbound' AND NEW.agent_user_id IS NULL)
  EXECUTE FUNCTION alkhoyool_private.call_log_duty_credit();

REVOKE ALL ON FUNCTION alkhoyool_private.call_duty_holder(timestamptz), alkhoyool_private.call_record_duty_credit(),
  alkhoyool_private.call_log_duty_credit() FROM PUBLIC, anon, authenticated;

-- Calls answered since capture went on (the trigger re-evaluates each one).
UPDATE public.records r SET data = r.data
 WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'phone_calls')
   AND r.data->>'provider' = 'maqsam' AND r.data->>'direction' = 'inbound' AND r.data->>'maqsam_state' = 'serviced'
   AND coalesce(r.data->>'maqsam_agents', '') = '' AND coalesce(r.data->>'agent_name', '') = ''
   AND r.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}'
   AND alkhoyool_private.call_duty_holder((r.data->>'call_time')::timestamptz) IS NOT NULL;
UPDATE public.call_logs c SET agent_user_id = NULL
 WHERE c.provider = 'maqsam' AND c.direction = 'inbound' AND c.status = 'completed' AND c.agent_user_id IS NULL
   AND alkhoyool_private.call_duty_holder(coalesce(c.pickup_time, c.creation_time)) IS NOT NULL;

COMMIT;
