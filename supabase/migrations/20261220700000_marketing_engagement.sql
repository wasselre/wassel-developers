-- Marketing «التفاعل» (Engagement), owner-approved 15 December 2026 (research/marketing-product/APPROVED-STRUCTURE.md):
-- comments and messages from every connected account in one inbox, a reply from the same place, a person sent to Sales
-- in one step, and an analysis of what people say. WhatsApp stays in its own workspace. Docs: docs/marketing/engagement.md.
--
-- What this adds (only new objects, plus one accepted source in the Sales intake):
--   * app_mkt_eng_threads: one conversation (a comment and its replies under a post, or a private conversation). A
--     Marketing root record: it belongs to a client and an identity, with the client layer's trigger, boundary policy and
--     link check (docs/marketing/clients.md).
--   * app_mkt_eng_items: every comment, reply and message of a thread, in and out, with its opinion reading.
--   * app_mkt_eng_digests: the written summaries of what people say, per client and period.
--   * app_mkt_eng_settings: the company's AI reading switch (off).
--   * Nine permission keys, each its own; seeded so that the people who open the section today can read it.
--   * Readers and writers as SECURITY DEFINER functions that filter by client (`mkt_visible_clients()` and the chosen
--     client), since such functions skip row security. People never read the tables directly.
--   * The Sales intake accepts the source 'social', the same way it accepted 'website' (20261102900100).
--
-- Platforms reach this only through the server (api/marketing-engagement.ts) with the service role, behind
-- src/lib/isolation/marketingEngagement.ts, whose platform switches are all off. Without them the inbox is empty and says why.
-- Backward compatible. No company data. Replayable on a blank database.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('engagement.inbox', 'marketing', true, false, 'Read comments and messages in the inbox (own: assigned to me, team: my team''s and unassigned, or all)',
     'قراءة التعليقات والرسائل في الوارد (الخاص: المسندة إليّ، الفريق: مسندة لفريقي وغير المسندة، الكل)', 60, 'marketing'),
  ('engagement.reply', 'marketing', false, false, 'Reply to comments and messages on the platform, in the company''s name',
     'الرد على التعليقات والرسائل في المنصة باسم الشركة', 61, 'marketing'),
  ('engagement.moderate', 'marketing', false, false, 'Hide or show a comment on the platform', 'إخفاء تعليق في المنصة أو إظهاره', 62, 'marketing'),
  ('engagement.assign', 'marketing', false, false, 'Assign conversations to people', 'إسناد المحادثات إلى الأشخاص', 63, 'marketing'),
  ('engagement.close', 'marketing', false, false, 'Mark a conversation done, or open it again', 'إنهاء المحادثة أو إعادة فتحها', 64, 'marketing'),
  ('engagement.to_sales', 'marketing', false, false, 'Send a person who commented or wrote to Sales as a client',
     'إرسال صاحب التعليق أو الرسالة إلى المبيعات عميلًا', 65, 'marketing'),
  ('engagement.analysis', 'marketing', false, false, 'Open the analysis of what people say', 'فتح تحليل آراء الناس', 66, 'marketing'),
  ('engagement.analysis_run', 'marketing', false, false, 'Read opinions with AI and correct a reading by hand (uses the AI budget)',
     'قراءة الآراء بالذكاء الاصطناعي وتصحيح القراءة يدويًا (يستهلك رصيد الذكاء الاصطناعي)', 67, 'marketing'),
  ('engagement.settings', 'marketing', false, false, 'Change Engagement settings, such as reading opinions with AI',
     'تعديل إعدادات التفاعل، مثل قراءة الآراء بالذكاء الاصطناعي', 68, 'marketing')
ON CONFLICT (key) DO NOTHING;

-- Seeding (coordinator decision, owner may reverse). The inbox follows the section key at the scope of the role's
-- content.view (all when it has none); replying and hiding follow publishing.publish (both speak publicly for the
-- company, as publishing does); assigning follows content.assign; done/open and sending to Sales follow the section key;
-- the analysis follows performance.view, and running it performance.view plus studio.make; settings follow studio.brand.
-- The External agency role gets none: it speaks for nobody and sends nobody to Sales. Nor does the workspace's default
-- role, which reaches every active person (and so an outside agency too), as the client layer decided for its keys.
WITH follows(held, added) AS (VALUES
  ('publishing.publish', 'engagement.reply'), ('publishing.publish', 'engagement.moderate'),
  ('content.assign', 'engagement.assign'),
  ('engagement.view', 'engagement.close'), ('engagement.view', 'engagement.to_sales'),
  ('performance.view', 'engagement.analysis'),
  ('studio.brand', 'engagement.settings'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id AND r.key IS DISTINCT FROM 'external_agency'
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing' AND r.id IS DISTINCT FROM w.default_role_id
  JOIN follows f ON f.held = rp.permission_key
 WHERE rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'engagement.inbox',
       coalesce((SELECT c.scope FROM public.app_workspace_role_permissions c
                  WHERE c.role_id = rp.role_id AND c.permission_key = 'content.view' AND c.scope IN ('own', 'team', 'all')), 'all')
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id AND r.key IS DISTINCT FROM 'external_agency'
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing' AND r.id IS DISTINCT FROM w.default_role_id
 WHERE rp.permission_key = 'engagement.view' AND rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'engagement.analysis_run', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id AND r.key IS DISTINCT FROM 'external_agency'
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing' AND r.id IS DISTINCT FROM w.default_role_id
 WHERE rp.permission_key = 'performance.view' AND rp.scope IS DISTINCT FROM 'none'
   AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions s
                WHERE s.role_id = rp.role_id AND s.permission_key = 'studio.make' AND s.scope IS DISTINCT FROM 'none')
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_mkt_eng_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  -- AI reads opinions only while this is on (and the AI budget is open). Off by default.
  analysis_enabled boolean NOT NULL DEFAULT false,
  -- Newly arrived comments and messages are read as they arrive, not only when someone presses Read.
  analysis_on_arrival boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
INSERT INTO public.app_mkt_eng_settings(singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE public.app_mkt_eng_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('facebook', 'instagram', 'tiktok', 'snapchat', 'linkedin', 'x')),
  kind text NOT NULL CHECK (kind IN ('comment', 'message')),
  -- The account it arrived on, when Wassel holds it.
  connection_id uuid REFERENCES public.app_social_connections(id) ON DELETE SET NULL,
  -- A comment thread: its top comment's id. A conversation: the platform's conversation id (or the person's id there).
  external_thread_id text NOT NULL CHECK (btrim(external_thread_id) <> ''),
  -- The post a comment is under, and what Wassel knows of it.
  post_external_id text,
  post_url text,
  post_excerpt text,
  publication_id uuid REFERENCES public.mos_publications(id) ON DELETE SET NULL,
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  -- The person on the other side, as the platform names them.
  person_external_id text,
  person_name text,
  person_handle text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  assigned_to uuid REFERENCES public.users(id) ON DELETE SET NULL,
  last_item_at timestamptz NOT NULL DEFAULT now(),
  last_in_at timestamptz,
  last_out_at timestamptz,
  -- The thread's opinion, worked out from its readings (app_private.mkt_eng_thread_refresh).
  sentiment text CHECK (sentiment IN ('positive', 'neutral', 'negative', 'mixed')),
  topics text[] NOT NULL DEFAULT '{}',
  buying_signal boolean NOT NULL DEFAULT false,
  -- Sent to Sales: the client it became or joined.
  sales_client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  sent_to_sales_at timestamptz,
  sent_to_sales_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  done_at timestamptz,
  done_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, kind, external_thread_id)
);
CREATE INDEX app_mkt_eng_threads_recent ON public.app_mkt_eng_threads(last_item_at DESC, id);
CREATE INDEX app_mkt_eng_threads_assigned ON public.app_mkt_eng_threads(assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX app_mkt_eng_threads_project ON public.app_mkt_eng_threads(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX app_mkt_eng_threads_sales ON public.app_mkt_eng_threads(sales_client_id) WHERE sales_client_id IS NOT NULL;

CREATE TABLE public.app_mkt_eng_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.app_mkt_eng_threads(id) ON DELETE CASCADE,
  -- The platform's id. A reply Wassel is still sending has none yet.
  external_id text,
  parent_external_id text,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  body text NOT NULL DEFAULT '',
  author_name text,
  sent_at timestamptz NOT NULL DEFAULT now(),
  -- An outgoing item: queued while the request is out; sent; failed (nothing went, the reason kept); unclear (the
  -- platform did not answer, so it may have gone: Wassel never sends it again by itself).
  send_state text NOT NULL DEFAULT 'received' CHECK (send_state IN ('received', 'queued', 'sent', 'failed', 'unclear')),
  send_error text,
  sent_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- Hidden on the platform (comments only). hide_state follows a hide or show request.
  hidden boolean NOT NULL DEFAULT false,
  hide_state text CHECK (hide_state IN ('queued', 'failed')),
  hide_error text,
  removed boolean NOT NULL DEFAULT false,
  -- The opinion reading: by AI, or by a person (a person's reading is never replaced by AI).
  sentiment text CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  topics text[] NOT NULL DEFAULT '{}',
  buying_signal boolean NOT NULL DEFAULT false,
  is_question boolean NOT NULL DEFAULT false,
  read_by text CHECK (read_by IN ('ai', 'person')),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((direction = 'in') = (send_state = 'received')),
  CHECK ((sentiment IS NULL) = (read_by IS NULL))
);
CREATE UNIQUE INDEX app_mkt_eng_items_external ON public.app_mkt_eng_items(thread_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX app_mkt_eng_items_thread ON public.app_mkt_eng_items(thread_id, sent_at);
CREATE INDEX app_mkt_eng_items_unread ON public.app_mkt_eng_items(sent_at DESC) WHERE direction = 'in' AND read_by IS NULL;

CREATE TABLE public.app_mkt_eng_digests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  platform text CHECK (platform IN ('facebook', 'instagram', 'tiktok', 'snapchat', 'linkedin', 'x')),
  summary_ar text NOT NULL,
  summary_en text NOT NULL,
  -- [{ "topic", "ar", "en", "sentiment" }]: the points the summary rests on.
  points jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(points) = 'array'),
  item_count integer NOT NULL CHECK (item_count >= 0),
  -- The clients the summary read: the chosen client, or with «كل العملاء» every client the writer saw. It is shown only
  -- for the same choice, and only to someone who sees every one of them.
  covers uuid[] NOT NULL CHECK (cardinality(covers) > 0),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_mkt_eng_digests_recent ON public.app_mkt_eng_digests(created_at DESC);

-- Threads and digests are Marketing root records: a client and an identity, the client layer's owner trigger, its
-- restrictive boundary policy and its link check (docs/marketing/clients.md). Items are children of their thread.
DO $$
DECLARE tbl text;
  links jsonb := jsonb_build_object(
    'app_mkt_eng_threads', ARRAY['connection_id=app_social_connections', 'content_id=mos_content', 'campaign_id=mos_campaigns', 'project_id=project'],
    'app_mkt_eng_digests', ARRAY['project_id=project']);
BEGIN
  FOREACH tbl IN ARRAY ARRAY['app_mkt_eng_threads', 'app_mkt_eng_digests'] LOOP
    EXECUTE format('ALTER TABLE public.%I
        ADD COLUMN mkt_client_id uuid NOT NULL DEFAULT %L REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
        ADD COLUMN mkt_identity_id uuid NOT NULL DEFAULT %L',
      tbl, app_private.mkt_default_client(), app_private.mkt_default_identity());
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (mkt_identity_id, mkt_client_id)
        REFERENCES public.app_mkt_identities(id, client_id)', tbl, tbl || '_mkt_identity');
    EXECUTE format('CREATE INDEX %I ON public.%I(mkt_client_id)', tbl || '_mkt_client', tbl);
    EXECUTE format('CREATE TRIGGER aa_mkt_owner BEFORE INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION app_private.mkt_owner_row()', tbl);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('CREATE POLICY app_mkt_client_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
        USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))
        WITH CHECK (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))', tbl);
    EXECUTE format('CREATE TRIGGER ab_mkt_links BEFORE INSERT OR UPDATE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION app_private.mkt_links_check(%s)', tbl,
      (SELECT string_agg(quote_literal(x), ', ') FROM jsonb_array_elements_text(links->tbl) x));
  END LOOP;
END $$;

-- Stated here as well, for the chain check (the loop above already did it for the two root tables).
ALTER TABLE public.app_mkt_eng_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_eng_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_eng_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_eng_settings ENABLE ROW LEVEL SECURITY;
-- Everything goes through the functions below. The service role (the server, with its switches) keeps its rights.
REVOKE ALL ON public.app_mkt_eng_threads, public.app_mkt_eng_items, public.app_mkt_eng_digests, public.app_mkt_eng_settings
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_mkt_eng_threads, public.app_mkt_eng_items, public.app_mkt_eng_digests, public.app_mkt_eng_settings TO service_role;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.mkt_eng_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER app_mkt_eng_threads_touch BEFORE UPDATE ON public.app_mkt_eng_threads FOR EACH ROW EXECUTE FUNCTION app_private.mkt_eng_touch();
CREATE TRIGGER app_mkt_eng_items_touch BEFORE UPDATE ON public.app_mkt_eng_items FOR EACH ROW EXECUTE FUNCTION app_private.mkt_eng_touch();

-- The topics an opinion is filed under. A short fixed list, so counts add up across months and platforms.
CREATE FUNCTION app_private.mkt_eng_topics() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY['price', 'payment', 'location', 'design', 'quality', 'delivery', 'availability', 'service', 'trust', 'other']
$$;

-- May the caller see this thread? Its client must be visible, and the inbox scope must reach its assignee: own sees
-- what is assigned to me; team sees my team's and what nobody holds; all sees everything.
CREATE FUNCTION app_private.mkt_eng_sees(t public.app_mkt_eng_threads) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text := app_private.can('marketing', 'engagement.inbox');
BEGIN
  IF s NOT IN ('own', 'team', 'all') OR NOT app_private.mkt_client_visible(t.mkt_client_id) THEN RETURN false; END IF;
  IF s = 'all' THEN RETURN true; END IF;
  IF t.assigned_to IS NULL THEN RETURN s = 'team'; END IF;
  RETURN app_private.sees('marketing', 'engagement.inbox', t.assigned_to);
END $$;

-- May this person hold a conversation of this client: active in Marketing, with the inbox, and seeing the client
-- (mkt_visible_clients, for another person). A conversation given to anyone else would leave every inbox but «all».
CREATE FUNCTION app_private.mkt_eng_can_hold(p_user uuid, p_client uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('marketing'); s text;
BEGIN
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active) THEN RETURN false; END IF;
  IF coalesce(app_private.user_scope(ws, p_user, 'engagement.inbox'), 'none') NOT IN ('own', 'team', 'all') THEN RETURN false; END IF;
  IF p_client IS NULL THEN RETURN true; END IF;
  s := coalesce(app_private.user_scope(ws, p_user, 'mkt_clients.view'), 'none');
  IF s = 'all' THEN RETURN true; END IF;
  IF s NOT IN ('own', 'team') THEN RETURN p_client = app_private.mkt_default_client(); END IF;
  IF s = 'own' THEN RETURN EXISTS (SELECT 1 FROM public.app_mkt_client_staff st WHERE st.user_id = p_user AND st.client_id = p_client); END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.app_mkt_client_staff st
     WHERE st.client_id = p_client
       AND st.user_id IN (
         SELECT m.user_id FROM public.app_workspace_members m
          WHERE m.workspace_id = ws AND m.status = 'active' AND m.team_id IN (
            SELECT x.team_id FROM public.app_workspace_members x WHERE x.workspace_id = ws AND x.user_id = p_user AND x.status = 'active' AND x.team_id IS NOT NULL
            UNION SELECT t.id FROM public.app_workspace_teams t WHERE t.workspace_id = ws AND t.leader_user_id = p_user)
         UNION SELECT p_user));
END $$;

CREATE FUNCTION app_private.mkt_eng_thread_for(p_thread uuid) RETURNS public.app_mkt_eng_threads
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_mkt_eng_threads;
BEGIN
  SELECT * INTO t FROM public.app_mkt_eng_threads WHERE id = p_thread;
  IF NOT FOUND OR NOT app_private.mkt_eng_sees(t) THEN
    RAISE EXCEPTION 'mkt_eng_missing: This conversation is not in your inbox' USING ERRCODE = 'WS404';
  END IF;
  RETURN t;
END $$;

-- A thread's times and opinion, from its items. Opinion: positive and negative both present → mixed; otherwise the one
-- present; read but neither → neutral; nothing read → unknown (null, never shown as neutral).
CREATE FUNCTION app_private.mkt_eng_thread_refresh(p_thread uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  UPDATE public.app_mkt_eng_threads t SET
    last_item_at = coalesce(x.last_any, t.last_item_at),
    last_in_at = x.last_in,
    last_out_at = x.last_out,
    sentiment = CASE WHEN x.pos > 0 AND x.neg > 0 THEN 'mixed' WHEN x.neg > 0 THEN 'negative' WHEN x.pos > 0 THEN 'positive'
                     WHEN x.read_count > 0 THEN 'neutral' END,
    topics = coalesce(x.topics, '{}'),
    buying_signal = coalesce(x.buying, false)
  FROM (SELECT max(i.sent_at) FILTER (WHERE NOT i.removed) AS last_any,
               max(i.sent_at) FILTER (WHERE i.direction = 'in' AND NOT i.removed) AS last_in,
               max(i.sent_at) FILTER (WHERE i.direction = 'out' AND i.send_state IN ('sent', 'unclear')) AS last_out,
               count(*) FILTER (WHERE i.direction = 'in' AND i.sentiment = 'positive' AND NOT i.removed) AS pos,
               count(*) FILTER (WHERE i.direction = 'in' AND i.sentiment = 'negative' AND NOT i.removed) AS neg,
               count(*) FILTER (WHERE i.direction = 'in' AND i.read_by IS NOT NULL AND NOT i.removed) AS read_count,
               (SELECT array_agg(DISTINCT tp ORDER BY tp) FROM public.app_mkt_eng_items j, unnest(j.topics) tp
                 WHERE j.thread_id = p_thread AND j.direction = 'in' AND NOT j.removed) AS topics,
               bool_or(i.buying_signal) FILTER (WHERE i.direction = 'in' AND NOT i.removed) AS buying
          FROM public.app_mkt_eng_items i WHERE i.thread_id = p_thread) x
  WHERE t.id = p_thread;
END $$;

-- The first mobile number the thread's person wrote (for the Sales form). Arabic-Indic digits count. On a comment
-- thread other people may answer under the same comment: only the person's own words count.
CREATE FUNCTION app_private.mkt_eng_phone_hint(p_thread uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT public.ksa_phone_canon(m[1])
    FROM public.app_mkt_eng_items i,
         LATERAL regexp_match(translate(i.body, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
                              '((?:\+?966|00966|0)?5[0-9][ -]?[0-9]{3}[ -]?[0-9]{4})') m
   WHERE i.thread_id = p_thread AND i.direction = 'in' AND NOT i.removed AND m IS NOT NULL
     AND (i.author_name IS NULL OR i.author_name = (SELECT t.person_name FROM public.app_mkt_eng_threads t WHERE t.id = p_thread))
   ORDER BY i.sent_at, i.created_at LIMIT 1
$$;

CREATE FUNCTION app_private.mkt_eng_user_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p_user IS NULL THEN NULL ELSE
    (SELECT jsonb_build_object('id', u.id, 'user_id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) FROM public.users u WHERE u.id = p_user) END
$$;

CREATE FUNCTION app_private.mkt_eng_project_name(p_project uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT nullif(r.data->>'project_name', '') FROM public.records r WHERE r.id = p_project
$$;

CREATE FUNCTION app_private.mkt_eng_thread_json(t public.app_mkt_eng_threads) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'platform', t.platform, 'kind', t.kind, 'status', t.status,
    'client_id', t.mkt_client_id, 'identity_id', t.mkt_identity_id,
    'account', (SELECT jsonb_build_object('id', c.id, 'name', c.display_name, 'health', c.health) FROM public.app_social_connections c WHERE c.id = t.connection_id),
    'person_name', t.person_name, 'person_handle', t.person_handle,
    'post_url', t.post_url, 'post_excerpt', t.post_excerpt,
    'content', (SELECT jsonb_build_object('id', m.id, 'title', m.title) FROM public.mos_content m WHERE m.id = t.content_id),
    'campaign', (SELECT jsonb_build_object('id', g.id, 'name', g.name) FROM public.mos_campaigns g WHERE g.id = t.campaign_id),
    'project', CASE WHEN t.project_id IS NULL THEN NULL ELSE jsonb_build_object('id', t.project_id, 'name', app_private.mkt_eng_project_name(t.project_id)) END,
    'assigned', app_private.mkt_eng_user_json(t.assigned_to),
    'last_item_at', t.last_item_at, 'last_in_at', t.last_in_at, 'last_out_at', t.last_out_at,
    'needs_reply', t.status = 'open' AND t.last_in_at IS NOT NULL AND t.last_in_at > coalesce(t.last_out_at, '-infinity'::timestamptz),
    'sentiment', t.sentiment, 'topics', to_jsonb(t.topics), 'buying_signal', t.buying_signal,
    'sales_client_id', t.sales_client_id, 'sent_to_sales_at', t.sent_to_sales_at,
    'last', (SELECT jsonb_build_object('direction', i.direction, 'body', left(i.body, 220), 'sent_at', i.sent_at, 'send_state', i.send_state, 'hidden', i.hidden)
               FROM public.app_mkt_eng_items i WHERE i.thread_id = t.id AND NOT i.removed ORDER BY i.sent_at DESC, i.created_at DESC LIMIT 1))
$$;

-- The caller's filters: a client (null: every visible client), project, platform, kind, opinion, assignee, period.
CREATE FUNCTION app_private.mkt_eng_matches(t public.app_mkt_eng_threads, p jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (nullif(p->>'client_id', '') IS NULL OR t.mkt_client_id = (p->>'client_id')::uuid)
     AND (nullif(p->>'project_id', '') IS NULL OR t.project_id = (p->>'project_id')::uuid)
     AND (nullif(p->>'platform', '') IS NULL OR t.platform = p->>'platform')
     AND (nullif(p->>'kind', '') IS NULL OR t.kind = p->>'kind')
     AND (nullif(p->>'sentiment', '') IS NULL OR (p->>'sentiment' = 'unread' AND t.sentiment IS NULL) OR t.sentiment = p->>'sentiment')
     AND (nullif(p->>'topic', '') IS NULL OR (p->>'topic') = ANY (t.topics))
     AND (nullif(p->>'assigned', '') IS NULL
          OR (p->>'assigned' = 'me' AND t.assigned_to = app_private.app_user_id())
          OR (p->>'assigned' = 'none' AND t.assigned_to IS NULL)
          OR CASE WHEN p->>'assigned' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  THEN t.assigned_to = (p->>'assigned')::uuid ELSE false END)
     AND (NOT coalesce((p->>'buying')::boolean, false) OR t.buying_signal)
$$;

-- ---------------------------------------------------------------- readers
-- What the caller may do, the company's settings and the accounts that feed the inbox.
CREATE FUNCTION public.app_mkt_eng_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st public.app_mkt_eng_settings; seen uuid[];
BEGIN
  -- The section, or only its analysis (a role may open the analysis without the inbox).
  IF NOT app_private.has('marketing', 'engagement.analysis') THEN PERFORM app_private.mkt_require('engagement.view'); END IF;
  SELECT * INTO st FROM public.app_mkt_eng_settings WHERE singleton;
  seen := app_private.mkt_visible_clients();
  RETURN jsonb_build_object(
    'inbox_scope', app_private.can('marketing', 'engagement.inbox'),
    'company_client_id', app_private.mkt_default_client(),
    'sales_names', app_private.has('sales', 'clients.view'),
    'can', jsonb_build_object(
      'inbox', app_private.can('marketing', 'engagement.inbox') IN ('own', 'team', 'all'),
      'reply', app_private.has('marketing', 'engagement.reply'),
      'moderate', app_private.has('marketing', 'engagement.moderate'),
      'assign', app_private.has('marketing', 'engagement.assign'),
      'close', app_private.has('marketing', 'engagement.close'),
      'to_sales', app_private.has('marketing', 'engagement.to_sales'),
      'analysis', app_private.has('marketing', 'engagement.analysis'),
      'analysis_run', app_private.has('marketing', 'engagement.analysis_run'),
      'settings', app_private.has('marketing', 'engagement.settings')),
    'settings', jsonb_build_object('analysis_enabled', coalesce(st.analysis_enabled, false),
                                   'analysis_on_arrival', coalesce(st.analysis_on_arrival, false)),
    'topics', to_jsonb(app_private.mkt_eng_topics()),
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'platform', c.platform, 'account_kind', c.account_kind,
                                                                'name', c.display_name, 'health', c.health, 'client_id', c.mkt_client_id)
                                            ORDER BY c.platform, c.display_name)
                            FROM public.app_social_connections c
                           WHERE c.mkt_client_id = ANY (seen) AND c.health <> 'revoked'
                             AND c.account_kind IN ('page', 'ig_account', 'profile', 'organization')), '[]'::jsonb));
END $$;

-- The inbox: one page of threads, newest first, with the count in each box. p: client_id, project_id, platform, kind,
-- sentiment ('positive' | 'neutral' | 'negative' | 'mixed' | 'unread'), topic, assigned ('me' | 'none' | user id),
-- buying, box ('needs_reply' | 'open' | 'done' | 'all'), q (words in the person, post or messages), before (cursor:
-- last_item_at|id), limit (≤ 100).
CREATE FUNCTION public.app_mkt_eng_inbox(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce((p->>'limit')::int, 40), 1), 100); box text := coalesce(nullif(p->>'box', ''), 'needs_reply');
  q text := nullif(btrim(coalesce(p->>'q', '')), ''); cur_at timestamptz; cur_id uuid; rows jsonb; counts jsonb;
BEGIN
  PERFORM app_private.mkt_require('engagement.view');
  IF app_private.can('marketing', 'engagement.inbox') NOT IN ('own', 'team', 'all') THEN
    RAISE EXCEPTION 'access_denied: engagement.inbox is needed' USING ERRCODE = 'WS403';
  END IF;
  IF nullif(p->>'client_id', '') IS NOT NULL THEN PERFORM app_private.mkt_require_client((p->>'client_id')::uuid); END IF;
  IF box NOT IN ('needs_reply', 'open', 'done', 'all') THEN RAISE EXCEPTION 'mkt_eng_box: Unknown box' USING ERRCODE = 'WS422'; END IF;
  IF nullif(p->>'before', '') IS NOT NULL THEN
    cur_at := split_part(p->>'before', '|', 1)::timestamptz; cur_id := split_part(p->>'before', '|', 2)::uuid;
  END IF;

  WITH mine AS MATERIALIZED (
    SELECT t.* FROM public.app_mkt_eng_threads t
     WHERE t.mkt_client_id = ANY (app_private.mkt_visible_clients())
       AND app_private.mkt_eng_sees(t) AND app_private.mkt_eng_matches(t, p)
       AND (q IS NULL OR t.person_name ILIKE '%' || q || '%' OR t.person_handle ILIKE '%' || q || '%' OR t.post_excerpt ILIKE '%' || q || '%'
            OR EXISTS (SELECT 1 FROM public.app_mkt_eng_items i WHERE i.thread_id = t.id AND NOT i.removed AND i.body ILIKE '%' || q || '%'))),
  flagged AS (
    SELECT m.*, (m.status = 'open' AND m.last_in_at IS NOT NULL AND m.last_in_at > coalesce(m.last_out_at, '-infinity'::timestamptz)) AS waiting FROM mine m)
  SELECT jsonb_build_object(
           'needs_reply', count(*) FILTER (WHERE waiting), 'open', count(*) FILTER (WHERE status = 'open'),
           'done', count(*) FILTER (WHERE status = 'done'), 'all', count(*)),
         -- The box «تنتظر ردًا» shows who has waited longest first (by their last message); the others newest first.
         (SELECT coalesce(jsonb_agg(app_private.mkt_eng_thread_json(x) ORDER BY
                    CASE WHEN box = 'needs_reply' THEN extract(epoch FROM x.last_in_at) ELSE -extract(epoch FROM x.last_item_at) END, x.id), '[]'::jsonb)
            FROM public.app_mkt_eng_threads x
           WHERE x.id IN (SELECT f.id FROM flagged f
                   WHERE (box = 'all' OR (box = 'needs_reply' AND f.waiting) OR (box IN ('open', 'done') AND f.status = box))
                     AND (cur_at IS NULL OR CASE WHEN box = 'needs_reply' THEN (f.last_in_at, f.id) > (cur_at, cur_id)
                                                 ELSE (f.last_item_at, f.id) < (cur_at, cur_id) END)
                   ORDER BY CASE WHEN box = 'needs_reply' THEN extract(epoch FROM f.last_in_at) ELSE -extract(epoch FROM f.last_item_at) END, f.id
                   LIMIT lim + 1))
    INTO counts, rows FROM flagged;

  RETURN jsonb_build_object('counts', counts,
    'threads', CASE WHEN jsonb_array_length(rows) > lim THEN rows - lim ELSE rows END,
    'next', CASE WHEN jsonb_array_length(rows) > lim
                 THEN (rows->(lim - 1)->>CASE WHEN box = 'needs_reply' THEN 'last_in_at' ELSE 'last_item_at' END) || '|' || (rows->(lim - 1)->>'id') END);
END $$;

-- One thread with every item, oldest first, and what the caller may do with it.
CREATE FUNCTION public.app_mkt_eng_thread(p_thread uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_mkt_eng_threads;
BEGIN
  PERFORM app_private.mkt_require('engagement.view');
  t := app_private.mkt_eng_thread_for(p_thread);
  RETURN app_private.mkt_eng_thread_json(t) || jsonb_build_object(
    'phone_hint', app_private.mkt_eng_phone_hint(t.id),
    -- The Sales client's name only for someone who sees Sales clients; the phone typed in the form must not reveal it.
    'sales_client', CASE WHEN t.sales_client_id IS NULL THEN NULL ELSE
      (SELECT jsonb_build_object('id', r.id, 'name', CASE WHEN app_private.has('sales', 'clients.view') THEN r.data->>'client_name' END)
         FROM public.records r WHERE r.id = t.sales_client_id) END,
    'sent_to_sales_by', app_private.mkt_eng_user_json(t.sent_to_sales_by),
    'done_by', app_private.mkt_eng_user_json(t.done_by), 'done_at', t.done_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'direction', i.direction, 'body', i.body, 'author_name', i.author_name, 'sent_at', i.sent_at,
        'parent_external_id', i.parent_external_id, 'external_id', i.external_id,
        'send_state', i.send_state, 'send_error', i.send_error, 'sent_by', app_private.mkt_eng_user_json(i.sent_by),
        'hidden', i.hidden, 'hide_state', i.hide_state, 'hide_error', i.hide_error,
        'sentiment', i.sentiment, 'topics', to_jsonb(i.topics), 'buying_signal', i.buying_signal, 'is_question', i.is_question,
        'read_by', i.read_by) ORDER BY i.sent_at, i.created_at)
      FROM public.app_mkt_eng_items i WHERE i.thread_id = t.id AND NOT i.removed), '[]'::jsonb));
END $$;

-- People who work the inbox (for the «مسندة إلى» filter), or, for one conversation, the people it may be given to:
-- those who hold the inbox and see its client.
CREATE FUNCTION public.app_mkt_eng_people(p_thread uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_mkt_eng_threads; client uuid;
BEGIN
  PERFORM app_private.mkt_require('engagement.view');
  IF p_thread IS NOT NULL THEN t := app_private.mkt_eng_thread_for(p_thread); client := t.mkt_client_id; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY coalesce(u.name_ar, u.name_en))
    FROM public.users u
   WHERE u.is_active AND EXISTS (SELECT 1 FROM public.app_workspace_members m
                                  WHERE m.user_id = u.id AND m.status = 'active' AND m.workspace_id = app_private.workspace_of_kind('marketing'))
     AND app_private.mkt_eng_can_hold(u.id, client)), '[]'::jsonb);
END $$;

-- What people say, for the chosen client, project, platform and period (default the last 30 days). Unknown is never
-- zero: items not yet read are counted apart as «لم تُقرأ», and a share is of what was read.
CREATE FUNCTION public.app_mkt_eng_analysis(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d_from date := coalesce(nullif(p->>'from', '')::date, (now() AT TIME ZONE 'Asia/Riyadh')::date - 29);
  d_to date := coalesce(nullif(p->>'to', '')::date, (now() AT TIME ZONE 'Asia/Riyadh')::date);
  result jsonb;
BEGIN
  PERFORM app_private.mkt_require('engagement.analysis');
  IF nullif(p->>'client_id', '') IS NOT NULL THEN PERFORM app_private.mkt_require_client((p->>'client_id')::uuid); END IF;
  IF d_to < d_from OR d_to - d_from > 366 THEN RAISE EXCEPTION 'mkt_eng_period: Choose a period of up to a year' USING ERRCODE = 'WS422'; END IF;

  -- Counts cover every conversation of the visible clients; words and names (the negatives and the questions) only
  -- those the caller's inbox reaches, so a narrower inbox scope never reads other people's private messages here.
  WITH th AS MATERIALIZED (
    SELECT t.*, app_private.mkt_eng_sees(t) AS seen FROM public.app_mkt_eng_threads t
     WHERE t.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND app_private.mkt_eng_matches(t, p - 'assigned' - 'sentiment' - 'topic' - 'buying')),
  it AS MATERIALIZED (
    SELECT i.*, th.platform, th.kind, th.person_name, th.id AS tid, th.seen FROM public.app_mkt_eng_items i JOIN th ON th.id = i.thread_id
     WHERE i.direction = 'in' AND NOT i.removed
       AND (i.sent_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN d_from AND d_to)
  SELECT jsonb_build_object(
    'from', d_from, 'to', d_to,
    -- Who read it and which clients it covers: the server files a summary of these figures under them.
    'reader', app_private.app_user_id(),
    'covers', to_jsonb(CASE WHEN nullif(p->>'client_id', '') IS NULL THEN ARRAY(SELECT x FROM unnest(app_private.mkt_visible_clients()) x ORDER BY x)
                            ELSE ARRAY[(p->>'client_id')::uuid] END),
    'total', (SELECT count(*) FROM it),
    'read', (SELECT count(*) FROM it WHERE read_by IS NOT NULL),
    'unread', (SELECT count(*) FROM it WHERE read_by IS NULL),
    'sentiment', jsonb_build_object(
      'positive', (SELECT count(*) FROM it WHERE sentiment = 'positive'),
      'neutral', (SELECT count(*) FROM it WHERE sentiment = 'neutral'),
      'negative', (SELECT count(*) FROM it WHERE sentiment = 'negative')),
    'questions', (SELECT count(*) FROM it WHERE is_question),
    'buying', (SELECT count(*) FROM it WHERE buying_signal),
    'buying_threads', (SELECT count(DISTINCT tid) FROM it WHERE buying_signal),
    'sent_to_sales', (SELECT count(*) FROM th WHERE th.sent_to_sales_at IS NOT NULL
                        AND (th.sent_to_sales_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN d_from AND d_to),
    'replied', (SELECT count(DISTINCT x.thread_id) FROM public.app_mkt_eng_items x JOIN th ON th.id = x.thread_id
                 WHERE x.direction = 'out' AND x.send_state = 'sent' AND (x.sent_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN d_from AND d_to),
    'conversations', (SELECT count(DISTINCT tid) FROM it),
    'platforms', coalesce((SELECT jsonb_agg(jsonb_build_object('platform', platform, 'total', n, 'read', r, 'positive', ps, 'neutral', nu, 'negative', ng) ORDER BY n DESC)
        FROM (SELECT platform, count(*) n, count(*) FILTER (WHERE read_by IS NOT NULL) r, count(*) FILTER (WHERE sentiment = 'positive') ps,
                     count(*) FILTER (WHERE sentiment = 'neutral') nu, count(*) FILTER (WHERE sentiment = 'negative') ng FROM it GROUP BY platform) z), '[]'::jsonb),
    'topics', coalesce((SELECT jsonb_agg(jsonb_build_object('topic', topic, 'total', n, 'positive', ps, 'neutral', nu, 'negative', ng) ORDER BY n DESC, topic)
        FROM (SELECT tp AS topic, count(*) n, count(*) FILTER (WHERE sentiment = 'positive') ps, count(*) FILTER (WHERE sentiment = 'neutral') nu,
                     count(*) FILTER (WHERE sentiment = 'negative') ng FROM it, unnest(it.topics) tp GROUP BY tp) z), '[]'::jsonb),
    'days', coalesce((SELECT jsonb_agg(jsonb_build_object('day', day, 'total', n, 'positive', ps, 'neutral', nu, 'negative', ng, 'unread', un) ORDER BY day)
        FROM (SELECT (sent_at AT TIME ZONE 'Asia/Riyadh')::date AS day, count(*) n, count(*) FILTER (WHERE sentiment = 'positive') ps,
                     count(*) FILTER (WHERE sentiment = 'neutral') nu, count(*) FILTER (WHERE sentiment = 'negative') ng,
                     count(*) FILTER (WHERE read_by IS NULL) un FROM it GROUP BY 1) z), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', pid, 'name', app_private.mkt_eng_project_name(pid), 'total', n, 'positive', ps, 'negative', ng) ORDER BY n DESC)
        FROM (SELECT th.project_id pid, count(*) n, count(*) FILTER (WHERE it.sentiment = 'positive') ps, count(*) FILTER (WHERE it.sentiment = 'negative') ng
                FROM it JOIN th ON th.id = it.tid WHERE th.project_id IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12) z), '[]'::jsonb),
    'negatives', coalesce((SELECT jsonb_agg(jsonb_build_object('thread_id', tid, 'item_id', id, 'platform', platform, 'person_name', person_name,
                                                                'body', left(body, 280), 'sent_at', sent_at, 'topics', to_jsonb(topics)) ORDER BY sent_at DESC)
        FROM (SELECT * FROM it WHERE sentiment = 'negative' AND seen ORDER BY sent_at DESC LIMIT 6) z), '[]'::jsonb),
    'questions_list', coalesce((SELECT jsonb_agg(jsonb_build_object('thread_id', tid, 'item_id', id, 'platform', platform, 'person_name', person_name,
                                                                     'body', left(body, 280), 'sent_at', sent_at, 'topics', to_jsonb(topics)) ORDER BY sent_at DESC)
        FROM (SELECT * FROM it WHERE is_question AND seen ORDER BY sent_at DESC LIMIT 6) z), '[]'::jsonb),
    'digest', (SELECT jsonb_build_object('id', g.id, 'from', g.period_from, 'to', g.period_to, 'summary_ar', g.summary_ar, 'summary_en', g.summary_en,
                                         'points', g.points, 'item_count', g.item_count, 'created_at', g.created_at, 'created_by', app_private.mkt_eng_user_json(g.created_by))
                 FROM public.app_mkt_eng_digests g
                WHERE g.covers <@ app_private.mkt_visible_clients()
                  AND g.covers = CASE WHEN nullif(p->>'client_id', '') IS NULL
                                      THEN ARRAY(SELECT x FROM unnest(app_private.mkt_visible_clients()) x ORDER BY x)
                                      ELSE ARRAY[(p->>'client_id')::uuid] END
                  AND g.project_id IS NOT DISTINCT FROM nullif(p->>'project_id', '')::uuid
                  AND g.platform IS NOT DISTINCT FROM nullif(p->>'platform', '')
                  AND g.period_from = d_from AND g.period_to = d_to
                ORDER BY g.created_at DESC LIMIT 1))
  INTO result;
  RETURN result;
END $$;

-- ---------------------------------------------------------------- writers (people)
CREATE FUNCTION public.app_mkt_eng_assign(p_thread uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_mkt_eng_threads;
BEGIN
  PERFORM app_private.mkt_require('engagement.assign');
  t := app_private.mkt_eng_thread_for(p_thread);
  IF p_user IS NOT NULL AND NOT (app_private.mkt_eng_can_hold(p_user, t.mkt_client_id) AND EXISTS (
      SELECT 1 FROM public.app_workspace_members m WHERE m.user_id = p_user AND m.status = 'active' AND m.workspace_id = app_private.workspace_of_kind('marketing'))) THEN
    RAISE EXCEPTION 'mkt_eng_person: This person cannot work this conversation (the inbox, or this client, is not theirs)' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_mkt_eng_threads SET assigned_to = p_user WHERE id = t.id RETURNING * INTO t;
  PERFORM app_private.mkt_audit('mkt_eng_assign', jsonb_build_object('thread_id', t.id, 'user_id', p_user));
  RETURN app_private.mkt_eng_thread_json(t);
END $$;

CREATE FUNCTION public.app_mkt_eng_set_status(p_thread uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_mkt_eng_threads; me uuid := app_private.mkt_require('engagement.close');
BEGIN
  IF p_status NOT IN ('open', 'done') THEN RAISE EXCEPTION 'mkt_eng_status: Unknown status' USING ERRCODE = 'WS422'; END IF;
  t := app_private.mkt_eng_thread_for(p_thread);
  UPDATE public.app_mkt_eng_threads SET status = p_status,
         done_at = CASE WHEN p_status = 'done' THEN now() END, done_by = CASE WHEN p_status = 'done' THEN me END
   WHERE id = t.id RETURNING * INTO t;
  PERFORM app_private.mkt_audit('mkt_eng_status', jsonb_build_object('thread_id', t.id, 'status', p_status));
  RETURN app_private.mkt_eng_thread_json(t);
END $$;

-- A person's reading of one item: opinion, topics, a buying signal, a question. It replaces an AI reading, and AI never
-- replaces it. p_sentiment null clears the reading (it becomes «لم تُقرأ» again). Reading by hand uses no AI: whoever
-- works the conversation may do it (the inbox, checked by mkt_eng_thread_for).
CREATE FUNCTION public.app_mkt_eng_label(p_item uuid, p_sentiment text, p_topics text[], p_buying boolean, p_question boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_mkt_eng_items; t public.app_mkt_eng_threads;
BEGIN
  PERFORM app_private.mkt_require('engagement.view');
  SELECT * INTO i FROM public.app_mkt_eng_items WHERE id = p_item;
  IF NOT FOUND THEN RAISE EXCEPTION 'mkt_eng_missing: No such message' USING ERRCODE = 'WS404'; END IF;
  t := app_private.mkt_eng_thread_for(i.thread_id);
  IF i.direction <> 'in' THEN RAISE EXCEPTION 'mkt_eng_label_out: Only what people wrote is read' USING ERRCODE = 'WS422'; END IF;
  IF p_sentiment IS NOT NULL AND p_sentiment NOT IN ('positive', 'neutral', 'negative') THEN
    RAISE EXCEPTION 'mkt_eng_sentiment: Unknown opinion' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_topics, '{}')) x WHERE x <> ALL (app_private.mkt_eng_topics())) THEN
    RAISE EXCEPTION 'mkt_eng_topic: Unknown topic' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_mkt_eng_items SET sentiment = p_sentiment,
         topics = CASE WHEN p_sentiment IS NULL THEN '{}' ELSE ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_topics, '{}')) x ORDER BY 1) END,
         buying_signal = p_sentiment IS NOT NULL AND coalesce(p_buying, false), is_question = p_sentiment IS NOT NULL AND coalesce(p_question, false),
         read_by = CASE WHEN p_sentiment IS NULL THEN NULL ELSE 'person' END, read_at = CASE WHEN p_sentiment IS NULL THEN NULL ELSE now() END
   WHERE id = i.id;
  PERFORM app_private.mkt_eng_thread_refresh(t.id);
  RETURN public.app_mkt_eng_thread(t.id);
END $$;

-- The client's open call task brought forward and labelled, or a new one: the same steps as a website request
-- (app_private.site_lead_task, 20261102900100): the call-list badge, the first-call service rule and «اتصل الآن» to
-- whoever holds the task. Returns the task.
CREATE FUNCTION app_private.mkt_eng_sales_task(t public.app_mkt_eng_threads, p_client uuid, p_project uuid, p_note text, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  ws uuid := app_private.workspace_of_kind('sales'); x record; rule jsonb; v_sched timestamptz; v_due timestamptz; v_inside boolean;
  task uuid; badge text; pname text; extra jsonb; svc jsonb := '{}'::jsonb; measured boolean; rep text; who text; tz text := app_private.site_tz();
  platform_ar text := CASE t.platform WHEN 'instagram' THEN 'إنستغرام' WHEN 'facebook' THEN 'فيسبوك' WHEN 'tiktok' THEN 'تيك توك'
                                      WHEN 'x' THEN 'إكس' WHEN 'linkedin' THEN 'لينكدإن' WHEN 'snapchat' THEN 'سناب شات' ELSE t.platform END;
BEGIN
  SELECT coalesce(nullif(r.data->>'project_name', ''), '') INTO pname FROM public.records r WHERE r.id = p_project;
  badge := 'التواصل الاجتماعي: ' || CASE t.kind WHEN 'message' THEN 'رسالة خاصة' ELSE 'تعليق' END || ' على ' || platform_ar
    || coalesce(' · ' || nullif(pname, ''), '');
  extra := jsonb_strip_nulls(jsonb_build_object('priority', 'high', 'call_list_badge', left(badge, 200),
      'social_thread_id', t.id, 'social_platform', t.platform, 'social_kind', t.kind, 'social_post_url', t.post_url,
      'social_note', left(p_note, 1000), 'call_list_project_id', p_project));

  SELECT r.id, r.data INTO x FROM public.records r JOIN public.models mm ON mm.id = r.model_id
   WHERE mm.name = 'followups' AND app_private.sales_id(r.data->'client_id') = p_client::text
     AND app_private.sales_id(r.data->'followup_type') = ANY (app_private.call_task_types())
     AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
   ORDER BY nullif(r.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, r.created_at, r.id LIMIT 1 FOR UPDATE OF r;
  rule := app_private.sr_rule(ws, 'new_lead_first_call');
  IF rule IS NOT NULL THEN
    SELECT s.scheduled_at, s.due_at, s.inside INTO v_sched, v_due, v_inside FROM app_private.sr_due(ws, rule, p_at) s;
    svc := jsonb_build_object('due_explicit', true, 'service_rule', rule->>'key', 'service_what', 'new_lead_first_call', 'service_arrived_at', p_at,
      'service_due_at', v_due, 'service_inside_hours', v_inside, 'service_responsible', rule->>'responsible',
      'service_duty', app_private.sr_duty(rule), 'service_lead_kind', 'social');
  END IF;
  IF x.id IS NULL THEN
    task := app_private.sales_task(p_client, 'appointment_booking_call', coalesce(v_sched, p_at), 'social:' || t.id, extra || svc);
  ELSE
    measured := rule IS NOT NULL AND coalesce(x.data->>'service_what', '') = '' AND app_private.sales_id(x.data->'followup_type') = 'appointment_booking_call';
    UPDATE public.records SET data = data || extra || CASE WHEN measured THEN svc ELSE '{}'::jsonb END
        || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
             'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), coalesce(v_sched, p_at)))
     WHERE id = x.id;
    IF measured THEN PERFORM app_private.duty_assign_task(x.id, 'social_lead', NULL); END IF;
    task := x.id;
  END IF;
  SELECT app_private.sales_id(r.data->'sales_rep'), coalesce(nullif(r.data->>'client_name', ''), r.data->>'client_phone', '')
    INTO rep, who FROM public.records r WHERE r.id = task;
  IF nullif(rep, '') IS NOT NULL AND app_private.site_uuid(rep) IS NOT NULL THEN
    PERFORM app_private.lz_notify(rep::uuid, 'level_zero_duty_call',
      'From social media (' || t.platform || ') — call now: ' || who,
      'من التواصل الاجتماعي (' || platform_ar || ') — اتصل الآن: ' || who,
      CASE WHEN v_due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      CASE WHEN v_due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      '/sales-workspace/work-queue', 'social:' || task || ':' || t.id, now());
  END IF;
  RETURN task;
END $$;

-- Send the person to Sales. A phone is required (Sales calls people); one the person wrote is offered in the form. The
-- Sales intake finds the client by that phone or creates one (source 'social'); then the call task is brought forward
-- or made, labelled and measured exactly as a website request's, and its holder is told to call. Only the company's
-- own people go to its Sales: a conversation under another marketing client's post is that client's, never the
-- company's lead (APPROVED-STRUCTURE: clients' data never mix). A thread sent once keeps its client.
CREATE FUNCTION public.app_mkt_eng_to_sales(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('engagement.to_sales'); t public.app_mkt_eng_threads; phone text; cid uuid; existed boolean; task uuid;
  name text := nullif(btrim(coalesce(p->>'name', '')), ''); note text := nullif(btrim(coalesce(p->>'note', '')), '');
  project uuid := nullif(p->>'project_id', '')::uuid; rep jsonb;
BEGIN
  t := app_private.mkt_eng_thread_for((p->>'thread_id')::uuid);
  IF t.mkt_client_id IS DISTINCT FROM app_private.mkt_default_client() THEN
    RAISE EXCEPTION 'mkt_eng_other_client: This conversation belongs to another marketing client, not to the company''s Sales' USING ERRCODE = 'WS409';
  END IF;
  IF t.sales_client_id IS NOT NULL THEN
    RAISE EXCEPTION 'mkt_eng_already_sent: This person was already sent to Sales' USING ERRCODE = 'WS409';
  END IF;
  phone := public.ksa_phone_canon(translate(coalesce(p->>'phone', ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'));
  IF phone IS NULL OR length(phone) < 8 THEN
    RAISE EXCEPTION 'mkt_eng_phone: A valid mobile number is needed so Sales can call' USING ERRCODE = 'WS422';
  END IF;
  IF length(coalesce(note, '')) > 1000 THEN RAISE EXCEPTION 'mkt_eng_note: The note is too long' USING ERRCODE = 'WS422'; END IF;
  project := coalesce(project, t.project_id);
  IF project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.id = project) THEN
    RAISE EXCEPTION 'mkt_eng_project: No such project' USING ERRCODE = 'WS422';
  END IF;
  IF project IS NOT NULL AND app_private.mkt_project_client(project) IS DISTINCT FROM app_private.mkt_default_client() THEN
    RAISE EXCEPTION 'mkt_eng_project: This project is another marketing client''s' USING ERRCODE = 'WS422';
  END IF;
  existed := EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'
                      WHERE public.ksa_phone_canon(r.data->>'phone_number') = phone);
  BEGIN
    -- No ad fields: a comment is not an ad, and the Marketing campaign is not an ad platform's campaign
    -- (clientSource.ts reads campaign_id as an ad). The Marketing campaign stays on the conversation.
    cid := app_private.sales_intake('social:' || t.id::text, 'social', jsonb_strip_nulls(jsonb_build_object(
      'phone', phone, 'name', coalesce(name, t.person_name), 'at', now(),
      'project_id', project, 'main_project_id', project, 'marketing_campaign_id', t.campaign_id,
      'social_platform', t.platform, 'social_kind', t.kind, 'social_thread_id', t.id, 'social_handle', t.person_handle,
      'post_url', t.post_url, 'note', note, 'sent_by', me)));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ILIKE '%multiple%' THEN
      RAISE EXCEPTION 'mkt_eng_phone_shared: More than one Sales client has this number' USING ERRCODE = 'WS409';
    END IF;
    RAISE;
  END;
  IF cid IS NULL THEN
    RAISE EXCEPTION 'mkt_eng_sales_refused: Sales did not take this number. It may belong to a contact kept apart from clients.' USING ERRCODE = 'WS409';
  END IF;
  task := app_private.mkt_eng_sales_task(t, cid, project, note, now());
  UPDATE public.app_mkt_eng_threads SET sales_client_id = cid, sent_to_sales_at = now(), sent_to_sales_by = me WHERE id = t.id RETURNING * INTO t;
  SELECT app_private.mkt_eng_user_json(app_private.site_uuid(app_private.sales_id(r.data->'sales_rep'))) INTO rep FROM public.records r WHERE r.id = task;
  PERFORM app_private.mkt_audit('mkt_eng_to_sales', jsonb_build_object('thread_id', t.id, 'client_id', cid, 'task_id', task, 'existing', existed));
  RETURN jsonb_build_object('client_id', cid, 'existing', existed, 'caller', rep, 'thread', app_private.mkt_eng_thread_json(t));
END $$;

CREATE FUNCTION public.app_mkt_eng_settings_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('engagement.settings'); st public.app_mkt_eng_settings;
BEGIN
  UPDATE public.app_mkt_eng_settings SET
    analysis_enabled = coalesce((p->>'analysis_enabled')::boolean, analysis_enabled),
    analysis_on_arrival = coalesce((p->>'analysis_on_arrival')::boolean, analysis_on_arrival),
    updated_at = now(), updated_by = me
   WHERE singleton RETURNING * INTO st;
  -- Reading on arrival is part of reading: switching reading off switches it off too.
  IF NOT st.analysis_enabled AND st.analysis_on_arrival THEN
    UPDATE public.app_mkt_eng_settings SET analysis_on_arrival = false WHERE singleton RETURNING * INTO st;
  END IF;
  PERFORM app_private.mkt_audit('mkt_eng_settings', to_jsonb(st) - 'singleton');
  RETURN jsonb_build_object('analysis_enabled', st.analysis_enabled, 'analysis_on_arrival', st.analysis_on_arrival);
END $$;

-- ---------------------------------------------------------------- the server's steps (with the caller's rights)
-- A reply: checks the caller and the thread, records the reply as queued and returns what the platform needs. The
-- server then sends it and records the outcome with app_mkt_eng_send_result (service role).
CREATE FUNCTION public.app_mkt_eng_reply_prepare(p_thread uuid, p_body text, p_parent uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('engagement.reply'); t public.app_mkt_eng_threads; parent public.app_mkt_eng_items; item public.app_mkt_eng_items;
  body text := btrim(coalesce(p_body, ''));
BEGIN
  t := app_private.mkt_eng_thread_for(p_thread);
  IF body = '' THEN RAISE EXCEPTION 'mkt_eng_empty: Write the reply first' USING ERRCODE = 'WS422'; END IF;
  IF length(body) > 2000 THEN RAISE EXCEPTION 'mkt_eng_long: The reply is longer than the platforms take (2,000 characters)' USING ERRCODE = 'WS422'; END IF;
  IF t.connection_id IS NULL THEN
    RAISE EXCEPTION 'mkt_eng_no_account: Wassel does not hold the account this arrived on, so it cannot reply from here' USING ERRCODE = 'WS409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_mkt_eng_items x WHERE x.thread_id = t.id AND x.direction = 'out' AND x.send_state = 'queued'
              AND x.created_at > now() - interval '2 minutes') THEN
    RAISE EXCEPTION 'mkt_eng_busy: A reply on this conversation is still being sent' USING ERRCODE = 'WS409';
  END IF;
  IF p_parent IS NOT NULL THEN
    SELECT * INTO parent FROM public.app_mkt_eng_items WHERE id = p_parent AND thread_id = t.id AND direction = 'in' AND NOT removed;
    IF NOT FOUND THEN RAISE EXCEPTION 'mkt_eng_missing: No such comment in this conversation' USING ERRCODE = 'WS404'; END IF;
  ELSE
    SELECT * INTO parent FROM public.app_mkt_eng_items WHERE thread_id = t.id AND direction = 'in' AND NOT removed ORDER BY sent_at DESC LIMIT 1;
  END IF;
  INSERT INTO public.app_mkt_eng_items(thread_id, direction, body, sent_at, send_state, sent_by, parent_external_id)
  VALUES (t.id, 'out', body, now(), 'queued', me, CASE WHEN t.kind = 'comment' THEN coalesce(parent.external_id, t.external_thread_id) END)
  RETURNING * INTO item;
  RETURN jsonb_build_object('item_id', item.id, 'platform', t.platform, 'kind', t.kind, 'connection_id', t.connection_id,
    'thread_external_id', t.external_thread_id, 'reply_to', item.parent_external_id, 'person_external_id', t.person_external_id,
    'post_external_id', t.post_external_id, 'last_in_at', t.last_in_at, 'body', body);
END $$;

-- Hiding or showing a comment on the platform: the same two steps.
CREATE FUNCTION public.app_mkt_eng_hide_prepare(p_item uuid, p_hide boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_mkt_eng_items; t public.app_mkt_eng_threads;
BEGIN
  PERFORM app_private.mkt_require('engagement.moderate');
  SELECT * INTO i FROM public.app_mkt_eng_items WHERE id = p_item AND NOT removed;
  IF NOT FOUND THEN RAISE EXCEPTION 'mkt_eng_missing: No such comment' USING ERRCODE = 'WS404'; END IF;
  t := app_private.mkt_eng_thread_for(i.thread_id);
  IF t.kind <> 'comment' OR i.direction <> 'in' OR i.external_id IS NULL THEN
    RAISE EXCEPTION 'mkt_eng_hide_kind: Only people''s comments can be hidden' USING ERRCODE = 'WS422';
  END IF;
  IF t.connection_id IS NULL THEN
    RAISE EXCEPTION 'mkt_eng_no_account: Wassel does not hold the account this arrived on' USING ERRCODE = 'WS409';
  END IF;
  IF i.hide_state = 'queued' AND i.updated_at > now() - interval '2 minutes' THEN
    RAISE EXCEPTION 'mkt_eng_busy: This comment is still being changed' USING ERRCODE = 'WS409';
  END IF;
  IF i.hidden = coalesce(p_hide, true) THEN RETURN jsonb_build_object('item_id', i.id, 'unchanged', true); END IF;
  UPDATE public.app_mkt_eng_items SET hide_state = 'queued', hide_error = NULL WHERE id = i.id;
  RETURN jsonb_build_object('item_id', i.id, 'hide', coalesce(p_hide, true), 'platform', t.platform, 'connection_id', t.connection_id,
    'comment_external_id', i.external_id, 'post_external_id', t.post_external_id);
END $$;

-- Up to 40 incoming items not read yet, for the AI reading. Only while the company's switch is on. The scheduler (the
-- service role, no person) reads only while reading on arrival is on too.
CREATE FUNCTION public.app_mkt_eng_analysis_batch(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce((p->>'limit')::int, 40), 1), 40); st public.app_mkt_eng_settings;
BEGIN
  IF auth.uid() IS NOT NULL THEN PERFORM app_private.mkt_require('engagement.analysis_run'); END IF;
  SELECT * INTO st FROM public.app_mkt_eng_settings WHERE singleton;
  IF NOT coalesce(st.analysis_enabled, false) OR (auth.uid() IS NULL AND NOT coalesce(st.analysis_on_arrival, false)) THEN
    RAISE EXCEPTION 'mkt_eng_analysis_off: Reading opinions with AI is off for this company' USING ERRCODE = 'WS409';
  END IF;
  IF nullif(p->>'client_id', '') IS NOT NULL THEN PERFORM app_private.mkt_require_client((p->>'client_id')::uuid); END IF;
  RETURN jsonb_build_object(
    'remaining', (SELECT count(*) FROM public.app_mkt_eng_items i JOIN public.app_mkt_eng_threads t ON t.id = i.thread_id
                   WHERE i.direction = 'in' AND i.read_by IS NULL AND NOT i.removed AND btrim(i.body) <> ''
                     AND t.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND app_private.mkt_eng_matches(t, p)
                     AND (auth.uid() IS NULL OR app_private.mkt_eng_sees(t))),
    'items', coalesce((SELECT jsonb_agg(x ORDER BY x->>'sent_at' DESC) FROM (
      SELECT jsonb_build_object('id', i.id, 'body', left(i.body, 1500), 'platform', t.platform, 'kind', t.kind, 'sent_at', i.sent_at,
                                'post', left(coalesce(t.post_excerpt, ''), 300),
                                'project', app_private.mkt_eng_project_name(t.project_id)) x
        FROM public.app_mkt_eng_items i JOIN public.app_mkt_eng_threads t ON t.id = i.thread_id
       WHERE i.direction = 'in' AND i.read_by IS NULL AND NOT i.removed AND btrim(i.body) <> ''
         AND t.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND app_private.mkt_eng_matches(t, p)
         AND (auth.uid() IS NULL OR app_private.mkt_eng_sees(t))
       ORDER BY i.sent_at DESC LIMIT lim) q), '[]'::jsonb));
END $$;

-- The AI's readings, saved by the server. A person's reading stays.
CREATE FUNCTION public.app_mkt_eng_analysis_apply(p_readings jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r jsonb; i public.app_mkt_eng_items; t public.app_mkt_eng_threads; n int := 0; touched uuid[] := '{}';
BEGIN
  -- Only the server saves what the AI read (the ids it was given by the caller's own batch): a person cannot file a
  -- reading of their own under «ai».
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  IF jsonb_typeof(p_readings) <> 'array' OR jsonb_array_length(p_readings) > 40 THEN
    RAISE EXCEPTION 'mkt_eng_readings: At most 40 readings at a time' USING ERRCODE = 'WS422';
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_readings) LOOP
    SELECT * INTO i FROM public.app_mkt_eng_items WHERE id = (r->>'id')::uuid AND direction = 'in';
    CONTINUE WHEN NOT FOUND OR i.read_by = 'person';
    SELECT * INTO t FROM public.app_mkt_eng_threads WHERE id = i.thread_id;
    CONTINUE WHEN t.id IS NULL;
    CONTINUE WHEN r->>'sentiment' NOT IN ('positive', 'neutral', 'negative');
    UPDATE public.app_mkt_eng_items SET sentiment = r->>'sentiment',
           topics = ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(coalesce(r->'topics', '[]')) x WHERE x = ANY (app_private.mkt_eng_topics()) ORDER BY 1),
           buying_signal = coalesce((r->>'buying_signal')::boolean, false), is_question = coalesce((r->>'is_question')::boolean, false),
           read_by = 'ai', read_at = now()
     WHERE id = i.id;
    n := n + 1;
    IF NOT (t.id = ANY (touched)) THEN touched := touched || t.id; END IF;
  END LOOP;
  PERFORM app_private.mkt_eng_thread_refresh(x) FROM unnest(touched) x;
  RETURN n;
END $$;

-- What a summary reads: the period's counts (app_mkt_eng_analysis) and up to 80 of its comments and messages, the
-- negative and the questions first, then the newest.
CREATE FUNCTION public.app_mkt_eng_digest_sample(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d_from date := (p->>'from')::date; d_to date := (p->>'to')::date;
BEGIN
  PERFORM app_private.mkt_require('engagement.analysis_run');
  IF NOT coalesce((SELECT st.analysis_enabled FROM public.app_mkt_eng_settings st WHERE st.singleton), false) THEN
    RAISE EXCEPTION 'mkt_eng_analysis_off: Reading opinions with AI is off for this company' USING ERRCODE = 'WS409';
  END IF;
  -- A summary reads every conversation of the period, and everyone who opens the analysis reads it: only someone whose
  -- inbox reaches every conversation writes one.
  IF app_private.can('marketing', 'engagement.inbox') <> 'all' THEN
    RAISE EXCEPTION 'mkt_eng_summary_scope: Writing a summary needs the inbox at «all»' USING ERRCODE = 'WS403';
  END IF;
  IF nullif(p->>'client_id', '') IS NOT NULL THEN PERFORM app_private.mkt_require_client((p->>'client_id')::uuid); END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('body', left(x.body, 400), 'sentiment', x.sentiment, 'topics', to_jsonb(x.topics), 'platform', x.platform)) FROM (
    SELECT i.body, i.sentiment, i.topics, t.platform FROM public.app_mkt_eng_items i JOIN public.app_mkt_eng_threads t ON t.id = i.thread_id
     WHERE i.direction = 'in' AND NOT i.removed AND btrim(i.body) <> ''
       AND t.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND app_private.mkt_eng_matches(t, p - 'assigned' - 'sentiment' - 'topic' - 'buying')
       AND (i.sent_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN d_from AND d_to
     ORDER BY (i.sentiment = 'negative') DESC NULLS LAST, i.is_question DESC, i.sent_at DESC LIMIT 80) x), '[]'::jsonb);
END $$;

-- A summary the AI wrote, saved by the server: p.covers and p.created_by come from the caller's own
-- app_mkt_eng_analysis read (its 'covers' and 'reader'), after the server checked the caller's permission. A person
-- cannot save a summary the AI never wrote.
CREATE FUNCTION public.app_mkt_eng_digest_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE g public.app_mkt_eng_digests; covered uuid[]; writer uuid := nullif(p->>'created_by', '')::uuid; client uuid := nullif(p->>'client_id', '')::uuid;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  covered := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p->'covers', '[]'::jsonb)) x ORDER BY 1);
  IF cardinality(covered) = 0 OR EXISTS (SELECT 1 FROM unnest(covered) c WHERE NOT EXISTS (SELECT 1 FROM public.app_mkt_clients k WHERE k.id = c)) THEN
    RAISE EXCEPTION 'mkt_eng_summary: A summary covers at least one known client' USING ERRCODE = 'WS422';
  END IF;
  IF client IS NOT NULL AND covered <> ARRAY[client] THEN RAISE EXCEPTION 'mkt_eng_summary: The client and what it covers differ' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(btrim(p->>'summary_ar'), '') = '' OR coalesce(btrim(p->>'summary_en'), '') = '' THEN
    RAISE EXCEPTION 'mkt_eng_summary: A summary needs both languages' USING ERRCODE = 'WS422';
  END IF;
  -- A summary of several clients is filed under the company itself (or the first client it covers); covers decides
  -- who reads it.
  INSERT INTO public.app_mkt_eng_digests(mkt_client_id, period_from, period_to, project_id, platform, summary_ar, summary_en, points, item_count, covers, created_by)
  VALUES (coalesce(client, CASE WHEN app_private.mkt_default_client() = ANY (covered) THEN app_private.mkt_default_client() ELSE covered[1] END), (p->>'from')::date, (p->>'to')::date, nullif(p->>'project_id', '')::uuid, nullif(p->>'platform', ''),
          left(btrim(p->>'summary_ar'), 4000), left(btrim(p->>'summary_en'), 4000), coalesce(p->'points', '[]'::jsonb),
          coalesce((p->>'item_count')::int, 0), covered, writer)
  RETURNING * INTO g;
  RETURN jsonb_build_object('id', g.id, 'created_at', g.created_at);
END $$;

-- ---------------------------------------------------------------- the server's steps (service role only)
-- What arrived from a platform: one thread with its items. The account fixes the client and identity; the post, when
-- Wassel published it, gives the content, campaign and project. The same item twice is kept once; an edit replaces its
-- words (and its reading); a removed or hidden item is marked. Returns the thread id and the new incoming items' ids.
-- p: platform, kind, connection_id, external_thread_id, post_external_id, post_url, post_excerpt, person_external_id,
--    person_name, person_handle, items: [{ external_id, parent_external_id, direction, body, author_name, sent_at,
--    removed, hidden }]
CREATE FUNCTION public.app_mkt_eng_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE conn public.app_social_connections; pub public.mos_publications; content public.mos_content; t public.app_mkt_eng_threads;
  it jsonb; existing public.app_mkt_eng_items; added uuid[] := '{}'; new_id uuid; dir text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  IF nullif(p->>'connection_id', '') IS NOT NULL THEN
    SELECT * INTO conn FROM public.app_social_connections WHERE id = (p->>'connection_id')::uuid;
  END IF;
  IF nullif(p->>'post_external_id', '') IS NOT NULL THEN
    SELECT * INTO pub FROM public.mos_publications x
     WHERE x.external_id = p->>'post_external_id' AND x.status = 'published' ORDER BY x.published_at DESC NULLS LAST LIMIT 1;
    IF pub.id IS NOT NULL THEN SELECT * INTO content FROM public.mos_content WHERE id = pub.content_id; END IF;
  END IF;

  INSERT INTO public.app_mkt_eng_threads(platform, kind, connection_id, external_thread_id, post_external_id, post_url, post_excerpt,
      publication_id, content_id, campaign_id, project_id, person_external_id, person_name, person_handle,
      mkt_client_id, mkt_identity_id, last_item_at)
  VALUES (p->>'platform', p->>'kind', conn.id, p->>'external_thread_id', nullif(p->>'post_external_id', ''),
      coalesce(nullif(p->>'post_url', ''), pub.external_url), coalesce(nullif(left(p->>'post_excerpt', 500), ''), left(pub.caption, 500)),
      pub.id, content.id, coalesce(content.campaign_id, pub.campaign_id), content.project_id,
      nullif(p->>'person_external_id', ''), nullif(left(p->>'person_name', 200), ''), nullif(left(p->>'person_handle', 200), ''),
      coalesce(conn.mkt_client_id, content.mkt_client_id, app_private.mkt_default_client()),
      CASE WHEN conn.id IS NOT NULL THEN conn.mkt_identity_id WHEN content.id IS NOT NULL THEN content.mkt_identity_id ELSE app_private.mkt_default_identity() END,
      now())
  ON CONFLICT (platform, kind, external_thread_id) DO UPDATE SET
      connection_id = coalesce(app_mkt_eng_threads.connection_id, EXCLUDED.connection_id),
      person_name = coalesce(EXCLUDED.person_name, app_mkt_eng_threads.person_name),
      person_handle = coalesce(EXCLUDED.person_handle, app_mkt_eng_threads.person_handle),
      person_external_id = coalesce(app_mkt_eng_threads.person_external_id, EXCLUDED.person_external_id),
      post_url = coalesce(app_mkt_eng_threads.post_url, EXCLUDED.post_url),
      post_excerpt = coalesce(app_mkt_eng_threads.post_excerpt, EXCLUDED.post_excerpt)
  RETURNING * INTO t;

  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) LOOP
    new_id := NULL;
    CONTINUE WHEN nullif(it->>'external_id', '') IS NULL;
    dir := CASE WHEN it->>'direction' = 'out' THEN 'out' ELSE 'in' END;
    SELECT * INTO existing FROM public.app_mkt_eng_items WHERE thread_id = t.id AND external_id = it->>'external_id';
    IF FOUND THEN
      UPDATE public.app_mkt_eng_items SET
        body = CASE WHEN it ? 'body' THEN left(coalesce(it->>'body', ''), 8000) ELSE body END,
        removed = coalesce((it->>'removed')::boolean, removed), hidden = coalesce((it->>'hidden')::boolean, hidden),
        -- New words are a new opinion: an AI reading of the old words is dropped; a person's stays.
        sentiment = CASE WHEN it ? 'body' AND it->>'body' IS DISTINCT FROM body AND read_by = 'ai' THEN NULL ELSE sentiment END,
        read_by = CASE WHEN it ? 'body' AND it->>'body' IS DISTINCT FROM body AND read_by = 'ai' THEN NULL ELSE read_by END,
        read_at = CASE WHEN it ? 'body' AND it->>'body' IS DISTINCT FROM body AND read_by = 'ai' THEN NULL ELSE read_at END
       WHERE id = existing.id;
      CONTINUE;
    END IF;
    -- Our own reply coming back from the platform: the queued or sent item takes its id instead of a second copy.
    IF dir = 'out' THEN
      UPDATE public.app_mkt_eng_items SET external_id = it->>'external_id', send_state = 'sent', send_error = NULL
       WHERE id = (SELECT x.id FROM public.app_mkt_eng_items x WHERE x.thread_id = t.id AND x.direction = 'out' AND x.external_id IS NULL
                     AND x.send_state IN ('queued', 'unclear', 'sent') AND btrim(x.body) = btrim(coalesce(it->>'body', ''))
                   ORDER BY x.created_at LIMIT 1)
      RETURNING id INTO new_id;
      CONTINUE WHEN new_id IS NOT NULL;
    END IF;
    INSERT INTO public.app_mkt_eng_items(thread_id, external_id, parent_external_id, direction, body, author_name, sent_at, send_state, removed, hidden)
    VALUES (t.id, it->>'external_id', nullif(it->>'parent_external_id', ''), dir, left(coalesce(it->>'body', ''), 8000),
            nullif(left(it->>'author_name', 200), ''), coalesce(nullif(it->>'sent_at', '')::timestamptz, now()),
            CASE WHEN dir = 'in' THEN 'received' ELSE 'sent' END,
            coalesce((it->>'removed')::boolean, false), coalesce((it->>'hidden')::boolean, false))
    RETURNING id INTO new_id;
    IF dir = 'in' THEN added := added || new_id; END IF;
  END LOOP;

  PERFORM app_private.mkt_eng_thread_refresh(t.id);
  -- A person who writes again opens a finished conversation.
  IF cardinality(added) > 0 THEN
    UPDATE public.app_mkt_eng_threads SET status = 'open', done_at = NULL, done_by = NULL WHERE id = t.id AND status = 'done';
  END IF;
  RETURN jsonb_build_object('thread_id', t.id, 'added', to_jsonb(added), 'client_id', t.mkt_client_id);
END $$;

-- The outcome of a reply sent by the server.
CREATE FUNCTION public.app_mkt_eng_send_result(p_item uuid, p_state text, p_external_id text, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE th uuid;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  IF p_state NOT IN ('sent', 'failed', 'unclear') THEN RAISE EXCEPTION 'mkt_eng_state: Unknown state' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_mkt_eng_items SET send_state = p_state, external_id = coalesce(nullif(p_external_id, ''), external_id),
         send_error = CASE WHEN p_state = 'sent' THEN NULL ELSE left(p_error, 500) END, sent_at = CASE WHEN p_state = 'sent' THEN now() ELSE sent_at END
   WHERE id = p_item AND direction = 'out' RETURNING thread_id INTO th;
  IF th IS NOT NULL THEN PERFORM app_private.mkt_eng_thread_refresh(th); END IF;
END $$;

CREATE FUNCTION public.app_mkt_eng_hide_result(p_item uuid, p_hidden boolean, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_mkt_eng_items SET
    hidden = CASE WHEN p_error IS NULL THEN p_hidden ELSE hidden END,
    hide_state = CASE WHEN p_error IS NULL THEN NULL ELSE 'failed' END, hide_error = left(p_error, 500)
   WHERE id = p_item;
END $$;

-- What a sync reads for one platform: the accounts Wassel holds there, and the posts it published there in the last
-- 30 days (comments are read per post on platforms without webhooks).
CREATE FUNCTION public.app_mkt_eng_sync_targets(p_platform text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object(
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'external_id', c.external_id, 'account_kind', c.account_kind, 'name', c.display_name,
                                                               'client_id', c.mkt_client_id, 'identity_id', c.mkt_identity_id))
        FROM public.app_social_connections c
       WHERE c.health = 'connected' AND c.account_kind IN ('page', 'ig_account', 'profile', 'organization')
         AND (c.platform = p_platform OR (p_platform IN ('facebook', 'instagram') AND c.platform = 'meta'))), '[]'::jsonb),
    -- Each post with its content's client and identity: the server reads it with an account of that identity (else of
    -- that client), never with another client's account.
    'posts', coalesce((SELECT jsonb_agg(jsonb_build_object('publication_id', x.id, 'external_id', x.external_id, 'external_url', x.external_url,
                                                            'caption', left(x.caption, 300), 'published_at', x.published_at,
                                                            'client_id', mc.mkt_client_id, 'identity_id', mc.mkt_identity_id) ORDER BY x.published_at DESC)
        FROM (SELECT * FROM public.mos_publications x WHERE x.platform = p_platform AND x.status = 'published' AND x.external_id IS NOT NULL
                AND x.published_at > now() - interval '30 days' ORDER BY x.published_at DESC LIMIT 100) x
        LEFT JOIN public.mos_content mc ON mc.id = x.content_id), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- the Sales intake accepts 'social'
DO $intake$
DECLARE
  def text := pg_get_functiondef('app_private.sales_intake(text,text,jsonb)'::regprocedure);
  old_check text := $t$'missed_call','website')$t$;
  new_check text := $t$'missed_call','website','social')$t$;
BEGIN
  IF position(new_check IN def) = 0 THEN
    IF position(old_check IN def) = 0 THEN RAISE EXCEPTION 'sales_intake: the source check was not found'; END IF;
    EXECUTE replace(def, old_check, new_check);
  END IF;
  IF position(new_check IN pg_get_functiondef('app_private.sales_intake(text,text,jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'sales_intake does not accept social';
  END IF;
END $intake$;

-- ---------------------------------------------------------------- rights
REVOKE ALL ON FUNCTION app_private.mkt_eng_touch(), app_private.mkt_eng_topics(), app_private.mkt_eng_sees(public.app_mkt_eng_threads),
  app_private.mkt_eng_thread_for(uuid), app_private.mkt_eng_thread_refresh(uuid), app_private.mkt_eng_phone_hint(uuid),
  app_private.mkt_eng_user_json(uuid), app_private.mkt_eng_project_name(uuid), app_private.mkt_eng_thread_json(public.app_mkt_eng_threads),
  app_private.mkt_eng_matches(public.app_mkt_eng_threads, jsonb), app_private.mkt_eng_can_hold(uuid, uuid),
  app_private.mkt_eng_sales_task(public.app_mkt_eng_threads, uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.app_mkt_eng_me(), public.app_mkt_eng_inbox(jsonb), public.app_mkt_eng_thread(uuid), public.app_mkt_eng_people(uuid),
  public.app_mkt_eng_analysis(jsonb), public.app_mkt_eng_assign(uuid, uuid), public.app_mkt_eng_set_status(uuid, text),
  public.app_mkt_eng_label(uuid, text, text[], boolean, boolean), public.app_mkt_eng_to_sales(jsonb), public.app_mkt_eng_settings_save(jsonb),
  public.app_mkt_eng_reply_prepare(uuid, text, uuid), public.app_mkt_eng_hide_prepare(uuid, boolean), public.app_mkt_eng_analysis_batch(jsonb),
  public.app_mkt_eng_analysis_apply(jsonb), public.app_mkt_eng_digest_sample(jsonb), public.app_mkt_eng_digest_save(jsonb), public.app_mkt_eng_ingest(jsonb),
  public.app_mkt_eng_send_result(uuid, text, text, text), public.app_mkt_eng_hide_result(uuid, boolean, text),
  public.app_mkt_eng_sync_targets(text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.app_mkt_eng_me(), public.app_mkt_eng_inbox(jsonb), public.app_mkt_eng_thread(uuid), public.app_mkt_eng_people(uuid),
  public.app_mkt_eng_analysis(jsonb), public.app_mkt_eng_assign(uuid, uuid), public.app_mkt_eng_set_status(uuid, text),
  public.app_mkt_eng_label(uuid, text, text[], boolean, boolean), public.app_mkt_eng_to_sales(jsonb), public.app_mkt_eng_settings_save(jsonb),
  public.app_mkt_eng_reply_prepare(uuid, text, uuid), public.app_mkt_eng_hide_prepare(uuid, boolean), public.app_mkt_eng_analysis_batch(jsonb),
  public.app_mkt_eng_digest_sample(jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.app_mkt_eng_ingest(jsonb), public.app_mkt_eng_send_result(uuid, text, text, text),
  public.app_mkt_eng_hide_result(uuid, boolean, text), public.app_mkt_eng_sync_targets(text),
  public.app_mkt_eng_analysis_apply(jsonb), public.app_mkt_eng_digest_save(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_eng_ingest(jsonb), public.app_mkt_eng_send_result(uuid, text, text, text),
  public.app_mkt_eng_hide_result(uuid, boolean, text), public.app_mkt_eng_sync_targets(text),
  public.app_mkt_eng_analysis_apply(jsonb), public.app_mkt_eng_digest_save(jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
