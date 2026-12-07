-- The assistant's replies wait only for a real change to the customer, and a reply the chat has
-- moved past is cancelled, not failed.
--
-- Commit and delivery compared the client record's version with the one the turn was planned on.
-- But that version also goes up for bookkeeping the assistant's own chat causes: each message in or
-- out stamps last_activity_at, next_action_*, next_followup_id, lifecycle_health or
-- project_candidates on the client (the same keys app_history_models already leaves out of the
-- client's history). So the second row of a package failed after the first row was sent, and a
-- reply failed whenever the customer wrote again (seen on wd-test, 7 Dec 2026). A failed row also
-- holds every later reply in that chat until a person looks.
--
--   * wa_agent_client_fp(client): the client record without those bookkeeping keys. A job keeps it
--     (client_fp) from its claim (or its insert, for follow-up rounds), and commit stamps it again
--     after its own writes (20261207140000 holds the client locked for that). Commit and delivery
--     compare it instead of the version. Any other change (owner, stage, status, preferences,
--     name...) still holds the reply. Jobs claimed before this migration keep the version check.
--   * wa_agent_delivery_supersede: when the recheck right before sending says no because the chat
--     moved on (a new customer message, whose own turn answers), the row and the rest of its package
--     are cancelled, as delivery_claim already does for rows not yet started. The runtime calls it
--     before failing; every other refusal (a person changed the client, for one) still fails as
--     before, for a person to look at.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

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

-- What the assistant must not talk past: the client without its bookkeeping keys.
CREATE FUNCTION app_private.wa_agent_client_fp(p_client uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT md5((r.data - ARRAY['last_activity_at','next_action_type','next_action_due_at','next_followup_id','lifecycle_health','project_candidates'])::text)
 FROM public.records r WHERE r.id=p_client
$$;

-- True when the job's client changed in a way that matters.
CREATE FUNCTION app_private.wa_agent_client_changed(p_job public.app_wa_agent_jobs, p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
 SELECT CASE WHEN p_job.client_fp IS NULL THEN coalesce(p_job.client_version<>(SELECT r.version FROM public.records r WHERE r.id=p_client),false)
   ELSE p_job.client_fp IS DISTINCT FROM app_private.wa_agent_client_fp(p_client) END
$$;

ALTER TABLE public.app_wa_agent_jobs ADD COLUMN client_fp text;

-- Stamped wherever a job starts: its insert (follow-up rounds) and each claim (a new token).
CREATE FUNCTION app_private.wa_agent_jobs_client_fp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
BEGIN
 IF TG_OP='INSERT' OR NEW.token IS DISTINCT FROM OLD.token THEN
  NEW.client_fp:=app_private.wa_agent_client_fp((SELECT c.client_id FROM public.app_wa_agent_conversations c WHERE c.session=NEW.session AND c.chat_wid=NEW.chat_wid));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER app_wa_agent_jobs_client_fp BEFORE INSERT OR UPDATE OF token ON public.app_wa_agent_jobs
 FOR EACH ROW EXECUTE FUNCTION app_private.wa_agent_jobs_client_fp();

SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$ OR j.client_version<>(SELECT r.version FROM public.records r WHERE id=c.client_id) OR$p$,
  $p$ OR app_private.wa_agent_client_changed(j,c.client_id) OR$p$,
  $p$UPDATE public.app_wa_agent_jobs SET client_version=(SELECT r.version FROM public.records r WHERE r.id=c.client_id) WHERE id=j.id;$p$,
  $p$UPDATE public.app_wa_agent_jobs SET client_version=(SELECT r.version FROM public.records r WHERE r.id=c.client_id),client_fp=app_private.wa_agent_client_fp(c.client_id) WHERE id=j.id;$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_delivery_ready(uuid,uuid)',
  $p$ OR j.client_version<>(SELECT version FROM public.records WHERE id=c.client_id) OR$p$,
  $p$ OR app_private.wa_agent_client_changed(j,c.client_id) OR$p$);

-- The recheck before sending said no. If that is because the chat moved on (a new customer
-- message), the reply is stale, not broken: cancel it and the rest of its package, and say so. The
-- newer turn answers. A person's change to the client still fails the row, for a person to look at.
CREATE FUNCTION app_private.wa_agent_delivery_supersede(p_id uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE o public.app_wa_agent_outbox;c public.app_wa_agent_conversations;
BEGIN
 SELECT * INTO o FROM public.app_wa_agent_outbox WHERE id=p_id;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||o.session||':'||o.chat_wid,0));
 SELECT * INTO o FROM public.app_wa_agent_outbox WHERE id=p_id AND token=p_token AND status='sending' AND provider_id IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=o.session AND chat_wid=o.chat_wid;
 IF c.version=o.conversation_version THEN RETURN false; END IF;
 UPDATE public.app_wa_agent_outbox SET status='cancelled',token=NULL,lease_until=NULL WHERE id=o.id;
 UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE job_id=o.job_id AND status='pending';
 RETURN true;
END $$;
CREATE FUNCTION public.app_wa_agent_delivery_supersede(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_delivery_supersede(p_id,p_token) $$;

REVOKE ALL ON FUNCTION app_private.wa_agent_client_fp(uuid), app_private.wa_agent_client_changed(public.app_wa_agent_jobs,uuid),
  app_private.wa_agent_jobs_client_fp(), app_private.wa_agent_delivery_supersede(uuid,uuid), public.app_wa_agent_delivery_supersede(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_agent_delivery_supersede(uuid,uuid), public.app_wa_agent_delivery_supersede(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
