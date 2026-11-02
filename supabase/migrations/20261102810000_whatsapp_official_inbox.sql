-- Official WhatsApp lines, steps 2 to 4 (docs/whatsapp/official-platform.md): the gateway's own
-- functions leave an official line alone, Meta's message templates are kept here for the inbox
-- and Settings, and conversations get tags. Each part has its own permission, seeded to the
-- roles that already assign lines (tags and templates) or send messages (tagging).
-- Additive. Nothing here sends anything; the switches in src/lib/isolation/whatsappCloud.ts
-- stay off until reviewed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the gateway leaves official lines alone
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- A gateway draft saved under an official line's name would rewrite that line.
SELECT pg_temp.fn_patch('app_private.whatsapp_save_draft(jsonb)',
  $p$    IF v_saved.pairing_enabled THEN RAISE EXCEPTION 'Pause and review an active connection before changing its identity'; END IF;$p$,
  $p$    IF v_saved.provider = 'meta_cloud' THEN RAISE EXCEPTION 'This name belongs to an official line'; END IF;
    IF v_saved.pairing_enabled THEN RAISE EXCEPTION 'Pause and review an active connection before changing its identity'; END IF;$p$);

-- Only Meta's own answer activates an official line (app_whatsapp_cloud_line_activate).
SELECT pg_temp.fn_patch('public.app_whatsapp_line_activate(text,text)',
  $p$  IF NOT FOUND OR NOT c.pairing_enabled THEN RAISE EXCEPTION 'This line is not open for pairing'; END IF;$p$,
  $p$  IF NOT FOUND OR NOT c.pairing_enabled THEN RAISE EXCEPTION 'This line is not open for pairing'; END IF;
  IF c.provider = 'meta_cloud' THEN RAISE EXCEPTION 'Meta activates an official line'; END IF;$p$);

-- People who send messages, broadcast, build flows or manage templates need to know which lines are official.
DROP POLICY IF EXISTS app_whatsapp_cloud_lines_senders_read ON public.app_whatsapp_cloud_lines;
CREATE POLICY app_whatsapp_cloud_lines_senders_read ON public.app_whatsapp_cloud_lines FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.send') OR app_private.has('sales', 'broadcasts.send') OR app_private.has('sales', 'automations.manage') OR app_private.has('sales', 'templates.manage')));

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('conversations.tag', 'sales', false, false, 'Tag WhatsApp conversations', 'وضع الوسوم على محادثات واتساب', 47),
  ('tags.manage', 'sales', false, false, 'Create, rename and delete conversation tags', 'إنشاء وسوم المحادثات وتعديلها وحذفها', 48),
  ('templates.manage', 'sales', false, false, 'Create and delete WhatsApp message templates', 'إنشاء قوالب رسائل واتساب وحذفها', 49)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions p CROSS JOIN (VALUES ('tags.manage'), ('templates.manage')) AS k(key)
 WHERE p.permission_key = 'lines.assign'
ON CONFLICT DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, 'conversations.tag', 'all' FROM public.app_workspace_role_permissions p WHERE p.permission_key = 'conversations.send'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- Meta's templates
-- A copy of each WhatsApp account's templates, refreshed from Meta by the server (the
-- account's template and status webhooks go to the app's default address, not to a company).
CREATE TABLE IF NOT EXISTS public.app_whatsapp_templates (
  template_id text PRIMARY KEY CHECK (template_id ~ '^[0-9]{1,30}$'),
  waba_id text NOT NULL CHECK (waba_id ~ '^[0-9]{5,30}$'),
  name text NOT NULL CHECK (name ~ '^[a-z0-9_]+$' AND length(name) <= 512),
  language text NOT NULL CHECK (language ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  category text NOT NULL CHECK (length(category) <= 40),
  status text NOT NULL CHECK (length(status) <= 40),
  components jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(components) = 'array'),
  quality_score text CHECK (length(quality_score) <= 40),
  rejected_reason text CHECK (length(rejected_reason) <= 400),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (waba_id, name, language)
);
ALTER TABLE public.app_whatsapp_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_templates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_templates TO authenticated;
GRANT ALL ON public.app_whatsapp_templates TO service_role;
DROP POLICY IF EXISTS app_whatsapp_templates_read ON public.app_whatsapp_templates;
CREATE POLICY app_whatsapp_templates_read ON public.app_whatsapp_templates FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.send') OR app_private.has('sales', 'templates.manage')
          OR app_private.has('sales', 'broadcasts.send') OR app_private.has('sales', 'automations.manage')));

-- ---------------------------------------------------------------- tags
CREATE TABLE IF NOT EXISTS public.app_whatsapp_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9_]{1,40}$'),
  label_ar text NOT NULL CHECK (length(btrim(label_ar)) BETWEEN 1 AND 60),
  label_en text NOT NULL CHECK (length(btrim(label_en)) BETWEEN 1 AND 60),
  color text NOT NULL DEFAULT '#8a6a4f' CHECK (color ~ '^#[0-9a-f]{6}$'),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_tags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_tags FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_tags TO authenticated;
GRANT ALL ON public.app_whatsapp_tags TO service_role;
DROP POLICY IF EXISTS app_whatsapp_tags_read ON public.app_whatsapp_tags;
CREATE POLICY app_whatsapp_tags_read ON public.app_whatsapp_tags FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.view') OR app_private.has('sales', 'tags.manage')
          OR app_private.has('sales', 'automations.manage') OR app_private.has('sales', 'broadcasts.view')));

-- A tag on a conversation. Reading and writing one goes through the conversation's own row
-- security: a person sees and tags only conversations they can open, so a tag never shows
-- the phone number of a customer they can't see. Flows tag through the service role.
CREATE TABLE IF NOT EXISTS public.app_whatsapp_chat_tags (
  chat_record_id uuid NOT NULL,
  tag_id uuid NOT NULL REFERENCES public.app_whatsapp_tags(id) ON DELETE CASCADE,
  chat_wid text NOT NULL CHECK (length(chat_wid) BETWEEN 3 AND 120),
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  added_by_flow uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_record_id, tag_id)
);
CREATE INDEX IF NOT EXISTS app_whatsapp_chat_tags_tag ON public.app_whatsapp_chat_tags(tag_id);
CREATE INDEX IF NOT EXISTS app_whatsapp_chat_tags_wid ON public.app_whatsapp_chat_tags(chat_wid);
ALTER TABLE public.app_whatsapp_chat_tags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_chat_tags FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.app_whatsapp_chat_tags TO authenticated;
GRANT ALL ON public.app_whatsapp_chat_tags TO service_role;
DROP POLICY IF EXISTS app_whatsapp_chat_tags_read ON public.app_whatsapp_chat_tags;
CREATE POLICY app_whatsapp_chat_tags_read ON public.app_whatsapp_chat_tags FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.view')) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));
DROP POLICY IF EXISTS app_whatsapp_chat_tags_add ON public.app_whatsapp_chat_tags;
CREATE POLICY app_whatsapp_chat_tags_add ON public.app_whatsapp_chat_tags FOR INSERT TO authenticated
  WITH CHECK ((SELECT app_private.has('sales', 'conversations.tag')) AND added_by_flow IS NULL
    AND added_by IS NOT DISTINCT FROM (SELECT app_private.app_user_id())
    AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id AND r.data->>'wid' = chat_wid));
DROP POLICY IF EXISTS app_whatsapp_chat_tags_remove ON public.app_whatsapp_chat_tags;
CREATE POLICY app_whatsapp_chat_tags_remove ON public.app_whatsapp_chat_tags FOR DELETE TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.tag')) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));

-- Adds or edits a tag. The key is what flows and filters name, so it never changes.
CREATE OR REPLACE FUNCTION public.app_whatsapp_tag_save(p_tag jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_whatsapp_tags; v_id uuid;
BEGIN
  IF NOT app_private.has('sales', 'tags.manage') THEN RAISE EXCEPTION 'Tag management permission required' USING ERRCODE = '42501'; END IF;
  IF p_tag IS NULL OR jsonb_typeof(p_tag) <> 'object' THEN RAISE EXCEPTION 'A tag is required'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_tag) k WHERE k NOT IN ('id', 'key', 'label_ar', 'label_en', 'color', 'version'))
    THEN RAISE EXCEPTION 'Only tag settings may be saved'; END IF;
  v_id := nullif(p_tag->>'id', '')::uuid;
  IF v_id IS NULL THEN
    INSERT INTO public.app_whatsapp_tags(key, label_ar, label_en, color, created_by)
    VALUES (p_tag->>'key', btrim(p_tag->>'label_ar'), btrim(p_tag->>'label_en'), coalesce(lower(p_tag->>'color'), '#8a6a4f'), app_private.app_user_id())
    RETURNING * INTO t;
  ELSE
    UPDATE public.app_whatsapp_tags
       SET label_ar = btrim(p_tag->>'label_ar'), label_en = btrim(p_tag->>'label_en'), color = coalesce(lower(p_tag->>'color'), color),
           version = version + 1, updated_at = now()
     WHERE id = v_id AND version = coalesce((p_tag->>'version')::integer, 0)
    RETURNING * INTO t;
    IF NOT FOUND THEN RAISE EXCEPTION 'version_mismatch'; END IF;
  END IF;
  RETURN to_jsonb(t);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Another tag already uses this key';
END $$;

-- Deleting a tag takes it off every conversation; a flow step that named it then does nothing.
CREATE OR REPLACE FUNCTION public.app_whatsapp_tag_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('sales', 'tags.manage') THEN RAISE EXCEPTION 'Tag management permission required' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.app_whatsapp_tags WHERE id = p_id;
END $$;

-- Puts a tag on a conversation or takes it off, as the caller: the policies above decide.
CREATE OR REPLACE FUNCTION public.app_whatsapp_chat_tag_set(p_chat uuid, p_tag uuid, p_on boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_wid text;
BEGIN
  IF NOT app_private.has('sales', 'conversations.tag') THEN RAISE EXCEPTION 'Tagging permission required' USING ERRCODE = '42501'; END IF;
  SELECT r.data->>'wid' INTO v_wid FROM public.records r WHERE r.id = p_chat;
  IF v_wid IS NULL THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  IF p_on THEN
    INSERT INTO public.app_whatsapp_chat_tags(chat_record_id, tag_id, chat_wid, added_by)
    VALUES (p_chat, p_tag, v_wid, app_private.app_user_id())
    ON CONFLICT (chat_record_id, tag_id) DO NOTHING;
  ELSE
    DELETE FROM public.app_whatsapp_chat_tags WHERE chat_record_id = p_chat AND tag_id = p_tag;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(t.tag_id ORDER BY t.added_at) FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = p_chat), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_tag_save(jsonb), public.app_whatsapp_tag_delete(uuid), public.app_whatsapp_chat_tag_set(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_tag_save(jsonb), public.app_whatsapp_tag_delete(uuid), public.app_whatsapp_chat_tag_set(uuid, uuid, boolean) TO authenticated;

DO $$ BEGIN
  IF to_regclass('public.app_whatsapp_templates') IS NULL OR to_regclass('public.app_whatsapp_chat_tags') IS NULL THEN RAISE EXCEPTION 'official inbox tables missing'; END IF;
  IF to_regprocedure('app_private.whatsapp_save_draft(jsonb)') IS NOT NULL
     AND position('official line' IN pg_get_functiondef('app_private.whatsapp_save_draft(jsonb)'::regprocedure)) = 0
    THEN RAISE EXCEPTION 'gateway draft guard missing'; END IF;
END $$;

COMMIT;
