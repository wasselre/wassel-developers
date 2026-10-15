-- Change history for sales records (owner, 2026-10-15: "every record in the
-- app should be traceable"). Clients, tasks, appointments, visits,
-- reservations and calls were edited in place with only their latest state
-- kept (a client changed up to 41 times, a task 17). From now on every create,
-- change and delete is kept here: which fields changed, their value before and
-- after, who did it (or the system) and when. Past changes cannot be recovered.
--
-- Safety: the trigger never blocks a write (any error is swallowed), stores
-- only changed fields, and skips fields other triggers recompute on every
-- touch (configurable in alk_history_models). Reading follows the record's
-- own access: a person sees the history of records they may see.
BEGIN;

CREATE TABLE public.alk_history_models (
  model_name text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  ignore_keys text[] NOT NULL DEFAULT '{}'
);
INSERT INTO public.alk_history_models (model_name, ignore_keys) VALUES
  ('clients', ARRAY['last_activity_at', 'next_action_type', 'next_action_due_at', 'next_followup_id', 'lifecycle_health', 'project_candidates']),
  ('followups', ARRAY[]::text[]),
  ('appointments', ARRAY[]::text[]),
  ('visits', ARRAY['rating_token']),
  ('reservations', ARRAY[]::text[]),
  ('phone_calls', ARRAY['ai_summary', 'maqsam_payload', 'transcription_text', 'maqsam_segments', 'sentiment', 'maqsam_summary_ar',
                        'maqsam_summary_en', 'recording_url', '_maqsam_import', 'maqsam_recording_status', 'maqsam_auto_tags', 'maqsam_flags']);

CREATE TABLE public.alk_record_history (
  id bigserial PRIMARY KEY,
  record_id uuid NOT NULL,
  model_name text NOT NULL,
  client_id uuid,
  op text NOT NULL CHECK (op IN ('create', 'update', 'delete')),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id uuid,
  version integer,
  changed text[] NOT NULL DEFAULT '{}',
  before jsonb,
  after jsonb
);
CREATE INDEX alk_record_history_record ON public.alk_record_history (record_id, at);
CREATE INDEX alk_record_history_client ON public.alk_record_history (client_id, at) WHERE client_id IS NOT NULL;
CREATE INDEX alk_record_history_model_at ON public.alk_record_history (model_name, at);

ALTER TABLE public.alk_history_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_record_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_history_models, public.alk_record_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_history_models, public.alk_record_history TO service_role;
GRANT USAGE ON SEQUENCE public.alk_record_history_id_seq TO service_role;

-- A uuid from text, or NULL (ids inside record data are text).
CREATE FUNCTION alkhoyool_private.as_uuid(v text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v::uuid END $$;

-- The client a record belongs to.
CREATE FUNCTION alkhoyool_private.record_client_id(p_model text, p_id uuid, p_data jsonb) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  SELECT CASE p_model
    WHEN 'clients' THEN p_id
    WHEN 'phone_calls' THEN alkhoyool_private.as_uuid(public._link_client_id_of(p_data))
    ELSE alkhoyool_private.as_uuid(alkhoyool_private.sales_id(p_data->'client_id')) END $$;

CREATE FUNCTION alkhoyool_private.record_history_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  m text; cfg public.alk_history_models; o jsonb; n jsonb; keys text[];
BEGIN
  SELECT name INTO m FROM public.models WHERE id = coalesce(NEW.model_id, OLD.model_id);
  SELECT * INTO cfg FROM public.alk_history_models WHERE model_name = m AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  BEGIN
    o := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE OLD.data END;
    n := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE NEW.data END;
    SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO keys
      FROM (SELECT jsonb_object_keys(o) AS k UNION SELECT jsonb_object_keys(n)) z
     WHERE (o->k) IS DISTINCT FROM (n->k) AND NOT (k = ANY (cfg.ignore_keys));
    IF TG_OP = 'UPDATE' AND cardinality(keys) = 0 THEN RETURN NULL; END IF;
    INSERT INTO public.alk_record_history (record_id, model_name, client_id, op, actor_user_id, version, changed, before, after)
    VALUES (coalesce(NEW.id, OLD.id), m,
            alkhoyool_private.record_client_id(m, coalesce(NEW.id, OLD.id), CASE WHEN TG_OP = 'DELETE' THEN OLD.data ELSE NEW.data END),
            CASE TG_OP WHEN 'INSERT' THEN 'create' ELSE lower(TG_OP) END, alkhoyool_private.app_user_id(), CASE WHEN TG_OP = 'DELETE' THEN OLD.version ELSE NEW.version END, keys,
            CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE (SELECT jsonb_object_agg(k, o->k) FROM unnest(keys) k WHERE o ? k) END,
            CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE (SELECT jsonb_object_agg(k, n->k) FROM unnest(keys) k WHERE n ? k) END);
  EXCEPTION WHEN OTHERS THEN
    NULL; -- history must never stop a save
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_record_history AFTER INSERT OR UPDATE OR DELETE ON public.records
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.record_history_capture();

-- Whether the caller may see this client (the same rule as the sales record lists).
CREATE FUNCTION alkhoyool_private.can_see_client(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  SELECT alkhoyool_private.is_foundation_administrator()
      OR (alkhoyool_private.sales_member() AND (alkhoyool_private.sales_reads_all()
          OR EXISTS (SELECT 1 FROM public.records r WHERE r.id = p_client AND alkhoyool_private.sales_record_access(r.model_id, r.id, r.data)))) $$;

-- A record's history (newest first), with the person's name.
CREATE FUNCTION public.alk_record_history_for(p_record uuid, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE c uuid;
BEGIN
  SELECT client_id INTO c FROM public.alk_record_history WHERE record_id = p_record ORDER BY at DESC LIMIT 1;
  IF c IS NULL THEN
    SELECT alkhoyool_private.record_client_id(m.name, r.id, r.data) INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_record;
  END IF;
  IF c IS NULL OR NOT alkhoyool_private.can_see_client(c) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', h.at, 'op', h.op, 'model', h.model_name, 'changed', h.changed, 'before', h.before, 'after', h.after,
      'by', coalesce((SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = h.actor_user_id), 'system'))
      ORDER BY h.at DESC, h.id DESC)
    FROM (SELECT * FROM public.alk_record_history WHERE record_id = p_record ORDER BY at DESC, id DESC LIMIT greatest(1, least(p_limit, 1000))) h), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.as_uuid(text), alkhoyool_private.record_client_id(text, uuid, jsonb), alkhoyool_private.record_history_capture(),
  alkhoyool_private.can_see_client(uuid), public.alk_record_history_for(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.as_uuid(text), alkhoyool_private.record_client_id(text, uuid, jsonb), alkhoyool_private.can_see_client(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.alk_record_history_for(uuid, integer) TO authenticated, service_role;

COMMIT;
