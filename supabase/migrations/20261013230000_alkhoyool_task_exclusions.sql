-- Test numbers never get tasks (owner, 2026-10-13; docs/bot-call-tasks.md).
-- Staff test the bot and the phones from their own numbers (Abdulrahman:
-- 0554107812, 0583947511). A follow-up task for a client on a listed number —
-- from any source: the bot, calls, WhatsApp requests, call results, or by hand
-- — is born cancelled ("test_number") and unassigned, so no one is notified
-- and it never enters a queue. Listing a number cancels its open tasks.
-- Sales managers keep the list in Settings → Sales → Bot call tasks.
BEGIN;

CREATE TABLE public.alk_task_exclusions (
  phone text PRIMARY KEY CHECK (phone ~ '^[0-9]{8,15}$'),
  label text CHECK (label IS NULL OR char_length(label) <= 80),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.alk_task_exclusions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_task_exclusions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_task_exclusions TO service_role;
INSERT INTO public.alk_task_exclusions(phone, label) VALUES ('966554107812', 'Abdulrahman (test)'), ('966583947511', 'Abdulrahman (test)');

-- Whether a follow-up's client (its phone or other phone) or the task's own phone is listed.
CREATE FUNCTION alkhoyool_private.task_excluded(p jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c jsonb; cid text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alk_task_exclusions) THEN RETURN false; END IF;
  IF public.ksa_phone_canon(p->>'client_phone') IN (SELECT phone FROM public.alk_task_exclusions) THEN RETURN true; END IF;
  cid := CASE jsonb_typeof(p->'client_id') WHEN 'array' THEN p->'client_id'->>0 ELSE p->>'client_id' END;
  IF coalesce(cid, '') !~ '^[0-9a-f-]{36}$' THEN RETURN false; END IF;
  SELECT r.data INTO c FROM public.records r WHERE r.id = cid::uuid;
  RETURN c IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_task_exclusions x
    WHERE x.phone IN (public.ksa_phone_canon(c->>'phone_number'), public.ksa_phone_canon(c->>'other_phone')));
END $$;

-- Runs after the other BEFORE triggers (the sales guard has already checked the write).
CREATE FUNCTION alkhoyool_private.task_exclusion_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NEW; END IF;
  IF coalesce(NEW.data->>'followup_status', 'open') IN ('completed', 'skipped') THEN RETURN NEW; END IF;
  IF NOT alkhoyool_private.task_excluded(NEW.data) THEN RETURN NEW; END IF;
  NEW.data := NEW.data || jsonb_build_object('sales_rep', NULL, 'followup_status', 'cancelled',
    'cancel_reason', CASE WHEN coalesce(NEW.data->>'followup_status', 'open') = 'cancelled' THEN coalesce(NEW.data->>'cancel_reason', 'test_number') ELSE 'test_number' END,
    'cancelled_at', coalesce(NEW.data->'cancelled_at', to_jsonb(now())));
  RETURN NEW;
END $$;
CREATE TRIGGER zzzz_alk_task_exclusion BEFORE INSERT OR UPDATE ON public.records FOR EACH ROW
  EXECUTE FUNCTION alkhoyool_private.task_exclusion_guard();

-- The bot's call requests say so instead of making a (cancelled) task.
ALTER TABLE public.alk_bot_call_requests DROP CONSTRAINT alk_bot_call_requests_outcome_check;
ALTER TABLE public.alk_bot_call_requests ADD CONSTRAINT alk_bot_call_requests_outcome_check CHECK (outcome IN ('task_created', 'task_updated',
  'recently_called', 'has_appointment', 'disabled', 'capture_off', 'no_evidence', 'no_client', 'error', 'test_number'));

DO $patch$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('alkhoyool_private.bot_call_apply(jsonb)'::regprocedure);
  IF position('-- Already handled:' IN src) = 0 THEN RAISE EXCEPTION 'bot_call_apply anchor not found'; END IF;
  src := replace(src, '  -- Already handled:', '  -- A test number never gets a task.
  IF outcome IS NULL AND (v_wa IN (SELECT phone FROM public.alk_task_exclusions) OR v_reg IN (SELECT phone FROM public.alk_task_exclusions)
     OR public.ksa_phone_canon(c->>''phone_number'') IN (SELECT phone FROM public.alk_task_exclusions)) THEN
    outcome := ''test_number'';
  END IF;

  -- Already handled:');
  EXECUTE src;
END $patch$;

-- Listing a number cancels its clients' open tasks now (the guard does the rest).
CREATE FUNCTION alkhoyool_private.task_exclusion_sweep(p_phone text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('alk.sales_reassigning', 'true', true);
  UPDATE public.records f SET data = f.data || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'test_number', 'cancelled_at', now(), 'sales_rep', NULL)
   WHERE f.model_id = (SELECT id FROM public.models WHERE name = 'followups')
     AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     AND (public.ksa_phone_canon(f.data->>'client_phone') = p_phone
       OR alkhoyool_private.sales_id(f.data->'client_id') IN (SELECT r.id::text FROM public.records r JOIN public.models m ON m.id = r.model_id
            WHERE m.name = 'clients' AND p_phone IN (public.ksa_phone_canon(r.data->>'phone_number'), public.ksa_phone_canon(r.data->>'other_phone'))));
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('alk.sales_reassigning', 'false', true);
  RETURN n;
END $$;

-- Sales managers: list, add (cancels open tasks), remove.
CREATE FUNCTION public.alk_task_exclusions_save(p_workspace uuid, p_action text, p_phone text, p_label text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); v text := public.ksa_phone_canon(p_phone); n integer := 0;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace AND kind = 'sales';
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown Sales workspace'; END IF;
  PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
  IF p_action NOT IN ('add', 'remove') THEN RAISE EXCEPTION 'Unknown action %', p_action; END IF;
  IF coalesce(v, '') !~ '^[0-9]{8,15}$' THEN RAISE EXCEPTION 'invalid_phone'; END IF;
  IF p_action = 'add' THEN
    INSERT INTO public.alk_task_exclusions(phone, label, created_by) VALUES (v, left(nullif(btrim(coalesce(p_label, '')), ''), 80), me)
    ON CONFLICT (phone) DO UPDATE SET label = coalesce(excluded.label, public.alk_task_exclusions.label);
    n := alkhoyool_private.task_exclusion_sweep(v);
  ELSE
    DELETE FROM public.alk_task_exclusions WHERE phone = v;
  END IF;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (me, w.id, 'task_exclusion_' || p_action, jsonb_build_object('phone', v, 'label', p_label, 'cancelled', n));
  RETURN public.alk_bot_calls(w.id) || jsonb_build_object('cancelled', n);
END $$;

-- The Bot call tasks settings also return the list.
DO $patch$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.alk_bot_calls(uuid)'::regprocedure);
  IF position('''capture_on'', alkhoyool_private.capture_on(w.id, now()),' IN src) = 0 THEN RAISE EXCEPTION 'alk_bot_calls anchor not found'; END IF;
  src := replace(src, '''capture_on'', alkhoyool_private.capture_on(w.id, now()),', '''capture_on'', alkhoyool_private.capture_on(w.id, now()),
    ''test_numbers'', coalesce((SELECT jsonb_agg(jsonb_build_object(''phone'', x.phone, ''label'', x.label, ''created_at'', x.created_at) ORDER BY x.created_at)
      FROM public.alk_task_exclusions x), ''[]''::jsonb),');
  EXECUTE src;
END $patch$;

REVOKE ALL ON FUNCTION alkhoyool_private.task_excluded(jsonb), alkhoyool_private.task_exclusion_guard(), alkhoyool_private.task_exclusion_sweep(text),
  public.alk_task_exclusions_save(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_task_exclusions_save(uuid, text, text, text) TO authenticated, service_role;

-- Today's open tasks on the listed numbers.
SELECT alkhoyool_private.task_exclusion_sweep(phone) FROM public.alk_task_exclusions;

COMMIT;
