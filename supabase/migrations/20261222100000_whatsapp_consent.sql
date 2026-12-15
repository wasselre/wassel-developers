-- WhatsApp consent «جهات الاتصال والموافقات» (study https://claude.ai/artifact/LybGj53kY5XXXxzPtQVuS5, owner decision 2,
-- docs/whatsapp/workspace.md): each customer's agreement to marketing is recorded with how it was given, its wording,
-- who recorded it and when, and marketing messages reach only customers who agreed. Service messages are unchanged.
--
--   * app_whatsapp_opt_ins: one row per conversation, the current agreement. A person records it from the chat
--     (Sales or this workspace); the customer's START word records it too. Their STOP, or a person, withdraws it.
--     app_whatsapp_consent_log keeps every change, never rewritten.
--   * Agreed (app_private.wa_marketing_consent): an opt-in not withdrawn, no stop, and marketing not turned off at
--     WhatsApp (Meta's 131050). The opt-in is needed only while the company setting «اشتراط موافقة مسجلة للرسائل
--     التسويقية» (app_whatsapp_consent_settings.require_opt_in) is on; a stop and Meta's 131050 count in both modes.
--     Its first value (coordinator, 15 Dec; owner may choose the other): on for a company with no WhatsApp line or
--     conversation yet (a new company built from this chain), off for one that already has them, so no running
--     company's marketing audience drops to nothing the day it is released. The section shows, while it is off, how
--     many conversations have no agreement on record.
--   * A broadcast whose template is MARKETING takes only agreed customers: the audience (its count, the estimate and
--     scheduling: consent_required), and the claim again at each turn ('no_consent'). A flow's marketing step skips
--     the others (api/_lib/whatsappCloud/flows.ts, app_whatsapp_marketing_consent).
--   * Three keys: whatsapp.consent.view (the section), whatsapp.consent.manage (record or withdraw an agreement, set
--     the stop words and the company setting), and Sales conversations.consent_record (record or withdraw one from a
--     chat the person may open, for salespeople who get the customer's agreement on a call or in the chat). Seeded so
--     no one loses what they had: view to whoever sees chats or campaigns here, manage to whoever sends campaigns and to
--     the twins of Sales roles that send in chats, consent_record to every Sales role that sends in chats.
--   * A withdrawn agreement (or a person's record that the customer does not want marketing) leaves them out in both
--     modes of the setting, as a stop does.
--
-- Backward compatible and replayable: new tables and functions, guarded seeding, text patches skipped once applied.
-- No company data is written. Imported or existing customers are not marked as agreed (decision 2).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the keys
DO $consent$
DECLARE v_module_col boolean := EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module');
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.consent.view') THEN
    RETURN;
  END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('whatsapp.consent.view', 'whatsapp', false, false, 'See customers'' WhatsApp consent: who agreed to marketing and who asked to stop',
     'عرض موافقات العملاء على التسويق ومن طلب إيقاف الرسائل في واتساب', 60),
    ('whatsapp.consent.manage', 'whatsapp', false, false, 'Record or withdraw a customer''s agreement to marketing, and set the stop words',
     'تسجيل موافقة العميل على التسويق أو سحبها، وضبط كلمات الإيقاف', 61);
  IF v_module_col THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module FROM public.app_permission_catalog o
     WHERE n.key IN ('whatsapp.consent.view', 'whatsapp.consent.manage') AND o.key = 'whatsapp.inbox.view'$sql$;
  END IF;
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT rp.role_id, 'whatsapp.consent.view', 'all' FROM public.app_workspace_role_permissions rp
   WHERE rp.permission_key IN ('whatsapp.inbox.view', 'whatsapp.broadcasts.view', 'whatsapp.broadcasts.send')
  ON CONFLICT (role_id, permission_key) DO NOTHING;
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT x.role_id, k.key, 'all' FROM (
    SELECT rp.role_id FROM public.app_workspace_role_permissions rp WHERE rp.permission_key = 'whatsapp.broadcasts.send'
    UNION
    SELECT t.id FROM public.app_workspace_roles t
      JOIN public.app_workspaces w ON w.id = t.workspace_id AND w.kind = 'whatsapp'
      JOIN public.app_workspace_role_permissions rp ON rp.role_id = t.follows_role_id AND rp.permission_key = 'conversations.send'
  ) x CROSS JOIN (VALUES ('whatsapp.consent.manage'), ('whatsapp.consent.view')) k(key)
  ON CONFLICT (role_id, permission_key) DO NOTHING;
END $consent$;

DO $consent_record$
DECLARE v_module_col boolean := EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module');
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'conversations.consent_record') THEN
    RETURN;
  END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('conversations.consent_record', 'sales', false, false,
     'Record or withdraw a customer''s agreement to marketing from a chat they can open',
     'تسجيل موافقة العميل على التسويق أو سحبها من المحادثة',
     coalesce((SELECT c.sort + 1 FROM public.app_permission_catalog c WHERE c.key = 'conversations.send'), 999));
  IF v_module_col THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module FROM public.app_permission_catalog o
     WHERE n.key = 'conversations.consent_record' AND o.key = 'conversations.send'$sql$;
  END IF;
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT rp.role_id, 'conversations.consent_record', 'all' FROM public.app_workspace_role_permissions rp
   WHERE rp.permission_key = 'conversations.send'
  ON CONFLICT (role_id, permission_key) DO NOTHING;
END $consent_record$;

-- ---------------------------------------------------------------- the record
CREATE TABLE IF NOT EXISTS public.app_whatsapp_opt_ins (
  chat_wid text PRIMARY KEY CHECK (length(chat_wid) BETWEEN 3 AND 120),
  chat_record_id uuid,
  -- How they agreed: in the chat, on a call, in person, in writing (a signed form), or by sending the START word.
  how text NOT NULL CHECK (how IN ('chat', 'call', 'in_person', 'written', 'keyword', 'declined')),
  -- What they agreed to, in the words they were given. A START word needs none.
  wording text CHECK (wording IS NULL OR length(btrim(wording)) BETWEEN 3 AND 500),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  opted_in_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  withdrawn_how text CHECK (withdrawn_how IN ('person', 'stop')),
  withdrawn_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- 'declined': no agreement ever, a person recorded that the customer does not want marketing (always withdrawn).
  CONSTRAINT app_whatsapp_opt_ins_wording CHECK (how IN ('keyword', 'declined') OR wording IS NOT NULL),
  CONSTRAINT app_whatsapp_opt_ins_declined CHECK (how <> 'declined' OR withdrawn_at IS NOT NULL),
  CONSTRAINT app_whatsapp_opt_ins_withdrawn CHECK ((withdrawn_at IS NULL) = (withdrawn_how IS NULL))
);
CREATE INDEX IF NOT EXISTS app_whatsapp_opt_ins_record_idx ON public.app_whatsapp_opt_ins(chat_record_id);
CREATE INDEX IF NOT EXISTS app_whatsapp_opt_ins_at_idx ON public.app_whatsapp_opt_ins(opted_in_at DESC);

CREATE TABLE IF NOT EXISTS public.app_whatsapp_consent_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_wid text NOT NULL,
  chat_record_id uuid,
  action text NOT NULL CHECK (action IN ('agreed', 'withdrawn')),
  how text NOT NULL,
  wording text,
  done_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_whatsapp_consent_log_chat_idx ON public.app_whatsapp_consent_log(chat_wid, at DESC);

ALTER TABLE public.app_whatsapp_opt_ins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_whatsapp_consent_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_opt_ins, public.app_whatsapp_consent_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_opt_ins, public.app_whatsapp_consent_log TO authenticated;
GRANT ALL ON public.app_whatsapp_opt_ins, public.app_whatsapp_consent_log TO service_role;
-- Only for a conversation the person may open, whatever else they hold (as the marketing-off record).
DROP POLICY IF EXISTS app_whatsapp_opt_ins_read ON public.app_whatsapp_opt_ins;
CREATE POLICY app_whatsapp_opt_ins_read ON public.app_whatsapp_opt_ins FOR SELECT TO authenticated
  USING ((SELECT app_private.has('whatsapp', 'whatsapp.consent.view') OR app_private.has('whatsapp', 'whatsapp.consent.manage')
            OR app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send') OR app_private.has('sales', 'conversations.view'))
         AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));
DROP POLICY IF EXISTS app_whatsapp_consent_log_read ON public.app_whatsapp_consent_log;
CREATE POLICY app_whatsapp_consent_log_read ON public.app_whatsapp_consent_log FOR SELECT TO authenticated
  USING ((SELECT app_private.has('whatsapp', 'whatsapp.consent.view') OR app_private.has('whatsapp', 'whatsapp.consent.manage'))
         AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));

-- Every change, as it happened.
CREATE OR REPLACE FUNCTION app_private.wa_consent_logged() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.withdrawn_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.withdrawn_at IS NULL) THEN
    INSERT INTO public.app_whatsapp_consent_log(chat_wid, chat_record_id, action, how, done_by, at)
    VALUES (NEW.chat_wid, NEW.chat_record_id, 'withdrawn', NEW.withdrawn_how, NEW.withdrawn_by, NEW.withdrawn_at);
  ELSIF NEW.withdrawn_at IS NULL AND (TG_OP = 'INSERT' OR OLD.withdrawn_at IS NOT NULL OR OLD.opted_in_at IS DISTINCT FROM NEW.opted_in_at) THEN
    INSERT INTO public.app_whatsapp_consent_log(chat_wid, chat_record_id, action, how, wording, done_by, at)
    VALUES (NEW.chat_wid, NEW.chat_record_id, 'agreed', NEW.how, NEW.wording, NEW.recorded_by, NEW.opted_in_at);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_consent_logged() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_consent_logged ON public.app_whatsapp_opt_ins;
CREATE TRIGGER wa_consent_logged AFTER INSERT OR UPDATE ON public.app_whatsapp_opt_ins
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_consent_logged();

-- ---------------------------------------------------------------- the company setting
CREATE TABLE IF NOT EXISTS public.app_whatsapp_consent_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  require_opt_in boolean NOT NULL,
  version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.app_whatsapp_consent_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_consent_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_consent_settings TO service_role;
-- On for a company that has no WhatsApp line or conversation yet, off for one that has (see the header).
INSERT INTO public.app_whatsapp_consent_settings(id, require_opt_in)
SELECT true, NOT (EXISTS (SELECT 1 FROM public.app_whatsapp_connections)
  OR EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'chats'))
ON CONFLICT (id) DO NOTHING;

-- Whether marketing needs a recorded agreement. No row reads as on.
CREATE OR REPLACE FUNCTION app_private.wa_consent_required() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT require_opt_in FROM public.app_whatsapp_consent_settings WHERE id), true)
$$;
REVOKE ALL ON FUNCTION app_private.wa_consent_required() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_consent_required() TO authenticated, service_role;

-- Agreed to marketing now. Runs as the caller: a person learns it only for a conversation they may open.
CREATE OR REPLACE FUNCTION app_private.wa_marketing_consent(p_chat_wid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (EXISTS (SELECT 1 FROM public.app_whatsapp_opt_ins i WHERE i.chat_wid = p_chat_wid AND i.withdrawn_at IS NULL)
          OR (NOT app_private.wa_consent_required()
              AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_ins i WHERE i.chat_wid = p_chat_wid AND i.withdrawn_at IS NOT NULL)))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid)
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off m WHERE m.chat_wid = p_chat_wid AND m.back_at IS NULL)
$$;
REVOKE ALL ON FUNCTION app_private.wa_marketing_consent(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_marketing_consent(text) TO authenticated, service_role;

-- The flows' check, for the server.
CREATE OR REPLACE FUNCTION public.app_whatsapp_marketing_consent(p_chat_wid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.wa_marketing_consent(p_chat_wid)
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_marketing_consent(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_marketing_consent(text) TO service_role;

-- Whether a template is a marketing one, by its line's account, name and language. Says nothing else.
CREATE OR REPLACE FUNCTION app_private.wa_template_marketing(p_session text, p_name text, p_language text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT t.category = 'MARKETING' FROM public.app_whatsapp_cloud_lines l
    JOIN public.app_whatsapp_templates t ON t.waba_id = l.waba_id AND t.name = p_name AND t.language = p_language
   WHERE l.session_name = p_session LIMIT 1), false)
$$;
REVOKE ALL ON FUNCTION app_private.wa_template_marketing(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_template_marketing(text, text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------- recording and withdrawing
CREATE OR REPLACE FUNCTION app_private.wa_consent_set(p_chat_wid text, p_agree boolean, p_how text, p_wording text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_by uuid := app_private.app_user_id(); v_record uuid; r public.app_whatsapp_opt_ins;
BEGIN
  IF v_by IS NULL OR NOT (app_private.has('whatsapp', 'whatsapp.consent.manage') OR app_private.has('sales', 'conversations.consent_record')) THEN
    RAISE EXCEPTION 'Recording consent needs its own permission' USING ERRCODE = '42501';
  END IF;
  v_record := (app_private.wa_chat_records(p_chat_wid))[1];
  IF p_agree THEN
    IF p_how IS NULL OR p_how NOT IN ('chat', 'call', 'in_person', 'written') THEN RAISE EXCEPTION 'How they agreed is required' USING ERRCODE = 'WS422'; END IF;
    IF length(btrim(coalesce(p_wording, ''))) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'What they agreed to is required' USING ERRCODE = 'WS422'; END IF;
    -- A stop is ended only by the customer's START or the way back in the chat, never by recording an agreement.
    IF EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid) THEN
      RAISE EXCEPTION 'The customer asked to stop messages' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_whatsapp_opt_ins AS i (chat_wid, chat_record_id, how, wording, recorded_by, opted_in_at)
    VALUES (p_chat_wid, v_record, p_how, btrim(p_wording), v_by, now())
    ON CONFLICT (chat_wid) DO UPDATE SET chat_record_id = coalesce(EXCLUDED.chat_record_id, i.chat_record_id), how = EXCLUDED.how,
      wording = EXCLUDED.wording, recorded_by = EXCLUDED.recorded_by, opted_in_at = EXCLUDED.opted_in_at,
      withdrawn_at = NULL, withdrawn_how = NULL, withdrawn_by = NULL
    RETURNING * INTO r;
  ELSE
    UPDATE public.app_whatsapp_opt_ins SET withdrawn_at = now(), withdrawn_how = 'person', withdrawn_by = v_by
     WHERE chat_wid = p_chat_wid AND withdrawn_at IS NULL RETURNING * INTO r;
    IF NOT FOUND THEN
      -- No agreement on record: the customer does not want marketing. Kept as a declined row, which leaves them out
      -- while the company does not require an agreement too.
      IF EXISTS (SELECT 1 FROM public.app_whatsapp_opt_ins i WHERE i.chat_wid = p_chat_wid) THEN
        RAISE EXCEPTION 'Already recorded as not wanting marketing' USING ERRCODE = 'WS409';
      END IF;
      INSERT INTO public.app_whatsapp_opt_ins(chat_wid, chat_record_id, how, recorded_by, opted_in_at, withdrawn_at, withdrawn_how, withdrawn_by)
      VALUES (p_chat_wid, v_record, 'declined', v_by, now(), now(), 'person', v_by)
      RETURNING * INTO r;
    END IF;
  END IF;
  RETURN to_jsonb(r);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_consent_set(text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_consent_set(text, boolean, text, text) TO authenticated;

-- The person's own doors: read as them, so only a conversation they may open (the same answer for one that does
-- not exist), as the way back after a stop does.
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_record(p_chat_wid text, p_how text, p_wording text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = ANY (app_private.wa_chat_records(p_chat_wid))) THEN
    RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.wa_consent_set(p_chat_wid, true, p_how, p_wording);
END $$;
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_withdraw(p_chat_wid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = ANY (app_private.wa_chat_records(p_chat_wid))) THEN
    RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.wa_consent_set(p_chat_wid, false, NULL, NULL);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_consent_record(text, text, text), public.app_whatsapp_consent_withdraw(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_consent_record(text, text, text), public.app_whatsapp_consent_withdraw(text) TO authenticated;

-- Their STOP withdraws it; their START records it.
CREATE OR REPLACE FUNCTION app_private.wa_consent_on_stop() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_whatsapp_opt_ins SET withdrawn_at = coalesce(NEW.opted_out_at, now()), withdrawn_how = 'stop', withdrawn_by = NEW.recorded_by
   WHERE chat_wid = NEW.chat_wid AND withdrawn_at IS NULL;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_consent_on_stop() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_consent_on_stop ON public.app_whatsapp_opt_outs;
CREATE TRIGGER wa_consent_on_stop AFTER INSERT ON public.app_whatsapp_opt_outs FOR EACH ROW EXECUTE FUNCTION app_private.wa_consent_on_stop();

CREATE OR REPLACE FUNCTION app_private.wa_consent_on_start() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.how = 'keyword' THEN
    INSERT INTO public.app_whatsapp_opt_ins AS i (chat_wid, chat_record_id, how, wording, recorded_by, opted_in_at)
    VALUES (NEW.chat_wid, NEW.chat_record_id, 'keyword', NULL, NULL, NEW.back_at)
    ON CONFLICT (chat_wid) DO UPDATE SET chat_record_id = coalesce(EXCLUDED.chat_record_id, i.chat_record_id), how = 'keyword', wording = NULL,
      recorded_by = NULL, opted_in_at = EXCLUDED.opted_in_at, withdrawn_at = NULL, withdrawn_how = NULL, withdrawn_by = NULL
     WHERE i.withdrawn_at IS NOT NULL OR i.opted_in_at < EXCLUDED.opted_in_at;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_consent_on_start() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_consent_on_start ON public.app_whatsapp_opt_backs;
CREATE TRIGGER wa_consent_on_start AFTER INSERT ON public.app_whatsapp_opt_backs FOR EACH ROW EXECUTE FUNCTION app_private.wa_consent_on_start();

-- ---------------------------------------------------------------- the section's lists
-- One list at a time: 'agreed' (current agreements), 'withdrawn', 'stopped' (asked to stop), 'marketing_off'
-- (turned marketing off at WhatsApp). Read as the person: only conversations they may open.
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_list(p_view text, p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_q text := nullif(btrim(coalesce(p_search, '')), ''); v_rows jsonb; v_counts jsonb;
BEGIN
  IF NOT (app_private.has('whatsapp', 'whatsapp.consent.view') OR app_private.has('whatsapp', 'whatsapp.consent.manage')) THEN
    RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501';
  END IF;
  IF p_view IS NULL OR p_view NOT IN ('agreed', 'withdrawn', 'stopped', 'marketing_off') THEN RAISE EXCEPTION 'Unknown list' USING ERRCODE = 'WS422'; END IF;
  WITH people AS (
    SELECT 'agreed' AS view, i.chat_wid, i.chat_record_id, i.opted_in_at AS at, i.how, i.wording, i.recorded_by AS done_by FROM public.app_whatsapp_opt_ins i
     WHERE i.withdrawn_at IS NULL
    UNION ALL
    SELECT 'withdrawn', i.chat_wid, i.chat_record_id, i.withdrawn_at, i.withdrawn_how, i.wording, i.withdrawn_by FROM public.app_whatsapp_opt_ins i
     WHERE i.withdrawn_at IS NOT NULL
    UNION ALL
    SELECT 'stopped', o.chat_wid, o.chat_record_id, o.opted_out_at, o.source, o.note, o.recorded_by FROM public.app_whatsapp_opt_outs o
    UNION ALL
    SELECT 'marketing_off', m.chat_wid, m.chat_record_id, m.off_at, 'meta', NULL, NULL FROM public.app_whatsapp_marketing_off m WHERE m.back_at IS NULL
  ), seen AS (
    SELECT p.*, r.data->>'phone' AS phone,
           nullif(btrim(coalesce(r.data->>'client_name', r.data->>'name', r.data->>'pushname', '')), '') AS name
      FROM people p JOIN public.records r ON r.id = p.chat_record_id
     WHERE v_q IS NULL OR p.chat_wid ILIKE '%' || v_q || '%' OR coalesce(r.data->>'phone', '') ILIKE '%' || v_q || '%'
        OR coalesce(r.data->>'client_name', r.data->>'name', r.data->>'pushname', '') ILIKE '%' || v_q || '%'
  )
  SELECT (SELECT coalesce(jsonb_agg(to_jsonb(x) - 'view' ORDER BY x.at DESC), '[]'::jsonb) FROM (
            SELECT * FROM seen WHERE seen.view = p_view ORDER BY seen.at DESC
             LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) OFFSET greatest(0, coalesce(p_offset, 0))) x),
         (SELECT jsonb_object_agg(v, (SELECT count(*) FROM seen WHERE seen.view = v)) FROM unnest(ARRAY['agreed', 'withdrawn', 'stopped', 'marketing_off']) v)
    INTO v_rows, v_counts;
  RETURN jsonb_build_object('rows', v_rows, 'counts', v_counts);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_consent_list(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_consent_list(text, text, integer, integer) TO authenticated;

-- One conversation's state, for the chat.
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_of(p_chat_wid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('agreed', app_private.wa_marketing_consent(p_chat_wid), 'required', app_private.wa_consent_required(),
    'opt_in', (SELECT to_jsonb(i) FROM public.app_whatsapp_opt_ins i WHERE i.chat_wid = p_chat_wid))
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_consent_of(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_consent_of(text) TO authenticated;

-- The setting, and how many of the company's conversations have no agreement on record and are not left out
-- otherwise (no stop, no withdrawal, marketing not off at WhatsApp): they receive marketing now and would not once it
-- is on. Company-wide, since the setting is (a count only, read as the definer).
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_mode() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_required boolean := app_private.wa_consent_required(); v_without integer;
BEGIN
  IF NOT (app_private.has('whatsapp', 'whatsapp.consent.view') OR app_private.has('whatsapp', 'whatsapp.consent.manage')) THEN
    RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501';
  END IF;
  SELECT count(DISTINCT r.data->>'wid') INTO v_without
    FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'chats'
   WHERE r.data->>'wid' LIKE '%@c.us'
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_ins i WHERE i.chat_wid = r.data->>'wid')
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.data->>'wid')
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off m WHERE m.chat_wid = r.data->>'wid' AND m.back_at IS NULL);
  RETURN jsonb_build_object('require_opt_in', v_required, 'without_record', v_without,
    'version', coalesce(app_private.wa_consent_settings_version(), 0));
END $$;
CREATE OR REPLACE FUNCTION app_private.wa_consent_settings_version() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT version FROM public.app_whatsapp_consent_settings WHERE id
$$;
REVOKE ALL ON FUNCTION app_private.wa_consent_settings_version() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_consent_settings_version() TO authenticated;
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_mode_save(p_require boolean, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('whatsapp', 'whatsapp.consent.manage') THEN RAISE EXCEPTION 'Changing this setting needs its own permission' USING ERRCODE = '42501'; END IF;
  IF p_require IS NULL THEN RAISE EXCEPTION 'A choice is required' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_whatsapp_consent_settings(id, require_opt_in) VALUES (true, true) ON CONFLICT (id) DO NOTHING;
  UPDATE public.app_whatsapp_consent_settings SET require_opt_in = p_require, version = version + 1, updated_at = now(),
         updated_by = app_private.app_user_id()
   WHERE id AND version = coalesce(p_version, 0);
  IF NOT FOUND THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  RETURN jsonb_build_object('require_opt_in', p_require, 'version', app_private.wa_consent_settings_version());
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_consent_mode(), public.app_whatsapp_consent_mode_save(boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_consent_mode(), public.app_whatsapp_consent_mode_save(boolean, integer) TO authenticated;

-- ---------------------------------------------------------------- the stop words
-- The company's own words beside the built-in ones (the assistant's rule settings, 20261116410000): read and saved
-- here with the consent keys. The built-in words cannot be removed (the table's check).
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_words() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('whatsapp', 'whatsapp.consent.view') OR app_private.has('whatsapp', 'whatsapp.consent.manage')) THEN
    RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_build_object('opt_out_phrases', to_jsonb(opt_out_phrases), 'opt_out_exact', to_jsonb(opt_out_exact), 'version', version)
    FROM public.app_wa_agent_rule_settings WHERE id), jsonb_build_object('opt_out_phrases', '[]'::jsonb, 'opt_out_exact', '[]'::jsonb, 'version', 0));
END $$;
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_words_save(p_phrases text[], p_exact text[], p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_phrases text[]; v_exact text[];
BEGIN
  IF NOT app_private.has('whatsapp', 'whatsapp.consent.manage') THEN RAISE EXCEPTION 'Setting the stop words needs its own permission' USING ERRCODE = '42501'; END IF;
  v_phrases := ARRAY(SELECT DISTINCT lower(btrim(w)) FROM unnest(coalesce(p_phrases, '{}')) w WHERE length(btrim(w)) BETWEEN 2 AND 60);
  v_exact := ARRAY(SELECT DISTINCT lower(btrim(w)) FROM unnest(coalesce(p_exact, '{}')) w WHERE length(btrim(w)) BETWEEN 2 AND 60);
  INSERT INTO public.app_wa_agent_rule_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
  UPDATE public.app_wa_agent_rule_settings SET opt_out_phrases = v_phrases, opt_out_exact = v_exact, version = version + 1,
         updated_at = now(), updated_by = app_private.app_user_id()
   WHERE id AND version = coalesce(p_version, 0);
  IF NOT FOUND THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  RETURN public.app_whatsapp_consent_words();
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_consent_words(), public.app_whatsapp_consent_words_save(text[], text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_consent_words(), public.app_whatsapp_consent_words_save(text[], text[], integer) TO authenticated;

-- ---------------------------------------------------------------- marketing reaches only those who agreed
-- Patch a function's live text. A pair already applied is skipped, so this file can run twice.
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    CONTINUE WHEN position(p_pairs[i + 1] IN def) > 0;
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- The audience: consent_required takes only those who agreed, in both its branches.
SELECT pg_temp.fn_patch('app_private.whatsapp_audience(jsonb)',
  $p$p_audience ? 'resend_of' AS resend$p$,
  $p$p_audience ? 'resend_of' AS resend,
           coalesce((p_audience->>'consent_required')::boolean, false) AS consent$p$,
  $p$     AND (a.days IS NULL OR EXISTS$p$,
  $p$     AND (NOT a.consent OR app_private.wa_marketing_consent(r.data->>'wid'))
     AND (a.days IS NULL OR EXISTS$p$,
  $p$     AND app_private.wa_broadcast_resendable(a.resend_of, x.chat_wid, x.status, x.error, x.updated_at)$p$,
  $p$     AND app_private.wa_broadcast_resendable(a.resend_of, x.chat_wid, x.status, x.error, x.updated_at)
     AND (NOT a.consent OR app_private.wa_marketing_consent(x.chat_wid))$p$);

-- Scheduling and the estimate ask it of the broadcast's own template, never of what the browser sent.
SELECT pg_temp.fn_patch('public.app_whatsapp_broadcast_schedule(uuid, timestamp with time zone, integer)',
  $p$FROM app_private.whatsapp_audience(b.audience) a$p$,
  $p$FROM app_private.whatsapp_audience(b.audience || jsonb_build_object('consent_required',
         app_private.wa_template_marketing(b.session_name, b.template_name, b.template_language))) a$p$);
SELECT pg_temp.fn_patch('public.app_whatsapp_broadcast_estimate(uuid)',
  $p$SELECT audience INTO v_audience FROM public.app_whatsapp_broadcasts WHERE id = p_id;$p$,
  $p$SELECT audience || jsonb_build_object('consent_required', app_private.wa_template_marketing(session_name, template_name, template_language))
      INTO v_audience FROM public.app_whatsapp_broadcasts WHERE id = p_id;$p$);

-- The claim asks again at each turn: an agreement withdrawn after scheduling leaves them out ('no_consent').
SELECT pg_temp.fn_patch('public.app_whatsapp_broadcast_claim(integer)',
  $p$                       AND app_private.wa_broadcast_marketing(next.broadcast_id) THEN 'marketing_off' END AS reason$p$,
  $p$                       AND app_private.wa_broadcast_marketing(next.broadcast_id) THEN 'marketing_off'
                  WHEN app_private.wa_broadcast_marketing(next.broadcast_id) AND NOT app_private.wa_marketing_consent(next.chat_wid) THEN 'no_consent' END AS reason$p$,
  $p$                AND app_private.wa_broadcast_marketing(due.broadcast_id))$p$,
  $p$                AND app_private.wa_broadcast_marketing(due.broadcast_id))
       AND NOT (app_private.wa_broadcast_marketing(due.broadcast_id) AND NOT app_private.wa_marketing_consent(due.chat_wid))$p$);

-- The count before a draft is saved: how many would receive it with this template, and how many it leaves out
-- because they have not agreed to marketing.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_reach(p_audience jsonb, p_session text, p_template text, p_language text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_marketing boolean := app_private.wa_template_marketing(p_session, p_template, p_language); v_all integer; v_count integer;
BEGIN
  IF NOT (app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send')) THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = '42501'; END IF;
  SELECT count(*) INTO v_all FROM app_private.whatsapp_audience(coalesce(p_audience, '{}'::jsonb) - 'consent_required');
  IF v_marketing THEN
    SELECT count(*) INTO v_count FROM app_private.whatsapp_audience(coalesce(p_audience, '{}'::jsonb) || '{"consent_required":true}'::jsonb);
  ELSE v_count := v_all; END IF;
  RETURN jsonb_build_object('count', v_count, 'matched', v_all, 'without_consent', v_all - v_count, 'marketing', v_marketing,
    'consent_required', app_private.wa_consent_required(),
    'opted_out', (SELECT count(*) FROM public.app_whatsapp_opt_outs));
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_reach(jsonb, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_reach(jsonb, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
