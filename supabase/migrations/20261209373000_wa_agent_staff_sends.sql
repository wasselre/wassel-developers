-- WhatsApp assistant v2 (9 Dec 2026): what staff already sent, and the client's project interest.
-- In the old CRM export (local only), staff sent a project card by hand 913 times in 402 of 778 chats
-- (76 chats got the same project twice), and sent 1,623 photos, 250 PDFs and 179 videos and 191 map
-- links themselves. The assistant only knew its own sends (memory.sent_projects), so it could send a
-- project a person had already sent. The turn context now also carries:
--   staff_sent: {projects:[{project_id,project,at,times,photos,documents,videos}], media:{images,documents,videos,location_links,last_at}}
--     projects  = project messages staff sent in this chat (chat_message_projects, the link the app
--                 writes on a project card's text bubble), minus the assistant's own; with the photos,
--                 PDFs and videos staff sent in the 15 minutes after each card.
--     media     = all media and map links staff sent in this chat (recent 300 outgoing messages).
--   client_interest: [{project_id,project,source,score,at}] from client_project_interest, approved
--     projects only, highest score first, at most 5.
-- In-place patch (pg_temp.fn_patch), so every earlier fix stays.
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

-- 1. What people (not the assistant) already sent in this chat.
CREATE OR REPLACE FUNCTION app_private.wa_agent_staff_sent(p_chat text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  WITH staff AS (   -- the chat's recent outgoing messages a person sent
    SELECT m.* FROM (SELECT * FROM public.chat_messages WHERE chat_wid = p_chat AND flow = 'out'
                      ORDER BY date DESC, created_at DESC, id DESC LIMIT 300) m
     WHERE coalesce(m.send_source, '') <> 'ai' AND coalesce(m.reference, '') NOT LIKE 'ai%'
  ), sends AS (     -- project cards: the link row, minus incoming (false_…) and the assistant's own
    SELECT coalesce(app_private.wa_agent_project(l.project_id::text), l.project_id) pid, coalesce(m.date, l.created_at) at
      FROM public.chat_message_projects l
      LEFT JOIN public.chat_messages m ON m.id = l.message_wid OR m.id = regexp_replace(l.message_wid, '^(true|false)_[^_]+_', '')
     WHERE l.chat_wid = p_chat AND l.message_wid NOT LIKE 'false\_%'
       AND coalesce(m.send_source, '') <> 'ai' AND coalesce(m.reference, '') NOT LIKE 'ai%'
  ), cards AS (     -- per project: last send, times sent, and the files a person sent in the 15 minutes after each card
    SELECT x.pid, max(x.at) at, count(*) times,
           sum((SELECT count(*) FROM staff s WHERE s.kind = 'image' AND s.date BETWEEN x.at - interval '1 minute' AND x.at + interval '15 minutes')) photos,
           sum((SELECT count(*) FROM staff s WHERE s.kind = 'document' AND s.date BETWEEN x.at - interval '1 minute' AND x.at + interval '15 minutes')) documents,
           sum((SELECT count(*) FROM staff s WHERE s.kind = 'video' AND s.date BETWEEN x.at - interval '1 minute' AND x.at + interval '15 minutes')) videos
      FROM sends x GROUP BY x.pid
  )
  SELECT jsonb_build_object(
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', c.pid, 'project', p.data->>'project_name', 'at', c.at, 'times', c.times,
        'photos', c.photos, 'documents', c.documents, 'videos', c.videos) ORDER BY c.at DESC)
      FROM (SELECT * FROM cards ORDER BY at DESC LIMIT 20) c LEFT JOIN public.records p ON p.id = c.pid), '[]'::jsonb),
    'media', (SELECT jsonb_build_object('images', count(*) FILTER (WHERE kind = 'image'), 'documents', count(*) FILTER (WHERE kind = 'document'),
        'videos', count(*) FILTER (WHERE kind = 'video'),
        'location_links', count(*) FILTER (WHERE kind = 'location' OR coalesce(body, '') ~* '(maps\.app\.goo\.gl|goo\.gl/maps|google\.[a-z.]+/maps)'),
        'last_at', max(date) FILTER (WHERE kind IN ('image', 'document', 'video', 'location'))) FROM staff))
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_staff_sent(text) FROM PUBLIC, anon, authenticated;

-- 2. The client's project interest, approved projects only.
CREATE OR REPLACE FUNCTION app_private.wa_agent_client_interest(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', q.pid, 'project', p.data->>'project_name', 'source', q.source, 'score', q.score, 'at', q.detected_at)
           ORDER BY q.score DESC NULLS LAST, q.detected_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM (
            SELECT DISTINCT ON (pid) pid, i.source, i.score, i.detected_at
              FROM (SELECT coalesce(app_private.wa_agent_project(i.project_id::text), i.project_id) pid, i.* FROM public.client_project_interest i WHERE i.client_id = p_client) i
             WHERE EXISTS (SELECT 1 FROM public.app_wa_agent_projects ap WHERE ap.enabled AND ap.project_id = i.pid)
             ORDER BY pid, i.score DESC NULLS LAST, i.detected_at DESC) d
          ORDER BY d.score DESC NULLS LAST, d.detected_at DESC LIMIT 5) q
    LEFT JOIN public.records p ON p.id = q.pid
   WHERE p_client IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_client_interest(uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'sent_projects',coalesce(c.memory->'sent_projects','[]'),$p$,
  $p$'sent_projects',coalesce(c.memory->'sent_projects','[]'),'staff_sent',app_private.wa_agent_staff_sent(j.chat_wid),'client_interest',app_private.wa_agent_client_interest(c.client_id),$p$);

COMMIT;
