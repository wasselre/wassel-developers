-- A workspace kind is one catalogue row (owner rule, Phase 3 of the product plan).
-- Until now a new kind took a migration plus five files: two CHECK constraints, two
-- array_position lists, the TypeScript union, the icon map and the server's Need type.
-- app_workspace_kinds is now the only list. Inserting a row with is_workspace = true
-- creates the workspace, a manager role holding the workspace administration keys and a
-- default role; Settings, the access payload and the permission catalog follow by themselves.
-- 'system' and 'any' stay catalogue groups of permissions, not workspaces.
-- Backward compatible: the existing kinds, their order and their workspaces do not change.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_workspace_kinds (
  kind text PRIMARY KEY CHECK (kind ~ '^[a-z][a-z_]{1,40}$'),
  is_workspace boolean NOT NULL DEFAULT true,
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 80),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 80),
  -- A lucide icon name; the browser falls back to a plain grid for one it does not know.
  icon text NOT NULL DEFAULT 'layout-grid',
  sort int NOT NULL DEFAULT 100
);
INSERT INTO public.app_workspace_kinds(kind, is_workspace, name_en, name_ar, icon, sort) VALUES
  ('marketing', true, 'Marketing', 'التسويق', 'megaphone', 10),
  ('sales', true, 'Sales', 'المبيعات', 'handshake', 20),
  ('inventory', true, 'Projects & Inventory', 'المشاريع والمخزون', 'building-2', 30),
  ('technical', true, 'Technical', 'التقنية', 'cpu', 40),
  ('system', false, 'System', 'النظام', 'shield', 900),
  ('any', false, 'Every workspace', 'كل مساحة عمل', 'layout-grid', 901);

-- The CHECK lists become foreign keys, so the catalogue is what the database accepts.
ALTER TABLE public.app_permission_catalog DROP CONSTRAINT app_permission_catalog_workspace_kind_check;
ALTER TABLE public.app_permission_catalog ADD CONSTRAINT app_permission_catalog_workspace_kind_fkey
  FOREIGN KEY (workspace_kind) REFERENCES public.app_workspace_kinds(kind);
ALTER TABLE public.app_workspaces DROP CONSTRAINT app_workspaces_kind_check;
ALTER TABLE public.app_workspaces ADD CONSTRAINT app_workspaces_kind_fkey
  FOREIGN KEY (kind) REFERENCES public.app_workspace_kinds(kind);

-- Roles carry their own order instead of a list of role keys in app_access_workspace.
ALTER TABLE public.app_workspace_roles ADD COLUMN sort int NOT NULL DEFAULT 100;
UPDATE public.app_workspace_roles SET sort = 10 * coalesce(array_position(
  ARRAY['manager','admin','content_writer','designer','agent','editor','external_viewer','viewer'], key), 99);

ALTER TABLE public.app_workspace_kinds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_workspace_kinds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_workspace_kinds TO authenticated;
GRANT ALL ON public.app_workspace_kinds TO service_role;
CREATE POLICY app_account_boundary ON public.app_workspace_kinds AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
CREATE POLICY app_access_read ON public.app_workspace_kinds FOR SELECT TO authenticated USING (true);

-- One row is enough: the workspace, its manager and its default role exist from then on.
CREATE FUNCTION app_private.workspace_kind_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid; manager uuid; member uuid;
BEGIN
  IF NOT NEW.is_workspace OR EXISTS (SELECT 1 FROM public.app_workspaces WHERE kind = NEW.kind) THEN RETURN NULL; END IF;
  INSERT INTO public.app_workspaces(kind, name_en, name_ar) VALUES (NEW.kind, NEW.name_en, NEW.name_ar) RETURNING id INTO ws;
  INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
  VALUES (ws, 'manager', 'Manager', 'مدير', 'Runs the workspace', 10) RETURNING id INTO manager;
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT manager, c.key, 'all' FROM public.app_permission_catalog c WHERE c.workspace_kind IN ('any', NEW.kind);
  INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
  VALUES (ws, 'member', 'Member', 'عضو', 'The role everyone starts with', 1000) RETURNING id INTO member;
  UPDATE public.app_workspaces SET default_role_id = member WHERE id = ws;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.workspace_kind_created() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER app_workspace_kind_created AFTER INSERT ON public.app_workspace_kinds
  FOR EACH ROW EXECUTE FUNCTION app_private.workspace_kind_created();

-- ---------------------------------------------------------------- the lists in SQL
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('public.app_access_me()',
  'ORDER BY array_position(ARRAY[''marketing'',''sales'',''inventory'',''technical''], w.kind)',
  'ORDER BY (SELECT k.sort FROM public.app_workspace_kinds k WHERE k.kind = w.kind)');
SELECT pg_temp.fn_patch('public.app_access_workspace(uuid)',
  'ORDER BY r.created_at, coalesce(array_position(ARRAY[''manager'',''admin'',''content_writer'',''designer'',''agent'',''editor'',''external_viewer'',''viewer''], r.key), 99), r.name_en',
  'ORDER BY r.created_at, r.sort, r.name_en');

NOTIFY pgrst, 'reload schema';
COMMIT;
