-- Wassel HQ products (docs/hq/products.md; owner decisions 2026-12-23). One place to run the development of every
-- product and talk about it: products and their parts, goals with their steps, one current plan per product and goal,
-- discussions with comments on chosen lines, decisions, documents, relationships, checking, and each person's turn.
-- Control chain only. Every read and write is one operation of control_private.hq_pr_run(actor, via, op, args), reached
-- from HQ through public.hq_products and from Claude through public.hq_products_connector (the personal hqd_ tokens),
-- so a person can do through Claude exactly what their role lets them do in HQ.

SET LOCAL lock_timeout = '5s';

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.products.view', 'See products, goals, plans and discussions', 'الاطلاع على المنتجات والأهداف والخطط والنقاشات'),
  ('hq.products.discuss', 'Write in discussions and add ideas and decisions', 'الكتابة في النقاشات وإضافة الأفكار والقرارات'),
  ('hq.products.plan', 'Write goals, plans and documents', 'كتابة الأهداف والخطط والمستندات'),
  ('hq.products.build', 'Move the work of a goal and send it for checking', 'نقل الهدف بين مراحله وإرساله للفحص'),
  ('hq.products.check', 'Check finished work and agree plans', 'فحص العمل المنجز والموافقة على الخطط'),
  ('hq.products.manage', 'Set products, their leads and the direction', 'إدارة المنتجات ومسؤوليها والاتجاه العام'),
  ('hq.products.dashboard', 'See the development dashboard', 'الاطلاع على لوحة سير التطوير')
ON CONFLICT (key) DO NOTHING;

-- Whoever works in the development space today works here; the release-key holder (the owner) also manages.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT DISTINCT p.user_id, k.key FROM public.fleet_operator_permissions p
CROSS JOIN (VALUES ('hq.products.view'), ('hq.products.discuss'), ('hq.products.plan'), ('hq.products.build'),
  ('hq.products.check'), ('hq.products.dashboard')) AS k(key)
WHERE p.key IN ('hq.dev.use', 'fleet.release')
ON CONFLICT DO NOTHING;
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.products.manage' FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
WHERE p.key = 'fleet.release'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

-- Products and their parts: two levels only. Leads left empty on a part are its product's.
CREATE TABLE public.hq_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid REFERENCES public.hq_products(id) ON DELETE RESTRICT,
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 2 AND 80),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 80),
  workspace text REFERENCES public.hq_dev_workspaces(key) ON DELETE SET NULL,
  manager_id uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  lead_id uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  want text NOT NULL DEFAULT '' CHECK (char_length(want) <= 4000),
  client_can text NOT NULL DEFAULT '' CHECK (char_length(client_can) <= 4000),
  -- A connection names who we wait on outside, and who of us talks to them.
  outside_party text NOT NULL DEFAULT '' CHECK (char_length(outside_party) <= 200),
  outside_contact uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  sort integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (parent_id IS DISTINCT FROM id)
);
CREATE INDEX hq_products_parent ON public.hq_products(parent_id, sort);

ALTER TABLE public.hq_dev_goals
  ADD COLUMN product_id uuid REFERENCES public.hq_products(id) ON DELETE RESTRICT,
  ADD COLUMN step text NOT NULL DEFAULT 'wanted' CHECK (step IN ('wanted', 'planning', 'building', 'on_test', 'live')),
  ADD COLUMN step_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN version_one boolean NOT NULL DEFAULT true,
  ADD COLUMN test_url text NOT NULL DEFAULT '' CHECK (test_url = '' OR (char_length(test_url) <= 500 AND test_url ~ '^https://[^\s]+$')),
  ADD COLUMN test_how text NOT NULL DEFAULT '' CHECK (char_length(test_how) <= 4000),
  ADD COLUMN support_ticket_id uuid REFERENCES public.hq_tickets(id) ON DELETE SET NULL;
CREATE INDEX hq_dev_goals_product ON public.hq_dev_goals(product_id, sort);

-- "Done when" lines gain a checker and a result. done_at stays the mark of a line that works.
ALTER TABLE public.hq_dev_goal_checks
  ADD COLUMN need text NOT NULL DEFAULT 'business' CHECK (need IN ('business', 'technical', 'owner')),
  ADD COLUMN checker_id uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN result text CHECK (result IN ('works', 'fails')),
  ADD COLUMN result_note text NOT NULL DEFAULT '' CHECK (char_length(result_note) <= 8000),
  ADD COLUMN result_at timestamptz,
  ADD COLUMN result_by uuid,
  ADD COLUMN result_via text,
  ADD COLUMN independent boolean NOT NULL DEFAULT false,
  ADD COLUMN reminded_at timestamptz;

-- The builder's own small pieces.
CREATE TABLE public.hq_goal_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id uuid NOT NULL REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 300),
  sort integer NOT NULL DEFAULT 0,
  done_at timestamptz,
  done_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_goal_tasks_goal ON public.hq_goal_tasks(goal_id, sort);

-- "Now": about five lines, replaced and not appended. A draft waits for the responsible person.
CREATE TABLE public.hq_product_now (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid UNIQUE REFERENCES public.hq_products(id) ON DELETE CASCADE,
  goal_id uuid UNIQUE REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 1500),
  at timestamptz, by uuid, via text,
  draft text CHECK (draft IS NULL OR char_length(draft) <= 1500),
  draft_at timestamptz, draft_by uuid, draft_via text,
  CHECK (num_nonnulls(product_id, goal_id) = 1)
);

-- Plans and documents: one current version each, older versions kept.
CREATE TABLE public.hq_product_docs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES public.hq_products(id) ON DELETE CASCADE,
  goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('plan', 'document')),
  doc_type text NOT NULL DEFAULT 'other' CHECK (doc_type IN ('plan', 'spec', 'research', 'notes', 'guide', 'design', 'other')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  current_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CHECK (num_nonnulls(product_id, goal_id) = 1)
);
CREATE UNIQUE INDEX hq_product_docs_plan_product ON public.hq_product_docs(product_id) WHERE kind = 'plan' AND product_id IS NOT NULL;
CREATE UNIQUE INDEX hq_product_docs_plan_goal ON public.hq_product_docs(goal_id) WHERE kind = 'plan' AND goal_id IS NOT NULL;
CREATE INDEX hq_product_docs_goal ON public.hq_product_docs(goal_id);
CREATE INDEX hq_product_docs_product ON public.hq_product_docs(product_id);

CREATE TABLE public.hq_product_doc_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id uuid NOT NULL REFERENCES public.hq_product_docs(id) ON DELETE CASCADE,
  no integer NOT NULL,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 400000),
  brief text NOT NULL DEFAULT '' CHECK (char_length(brief) <= 800),
  change text NOT NULL DEFAULT '' CHECK (char_length(change) <= 2000),
  file_id uuid REFERENCES public.hq_dev_files(id) ON DELETE SET NULL,
  state text NOT NULL CHECK (state IN ('proposed', 'current', 'old', 'refused')),
  base_id uuid REFERENCES public.hq_product_doc_versions(id) ON DELETE SET NULL,
  comment_id uuid,
  author uuid, via text NOT NULL, at timestamptz NOT NULL DEFAULT now(), agreed_at timestamptz,
  UNIQUE (doc_id, no)
);
CREATE UNIQUE INDEX hq_product_doc_versions_proposed ON public.hq_product_doc_versions(doc_id) WHERE state = 'proposed';
ALTER TABLE public.hq_product_docs ADD FOREIGN KEY (current_id) REFERENCES public.hq_product_doc_versions(id) ON DELETE SET NULL;

-- Agreeing a plan: the product manager and the technical lead; a disagreement goes to the owner, whose answer ends it.
CREATE TABLE public.hq_product_plan_answers (
  version_id uuid NOT NULL REFERENCES public.hq_product_doc_versions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  final boolean NOT NULL DEFAULT false,
  agree boolean NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (version_id, user_id, final)
);

CREATE TABLE public.hq_product_discussions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES public.hq_products(id) ON DELETE CASCADE,
  goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'discussion' CHECK (kind IN ('discussion', 'idea', 'problem')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  created_by uuid, via text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz, closed_by uuid, closed_note text NOT NULL DEFAULT '' CHECK (char_length(closed_note) <= 2000),
  CHECK (num_nonnulls(product_id, goal_id) <= 1)
);
CREATE INDEX hq_product_discussions_goal ON public.hq_product_discussions(goal_id, last_at DESC);
CREATE INDEX hq_product_discussions_product ON public.hq_product_discussions(product_id, last_at DESC);

CREATE TABLE public.hq_product_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  discussion_id uuid NOT NULL REFERENCES public.hq_product_discussions(id) ON DELETE CASCADE,
  author uuid, via text NOT NULL CHECK (via IN ('app', 'connector', 'email')),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 100000),
  client_key text CHECK (client_key IS NULL OR char_length(client_key) BETWEEN 8 AND 80),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  edited_at timestamptz,
  -- Written by email before HQ held discussions, and brought in later: its real writer (author when they have an
  -- account, otherwise their name here) and its real time (at).
  brought_at timestamptz,
  written_by text NOT NULL DEFAULT '' CHECK (char_length(written_by) <= 120)
);
CREATE INDEX hq_product_messages_discussion ON public.hq_product_messages(discussion_id, at);
CREATE UNIQUE INDEX hq_product_messages_once ON public.hq_product_messages(author, client_key) WHERE client_key IS NOT NULL;

-- A message's comments: each tied to chosen lines of a plan, a document or an earlier message, or answering one.
CREATE TABLE public.hq_product_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.hq_product_messages(id) ON DELETE CASCADE,
  discussion_id uuid NOT NULL REFERENCES public.hq_product_discussions(id) ON DELETE CASCADE,
  reply_to uuid REFERENCES public.hq_product_comments(id) ON DELETE CASCADE,
  version_id uuid REFERENCES public.hq_product_doc_versions(id) ON DELETE CASCADE,
  on_message_id uuid REFERENCES public.hq_product_messages(id) ON DELETE CASCADE,
  line_from integer, line_to integer,
  quote text NOT NULL DEFAULT '' CHECK (char_length(quote) <= 8000),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 20000),
  sort integer NOT NULL DEFAULT 0,
  settled_at timestamptz, settled_by uuid,
  applied_id uuid REFERENCES public.hq_product_doc_versions(id) ON DELETE SET NULL,
  CHECK (num_nonnulls(reply_to, version_id, on_message_id) = 1),
  CHECK (reply_to IS NOT NULL OR (line_from >= 1 AND line_to >= line_from AND quote <> ''))
);
CREATE INDEX hq_product_comments_message ON public.hq_product_comments(message_id, sort);
CREATE INDEX hq_product_comments_discussion ON public.hq_product_comments(discussion_id);
CREATE INDEX hq_product_comments_version ON public.hq_product_comments(version_id);
ALTER TABLE public.hq_product_doc_versions ADD FOREIGN KEY (comment_id) REFERENCES public.hq_product_comments(id) ON DELETE SET NULL;

-- Someone named in a message or a plan. It stays their turn until they answer or press Seen.
CREATE TABLE public.hq_product_mentions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.hq_product_messages(id) ON DELETE CASCADE,
  version_id uuid REFERENCES public.hq_product_doc_versions(id) ON DELETE CASCADE,
  by uuid,
  needs_reply boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CHECK (num_nonnulls(message_id, version_id) = 1)
);
CREATE UNIQUE INDEX hq_product_mentions_message ON public.hq_product_mentions(message_id, user_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX hq_product_mentions_version ON public.hq_product_mentions(version_id, user_id) WHERE version_id IS NOT NULL;
CREATE INDEX hq_product_mentions_open ON public.hq_product_mentions(user_id) WHERE closed_at IS NULL;

CREATE TABLE public.hq_product_reads (
  discussion_id uuid NOT NULL REFERENCES public.hq_product_discussions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (discussion_id, user_id)
);

-- "Mentioned in": filled by itself from the links written in messages and plans.
CREATE TABLE public.hq_product_refs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id uuid REFERENCES public.hq_product_messages(id) ON DELETE CASCADE,
  doc_id uuid REFERENCES public.hq_product_docs(id) ON DELETE CASCADE,
  to_kind text NOT NULL CHECK (to_kind IN ('product', 'goal', 'doc', 'discussion')),
  to_id uuid NOT NULL,
  part text NOT NULL DEFAULT '',
  snippet text NOT NULL DEFAULT '',
  by uuid, at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(message_id, doc_id) = 1)
);
CREATE INDEX hq_product_refs_to ON public.hq_product_refs(to_kind, to_id);

-- "Waiting on": set by a person; another goal or product, or someone outside.
CREATE TABLE public.hq_product_waits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES public.hq_products(id) ON DELETE CASCADE,
  goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  on_product_id uuid REFERENCES public.hq_products(id) ON DELETE CASCADE,
  on_goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  outside text NOT NULL DEFAULT '' CHECK (char_length(outside) <= 200),
  contact_id uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  why text NOT NULL DEFAULT '' CHECK (char_length(why) <= 1000),
  by uuid, since timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK (num_nonnulls(product_id, goal_id) = 1),
  CHECK (num_nonnulls(on_product_id, on_goal_id) + (outside <> '')::integer = 1)
);
CREATE INDEX hq_product_waits_from ON public.hq_product_waits(goal_id) WHERE ended_at IS NULL;
CREATE INDEX hq_product_waits_on ON public.hq_product_waits(on_goal_id) WHERE ended_at IS NULL;

CREATE TABLE public.hq_product_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES public.hq_products(id) ON DELETE CASCADE,
  goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  discussion_id uuid REFERENCES public.hq_product_discussions(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 3 AND 4000),
  state text NOT NULL CHECK (state IN ('suggested', 'decided', 'withdrawn')),
  suggested_by uuid, via text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid, decided_at timestamptz,
  CHECK (num_nonnulls(product_id, goal_id) <= 1)
);
CREATE INDEX hq_product_decisions_goal ON public.hq_product_decisions(goal_id);
CREATE INDEX hq_product_decisions_product ON public.hq_product_decisions(product_id);

-- What a person is told, once per event. The sender (Edge Function hq-notify) claims and settles rows.
CREATE TABLE public.hq_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('mention', 'reply', 'decide', 'agree', 'check', 'returned', 'ready', 'unblocked', 'postponed', 'news', 'summary')),
  push boolean NOT NULL,
  source_key text NOT NULL,
  place text NOT NULL CHECK (place ~ '^#/[A-Za-z0-9/?=&_.-]*$'),
  discussion_id uuid REFERENCES public.hq_product_discussions(id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  reply_hash text,
  at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  claimed_at timestamptz,
  tries integer NOT NULL DEFAULT 0,
  pushed_at timestamptz, emailed_at timestamptz, summed_at timestamptz,
  UNIQUE (user_id, source_key)
);
CREATE INDEX hq_notices_open ON public.hq_notices(user_id, at DESC);
CREATE INDEX hq_notices_due ON public.hq_notices(at) WHERE pushed_at IS NULL AND emailed_at IS NULL AND summed_at IS NULL AND push;
CREATE UNIQUE INDEX hq_notices_reply ON public.hq_notices(reply_hash) WHERE reply_hash IS NOT NULL;

CREATE TABLE public.hq_notice_prefs (
  user_id uuid PRIMARY KEY REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  language text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en')),
  push_on boolean NOT NULL DEFAULT true,
  email_on boolean NOT NULL DEFAULT true,
  quiet_from time NOT NULL DEFAULT '22:00',
  quiet_to time NOT NULL DEFAULT '07:00',
  morning_on boolean NOT NULL DEFAULT true,
  morning_at time NOT NULL DEFAULT '08:00',
  morning_day date
);

CREATE TABLE public.hq_push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (char_length(endpoint) BETWEEN 20 AND 2000 AND endpoint ~ '^https://[^\s]+$'),
  p256dh text NOT NULL CHECK (char_length(p256dh) BETWEEN 20 AND 200),
  auth text NOT NULL CHECK (char_length(auth) BETWEEN 8 AND 100),
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  renewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_push_devices_user ON public.hq_push_devices(user_id);

ALTER TABLE public.hq_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_goal_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_now ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_doc_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_plan_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_discussions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_waits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_product_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_notice_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_products, public.hq_goal_tasks, public.hq_product_now, public.hq_product_docs, public.hq_product_doc_versions, public.hq_product_plan_answers, public.hq_product_discussions, public.hq_product_messages, public.hq_product_comments, public.hq_product_mentions, public.hq_product_reads, public.hq_product_refs, public.hq_product_waits, public.hq_product_decisions, public.hq_notices, public.hq_notice_prefs, public.hq_push_devices FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_products, public.hq_goal_tasks, public.hq_product_now, public.hq_product_docs, public.hq_product_doc_versions, public.hq_product_plan_answers, public.hq_product_discussions, public.hq_product_messages, public.hq_product_comments, public.hq_product_mentions, public.hq_product_reads, public.hq_product_refs, public.hq_product_waits, public.hq_product_decisions, public.hq_notices, public.hq_notice_prefs, public.hq_push_devices TO service_role;

-- Files of a document, a message or a check result live in the private hq-dev bucket.
ALTER TABLE public.hq_dev_files DROP CONSTRAINT hq_dev_files_owner_kind_check;
ALTER TABLE public.hq_dev_files ADD CONSTRAINT hq_dev_files_owner_kind_check
  CHECK (owner_kind IN ('source', 'ticket', 'screen', 'station', 'product', 'product_message', 'product_check'));

-- ---------------------------------------------------------------------------------------------------------------
-- The first list of products

DO $$
DECLARE r record; v_id uuid; v_part text[]; n integer := 0; m integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('المشاريع والمخزون', 'Projects & Inventory', 'inventory',
      ARRAY[ARRAY['الوكيل الهندسي', 'Engineering agent'], ARRAY['النموذج ثلاثي الأبعاد', '3D model']]),
    ('التسويق', 'Marketing', 'marketing',
      ARRAY[ARRAY['وكيل التسويق', 'Marketing agent'], ARRAY['المنشورات والإعلانات', 'Posts and ads'], ARRAY['المنافسون', 'Competitors']]),
    ('المبيعات', 'Sales', 'sales',
      ARRAY[ARRAY['إدارة العملاء', 'CRM'], ARRAY['وكيل المبيعات', 'Sales agent'], ARRAY['واتساب', 'WhatsApp']]),
    ('إدارة الأملاك', 'Property Management', 'property',
      ARRAY[ARRAY['وكيل الأملاك', 'Property agent'], ARRAY['إيجار', 'Ejar']]),
    ('المنصة', 'Platform', 'technical',
      ARRAY[ARRAY['الأساس', 'Foundation'], ARRAY['الربط بالأنظمة', 'Connections'], ARRAY['المدفوعات', 'Payments'],
        ARRAY['قواعد البيانات والاستضافة', 'Databases and hosting'], ARRAY['الإصدارات والاختبار', 'Releases and testing'],
        ARRAY['الأمان والصلاحيات', 'Security and permissions']])
  ) AS x(ar, en, ws, parts) LOOP
    INSERT INTO public.hq_products(name_ar, name_en, workspace, sort) VALUES (r.ar, r.en, r.ws, n) RETURNING id INTO v_id;
    n := n + 1; m := 0;
    FOREACH v_part SLICE 1 IN ARRAY r.parts LOOP
      INSERT INTO public.hq_products(parent_id, name_ar, name_en, sort) VALUES (v_id, v_part[1], v_part[2], m);
      m := m + 1;
    END LOOP;
  END LOOP;
END $$;

-- Goals written before products: their product comes from their workspace, their step from where they stood.
UPDATE public.hq_dev_goals g SET
  product_id = (SELECT p.id FROM public.hq_products p WHERE p.workspace = g.workspace AND p.parent_id IS NULL),
  -- One that was ready to check goes back to Building: its builder sends it with a TEST address, so its checkers are asked.
  step = CASE WHEN g.status = 'done' THEN 'live' WHEN g.status = 'ready_to_check' THEN 'building'
    WHEN EXISTS (SELECT 1 FROM public.hq_dev_goal_updates u WHERE u.goal_id = g.id AND u.kind = 'update') THEN 'building' ELSE 'wanted' END,
  status = CASE WHEN g.status = 'ready_to_check' THEN 'on_track' ELSE g.status END;
UPDATE public.hq_dev_goal_checks SET result = 'works', result_at = done_at, result_by = done_by WHERE done_at IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers (some read one another, so their bodies are checked when they run, by control/test/hq-products.test.mjs)

SET LOCAL check_function_bodies = off;

CREATE FUNCTION control_private.hq_pr_name(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif(btrim(o.full_name), ''), split_part(o.email, '@', 1)) FROM public.fleet_operators o WHERE o.user_id = p_user;
$$;

CREATE FUNCTION control_private.hq_pr_person(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT CASE WHEN p_user IS NULL THEN NULL ELSE jsonb_build_object('id', p_user, 'name', control_private.hq_pr_name(p_user)) END;
$$;

CREATE FUNCTION control_private.hq_pr_need(p_user uuid, p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.hq_goals_can(p_user, p_key) THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = p_key;
  END IF;
END $$;

-- A person work can be given to: active and able to see products.
CREATE FUNCTION control_private.hq_pr_known(p_user uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_user IS NOT NULL AND NOT control_private.hq_goals_can(p_user, 'hq.products.view') THEN
    RAISE EXCEPTION 'invalid_person' USING ERRCODE = '22023';
  END IF;
  RETURN p_user;
END $$;

-- Keys and passwords never belong in HQ's text (they would be read by everyone and by Claude).
CREATE FUNCTION control_private.hq_pr_clean(p_text text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_text ~ '(sk-[A-Za-z0-9_-]{20,}|[sprw]k_(live|test)_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abeprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|hqd_[0-9a-f]{40,}|sbp_[0-9a-f]{30,}|whsec_[A-Za-z0-9+/=]{20,}|\mre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}|EAA[A-Za-z0-9]{60,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.)'
     OR p_text ~* '(api[_ -]?key|secret|token|password|passwd|كلمة المرور|المفتاح)["''`]?\s*[:=]\s*["''`]?(?=[A-Za-z0-9_/+.-]*[0-9])(?=[A-Za-z0-9_/+.-]*[A-Za-z])[A-Za-z0-9_/+.-]{16,}' THEN
    RAISE EXCEPTION 'looks_like_secret' USING ERRCODE = '22023';
  END IF;
  RETURN p_text;
END $$;

-- Text for people: an argument checked for length and for secrets.
CREATE FUNCTION control_private.hq_pr_text(a jsonb, p_name text, p_min integer, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, control_private, pg_temp AS $$
  SELECT control_private.hq_pr_clean(control_private.hq_dev_text(a, p_name, p_min, p_max));
$$;

CREATE FUNCTION control_private.hq_pr_bool(a jsonb, p_name text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a -> p_name IS NULL OR jsonb_typeof(a -> p_name) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(a -> p_name) <> 'boolean' THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
  RETURN (a ->> p_name)::boolean;
END $$;

-- The words of a text without its link marks: [name](hq:goal/<id>) reads as "name".
CREATE FUNCTION control_private.hq_pr_plain(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT regexp_replace(p_text, '\[([^\]\n]{1,200})\]\(hq:[^)\s]+\)', '\1', 'g');
$$;

CREATE FUNCTION control_private.hq_pr_snip(p_text text, p_max integer DEFAULT 160) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, control_private, pg_temp AS $$
  SELECT CASE WHEN char_length(x) > p_max THEN left(x, p_max - 1) || '…' ELSE x END
  FROM (SELECT btrim(regexp_replace(control_private.hq_pr_plain(coalesce(p_text, '')), '\s+', ' ', 'g')) AS x) s;
$$;

CREATE FUNCTION control_private.hq_pr_manager(p_product uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(p.manager_id, u.manager_id) FROM public.hq_products p LEFT JOIN public.hq_products u ON u.id = p.parent_id WHERE p.id = p_product;
$$;
CREATE FUNCTION control_private.hq_pr_lead(p_product uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(p.lead_id, u.lead_id) FROM public.hq_products p LEFT JOIN public.hq_products u ON u.id = p.parent_id WHERE p.id = p_product;
$$;

-- The owner of the direction: who manages products (the release-key holder first).
CREATE FUNCTION control_private.hq_pr_owner() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT o.user_id FROM public.fleet_operators o
  WHERE o.email NOT LIKE '%@example.invalid' AND control_private.hq_goals_can(o.user_id, 'hq.products.manage')
  ORDER BY control_private.hq_goals_can(o.user_id, 'fleet.release') DESC, o.added_at, o.email LIMIT 1;
$$;

-- May this person speak for the product: its manager, its technical lead, or whoever manages products.
CREATE FUNCTION control_private.hq_pr_leads(p_user uuid, p_product uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT control_private.hq_goals_can(p_user, 'hq.products.manage')
    OR coalesce(p_user IN (control_private.hq_pr_manager(p_product), control_private.hq_pr_lead(p_product)), false);
$$;

CREATE FUNCTION control_private.hq_pr_builds(p_user uuid, p_goal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.hq_dev_goals g WHERE g.id = p_goal AND g.owner_id = p_user)
    OR EXISTS (SELECT 1 FROM public.hq_dev_goal_people p WHERE p.goal_id = p_goal AND p.user_id = p_user);
$$;

-- Who checks a "done when" line: the named person, else by what it needs; never someone who built it. NULL when no
-- one else can: then an independent Claude review may answer it.
CREATE FUNCTION control_private.hq_pr_checker(c public.hq_dev_goal_checks) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT x.who FROM (SELECT g.product_id AS p FROM public.hq_dev_goals g WHERE g.id = c.goal_id) s,
    LATERAL (VALUES (1, c.checker_id),
      (2, CASE c.need WHEN 'business' THEN control_private.hq_pr_manager(s.p) WHEN 'technical' THEN control_private.hq_pr_lead(s.p) END),
      (3, CASE WHEN c.need = 'owner' THEN control_private.hq_pr_owner() END),
      (4, CASE WHEN c.need <> 'owner' THEN control_private.hq_pr_manager(s.p) END),
      (5, CASE WHEN c.need <> 'owner' THEN control_private.hq_pr_lead(s.p) END),
      (6, control_private.hq_pr_owner())) AS x(n, who)
  WHERE x.who IS NOT NULL AND NOT control_private.hq_pr_builds(x.who, c.goal_id) AND control_private.hq_goals_can(x.who, 'hq.products.check')
  ORDER BY x.n LIMIT 1;
$$;

-- Tell someone, once per event; never the person who did it.
CREATE FUNCTION control_private.hq_pr_tell(p_user uuid, p_actor uuid, p_kind text, p_key text, p_place text, p_discussion uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_user IS NULL OR p_user IS NOT DISTINCT FROM p_actor OR NOT control_private.hq_goals_can(p_user, 'hq.products.view') THEN RETURN; END IF;
  INSERT INTO public.hq_notices(user_id, kind, push, source_key, place, discussion_id, data)
  VALUES (p_user, p_kind, p_kind IN ('mention', 'reply', 'decide', 'agree', 'check', 'returned', 'ready', 'unblocked', 'postponed'), p_key, p_place, p_discussion,
    coalesce(p_data, '{}'::jsonb) || jsonb_build_object('by', control_private.hq_pr_name(p_actor)))
  ON CONFLICT (user_id, source_key) DO NOTHING;
END $$;

-- The subject an argument names: {productId} or {goalId}; neither is allowed only when p_required is false.
CREATE FUNCTION control_private.hq_pr_subject(a jsonb, p_required boolean, OUT product uuid, OUT goal uuid, OUT of_product uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  product := control_private.hq_dev_uuid(a, 'productId', false);
  goal := control_private.hq_dev_uuid(a, 'goalId', false);
  IF goal IS NOT NULL THEN
    product := NULL;
    SELECT g.product_id INTO of_product FROM public.hq_dev_goals g WHERE g.id = goal;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
  ELSIF product IS NOT NULL THEN
    of_product := product;
    IF NOT EXISTS (SELECT 1 FROM public.hq_products p WHERE p.id = product) THEN RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002'; END IF;
  ELSIF p_required THEN
    RAISE EXCEPTION 'invalid_subject' USING ERRCODE = '22023';
  END IF;
END $$;

-- Reads the links and names written in a text: refs for "Mentioned in", mentions for people.
CREATE FUNCTION control_private.hq_pr_read_links(p_text text, p_message uuid, p_doc uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE m text[]; v_at integer;
BEGIN
  FOR m IN SELECT regexp_matches(p_text, '(\[[^\]\n]{1,200}\]\(hq:(product|goal|doc|discussion)/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(#[^)\s]{1,200})?\))', 'g') LOOP
    v_at := strpos(p_text, m[1]);
    INSERT INTO public.hq_product_refs(message_id, doc_id, to_kind, to_id, part, snippet, by)
    SELECT p_message, p_doc, m[2], m[3]::uuid, coalesce(substr(m[4], 2), ''),
      control_private.hq_pr_snip(substr(p_text, greatest(1, v_at - 90), char_length(m[1]) + 90 + least(90, v_at)), 240), p_actor
    WHERE NOT EXISTS (SELECT 1 FROM public.hq_product_refs r WHERE r.message_id IS NOT DISTINCT FROM p_message AND r.doc_id IS NOT DISTINCT FROM p_doc
      AND r.to_kind = m[2] AND r.to_id = m[3]::uuid AND r.part = coalesce(substr(m[4], 2), ''));
  END LOOP;
END $$;

CREATE FUNCTION control_private.hq_pr_named(p_text text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT m[1]::uuid), '{}')
  FROM regexp_matches(coalesce(p_text, ''), '\]\(hq:person/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') AS m
  WHERE control_private.hq_goals_can(m[1]::uuid, 'hq.products.view');
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- What the screens show

CREATE FUNCTION control_private.hq_pr_label(p_product uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'nameAr', p.name_ar, 'nameEn', p.name_en, 'parentId', p.parent_id,
    'parentAr', u.name_ar, 'parentEn', u.name_en)
  FROM public.hq_products p LEFT JOIN public.hq_products u ON u.id = p.parent_id WHERE p.id = p_product;
$$;

CREATE FUNCTION control_private.hq_pr_wait_json(w public.hq_product_waits) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', w.id, 'goalId', w.goal_id, 'productId', w.product_id,
    'title', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = w.goal_id), 'product', control_private.hq_pr_label(w.product_id),
    'onGoalId', w.on_goal_id, 'onTitle', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = w.on_goal_id),
    'onStep', (SELECT g.step FROM public.hq_dev_goals g WHERE g.id = w.on_goal_id),
    'onProduct', control_private.hq_pr_label(w.on_product_id), 'outside', w.outside, 'contact', control_private.hq_pr_person(w.contact_id),
    'why', w.why, 'since', w.since, 'days', control_private.hq_today() - (w.since AT TIME ZONE 'Asia/Riyadh')::date, 'endedAt', w.ended_at);
$$;

CREATE FUNCTION control_private.hq_pr_goal(g public.hq_dev_goals) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', g.id, 'title', g.title, 'want', g.end_goal, 'step', g.step, 'stepAt', g.step_at, 'health', g.status,
    'product', control_private.hq_pr_label(g.product_id), 'versionOne', g.version_one, 'draft', g.draft,
    'owner', control_private.hq_pr_person(g.owner_id),
    'helpers', (SELECT coalesce(jsonb_agg(control_private.hq_pr_person(p.user_id)), '[]'::jsonb) FROM public.hq_dev_goal_people p WHERE p.goal_id = g.id),
    'startOn', g.start_on, 'targetOn', g.target_on, 'daysLeft', g.target_on - control_private.hq_today(),
    'late', g.step <> 'live' AND g.status NOT IN ('done', 'dropped', 'paused') AND coalesce(g.target_on < control_private.hq_today(), false),
    'liveAt', g.done_at, 'sort', g.sort, 'version', g.version,
    'checks', (SELECT jsonb_build_object('total', count(*), 'works', count(*) FILTER (WHERE c.result = 'works'), 'fails', count(*) FILTER (WHERE c.result = 'fails'),
      'waiting', count(*) FILTER (WHERE c.result IS NULL AND c.sent_at IS NOT NULL)) FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id),
    'tasks', (SELECT jsonb_build_object('total', count(*), 'done', count(t.done_at)) FROM public.hq_goal_tasks t WHERE t.goal_id = g.id),
    'waits', (SELECT coalesce(jsonb_agg(control_private.hq_pr_wait_json(w) ORDER BY w.since), '[]'::jsonb) FROM public.hq_product_waits w
      WHERE w.goal_id = g.id AND w.ended_at IS NULL));
$$;

CREATE FUNCTION control_private.hq_pr_version(v public.hq_product_doc_versions, p_body boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', v.id, 'docId', v.doc_id, 'no', v.no, 'state', v.state, 'brief', v.brief, 'change', v.change, 'baseId', v.base_id,
    'by', control_private.hq_pr_person(v.author), 'via', v.via, 'at', v.at, 'agreedAt', v.agreed_at,
    'comment', (SELECT jsonb_build_object('id', c.id, 'discussionId', c.discussion_id, 'messageId', c.message_id) FROM public.hq_product_comments c WHERE c.id = v.comment_id),
    'file', (SELECT jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'path', f.path) FROM public.hq_dev_files f WHERE f.id = v.file_id),
    'answers', (SELECT coalesce(jsonb_agg(jsonb_build_object('by', control_private.hq_pr_person(x.user_id), 'agree', x.agree, 'final', x.final, 'note', x.note, 'at', x.at) ORDER BY x.at), '[]'::jsonb)
      FROM public.hq_product_plan_answers x WHERE x.version_id = v.id),
    'waitingOn', CASE WHEN v.state = 'proposed' THEN (SELECT coalesce(jsonb_agg(control_private.hq_pr_person(u)), '[]'::jsonb) FROM unnest(control_private.hq_pr_plan_waits(v.id)) u) END)
    || CASE WHEN p_body THEN jsonb_build_object('body', v.body) ELSE '{}'::jsonb END;
$$;

CREATE FUNCTION control_private.hq_pr_doc(d public.hq_product_docs, p_body boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'kind', d.kind, 'type', d.doc_type, 'title', d.title, 'archivedAt', d.archived_at,
    'productId', d.product_id, 'goalId', d.goal_id, 'goalTitle', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = d.goal_id),
    'product', control_private.hq_pr_label(coalesce(d.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = d.goal_id))),
    'current', (SELECT control_private.hq_pr_version(v, p_body) FROM public.hq_product_doc_versions v WHERE v.id = d.current_id),
    'proposed', (SELECT control_private.hq_pr_version(v, p_body) FROM public.hq_product_doc_versions v WHERE v.doc_id = d.id AND v.state = 'proposed'),
    'versions', (SELECT count(*) FROM public.hq_product_doc_versions v WHERE v.doc_id = d.id));
$$;

CREATE FUNCTION control_private.hq_pr_now(p_product uuid, p_goal uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('body', n.body, 'at', n.at, 'by', control_private.hq_pr_person(n.by), 'via', n.via,
    'draft', n.draft, 'draftAt', n.draft_at, 'draftBy', control_private.hq_pr_person(n.draft_by), 'draftVia', n.draft_via,
    -- The plan or a decision is newer than these words.
    'old', n.at IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.hq_product_docs d JOIN public.hq_product_doc_versions v ON v.id = d.current_id
        WHERE d.kind = 'plan' AND (d.product_id = p_product OR d.goal_id = p_goal) AND coalesce(v.agreed_at, v.at) > n.at)
      OR EXISTS (SELECT 1 FROM public.hq_product_decisions x WHERE x.state = 'decided' AND (x.product_id = p_product OR x.goal_id = p_goal) AND x.decided_at > n.at)))
  FROM public.hq_product_now n WHERE n.product_id = p_product OR n.goal_id = p_goal;
$$;

CREATE FUNCTION control_private.hq_pr_decision(x public.hq_product_decisions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'body', x.body, 'state', x.state, 'goalId', x.goal_id, 'productId', x.product_id, 'discussionId', x.discussion_id,
    'suggestedBy', control_private.hq_pr_person(x.suggested_by), 'via', x.via, 'at', x.at, 'by', control_private.hq_pr_person(x.decided_by), 'decidedAt', x.decided_at);
$$;

CREATE FUNCTION control_private.hq_pr_talk(d public.hq_product_discussions, p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'goalId', d.goal_id, 'productId', d.product_id,
    'goalTitle', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = d.goal_id),
    'product', control_private.hq_pr_label(coalesce(d.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = d.goal_id))),
    'by', control_private.hq_pr_person(d.created_by), 'at', d.created_at, 'lastAt', d.last_at, 'closedAt', d.closed_at, 'closedNote', d.closed_note,
    'messages', (SELECT count(*) FROM public.hq_product_messages m WHERE m.discussion_id = d.id),
    'unread', (SELECT count(*) FROM public.hq_product_messages m WHERE m.discussion_id = d.id AND m.author IS DISTINCT FROM p_actor AND m.brought_at IS NULL
      AND m.at > coalesce((SELECT r.at FROM public.hq_product_reads r WHERE r.discussion_id = d.id AND r.user_id = p_actor), '-infinity'::timestamptz)),
    'waitingOn', (SELECT coalesce(jsonb_agg(DISTINCT control_private.hq_pr_person(n.user_id)), '[]'::jsonb) FROM public.hq_product_mentions n
      JOIN public.hq_product_messages m ON m.id = n.message_id WHERE m.discussion_id = d.id AND n.needs_reply AND n.closed_at IS NULL),
    'openComments', (SELECT count(*) FROM public.hq_product_comments c WHERE c.discussion_id = d.id AND c.reply_to IS NULL AND c.settled_at IS NULL),
    'last', (SELECT jsonb_build_object('by', coalesce(control_private.hq_pr_person(m.author), CASE WHEN m.written_by <> '' THEN jsonb_build_object('id', NULL, 'name', m.written_by) END), 'text', control_private.hq_pr_snip(CASE WHEN m.body <> '' THEN m.body
        ELSE (SELECT c.body FROM public.hq_product_comments c WHERE c.message_id = m.id ORDER BY c.sort LIMIT 1) END))
      FROM public.hq_product_messages m WHERE m.discussion_id = d.id ORDER BY m.at DESC LIMIT 1),
    'decision', (SELECT control_private.hq_pr_decision(x) FROM public.hq_product_decisions x WHERE x.discussion_id = d.id AND x.state = 'decided' ORDER BY x.decided_at DESC LIMIT 1));
$$;

-- Whose answer a proposed plan still waits for: the manager and the technical lead (not the proposer, who agrees by
-- proposing); the owner alone after a disagreement, or when the product has no leads yet.
CREATE FUNCTION control_private.hq_pr_plan_waits(p_version uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_product_doc_versions; v_product uuid; v_need uuid[]; v_owner uuid := control_private.hq_pr_owner();
BEGIN
  SELECT * INTO v FROM public.hq_product_doc_versions WHERE id = p_version;
  SELECT coalesce(d.product_id, g.product_id) INTO v_product FROM public.hq_product_docs d LEFT JOIN public.hq_dev_goals g ON g.id = d.goal_id WHERE d.id = v.doc_id;
  IF EXISTS (SELECT 1 FROM public.hq_product_plan_answers x WHERE x.version_id = p_version AND NOT x.agree AND NOT x.final) THEN
    RETURN CASE WHEN v_owner IS NULL THEN '{}'::uuid[] ELSE ARRAY[v_owner] END;
  END IF;
  SELECT coalesce(array_agg(DISTINCT u), '{}') INTO v_need FROM unnest(ARRAY[control_private.hq_pr_manager(v_product), control_private.hq_pr_lead(v_product)]) u
  WHERE u IS NOT NULL AND control_private.hq_goals_can(u, 'hq.products.check');
  IF v_need = '{}' AND v_owner IS NOT NULL THEN v_need := ARRAY[v_owner]; END IF;
  RETURN ARRAY(SELECT u FROM unnest(v_need) u WHERE u IS DISTINCT FROM v.author
    AND NOT EXISTS (SELECT 1 FROM public.hq_product_plan_answers x WHERE x.version_id = p_version AND x.user_id = u AND x.agree));
END $$;

-- A version becomes the current one; the earlier one is kept.
CREATE FUNCTION control_private.hq_pr_make_current(p_version uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_product_doc_versions; d public.hq_product_docs; u uuid; v_place text;
BEGIN
  SELECT * INTO v FROM public.hq_product_doc_versions WHERE id = p_version;
  UPDATE public.hq_product_doc_versions SET state = 'old' WHERE doc_id = v.doc_id AND state = 'current';
  UPDATE public.hq_product_doc_versions SET state = 'current', agreed_at = now() WHERE id = v.id;
  UPDATE public.hq_product_docs SET current_id = v.id WHERE id = v.doc_id RETURNING * INTO d;
  DELETE FROM public.hq_product_refs WHERE doc_id = d.id;
  PERFORM control_private.hq_pr_read_links(v.body, NULL, d.id, v.author);
  v_place := '#/doc/' || d.id;
  -- People named in the text for the first time are told; the same name in a later version is not news.
  FOREACH u IN ARRAY control_private.hq_pr_named(v.body) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.hq_product_mentions n JOIN public.hq_product_doc_versions x ON x.id = n.version_id WHERE x.doc_id = d.id AND n.user_id = u)
       AND u IS DISTINCT FROM v.author THEN
      INSERT INTO public.hq_product_mentions(user_id, version_id, by) VALUES (u, v.id, v.author) ON CONFLICT DO NOTHING;
      PERFORM control_private.hq_pr_tell(u, v.author, 'mention', 'version:' || v.id, v_place, NULL, jsonb_build_object('title', d.title));
    END IF;
  END LOOP;
  -- Whoever builds the goal hears that its plan is agreed (in the morning summary).
  IF d.kind = 'plan' AND d.goal_id IS NOT NULL THEN
    FOR u IN SELECT g.owner_id FROM public.hq_dev_goals g WHERE g.id = d.goal_id UNION SELECT p.user_id FROM public.hq_dev_goal_people p WHERE p.goal_id = d.goal_id LOOP
      PERFORM control_private.hq_pr_tell(u, p_actor, 'news', 'agreed:' || v.id, v_place, NULL, jsonb_build_object('title', d.title, 'what', 'plan_agreed'));
    END LOOP;
  END IF;
END $$;

-- Everything waiting for one person, from all products.
CREATE FUNCTION control_private.hq_pr_turn(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'reply', coalesce((SELECT jsonb_agg(j ORDER BY (j ->> 'needsReply')::boolean DESC, j ->> 'at') FROM (
      SELECT jsonb_build_object('type', 'mention', 'id', n.id, 'needsReply', n.needs_reply, 'by', control_private.hq_pr_person(n.by), 'at', n.at,
        'title', d.title, 'kind', d.kind, 'discussionId', d.id, 'messageId', m.id, 'goalId', d.goal_id, 'goalTitle', g.title,
        'product', control_private.hq_pr_label(coalesce(d.product_id, g.product_id)),
        'text', control_private.hq_pr_snip(CASE WHEN m.body <> '' THEN m.body ELSE (SELECT c.body FROM public.hq_product_comments c WHERE c.message_id = m.id ORDER BY c.sort LIMIT 1) END),
        'comments', (SELECT count(*) FROM public.hq_product_comments c WHERE c.message_id = m.id),
        'place', '#/discussion/' || d.id || '?m=' || m.id) AS j
      FROM public.hq_product_mentions n JOIN public.hq_product_messages m ON m.id = n.message_id
      JOIN public.hq_product_discussions d ON d.id = m.discussion_id LEFT JOIN public.hq_dev_goals g ON g.id = d.goal_id
      WHERE n.user_id = p_user AND n.closed_at IS NULL
      UNION ALL
      SELECT jsonb_build_object('type', 'named', 'id', n.id, 'needsReply', false, 'by', control_private.hq_pr_person(n.by), 'at', n.at,
        'title', x.title, 'goalId', x.goal_id, 'goalTitle', g.title, 'product', control_private.hq_pr_label(coalesce(x.product_id, g.product_id)), 'place', '#/doc/' || x.id)
      FROM public.hq_product_mentions n JOIN public.hq_product_doc_versions v ON v.id = n.version_id JOIN public.hq_product_docs x ON x.id = v.doc_id
      LEFT JOIN public.hq_dev_goals g ON g.id = x.goal_id WHERE n.user_id = p_user AND n.closed_at IS NULL
      UNION ALL
      SELECT jsonb_build_object('type', 'decide', 'id', x.id, 'needsReply', true, 'by', control_private.hq_pr_person(x.suggested_by), 'at', x.at,
        'title', control_private.hq_pr_snip(x.body), 'goalId', x.goal_id, 'goalTitle', g.title, 'discussionId', x.discussion_id,
        'product', control_private.hq_pr_label(coalesce(x.product_id, g.product_id)),
        'place', CASE WHEN x.discussion_id IS NOT NULL THEN '#/discussion/' || x.discussion_id WHEN x.goal_id IS NOT NULL THEN '#/goal/' || x.goal_id || '?tab=decisions'
          WHEN x.product_id IS NOT NULL THEN '#/product/' || x.product_id || '?tab=decisions' ELSE '#/turn' END)
      FROM public.hq_product_decisions x LEFT JOIN public.hq_dev_goals g ON g.id = x.goal_id
      WHERE x.state = 'suggested' AND p_user = coalesce(control_private.hq_pr_manager(coalesce(x.product_id, g.product_id)), control_private.hq_pr_owner())
      UNION ALL
      -- Something added without a product: whoever leads a product, or the owner, places it.
      SELECT jsonb_build_object('type', 'place', 'id', d.id, 'needsReply', false, 'by', control_private.hq_pr_person(d.created_by), 'at', d.created_at, 'title', d.title, 'kind', d.kind,
        'discussionId', d.id, 'place', '#/discussion/' || d.id)
      FROM public.hq_product_discussions d WHERE d.product_id IS NULL AND d.goal_id IS NULL AND d.closed_at IS NULL
        AND (p_user = control_private.hq_pr_owner() OR EXISTS (SELECT 1 FROM public.hq_products p WHERE p.manager_id = p_user AND p.archived_at IS NULL))
      UNION ALL
      SELECT jsonb_build_object('type', 'placeGoal', 'id', g.id, 'needsReply', false, 'by', control_private.hq_pr_person(g.created_by), 'at', g.created_at, 'title', g.title,
        'goalId', g.id, 'place', '#/goal/' || g.id)
      FROM public.hq_dev_goals g WHERE g.product_id IS NULL AND g.status NOT IN ('done', 'dropped')
        AND (p_user = control_private.hq_pr_owner() OR EXISTS (SELECT 1 FROM public.hq_products p WHERE p.manager_id = p_user AND p.archived_at IS NULL))
    ) s), '[]'::jsonb),
    'do', coalesce((SELECT jsonb_agg(j ORDER BY o, s) FROM (
      SELECT 0 AS o, c.sort AS s, jsonb_build_object('type', 'returned', 'id', c.id, 'title', c.title, 'note', c.result_note, 'by', control_private.hq_pr_person(c.result_by), 'at', c.result_at,
        'goalId', g.id, 'goalTitle', g.title, 'product', control_private.hq_pr_label(g.product_id), 'place', '#/goal/' || g.id || '?line=' || c.id) AS j
      FROM public.hq_dev_goal_checks c JOIN public.hq_dev_goals g ON g.id = c.goal_id
      WHERE c.result = 'fails' AND g.step <> 'live' AND g.status <> 'dropped' AND control_private.hq_pr_builds(p_user, g.id)
      UNION ALL
      SELECT 1, 0, jsonb_build_object('type', 'now', 'id', n.id, 'title', coalesce(g.title, p.name_en), 'titleAr', coalesce(g.title, p.name_ar), 'by', control_private.hq_pr_person(n.draft_by), 'at', n.draft_at,
        'goalId', n.goal_id, 'productId', n.product_id, 'product', control_private.hq_pr_label(coalesce(n.product_id, g.product_id)),
        'place', CASE WHEN n.goal_id IS NOT NULL THEN '#/goal/' || n.goal_id ELSE '#/product/' || n.product_id END)
      FROM public.hq_product_now n LEFT JOIN public.hq_dev_goals g ON g.id = n.goal_id LEFT JOIN public.hq_products p ON p.id = n.product_id
      WHERE n.draft IS NOT NULL AND p_user = control_private.hq_pr_now_owner(n.product_id, n.goal_id)
      UNION ALL
      SELECT 2, g.sort, jsonb_build_object('type', 'goal', 'id', g.id, 'title', g.title, 'goalId', g.id, 'goal', control_private.hq_pr_goal(g), 'at', g.updated_at,
        'product', control_private.hq_pr_label(g.product_id), 'place', '#/goal/' || g.id)
      FROM public.hq_dev_goals g WHERE g.owner_id = p_user AND g.status NOT IN ('done', 'dropped', 'paused') AND NOT g.draft
        -- On TEST it is the checkers' turn, unless a line added since was never sent to anyone.
        AND (g.step IN ('wanted', 'planning', 'building') OR (g.step = 'on_test' AND EXISTS (SELECT 1 FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id AND c.result IS NULL AND c.sent_at IS NULL)))
    ) s), '[]'::jsonb),
    'check', coalesce((SELECT jsonb_agg(j ORDER BY j ->> 'at') FROM (
      SELECT jsonb_build_object('type', 'lines', 'id', g.id, 'title', g.title, 'goalId', g.id, 'product', control_private.hq_pr_label(g.product_id), 'by', control_private.hq_pr_person(g.owner_id),
        'at', min(c.sent_at), 'testUrl', g.test_url, 'how', g.test_how, 'lines', jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title) ORDER BY c.sort),
        'place', '#/goal/' || g.id) AS j
      FROM public.hq_dev_goal_checks c JOIN public.hq_dev_goals g ON g.id = c.goal_id
      WHERE g.step = 'on_test' AND g.status NOT IN ('done', 'dropped', 'paused') AND c.result IS NULL AND c.sent_at IS NOT NULL AND control_private.hq_pr_checker(c) = p_user
      GROUP BY g.id
      UNION ALL
      SELECT jsonb_build_object('type', 'plan', 'id', v.id, 'title', d.title, 'docId', d.id, 'goalId', d.goal_id, 'goalTitle', g.title,
        'product', control_private.hq_pr_label(coalesce(d.product_id, g.product_id)), 'by', control_private.hq_pr_person(v.author), 'at', v.at, 'text', control_private.hq_pr_snip(v.change),
        'disagreed', EXISTS (SELECT 1 FROM public.hq_product_plan_answers x WHERE x.version_id = v.id AND NOT x.agree), 'place', '#/doc/' || d.id || '?v=' || v.id)
      FROM public.hq_product_doc_versions v JOIN public.hq_product_docs d ON d.id = v.doc_id LEFT JOIN public.hq_dev_goals g ON g.id = d.goal_id
      WHERE v.state = 'proposed' AND d.kind = 'plan' AND p_user = ANY (control_private.hq_pr_plan_waits(v.id))
      UNION ALL
      SELECT jsonb_build_object('type', 'live', 'id', g.id, 'title', g.title, 'goalId', g.id, 'product', control_private.hq_pr_label(g.product_id), 'by', control_private.hq_pr_person(g.owner_id),
        'at', g.updated_at, 'place', '#/goal/' || g.id)
      FROM public.hq_dev_goals g WHERE g.step = 'on_test' AND g.status NOT IN ('done', 'dropped', 'paused')
        AND p_user = coalesce(control_private.hq_pr_lead(g.product_id), control_private.hq_pr_owner())
        AND EXISTS (SELECT 1 FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id)
        AND NOT EXISTS (SELECT 1 FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id AND c.result IS DISTINCT FROM 'works')
    ) s), '[]'::jsonb));
$$;

-- Who answers for "Now": the goal's responsible person, the product's manager (its technical lead when it has none).
CREATE FUNCTION control_private.hq_pr_now_owner(p_product uuid, p_goal uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT CASE WHEN p_goal IS NOT NULL THEN coalesce((SELECT g.owner_id FROM public.hq_dev_goals g WHERE g.id = p_goal), control_private.hq_pr_owner())
    ELSE coalesce(control_private.hq_pr_manager(p_product), control_private.hq_pr_lead(p_product), control_private.hq_pr_owner()) END;
$$;

CREATE FUNCTION control_private.hq_pr_turn_count(p_user uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_array_length(t -> 'reply') + jsonb_array_length(t -> 'check')
    + (SELECT count(*)::integer FROM jsonb_array_elements(t -> 'do') x WHERE x ->> 'type' <> 'goal')
  FROM (SELECT control_private.hq_pr_turn(p_user) AS t) s;
$$;

-- A step of a goal, written in its history.
CREATE FUNCTION control_private.hq_pr_step(p_goal uuid, p_step text, p_actor uuid, p_via text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_old text;
BEGIN
  SELECT step INTO v_old FROM public.hq_dev_goals WHERE id = p_goal;
  IF v_old = p_step THEN RETURN; END IF;
  UPDATE public.hq_dev_goals SET step = p_step, step_at = now(), updated_at = now(), version = version + 1 WHERE id = p_goal;
  -- The note on the map follows its goal.
  UPDATE public.hq_dev_tickets y SET status = CASE p_step WHEN 'building' THEN 'building' WHEN 'on_test' THEN 'checking' WHEN 'live' THEN 'done' ELSE 'open' END,
    closed_at = CASE WHEN p_step = 'live' THEN now() END, updated_at = now(), version = version + 1
  FROM public.hq_dev_goal_links l WHERE l.goal_id = p_goal AND l.ticket_id = y.id;
  PERFORM control_private.hq_goals_event(p_goal, p_actor, p_via, 'step: ' || v_old || ' ' || p_step || CASE WHEN coalesce(p_note, '') <> '' THEN ' ' || p_note ELSE '' END, NULL, NULL);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Reading

CREATE FUNCTION control_private.hq_pr_read(p_actor uuid, p_op text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_id uuid; v_text text; s record; p public.hq_products; g public.hq_dev_goals; d public.hq_product_docs; x public.hq_product_discussions;
  v public.hq_product_doc_versions; v_all boolean;
BEGIN
  CASE p_op
  WHEN 'me' THEN
    RETURN jsonb_build_object('id', p_actor, 'name', control_private.hq_pr_name(p_actor), 'today', control_private.hq_today(),
      'keys', (SELECT coalesce(jsonb_agg(k.key ORDER BY k.key), '[]'::jsonb) FROM public.fleet_operator_permissions k WHERE k.user_id = p_actor AND (k.key LIKE 'hq.products.%' OR k.key = 'hq.dev.use')),
      'owner', control_private.hq_pr_owner() = p_actor, 'turn', control_private.hq_pr_turn_count(p_actor));

  WHEN 'turn' THEN RETURN control_private.hq_pr_turn(p_actor);
  WHEN 'turn.count' THEN RETURN to_jsonb(control_private.hq_pr_turn_count(p_actor));

  WHEN 'people' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', control_private.hq_pr_name(o.user_id),
        'checks', control_private.hq_goals_can(o.user_id, 'hq.products.check'), 'builds', control_private.hq_goals_can(o.user_id, 'hq.products.build'))
        ORDER BY control_private.hq_pr_name(o.user_id)), '[]'::jsonb)
      FROM public.fleet_operators o WHERE o.active AND o.email NOT LIKE '%@example.invalid' AND control_private.hq_goals_can(o.user_id, 'hq.products.view')
        AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = o.user_id AND u.banned_until > now()));

  WHEN 'products' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'parentId', q.parent_id, 'nameAr', q.name_ar, 'nameEn', q.name_en, 'sort', q.sort, 'archivedAt', q.archived_at,
        'manager', control_private.hq_pr_person(control_private.hq_pr_manager(q.id)), 'lead', control_private.hq_pr_person(control_private.hq_pr_lead(q.id)),
        'ownManager', q.manager_id, 'ownLead', q.lead_id, 'now', control_private.hq_pr_snip((SELECT n.body FROM public.hq_product_now n WHERE n.product_id = q.id), 200),
        'steps', (SELECT coalesce(jsonb_object_agg(z.step, z.n), '{}'::jsonb) FROM (SELECT y.step, count(*) AS n FROM public.hq_dev_goals y WHERE y.product_id = q.id AND y.status <> 'dropped' GROUP BY y.step) z),
        'late', (SELECT count(*) FROM public.hq_dev_goals y WHERE y.product_id = q.id AND y.step <> 'live' AND y.status NOT IN ('done', 'dropped', 'paused') AND y.target_on < control_private.hq_today()),
        'waiting', (SELECT count(DISTINCT w.goal_id) FROM public.hq_product_waits w JOIN public.hq_dev_goals y ON y.id = w.goal_id WHERE y.product_id = q.id AND y.status <> 'dropped' AND w.ended_at IS NULL),
        'talks', (SELECT count(*) FROM public.hq_product_discussions t WHERE t.closed_at IS NULL AND (t.product_id = q.id OR t.goal_id IN (SELECT y.id FROM public.hq_dev_goals y WHERE y.product_id = q.id)))
      ) ORDER BY q.sort, q.created_at), '[]'::jsonb) FROM public.hq_products q WHERE q.archived_at IS NULL OR coalesce(control_private.hq_pr_bool(a, 'archived'), false));

  WHEN 'product' THEN
    SELECT * INTO p FROM public.hq_products WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_pr_label(p.id) || jsonb_build_object('workspace', p.workspace, 'want', p.want, 'clientCan', p.client_can, 'archivedAt', p.archived_at, 'version', p.version,
      'manager', control_private.hq_pr_person(control_private.hq_pr_manager(p.id)), 'lead', control_private.hq_pr_person(control_private.hq_pr_lead(p.id)),
      'ownManager', p.manager_id, 'ownLead', p.lead_id, 'outside', p.outside_party, 'contact', control_private.hq_pr_person(p.outside_contact),
      'canLead', control_private.hq_pr_leads(p_actor, p.id), 'answersNow', control_private.hq_pr_now_owner(p.id, NULL) = p_actor,
      'now', control_private.hq_pr_now(p.id, NULL),
      'plan', (SELECT control_private.hq_pr_doc(z, true) FROM public.hq_product_docs z WHERE z.product_id = p.id AND z.kind = 'plan'),
      'parts', (SELECT coalesce(jsonb_agg(control_private.hq_pr_label(q.id) || jsonb_build_object('goals', (SELECT count(*) FROM public.hq_dev_goals y WHERE y.product_id = q.id AND y.status <> 'dropped'))
        ORDER BY q.sort), '[]'::jsonb) FROM public.hq_products q WHERE q.parent_id = p.id AND q.archived_at IS NULL),
      'goals', (SELECT coalesce(jsonb_agg(control_private.hq_pr_goal(y) ORDER BY y.sort, y.created_at), '[]'::jsonb) FROM public.hq_dev_goals y
        WHERE (y.product_id = p.id OR y.product_id IN (SELECT q.id FROM public.hq_products q WHERE q.parent_id = p.id)) AND y.status <> 'dropped'),
      'waits', (SELECT coalesce(jsonb_agg(control_private.hq_pr_wait_json(w) ORDER BY w.since), '[]'::jsonb) FROM public.hq_product_waits w WHERE w.product_id = p.id AND w.ended_at IS NULL),
      'counts', control_private.hq_pr_counts(p.id, NULL));

  WHEN 'goals' THEN
    v_text := coalesce(control_private.hq_dev_text(a, 'show', 0, 20), 'open');
    IF v_text NOT IN ('open', 'live', 'all', 'dropped') THEN RAISE EXCEPTION 'invalid_show' USING ERRCODE = '22023'; END IF;
    v_id := CASE WHEN a ->> 'person' = 'me' THEN p_actor ELSE control_private.hq_dev_uuid(a, 'person', false) END;
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_pr_goal(y) ORDER BY y.sort, y.created_at), '[]'::jsonb) FROM public.hq_dev_goals y
      WHERE (CASE v_text WHEN 'open' THEN y.step <> 'live' AND y.status NOT IN ('done', 'dropped') WHEN 'live' THEN y.step = 'live' WHEN 'dropped' THEN y.status = 'dropped' ELSE true END)
        AND (v_id IS NULL OR control_private.hq_pr_builds(v_id, y.id))
        AND (NOT a ? 'productId' OR a ->> 'productId' IS NULL OR y.product_id = control_private.hq_dev_uuid(a, 'productId', false)
          OR y.product_id IN (SELECT q.id FROM public.hq_products q WHERE q.parent_id = control_private.hq_dev_uuid(a, 'productId', false))));

  WHEN 'goal' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_pr_goal(g) || jsonb_build_object('canLead', control_private.hq_pr_leads(p_actor, g.product_id), 'builds', control_private.hq_pr_builds(p_actor, g.id),
      'mine', g.created_by = p_actor, 'answersNow', control_private.hq_pr_now_owner(NULL, g.id) = p_actor,
      'manager', control_private.hq_pr_person(control_private.hq_pr_manager(g.product_id)), 'lead', control_private.hq_pr_person(control_private.hq_pr_lead(g.product_id)),
      'testUrl', g.test_url, 'testHow', g.test_how, 'now', control_private.hq_pr_now(NULL, g.id),
      'plan', (SELECT control_private.hq_pr_doc(z, true) FROM public.hq_product_docs z WHERE z.goal_id = g.id AND z.kind = 'plan'),
      'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'need', c.need, 'named', c.checker_id, 'checker', control_private.hq_pr_person(control_private.hq_pr_checker(c)),
          'sentAt', c.sent_at, 'result', c.result, 'note', c.result_note, 'by', control_private.hq_pr_person(c.result_by), 'at', c.result_at, 'via', c.result_via, 'independent', c.independent,
          'files', control_private.hq_pr_files('product_check', c.id)) ORDER BY c.sort, c.created_at), '[]'::jsonb) FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id),
      'taskList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'done', t.done_at IS NOT NULL) ORDER BY t.sort, t.created_at), '[]'::jsonb) FROM public.hq_goal_tasks t WHERE t.goal_id = g.id),
      'holding', (SELECT coalesce(jsonb_agg(control_private.hq_pr_wait_json(w) ORDER BY w.since), '[]'::jsonb) FROM public.hq_product_waits w WHERE w.on_goal_id = g.id AND w.ended_at IS NULL),
      'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'title', coalesce(t.title, pr.title, nullif(l.label, ''), l.url), 'url', l.url, 'ticketId', l.ticket_id, 'processId', l.process_id)
          ORDER BY l.created_at), '[]'::jsonb) FROM public.hq_dev_goal_links l LEFT JOIN public.hq_dev_tickets t ON t.id = l.ticket_id LEFT JOIN public.hq_dev_processes pr ON pr.id = l.process_id WHERE l.goal_id = g.id),
      'supportTicket', (SELECT jsonb_build_object('id', t.id, 'number', t.number, 'title', t.title) FROM public.hq_tickets t WHERE t.id = g.support_ticket_id AND control_private.hq_goals_can(p_actor, 'hq.tickets.view')),
      'counts', control_private.hq_pr_counts(NULL, g.id));

  WHEN 'history' THEN
    v_id := control_private.hq_dev_uuid(a, 'goalId', true);
    RETURN jsonb_build_object(
      'wants', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', h.old_text, 'by', control_private.hq_pr_person(h.changed_by), 'at', h.changed_at) ORDER BY h.changed_at DESC), '[]'::jsonb)
        FROM public.hq_dev_goal_end_history h WHERE h.goal_id = v_id),
      'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'by', control_private.hq_pr_person(u.author), 'via', u.via, 'at', u.created_at, 'text', u.happened, 'blocked', u.blocked,
          'next', u.next_step, 'to', u.status_to) ORDER BY u.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM public.hq_dev_goal_updates y WHERE y.goal_id = v_id ORDER BY y.created_at DESC LIMIT 200) u));

  WHEN 'ticket.goals' THEN
    IF a ->> 'mapTicketId' IS NOT NULL THEN
      RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'title', y.title, 'step', y.step)), '[]'::jsonb) FROM public.hq_dev_goals y JOIN public.hq_dev_goal_links l ON l.goal_id = y.id
        WHERE l.ticket_id = control_private.hq_dev_uuid(a, 'mapTicketId', true));
    END IF;
    PERFORM control_private.hq_pr_need(p_actor, 'hq.tickets.view');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'title', y.title, 'step', y.step) ORDER BY y.created_at), '[]'::jsonb)
      FROM public.hq_dev_goals y WHERE y.support_ticket_id = control_private.hq_dev_uuid(a, 'ticketId', true));

  WHEN 'discussions' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    v_all := coalesce(control_private.hq_pr_bool(a, 'inside'), false);
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_pr_talk(t, p_actor) ORDER BY (t.closed_at IS NOT NULL), t.last_at DESC), '[]'::jsonb) FROM public.hq_product_discussions t
      WHERE t.goal_id = s.goal OR t.product_id = s.product
        OR (v_all AND s.product IS NOT NULL AND t.goal_id IN (SELECT y.id FROM public.hq_dev_goals y WHERE y.product_id = s.product)));

  WHEN 'discussion' THEN
    SELECT * INTO x FROM public.hq_product_discussions WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'discussion_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_pr_talk(x, p_actor) || jsonb_build_object(
      'canLead', control_private.hq_pr_leads(p_actor, coalesce(x.product_id, (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = x.goal_id))),
      'mine', x.created_by = p_actor, 'readAt', (SELECT r.at FROM public.hq_product_reads r WHERE r.discussion_id = x.id AND r.user_id = p_actor),
      'planId', (SELECT z.id FROM public.hq_product_docs z WHERE z.kind = 'plan' AND (z.goal_id = x.goal_id OR z.product_id = x.product_id)),
      'docs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'title', z.title, 'kind', z.kind) ORDER BY z.kind DESC, z.created_at), '[]'::jsonb) FROM public.hq_product_docs z
        WHERE z.archived_at IS NULL AND z.current_id IS NOT NULL AND (z.goal_id = x.goal_id OR z.product_id = x.product_id OR z.product_id = (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = x.goal_id))),
      'decisions', (SELECT coalesce(jsonb_agg(control_private.hq_pr_decision(z) ORDER BY z.at), '[]'::jsonb) FROM public.hq_product_decisions z WHERE z.discussion_id = x.id AND z.state <> 'withdrawn'),
      'list', (SELECT coalesce(jsonb_agg(control_private.hq_pr_message(m, p_actor) ORDER BY m.at), '[]'::jsonb) FROM public.hq_product_messages m WHERE m.discussion_id = x.id));

  WHEN 'docs' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_pr_doc(z, false) ORDER BY z.created_at DESC), '[]'::jsonb) FROM public.hq_product_docs z
      WHERE z.kind = 'document' AND (z.archived_at IS NULL OR coalesce(control_private.hq_pr_bool(a, 'archived'), false)) AND (z.goal_id = s.goal OR z.product_id = s.product));

  WHEN 'doc' THEN
    SELECT * INTO d FROM public.hq_product_docs WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'doc_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_pr_doc(d, true) || jsonb_build_object(
      'canLead', control_private.hq_pr_leads(p_actor, coalesce(d.product_id, (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = d.goal_id))),
      'myAnswer', EXISTS (SELECT 1 FROM public.hq_product_doc_versions y WHERE y.doc_id = d.id AND y.state = 'proposed' AND p_actor = ANY (control_private.hq_pr_plan_waits(y.id))),
      'all', (SELECT coalesce(jsonb_agg(control_private.hq_pr_version(y, false) ORDER BY y.no DESC), '[]'::jsonb) FROM public.hq_product_doc_versions y WHERE y.doc_id = d.id),
      -- Margin marks: open comments on the plan, by the lines and version they were made on.
      'marks', (SELECT coalesce(jsonb_agg(jsonb_build_object('commentId', c.id, 'discussionId', c.discussion_id, 'messageId', c.message_id, 'versionId', c.version_id, 'from', c.line_from, 'to', c.line_to,
          'quote', c.quote, 'text', control_private.hq_pr_snip(c.body)) ORDER BY c.line_from), '[]'::jsonb)
        FROM public.hq_product_comments c JOIN public.hq_product_doc_versions y ON y.id = c.version_id WHERE y.doc_id = d.id AND c.settled_at IS NULL));

  WHEN 'version' THEN
    SELECT * INTO v FROM public.hq_product_doc_versions WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'version_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_pr_version(v, true);

  WHEN 'decisions' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_pr_decision(z) || jsonb_build_object('discussionTitle', (SELECT t.title FROM public.hq_product_discussions t WHERE t.id = z.discussion_id),
        'goalTitle', (SELECT y.title FROM public.hq_dev_goals y WHERE y.id = z.goal_id)) ORDER BY coalesce(z.decided_at, z.at) DESC), '[]'::jsonb)
      FROM public.hq_product_decisions z WHERE z.state <> 'withdrawn' AND (z.goal_id = s.goal OR z.product_id = s.product
        OR (s.product IS NOT NULL AND z.goal_id IN (SELECT y.id FROM public.hq_dev_goals y WHERE y.product_id = s.product))));

  WHEN 'relations' THEN
    -- A plan or document alone ({docId}): only where it is mentioned.
    v_id := control_private.hq_dev_uuid(a, 'docId', false);
    SELECT * INTO s FROM control_private.hq_pr_subject(a, v_id IS NULL);
    RETURN jsonb_build_object(
      'waiting', (SELECT coalesce(jsonb_agg(control_private.hq_pr_wait_json(w) ORDER BY w.since), '[]'::jsonb) FROM public.hq_product_waits w WHERE w.ended_at IS NULL AND (w.goal_id = s.goal OR w.product_id = s.product)),
      'holding', (SELECT coalesce(jsonb_agg(control_private.hq_pr_wait_json(w) ORDER BY w.since), '[]'::jsonb) FROM public.hq_product_waits w WHERE w.ended_at IS NULL AND (w.on_goal_id = s.goal OR w.on_product_id = s.product)),
      'ended', (SELECT coalesce(jsonb_agg(control_private.hq_pr_wait_json(w) ORDER BY w.ended_at DESC), '[]'::jsonb) FROM public.hq_product_waits w WHERE w.ended_at IS NOT NULL AND (w.goal_id = s.goal OR w.product_id = s.product)),
      'mentioned', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'snippet', r.snippet, 'by', control_private.hq_pr_person(r.by), 'at', r.at, 'messageId', r.message_id,
          'discussionId', t.id, 'docId', r.doc_id, 'title', coalesce(t.title, z.title), 'part', r.part, 'toKind', r.to_kind,
          'product', control_private.hq_pr_label(coalesce(t.product_id, z.product_id, y.product_id)), 'goalTitle', y.title) ORDER BY r.at DESC), '[]'::jsonb)
        FROM public.hq_product_refs r LEFT JOIN public.hq_product_messages m ON m.id = r.message_id LEFT JOIN public.hq_product_discussions t ON t.id = m.discussion_id
        LEFT JOIN public.hq_product_docs z ON z.id = r.doc_id LEFT JOIN public.hq_dev_goals y ON y.id = coalesce(t.goal_id, z.goal_id)
        WHERE (r.to_kind = 'doc' AND r.to_id = v_id) OR (r.to_kind = 'goal' AND r.to_id = s.goal) OR (r.to_kind = 'product' AND r.to_id = s.product)
          OR (r.to_kind = 'doc' AND r.to_id IN (SELECT q.id FROM public.hq_product_docs q WHERE q.goal_id = s.goal OR q.product_id = s.product))
          OR (r.to_kind = 'discussion' AND r.to_id IN (SELECT q.id FROM public.hq_product_discussions q WHERE q.goal_id = s.goal OR q.product_id = s.product))));

  WHEN 'find' THEN
    -- One search for the @ and + menus and the quick action.
    v_text := '%' || replace(replace(replace(coalesce(control_private.hq_dev_text(a, 'q', 0, 100), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    RETURN jsonb_build_object(
      'people', (SELECT coalesce(jsonb_agg(z), '[]'::jsonb) FROM (SELECT control_private.hq_pr_person(o.user_id) AS z FROM public.fleet_operators o WHERE o.active AND o.email NOT LIKE '%@example.invalid'
        AND control_private.hq_goals_can(o.user_id, 'hq.products.view') AND (control_private.hq_pr_name(o.user_id) ILIKE v_text OR o.email ILIKE v_text) ORDER BY control_private.hq_pr_name(o.user_id) LIMIT 8) q),
      'products', (SELECT coalesce(jsonb_agg(z), '[]'::jsonb) FROM (SELECT control_private.hq_pr_label(y.id) AS z FROM public.hq_products y WHERE y.archived_at IS NULL AND (y.name_ar ILIKE v_text OR y.name_en ILIKE v_text) ORDER BY y.parent_id NULLS FIRST, y.sort LIMIT 25) q),
      'goals', (SELECT coalesce(jsonb_agg(z), '[]'::jsonb) FROM (SELECT jsonb_build_object('id', y.id, 'title', y.title, 'step', y.step, 'health', y.status, 'product', control_private.hq_pr_label(y.product_id)) AS z
        FROM public.hq_dev_goals y WHERE y.status <> 'dropped' AND y.title ILIKE v_text ORDER BY (y.step = 'live'), y.updated_at DESC LIMIT 12) q),
      'docs', (SELECT coalesce(jsonb_agg(z), '[]'::jsonb) FROM (SELECT jsonb_build_object('id', y.id, 'title', y.title, 'kind', y.kind, 'goalTitle', h.title, 'product', control_private.hq_pr_label(coalesce(y.product_id, h.product_id)),
          'parts', (SELECT coalesce(jsonb_agg(btrim(t[1])), '[]'::jsonb) FROM regexp_matches(w.body, '^#{1,3} +([^\n]{1,120})$', 'gn') t)) AS z
        FROM public.hq_product_docs y LEFT JOIN public.hq_dev_goals h ON h.id = y.goal_id LEFT JOIN public.hq_product_doc_versions w ON w.id = y.current_id
        WHERE y.archived_at IS NULL AND (y.title ILIKE v_text OR h.title ILIKE v_text) ORDER BY y.kind DESC, y.created_at DESC LIMIT 8) q),
      'discussions', (SELECT coalesce(jsonb_agg(z), '[]'::jsonb) FROM (SELECT jsonb_build_object('id', y.id, 'title', y.title, 'goalTitle', h.title, 'product', control_private.hq_pr_label(coalesce(y.product_id, h.product_id))) AS z
        FROM public.hq_product_discussions y LEFT JOIN public.hq_dev_goals h ON h.id = y.goal_id WHERE y.title ILIKE v_text ORDER BY y.last_at DESC LIMIT 8) q));

  WHEN 'live' THEN
    -- The state behind the links in a text: [{kind, id}] → name and where it stands now.
    IF jsonb_typeof(a -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(a -> 'items') > 200 THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
    RETURN (SELECT coalesce(jsonb_object_agg(i ->> 'id', CASE i ->> 'kind'
        WHEN 'goal' THEN (SELECT jsonb_build_object('title', y.title, 'step', y.step, 'health', y.status) FROM public.hq_dev_goals y WHERE y.id::text = i ->> 'id')
        WHEN 'product' THEN (SELECT jsonb_build_object('nameAr', y.name_ar, 'nameEn', y.name_en) FROM public.hq_products y WHERE y.id::text = i ->> 'id')
        WHEN 'doc' THEN (SELECT jsonb_build_object('title', y.title, 'no', w.no, 'archived', y.archived_at IS NOT NULL) FROM public.hq_product_docs y LEFT JOIN public.hq_product_doc_versions w ON w.id = y.current_id WHERE y.id::text = i ->> 'id')
        WHEN 'discussion' THEN (SELECT jsonb_build_object('title', y.title, 'closed', y.closed_at IS NOT NULL) FROM public.hq_product_discussions y WHERE y.id::text = i ->> 'id')
        END) FILTER (WHERE i ->> 'id' IS NOT NULL), '{}'::jsonb) FROM jsonb_array_elements(a -> 'items') i);

  WHEN 'dashboard' THEN
    PERFORM control_private.hq_pr_need(p_actor, 'hq.products.dashboard');
    v_all := coalesce(control_private.hq_pr_bool(a, 'everything'), false);
    RETURN (WITH y AS (SELECT q.* FROM public.hq_dev_goals q WHERE q.status <> 'dropped' AND NOT q.draft AND (v_all OR q.version_one)),
      top AS (SELECT q.id AS part, coalesce(q.parent_id, q.id) AS id FROM public.hq_products q),
      w AS (SELECT z.* FROM public.hq_product_waits z JOIN y ON y.id = z.goal_id WHERE z.ended_at IS NULL AND y.step <> 'live')
      SELECT jsonb_build_object('everything', v_all, 'total', (SELECT count(*) FROM y), 'live', (SELECT count(*) FROM y WHERE step = 'live'),
        'late', (SELECT count(*) FROM y WHERE step <> 'live' AND status <> 'paused' AND target_on < control_private.hq_today()),
        'waiting', (SELECT count(DISTINCT w.goal_id) FROM w), 'stuck', (SELECT count(*) FROM y WHERE status = 'stuck'), 'paused', (SELECT count(*) FROM y WHERE status = 'paused'),
        'unplaced', (SELECT count(*) FROM y WHERE product_id IS NULL),
        'products', (SELECT coalesce(jsonb_agg(control_private.hq_pr_label(q.id) || jsonb_build_object('steps',
            (SELECT coalesce(jsonb_object_agg(k.step, k.n), '{}'::jsonb) FROM (SELECT y.step, count(*) AS n FROM y JOIN top ON top.part = y.product_id WHERE top.id = q.id GROUP BY y.step) k)) ORDER BY q.sort), '[]'::jsonb)
          FROM public.hq_products q WHERE q.parent_id IS NULL AND q.archived_at IS NULL),
        'goals', (SELECT coalesce(jsonb_agg(control_private.hq_pr_goal(y::public.hq_dev_goals) ORDER BY y.sort), '[]'::jsonb) FROM y),
        'blockers', (SELECT coalesce(jsonb_agg(b ORDER BY (b ->> 'holds')::int DESC, (b ->> 'days')::int DESC), '[]'::jsonb) FROM (
          SELECT jsonb_build_object('goalId', w.on_goal_id, 'title', max(h.title), 'owner', control_private.hq_pr_person((array_agg(coalesce(h.owner_id, w.contact_id)))[1]), 'step', max(h.step),
            'product', control_private.hq_pr_label(w.on_product_id), 'outside', w.outside, 'holds', count(DISTINCT w.goal_id),
            'days', max(control_private.hq_today() - (w.since AT TIME ZONE 'Asia/Riyadh')::date), 'goals', jsonb_agg(DISTINCT jsonb_build_object('id', y.id, 'title', y.title))) AS b
          FROM w JOIN y ON y.id = w.goal_id LEFT JOIN public.hq_dev_goals h ON h.id = w.on_goal_id GROUP BY w.on_goal_id, w.on_product_id, w.outside) k),
        'liveWeek', (SELECT coalesce(jsonb_agg(y.id ORDER BY y.done_at DESC), '[]'::jsonb) FROM y WHERE y.step = 'live' AND y.done_at > now() - interval '7 days'),
        'next', (SELECT coalesce(jsonb_agg(k.id ORDER BY k.o, k.target_on NULLS LAST, k.sort), '[]'::jsonb) FROM (SELECT y.id, y.target_on, y.sort, CASE y.step WHEN 'on_test' THEN 0 ELSE 1 END AS o FROM y
          WHERE y.step IN ('on_test', 'building') AND y.status <> 'paused' ORDER BY 4, y.target_on NULLS LAST, y.sort LIMIT 6) k)));

  WHEN 'notices' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'place', n.place, 'data', n.data, 'at', n.at, 'seenAt', n.seen_at) ORDER BY n.at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.hq_notices z WHERE z.user_id = p_actor AND z.kind <> 'summary' ORDER BY z.at DESC LIMIT 60) n);

  WHEN 'prefs' THEN
    RETURN (SELECT jsonb_build_object('language', coalesce(n.language, 'ar'), 'pushOn', coalesce(n.push_on, true), 'emailOn', coalesce(n.email_on, true),
      'quietFrom', to_char(coalesce(n.quiet_from, '22:00'), 'HH24:MI'), 'quietTo', to_char(coalesce(n.quiet_to, '07:00'), 'HH24:MI'), 'morningOn', coalesce(n.morning_on, true),
      'morningAt', to_char(coalesce(n.morning_at, '08:00'), 'HH24:MI'), 'publicKey', (SELECT c.value FROM public.control_settings c WHERE c.key = 'hq_push_public_key'),
      'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'renewedAt', k.renewed_at) ORDER BY k.renewed_at DESC), '[]'::jsonb) FROM public.hq_push_devices k WHERE k.user_id = p_actor))
      FROM (SELECT 1) one LEFT JOIN public.hq_notice_prefs n ON n.user_id = p_actor);

  WHEN 'file' THEN
    RETURN (SELECT jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'path', f.path) FROM public.hq_dev_files f
      WHERE f.id = control_private.hq_dev_uuid(a, 'id', true) AND f.owner_kind LIKE 'product%');
  ELSE RETURN NULL;
  END CASE;
END $$;

CREATE FUNCTION control_private.hq_pr_files(p_kind text, p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'path', f.path) ORDER BY f.created_at), '[]'::jsonb)
  FROM public.hq_dev_files f WHERE f.owner_kind = p_kind AND f.owner_id = p_owner::text;
$$;

CREATE FUNCTION control_private.hq_pr_counts(p_product uuid, p_goal uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'discussions', (SELECT count(*) FROM public.hq_product_discussions t WHERE t.closed_at IS NULL AND (t.goal_id = p_goal OR t.product_id = p_product)),
    'decisions', (SELECT count(*) FROM public.hq_product_decisions t WHERE t.state <> 'withdrawn' AND (t.goal_id = p_goal OR t.product_id = p_product)),
    'documents', (SELECT count(*) FROM public.hq_product_docs t WHERE t.kind = 'document' AND t.archived_at IS NULL AND (t.goal_id = p_goal OR t.product_id = p_product)),
    'relations', (SELECT count(*) FROM public.hq_product_waits w WHERE w.ended_at IS NULL AND (w.goal_id = p_goal OR w.product_id = p_product OR w.on_goal_id = p_goal OR w.on_product_id = p_product)));
$$;

CREATE FUNCTION control_private.hq_pr_message(m public.hq_product_messages, p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', m.id, 'by', coalesce(control_private.hq_pr_person(m.author), CASE WHEN m.written_by <> '' THEN jsonb_build_object('id', NULL, 'name', m.written_by) END), 'via', m.via, 'at', m.at, 'editedAt', m.edited_at, 'body', m.body, 'broughtAt', m.brought_at,
    'mine', m.brought_at IS NULL AND m.author IS NOT DISTINCT FROM p_actor,
    'files', control_private.hq_pr_files('product_message', m.id),
    'asks', (SELECT coalesce(jsonb_agg(control_private.hq_pr_person(n.user_id) || jsonb_build_object('answered', n.closed_at IS NOT NULL)), '[]'::jsonb) FROM public.hq_product_mentions n WHERE n.message_id = m.id AND n.needs_reply),
    'myTurn', (SELECT n.id FROM public.hq_product_mentions n WHERE n.message_id = m.id AND n.user_id = p_actor AND n.closed_at IS NULL),
    'comments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'replyTo', c.reply_to, 'quote', c.quote, 'body', c.body, 'from', c.line_from, 'to', c.line_to, 'onMessageId', c.on_message_id,
        'versionId', c.version_id, 'docId', v.doc_id, 'docTitle', d.title, 'versionNo', v.no,
        -- The chosen words are no longer in the current version.
        'changed', v.id IS NOT NULL AND d.current_id IS DISTINCT FROM v.id AND strpos(coalesce(k.body, ''), c.quote) = 0,
        'settledAt', c.settled_at, 'settledBy', control_private.hq_pr_person(c.settled_by), 'appliedId', c.applied_id, 'appliedNo', ap.no,
        'toBy', (SELECT control_private.hq_pr_person(q.author) FROM public.hq_product_comments r JOIN public.hq_product_messages q ON q.id = r.message_id WHERE r.id = c.reply_to)) ORDER BY c.sort), '[]'::jsonb)
      FROM public.hq_product_comments c LEFT JOIN public.hq_product_doc_versions v ON v.id = c.version_id LEFT JOIN public.hq_product_docs d ON d.id = v.doc_id
      LEFT JOIN public.hq_product_doc_versions k ON k.id = d.current_id LEFT JOIN public.hq_product_doc_versions ap ON ap.id = c.applied_id WHERE c.message_id = m.id));
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Talking: discussions, messages with comments, decisions, one's own turn and notices

CREATE FUNCTION control_private.hq_pr_post(p_actor uuid, p_via text, p_discussion uuid, a jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  d public.hq_product_discussions; m public.hq_product_messages; c jsonb; v_all text; v_n integer := 0; u uuid; v_need uuid[] := '{}'; v_key text;
  r public.hq_product_comments; v_version uuid; v_message uuid; v_product uuid; v_quote text;
BEGIN
  SELECT * INTO d FROM public.hq_product_discussions WHERE id = p_discussion FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'discussion_not_found' USING ERRCODE = 'P0002'; END IF;
  -- The same send tried twice (a lost connection) is one message.
  v_key := control_private.hq_dev_text(a, 'clientKey', 0, 80);
  IF nullif(v_key, '') IS NOT NULL THEN
    SELECT * INTO m FROM public.hq_product_messages x WHERE x.author = p_actor AND x.client_key = v_key;
    IF FOUND THEN RETURN m.id; END IF;
  END IF;
  IF a ? 'comments' AND (jsonb_typeof(a -> 'comments') <> 'array' OR jsonb_array_length(a -> 'comments') > 50) THEN RAISE EXCEPTION 'invalid_comments' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.hq_product_messages(discussion_id, author, via, body, client_key)
  VALUES (d.id, p_actor, p_via, coalesce(control_private.hq_pr_text(a, 'body', 0, 100000), ''), nullif(v_key, '')) RETURNING * INTO m;
  v_all := m.body;
  FOR c IN SELECT value FROM jsonb_array_elements(coalesce(a -> 'comments', '[]'::jsonb)) LOOP
    r := NULL; v_version := control_private.hq_dev_uuid(c, 'versionId', false); v_message := control_private.hq_dev_uuid(c, 'messageId', false);
    r.reply_to := control_private.hq_dev_uuid(c, 'replyTo', false);
    v_quote := '';
    IF r.reply_to IS NOT NULL THEN
      -- An answer joins the first comment of its line, so each comment is one short conversation.
      SELECT coalesce(x.reply_to, x.id) INTO r.reply_to FROM public.hq_product_comments x WHERE x.id = r.reply_to AND x.discussion_id = d.id;
      IF r.reply_to IS NULL THEN RAISE EXCEPTION 'comment_not_found' USING ERRCODE = 'P0002'; END IF;
      v_version := NULL; v_message := NULL;
      UPDATE public.hq_product_comments SET settled_at = NULL, settled_by = NULL WHERE id = r.reply_to AND settled_at IS NOT NULL;
    ELSE
      IF v_version IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_product_doc_versions x WHERE x.id = v_version) THEN RAISE EXCEPTION 'version_not_found' USING ERRCODE = 'P0002'; END IF;
      IF v_message IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_product_messages x WHERE x.id = v_message AND x.discussion_id = d.id) THEN RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002'; END IF;
      IF num_nonnulls(v_version, v_message) <> 1 THEN RAISE EXCEPTION 'invalid_comments' USING ERRCODE = '22023'; END IF;
      -- The quote is read from the text itself, by its lines, so it always is what was written there.
      SELECT array_to_string((string_to_array(x.body, E'\n'))[(c ->> 'from')::integer:(c ->> 'to')::integer], E'\n') INTO v_quote
      FROM (SELECT y.body FROM public.hq_product_doc_versions y WHERE y.id = v_version UNION ALL SELECT y.body FROM public.hq_product_messages y WHERE y.id = v_message) x;
      IF btrim(coalesce(v_quote, '')) = '' OR (c ->> 'from')::integer < 1 THEN RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023'; END IF;
      v_quote := left(v_quote, 8000);
    END IF;
    INSERT INTO public.hq_product_comments(message_id, discussion_id, reply_to, version_id, on_message_id, line_from, line_to, quote, body, sort)
    VALUES (m.id, d.id, r.reply_to, v_version, v_message, CASE WHEN r.reply_to IS NULL THEN (c ->> 'from')::integer END, CASE WHEN r.reply_to IS NULL THEN (c ->> 'to')::integer END,
      v_quote, control_private.hq_pr_text(c, 'body', 1, 20000), v_n);
    v_all := v_all || E'\n' || (c ->> 'body');
    v_n := v_n + 1;
  END LOOP;
  IF btrim(m.body) = '' AND v_n = 0 THEN RAISE EXCEPTION 'invalid_body' USING ERRCODE = '22023'; END IF;
  PERFORM control_private.hq_pr_read_links(v_all, m.id, NULL, p_actor);
  -- Whose answer is needed; naming someone also makes it their turn.
  IF a ? 'needsReply' AND jsonb_typeof(a -> 'needsReply') <> 'null' THEN
    IF jsonb_typeof(a -> 'needsReply') <> 'array' OR jsonb_array_length(a -> 'needsReply') > 30 THEN RAISE EXCEPTION 'invalid_needsReply' USING ERRCODE = '22023'; END IF;
    BEGIN
      SELECT coalesce(array_agg(control_private.hq_pr_known(z::uuid)), '{}') INTO v_need FROM jsonb_array_elements_text(a -> 'needsReply') z;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid_needsReply' USING ERRCODE = '22023';
    END;
  END IF;
  -- A new idea or problem that names no one goes to the product's people.
  v_product := coalesce(d.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = d.goal_id));
  IF d.kind IN ('idea', 'problem') AND v_need = '{}' AND control_private.hq_pr_named(v_all) = '{}' AND v_product IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.hq_product_messages x WHERE x.discussion_id = d.id AND x.id <> m.id) THEN
    v_need := ARRAY(SELECT DISTINCT z FROM unnest(ARRAY[CASE WHEN d.kind = 'problem' THEN control_private.hq_pr_lead(v_product) ELSE control_private.hq_pr_manager(v_product) END]) z WHERE z IS NOT NULL);
    IF v_need = '{}' THEN v_need := ARRAY[control_private.hq_pr_owner()]; END IF;
  END IF;
  FOR u IN SELECT DISTINCT z FROM unnest(control_private.hq_pr_named(v_all) || v_need) z WHERE z IS NOT NULL AND z IS DISTINCT FROM p_actor LOOP
    INSERT INTO public.hq_product_mentions(user_id, message_id, by, needs_reply) VALUES (u, m.id, p_actor, u = ANY (v_need)) ON CONFLICT DO NOTHING;
    PERFORM control_private.hq_pr_tell(u, p_actor, CASE WHEN u = ANY (v_need) THEN 'reply' ELSE 'mention' END, 'message:' || m.id, '#/discussion/' || d.id || '?m=' || m.id, d.id,
      jsonb_build_object('title', d.title, 'text', control_private.hq_pr_snip(CASE WHEN m.body <> '' THEN m.body ELSE a #>> '{comments,0,body}' END, 180), 'comments', v_n));
  END LOOP;
  -- Writing here answers what was asked of the writer here.
  UPDATE public.hq_product_mentions n SET closed_at = now() FROM public.hq_product_messages x
  WHERE x.id = n.message_id AND x.discussion_id = d.id AND n.user_id = p_actor AND n.closed_at IS NULL;
  UPDATE public.hq_notices SET seen_at = now() WHERE user_id = p_actor AND discussion_id = d.id AND seen_at IS NULL;
  INSERT INTO public.hq_product_reads(discussion_id, user_id, at) VALUES (d.id, p_actor, m.at) ON CONFLICT (discussion_id, user_id) DO UPDATE SET at = excluded.at;
  UPDATE public.hq_product_discussions SET last_at = m.at, closed_at = NULL, closed_by = NULL, closed_note = '' WHERE id = d.id;
  -- Files uploaded for this message.
  UPDATE public.hq_dev_files f SET owner_id = m.id::text WHERE f.owner_kind = 'product_message' AND f.owner_id = 'draft:' || p_actor
    AND jsonb_typeof(a -> 'files') = 'array' AND a -> 'files' ? f.id::text;
  RETURN m.id;
END $$;

CREATE FUNCTION control_private.hq_pr_say(p_actor uuid, p_via text, p_op text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  s record; d public.hq_product_discussions; m public.hq_product_messages; c public.hq_product_comments; x public.hq_product_decisions; f public.hq_dev_files;
  v_id uuid; v_text text; v_product uuid; v_lead boolean; u uuid;
BEGIN
  CASE p_op
  WHEN 'discussion.start' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, false);
    v_text := coalesce(nullif(control_private.hq_dev_text(a, 'kind', 0, 20), ''), 'discussion');
    IF v_text NOT IN ('discussion', 'idea', 'problem') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023'; END IF;
    -- The same start sent twice (a lost connection) is one discussion.
    SELECT y.discussion_id INTO v_id FROM public.hq_product_messages y WHERE y.author = p_actor AND y.client_key = nullif(a ->> 'clientKey', '');
    IF FOUND THEN RETURN jsonb_build_object('id', v_id); END IF;
    INSERT INTO public.hq_product_discussions(product_id, goal_id, kind, title, created_by, via)
    VALUES (s.product, s.goal, v_text, control_private.hq_pr_text(a, 'title', 2, 200), p_actor, p_via) RETURNING * INTO d;
    PERFORM control_private.hq_pr_post(p_actor, p_via, d.id, a);
    RETURN jsonb_build_object('id', d.id);

  WHEN 'message.post' THEN
    v_id := control_private.hq_pr_post(p_actor, p_via, control_private.hq_dev_uuid(a, 'discussionId', true), a);
    SELECT * INTO m FROM public.hq_product_messages WHERE id = v_id;
    RETURN control_private.hq_pr_message(m, p_actor);

  WHEN 'message.edit' THEN
    SELECT * INTO m FROM public.hq_product_messages WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002'; END IF;
    IF m.author IS DISTINCT FROM p_actor OR m.brought_at IS NOT NULL THEN RAISE EXCEPTION 'not_your_message' USING ERRCODE = '42501'; END IF;
    UPDATE public.hq_product_messages SET body = control_private.hq_pr_text(a, 'body', 1, 100000), edited_at = now() WHERE id = m.id RETURNING * INTO m;
    DELETE FROM public.hq_product_refs WHERE message_id = m.id;
    v_text := m.body || E'\n' || coalesce((SELECT string_agg(y.body, E'\n') FROM public.hq_product_comments y WHERE y.message_id = m.id), '');
    PERFORM control_private.hq_pr_read_links(v_text, m.id, NULL, p_actor);
    FOREACH u IN ARRAY control_private.hq_pr_named(v_text) LOOP
      IF u IS DISTINCT FROM p_actor THEN
        INSERT INTO public.hq_product_mentions(user_id, message_id, by) VALUES (u, m.id, p_actor) ON CONFLICT DO NOTHING;
        PERFORM control_private.hq_pr_tell(u, p_actor, 'mention', 'message:' || m.id, '#/discussion/' || m.discussion_id || '?m=' || m.id, m.discussion_id,
          (SELECT jsonb_build_object('title', y.title, 'text', control_private.hq_pr_snip(m.body, 180)) FROM public.hq_product_discussions y WHERE y.id = m.discussion_id));
      END IF;
    END LOOP;
    RETURN control_private.hq_pr_message(m, p_actor);

  WHEN 'comment.settle' THEN
    SELECT * INTO c FROM public.hq_product_comments WHERE id = control_private.hq_dev_uuid(a, 'id', true) AND reply_to IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'comment_not_found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.hq_product_comments SET settled_at = CASE WHEN coalesce(control_private.hq_pr_bool(a, 'settled'), true) THEN now() END,
      settled_by = CASE WHEN coalesce(control_private.hq_pr_bool(a, 'settled'), true) THEN p_actor END WHERE id = c.id RETURNING * INTO c;
    RETURN jsonb_build_object('id', c.id, 'settledAt', c.settled_at);

  WHEN 'discussion.save' THEN
    -- Rename, put under a product or goal, close without a goal ("no") or open again.
    SELECT * INTO d FROM public.hq_product_discussions WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'discussion_not_found' USING ERRCODE = 'P0002'; END IF;
    v_product := coalesce(d.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = d.goal_id));
    v_lead := control_private.hq_pr_leads(p_actor, v_product) OR (v_product IS NULL AND EXISTS (SELECT 1 FROM public.hq_products p WHERE p.manager_id = p_actor));
    IF d.created_by IS DISTINCT FROM p_actor AND NOT v_lead THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    IF a ? 'title' THEN d.title := control_private.hq_pr_text(a, 'title', 2, 200); END IF;
    IF a ? 'productId' OR a ? 'goalId' THEN SELECT z.product, z.goal INTO d.product_id, d.goal_id FROM control_private.hq_pr_subject(a, true) z; END IF;
    IF a ? 'closed' THEN
      IF control_private.hq_pr_bool(a, 'closed') THEN d.closed_at := now(); d.closed_by := p_actor; d.closed_note := coalesce(control_private.hq_pr_text(a, 'note', 0, 2000), '');
      ELSE d.closed_at := NULL; d.closed_by := NULL; d.closed_note := ''; END IF;
    END IF;
    UPDATE public.hq_product_discussions SET title = d.title, product_id = d.product_id, goal_id = d.goal_id, closed_at = d.closed_at, closed_by = d.closed_by, closed_note = d.closed_note WHERE id = d.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_discussion_save', jsonb_build_object('discussion', d.id, 'title', d.title));
    RETURN control_private.hq_pr_talk(d, p_actor);

  WHEN 'decision.save' THEN
    -- Whoever leads the product decides; anyone else's (and Claude's own idea) is a suggestion that waits for them.
    IF a ? 'discussionId' AND a ->> 'discussionId' IS NOT NULL THEN
      SELECT * INTO d FROM public.hq_product_discussions WHERE id = control_private.hq_dev_uuid(a, 'discussionId', true);
      IF NOT FOUND THEN RAISE EXCEPTION 'discussion_not_found' USING ERRCODE = 'P0002'; END IF;
      x.product_id := d.product_id; x.goal_id := d.goal_id;
    ELSE
      SELECT z.product, z.goal INTO x.product_id, x.goal_id FROM control_private.hq_pr_subject(a, false) z;
    END IF;
    v_product := coalesce(x.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = x.goal_id));
    v_lead := control_private.hq_pr_leads(p_actor, v_product) AND NOT coalesce(control_private.hq_pr_bool(a, 'suggest'), false);
    INSERT INTO public.hq_product_decisions(product_id, goal_id, discussion_id, body, state, suggested_by, via, decided_by, decided_at)
    VALUES (x.product_id, x.goal_id, d.id, control_private.hq_pr_text(a, 'body', 3, 4000), CASE WHEN v_lead THEN 'decided' ELSE 'suggested' END, p_actor, p_via,
      CASE WHEN v_lead THEN p_actor END, CASE WHEN v_lead THEN now() END) RETURNING * INTO x;
    IF v_lead THEN
      PERFORM control_private.hq_pr_decided(x.id, p_actor);
    ELSE
      PERFORM control_private.hq_pr_tell(coalesce(control_private.hq_pr_manager(v_product), control_private.hq_pr_owner()), p_actor, 'decide', 'decision:' || x.id,
        CASE WHEN d.id IS NOT NULL THEN '#/discussion/' || d.id ELSE '#/turn' END, d.id, jsonb_build_object('title', coalesce(d.title, control_private.hq_pr_snip(x.body, 80)), 'text', control_private.hq_pr_snip(x.body, 180)));
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_decision_save', jsonb_build_object('decision', x.id, 'state', x.state));
    RETURN control_private.hq_pr_decision(x);

  WHEN 'decision.answer' THEN
    SELECT * INTO x FROM public.hq_product_decisions WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'decision_not_found' USING ERRCODE = 'P0002'; END IF;
    v_product := coalesce(x.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = x.goal_id));
    v_lead := control_private.hq_pr_leads(p_actor, v_product);
    IF NOT v_lead AND NOT (x.state = 'suggested' AND x.suggested_by = p_actor AND NOT coalesce(control_private.hq_pr_bool(a, 'accept'), true)) THEN
      RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501';
    END IF;
    IF coalesce(control_private.hq_pr_bool(a, 'accept'), true) THEN
      UPDATE public.hq_product_decisions SET state = 'decided', decided_by = p_actor, decided_at = now(),
        body = CASE WHEN a ? 'body' THEN control_private.hq_pr_text(a, 'body', 3, 4000) ELSE body END WHERE id = x.id RETURNING * INTO x;
      PERFORM control_private.hq_pr_decided(x.id, p_actor);
    ELSE
      UPDATE public.hq_product_decisions SET state = 'withdrawn' WHERE id = x.id RETURNING * INTO x;
    END IF;
    UPDATE public.hq_notices SET seen_at = now() WHERE source_key = 'decision:' || x.id AND seen_at IS NULL;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_decision_answer', jsonb_build_object('decision', x.id, 'state', x.state));
    RETURN control_private.hq_pr_decision(x);

  WHEN 'files.reserve' THEN
    IF p_via <> 'app' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
    v_text := control_private.hq_dev_text(a, 'name', 1, 200);
    v_text := 'up/' || gen_random_uuid() || '/' || coalesce(nullif(left(btrim(regexp_replace(v_text, '[^A-Za-z0-9._-]+', '-', 'g'), '-.'), 120), ''), 'file');
    DELETE FROM public.hq_dev_upload_slots WHERE created_at < now() - interval '1 day';
    INSERT INTO public.hq_dev_upload_slots(path, user_id) VALUES (v_text, p_actor);
    RETURN jsonb_build_object('path', v_text);

  WHEN 'files.register' THEN
    -- {for: 'document'|'message'|'check', path, name, mime, size}: held for its writer until the document, message or check uses it.
    v_text := control_private.hq_dev_text(a, 'for', 1, 20);
    f.owner_kind := CASE v_text WHEN 'document' THEN 'product' WHEN 'message' THEN 'product_message' WHEN 'check' THEN 'product_check' END;
    IF f.owner_kind IS NULL THEN RAISE EXCEPTION 'invalid_for' USING ERRCODE = '22023'; END IF;
    f.path := control_private.hq_dev_text(a, 'path', 1, 300);
    IF jsonb_typeof(a -> 'size') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_size' USING ERRCODE = '22023'; END IF;
    IF (p_via = 'connector' AND f.path !~ '^api/') OR (p_via <> 'connector' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_upload_slots y WHERE y.path = f.path AND y.user_id = p_actor)) THEN
      RAISE EXCEPTION 'invalid_path' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.hq_dev_files(owner_kind, owner_id, role, path, name, mime, size, created_by)
    VALUES (f.owner_kind, 'draft:' || p_actor, 'attachment', f.path, control_private.hq_dev_text(a, 'name', 1, 200), lower(control_private.hq_dev_text(a, 'mime', 3, 120)), (a ->> 'size')::bigint, p_actor::text) RETURNING * INTO f;
    DELETE FROM public.hq_dev_upload_slots WHERE path = f.path;
    RETURN jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'path', f.path);
  ELSE RETURN NULL;
  END CASE;
END $$;

-- A decision was made: everyone in its discussion hears it in the morning, and it is written in the goal's history.
CREATE FUNCTION control_private.hq_pr_decided(p_id uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE x public.hq_product_decisions; u uuid;
BEGIN
  SELECT * INTO x FROM public.hq_product_decisions WHERE id = p_id;
  IF x.goal_id IS NOT NULL THEN PERFORM control_private.hq_goals_event(x.goal_id, p_actor, x.via, 'decided: ' || control_private.hq_pr_plain(x.body), NULL, NULL); END IF;
  FOR u IN SELECT m.author FROM public.hq_product_messages m WHERE m.discussion_id = x.discussion_id UNION SELECT g.owner_id FROM public.hq_dev_goals g WHERE g.id = x.goal_id UNION SELECT x.suggested_by LOOP
    PERFORM control_private.hq_pr_tell(u, p_actor, 'news', 'decided:' || x.id, CASE WHEN x.discussion_id IS NOT NULL THEN '#/discussion/' || x.discussion_id WHEN x.goal_id IS NOT NULL THEN '#/goal/' || x.goal_id || '?tab=decisions'
      WHEN x.product_id IS NOT NULL THEN '#/product/' || x.product_id || '?tab=decisions' ELSE '#/turn' END, x.discussion_id, jsonb_build_object('title', control_private.hq_pr_snip(x.body, 160), 'what', 'decided'));
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The work: products, goals, plans and documents, waiting, checking

CREATE FUNCTION control_private.hq_pr_work(p_actor uuid, p_via text, p_op text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  s record; p public.hq_products; g public.hq_dev_goals; d public.hq_product_docs; v public.hq_product_doc_versions; c public.hq_dev_goal_checks; t public.hq_goal_tasks;
  w public.hq_product_waits; n public.hq_product_now; f public.hq_dev_files; v_id uuid; v_text text; v_note text; v_new boolean; v_lead boolean; v_n integer; e jsonb; u uuid; v_who uuid; v_ids uuid[]; v_ok boolean;
BEGIN
  CASE p_op

  -- Products ---------------------------------------------------------------------------------------------------
  WHEN 'product.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NULL THEN
      PERFORM control_private.hq_pr_need(p_actor, 'hq.products.manage');
      p.parent_id := control_private.hq_dev_uuid(a, 'parentId', false);
      IF p.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_products y WHERE y.id = p.parent_id AND y.parent_id IS NULL) THEN RAISE EXCEPTION 'invalid_parentId' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_products(parent_id, name_ar, name_en, sort)
      VALUES (p.parent_id, control_private.hq_pr_text(a, 'nameAr', 2, 80), control_private.hq_pr_text(a, 'nameEn', 2, 80),
        coalesce((SELECT max(y.sort) + 1 FROM public.hq_products y WHERE y.parent_id IS NOT DISTINCT FROM p.parent_id), 0)) RETURNING * INTO p;
    ELSE
      SELECT * INTO p FROM public.hq_products WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, p.version);
      IF NOT control_private.hq_pr_leads(p_actor, p.id) THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    END IF;
    -- Names, leads and putting a product away are the owner's; its words are its leads'.
    IF a ?| ARRAY['nameAr', 'nameEn', 'managerId', 'leadId', 'archived'] THEN PERFORM control_private.hq_pr_need(p_actor, 'hq.products.manage'); END IF;
    IF a ? 'nameAr' THEN p.name_ar := control_private.hq_pr_text(a, 'nameAr', 2, 80); END IF;
    IF a ? 'nameEn' THEN p.name_en := control_private.hq_pr_text(a, 'nameEn', 2, 80); END IF;
    IF a ? 'managerId' THEN p.manager_id := control_private.hq_pr_known(control_private.hq_dev_uuid(a, 'managerId', false)); END IF;
    IF a ? 'leadId' THEN p.lead_id := control_private.hq_pr_known(control_private.hq_dev_uuid(a, 'leadId', false)); END IF;
    IF a ? 'want' THEN p.want := coalesce(control_private.hq_pr_text(a, 'want', 0, 4000), ''); END IF;
    IF a ? 'clientCan' THEN p.client_can := coalesce(control_private.hq_pr_text(a, 'clientCan', 0, 4000), ''); END IF;
    IF a ? 'outside' THEN p.outside_party := coalesce(control_private.hq_pr_text(a, 'outside', 0, 200), ''); END IF;
    IF a ? 'contactId' THEN p.outside_contact := control_private.hq_pr_known(control_private.hq_dev_uuid(a, 'contactId', false)); END IF;
    IF a ? 'archived' THEN
      IF control_private.hq_pr_bool(a, 'archived') AND EXISTS (SELECT 1 FROM public.hq_dev_goals y WHERE y.status NOT IN ('done', 'dropped') AND (y.product_id = p.id OR y.product_id IN (SELECT q.id FROM public.hq_products q WHERE q.parent_id = p.id))) THEN
        RAISE EXCEPTION 'product_has_goals' USING ERRCODE = '22023';
      END IF;
      p.archived_at := CASE WHEN control_private.hq_pr_bool(a, 'archived') THEN now() END;
    END IF;
    UPDATE public.hq_products SET name_ar = p.name_ar, name_en = p.name_en, manager_id = p.manager_id, lead_id = p.lead_id, want = p.want, client_can = p.client_can, outside_party = p.outside_party,
      outside_contact = p.outside_contact, archived_at = p.archived_at, updated_at = now(), version = version + CASE WHEN v_id IS NULL THEN 0 ELSE 1 END WHERE id = p.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_product_save', jsonb_build_object('product', p.id, 'name', p.name_en, 'manager', p.manager_id, 'lead', p.lead_id));
    RETURN control_private.hq_pr_read(p_actor, 'product', jsonb_build_object('id', p.id));

  WHEN 'products.order' THEN
    PERFORM control_private.hq_pr_need(p_actor, 'hq.products.manage');
    v_ids := control_private.hq_pr_ids(a, 'ids');
    UPDATE public.hq_products y SET sort = array_position(v_ids, y.id) - 1 WHERE y.id = ANY (v_ids);
    RETURN to_jsonb(v_ids);

  -- "Now" ------------------------------------------------------------------------------------------------------
  WHEN 'now.save' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    v_text := control_private.hq_pr_text(a, 'body', 3, 1500);
    IF array_length(string_to_array(v_text, E'\n'), 1) > 8 THEN RAISE EXCEPTION 'now_too_long' USING ERRCODE = '22023'; END IF;
    v_lead := control_private.hq_pr_now_owner(s.product, s.goal) = p_actor OR control_private.hq_goals_can(p_actor, 'hq.products.manage');
    INSERT INTO public.hq_product_now(product_id, goal_id) VALUES (s.product, s.goal) ON CONFLICT DO NOTHING;
    -- Its responsible person's words stand at once; anyone else's, and a draft by Claude, wait for that person.
    IF v_lead AND NOT coalesce(control_private.hq_pr_bool(a, 'draft'), p_via = 'connector') THEN
      UPDATE public.hq_product_now SET body = v_text, at = now(), by = p_actor, via = p_via, draft = NULL, draft_at = NULL, draft_by = NULL, draft_via = NULL WHERE product_id = s.product OR goal_id = s.goal;
    ELSE
      UPDATE public.hq_product_now SET draft = v_text, draft_at = now(), draft_by = p_actor, draft_via = p_via WHERE product_id = s.product OR goal_id = s.goal;
    END IF;
    RETURN control_private.hq_pr_now(s.product, s.goal);

  WHEN 'now.answer' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    IF control_private.hq_pr_now_owner(s.product, s.goal) IS DISTINCT FROM p_actor AND NOT control_private.hq_goals_can(p_actor, 'hq.products.manage') THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    SELECT * INTO n FROM public.hq_product_now y WHERE y.product_id = s.product OR y.goal_id = s.goal FOR UPDATE;
    IF n.draft IS NULL THEN RAISE EXCEPTION 'draft_not_found' USING ERRCODE = 'P0002'; END IF;
    IF coalesce(control_private.hq_pr_bool(a, 'accept'), true) THEN
      UPDATE public.hq_product_now SET body = CASE WHEN a ? 'body' THEN control_private.hq_pr_text(a, 'body', 3, 1500) ELSE draft END, at = now(), by = p_actor, via = draft_via WHERE id = n.id;
    END IF;
    UPDATE public.hq_product_now SET draft = NULL, draft_at = NULL, draft_by = NULL, draft_via = NULL WHERE id = n.id;
    RETURN control_private.hq_pr_now(s.product, s.goal);

  -- Goals ------------------------------------------------------------------------------------------------------
  WHEN 'goal.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_new := v_id IS NULL;
    IF v_new THEN
      g.product_id := control_private.hq_dev_uuid(a, 'productId', false);
      g.title := control_private.hq_pr_text(a, 'title', 2, 200);
      g.end_goal := control_private.hq_pr_text(a, 'want', 10, 4000);
      g.start_on := control_private.hq_today();
      g.version_one := true;
      g.support_ticket_id := control_private.hq_dev_uuid(a, 'supportTicketId', false);
      IF g.support_ticket_id IS NOT NULL THEN
        PERFORM control_private.hq_pr_need(p_actor, 'hq.tickets.view');
        IF NOT EXISTS (SELECT 1 FROM public.hq_tickets y WHERE y.id = g.support_ticket_id) THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
      END IF;
    ELSE
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, g.version);
      -- What we want, the dates and the people of a goal are its product's leads' to change; its writer may until planning starts.
      IF a ?| ARRAY['title', 'want', 'productId', 'targetOn', 'ownerId', 'versionOne'] AND NOT control_private.hq_pr_leads(p_actor, g.product_id)
         AND NOT (g.created_by = p_actor AND g.step = 'wanted') THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
      IF g.step = 'live' AND a ?| ARRAY['want', 'ownerId', 'helpers', 'targetOn'] THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
      IF a ? 'title' THEN g.title := control_private.hq_pr_text(a, 'title', 2, 200); END IF;
      IF a ? 'productId' THEN g.product_id := control_private.hq_dev_uuid(a, 'productId', false); END IF;
      IF a ? 'want' THEN
        v_text := control_private.hq_pr_text(a, 'want', 10, 4000);
        IF v_text <> g.end_goal THEN
          INSERT INTO public.hq_dev_goal_end_history(goal_id, old_text, new_text, changed_by) VALUES (g.id, g.end_goal, v_text, p_actor);
          PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'end_goal_changed', NULL, NULL);
          g.end_goal := v_text;
        END IF;
      END IF;
    END IF;
    IF g.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_products y WHERE y.id = g.product_id AND y.archived_at IS NULL) THEN RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002'; END IF;
    IF a ? 'ownerId' THEN g.owner_id := control_private.hq_pr_known(control_private.hq_dev_uuid(a, 'ownerId', false)); END IF;
    IF a ? 'targetOn' THEN g.target_on := control_private.hq_goals_date(a, 'targetOn'); END IF;
    IF g.target_on < g.start_on THEN
      IF v_new THEN RAISE EXCEPTION 'invalid_targetOn' USING ERRCODE = '22023'; END IF;
      g.start_on := g.target_on;
    END IF;
    IF a ? 'versionOne' THEN g.version_one := coalesce(control_private.hq_pr_bool(a, 'versionOne'), true); END IF;
    IF g.step IN ('building', 'on_test') AND g.owner_id IS NULL THEN RAISE EXCEPTION 'invalid_ownerId' USING ERRCODE = '22023'; END IF;
    IF v_new THEN
      INSERT INTO public.hq_dev_goals(title, end_goal, owner_id, product_id, start_on, target_on, version_one, support_ticket_id, sort, created_by)
      VALUES (g.title, g.end_goal, g.owner_id, g.product_id, g.start_on, g.target_on, g.version_one, g.support_ticket_id, coalesce((SELECT max(y.sort) + 1 FROM public.hq_dev_goals y), 0), p_actor) RETURNING * INTO g;
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'goal_created', NULL, NULL);
      FOREACH v_text IN ARRAY coalesce(control_private.hq_dev_list(a, 'doneWhen', 20, 300), '{}') LOOP
        INSERT INTO public.hq_dev_goal_checks(goal_id, title, sort) VALUES (g.id, control_private.hq_pr_clean(v_text), (SELECT count(*) FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id));
      END LOOP;
      -- An idea that became a goal: its discussion moves under the goal.
      v_id := control_private.hq_dev_uuid(a, 'discussionId', false);
      IF v_id IS NOT NULL THEN
        UPDATE public.hq_product_discussions SET goal_id = g.id, product_id = NULL, kind = 'discussion' WHERE id = v_id AND goal_id IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'discussion_not_found' USING ERRCODE = 'P0002'; END IF;
        UPDATE public.hq_product_decisions SET goal_id = g.id, product_id = NULL WHERE discussion_id = v_id;
      END IF;
      v_id := control_private.hq_dev_uuid(a, 'processId', false);
      IF v_id IS NOT NULL THEN INSERT INTO public.hq_dev_goal_links(goal_id, kind, process_id, created_by) VALUES (g.id, 'process', v_id, p_actor); END IF;
    ELSE
      UPDATE public.hq_dev_goals SET title = g.title, end_goal = g.end_goal, owner_id = g.owner_id, product_id = g.product_id, start_on = g.start_on, target_on = g.target_on, version_one = g.version_one,
        draft = false, updated_at = now(), version = version + 1 WHERE id = g.id RETURNING * INTO g;
    END IF;
    IF a ? 'helpers' THEN
      v_ids := control_private.hq_pr_ids(a, 'helpers');
      DELETE FROM public.hq_dev_goal_people WHERE goal_id = g.id;
      INSERT INTO public.hq_dev_goal_people(goal_id, user_id) SELECT g.id, control_private.hq_pr_known(z) FROM unnest(v_ids) z WHERE z IS DISTINCT FROM g.owner_id;
    ELSE
      DELETE FROM public.hq_dev_goal_people WHERE goal_id = g.id AND user_id = g.owner_id;
    END IF;
    IF a ? 'ownerId' AND g.owner_id IS NOT NULL THEN
      PERFORM control_private.hq_pr_tell(g.owner_id, p_actor, 'news', 'given:' || g.id || ':' || g.version, '#/goal/' || g.id, NULL, jsonb_build_object('title', g.title, 'what', 'given'));
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, CASE WHEN v_new THEN 'hq_goal_create' ELSE 'hq_goal_save' END, jsonb_build_object('goal', g.id, 'title', g.title));
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  WHEN 'goals.order' THEN
    v_ids := control_private.hq_pr_ids(a, 'ids');
    IF EXISTS (SELECT 1 FROM public.hq_dev_goals y WHERE y.id = ANY (v_ids) AND NOT control_private.hq_pr_leads(p_actor, y.product_id)) THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    -- The named goals share out the places they already hold, so other products' order does not move.
    UPDATE public.hq_dev_goals y SET sort = z.place FROM (
      SELECT o.id, h.sort AS place FROM (SELECT i.id, row_number() OVER (ORDER BY i.n) AS r FROM unnest(v_ids) WITH ORDINALITY i(id, n)) o
      JOIN (SELECT q.sort, row_number() OVER (ORDER BY q.sort, q.created_at) AS r FROM public.hq_dev_goals q WHERE q.id = ANY (v_ids)) h ON h.r = o.r) z WHERE y.id = z.id;
    RETURN to_jsonb(v_ids);

  WHEN 'goal.step' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    v_text := control_private.hq_dev_text(a, 'step', 1, 20);
    v_note := coalesce(control_private.hq_pr_text(a, 'note', 0, 2000), '');
    v_lead := control_private.hq_pr_leads(p_actor, g.product_id);
    IF v_text NOT IN ('wanted', 'planning', 'building', 'live') THEN RAISE EXCEPTION 'invalid_step' USING ERRCODE = '22023'; END IF;
    IF NOT v_lead AND NOT control_private.hq_pr_builds(p_actor, g.id) THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    IF g.status = 'dropped' THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
    IF v_text = 'building' AND g.step <> 'live' THEN
      IF g.product_id IS NULL THEN RAISE EXCEPTION 'goal_needs_product' USING ERRCODE = '22023'; END IF;
      IF g.owner_id IS NULL THEN RAISE EXCEPTION 'goal_needs_owner' USING ERRCODE = '22023'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id) THEN RAISE EXCEPTION 'goal_needs_done_when' USING ERRCODE = '22023'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.hq_product_docs y WHERE y.goal_id = g.id AND y.kind = 'plan' AND y.current_id IS NOT NULL) THEN RAISE EXCEPTION 'goal_needs_plan' USING ERRCODE = '22023'; END IF;
    END IF;
    IF v_text = 'live' THEN
      IF NOT v_lead THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id)
         OR EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id AND y.result IS DISTINCT FROM 'works') THEN RAISE EXCEPTION 'goal_needs_checks' USING ERRCODE = '22023'; END IF;
      PERFORM control_private.hq_pr_step(g.id, 'live', p_actor, p_via, v_note);
      UPDATE public.hq_dev_goals SET status = 'done', done_at = now(), done_by = p_actor, done_note = v_note WHERE id = g.id;
      PERFORM control_private.hq_pr_release(g.id, p_actor, 'unblocked');
      FOR u IN SELECT g.owner_id UNION SELECT y.user_id FROM public.hq_dev_goal_people y WHERE y.goal_id = g.id UNION SELECT control_private.hq_pr_manager(g.product_id) LOOP
        PERFORM control_private.hq_pr_tell(u, p_actor, 'news', 'live:' || g.id || ':' || g.version, '#/goal/' || g.id, NULL, jsonb_build_object('title', g.title, 'what', 'live'));
      END LOOP;
    ELSE
      -- Back from Live or TEST: a step back says why, and lines already sent wait for a new "ready".
      IF array_position(ARRAY['wanted', 'planning', 'building', 'on_test', 'live'], v_text) < array_position(ARRAY['wanted', 'planning', 'building', 'on_test', 'live'], g.step) THEN
        IF char_length(v_note) < 3 THEN RAISE EXCEPTION 'step_needs_reason' USING ERRCODE = '22023'; END IF;
        IF g.step = 'live' AND NOT v_lead THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
        UPDATE public.hq_dev_goal_checks SET sent_at = NULL, reminded_at = NULL WHERE goal_id = g.id AND result IS NULL;
      END IF;
      PERFORM control_private.hq_pr_step(g.id, v_text, p_actor, p_via, v_note);
      UPDATE public.hq_dev_goals SET status = CASE WHEN status = 'done' THEN 'on_track' ELSE status END, done_at = NULL, done_by = NULL, done_note = '' WHERE id = g.id;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_step', jsonb_build_object('goal', g.id, 'from', g.step, 'to', v_text));
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  WHEN 'goal.health' THEN
    -- On track, at risk, stuck, postponed (paused), or dropped. Whoever waits on it is told when it is postponed or dropped.
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    v_text := control_private.hq_dev_text(a, 'health', 1, 20);
    v_note := coalesce(control_private.hq_pr_text(a, 'note', 0, 2000), '');
    v_lead := control_private.hq_pr_leads(p_actor, g.product_id);
    IF v_text NOT IN ('on_track', 'at_risk', 'stuck', 'paused', 'dropped') THEN RAISE EXCEPTION 'invalid_health' USING ERRCODE = '22023'; END IF;
    IF g.step = 'live' THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
    IF NOT v_lead AND (v_text IN ('paused', 'dropped') OR g.status IN ('paused', 'dropped') OR NOT control_private.hq_pr_builds(p_actor, g.id)) THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    IF v_text IN ('stuck', 'paused', 'dropped') AND char_length(v_note) < 3 THEN RAISE EXCEPTION 'step_needs_reason' USING ERRCODE = '22023'; END IF;
    IF v_text <> g.status THEN
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, CASE WHEN v_note = '' THEN 'status_changed' ELSE v_note END, g.status, v_text);
      UPDATE public.hq_dev_goals SET status = v_text, updated_at = now(), version = version + 1 WHERE id = g.id;
      IF v_text IN ('paused', 'dropped') THEN PERFORM control_private.hq_pr_release(g.id, p_actor, 'postponed'); END IF;
      IF v_text = 'dropped' THEN
        UPDATE public.hq_dev_tickets y SET status = 'dropped', closed_at = now(), updated_at = now(), version = version + 1
        FROM public.hq_dev_goal_links l WHERE l.goal_id = g.id AND l.ticket_id = y.id AND y.status NOT IN ('done', 'dropped');
      END IF;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_status', jsonb_build_object('goal', g.id, 'status', v_text));
    END IF;
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  WHEN 'goal.delete' THEN
    PERFORM control_private.hq_pr_need(p_actor, 'hq.products.manage');
    DELETE FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO g;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_delete', jsonb_build_object('goal', g.id, 'title', g.title));
    RETURN jsonb_build_object('deleted', g.id);

  -- "Done when" lines and the builder's checklist --------------------------------------------------------------
  WHEN 'line.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NULL THEN
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'goalId', true) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      IF (SELECT count(*) FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id) >= 20 THEN RAISE EXCEPTION 'too_many_checks' USING ERRCODE = '22023'; END IF;
      c.need := 'business';
    ELSE
      SELECT * INTO c FROM public.hq_dev_goal_checks WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE = 'P0002'; END IF;
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = c.goal_id;
    END IF;
    IF g.step = 'live' OR g.status = 'dropped' THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
    -- Once building starts, only the product's leads change what "done" means.
    IF g.step IN ('building', 'on_test') AND NOT control_private.hq_pr_leads(p_actor, g.product_id) THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    IF v_id IS NULL OR a ? 'title' THEN v_text := control_private.hq_pr_text(a, 'title', 2, 300); ELSE v_text := c.title; END IF;
    IF a ? 'need' THEN c.need := control_private.hq_dev_text(a, 'need', 1, 20); IF c.need NOT IN ('business', 'technical', 'owner') THEN RAISE EXCEPTION 'invalid_need' USING ERRCODE = '22023'; END IF; END IF;
    IF a ? 'checkerId' THEN
      c.checker_id := control_private.hq_dev_uuid(a, 'checkerId', false);
      IF c.checker_id IS NOT NULL AND NOT control_private.hq_goals_can(c.checker_id, 'hq.products.check') THEN RAISE EXCEPTION 'invalid_person' USING ERRCODE = '22023'; END IF;
      IF c.checker_id IS NOT NULL AND control_private.hq_pr_builds(c.checker_id, g.id) THEN RAISE EXCEPTION 'checker_built_it' USING ERRCODE = '22023'; END IF;
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO public.hq_dev_goal_checks(goal_id, title, need, checker_id, sort) VALUES (g.id, v_text, c.need, c.checker_id,
        coalesce((SELECT max(y.sort) + 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id), 0)) RETURNING * INTO c;
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'line_added: ' || v_text, NULL, NULL);
    ELSE
      -- New words are a new promise: an earlier result no longer covers them.
      IF v_text <> c.title THEN
        PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'line_changed: ' || c.title || ' → ' || v_text, NULL, NULL);
        UPDATE public.hq_dev_goal_checks SET result = NULL, result_note = '', result_at = NULL, result_by = NULL, independent = false, done_at = NULL, done_by = NULL WHERE id = c.id;
      END IF;
      UPDATE public.hq_dev_goal_checks SET title = v_text, need = c.need, checker_id = c.checker_id WHERE id = c.id;
    END IF;
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  WHEN 'line.delete' THEN
    SELECT * INTO c FROM public.hq_dev_goal_checks WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = c.goal_id;
    IF g.step = 'live' THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
    IF g.step IN ('building', 'on_test') AND NOT control_private.hq_pr_leads(p_actor, g.product_id) THEN RAISE EXCEPTION 'lead_required' USING ERRCODE = '42501'; END IF;
    DELETE FROM public.hq_dev_goal_checks WHERE id = c.id;
    PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'line_removed: ' || c.title, NULL, NULL);
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  WHEN 'task.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NULL THEN
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'goalId', true) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      IF NOT control_private.hq_pr_builds(p_actor, g.id) AND NOT control_private.hq_pr_leads(p_actor, g.product_id) THEN RAISE EXCEPTION 'builder_required' USING ERRCODE = '42501'; END IF;
      IF (SELECT count(*) FROM public.hq_goal_tasks y WHERE y.goal_id = g.id) >= 200 THEN RAISE EXCEPTION 'too_many_tasks' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_goal_tasks(goal_id, title, sort) VALUES (g.id, control_private.hq_pr_text(a, 'title', 2, 300), coalesce((SELECT max(y.sort) + 1 FROM public.hq_goal_tasks y WHERE y.goal_id = g.id), 0)) RETURNING * INTO t;
    ELSE
      SELECT y.* INTO g FROM public.hq_dev_goals y JOIN public.hq_goal_tasks z ON z.goal_id = y.id WHERE z.id = v_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE = 'P0002'; END IF;
      IF NOT control_private.hq_pr_builds(p_actor, g.id) AND NOT control_private.hq_pr_leads(p_actor, g.product_id) THEN RAISE EXCEPTION 'builder_required' USING ERRCODE = '42501'; END IF;
      UPDATE public.hq_goal_tasks SET title = CASE WHEN a ? 'title' THEN control_private.hq_pr_text(a, 'title', 2, 300) ELSE title END,
        done_at = CASE WHEN a ? 'done' THEN CASE WHEN control_private.hq_pr_bool(a, 'done') THEN coalesce(done_at, now()) END ELSE done_at END,
        done_by = CASE WHEN a ? 'done' THEN CASE WHEN control_private.hq_pr_bool(a, 'done') THEN p_actor END ELSE done_by END WHERE id = v_id RETURNING * INTO t;
      IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE = 'P0002'; END IF;
    END IF;
    RETURN jsonb_build_object('id', t.id, 'title', t.title, 'done', t.done_at IS NOT NULL);

  WHEN 'task.delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    SELECT y.* INTO g FROM public.hq_dev_goals y JOIN public.hq_goal_tasks z ON z.goal_id = y.id WHERE z.id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE = 'P0002'; END IF;
    IF NOT control_private.hq_pr_builds(p_actor, g.id) AND NOT control_private.hq_pr_leads(p_actor, g.product_id) THEN RAISE EXCEPTION 'builder_required' USING ERRCODE = '42501'; END IF;
    DELETE FROM public.hq_goal_tasks WHERE id = v_id RETURNING * INTO t;
    RETURN jsonb_build_object('deleted', t.id);

  -- Checking ---------------------------------------------------------------------------------------------------
  WHEN 'goal.ready' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    IF NOT control_private.hq_pr_builds(p_actor, g.id) AND NOT control_private.hq_pr_leads(p_actor, g.product_id) THEN RAISE EXCEPTION 'builder_required' USING ERRCODE = '42501'; END IF;
    IF g.step NOT IN ('building', 'on_test') OR g.status IN ('paused', 'dropped') THEN RAISE EXCEPTION 'goal_not_building' USING ERRCODE = '22023'; END IF;
    g.test_url := control_private.hq_dev_text(a, 'testUrl', 9, 500);
    IF g.test_url !~ '^https://[^\s]+$' THEN RAISE EXCEPTION 'invalid_testUrl' USING ERRCODE = '22023'; END IF;
    g.test_how := control_private.hq_pr_text(a, 'how', 3, 4000);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id AND y.result IS DISTINCT FROM 'works') THEN RAISE EXCEPTION 'nothing_to_check' USING ERRCODE = '22023'; END IF;
    -- Nobody to try a line: it would wait for ever. (Work only its builders could check may still take an independent
    -- Claude review, held by someone who did not build it.)
    IF EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id AND y.result IS DISTINCT FROM 'works' AND control_private.hq_pr_checker(y) IS NULL
      AND (y.need = 'owner' OR NOT EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.active AND control_private.hq_goals_can(o.user_id, 'hq.products.check') AND NOT control_private.hq_pr_builds(o.user_id, g.id)))) THEN
      RAISE EXCEPTION 'no_checker' USING ERRCODE = '22023';
    END IF;
    UPDATE public.hq_dev_goals SET test_url = g.test_url, test_how = g.test_how, status = 'on_track' WHERE id = g.id;
    PERFORM control_private.hq_pr_step(g.id, 'on_test', p_actor, p_via, '');
    -- Only what failed or was never checked goes out again.
    UPDATE public.hq_dev_goal_checks SET result = NULL, sent_at = now(), reminded_at = NULL, independent = false WHERE goal_id = g.id AND result IS DISTINCT FROM 'works';
    FOR u, v_n IN SELECT control_private.hq_pr_checker(y), count(*) FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id AND y.result IS NULL GROUP BY 1 LOOP
      PERFORM control_private.hq_pr_tell(u, p_actor, 'check', 'ready:' || g.id || ':' || extract(epoch FROM now())::bigint, '#/goal/' || g.id, NULL, jsonb_build_object('title', g.title, 'lines', v_n, 'text', control_private.hq_pr_snip(g.test_how, 160)));
    END LOOP;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_ready', jsonb_build_object('goal', g.id));
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  WHEN 'line.result' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    SELECT y.* INTO g FROM public.hq_dev_goals y WHERE y.id = (SELECT z.goal_id FROM public.hq_dev_goal_checks z WHERE z.id = v_id) FOR UPDATE;
    SELECT * INTO c FROM public.hq_dev_goal_checks WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE = 'P0002'; END IF;
    IF g.step <> 'on_test' OR (c.sent_at IS NULL AND c.result IS NULL) THEN RAISE EXCEPTION 'not_sent_for_checking' USING ERRCODE = '22023'; END IF;
    v_text := control_private.hq_dev_text(a, 'result', 1, 10);
    IF v_text NOT IN ('works', 'fails') THEN RAISE EXCEPTION 'invalid_result' USING ERRCODE = '22023'; END IF;
    v_note := coalesce(control_private.hq_pr_text(a, 'note', 0, 8000), '');
    IF v_text = 'fails' AND char_length(v_note) < 3 THEN RAISE EXCEPTION 'result_needs_note' USING ERRCODE = '22023'; END IF;
    v_who := control_private.hq_pr_checker(c);
    v_ok := coalesce(control_private.hq_pr_bool(a, 'independentReview'), false);
    IF control_private.hq_pr_builds(p_actor, g.id) THEN RAISE EXCEPTION 'checker_built_it' USING ERRCODE = '42501'; END IF;
    IF v_ok THEN
      -- An independent Claude review, only when no one but the builders could check it; its report is kept as the result.
      IF v_who IS NOT NULL OR c.need = 'owner' OR p_via <> 'connector' THEN RAISE EXCEPTION 'checker_exists' USING ERRCODE = '22023'; END IF;
      IF char_length(v_note) < 40 THEN RAISE EXCEPTION 'review_needs_report' USING ERRCODE = '22023'; END IF;
    ELSE
      IF v_who IS DISTINCT FROM p_actor AND NOT (c.need <> 'owner' AND control_private.hq_pr_leads(p_actor, g.product_id)) AND control_private.hq_pr_owner() IS DISTINCT FROM p_actor THEN
        RAISE EXCEPTION 'not_your_check' USING ERRCODE = '42501';
      END IF;
    END IF;
    UPDATE public.hq_dev_goal_checks SET result = v_text, result_note = v_note, result_at = now(), result_by = p_actor, result_via = p_via, independent = v_ok,
      done_at = CASE WHEN v_text = 'works' THEN now() END, done_by = CASE WHEN v_text = 'works' THEN p_actor END WHERE id = c.id;
    UPDATE public.hq_dev_files y SET owner_id = c.id::text WHERE y.owner_kind = 'product_check' AND y.owner_id = 'draft:' || p_actor AND jsonb_typeof(a -> 'files') = 'array' AND a -> 'files' ? y.id::text;
    PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, CASE WHEN v_text = 'works' THEN 'check_done: ' ELSE 'check_failed: ' END || c.title, NULL, NULL);
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_line_result', jsonb_build_object('goal', g.id, 'line', c.id, 'result', v_text, 'independent', v_ok));
    IF v_text = 'fails' THEN
      FOR u IN SELECT g.owner_id UNION SELECT y.user_id FROM public.hq_dev_goal_people y WHERE y.goal_id = g.id LOOP
        PERFORM control_private.hq_pr_tell(u, p_actor, 'returned', 'fails:' || c.id || ':' || extract(epoch FROM now())::bigint, '#/goal/' || g.id || '?line=' || c.id, NULL, jsonb_build_object('title', g.title, 'line', c.title, 'text', control_private.hq_pr_snip(v_note, 160)));
      END LOOP;
    END IF;
    -- Everything works: whoever leads the product is told it can go live.
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id AND y.result IS DISTINCT FROM 'works') THEN
      PERFORM control_private.hq_pr_tell(coalesce(control_private.hq_pr_lead(g.product_id), control_private.hq_pr_owner()), p_actor, 'ready', 'golive:' || g.id || ':' || extract(epoch FROM now())::bigint, '#/goal/' || g.id, NULL, jsonb_build_object('title', g.title));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_goal_checks y WHERE y.goal_id = g.id AND y.result IS NULL) THEN
      UPDATE public.hq_notices SET seen_at = now() WHERE seen_at IS NULL AND source_key LIKE 'ready:' || g.id || ':%';
    END IF;
    RETURN control_private.hq_pr_read(p_actor, 'goal', jsonb_build_object('id', g.id));

  -- Plans and documents ----------------------------------------------------------------------------------------
  WHEN 'doc.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO d FROM public.hq_product_docs WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'doc_not_found' USING ERRCODE = 'P0002'; END IF;
    ELSE
      SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
      v_text := coalesce(nullif(control_private.hq_dev_text(a, 'kind', 0, 20), ''), 'document');
      IF v_text NOT IN ('plan', 'document') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023'; END IF;
      IF v_text = 'plan' THEN SELECT * INTO d FROM public.hq_product_docs y WHERE y.kind = 'plan' AND (y.goal_id = s.goal OR y.product_id = s.product) FOR UPDATE; END IF;
      IF d.id IS NULL THEN
        INSERT INTO public.hq_product_docs(product_id, goal_id, kind, doc_type, title, created_by) VALUES (s.product, s.goal, v_text, CASE v_text WHEN 'plan' THEN 'plan' ELSE 'other' END,
          coalesce(nullif(control_private.hq_pr_text(a, 'title', 0, 200), ''), CASE WHEN v_text = 'plan' THEN (SELECT left('خطة ' || coalesce(y.title, z.name_ar), 200) FROM (SELECT 1) o LEFT JOIN public.hq_dev_goals y ON y.id = s.goal LEFT JOIN public.hq_products z ON z.id = s.product) END), p_actor)
        RETURNING * INTO d;
      END IF;
    END IF;
    IF a ? 'title' AND v_id IS NOT NULL THEN UPDATE public.hq_product_docs SET title = control_private.hq_pr_text(a, 'title', 2, 200) WHERE id = d.id RETURNING * INTO d; END IF;
    IF a ? 'type' AND d.kind = 'document' THEN
      v_text := control_private.hq_dev_text(a, 'type', 1, 20);
      IF v_text NOT IN ('spec', 'research', 'notes', 'guide', 'design', 'other') THEN RAISE EXCEPTION 'invalid_type' USING ERRCODE = '22023'; END IF;
      UPDATE public.hq_product_docs SET doc_type = v_text WHERE id = d.id RETURNING * INTO d;
    END IF;
    IF a ? 'archived' THEN
      IF d.kind = 'plan' THEN RAISE EXCEPTION 'plan_stays' USING ERRCODE = '22023'; END IF;
      UPDATE public.hq_product_docs SET archived_at = CASE WHEN control_private.hq_pr_bool(a, 'archived') THEN now() END WHERE id = d.id RETURNING * INTO d;
    END IF;
    IF a ? 'body' OR a ? 'fileId' THEN
      SELECT * INTO v FROM public.hq_product_doc_versions y WHERE y.doc_id = d.id AND y.state = 'proposed' FOR UPDATE;
      IF FOUND AND v.author IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'proposal_waiting' USING ERRCODE = '22023'; END IF;
      -- Written on an older version than the current one: refuse rather than lose someone's words.
      IF d.current_id IS NOT NULL AND control_private.hq_dev_uuid(a, 'baseId', false) IS DISTINCT FROM d.current_id THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001'; END IF;
      IF FOUND THEN UPDATE public.hq_product_doc_versions SET state = 'refused' WHERE id = v.id; END IF;
      v := NULL;
      v.file_id := control_private.hq_dev_uuid(a, 'fileId', false);
      IF v.file_id IS NOT NULL THEN
        UPDATE public.hq_dev_files SET owner_id = d.id::text WHERE id = v.file_id AND owner_kind = 'product' AND owner_id = 'draft:' || p_actor RETURNING * INTO f;
        IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
      END IF;
      v.body := coalesce(control_private.hq_pr_clean(replace(a ->> 'body', E'\r\n', E'\n')), '');
      IF char_length(v.body) > 400000 OR (v.file_id IS NULL AND char_length(btrim(v.body)) < 3) THEN RAISE EXCEPTION 'invalid_body' USING ERRCODE = '22023'; END IF;
      v.change := coalesce(control_private.hq_pr_text(a, 'change', CASE WHEN d.current_id IS NOT NULL THEN 3 ELSE 0 END, 2000), '');
      v.comment_id := control_private.hq_dev_uuid(a, 'commentId', false);
      INSERT INTO public.hq_product_doc_versions(doc_id, no, body, brief, change, file_id, state, base_id, comment_id, author, via)
      VALUES (d.id, coalesce((SELECT max(y.no) + 1 FROM public.hq_product_doc_versions y WHERE y.doc_id = d.id), 1), v.body, coalesce(control_private.hq_pr_text(a, 'brief', 0, 800), ''), v.change, v.file_id, 'proposed',
        d.current_id, v.comment_id, p_actor, p_via) RETURNING * INTO v;
      IF v.comment_id IS NOT NULL THEN
        UPDATE public.hq_product_comments SET applied_id = v.id, settled_at = coalesce(settled_at, now()), settled_by = coalesce(settled_by, p_actor) WHERE id = v.comment_id AND reply_to IS NULL;
      END IF;
      -- A document is current at once; a plan waits for the product manager and the technical lead.
      IF d.kind = 'document' OR (control_private.hq_goals_can(p_actor, 'hq.products.check') AND control_private.hq_pr_plan_waits(v.id) = '{}') THEN
        PERFORM control_private.hq_pr_make_current(v.id, p_actor);
      ELSE
        FOREACH u IN ARRAY control_private.hq_pr_plan_waits(v.id) LOOP
          PERFORM control_private.hq_pr_tell(u, p_actor, 'agree', 'plan:' || v.id, '#/doc/' || d.id || '?v=' || v.id, NULL, jsonb_build_object('title', d.title, 'text', control_private.hq_pr_snip(v.change, 160)));
        END LOOP;
        IF d.goal_id IS NOT NULL THEN
          SELECT * INTO g FROM public.hq_dev_goals WHERE id = d.goal_id;
          IF g.step = 'wanted' THEN PERFORM control_private.hq_pr_step(g.id, 'planning', p_actor, p_via, ''); END IF;
        END IF;
      END IF;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_doc_save', jsonb_build_object('doc', d.id, 'title', d.title, 'version', v.no));
    RETURN control_private.hq_pr_read(p_actor, 'doc', jsonb_build_object('id', d.id));

  WHEN 'plan.answer' THEN
    SELECT * INTO v FROM public.hq_product_doc_versions WHERE id = control_private.hq_dev_uuid(a, 'versionId', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'version_not_found' USING ERRCODE = 'P0002'; END IF;
    IF v.state <> 'proposed' THEN RAISE EXCEPTION 'already_answered' USING ERRCODE = '22023'; END IF;
    IF NOT p_actor = ANY (control_private.hq_pr_plan_waits(v.id)) THEN RAISE EXCEPTION 'not_your_answer' USING ERRCODE = '42501'; END IF;
    SELECT * INTO d FROM public.hq_product_docs WHERE id = v.doc_id;
    v_ok := control_private.hq_pr_bool(a, 'agree');
    IF v_ok IS NULL THEN RAISE EXCEPTION 'invalid_agree' USING ERRCODE = '22023'; END IF;
    v_note := coalesce(control_private.hq_pr_text(a, 'note', 0, 2000), '');
    IF NOT v_ok AND char_length(v_note) < 3 THEN RAISE EXCEPTION 'result_needs_note' USING ERRCODE = '22023'; END IF;
    -- After a disagreement the owner's answer is the last word.
    v_lead := EXISTS (SELECT 1 FROM public.hq_product_plan_answers y WHERE y.version_id = v.id AND NOT y.agree) OR (NOT v_ok AND control_private.hq_pr_owner() = p_actor);
    INSERT INTO public.hq_product_plan_answers(version_id, user_id, agree, final, note) VALUES (v.id, p_actor, v_ok, v_lead, v_note)
    ON CONFLICT (version_id, user_id, final) DO UPDATE SET agree = excluded.agree, note = excluded.note, at = now();
    UPDATE public.hq_notices SET seen_at = now() WHERE user_id = p_actor AND seen_at IS NULL AND source_key LIKE 'plan%:' || v.id;
    IF v_lead AND NOT v_ok THEN
      UPDATE public.hq_product_doc_versions SET state = 'refused' WHERE id = v.id;
      PERFORM control_private.hq_pr_tell(v.author, p_actor, 'news', 'refused:' || v.id, '#/doc/' || d.id || '?v=' || v.id, NULL, jsonb_build_object('title', d.title, 'what', 'plan_refused', 'text', control_private.hq_pr_snip(v_note, 160)));
    ELSIF v_lead OR (v_ok AND control_private.hq_pr_plan_waits(v.id) = '{}') THEN
      PERFORM control_private.hq_pr_make_current(v.id, p_actor);
    ELSIF NOT v_ok THEN
      PERFORM control_private.hq_pr_tell(control_private.hq_pr_owner(), p_actor, 'decide', 'plan-owner:' || v.id, '#/doc/' || d.id || '?v=' || v.id, NULL, jsonb_build_object('title', d.title, 'text', control_private.hq_pr_snip(v_note, 160)));
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_plan_answer', jsonb_build_object('doc', d.id, 'version', v.no, 'agree', v_ok));
    RETURN control_private.hq_pr_read(p_actor, 'doc', jsonb_build_object('id', d.id));

  -- Waiting ----------------------------------------------------------------------------------------------------
  WHEN 'wait.add' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    w.on_goal_id := control_private.hq_dev_uuid(a, 'onGoalId', false);
    w.on_product_id := CASE WHEN w.on_goal_id IS NULL THEN control_private.hq_dev_uuid(a, 'onProductId', false) END;
    w.outside := CASE WHEN num_nonnulls(w.on_goal_id, w.on_product_id) = 0 THEN control_private.hq_pr_text(a, 'outside', 2, 200) ELSE '' END;
    IF w.on_goal_id IS NOT NULL THEN
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = w.on_goal_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      IF g.step = 'live' THEN RAISE EXCEPTION 'already_live' USING ERRCODE = '22023'; END IF;
    ELSIF w.on_product_id IS NOT NULL AND (w.on_product_id IS NOT DISTINCT FROM s.product OR NOT EXISTS (SELECT 1 FROM public.hq_products y WHERE y.id = w.on_product_id)) THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    -- Goals and products cannot wait for each other, directly or through others.
    IF w.outside = '' AND EXISTS (WITH RECURSIVE r(id) AS (SELECT coalesce(w.on_goal_id, w.on_product_id)
        UNION SELECT coalesce(y.on_goal_id, y.on_product_id) FROM public.hq_product_waits y JOIN r ON coalesce(y.goal_id, y.product_id) = r.id WHERE y.ended_at IS NULL AND y.outside = '')
      SELECT 1 FROM r WHERE r.id = coalesce(s.goal, s.product)) THEN RAISE EXCEPTION 'waits_in_a_circle' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM public.hq_product_waits y WHERE y.ended_at IS NULL AND y.goal_id IS NOT DISTINCT FROM s.goal AND y.product_id IS NOT DISTINCT FROM s.product AND y.on_goal_id IS NOT DISTINCT FROM w.on_goal_id
      AND y.on_product_id IS NOT DISTINCT FROM w.on_product_id AND y.outside = w.outside) THEN RAISE EXCEPTION 'already_waiting' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_product_waits(product_id, goal_id, on_product_id, on_goal_id, outside, contact_id, why, by) VALUES (s.product, s.goal, w.on_product_id, w.on_goal_id, w.outside,
      control_private.hq_pr_known(control_private.hq_dev_uuid(a, 'contactId', false)), coalesce(control_private.hq_pr_text(a, 'why', 0, 1000), ''), p_actor) RETURNING * INTO w;
    IF w.on_goal_id IS NOT NULL THEN PERFORM control_private.hq_pr_tell(g.owner_id, p_actor, 'news', 'wait:' || w.id, '#/goal/' || g.id || '?tab=relations', NULL, jsonb_build_object('title', g.title, 'what', 'waited_on')); END IF;
    RETURN control_private.hq_pr_wait_json(w);

  WHEN 'wait.end' THEN
    SELECT * INTO w FROM public.hq_product_waits WHERE id = control_private.hq_dev_uuid(a, 'id', true) AND ended_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'wait_not_found' USING ERRCODE = 'P0002'; END IF;
    -- Its writer, who follows the outside party, the goal's builders and the leads.
    IF p_actor IS DISTINCT FROM w."by" AND p_actor IS DISTINCT FROM w.contact_id AND NOT (w.goal_id IS NOT NULL AND control_private.hq_pr_builds(p_actor, w.goal_id))
      AND NOT control_private.hq_pr_leads(p_actor, coalesce(w.product_id, (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = w.goal_id))) THEN RAISE EXCEPTION 'builder_required' USING ERRCODE = '42501'; END IF;
    UPDATE public.hq_product_waits SET ended_at = now() WHERE id = w.id RETURNING * INTO w;
    SELECT y.owner_id INTO v_who FROM public.hq_dev_goals y WHERE y.id = w.goal_id;
    PERFORM control_private.hq_pr_tell(coalesce(v_who, control_private.hq_pr_manager(w.product_id)), p_actor, 'unblocked', 'ended:' || w.id, CASE WHEN w.goal_id IS NOT NULL THEN '#/goal/' || w.goal_id ELSE '#/product/' || w.product_id END, NULL,
      jsonb_build_object('title', coalesce(nullif(w.outside, ''), (SELECT y.title FROM public.hq_dev_goals y WHERE y.id = w.on_goal_id), (SELECT y.name_ar FROM public.hq_products y WHERE y.id = w.on_product_id)),
        'goal', (SELECT y.title FROM public.hq_dev_goals y WHERE y.id = w.goal_id)));
    RETURN control_private.hq_pr_wait_json(w);
  ELSE RETURN NULL;
  END CASE;
END $$;

CREATE FUNCTION control_private.hq_pr_ids(a jsonb, p_name text) RETURNS uuid[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(a -> p_name) IS DISTINCT FROM 'array' OR jsonb_array_length(a -> p_name) > 200 THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
  RETURN (SELECT coalesce(array_agg(x.id ORDER BY x.n), '{}') FROM (SELECT z::uuid AS id, min(o) AS n FROM jsonb_array_elements_text(a -> p_name) WITH ORDINALITY k(z, o) GROUP BY z) x);
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
END $$;

-- A goal went live, was postponed or dropped: whoever waits for it hears it; a live goal ends the wait.
CREATE FUNCTION control_private.hq_pr_release(p_goal uuid, p_actor uuid, p_kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE w public.hq_product_waits; v_title text; v_who uuid;
BEGIN
  SELECT title INTO v_title FROM public.hq_dev_goals WHERE id = p_goal;
  FOR w IN SELECT * FROM public.hq_product_waits y WHERE y.on_goal_id = p_goal AND y.ended_at IS NULL FOR UPDATE LOOP
    IF p_kind = 'unblocked' THEN UPDATE public.hq_product_waits SET ended_at = now() WHERE id = w.id; END IF;
    SELECT y.owner_id INTO v_who FROM public.hq_dev_goals y WHERE y.id = w.goal_id;
    IF w.goal_id IS NULL OR v_who IS NULL THEN v_who := control_private.hq_pr_manager(coalesce(w.product_id, (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = w.goal_id))); END IF;
    PERFORM control_private.hq_pr_tell(v_who, p_actor, p_kind, p_kind || ':' || w.id || ':' || extract(epoch FROM now())::bigint, CASE WHEN w.goal_id IS NOT NULL THEN '#/goal/' || w.goal_id ELSE '#/product/' || w.product_id END, NULL,
      jsonb_build_object('title', v_title, 'goal', (SELECT y.title FROM public.hq_dev_goals y WHERE y.id = w.goal_id)));
  END LOOP;
  -- What the goal itself waited for no longer matters.
  IF p_kind = 'unblocked' THEN UPDATE public.hq_product_waits SET ended_at = now() WHERE goal_id = p_goal AND ended_at IS NULL; END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- One's own marks: seen, read, notice settings and devices

CREATE FUNCTION control_private.hq_pr_own(p_actor uuid, p_op text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_id uuid; n public.hq_product_mentions; k public.hq_notice_prefs; v_text text;
BEGIN
  CASE p_op
  WHEN 'seen' THEN
    UPDATE public.hq_product_mentions SET closed_at = now() WHERE id = control_private.hq_dev_uuid(a, 'id', true) AND user_id = p_actor AND closed_at IS NULL RETURNING * INTO n;
    IF NOT FOUND THEN RAISE EXCEPTION 'mention_not_found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.hq_notices SET seen_at = coalesce(seen_at, now()) WHERE user_id = p_actor AND source_key IN ('message:' || n.message_id, 'version:' || n.version_id);
    RETURN jsonb_build_object('id', n.id);
  WHEN 'unseen' THEN
    UPDATE public.hq_product_mentions SET closed_at = NULL WHERE id = control_private.hq_dev_uuid(a, 'id', true) AND user_id = p_actor RETURNING * INTO n;
    RETURN jsonb_build_object('id', n.id);
  WHEN 'read' THEN
    v_id := control_private.hq_dev_uuid(a, 'discussionId', true);
    IF NOT EXISTS (SELECT 1 FROM public.hq_product_discussions d WHERE d.id = v_id) THEN RAISE EXCEPTION 'discussion_not_found' USING ERRCODE = 'P0002'; END IF;
    INSERT INTO public.hq_product_reads(discussion_id, user_id) VALUES (v_id, p_actor) ON CONFLICT (discussion_id, user_id) DO UPDATE SET at = now();
    UPDATE public.hq_notices SET seen_at = now() WHERE user_id = p_actor AND discussion_id = v_id AND seen_at IS NULL;
    RETURN 'true'::jsonb;
  WHEN 'notice.open' THEN
    -- Opened from the phone, the email or the list: by its id, or everything about a place.
    UPDATE public.hq_notices SET seen_at = now() WHERE user_id = p_actor AND seen_at IS NULL
      AND (id = control_private.hq_dev_uuid(a, 'id', false) OR split_part(place, '?', 1) = split_part(a ->> 'place', '?', 1) OR a -> 'all' = 'true'::jsonb);
    RETURN 'true'::jsonb;
  WHEN 'prefs.save' THEN
    INSERT INTO public.hq_notice_prefs(user_id) VALUES (p_actor) ON CONFLICT DO NOTHING;
    SELECT * INTO k FROM public.hq_notice_prefs WHERE user_id = p_actor FOR UPDATE;
    IF a ? 'language' THEN k.language := control_private.hq_dev_text(a, 'language', 2, 2); IF k.language NOT IN ('ar', 'en') THEN RAISE EXCEPTION 'invalid_language' USING ERRCODE = '22023'; END IF; END IF;
    BEGIN
      IF a ? 'quietFrom' THEN k.quiet_from := (a ->> 'quietFrom')::time; END IF;
      IF a ? 'quietTo' THEN k.quiet_to := (a ->> 'quietTo')::time; END IF;
      IF a ? 'morningAt' THEN k.morning_at := (a ->> 'morningAt')::time; END IF;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'invalid_time' USING ERRCODE = '22023';
    END;
    UPDATE public.hq_notice_prefs SET language = k.language, quiet_from = coalesce(k.quiet_from, quiet_from), quiet_to = coalesce(k.quiet_to, quiet_to), morning_at = coalesce(k.morning_at, morning_at),
      push_on = coalesce(control_private.hq_pr_bool(a, 'pushOn'), push_on), email_on = coalesce(control_private.hq_pr_bool(a, 'emailOn'), email_on), morning_on = coalesce(control_private.hq_pr_bool(a, 'morningOn'), morning_on) WHERE user_id = p_actor;
    RETURN control_private.hq_pr_read(p_actor, 'prefs', '{}'::jsonb);
  WHEN 'device.save' THEN
    v_text := control_private.hq_dev_text(a, 'endpoint', 20, 2000);
    IF v_text !~ '^https://[a-z0-9.-]+\.(push\.apple\.com|googleapis\.com|mozilla\.com|windows\.com)/' THEN RAISE EXCEPTION 'invalid_endpoint' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_push_devices(user_id, endpoint, p256dh, auth, label)
    VALUES (p_actor, v_text, control_private.hq_dev_text(a, 'p256dh', 20, 200), control_private.hq_dev_text(a, 'auth', 8, 100), coalesce(control_private.hq_dev_text(a, 'label', 0, 120), ''))
    ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, renewed_at = now();
    DELETE FROM public.hq_push_devices y WHERE y.user_id = p_actor AND y.id NOT IN (SELECT z.id FROM public.hq_push_devices z WHERE z.user_id = p_actor ORDER BY z.renewed_at DESC LIMIT 10);
    RETURN 'true'::jsonb;
  WHEN 'device.delete' THEN
    DELETE FROM public.hq_push_devices WHERE user_id = p_actor AND (endpoint = a ->> 'endpoint' OR id = control_private.hq_dev_uuid(a, 'id', false));
    RETURN 'true'::jsonb;
  ELSE RETURN NULL;
  END CASE;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The one way in: the permission of each operation, then the operation

CREATE FUNCTION control_private.hq_pr_run(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_args, '{}'::jsonb); v_key text; r jsonb;
BEGIN
  IF jsonb_typeof(a) <> 'object' THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  IF p_via NOT IN ('app', 'connector') THEN RAISE EXCEPTION 'invalid_via' USING ERRCODE = '22023'; END IF;
  PERFORM control_private.hq_pr_need(p_actor, 'hq.products.view');
  PERFORM set_config('hq.goals.actor', p_actor::text, true);
  PERFORM set_config('hq.goals.via', p_via, true);
  v_key := CASE
    WHEN p_op IN ('me', 'turn', 'turn.count', 'people', 'products', 'product', 'goals', 'goal', 'history', 'ticket.goals', 'discussions', 'discussion', 'docs', 'doc', 'version', 'decisions', 'relations',
      'find', 'live', 'dashboard', 'notices', 'prefs', 'file') THEN 'read'
    WHEN p_op IN ('seen', 'unseen', 'read', 'notice.open', 'prefs.save', 'device.save', 'device.delete') THEN 'own'
    WHEN p_op IN ('discussion.start', 'message.post', 'message.edit', 'comment.settle', 'discussion.save', 'decision.save', 'decision.answer', 'files.reserve', 'files.register') THEN 'hq.products.discuss'
    WHEN p_op IN ('product.save', 'products.order', 'now.save', 'now.answer', 'goal.save', 'goals.order', 'line.save', 'line.delete', 'doc.save', 'wait.add', 'wait.end') THEN 'hq.products.plan'
    WHEN p_op IN ('goal.step', 'goal.health', 'goal.ready', 'task.save', 'task.delete') THEN 'hq.products.build'
    WHEN p_op IN ('line.result', 'plan.answer') THEN 'hq.products.check'
    WHEN p_op = 'goal.delete' THEN 'hq.products.manage' END;
  IF v_key IS NULL THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
  IF v_key = 'read' THEN r := control_private.hq_pr_read(p_actor, p_op, a);
  ELSIF v_key = 'own' THEN r := control_private.hq_pr_own(p_actor, p_op, a);
  ELSE
    -- Uploading a file also serves whoever writes documents or checks.
    IF p_op LIKE 'files.%' THEN
      IF NOT (control_private.hq_goals_can(p_actor, 'hq.products.plan') OR control_private.hq_goals_can(p_actor, 'hq.products.build') OR control_private.hq_goals_can(p_actor, 'hq.products.check')) THEN PERFORM control_private.hq_pr_need(p_actor, v_key); END IF;
    -- Whoever builds also writes plans, documents, "Now" and what the work waits on.
    ELSIF p_op IN ('now.save', 'now.answer', 'doc.save', 'wait.add', 'wait.end') AND control_private.hq_goals_can(p_actor, 'hq.products.build') THEN NULL;
    ELSE PERFORM control_private.hq_pr_need(p_actor, v_key); END IF;
    r := CASE WHEN v_key = 'hq.products.discuss' THEN control_private.hq_pr_say(p_actor, p_via, p_op, a) ELSE control_private.hq_pr_work(p_actor, p_via, p_op, a) END;
  END IF;
  RETURN r;
END $$;

CREATE FUNCTION public.hq_products(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.products.view');
  RETURN control_private.hq_pr_run(auth.uid(), 'app', p_op, p_args);
END $$;

CREATE FUNCTION public.hq_products_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE tok public.hq_dev_tokens;
BEGIN
  IF p_token IS NULL OR p_token !~ '^hqd_[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  SELECT * INTO tok FROM public.hq_dev_tokens WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR tok.revoked_at IS NOT NULL OR tok.expires_at <= now() OR NOT control_private.hq_goals_can(tok.user_id, 'hq.products.view') THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000';
  END IF;
  IF tok.last_used_at IS NULL OR tok.last_used_at < now() - interval '1 minute' THEN UPDATE public.hq_dev_tokens SET last_used_at = now() WHERE id = tok.id; END IF;
  RETURN control_private.hq_pr_run(tok.user_id, 'connector', p_op, p_args);
END $$;

-- A personal Claude connection is for everyone who works in HQ's products, not only the development space.
CREATE FUNCTION control_private.hq_pr_token_guard() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard(CASE WHEN control_private.can('hq.products.view') THEN 'hq.products.view' ELSE 'hq.dev.use' END);
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_tokens_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_pr_token_guard();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'hint', t.hint, 'createdAt', t.created_at,
      'expiresAt', t.expires_at, 'lastUsedAt', t.last_used_at, 'revokedAt', t.revoked_at) ORDER BY t.created_at DESC), '[]'::jsonb)
    FROM public.hq_dev_tokens t WHERE t.user_id = auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_token_create(p_label text, p_days integer DEFAULT 90) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_token text; tok public.hq_dev_tokens;
BEGIN
  PERFORM control_private.hq_pr_token_guard();
  IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'invalid_label' USING ERRCODE = '22023'; END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'invalid_days' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(*) FROM public.hq_dev_tokens t WHERE t.user_id = auth.uid() AND t.revoked_at IS NULL AND t.expires_at > now()) >= 10 THEN
    RAISE EXCEPTION 'too_many_tokens' USING ERRCODE = '22023';
  END IF;
  v_token := 'hqd_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.hq_dev_tokens(user_id, label, token_hash, hint, expires_at)
  VALUES (auth.uid(), btrim(p_label), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), right(v_token, 4), now() + make_interval(days => p_days))
  RETURNING * INTO tok;
  PERFORM control_private.hq_dev_audit(auth.uid(), 'app', 'hq_dev_token_create', jsonb_build_object('token', tok.id, 'label', tok.label, 'expiresAt', tok.expires_at));
  RETURN jsonb_build_object('id', tok.id, 'label', tok.label, 'token', v_token, 'expiresAt', tok.expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_token_revoke(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_pr_token_guard();
  UPDATE public.hq_dev_tokens SET revoked_at = now() WHERE id = p_id AND user_id = auth.uid() AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'token_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_dev_audit(auth.uid(), 'app', 'hq_dev_token_revoke', jsonb_build_object('token', p_id));
END $$;

-- Reading and uploading product files in the private bucket, for people without the development space too.
CREATE OR REPLACE FUNCTION control_private.hq_dev_storage_ok(p_name text, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_dev boolean := control_private.can('hq.dev.use'); v_products boolean := control_private.can('hq.products.view');
BEGIN
  IF NOT v_dev AND NOT v_products THEN RETURN false; END IF;
  IF coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on'
     AND coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' THEN RETURN false; END IF;
  IF p_action = 'read' THEN RETURN EXISTS (SELECT 1 FROM public.hq_dev_files f WHERE f.path = p_name AND CASE WHEN f.owner_kind LIKE 'product%' THEN v_products ELSE v_dev END)
    OR EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = p_name AND u.user_id = auth.uid()); END IF;
  IF p_action = 'insert' THEN RETURN EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = p_name
    AND u.user_id = auth.uid() AND u.created_at > now() - interval '1 hour'); END IF;
  IF p_action = 'delete' THEN RETURN EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = p_name AND u.user_id = auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.hq_dev_files f WHERE f.path = p_name); END IF;
  RETURN false;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The earlier goals page and New asks are retired: what they held is read, not written. Their rules (anyone ticks a
-- line, a manager marks done) are not the rules of this page, so their writes are refused for the app and Claude alike.

ALTER FUNCTION control_private.hq_goals_entry(uuid, text, text, jsonb) RENAME TO hq_goals_entry_before_products;
CREATE FUNCTION control_private.hq_goals_entry(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_op NOT IN ('goals.list', 'goal.get', 'goals.week', 'asks.list', 'goals.people') THEN
    RAISE EXCEPTION 'moved_to_products' USING ERRCODE = '22023', DETAIL = p_op;
  END IF;
  RETURN control_private.hq_goals_entry_before_products(p_actor, p_via, p_op, p_args);
END $$;

-- An ask still waiting becomes an idea to place.
WITH old AS (SELECT gen_random_uuid() AS id, k.* FROM (SELECT x.title, x.note, x.asked_by, x.created_by, x.via, x.created_at FROM public.hq_dev_asks x WHERE x.decision IS NULL OR x.decision = 'later') k),
  made AS (INSERT INTO public.hq_product_discussions(id, kind, title, created_by, via, created_at, last_at) SELECT id, 'idea', left(title, 200), created_by, via, created_at, created_at FROM old)
INSERT INTO public.hq_product_messages(discussion_id, author, via, body, at)
SELECT id, created_by, via, title || CASE WHEN note <> '' THEN E'\n\n' || note ELSE '' END || CASE WHEN asked_by <> '' THEN E'\n\n' || asked_by ELSE '' END, created_at FROM old;

-- A development ticket opened on the map is a goal: the ticket stays as the note on the map, the goal is where the work
-- is planned, discussed and checked. Runs at the end of the transaction, when the ticket's targets are known.
CREATE FUNCTION control_private.hq_pr_ticket_goal(p_ticket uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE k public.hq_dev_tickets; v_goal uuid;
BEGIN
  SELECT * INTO k FROM public.hq_dev_tickets WHERE id = p_ticket;
  IF NOT FOUND OR k.status IN ('done', 'dropped') OR EXISTS (SELECT 1 FROM public.hq_dev_goal_links l WHERE l.ticket_id = k.id) THEN RETURN NULL; END IF;
  INSERT INTO public.hq_dev_goals(title, end_goal, owner_id, product_id, workspace, step, sort, created_by)
  VALUES (left(btrim(k.title), 200), CASE WHEN char_length(btrim(k.problem)) >= 10 THEN left(btrim(k.problem), 4000) ELSE left(rpad(btrim(k.title) || E'\n\n' || btrim(k.problem), 10), 4000) END, k.assignee,
    (SELECT p.id FROM public.hq_products p WHERE p.workspace = k.workspace AND p.parent_id IS NULL), k.workspace, CASE WHEN k.status IN ('building', 'checking') THEN 'building' ELSE 'wanted' END, coalesce((SELECT max(y.sort) + 1 FROM public.hq_dev_goals y), 0),
    (SELECT o.user_id FROM public.fleet_operators o WHERE o.user_id::text = k.created_by OR o.email = k.created_by)) RETURNING id INTO v_goal;
  INSERT INTO public.hq_dev_goal_links(goal_id, kind, ticket_id) VALUES (v_goal, 'ticket', k.id);
  INSERT INTO public.hq_dev_goal_links(goal_id, kind, process_id)
  SELECT DISTINCT v_goal, 'process', q.id FROM public.hq_dev_ticket_targets t JOIN public.hq_dev_processes q
    ON q.id = CASE t.target_kind WHEN 'process' THEN t.target_id WHEN 'step' THEN (SELECT z.process_id FROM public.hq_dev_steps z WHERE z.id = t.target_id) END WHERE t.ticket_id = k.id;
  IF btrim(k.check_text) <> '' THEN
    INSERT INTO public.hq_dev_goal_checks(goal_id, title) VALUES (v_goal, left(regexp_replace(btrim(k.check_text), '\s+', ' ', 'g'), 300));
  END IF;
  PERFORM control_private.hq_goals_event(v_goal, NULL, 'app', 'from_map', NULL, NULL);
  RETURN v_goal;
END $$;
CREATE FUNCTION control_private.hq_pr_ticket_added() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN PERFORM control_private.hq_pr_ticket_goal(NEW.id); RETURN NULL; END $$;
SELECT control_private.hq_pr_ticket_goal(t.id) FROM (SELECT x.id FROM public.hq_dev_tickets x WHERE x.status NOT IN ('done', 'dropped') ORDER BY x.workspace, x.rank) t;
CREATE CONSTRAINT TRIGGER hq_dev_tickets_goal AFTER INSERT ON public.hq_dev_tickets DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION control_private.hq_pr_ticket_added();

-- ---------------------------------------------------------------------------------------------------------------
-- Sending: what the Edge Function hq-notify claims and settles (service role only)

CREATE FUNCTION control_private.hq_pr_quiet(k public.hq_notice_prefs, p_now time) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN k.quiet_from = k.quiet_to THEN false WHEN k.quiet_from < k.quiet_to THEN p_now >= k.quiet_from AND p_now < k.quiet_to
    ELSE p_now >= k.quiet_from OR p_now < k.quiet_to END;
$$;

-- What is due now: phone notices (outside quiet hours), emails (the phone is off for that person, or a phone notice
-- unopened for a day), and one morning summary each. Also reminds a checker once after two days.
CREATE FUNCTION public.hq_notify_claim(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE r record; k public.hq_notice_prefs; v_time time := (now() AT TIME ZONE 'Asia/Riyadh')::time; v_out jsonb := '[]'::jsonb; v_channel text; v_token text; v_turn jsonb; v_news integer; v_id uuid; u uuid;
BEGIN
  FOR r IN SELECT c.goal_id, control_private.hq_pr_checker(c) AS who, array_agg(c.id) AS ids, min(c.sent_at) AS sent FROM public.hq_dev_goal_checks c JOIN public.hq_dev_goals g ON g.id = c.goal_id
    WHERE g.step = 'on_test' AND g.status NOT IN ('paused', 'dropped') AND c.result IS NULL AND c.reminded_at IS NULL AND c.sent_at < now() - interval '2 days' GROUP BY 1, 2 LOOP
    UPDATE public.hq_dev_goal_checks SET reminded_at = now() WHERE id = ANY (r.ids);
    PERFORM control_private.hq_pr_tell(r.who, NULL, 'check', 'remind:' || r.goal_id || ':' || extract(epoch FROM r.sent)::bigint, '#/goal/' || r.goal_id, NULL,
      jsonb_build_object('title', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = r.goal_id), 'lines', cardinality(r.ids), 'again', true));
  END LOOP;

  -- The morning summary: what is waiting, and what happened since the last one.
  FOR u IN SELECT o.user_id FROM public.fleet_operators o WHERE o.active AND control_private.hq_goals_can(o.user_id, 'hq.products.view') AND o.email NOT LIKE '%@example.invalid' LOOP
    INSERT INTO public.hq_notice_prefs(user_id) VALUES (u) ON CONFLICT DO NOTHING;
    SELECT * INTO k FROM public.hq_notice_prefs WHERE user_id = u FOR UPDATE;
    IF k.morning_day IS DISTINCT FROM control_private.hq_today() AND v_time >= k.morning_at AND v_time - k.morning_at < interval '4 hours' THEN
      UPDATE public.hq_notice_prefs SET morning_day = control_private.hq_today() WHERE user_id = u;
      v_turn := control_private.hq_pr_turn(u);
      SELECT count(*) INTO v_news FROM public.hq_notices n WHERE n.user_id = u AND n.kind <> 'summary' AND n.summed_at IS NULL AND n.seen_at IS NULL AND n.pushed_at IS NULL AND n.emailed_at IS NULL;
      IF k.morning_on AND (v_news > 0 OR jsonb_array_length(v_turn -> 'reply') + jsonb_array_length(v_turn -> 'check') + jsonb_array_length(v_turn -> 'do') > 0) THEN
        INSERT INTO public.hq_notices(user_id, kind, push, source_key, place, data) VALUES (u, 'summary', true, 'morning:' || control_private.hq_today(), '#/turn',
          jsonb_build_object('reply', jsonb_array_length(v_turn -> 'reply'), 'do', jsonb_array_length(v_turn -> 'do'), 'check', jsonb_array_length(v_turn -> 'check'), 'news', v_news)) ON CONFLICT DO NOTHING;
      END IF;
      -- Quiet-hours notices and small news are covered by the summary, not sent one by one.
      IF k.morning_on THEN UPDATE public.hq_notices n SET summed_at = now() WHERE n.user_id = u AND n.kind <> 'summary' AND n.summed_at IS NULL AND n.pushed_at IS NULL AND n.emailed_at IS NULL; END IF;
    END IF;
  END LOOP;

  FOR r IN SELECT n.*, o.email FROM public.hq_notices n JOIN public.fleet_operators o ON o.user_id = n.user_id AND o.active
    WHERE n.push AND n.seen_at IS NULL AND n.emailed_at IS NULL AND n.summed_at IS NULL AND n.tries < 5 AND (n.claimed_at IS NULL OR n.claimed_at < now() - interval '5 minutes')
      AND n.at > now() - interval '3 days' AND (n.pushed_at IS NULL OR (n.pushed_at < now() - interval '1 day' AND n.kind <> 'summary'))
    ORDER BY n.at LIMIT least(greatest(p_limit, 1), 200) FOR UPDATE OF n SKIP LOCKED LOOP
    SELECT * INTO k FROM public.hq_notice_prefs WHERE user_id = r.user_id;
    IF control_private.hq_pr_quiet(k, v_time) THEN CONTINUE; END IF;
    v_channel := CASE WHEN r.pushed_at IS NULL AND k.push_on AND EXISTS (SELECT 1 FROM public.hq_push_devices y WHERE y.user_id = r.user_id) THEN 'push' WHEN k.email_on THEN 'email' END;
    IF v_channel IS NULL THEN CONTINUE; END IF;
    v_token := NULL;
    IF v_channel = 'email' AND r.discussion_id IS NOT NULL THEN
      -- 48 characters: with its prefix it still fits the 64 an address may have before the @.
      v_token := left(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 48);
    END IF;
    UPDATE public.hq_notices SET claimed_at = now(), tries = tries + 1, reply_hash = coalesce(encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), reply_hash) WHERE id = r.id;
    v_out := v_out || jsonb_build_object('id', r.id, 'channel', v_channel, 'kind', r.kind, 'place', r.place, 'data', r.data, 'language', k.language, 'badge', control_private.hq_pr_turn_count(r.user_id),
      'email', CASE WHEN v_channel = 'email' THEN r.email END, 'replyToken', v_token,
      'devices', CASE WHEN v_channel = 'push' THEN (SELECT jsonb_agg(jsonb_build_object('endpoint', y.endpoint, 'p256dh', y.p256dh, 'auth', y.auth)) FROM public.hq_push_devices y WHERE y.user_id = r.user_id) END);
  END LOOP;
  RETURN v_out;
END $$;

-- The result of one send. Devices the push service no longer knows are forgotten.
CREATE FUNCTION public.hq_notify_done(p_id uuid, p_channel text, p_ok boolean, p_gone text[] DEFAULT '{}') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.hq_push_devices WHERE endpoint = ANY (coalesce(p_gone, '{}'));
  UPDATE public.hq_notices SET claimed_at = CASE WHEN p_ok THEN NULL ELSE claimed_at END, tries = CASE WHEN p_ok THEN 0 ELSE tries END,
    pushed_at = CASE WHEN p_ok AND p_channel = 'push' THEN now() ELSE pushed_at END, emailed_at = CASE WHEN p_ok AND p_channel = 'email' THEN now() ELSE emailed_at END WHERE id = p_id;
END $$;

-- An answer by email lands in the discussion as its person, when the address and the one-time mark both match.
CREATE FUNCTION public.hq_notify_email_reply(p_token text, p_from text, p_text text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE n public.hq_notices; v_id uuid;
BEGIN
  SELECT x.* INTO n FROM public.hq_notices x JOIN public.fleet_operators o ON o.user_id = x.user_id AND o.active
  WHERE x.reply_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') AND lower(o.email) = lower(btrim(p_from)) AND x.emailed_at > now() - interval '30 days';
  IF NOT FOUND OR n.discussion_id IS NULL OR NOT control_private.hq_goals_can(n.user_id, 'hq.products.discuss') THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  v_id := control_private.hq_pr_post(n.user_id, 'email', n.discussion_id, jsonb_build_object('body', p_text, 'clientKey', left('email-' || p_key, 80)));
  RETURN jsonb_build_object('messageId', v_id);
END $$;

-- The tick's secret, for the function that checks it: the API serves only the public schema (as cloud_signup_company_key).
CREATE FUNCTION public.hq_notify_secret() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT control_private.secret_get('hq_notify_secret') $$;

-- Emails from before HQ held discussions, brought in once by whoever runs the release (service role only). p_list:
-- [{key, title, productId, messages: [{key, email, name, at, body}]}]. Real writers and times are kept, nobody is told,
-- nothing becomes anyone's turn, and text that looks like a key is refused. Running it again adds nothing twice; it only
-- gives a message to its writer once they have an account.
CREATE FUNCTION public.hq_products_bring_emails(p_list jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE d jsonb; m jsonb; v_talk uuid; v_who uuid; v_talks integer := 0; v_new integer := 0; v_given integer := 0; v_n integer;
BEGIN
  IF jsonb_typeof(p_list) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  FOR d IN SELECT x FROM jsonb_array_elements(p_list) x LOOP
    -- Without a product it would become someone's to place.
    IF NOT EXISTS (SELECT 1 FROM public.hq_products y WHERE y.id = control_private.hq_dev_uuid(d, 'productId', true)) THEN RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002'; END IF;
    v_talk := NULL;
    SELECT y.discussion_id INTO v_talk FROM public.hq_product_messages y WHERE y.brought_at IS NOT NULL AND y.client_key IN (SELECT z ->> 'key' FROM jsonb_array_elements(d -> 'messages') z) LIMIT 1;
    IF v_talk IS NULL THEN
      INSERT INTO public.hq_product_discussions(product_id, title, via, created_at, last_at)
      VALUES ((d ->> 'productId')::uuid, control_private.hq_pr_clean(d ->> 'title'), 'email', (SELECT min((z ->> 'at')::timestamptz) FROM jsonb_array_elements(d -> 'messages') z),
        (SELECT max((z ->> 'at')::timestamptz) FROM jsonb_array_elements(d -> 'messages') z)) RETURNING id INTO v_talk;
      v_talks := v_talks + 1;
    END IF;
    FOR m IN SELECT x FROM jsonb_array_elements(d -> 'messages') x LOOP
      SELECT o.user_id INTO v_who FROM public.fleet_operators o WHERE lower(o.email) = lower(m ->> 'email');
      IF EXISTS (SELECT 1 FROM public.hq_product_messages y WHERE y.brought_at IS NOT NULL AND y.client_key = m ->> 'key') THEN
        UPDATE public.hq_product_messages SET author = v_who WHERE brought_at IS NOT NULL AND client_key = m ->> 'key' AND author IS NULL AND v_who IS NOT NULL;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_given := v_given + v_n;
      ELSE
        INSERT INTO public.hq_product_messages(discussion_id, author, via, body, client_key, at, brought_at, written_by)
        VALUES (v_talk, v_who, 'email', control_private.hq_pr_clean(m ->> 'body'), m ->> 'key', (m ->> 'at')::timestamptz, now(), m ->> 'name');
        v_new := v_new + 1;
      END IF;
    END LOOP;
  END LOOP;
  PERFORM control_private.hq_dev_audit(NULL, 'app', 'hq_emails_brought', jsonb_build_object('discussions', v_talks, 'messages', v_new, 'given', v_given));
  RETURN jsonb_build_object('discussions', v_talks, 'messages', v_new, 'given', v_given);
END $$;

-- The clock: every 15 seconds, only while the owner's setting is on, this project's vault holds the address and the
-- secret, and something may be due. Off until then.
CREATE FUNCTION control_private.hq_notify_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_origin text; v_secret text;
BEGIN
  IF (SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_notify') IS DISTINCT FROM 'on' THEN RETURN; END IF;
  -- A new notice, a day-old unopened one, or the start of a minute (reminders and the morning summary).
  IF extract(second FROM clock_timestamp()) >= 15 AND NOT EXISTS (SELECT 1 FROM public.hq_notices n WHERE n.push AND n.seen_at IS NULL AND n.emailed_at IS NULL AND n.summed_at IS NULL AND n.pushed_at IS NULL AND n.tries < 5
    AND (n.claimed_at IS NULL OR n.claimed_at < now() - interval '5 minutes') AND n.at > now() - interval '3 days') THEN RETURN; END IF;
  SELECT v.decrypted_secret INTO v_origin FROM vault.decrypted_secrets v WHERE v.name = 'control_origin';
  SELECT v.decrypted_secret INTO v_secret FROM vault.decrypted_secrets v WHERE v.name = 'hq_notify_secret';
  IF nullif(v_origin, '') IS NULL OR nullif(v_secret, '') IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(url := rtrim(v_origin, '/') || '/functions/v1/hq-notify/tick', headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret), body := '{}'::jsonb);
END $$;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN PERFORM cron.schedule('hq-notify', '15 seconds', 'SELECT control_private.hq_notify_tick()'); END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'control_private' AND (p.proname LIKE 'hq\_pr\_%' OR p.proname IN ('hq_goals_entry', 'hq_goals_entry_before_products', 'hq_notify_tick')))
       OR (n.nspname = 'public' AND p.proname IN ('hq_products', 'hq_products_connector', 'hq_notify_claim', 'hq_notify_done', 'hq_notify_email_reply', 'hq_notify_secret', 'hq_products_bring_emails')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.hq_products(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_products_connector(text, text, jsonb), public.hq_notify_claim(integer),
  public.hq_notify_done(uuid, text, boolean, text[]), public.hq_notify_email_reply(text, text, text, text), public.hq_notify_secret(),
  public.hq_products_bring_emails(jsonb) TO service_role;
