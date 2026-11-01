-- A new company starts with sensible roles in every workspace (Phase 3 of the product plan).
-- Replaying the chain on a blank database left Marketing, Sales and Technical with roles but no
-- default role, so a new person held nothing there, and the roles held none of the permissions
-- added after they were seeded.
--
-- Every workspace now has a default role. Marketing, Sales and Technical get a new «عضو / Member»
-- role that can see only the person's own work (Technical: nothing); Projects & Inventory keeps its
-- External viewer. Role names are generic: nothing here belongs to one company.
--
-- A default role reaches every active person, so it is set only in a company with nobody in it
-- but system owners, who already pass every check. For the same reason the new-company permissions
-- below go only to such a company. An existing company keeps exactly what it had; its owner can
-- choose a default role in each workspace's General settings.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $roles$
DECLARE w public.app_workspaces; member uuid; keys jsonb; item record;
  new_company boolean := NOT EXISTS (SELECT 1 FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id));
BEGIN
  IF NOT new_company THEN RETURN; END IF;

  -- A manager or administrator holds everything in their workspace, new keys included.
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces wk ON wk.id = r.workspace_id
  JOIN public.app_permission_catalog c ON c.workspace_kind IN ('any', wk.kind)
  WHERE r.key IN ('manager', 'admin')
  ON CONFLICT DO NOTHING;

  -- The working roles of a new company, with the everyday keys added since they were seeded.
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT r.id, v.k, v.scope
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces wk ON wk.id = r.workspace_id
  JOIN (VALUES
    ('sales', 'agent', 'contacts.view', 'own'), ('sales', 'agent', 'contacts.edit', 'own'), ('sales', 'agent', 'chat_templates.view', 'all'),
    ('sales', 'customer_service', 'contacts.view', 'all'), ('sales', 'customer_service', 'contacts.edit', 'all'), ('sales', 'customer_service', 'chat_templates.view', 'all'),
    ('inventory', 'editor', 'developers.view', 'all'), ('inventory', 'editor', 'developers.edit', 'all'), ('inventory', 'external_viewer', 'developers.view', 'all')
  ) v(kind, role_key, k, scope) ON v.kind = wk.kind AND v.role_key = r.key
  ON CONFLICT DO NOTHING;

  FOR w IN SELECT * FROM public.app_workspaces WHERE default_role_id IS NULL LOOP
    INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    VALUES (w.id, 'member', 'Member', 'عضو', 'The role everyone starts with', 1000)
    ON CONFLICT (workspace_id, key) DO UPDATE SET name_en = excluded.name_en RETURNING id INTO member;
    keys := CASE w.kind
      WHEN 'marketing' THEN '{"content.view":"own"}'::jsonb
      WHEN 'sales' THEN '{"clients.view":"own","followups.view":"own","deals.view":"own","conversations.view":"own","chat_templates.view":"all"}'::jsonb
      ELSE '{}'::jsonb END;
    FOR item IN SELECT * FROM jsonb_each_text(keys) LOOP
      INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope) VALUES (member, item.key, item.value) ON CONFLICT DO NOTHING;
    END LOOP;
    UPDATE public.app_workspaces SET default_role_id = member, updated_at = now() WHERE id = w.id;
  END LOOP;
END $roles$;

-- A chain that replays must never end without them.
DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_workspaces w WHERE NOT EXISTS (SELECT 1 FROM public.app_workspace_roles r WHERE r.workspace_id = w.id)) THEN
    RAISE EXCEPTION 'A workspace has no roles';
  END IF;
END $check$;

NOTIFY pgrst, 'reload schema';
COMMIT;
