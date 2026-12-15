-- WhatsApp workspace: the inbox opens its own chats, and Meta's template news reaches the people who make templates
-- (docs/whatsapp/workspace.md; coordinator decisions of 15 Dec 2026, the owner may reverse them).
--
-- 1. `whatsapp.inbox.view` opens chat rows (RV-Q3). It was a page key only: the rows were still the ones Sales
--    `conversations.view` showed, so a role made in the WhatsApp workspace (its manager) saw an empty inbox. It is now
--    scoped (own / team / all) and the database reads it: a row rule on `records` for the chats, and one on
--    `chat_messages` for their messages, the way the Sales rules read `conversations.view`. Own and team follow the
--    chat's client, as Sales does (the client's owner, an open follow-up or the latest result by them); team is the
--    person's Sales team, the only teams there are. A chat with no client opens only at «all».
--    Seeded so no role gains rows: a twin of a Sales role (follows_role_id) takes that role's `conversations.view`
--    scope, and loses the key where that role no longer holds it. A role made in this workspace keeps the scope the
--    owner gave it: that role (the WhatsApp manager) is the reason for the change.
-- 2. Meta's news about a template (approved, rejected, paused, quality, category) also goes to whoever may manage
--    templates (`whatsapp.templates.manage`), besides the people chosen to be told (BW-4). Nobody stops getting what
--    they get today. The key that chooses those people is renamed to say what it chooses now:
--    `whatsapp.alerts.manage` → `whatsapp.alerts.recipients` «اختيار من يُبلَّغ بتنبيهات واتساب», with every grant
--    copied and both old names answered from it (app_private.permission_moves).
-- 3. A number's news matches the account's only official line when no line carries that phone (RV-4), so the webhook
--    and the read name the same number and tell it once.
-- 4. A flow's marketing step skipped because the customer asked to stop is counted as such (`stop_skipped`), so the
--    flow card says it instead of «أسباب أخرى».
-- 5. «إخفاء الكل» in the header list is one call (`app_whatsapp_line_notices_read_meta`).
-- 6. The conversation's flow-skip line also answers a holder of `whatsapp.inbox.view` (as the conversation opens to them).
-- No company data. Replayable. Backward compatible: new rules only add rows a person may see; functions keep their
-- names and arguments; old key names keep answering.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- 1. the inbox key opens chat rows
UPDATE public.app_permission_catalog SET scoped = true,
  label_en = 'Open the chats in the WhatsApp workspace (own, team or all)', label_ar = 'فتح المحادثات في مساحة واتساب'
 WHERE key = 'whatsapp.inbox.view';

-- Twins see what their Sales role sees, no more. Only where the twin still has the key; a Sales role without chats
-- takes the key from its twin (its inbox showed nothing before either).
UPDATE public.app_workspace_role_permissions t SET scope = s.scope
  FROM public.app_workspace_roles r, public.app_workspace_role_permissions s
 WHERE t.permission_key = 'whatsapp.inbox.view' AND r.id = t.role_id AND r.follows_role_id IS NOT NULL
   AND s.role_id = r.follows_role_id AND s.permission_key = 'conversations.view' AND t.scope IS DISTINCT FROM s.scope;
DELETE FROM public.app_workspace_role_permissions t USING public.app_workspace_roles r
 WHERE t.permission_key = 'whatsapp.inbox.view' AND r.id = t.role_id AND r.follows_role_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions s WHERE s.role_id = r.follows_role_id AND s.permission_key = 'conversations.view');

-- The person's inbox scope, and whether a client is within it (as app_private.sales_client_scope, on this key).
CREATE OR REPLACE FUNCTION app_private.wa_inbox_scope() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.is_foundation_administrator() THEN 'all' ELSE coalesce(app_private.can('whatsapp', 'whatsapp.inbox.view'), 'none') END
$$;
CREATE OR REPLACE FUNCTION app_private.wa_inbox_client(p_client uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text := app_private.wa_inbox_scope(); me text := app_private.sales_actor()::text; owner text; people text[];
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF s NOT IN ('own', 'team') OR me IS NULL OR p_client IS NULL THEN RETURN false; END IF;
  people := CASE WHEN s = 'team' THEN ARRAY(SELECT x::text FROM app_private.team_user_ids(app_private.workspace_of_kind('sales')) x) ELSE ARRAY[me] END;
  SELECT app_private.sales_id(c.data->'client_owner') INTO owner FROM public.records c WHERE c.id = p_client;
  IF owner = ANY(people) THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.records t JOIN public.models m ON m.id = t.model_id WHERE m.name = 'followups'
           AND app_private.sales_id(t.data->'client_id') = p_client::text AND app_private.sales_id(t.data->'sales_rep') = ANY(people)
           AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress'))
      OR app_private.sales_latest_result_by(p_client::text, people);
END $$;
-- A chat's client link, as stored (a uuid, or an object holding one); anything else opens nothing.
CREATE OR REPLACE FUNCTION app_private.wa_inbox_chat(p_link jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.wa_inbox_client(CASE WHEN x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN x::uuid END)
    FROM (SELECT app_private.sales_id(p_link) AS x) v
$$;
-- The chats model, for the rule: an array so a person with no inbox key reads nothing more.
CREATE OR REPLACE FUNCTION app_private.wa_inbox_models(p_all boolean) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN (app_private.wa_inbox_scope() = 'all') = p_all AND app_private.wa_inbox_scope() <> 'none'
    THEN ARRAY(SELECT m.id FROM public.models m WHERE m.name = 'chats') ELSE '{}'::uuid[] END
$$;
REVOKE ALL ON FUNCTION app_private.wa_inbox_scope(), app_private.wa_inbox_client(uuid), app_private.wa_inbox_chat(jsonb), app_private.wa_inbox_models(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_inbox_scope(), app_private.wa_inbox_client(uuid), app_private.wa_inbox_chat(jsonb), app_private.wa_inbox_models(boolean) TO authenticated, service_role;

DROP POLICY IF EXISTS app_whatsapp_inbox_read ON public.records;
CREATE POLICY app_whatsapp_inbox_read ON public.records FOR SELECT TO authenticated
  USING (model_id = ANY ((SELECT app_private.wa_inbox_models(true))::uuid[])
      OR (model_id = ANY ((SELECT app_private.wa_inbox_models(false))::uuid[])
          AND app_private.wa_inbox_chat(data->'client_link')));
-- A chat's messages open with the chat: at «all» every message, otherwise those of a chat the person can read.
DROP POLICY IF EXISTS app_whatsapp_inbox_messages_read ON public.chat_messages;
CREATE POLICY app_whatsapp_inbox_messages_read ON public.chat_messages FOR SELECT TO authenticated
  USING ((SELECT app_private.wa_inbox_scope()) = 'all'
      OR ((SELECT app_private.wa_inbox_scope()) IN ('own', 'team')
          AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_messages.conversation_record_id)));

-- ---------------------------------------------------------------- 2. template news, and the renamed key
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
VALUES ('whatsapp.alerts.recipients', 'whatsapp', false, false,
        'Choose who is told about WhatsApp lines and Meta''s notices', 'اختيار من يُبلَّغ بتنبيهات واتساب', 24)
ON CONFLICT (key) DO NOTHING;
-- In the old key's place in Roles.
UPDATE public.app_permission_catalog n SET sort = o.sort, external = o.external
  FROM public.app_permission_catalog o WHERE n.key = 'whatsapp.alerts.recipients' AND o.key = 'whatsapp.alerts.manage';
-- The module the old key belonged to, if the catalogue has one.
DO $module$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module') THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module FROM public.app_permission_catalog o
     WHERE n.key = 'whatsapp.alerts.recipients' AND o.key = 'whatsapp.alerts.manage' AND n.module IS DISTINCT FROM o.module$sql$;
  END IF;
END $module$;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT rp.role_id, 'whatsapp.alerts.recipients', rp.scope FROM public.app_workspace_role_permissions rp WHERE rp.permission_key = 'whatsapp.alerts.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;
INSERT INTO app_private.permission_moves(from_kind, from_key, to_kind, to_key)
SELECT 'whatsapp', 'whatsapp.alerts.manage', 'whatsapp', 'whatsapp.alerts.recipients'
 WHERE EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.alerts.recipients')
ON CONFLICT DO NOTHING;
UPDATE app_private.permission_moves SET to_key = 'whatsapp.alerts.recipients'
 WHERE from_kind = 'technical' AND from_key = 'connections.alerts.manage' AND to_key = 'whatsapp.alerts.manage'
   AND EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.alerts.recipients');
-- The old name leaves only once the new one holds every grant.
DELETE FROM public.app_workspace_role_permissions WHERE permission_key = 'whatsapp.alerts.manage'
   AND EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.alerts.recipients');
DELETE FROM public.app_permission_catalog WHERE key = 'whatsapp.alerts.manage'
   AND EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.alerts.recipients');

-- Who is told of one of Meta's changes: the chosen people (or the Sales supervisor when none is chosen), and for a
-- template also every active person who may manage templates in the WhatsApp workspace.
CREATE OR REPLACE FUNCTION app_private.wa_meta_recipients(p_field text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT x.id), '{}'::uuid[]) FROM (
    SELECT unnest(app_private.whatsapp_line_recipients(app_private.workspace_of_kind('sales'))) AS id
    UNION
    SELECT u.id FROM public.users u
     WHERE p_field IN ('message_template_status_update', 'message_template_quality_update', 'template_category_update')
       AND u.is_active AND app_private.workspace_of_kind('whatsapp') IS NOT NULL
       AND app_private.user_scope(app_private.workspace_of_kind('whatsapp'), u.id, 'whatsapp.templates.manage') <> 'none') x
  WHERE x.id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app_private.wa_meta_recipients(text) FROM PUBLIC, anon, authenticated;

-- As 20261223200000, telling app_private.wa_meta_recipients(field).
CREATE OR REPLACE FUNCTION app_private.wa_meta_event_keep(p_waba text, p_field text, p_value jsonb, p_at timestamptz, p_key text, p_alert boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE w record; v_id bigint; v_value jsonb; person uuid; v_told integer := 0; v_alert boolean;
BEGIN
  v_value := CASE WHEN length(p_value::text) > 4000 THEN jsonb_build_object('trimmed', true) ELSE p_value END;
  w := app_private.wa_meta_event_words(p_field, p_value);
  v_alert := coalesce(w.alert, false) AND p_alert;
  INSERT INTO public.app_whatsapp_meta_events(waba_id, field, event, value, dedupe_key, alert, received_at)
  VALUES (p_waba, p_field, left(w.event, 80), v_value, left(p_key, 400), v_alert, coalesce(p_at, now()))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('recorded', false, 'reason', 'repeat'); END IF;
  IF v_alert THEN
    FOREACH person IN ARRAY app_private.wa_meta_recipients(p_field) LOOP
      IF app_private.lz_notify(person, 'whatsapp_meta_alert', w.title_en, w.title_ar, w.body_en, w.body_ar, w.url,
        'whatsapp_meta:' || v_id || ':' || person, coalesce(p_at, now())) THEN v_told := v_told + 1; END IF;
    END LOOP;
    IF v_told = 0 THEN RAISE WARNING 'wa_meta_event_keep: event % has nobody to tell', v_id; END IF;
    UPDATE public.app_whatsapp_meta_events SET told = v_told WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('recorded', true, 'id', v_id, 'event', w.event, 'alert', v_alert, 'told', v_told,
    'already_told', coalesce(w.alert, false) AND NOT p_alert);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_event_keep(text, text, jsonb, timestamptz, text, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- 3. a number with no phone on its line
-- As 20261223200000, then the account's only official line when no line carries that phone.
CREATE OR REPLACE FUNCTION app_private.wa_meta_number_subject(p_waba text, p_phone text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '') IS NULL THEN NULL
    ELSE coalesce((SELECT 'number:' || l.phone_number_id FROM public.app_whatsapp_cloud_lines l
                     JOIN public.app_whatsapp_connections c ON c.session_name = l.session_name
                    WHERE l.waba_id = p_waba
                      AND regexp_replace(coalesce(c.paired_phone, c.expected_phone, ''), '[^0-9]', '', 'g')
                        = regexp_replace(p_phone, '[^0-9]', '', 'g')
                    LIMIT 1),
                  (SELECT 'number:' || min(l.phone_number_id) FROM public.app_whatsapp_cloud_lines l
                    WHERE l.waba_id = p_waba AND l.phone_number_id IS NOT NULL HAVING count(*) = 1),
                  'phone:' || regexp_replace(p_phone, '[^0-9]', '', 'g')) END
$$;
REVOKE ALL ON FUNCTION app_private.wa_meta_number_subject(text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- 4. skips for a stop
ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS stop_skipped integer NOT NULL DEFAULT 0;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_whatsapp_flow_runs_skip_parts_check'
                 AND conrelid = 'public.app_whatsapp_flow_runs'::regclass) THEN
    ALTER TABLE public.app_whatsapp_flow_runs ADD CONSTRAINT app_whatsapp_flow_runs_skip_parts_check
      CHECK (stop_skipped >= 0 AND consent_skipped + off_skipped + stop_skipped <= marketing_skipped);
  END IF;
END $c$;

-- As 20261224500000, plus stop_skipped.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_run_skipped(p_run uuid, p_lease uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('marketing_off', 'no_consent', 'stopped') THEN
    RAISE EXCEPTION 'Unknown skip reason' USING ERRCODE = '22023';
  END IF;
  UPDATE public.app_whatsapp_flow_runs
     SET marketing_skipped = marketing_skipped + 1,
         consent_skipped = consent_skipped + CASE WHEN p_reason = 'no_consent' THEN 1 ELSE 0 END,
         off_skipped = off_skipped + CASE WHEN p_reason = 'marketing_off' THEN 1 ELSE 0 END,
         stop_skipped = stop_skipped + CASE WHEN p_reason = 'stopped' THEN 1 ELSE 0 END,
         last_skip_reason = p_reason,
         last_skip_at = now()
   WHERE id = p_run AND lease_token = p_lease;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_flow_run_skipped(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_flow_run_skipped(uuid, uuid, text) TO service_role;

-- As 20261224500000, plus stop_skipped.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_stats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('sales', 'automations.view') OR app_private.has('sales', 'automations.manage')) THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(s.flow_id, jsonb_build_object('started', s.started, 'live', s.live, 'done', s.done, 'handed_off', s.handed_off, 'failed', s.failed,
      'last_error', s.last_error, 'marketing_skipped', s.marketing_skipped, 'consent_skipped', s.consent_skipped, 'off_skipped', s.off_skipped,
      'stop_skipped', s.stop_skipped))
    FROM (SELECT flow_id, count(*) AS started,
                 count(*) FILTER (WHERE status IN ('running', 'waiting_reply', 'waiting_timer')) AS live,
                 count(*) FILTER (WHERE status = 'done') AS done,
                 count(*) FILTER (WHERE status = 'handed_off') AS handed_off,
                 count(*) FILTER (WHERE status = 'failed') AS failed,
                 (array_agg(last_error ORDER BY updated_at DESC) FILTER (WHERE status = 'failed'))[1] AS last_error,
                 coalesce(sum(marketing_skipped), 0) AS marketing_skipped,
                 coalesce(sum(consent_skipped), 0) AS consent_skipped,
                 coalesce(sum(off_skipped), 0) AS off_skipped,
                 coalesce(sum(stop_skipped), 0) AS stop_skipped
            FROM public.app_whatsapp_flow_runs WHERE started_at > now() - interval '30 days' GROUP BY flow_id) s), '{}'::jsonb);
END $$;

-- ---------------------------------------------------------------- 5. «إخفاء الكل» in one call
-- The person's own open Meta notices; a line down closes by itself when the line is back, so it stays.
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_notices_read_meta() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE public.notifications SET read_at = now()
   WHERE user_id = app_private.app_user_id() AND kind = 'whatsapp_meta_alert' AND read_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_notices_read_meta() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_notices_read_meta() TO authenticated;

-- ---------------------------------------------------------------- 6. the skip line for the inbox key
-- As 20261224500000, answering Sales conversations.view or WhatsApp inbox.view.
CREATE OR REPLACE FUNCTION public.app_whatsapp_chat_flow_skip(p_chat_wid text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v record;
BEGIN
  IF p_chat_wid IS NULL OR length(p_chat_wid) NOT BETWEEN 3 AND 120 THEN RETURN NULL; END IF;
  IF NOT (app_private.has('sales', 'conversations.view') OR app_private.has('whatsapp', 'whatsapp.inbox.view')) THEN RETURN NULL; END IF;
  SELECT * INTO v FROM app_private.wa_chat_flow_skip(p_chat_wid);
  IF NOT FOUND OR v.chat_record_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.records x WHERE x.id = v.chat_record_id) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('reason', 'no_consent', 'flow_name_ar', v.flow_name_ar, 'flow_name_en', v.flow_name_en, 'at', v.skipped_at);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_chat_flow_skip(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_chat_flow_skip(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
