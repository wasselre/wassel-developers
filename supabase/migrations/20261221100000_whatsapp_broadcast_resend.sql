-- WhatsApp workspace step 3, campaign results: send a broadcast again to those it did not reach for a temporary reason
-- (docs/whatsapp/workspace.md "Campaign results"). A new draft's audience may name an earlier broadcast
-- (`{"resend_of": "<id>"}`): its recipients whose message failed for a reason that can pass (Meta held it back,
-- too many in a short time, the sending speed, Meta's service down or in maintenance, no reason given, or the line
-- not active at their turn). Customers who asked to stop or whose client is retired stay out, as in any audience.
-- One new permission, `whatsapp.broadcasts.resend`, seeded to the roles that send broadcasts when the key is first
-- added, so the release changes no one's access; the audience gives nobody to a person without it.
-- No company data. Replayable.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $resend$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.broadcasts.resend') THEN
    RETURN;
  END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('whatsapp.broadcasts.resend', 'whatsapp', false, false, 'Send a broadcast again to those it did not reach for a temporary reason',
     'إعادة إرسال الرسالة الجماعية لمن لم تصلهم لسبب مؤقت', 52);
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module') THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module
      FROM public.app_permission_catalog o
     WHERE n.key = 'whatsapp.broadcasts.resend' AND o.key = 'whatsapp.broadcasts.send'$sql$;
  END IF;
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT rp.role_id, 'whatsapp.broadcasts.resend', 'all' FROM public.app_workspace_role_permissions rp
   WHERE rp.permission_key = 'whatsapp.broadcasts.send'
  ON CONFLICT (role_id, permission_key) DO NOTHING;
END $resend$;

-- A failure that can pass: Meta's codes and our own refusals before Meta (src/lib/whatsappCloud/broadcastResults.ts
-- RETRYABLE keeps the same list).
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_retryable(p_error jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(p_error->>'meta_code', p_error->>'code') = ANY (ARRAY[
    '131049', '131056', '130429', '131057', '131016', '131000', 'LINE_NOT_ACTIVE', 'RATE_LIMITED', 'META_UNAVAILABLE'])
$$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_retryable(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_broadcast_retryable(jsonb) TO authenticated, service_role;

-- As 20261213170000, plus the audience that names an earlier broadcast. Runs as the caller, so only the recipients
-- and conversations the person may see are taken.
CREATE OR REPLACE FUNCTION app_private.whatsapp_audience(p_audience jsonb)
RETURNS TABLE (chat_record_id uuid, chat_wid text, name text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH a AS (
    SELECT coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'include_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS inc,
           coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'exclude_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS exc,
           nullif(p_audience->>'wrote_within_days', '')::integer AS days,
           CASE WHEN p_audience->>'resend_of' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN (p_audience->>'resend_of')::uuid END AS resend_of,
           p_audience ? 'resend_of' AS resend
  )
  SELECT r.id, r.data->>'wid', nullif(btrim(coalesce(cl.data->>'client_name', '')), '')
    FROM a
    JOIN public.records r ON r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
    -- What app_private.sales_id reads, written out: it cannot be inlined, and this runs for every conversation.
    CROSS JOIN LATERAL (SELECT CASE jsonb_typeof(r.data->'client_link') WHEN 'array' THEN r.data->'client_link'->>0
      WHEN 'object' THEN coalesce(r.data->'client_link'->>'user_id', r.data->'client_link'->>'id') ELSE r.data->>'client_link' END AS id) link
    LEFT JOIN public.records cl ON cl.id = CASE WHEN link.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN link.id::uuid END
   WHERE NOT a.resend
     AND (r.data->>'wid' ~ '^[1-9][0-9]{6,14}@c\.us$' OR r.data->>'wid' ~ '^bsuid:[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$')
     AND (cardinality(a.inc) > 0 OR a.days IS NOT NULL)
     AND (cardinality(a.inc) = 0 OR EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.inc)))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.exc))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.data->>'wid')
     -- Retired, as client_is_retired says it, on the client row the caller may already read.
     AND cl.data->>'is_retired' IS DISTINCT FROM 'true'
     AND (a.days IS NULL OR EXISTS (SELECT 1 FROM public.chat_messages m
            WHERE m.chat_wid = r.data->>'wid' AND m.flow = 'in' AND m.date >= now() - make_interval(days => a.days)))
  UNION ALL
  -- Sent again: those the earlier broadcast did not reach for a reason that can pass, with the resend key only.
  SELECT x.chat_record_id, x.chat_wid, x.name
    FROM a
    JOIN public.app_whatsapp_broadcast_recipients x ON x.broadcast_id = a.resend_of
    JOIN public.records r ON r.id = x.chat_record_id
   WHERE a.resend AND a.resend_of IS NOT NULL
     AND (app_private.has('whatsapp', 'whatsapp.broadcasts.resend'))
     AND x.status = 'failed' AND app_private.wa_broadcast_retryable(x.error)
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = x.chat_wid)
     AND NOT app_private.whatsapp_chat_client_retired(x.chat_record_id)
$$;

-- As 20261219600000, plus how many it did not reach for a reason that can pass.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_report(p_broadcast uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH r AS (
    SELECT x.status, x.chat_record_id, x.chat_wid, x.sent_at, x.error FROM public.app_whatsapp_broadcast_recipients x WHERE x.broadcast_id = p_broadcast
  )
  SELECT jsonb_build_object(
    'total', count(*),
    'waiting', count(*) FILTER (WHERE status IN ('pending', 'sending')),
    'reached', count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read')),
    'delivered', count(*) FILTER (WHERE status IN ('delivered', 'read')),
    'read', count(*) FILTER (WHERE status = 'read'),
    'replied', count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read') AND app_private.wa_broadcast_replied_at(chat_record_id, chat_wid, sent_at) IS NOT NULL),
    'failed', count(*) FILTER (WHERE status = 'failed'),
    'retryable', count(*) FILTER (WHERE status = 'failed' AND app_private.wa_broadcast_retryable(error)),
    'skipped', count(*) FILTER (WHERE status = 'skipped'))
  FROM r;
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_report(uuid) TO authenticated, service_role;

COMMIT;
