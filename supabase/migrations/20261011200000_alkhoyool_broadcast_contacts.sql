-- Create ManyChat contacts for broadcast clients who have none (owner,
-- 2026-10-11). When a broadcast's audience includes clients without a
-- ManyChat WhatsApp contact, the app records them; on request,
-- /api/broadcast-tags creates each one in ManyChat (public API
-- createSubscriber with the client's WhatsApp number), stores the contact in
-- the mirror, links it to the client, and adds it to the broadcast so it gets
-- the tag. Clients without a usable phone are listed, never created.
BEGIN;

CREATE TABLE public.alk_broadcast_missing (
  broadcast_id uuid NOT NULL REFERENCES public.alk_broadcasts(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  phone text CHECK (phone IS NULL OR phone ~ '^[0-9]{7,15}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'creating', 'created', 'failed', 'no_phone')),
  contact_id text,
  attempts integer NOT NULL DEFAULT 0,
  error text,
  claimed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcast_id, client_id)
);
CREATE INDEX alk_broadcast_missing_open ON public.alk_broadcast_missing (broadcast_id, status);
ALTER TABLE public.alk_broadcast_missing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_broadcast_missing FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_broadcast_missing TO service_role;

-- The clients of this audience that no ManyChat WhatsApp contact reaches.
-- The browser sends the matched clients (from the broadcast's filters).
CREATE FUNCTION public.alk_broadcast_missing_record(p_id uuid, p_clients uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF NOT EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE id = p_id) THEN RAISE EXCEPTION 'not_found'; END IF;
  IF p_clients IS NULL OR cardinality(p_clients) > 50000 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  INSERT INTO public.alk_broadcast_missing (broadcast_id, client_id, phone, status)
  SELECT p_id, r.id, ph, CASE WHEN ph IS NULL THEN 'no_phone' ELSE 'pending' END
    FROM (SELECT DISTINCT r.id, alkhoyool_private.manychat_client_phone(r.data->>'phone_number') AS ph
            FROM unnest(p_clients) c(id) JOIN public.records r ON r.id = c.id JOIN public.models m ON m.id = r.model_id
           WHERE m.name = 'clients' AND coalesce(r.data->>'is_retired', 'false') <> 'true') r
   WHERE NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links l JOIN public.alkhoyool_manychat_contacts k
                       ON k.account_id = l.account_id AND k.contact_id = l.contact_id AND coalesce(k.whatsapp_id, '') <> ''
                      WHERE l.client_id = r.id)
     AND NOT EXISTS (SELECT 1 FROM public.alk_broadcast_recipients br WHERE br.broadcast_id = p_id AND br.client_id = r.id)
  ON CONFLICT DO NOTHING;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

-- Proves the caller may create contacts for this broadcast (manager token).
CREATE FUNCTION public.alk_broadcast_missing_begin(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF NOT EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE id = p_id) THEN RAISE EXCEPTION 'not_found'; END IF;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

-- Service role: the next clients to create (a stale claim is taken again).
CREATE FUNCTION public.alk_broadcast_missing_claim(p_id uuid, p_limit integer) RETURNS TABLE (client_id uuid, phone text, name text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH picked AS (
    UPDATE public.alk_broadcast_missing x SET status = 'creating', attempts = x.attempts + 1, claimed_at = now(), updated_at = now()
     WHERE (x.broadcast_id, x.client_id) IN (
       SELECT y.broadcast_id, y.client_id FROM public.alk_broadcast_missing y
        WHERE y.broadcast_id = p_id AND (y.status = 'pending' OR (y.status = 'creating' AND y.claimed_at < now() - interval '5 minutes'))
        ORDER BY y.client_id LIMIT greatest(1, least(p_limit, 200)) FOR UPDATE SKIP LOCKED)
    RETURNING x.client_id, x.phone)
  SELECT p.client_id, p.phone, nullif(btrim(r.data->>'client_name'), '') FROM picked p LEFT JOIN public.records r ON r.id = p.client_id $$;

-- Service role. p_results: [{client_id, ok, contact_id, retry, error}].
-- A created (or found) contact goes into the mirror, is linked to the client
-- and joins the broadcast as a pending recipient, so tagging reaches it.
CREATE FUNCTION public.alk_broadcast_missing_finish(p_id uuid, p_results jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE x jsonb; m public.alk_broadcast_missing; cid text; nm text; added integer := 0;
BEGIN
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) LOOP
    SELECT * INTO m FROM public.alk_broadcast_missing WHERE broadcast_id = p_id AND client_id = (x->>'client_id')::uuid AND status = 'creating';
    CONTINUE WHEN NOT FOUND;
    cid := x->>'contact_id';
    IF coalesce((x->>'ok')::boolean, false) AND cid ~ '^[0-9]{1,20}$' THEN
      SELECT nullif(btrim(r.data->>'client_name'), '') INTO nm FROM public.records r WHERE r.id = m.client_id;
      -- Never overwrite a contact the collector already mirrors.
      INSERT INTO public.alkhoyool_manychat_contacts (account_id, contact_id, display_name, whatsapp_id, profile)
      VALUES ('1569714', cid, coalesce(nm, ''), m.phone, jsonb_build_object('created_by_app', now()))
      ON CONFLICT (account_id, contact_id) DO NOTHING;
      -- The phone trigger links it when exactly one client has the number; otherwise link it here.
      INSERT INTO public.alkhoyool_manychat_client_links (account_id, contact_id, client_id, matched_phone)
      VALUES ('1569714', cid, m.client_id, m.phone) ON CONFLICT (account_id, contact_id) DO NOTHING;
      IF EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links WHERE account_id = '1569714' AND contact_id = cid AND client_id = m.client_id) THEN
        INSERT INTO public.alk_broadcast_recipients (broadcast_id, contact_id, client_id) VALUES (p_id, cid, m.client_id) ON CONFLICT DO NOTHING;
        IF FOUND THEN added := added + 1; END IF;
        UPDATE public.alk_broadcast_missing SET status = 'created', contact_id = cid, error = NULL, claimed_at = NULL, updated_at = now()
         WHERE broadcast_id = p_id AND client_id = m.client_id;
      ELSE
        UPDATE public.alk_broadcast_missing SET status = 'failed', contact_id = cid, claimed_at = NULL, updated_at = now(),
               error = 'The ManyChat contact belongs to another client with this number.'
         WHERE broadcast_id = p_id AND client_id = m.client_id;
      END IF;
    ELSE
      UPDATE public.alk_broadcast_missing
         SET status = CASE WHEN coalesce((x->>'retry')::boolean, false) AND attempts < 3 THEN 'pending' ELSE 'failed' END,
             error = left(coalesce(x->>'error', 'ManyChat did not return a contact.'), 300), claimed_at = NULL, updated_at = now()
       WHERE broadcast_id = p_id AND client_id = m.client_id;
    END IF;
  END LOOP;
  IF added > 0 THEN
    -- New recipients of a broadcast whose tagging already began still need the tag.
    UPDATE public.alk_broadcasts SET recipient_count = recipient_count + added, unreachable_count = greatest(0, unreachable_count - added),
           status = CASE WHEN status = 'tagged' THEN 'tagging' ELSE status END
     WHERE id = p_id;
  END IF;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('id', b.id, 'tag_name', b.tag_name, 'label', b.label, 'project_id', b.project_id,
    'project_name', (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = b.project_id), 'note', b.note, 'status', b.status,
    'client_count', b.client_count, 'recipient_count', b.recipient_count, 'unreachable_count', b.unreachable_count,
    'skipped_recent', b.skipped_recent, 'skip_recent_days', b.skip_recent_days, 'created_at', b.created_at, 'tagged_at', b.tagged_at,
    'created_by_name', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = b.created_by), 'last_error', b.last_error,
    'series_id', b.series_id, 'series_index', b.series_index, 'series_count', b.series_count, 'filter', b.filter,
    'missing', (SELECT jsonb_build_object('recorded', count(*), 'pending', count(*) FILTER (WHERE x.status IN ('pending', 'creating')),
                  'created', count(*) FILTER (WHERE x.status = 'created'), 'failed', count(*) FILTER (WHERE x.status = 'failed'),
                  'no_phone', count(*) FILTER (WHERE x.status = 'no_phone'),
                  'last_error', (SELECT y.error FROM public.alk_broadcast_missing y WHERE y.broadcast_id = b.id AND y.status = 'failed' ORDER BY y.updated_at DESC LIMIT 1))
                  FROM public.alk_broadcast_missing x WHERE x.broadcast_id = b.id),
    'progress', public.alk_broadcast_progress(b.id))
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

REVOKE ALL ON FUNCTION public.alk_broadcast_missing_record(uuid, uuid[]), public.alk_broadcast_missing_begin(uuid),
  public.alk_broadcast_missing_claim(uuid, integer), public.alk_broadcast_missing_finish(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.alk_broadcast_missing_claim(uuid, integer), public.alk_broadcast_missing_finish(uuid, jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_missing_record(uuid, uuid[]), public.alk_broadcast_missing_begin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_missing_record(uuid, uuid[]), public.alk_broadcast_missing_begin(uuid),
  public.alk_broadcast_missing_claim(uuid, integer), public.alk_broadcast_missing_finish(uuid, jsonb) TO service_role;

COMMIT;
