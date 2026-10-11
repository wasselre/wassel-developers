-- Clients a broadcast could not reach (owner, 2026-10-11): list them with the
-- reason, catch wrong numbers before ManyChat sees them, and retry after the
-- client's phone is corrected. ManyChat rejected seven Saudi numbers stored
-- with 11 or 13 digits ("Validation error").
BEGIN;

-- A number WhatsApp can use: a Saudi mobile (9665 + 8 digits) or a foreign number.
CREATE FUNCTION alkhoyool_private.broadcast_whatsapp_phone(p_raw text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN ph IS NULL THEN NULL WHEN ph ~ '^966' THEN CASE WHEN ph ~ '^9665[0-9]{8}$' THEN ph END
              WHEN length(ph) BETWEEN 8 AND 15 THEN ph END
    FROM (SELECT alkhoyool_private.manychat_client_phone(p_raw) AS ph) z $$;

CREATE FUNCTION alkhoyool_private.broadcast_phone_problem(p_raw text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN nullif(btrim(coalesce(p_raw, '')), '') IS NULL THEN 'No phone number on the client.'
              WHEN alkhoyool_private.broadcast_whatsapp_phone(p_raw) IS NULL THEN 'Wrong phone number: a Saudi mobile has 12 digits (9665XXXXXXXX).'
         END $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_missing_record(p_id uuid, p_clients uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF NOT EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE id = p_id) THEN RAISE EXCEPTION 'not_found'; END IF;
  IF p_clients IS NULL OR cardinality(p_clients) > 50000 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  INSERT INTO public.alk_broadcast_missing (broadcast_id, client_id, phone, status, error)
  SELECT p_id, r.id, alkhoyool_private.broadcast_whatsapp_phone(r.raw),
         CASE WHEN alkhoyool_private.broadcast_whatsapp_phone(r.raw) IS NULL THEN 'no_phone' ELSE 'pending' END,
         alkhoyool_private.broadcast_phone_problem(r.raw)
    FROM (SELECT DISTINCT r.id, r.data->>'phone_number' AS raw
            FROM unnest(p_clients) c(id) JOIN public.records r ON r.id = c.id JOIN public.models m ON m.id = r.model_id
           WHERE m.name = 'clients' AND coalesce(r.data->>'is_retired', 'false') <> 'true') r
   WHERE NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links l JOIN public.alkhoyool_manychat_contacts k
                       ON k.account_id = l.account_id AND k.contact_id = l.contact_id AND coalesce(k.whatsapp_id, '') <> ''
                      WHERE l.client_id = r.id)
     AND NOT EXISTS (SELECT 1 FROM public.alk_broadcast_recipients br WHERE br.broadcast_id = p_id AND br.client_id = r.id)
  ON CONFLICT DO NOTHING;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

-- The clients not added yet, with the reason in plain words.
CREATE FUNCTION public.alk_broadcast_missing_list(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', m.client_id, 'name', nullif(btrim(r.data->>'client_name'), ''),
      'phone', r.data->>'phone_number', 'status', m.status, 'attempts', m.attempts,
      'reason', coalesce(alkhoyool_private.broadcast_phone_problem(r.data->>'phone_number'), m.error)) ORDER BY m.status, r.data->>'client_name')
    FROM public.alk_broadcast_missing m LEFT JOIN public.records r ON r.id = m.client_id
   WHERE m.broadcast_id = p_id AND m.status <> 'created'), '[]'::jsonb);
END $$;

-- After the client's number is fixed: read it again and queue the client.
-- A client who meanwhile got a ManyChat contact joins the broadcast directly.
CREATE FUNCTION public.alk_broadcast_missing_retry(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE added integer;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF NOT EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE id = p_id) THEN RAISE EXCEPTION 'not_found'; END IF;
  WITH linked AS (
    SELECT DISTINCT ON (m.client_id) m.client_id, l.contact_id
      FROM public.alk_broadcast_missing m
      JOIN public.alkhoyool_manychat_client_links l ON l.client_id = m.client_id
      JOIN public.alkhoyool_manychat_contacts k ON k.account_id = l.account_id AND k.contact_id = l.contact_id AND coalesce(k.whatsapp_id, '') <> ''
     WHERE m.broadcast_id = p_id AND m.status IN ('failed', 'no_phone')),
  ins AS (INSERT INTO public.alk_broadcast_recipients (broadcast_id, contact_id, client_id)
          SELECT p_id, contact_id, client_id FROM linked ON CONFLICT DO NOTHING RETURNING client_id),
  done AS (UPDATE public.alk_broadcast_missing m SET status = 'created', contact_id = l.contact_id, error = NULL, updated_at = now()
             FROM linked l WHERE m.broadcast_id = p_id AND m.client_id = l.client_id RETURNING 1)
  SELECT count(*) INTO added FROM ins;
  IF added > 0 THEN
    UPDATE public.alk_broadcasts SET recipient_count = recipient_count + added, unreachable_count = greatest(0, unreachable_count - added),
           status = CASE WHEN status = 'tagged' THEN 'tagging' ELSE status END WHERE id = p_id;
  END IF;
  UPDATE public.alk_broadcast_missing m
     SET phone = alkhoyool_private.broadcast_whatsapp_phone(r.data->>'phone_number'),
         status = CASE WHEN alkhoyool_private.broadcast_whatsapp_phone(r.data->>'phone_number') IS NULL THEN 'no_phone' ELSE 'pending' END,
         error = alkhoyool_private.broadcast_phone_problem(r.data->>'phone_number'), attempts = 0, claimed_at = NULL, updated_at = now()
    FROM public.records r
   WHERE r.id = m.client_id AND m.broadcast_id = p_id AND m.status IN ('failed', 'no_phone');
  RETURN public.alk_broadcast_summary(p_id);
END $$;

-- Rows already recorded with a number ManyChat cannot accept.
UPDATE public.alk_broadcast_missing m
   SET status = 'no_phone', phone = NULL, error = alkhoyool_private.broadcast_phone_problem(r.data->>'phone_number'), updated_at = now()
  FROM public.records r
 WHERE r.id = m.client_id AND m.status IN ('pending', 'failed') AND alkhoyool_private.broadcast_whatsapp_phone(r.data->>'phone_number') IS NULL;

REVOKE ALL ON FUNCTION alkhoyool_private.broadcast_whatsapp_phone(text), alkhoyool_private.broadcast_phone_problem(text),
  public.alk_broadcast_missing_list(uuid), public.alk_broadcast_missing_retry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.broadcast_whatsapp_phone(text), alkhoyool_private.broadcast_phone_problem(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_missing_list(uuid), public.alk_broadcast_missing_retry(uuid) TO authenticated, service_role;

COMMIT;
