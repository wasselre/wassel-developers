-- WhatsApp workspace polish (docs/whatsapp/workspace.md "Consent" and "Marketing turned off at WhatsApp"):
-- 1. A flow's run keeps why its last marketing step did not go and when (`last_skip_reason`, `last_skip_at`), and how
--    many of its skips were for no recorded consent (`consent_skipped`) and for marketing turned off in WhatsApp
--    (`off_skipped`), both parts of `marketing_skipped`, so the flow's card can give each reason its own figure. The
--    rest (a stop, or a run counted before this migration) has no reason and is shown as such. The runner asks the
--    reason of `app_whatsapp_marketing_block` (service only): stop first, then marketing off, then no consent.
-- 2. The conversation says it: `app_whatsapp_chat_flow_skip` gives the newest skip for no consent in the last 30 days,
--    while the customer still has no consent, to a person who may open that conversation. A skip because the customer
--    turned marketing off needs no line of its own: the stop line already says marketing is off.
-- 3. The header's WhatsApp list (as 20261223600000) also says which Meta news is good (approved, usable again, quality
--    or daily limit back up), so the screen can show it calmly instead of as a warning.
-- 4. «جهات الاتصال والموافقات» gets a fifth group, «بلا موافقة مسجّلة»: the conversations with no agreement, no stop
--    and marketing not off at WhatsApp, counted as the consent setting's own figure counts them (20261222100000), so
--    a company deciding whether to require consent can see who that is.
-- No company data. Replayable. Backward compatible: new columns with defaults; the old counting function stays and
-- counts as before (a runner of the previous release keeps working until the new code serves).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS consent_skipped integer NOT NULL DEFAULT 0;
ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS off_skipped integer NOT NULL DEFAULT 0;
ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS last_skip_reason text;
ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS last_skip_at timestamptz;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_whatsapp_flow_runs_consent_skipped_check'
                 AND conrelid = 'public.app_whatsapp_flow_runs'::regclass) THEN
    ALTER TABLE public.app_whatsapp_flow_runs ADD CONSTRAINT app_whatsapp_flow_runs_consent_skipped_check
      CHECK (consent_skipped >= 0 AND off_skipped >= 0 AND consent_skipped + off_skipped <= marketing_skipped);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_whatsapp_flow_runs_last_skip_reason_check'
                 AND conrelid = 'public.app_whatsapp_flow_runs'::regclass) THEN
    ALTER TABLE public.app_whatsapp_flow_runs ADD CONSTRAINT app_whatsapp_flow_runs_last_skip_reason_check
      CHECK (last_skip_reason IS NULL OR last_skip_reason IN ('marketing_off', 'no_consent', 'stopped'));
  END IF;
END $c$;
CREATE INDEX IF NOT EXISTS app_whatsapp_flow_runs_skip ON public.app_whatsapp_flow_runs(chat_wid, last_skip_at DESC)
  WHERE last_skip_reason = 'no_consent';

-- The runner counts a skipped marketing step, with its reason, on the run it holds (service only).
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
         last_skip_reason = p_reason,
         last_skip_at = now()
   WHERE id = p_run AND lease_token = p_lease;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_flow_run_skipped(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_flow_run_skipped(uuid, uuid, text) TO service_role;

-- Why a marketing message may not go to this customer now, or null when it may: 'stopped' (they asked to stop),
-- 'marketing_off' (turned off in WhatsApp), 'no_consent' (no agreement where one is required, or it was withdrawn).
-- The flows' check, for the server; the order is the order the conversation's lines say it.
CREATE OR REPLACE FUNCTION public.app_whatsapp_marketing_block(p_chat_wid text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE
    WHEN app_private.wa_marketing_consent(p_chat_wid) THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid) THEN 'stopped'
    WHEN EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off m WHERE m.chat_wid = p_chat_wid AND m.back_at IS NULL) THEN 'marketing_off'
    ELSE 'no_consent' END
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_marketing_block(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_marketing_block(text) TO service_role;

-- As 20261221800000, plus consent_skipped and off_skipped: the parts of marketing_skipped for each reason.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_stats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('sales', 'automations.view') OR app_private.has('sales', 'automations.manage')) THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(s.flow_id, jsonb_build_object('started', s.started, 'live', s.live, 'done', s.done, 'handed_off', s.handed_off, 'failed', s.failed,
      'last_error', s.last_error, 'marketing_skipped', s.marketing_skipped, 'consent_skipped', s.consent_skipped, 'off_skipped', s.off_skipped))
    FROM (SELECT flow_id, count(*) AS started,
                 count(*) FILTER (WHERE status IN ('running', 'waiting_reply', 'waiting_timer')) AS live,
                 count(*) FILTER (WHERE status = 'done') AS done,
                 count(*) FILTER (WHERE status = 'handed_off') AS handed_off,
                 count(*) FILTER (WHERE status = 'failed') AS failed,
                 (array_agg(last_error ORDER BY updated_at DESC) FILTER (WHERE status = 'failed'))[1] AS last_error,
                 coalesce(sum(marketing_skipped), 0) AS marketing_skipped,
                 coalesce(sum(consent_skipped), 0) AS consent_skipped,
                 coalesce(sum(off_skipped), 0) AS off_skipped
            FROM public.app_whatsapp_flow_runs WHERE started_at > now() - interval '30 days' GROUP BY flow_id) s), '{}'::jsonb);
END $$;

-- The newest skip for no consent on this chat in the last 30 days, while there is still no consent (owner's rights,
-- read only by the function below).
CREATE OR REPLACE FUNCTION app_private.wa_chat_flow_skip(p_chat_wid text)
RETURNS TABLE (chat_record_id uuid, flow_name_ar text, flow_name_en text, skipped_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT r.chat_record_id, f.name_ar, f.name_en, r.last_skip_at
    FROM public.app_whatsapp_flow_runs r
    JOIN public.app_whatsapp_flows f ON f.id = r.flow_id
   WHERE r.chat_wid = p_chat_wid
     AND r.last_skip_reason = 'no_consent'
     AND r.last_skip_at > now() - interval '30 days'
     AND NOT app_private.wa_marketing_consent(p_chat_wid)
   ORDER BY r.last_skip_at DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION app_private.wa_chat_flow_skip(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_chat_flow_skip(text) TO authenticated, service_role;

-- For the conversation's line: runs as the person, so the chat's record must be one their own row security shows, and
-- they must hold Sales conversations.view (as the stop line's reads). Null when there is nothing to say.
CREATE OR REPLACE FUNCTION public.app_whatsapp_chat_flow_skip(p_chat_wid text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v record;
BEGIN
  IF p_chat_wid IS NULL OR length(p_chat_wid) NOT BETWEEN 3 AND 120 THEN RETURN NULL; END IF;
  IF NOT app_private.has('sales', 'conversations.view') THEN RETURN NULL; END IF;
  SELECT * INTO v FROM app_private.wa_chat_flow_skip(p_chat_wid);
  IF NOT FOUND OR v.chat_record_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.records x WHERE x.id = v.chat_record_id) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('reason', 'no_consent', 'flow_name_ar', v.flow_name_ar, 'flow_name_en', v.flow_name_en, 'at', v.skipped_at);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_chat_flow_skip(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_chat_flow_skip(text) TO authenticated;

-- As 20261223600000, plus `good`: Meta's news that needs nothing from anyone. The event comes from the notice's own
-- dedupe key ('whatsapp_meta:<event id>:<person>'); a line down is never good.
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_notices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title_ar', n.title_ar, 'title_en', n.title_en,
        'body_ar', n.body_ar, 'body_en', n.body_en, 'url', n.url, 'created_at', n.created_at,
        'good', coalesce((e.field, upper(e.event)) IN (('message_template_status_update', 'APPROVED'), ('message_template_status_update', 'REINSTATED'),
                                                      ('message_template_quality_update', 'GREEN'),
                                                      ('phone_number_quality_update', 'UNFLAGGED'), ('phone_number_quality_update', 'UPGRADE')), false))
        ORDER BY n.created_at DESC), '[]'::jsonb)
    FROM public.notifications n
    LEFT JOIN public.app_whatsapp_meta_events e
      ON n.kind = 'whatsapp_meta_alert' AND n.dedupe_key LIKE 'whatsapp_meta:%' AND e.id::text = split_part(n.dedupe_key, ':', 2)
   WHERE n.user_id = app_private.app_user_id() AND n.kind IN ('whatsapp_line_down', 'whatsapp_meta_alert') AND n.read_at IS NULL $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_notices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_notices() TO authenticated, service_role;

-- Whether this number has any consent record, a stop or marketing off. Read as the definer, keyed by number: those
-- rows' own row security follows their chat record, which may be null or another record of the same number. Used
-- only for conversations the person's row security already shows (below), so it tells them a yes or no about those.
CREATE OR REPLACE FUNCTION app_private.wa_has_consent_state(p_chat_wid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_ins i WHERE i.chat_wid = p_chat_wid)
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid)
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off m WHERE m.chat_wid = p_chat_wid AND m.back_at IS NULL)
$$;
REVOKE ALL ON FUNCTION app_private.wa_has_consent_state(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_has_consent_state(text) TO authenticated, service_role;

-- As 20261222100000, plus the view 'none'. Runs as the person: only conversations their row security shows.
CREATE OR REPLACE FUNCTION public.app_whatsapp_consent_list(p_view text, p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_q text := nullif(btrim(coalesce(p_search, '')), ''); v_rows jsonb; v_counts jsonb;
BEGIN
  IF NOT (app_private.has('whatsapp', 'whatsapp.consent.view') OR app_private.has('whatsapp', 'whatsapp.consent.manage')) THEN
    RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501';
  END IF;
  IF p_view IS NULL OR p_view NOT IN ('agreed', 'withdrawn', 'stopped', 'marketing_off', 'none') THEN RAISE EXCEPTION 'Unknown list' USING ERRCODE = 'WS422'; END IF;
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
    UNION ALL
    -- One row per number: its newest conversation record.
    SELECT * FROM (
      SELECT DISTINCT ON (r.data->>'wid') 'none' AS view, r.data->>'wid' AS chat_wid, r.id AS chat_record_id, r.updated_at AS at,
             'none' AS how, NULL::text AS wording, NULL::uuid AS done_by
        FROM public.records r JOIN public.models md ON md.id = r.model_id AND md.name = 'chats'
       WHERE r.data->>'wid' LIKE '%@c.us'
         AND NOT app_private.wa_has_consent_state(r.data->>'wid')
       ORDER BY r.data->>'wid', r.updated_at DESC) without_record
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
         (SELECT jsonb_object_agg(v, (SELECT count(*) FROM seen WHERE seen.view = v)) FROM unnest(ARRAY['agreed', 'withdrawn', 'stopped', 'marketing_off', 'none']) v)
    INTO v_rows, v_counts;
  RETURN jsonb_build_object('rows', v_rows, 'counts', v_counts);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_consent_list(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_consent_list(text, text, integer, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
