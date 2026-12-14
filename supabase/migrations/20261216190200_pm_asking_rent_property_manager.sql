-- Property managers may set a unit's asking rent (owner decision, 14 Dec 2026: "yes"; RV-ASK-1). Seeds the existing key
-- pm.properties.asking_rent_manage (20261208610000) to each property workspace's default «مدير أملاك» role (key
-- property_manager), scope 'all' as the key is not scoped. Only that role changes; a row the company already has for it
-- (including one an owner set) is left as it is. The screens already read the key (can.asking_rent on the unit page and
-- building set-up). New file only, no data, replayable on a blank database (it seeds nothing where no property workspace
-- exists yet).
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'pm.properties.asking_rent_manage', 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE r.key = 'property_manager'
   AND EXISTS (SELECT 1 FROM public.app_permission_catalog c WHERE c.key = 'pm.properties.asking_rent_manage')
ON CONFLICT (role_id, permission_key) DO NOTHING;

COMMIT;
