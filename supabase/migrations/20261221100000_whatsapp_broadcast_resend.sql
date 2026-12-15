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

-- Asking with a resend audience without the key is refused in words (42501), not answered with nobody.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_resend_permitted() RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('whatsapp', 'whatsapp.broadcasts.resend') THEN
    RAISE EXCEPTION 'Sending a broadcast again needs its own permission' USING ERRCODE = '42501';
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_resend_permitted() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_broadcast_resend_permitted() TO authenticated, service_role;

-- One recipient of the earlier broadcast that sending again would take now:
-- * it failed for a reason that can pass;
-- * Meta's per-customer marketing limit (131049) only a day after it held the message back, as sooner fails again;
-- * the customer has not asked to stop since;
-- * no other send-again of the same broadcast has it waiting, sending or reached already, so a second press or a
--   copy never messages anyone twice. One that failed again, or was cancelled before its turn, may go again.
-- The report counts the same people, so the button's number is what a draft would take. Runs as the caller.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_resendable(p_source uuid, p_wid text, p_status text, p_error jsonb, p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_status = 'failed' AND app_private.wa_broadcast_retryable(p_error)
     AND NOT (coalesce(p_error->>'meta_code', p_error->>'code') = '131049' AND p_at > now() - interval '24 hours')
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_wid)
     -- Nor while a send-again's own 131049 for them is under a day old.
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients y
       JOIN public.app_whatsapp_broadcasts b ON b.id = y.broadcast_id
      WHERE y.chat_wid = p_wid AND b.audience->>'resend_of' = p_source::text AND y.status = 'failed'
        AND coalesce(y.error->>'meta_code', y.error->>'code') = '131049' AND y.updated_at > now() - interval '24 hours')
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients y
       JOIN public.app_whatsapp_broadcasts b ON b.id = y.broadcast_id
      WHERE y.chat_wid = p_wid AND y.broadcast_id <> p_source AND b.audience->>'resend_of' = p_source::text
        AND (y.status IN ('sent', 'delivered', 'read') OR (y.status IN ('pending', 'sending') AND b.status IN ('scheduled', 'sending'))))
$$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_resendable(uuid, text, text, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_broadcast_resendable(uuid, text, text, jsonb, timestamptz) TO authenticated, service_role;

-- As 20261213170000, plus the audience that names an earlier broadcast. Runs as the caller, so only the recipients
-- and conversations the person may see are taken.
CREATE OR REPLACE FUNCTION app_private.whatsapp_audience(p_audience jsonb)
RETURNS TABLE (chat_record_id uuid, chat_wid text, name text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH a AS (
    SELECT coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'include_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS inc,
           coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'exclude_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS exc,
           nullif(p_audience->>'wrote_within_days', '')::integer AS days,
           -- A send-again always counts from the first broadcast: one named that is itself a send-again stands for
           -- its origin, so every send-again of one broadcast sees all the others and nobody is taken twice.
           CASE WHEN p_audience->>'resend_of' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN coalesce(
             (SELECT (o.audience->>'resend_of')::uuid FROM public.app_whatsapp_broadcasts o
               WHERE o.id = (p_audience->>'resend_of')::uuid AND o.audience->>'resend_of' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
             (p_audience->>'resend_of')::uuid) END AS resend_of,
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
    -- Retired read as the first branch reads it: whatsapp_chat_client_retired is not the caller's to run, and the
    -- right to run a function is checked when the query is planned, for every audience.
    CROSS JOIN LATERAL (SELECT CASE jsonb_typeof(r.data->'client_link') WHEN 'array' THEN r.data->'client_link'->>0
      WHEN 'object' THEN coalesce(r.data->'client_link'->>'user_id', r.data->'client_link'->>'id') ELSE r.data->>'client_link' END AS id) link
    LEFT JOIN public.records cl ON cl.id = CASE WHEN link.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN link.id::uuid END
   WHERE a.resend AND a.resend_of IS NOT NULL
     -- CASE keeps the refusal to resend audiences: an ordinary one never asks for the key.
     AND CASE WHEN a.resend THEN app_private.wa_broadcast_resend_permitted() ELSE false END
     AND app_private.wa_broadcast_resendable(a.resend_of, x.chat_wid, x.status, x.error, x.updated_at)
     AND cl.data->>'is_retired' IS DISTINCT FROM 'true'
$$;

-- As 20261219600000, plus how many sending again would take now (wa_broadcast_resendable).
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_report(p_broadcast uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH r AS (
    SELECT x.status, x.chat_record_id, x.chat_wid, x.sent_at, x.error, x.updated_at FROM public.app_whatsapp_broadcast_recipients x WHERE x.broadcast_id = p_broadcast
  )
  SELECT jsonb_build_object(
    'total', count(*),
    'waiting', count(*) FILTER (WHERE status IN ('pending', 'sending')),
    'reached', count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read')),
    'delivered', count(*) FILTER (WHERE status IN ('delivered', 'read')),
    'read', count(*) FILTER (WHERE status = 'read'),
    'replied', count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read') AND app_private.wa_broadcast_replied_at(chat_record_id, chat_wid, sent_at) IS NOT NULL),
    'failed', count(*) FILTER (WHERE status = 'failed'),
    -- A send-again's own sheet offers none: sending again goes from the first broadcast, which sees them all.
    'retryable', CASE WHEN EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.id = p_broadcast AND b.audience ? 'resend_of') THEN 0
      ELSE count(*) FILTER (WHERE app_private.wa_broadcast_resendable(p_broadcast, chat_wid, status, error, updated_at)) END,
    'skipped', count(*) FILTER (WHERE status = 'skipped'))
  FROM r;
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_report(uuid) TO authenticated, service_role;

COMMIT;
