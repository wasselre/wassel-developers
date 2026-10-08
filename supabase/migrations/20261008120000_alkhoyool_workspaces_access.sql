-- Workspaces & access (phase 1 foundation).
-- One access layer: users join workspaces as members, each workspace defines
-- its own roles, and roles hold permissions from a code-owned catalog. Scoped
-- permissions carry a visibility level (own / team / all) chosen in settings.
-- Every check goes through alkhoyool_private.can_in()/can(); system owners
-- always pass. Configuration tables are written only through the
-- alk_access_save RPC, which enforces the "grant only what you hold" rule and
-- writes an audit row. See docs/workspaces-access.md.
BEGIN;

-- ---------------------------------------------------------------- catalog
CREATE TABLE public.alk_permission_catalog (
  key text PRIMARY KEY CHECK (key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  workspace_kind text NOT NULL CHECK (workspace_kind IN ('system','any','marketing','sales','inventory','technical')),
  scoped boolean NOT NULL DEFAULT false,
  external boolean NOT NULL DEFAULT false,
  label_en text NOT NULL,
  label_ar text NOT NULL,
  sort int NOT NULL DEFAULT 0
);

INSERT INTO public.alk_permission_catalog(key,workspace_kind,scoped,external,label_en,label_ar,sort) VALUES
 ('system.owner','system',false,false,'System owner (everything)','مالك النظام (كل الصلاحيات)',1),
 ('users.invite','system',false,false,'Invite people','دعوة الأشخاص',2),
 ('users.manage','system',false,false,'Deactivate or remove people','إيقاف أو إزالة الأشخاص',3),
 ('workspaces.manage','system',false,false,'Create and configure workspaces','إنشاء مساحات العمل وإعدادها',4),
 ('workspace.members.manage','any',false,false,'Add or remove members, assign roles','إضافة الأعضاء وإزالتهم وتعيين الأدوار',10),
 ('workspace.roles.manage','any',false,false,'Create roles, set permissions and visibility','إنشاء الأدوار وتحديد الصلاحيات والرؤية',11),
 ('workspace.teams.manage','any',false,false,'Create teams and set team leaders','إنشاء الفرق وتحديد قادتها',12),
 ('workspace.settings.manage','any',false,false,'Task types, workflows, default role','أنواع المهام ومسارات العمل والدور الافتراضي',13),
 ('workspace.capacity.manage','any',false,false,'Capacities, leaves, holidays','الطاقة اليومية والإجازات والعطل',14),
 ('workspace.reports.view','any',false,false,'Dashboards and overviews','لوحات المتابعة والملخصات',15),
 ('content.view','marketing',true,false,'See content and the calendar','عرض المحتوى والتقويم',20),
 ('content.plan','marketing',false,false,'Create content and batches, posting dates, placements','إنشاء المحتوى والدفعات ومواعيد النشر والمواضع',21),
 ('content.assign','marketing',false,false,'Assign and reassign tasks','تعيين المهام وإعادة تعيينها',22),
 ('content.override','marketing',false,false,'Skip a step, approve on someone''s behalf, reopen approved content','تجاوز خطوة أو الاعتماد نيابة عن غيرك أو إعادة فتح محتوى معتمد',23),
 ('content.delete','marketing',false,false,'Delete content','حذف المحتوى',24),
 ('assets.library','marketing',false,false,'Browse all files','تصفح جميع الملفات',25),
 ('publishing.schedule','marketing',false,true,'Schedule and cancel organic posts','جدولة المنشورات العضوية وإلغاؤها',26),
 ('campaigns.view','marketing',false,false,'See campaigns and ad sets','عرض الحملات والمجموعات الإعلانية',27),
 ('campaigns.manage','marketing',false,false,'Build campaigns, ad sets and presets in the app','بناء الحملات والمجموعات والقوالب داخل النظام',28),
 ('campaigns.push','marketing',false,true,'Create the campaign on Meta (paused)','إنشاء الحملة على ميتا (متوقفة)',29),
 ('performance.view','marketing',false,false,'Results and analytics','النتائج والتحليلات',30),
 ('clients.view','sales',true,false,'See clients','عرض العملاء',40),
 ('clients.edit','sales',true,false,'Edit client details','تعديل بيانات العملاء',41),
 ('clients.reassign','sales',false,false,'Change a client''s owner','تغيير مسؤول العميل',42),
 ('followups.view','sales',true,false,'See follow-up tasks','عرض مهام المتابعة',43),
 ('followups.assign','sales',false,false,'Assign tasks, retry unassigned ones','تعيين المهام وإعادة توزيع غير المعينة',44),
 ('conversations.view','sales',true,false,'See WhatsApp and calls','عرض محادثات واتساب والمكالمات',45),
 ('conversations.send','sales',false,true,'Reply on WhatsApp','الرد على واتساب',46),
 ('calls.recordings','sales',false,false,'Listen to call recordings','الاستماع لتسجيلات المكالمات',47),
 ('reservations.manage','sales',false,false,'Reservation documents and entry controls','مستندات الحجز وضوابط الإدخال',48),
 ('projects.view','inventory',false,false,'See projects, units and availability','عرض المشاريع والوحدات والتوفر',60),
 ('projects.edit','inventory',false,false,'Create and edit projects and units','إنشاء المشاريع والوحدات وتعديلها',61),
 ('prices.edit','inventory',false,false,'Prices and payment plans','الأسعار وخطط الدفع',62),
 ('inventory.import','inventory',false,false,'Bulk updates and update operations','التحديثات الجماعية وعمليات التحديث',63),
 ('market.view','inventory',false,false,'Market registry and customer demand','سجل السوق وطلب العملاء',64),
 ('inventory.raw_data','inventory',false,false,'Raw data administration','إدارة البيانات الخام',65),
 ('connections.view','technical',false,false,'See connection status','عرض حالة الربط',80),
 ('connections.manage','technical',false,true,'Connect, disconnect and rotate credentials','الربط وفك الربط وتجديد بيانات الاعتماد',81),
 ('ai.manage','technical',false,false,'AI models and settings','نماذج الذكاء الاصطناعي وإعداداتها',82),
 ('jobs.view','technical',false,false,'Sync, publishing and webhook logs','سجلات المزامنة والنشر والويب هوك',83),
 ('jobs.retry','technical',false,true,'Retry failed external jobs','إعادة محاولة المهام الخارجية الفاشلة',84);

-- ---------------------------------------------------------------- owners
CREATE TABLE public.alk_system_owners (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
-- The approved administrator profile becomes the first system owner.
INSERT INTO public.alk_system_owners(user_id)
SELECT id FROM public.users WHERE profile_id='ed8349bc-e083-46cb-9bcb-34727fb7fb78'::uuid
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- workspaces
CREATE TABLE public.alk_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('marketing','sales','inventory','technical')),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  default_role_id uuid,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Decision: one workspace per kind for now. Business tables still carry
-- workspace_id so this index can be dropped to allow a split later.
CREATE UNIQUE INDEX alk_workspaces_one_per_kind ON public.alk_workspaces(kind);

CREATE TABLE public.alk_workspace_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  key text,
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 80),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 80),
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, key)
);
ALTER TABLE public.alk_workspaces ADD CONSTRAINT alk_workspaces_default_role_fk
  FOREIGN KEY (default_role_id) REFERENCES public.alk_workspace_roles(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.alk_workspace_role_permissions (
  role_id uuid NOT NULL REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  permission_key text NOT NULL REFERENCES public.alk_permission_catalog(key),
  scope text NOT NULL DEFAULT 'all' CHECK (scope IN ('own','team','all')),
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE public.alk_workspace_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 80),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 80),
  leader_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.alk_workspace_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','removed')),
  team_id uuid REFERENCES public.alk_workspace_teams(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id)
);
CREATE INDEX alk_workspace_members_user ON public.alk_workspace_members(user_id);

CREATE TABLE public.alk_workspace_member_roles (
  member_id uuid NOT NULL REFERENCES public.alk_workspace_members(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  PRIMARY KEY (member_id, role_id)
);
CREATE INDEX alk_workspace_member_roles_role ON public.alk_workspace_member_roles(role_id);

-- ---------------------------------------------------------------- task types, workflows, capacity
CREATE TABLE public.alk_task_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[a-z0-9_]{1,60}$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('work','approval')),
  duration_value numeric NOT NULL DEFAULT 1 CHECK (duration_value > 0 AND duration_value <= 60),
  duration_unit text NOT NULL DEFAULT 'days' CHECK (duration_unit IN ('hours','days')),
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, key)
);
CREATE TABLE public.alk_task_type_roles (
  task_type_id uuid NOT NULL REFERENCES public.alk_task_types(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  PRIMARY KEY (task_type_id, role_id)
);
CREATE TABLE public.alk_workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[a-z0-9_]{1,60}$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  applies_to text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, key)
);
CREATE UNIQUE INDEX alk_workflows_one_default ON public.alk_workflows(workspace_id) WHERE is_default;
CREATE TABLE public.alk_workflow_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL REFERENCES public.alk_workflows(id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position BETWEEN 1 AND 30),
  task_type_id uuid NOT NULL REFERENCES public.alk_task_types(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT true,
  duration_value numeric CHECK (duration_value IS NULL OR (duration_value > 0 AND duration_value <= 60)),
  duration_unit text CHECK (duration_unit IS NULL OR duration_unit IN ('hours','days')),
  responsible_role_id uuid REFERENCES public.alk_workspace_roles(id) ON DELETE SET NULL,
  assignment text NOT NULL DEFAULT 'automatic' CHECK (assignment IN ('automatic','specific','pool')),
  specific_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  return_to_position int,
  UNIQUE (workflow_id, position)
);
CREATE TABLE public.alk_capacity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  role_id uuid REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  task_type_id uuid REFERENCES public.alk_task_types(id) ON DELETE CASCADE,
  per_day int NOT NULL CHECK (per_day BETWEEN 0 AND 1000),
  CHECK ((role_id IS NULL) <> (user_id IS NULL))
);
CREATE UNIQUE INDEX alk_capacity_role_unique ON public.alk_capacity(workspace_id, role_id, coalesce(task_type_id,'00000000-0000-0000-0000-000000000000'::uuid)) WHERE role_id IS NOT NULL;
CREATE UNIQUE INDEX alk_capacity_user_unique ON public.alk_capacity(workspace_id, user_id, coalesce(task_type_id,'00000000-0000-0000-0000-000000000000'::uuid)) WHERE user_id IS NOT NULL;

CREATE TABLE public.alk_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  workspace_id uuid REFERENCES public.alk_workspaces(id) ON DELETE SET NULL,
  action text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX alk_access_audit_workspace ON public.alk_access_audit(workspace_id, at DESC);

-- ---------------------------------------------------------------- core checks
CREATE FUNCTION alkhoyool_private.app_user_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active LIMIT 1 $$;

CREATE FUNCTION alkhoyool_private.is_system_owner() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id
  WHERE u.auth_uid = auth.uid() AND u.is_active) $$;

-- Every existing policy that asks for the foundation administrator now also
-- accepts system owners. The approved profile remains accepted until phase 5.
CREATE OR REPLACE FUNCTION alkhoyool_private.is_foundation_administrator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, public, pg_temp
AS $fn$
  SELECT alkhoyool_private.is_system_owner() OR EXISTS (SELECT 1 FROM public.users u WHERE u.auth_uid = auth.uid()
    AND u.is_active AND u.profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78'::uuid);
$fn$;

CREATE FUNCTION alkhoyool_private.scope_rank(p text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p WHEN 'all' THEN 3 WHEN 'team' THEN 2 WHEN 'own' THEN 1 ELSE 0 END $$;

CREATE FUNCTION alkhoyool_private.workspace_of_kind(p_kind text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT id FROM public.alk_workspaces WHERE kind = p_kind ORDER BY created_at LIMIT 1 $$;

-- Roles a user holds in a workspace: explicit roles of an active membership,
-- plus the workspace's default role for every active person who has not been
-- removed from it. The default role is virtual so new people never need a
-- background sync to receive it.
CREATE FUNCTION alkhoyool_private.user_role_ids(p_workspace uuid, p_user uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT mr.role_id FROM public.alk_workspace_members m
    JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
    JOIN public.users u ON u.id = m.user_id AND u.is_active
   WHERE m.workspace_id = p_workspace AND m.user_id = p_user AND m.status = 'active'
  UNION
  SELECT w.default_role_id FROM public.alk_workspaces w JOIN public.users u ON u.id = p_user AND u.is_active
   WHERE w.id = p_workspace AND w.default_role_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = p_user AND m.status <> 'active')
$$;

CREATE FUNCTION alkhoyool_private.user_scope(p_workspace uuid, p_user uuid, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id WHERE o.user_id = p_user AND u.is_active) THEN 'all'
    ELSE coalesce((SELECT rp.scope FROM public.alk_workspace_role_permissions rp
       WHERE rp.permission_key = p_key AND rp.role_id IN (SELECT alkhoyool_private.user_role_ids(p_workspace, p_user))
       ORDER BY alkhoyool_private.scope_rank(rp.scope) DESC LIMIT 1), 'none')
  END
$$;

-- The one access check: none / own / team / all.
CREATE FUNCTION alkhoyool_private.can_in(p_workspace uuid, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE WHEN alkhoyool_private.is_system_owner() THEN 'all'
  ELSE coalesce(alkhoyool_private.user_scope(p_workspace, alkhoyool_private.app_user_id(), p_key), 'none') END $$;

CREATE FUNCTION alkhoyool_private.can(p_kind text, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.can_in(alkhoyool_private.workspace_of_kind(p_kind), p_key) $$;

CREATE FUNCTION alkhoyool_private.has(p_kind text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.can(p_kind, p_key) <> 'none' $$;

-- Users visible under "team" scope: everyone in the caller's team and in any
-- team the caller leads, including the caller.
CREATE FUNCTION alkhoyool_private.team_user_ids(p_workspace uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH me AS (SELECT alkhoyool_private.app_user_id() AS id),
  teams AS (
    SELECT m.team_id AS id FROM public.alk_workspace_members m, me WHERE m.workspace_id = p_workspace AND m.user_id = me.id AND m.status = 'active' AND m.team_id IS NOT NULL
    UNION SELECT t.id FROM public.alk_workspace_teams t, me WHERE t.workspace_id = p_workspace AND t.leader_user_id = me.id
  )
  SELECT m.user_id FROM public.alk_workspace_members m WHERE m.workspace_id = p_workspace AND m.status = 'active' AND m.team_id IN (SELECT id FROM teams)
  UNION SELECT id FROM me WHERE id IS NOT NULL
$$;

-- Does the caller see a row owned by / assigned to p_owner under p_key?
CREATE FUNCTION alkhoyool_private.sees(p_kind text, p_key text, p_owner uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s text := alkhoyool_private.can(p_kind, p_key); ws uuid;
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' OR p_owner IS NULL THEN RETURN false; END IF;
  IF p_owner = alkhoyool_private.app_user_id() THEN RETURN true; END IF;
  IF s = 'team' THEN
    ws := alkhoyool_private.workspace_of_kind(p_kind);
    RETURN p_owner IN (SELECT alkhoyool_private.team_user_ids(ws));
  END IF;
  RETURN false;
END $$;

-- "Grant only what you hold": owners may grant anything; others only up to
-- their own visibility for each permission.
CREATE FUNCTION alkhoyool_private.can_grant(p_workspace uuid, p_key text, p_scope text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.is_system_owner()
  OR alkhoyool_private.scope_rank(alkhoyool_private.can_in(p_workspace, p_key)) >= alkhoyool_private.scope_rank(p_scope) $$;

CREATE FUNCTION alkhoyool_private.can_grant_role(p_workspace uuid, p_role uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT NOT EXISTS (SELECT 1 FROM public.alk_workspace_role_permissions rp
  WHERE rp.role_id = p_role AND NOT alkhoyool_private.can_grant(p_workspace, rp.permission_key, rp.scope)) $$;

CREATE FUNCTION alkhoyool_private.is_workspace_participant(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.is_system_owner()
  OR EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(p_workspace, alkhoyool_private.app_user_id())) $$;

CREATE FUNCTION alkhoyool_private.can_configure(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.is_system_owner() OR EXISTS (
  SELECT 1 FROM unnest(ARRAY['workspace.members.manage','workspace.roles.manage','workspace.teams.manage','workspace.settings.manage','workspace.capacity.manage']) k
  WHERE alkhoyool_private.can_in(p_workspace, k) <> 'none') $$;

REVOKE ALL ON FUNCTION alkhoyool_private.app_user_id(), alkhoyool_private.is_system_owner(),
  alkhoyool_private.scope_rank(text), alkhoyool_private.workspace_of_kind(text),
  alkhoyool_private.user_role_ids(uuid,uuid), alkhoyool_private.user_scope(uuid,uuid,text),
  alkhoyool_private.can_in(uuid,text), alkhoyool_private.can(text,text), alkhoyool_private.has(text,text),
  alkhoyool_private.team_user_ids(uuid), alkhoyool_private.sees(text,text,uuid),
  alkhoyool_private.can_grant(uuid,text,text), alkhoyool_private.can_grant_role(uuid,uuid),
  alkhoyool_private.is_workspace_participant(uuid), alkhoyool_private.can_configure(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.app_user_id(), alkhoyool_private.is_system_owner(),
  alkhoyool_private.scope_rank(text), alkhoyool_private.workspace_of_kind(text),
  alkhoyool_private.user_role_ids(uuid,uuid), alkhoyool_private.user_scope(uuid,uuid,text),
  alkhoyool_private.can_in(uuid,text), alkhoyool_private.can(text,text), alkhoyool_private.has(text,text),
  alkhoyool_private.team_user_ids(uuid), alkhoyool_private.sees(text,text,uuid),
  alkhoyool_private.can_grant(uuid,text,text), alkhoyool_private.can_grant_role(uuid,uuid),
  alkhoyool_private.is_workspace_participant(uuid), alkhoyool_private.can_configure(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------- row security
DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_permission_catalog','alk_system_owners','alk_workspaces','alk_workspace_roles',
    'alk_workspace_role_permissions','alk_workspace_teams','alk_workspace_members','alk_workspace_member_roles',
    'alk_task_types','alk_task_type_roles','alk_workflows','alk_workflow_steps','alk_capacity','alk_access_audit']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;
-- Reference configuration is readable by every active person; writes only
-- happen through alk_access_save.
CREATE POLICY alk_access_read ON public.alk_permission_catalog FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_workspaces FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_workspace_roles FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_workspace_role_permissions FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_task_types FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_task_type_roles FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_workflows FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_workflow_steps FOR SELECT TO authenticated USING (true);
-- People-related rows: participants of the workspace and owners.
CREATE POLICY alk_access_read ON public.alk_workspace_teams FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_workspace_participant(workspace_id)));
CREATE POLICY alk_access_read ON public.alk_workspace_members FOR SELECT TO authenticated USING (user_id = (SELECT alkhoyool_private.app_user_id()) OR (SELECT alkhoyool_private.is_workspace_participant(workspace_id)));
CREATE POLICY alk_access_read ON public.alk_workspace_member_roles FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.id = member_id AND (m.user_id = (SELECT alkhoyool_private.app_user_id()) OR alkhoyool_private.is_workspace_participant(m.workspace_id))));
CREATE POLICY alk_access_read ON public.alk_capacity FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_workspace_participant(workspace_id)));
CREATE POLICY alk_access_read ON public.alk_system_owners FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_access_audit FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.can_configure(workspace_id)));

-- ---------------------------------------------------------------- RPCs
CREATE FUNCTION public.alk_can(p_kind text, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.can(p_kind, p_key) $$;

-- Everything the browser needs to gate screens for the signed-in person.
CREATE FUNCTION public.alk_access_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.app_user_id(); owner boolean := alkhoyool_private.is_system_owner();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'user_id', me,
    'is_owner', owner,
    'workspaces', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', w.id, 'kind', w.kind, 'name_en', w.name_en, 'name_ar', w.name_ar,
        'member', owner OR EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(w.id, me)),
        'can_configure', alkhoyool_private.can_configure(w.id),
        'permissions', coalesce((
          SELECT jsonb_object_agg(c.key, alkhoyool_private.user_scope(w.id, me, c.key))
            FROM public.alk_permission_catalog c
           WHERE c.workspace_kind IN ('any', w.kind) AND alkhoyool_private.user_scope(w.id, me, c.key) <> 'none'), '{}'::jsonb)
      ) ORDER BY array_position(ARRAY['marketing','sales','inventory','technical'], w.kind)) FROM public.alk_workspaces w), '[]'::jsonb)
  );
END $$;

-- Full configuration of one workspace for its settings screen.
CREATE FUNCTION public.alk_access_workspace(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; manage_members boolean;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.can_configure(w.id) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  manage_members := alkhoyool_private.can_in(w.id, 'workspace.members.manage') <> 'none';
  RETURN jsonb_build_object(
    'workspace', to_jsonb(w),
    'my_permissions', coalesce((SELECT jsonb_object_agg(c.key, alkhoyool_private.can_in(w.id, c.key)) FROM public.alk_permission_catalog c WHERE c.workspace_kind IN ('any', w.kind)), '{}'::jsonb),
    'is_owner', alkhoyool_private.is_system_owner(),
    'catalog', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.sort) FROM public.alk_permission_catalog c WHERE c.workspace_kind IN ('any', w.kind)), '[]'::jsonb),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'key', r.key, 'name_en', r.name_en, 'name_ar', r.name_ar, 'description', r.description,
        'permissions', coalesce((SELECT jsonb_agg(jsonb_build_object('key', rp.permission_key, 'scope', rp.scope)) FROM public.alk_workspace_role_permissions rp WHERE rp.role_id = r.id), '[]'::jsonb),
        'member_count', (SELECT count(*) FROM public.alk_workspace_member_roles mr JOIN public.alk_workspace_members m ON m.id = mr.member_id WHERE mr.role_id = r.id AND m.status = 'active'))
      ORDER BY r.created_at, coalesce(array_position(ARRAY['manager','admin','content_writer','designer','agent','editor','external_viewer','viewer'], r.key), 99), r.name_en) FROM public.alk_workspace_roles r WHERE r.workspace_id = w.id), '[]'::jsonb),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'user_id', m.user_id, 'status', m.status, 'team_id', m.team_id,
        'name_en', u.name_en, 'name_ar', u.name_ar, 'email', u.email, 'is_active', u.is_active,
        'role_ids', coalesce((SELECT jsonb_agg(mr.role_id) FROM public.alk_workspace_member_roles mr WHERE mr.member_id = m.id), '[]'::jsonb))
      ORDER BY u.name_en) FROM public.alk_workspace_members m JOIN public.users u ON u.id = m.user_id WHERE m.workspace_id = w.id), '[]'::jsonb),
    'teams', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.name_en) FROM public.alk_workspace_teams t WHERE t.workspace_id = w.id), '[]'::jsonb),
    'task_types', coalesce((SELECT jsonb_agg(to_jsonb(tt) || jsonb_build_object('role_ids', coalesce((SELECT jsonb_agg(ttr.role_id) FROM public.alk_task_type_roles ttr WHERE ttr.task_type_id = tt.id), '[]'::jsonb)) ORDER BY tt.sort, tt.name_en) FROM public.alk_task_types tt WHERE tt.workspace_id = w.id), '[]'::jsonb),
    'workflows', coalesce((SELECT jsonb_agg(to_jsonb(wf) || jsonb_build_object('steps', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.position) FROM public.alk_workflow_steps s WHERE s.workflow_id = wf.id), '[]'::jsonb)) ORDER BY wf.is_default DESC, wf.name_en) FROM public.alk_workflows wf WHERE wf.workspace_id = w.id), '[]'::jsonb),
    'capacity', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM public.alk_capacity c WHERE c.workspace_id = w.id), '[]'::jsonb),
    'owners', coalesce((SELECT jsonb_agg(o.user_id) FROM public.alk_system_owners o), '[]'::jsonb),
    'directory', CASE WHEN manage_members THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name_en', u.name_en, 'name_ar', u.name_ar, 'email', u.email) ORDER BY u.name_en) FROM public.users u WHERE u.is_active), '[]'::jsonb) ELSE '[]'::jsonb END,
    'audit', coalesce((SELECT jsonb_agg(a ORDER BY a.at DESC) FROM (SELECT x.at, x.action, x.actor_user_id, x.payload FROM public.alk_access_audit x WHERE x.workspace_id = w.id ORDER BY x.at DESC LIMIT 30) a), '[]'::jsonb)
  );
END $$;

CREATE FUNCTION alkhoyool_private.require(p_workspace uuid, p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF alkhoyool_private.can_in(p_workspace, p_key) = 'none' THEN
    RAISE EXCEPTION 'Permission required: %', p_key USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.require(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.require(uuid,text) TO authenticated, service_role;

-- All configuration writes. Returns the refreshed workspace configuration.
CREATE FUNCTION public.alk_access_save(p_workspace uuid, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id();
  rid uuid; mid uuid; tid uuid; wid uuid; perm jsonb; c public.alk_permission_catalog; sc text; x jsonb; pos int := 0;
  old_roles uuid[]; new_roles uuid[]; r uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace FOR UPDATE;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);

  IF p_action = 'role_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.roles.manage');
    rid := nullif(p_payload->>'id','')::uuid;
    IF rid IS NULL THEN
      INSERT INTO public.alk_workspace_roles(workspace_id, name_en, name_ar, description)
      VALUES (w.id, p_payload->>'name_en', coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'), p_payload->>'description') RETURNING id INTO rid;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles WHERE id = rid AND workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown role'; END IF;
      -- Removing a permission the caller does not hold is also an escalation path
      -- (it could strip a stronger admin), so the existing set must be grantable too.
      IF NOT alkhoyool_private.can_grant_role(w.id, rid) THEN RAISE EXCEPTION 'You can only edit roles within your own permissions' USING ERRCODE = '42501'; END IF;
      UPDATE public.alk_workspace_roles SET name_en = p_payload->>'name_en', name_ar = coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'), description = p_payload->>'description' WHERE id = rid;
      DELETE FROM public.alk_workspace_role_permissions WHERE role_id = rid;
    END IF;
    FOR perm IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'permissions','[]'::jsonb)) LOOP
      SELECT * INTO c FROM public.alk_permission_catalog WHERE key = perm->>'key';
      IF c.key IS NULL OR c.workspace_kind NOT IN ('any', w.kind) THEN RAISE EXCEPTION 'Permission % is not available in this workspace', perm->>'key'; END IF;
      sc := CASE WHEN c.scoped THEN coalesce(perm->>'scope','all') ELSE 'all' END;
      IF sc NOT IN ('own','team','all') THEN RAISE EXCEPTION 'Invalid visibility %', sc; END IF;
      IF NOT alkhoyool_private.can_grant(w.id, c.key, sc) THEN RAISE EXCEPTION 'You cannot grant % beyond your own access', c.key USING ERRCODE = '42501'; END IF;
      INSERT INTO public.alk_workspace_role_permissions(role_id, permission_key, scope) VALUES (rid, c.key, sc);
    END LOOP;

  ELSIF p_action = 'role_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.roles.manage');
    rid := (p_payload->>'id')::uuid;
    IF NOT alkhoyool_private.can_grant_role(w.id, rid) THEN RAISE EXCEPTION 'You can only delete roles within your own permissions' USING ERRCODE = '42501'; END IF;
    IF w.default_role_id = rid THEN RAISE EXCEPTION 'Choose another default role before deleting this one'; END IF;
    DELETE FROM public.alk_workspace_roles WHERE id = rid AND workspace_id = w.id;

  ELSIF p_action = 'member_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.members.manage');
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = (p_payload->>'user_id')::uuid) THEN RAISE EXCEPTION 'Unknown person'; END IF;
    INSERT INTO public.alk_workspace_members(workspace_id, user_id, status, team_id)
    VALUES (w.id, (p_payload->>'user_id')::uuid, coalesce(p_payload->>'status','active'), nullif(p_payload->>'team_id','')::uuid)
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = excluded.status, team_id = excluded.team_id, updated_at = now()
    RETURNING id INTO mid;
    IF (SELECT team_id FROM public.alk_workspace_members WHERE id = mid) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_teams t JOIN public.alk_workspace_members m ON m.id = mid WHERE t.id = m.team_id AND t.workspace_id = w.id) THEN
      RAISE EXCEPTION 'Unknown team';
    END IF;
    SELECT coalesce(array_agg(role_id), '{}') INTO old_roles FROM public.alk_workspace_member_roles WHERE member_id = mid;
    SELECT coalesce(array_agg(DISTINCT v::uuid), '{}') INTO new_roles FROM jsonb_array_elements_text(coalesce(p_payload->'role_ids','[]'::jsonb)) v;
    -- Every role being added or removed must be within the caller's permissions.
    FOREACH r IN ARRAY (SELECT coalesce(array_agg(d.x2), '{}') FROM (
        (SELECT unnest(old_roles) AS x2 EXCEPT SELECT unnest(new_roles))
        UNION (SELECT unnest(new_roles) EXCEPT SELECT unnest(old_roles))) d) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles WHERE id = r AND workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown role'; END IF;
      IF NOT alkhoyool_private.can_grant_role(w.id, r) THEN RAISE EXCEPTION 'You can only assign or remove roles within your own permissions' USING ERRCODE = '42501'; END IF;
    END LOOP;
    DELETE FROM public.alk_workspace_member_roles WHERE member_id = mid;
    INSERT INTO public.alk_workspace_member_roles(member_id, role_id) SELECT mid, unnest(new_roles);

  ELSIF p_action = 'member_remove' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.members.manage');
    SELECT id INTO mid FROM public.alk_workspace_members WHERE workspace_id = w.id AND user_id = (p_payload->>'user_id')::uuid;
    IF mid IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_workspace_member_roles mr WHERE mr.member_id = mid AND NOT alkhoyool_private.can_grant_role(w.id, mr.role_id)) THEN
      RAISE EXCEPTION 'You can only remove people whose roles are within your own permissions' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.alk_workspace_members(workspace_id, user_id, status) VALUES (w.id, (p_payload->>'user_id')::uuid, 'removed')
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = 'removed', updated_at = now() RETURNING id INTO mid;
    DELETE FROM public.alk_workspace_member_roles WHERE member_id = mid;

  ELSIF p_action = 'team_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.teams.manage');
    tid := nullif(p_payload->>'id','')::uuid;
    IF tid IS NULL THEN
      INSERT INTO public.alk_workspace_teams(workspace_id, name_en, name_ar, leader_user_id)
      VALUES (w.id, p_payload->>'name_en', coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'), nullif(p_payload->>'leader_user_id','')::uuid);
    ELSE
      UPDATE public.alk_workspace_teams SET name_en = p_payload->>'name_en', name_ar = coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'),
        leader_user_id = nullif(p_payload->>'leader_user_id','')::uuid WHERE id = tid AND workspace_id = w.id;
    END IF;

  ELSIF p_action = 'team_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.teams.manage');
    DELETE FROM public.alk_workspace_teams WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSIF p_action = 'settings_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    rid := nullif(p_payload->>'default_role_id','')::uuid;
    IF rid IS DISTINCT FROM w.default_role_id THEN
      IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles WHERE id = rid AND workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown role'; END IF;
      IF rid IS NOT NULL AND NOT alkhoyool_private.can_grant_role(w.id, rid) THEN RAISE EXCEPTION 'The default role must be within your own permissions' USING ERRCODE = '42501'; END IF;
      IF w.default_role_id IS NOT NULL AND NOT alkhoyool_private.can_grant_role(w.id, w.default_role_id) THEN RAISE EXCEPTION 'You cannot replace a default role beyond your own permissions' USING ERRCODE = '42501'; END IF;
    END IF;
    UPDATE public.alk_workspaces SET default_role_id = rid,
      name_en = coalesce(nullif(p_payload->>'name_en',''), name_en), name_ar = coalesce(nullif(p_payload->>'name_ar',''), name_ar), updated_at = now()
    WHERE id = w.id;

  ELSIF p_action = 'task_type_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    tid := nullif(p_payload->>'id','')::uuid;
    IF tid IS NULL THEN
      INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, active, sort)
      VALUES (w.id, p_payload->>'key', p_payload->>'name_en', coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'), p_payload->>'kind',
        coalesce((p_payload->>'duration_value')::numeric, 1), coalesce(p_payload->>'duration_unit','days'), coalesce((p_payload->>'active')::boolean, true), coalesce((p_payload->>'sort')::int, 0))
      RETURNING id INTO tid;
    ELSE
      UPDATE public.alk_task_types SET name_en = p_payload->>'name_en', name_ar = coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'),
        kind = p_payload->>'kind', duration_value = coalesce((p_payload->>'duration_value')::numeric, 1), duration_unit = coalesce(p_payload->>'duration_unit','days'),
        active = coalesce((p_payload->>'active')::boolean, true), sort = coalesce((p_payload->>'sort')::int, sort)
      WHERE id = tid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown task type'; END IF;
    END IF;
    DELETE FROM public.alk_task_type_roles WHERE task_type_id = tid;
    INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
    SELECT tid, v::uuid FROM jsonb_array_elements_text(coalesce(p_payload->'role_ids','[]'::jsonb)) v
    WHERE EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.id = v::uuid AND r.workspace_id = w.id);

  ELSIF p_action = 'task_type_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    IF EXISTS (SELECT 1 FROM public.alk_workflow_steps s WHERE s.task_type_id = (p_payload->>'id')::uuid) THEN
      RAISE EXCEPTION 'Remove this task type from every workflow first';
    END IF;
    DELETE FROM public.alk_task_types WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSIF p_action = 'workflow_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    wid := nullif(p_payload->>'id','')::uuid;
    IF coalesce((p_payload->>'is_default')::boolean, false) THEN
      UPDATE public.alk_workflows SET is_default = false WHERE workspace_id = w.id AND id IS DISTINCT FROM wid;
    END IF;
    IF wid IS NULL THEN
      INSERT INTO public.alk_workflows(workspace_id, key, name_en, name_ar, is_default, applies_to)
      VALUES (w.id, p_payload->>'key', p_payload->>'name_en', coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'),
        coalesce((p_payload->>'is_default')::boolean, false), coalesce(ARRAY(SELECT jsonb_array_elements_text(p_payload->'applies_to')), '{}'))
      RETURNING id INTO wid;
    ELSE
      UPDATE public.alk_workflows SET name_en = p_payload->>'name_en', name_ar = coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'),
        is_default = coalesce((p_payload->>'is_default')::boolean, false), applies_to = coalesce(ARRAY(SELECT jsonb_array_elements_text(p_payload->'applies_to')), '{}'), updated_at = now()
      WHERE id = wid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown workflow'; END IF;
    END IF;
    -- Content already in progress keeps the tasks it was created with; editing
    -- a workflow only affects content created afterwards.
    DELETE FROM public.alk_workflow_steps WHERE workflow_id = wid;
    FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'steps','[]'::jsonb)) LOOP
      pos := pos + 1;
      IF NOT EXISTS (SELECT 1 FROM public.alk_task_types t WHERE t.id = (x->>'task_type_id')::uuid AND t.workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown task type in step %', pos; END IF;
      INSERT INTO public.alk_workflow_steps(workflow_id, position, task_type_id, enabled, duration_value, duration_unit, responsible_role_id, assignment, specific_user_id, return_to_position)
      VALUES (wid, pos, (x->>'task_type_id')::uuid, coalesce((x->>'enabled')::boolean, true), nullif(x->>'duration_value','')::numeric, nullif(x->>'duration_unit',''),
        nullif(x->>'responsible_role_id','')::uuid, coalesce(nullif(x->>'assignment',''),'automatic'), nullif(x->>'specific_user_id','')::uuid, nullif(x->>'return_to_position','')::int);
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.alk_workflow_steps s WHERE s.workflow_id = wid AND s.return_to_position IS NOT NULL AND (s.return_to_position >= s.position OR s.return_to_position < 1)) THEN
      RAISE EXCEPTION '"Request changes" must return to an earlier step';
    END IF;
    IF EXISTS (SELECT 1 FROM public.alk_workflow_steps s WHERE s.workflow_id = wid AND s.assignment = 'specific' AND s.specific_user_id IS NULL) THEN
      RAISE EXCEPTION 'Choose the person for every step assigned to a specific person';
    END IF;

  ELSIF p_action = 'workflow_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    DELETE FROM public.alk_workflows WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSIF p_action = 'capacity_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    DELETE FROM public.alk_capacity WHERE workspace_id = w.id;
    INSERT INTO public.alk_capacity(workspace_id, role_id, user_id, task_type_id, per_day)
    SELECT w.id, nullif(v->>'role_id','')::uuid, nullif(v->>'user_id','')::uuid, nullif(v->>'task_type_id','')::uuid, (v->>'per_day')::int
      FROM jsonb_array_elements(coalesce(p_payload->'rows','[]'::jsonb)) v;
    IF EXISTS (SELECT 1 FROM public.alk_capacity cap WHERE cap.workspace_id = w.id AND (
         (cap.role_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles wr WHERE wr.id = cap.role_id AND wr.workspace_id = w.id))
      OR (cap.task_type_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_task_types tt WHERE tt.id = cap.task_type_id AND tt.workspace_id = w.id)))) THEN
      RAISE EXCEPTION 'Capacity rows must reference this workspace';
    END IF;

  ELSIF p_action = 'owner_add' OR p_action = 'owner_remove' THEN
    IF NOT alkhoyool_private.is_system_owner() THEN RAISE EXCEPTION 'System owner required' USING ERRCODE = '42501'; END IF;
    IF p_action = 'owner_add' THEN
      INSERT INTO public.alk_system_owners(user_id, granted_by) VALUES ((p_payload->>'user_id')::uuid, me) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM public.alk_system_owners WHERE user_id = (p_payload->>'user_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id WHERE u.is_active) THEN
        RAISE EXCEPTION 'The last system owner cannot be removed';
      END IF;
    END IF;

  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action;
  END IF;

  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, w.id, p_action, p_payload);
  RETURN public.alk_access_workspace(w.id);
END $$;

REVOKE ALL ON FUNCTION public.alk_can(text,text), public.alk_access_me(), public.alk_access_workspace(uuid), public.alk_access_save(uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_can(text,text), public.alk_access_me(), public.alk_access_workspace(uuid), public.alk_access_save(uuid,text,jsonb) TO authenticated;

-- ---------------------------------------------------------------- templates
DO $seed$
DECLARE mk uuid; sl uuid; iv uuid; tc uuid; r uuid; t_write uuid; t_wa uuid; t_design uuid; t_da uuid; t_fa uuid;
  r_mgr uuid; r_writer uuid; r_designer uuid; r_sagent uuid; r_viewer uuid; wf uuid;
BEGIN
  INSERT INTO public.alk_workspaces(kind,name_en,name_ar) VALUES ('marketing','Marketing','التسويق') RETURNING id INTO mk;
  INSERT INTO public.alk_workspaces(kind,name_en,name_ar) VALUES ('sales','Sales','المبيعات') RETURNING id INTO sl;
  INSERT INTO public.alk_workspaces(kind,name_en,name_ar) VALUES ('inventory','Projects & Inventory','المشاريع والمخزون') RETURNING id INTO iv;
  INSERT INTO public.alk_workspaces(kind,name_en,name_ar) VALUES ('technical','Technical','التقنية') RETURNING id INTO tc;

  -- Marketing
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (mk,'manager','Manager','مدير التسويق','Runs the workspace and approves content') RETURNING id INTO r_mgr;
  INSERT INTO public.alk_workspace_role_permissions(role_id,permission_key,scope)
    SELECT r_mgr, key, 'all' FROM public.alk_permission_catalog WHERE workspace_kind IN ('any','marketing');
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (mk,'content_writer','Content Writer','كاتب المحتوى','Writes content') RETURNING id INTO r_writer;
  INSERT INTO public.alk_workspace_role_permissions VALUES (r_writer,'content.view','all'),(r_writer,'performance.view','all');
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (mk,'designer','Designer','المصمم','Designs content') RETURNING id INTO r_designer;
  INSERT INTO public.alk_workspace_role_permissions VALUES (r_designer,'content.view','all'),(r_designer,'assets.library','all'),(r_designer,'performance.view','all');

  INSERT INTO public.alk_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort) VALUES (mk,'writing','Writing','الكتابة','work',1,'days',1) RETURNING id INTO t_write;
  INSERT INTO public.alk_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort) VALUES (mk,'writing_approval','Writing approval','اعتماد الكتابة','approval',1,'days',2) RETURNING id INTO t_wa;
  INSERT INTO public.alk_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort) VALUES (mk,'design','Design','التصميم','work',2,'days',3) RETURNING id INTO t_design;
  INSERT INTO public.alk_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort) VALUES (mk,'design_approval','Design approval','اعتماد التصميم','approval',1,'days',4) RETURNING id INTO t_da;
  INSERT INTO public.alk_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort) VALUES (mk,'final_approval','Final posting approval','الاعتماد النهائي للنشر','approval',1,'days',5) RETURNING id INTO t_fa;
  INSERT INTO public.alk_task_type_roles VALUES (t_write,r_writer),(t_wa,r_mgr),(t_design,r_designer),(t_da,r_mgr),(t_fa,r_mgr);

  INSERT INTO public.alk_workflows(workspace_id,key,name_en,name_ar,is_default,applies_to)
  VALUES (mk,'content_default','Content','المحتوى',true,ARRAY['post','carousel','story','video']) RETURNING id INTO wf;
  INSERT INTO public.alk_workflow_steps(workflow_id,position,task_type_id,enabled,responsible_role_id,assignment,return_to_position) VALUES
    (wf,1,t_write,true,r_writer,'automatic',NULL),
    (wf,2,t_wa,false,r_mgr,'automatic',1),
    (wf,3,t_design,true,r_designer,'automatic',NULL),
    (wf,4,t_da,true,r_mgr,'automatic',3),
    (wf,5,t_fa,true,r_mgr,'automatic',3);
  INSERT INTO public.alk_capacity(workspace_id,role_id,task_type_id,per_day) VALUES
    (mk,r_writer,t_write,4),(mk,r_designer,t_design,4),(mk,r_mgr,NULL,30);

  -- Sales: Manager sees all, Agent sees own (today's behavior).
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (sl,'manager','Manager','مدير المبيعات','Sees and manages all sales work') RETURNING id INTO r;
  INSERT INTO public.alk_workspace_role_permissions(role_id,permission_key,scope)
    SELECT r, key, 'all' FROM public.alk_permission_catalog WHERE workspace_kind IN ('any','sales');
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (sl,'agent','Agent','وكيل مبيعات','Works their own clients and tasks') RETURNING id INTO r_sagent;
  INSERT INTO public.alk_workspace_role_permissions VALUES
    (r_sagent,'clients.view','own'),(r_sagent,'clients.edit','own'),(r_sagent,'followups.view','own'),
    (r_sagent,'conversations.view','own'),(r_sagent,'conversations.send','all');
  INSERT INTO public.alk_capacity(workspace_id,role_id,task_type_id,per_day) VALUES (sl,r_sagent,NULL,40);

  -- Projects & Inventory: everyone joins as External viewer.
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (iv,'manager','Inventory Manager','مدير المخزون','Everything in the workspace') RETURNING id INTO r;
  INSERT INTO public.alk_workspace_role_permissions(role_id,permission_key,scope)
    SELECT r, key, 'all' FROM public.alk_permission_catalog WHERE workspace_kind IN ('any','inventory');
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (iv,'editor','Inventory Editor','محرر المخزون','Edits projects and units') RETURNING id INTO r;
  INSERT INTO public.alk_workspace_role_permissions VALUES (r,'projects.view','all'),(r,'projects.edit','all'),(r,'inventory.import','all');
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (iv,'external_viewer','External viewer','مشاهد خارجي','Read-only projects and units for everyone') RETURNING id INTO r_viewer;
  INSERT INTO public.alk_workspace_role_permissions VALUES (r_viewer,'projects.view','all');
  UPDATE public.alk_workspaces SET default_role_id = r_viewer WHERE id = iv;

  -- Technical
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (tc,'admin','Technical Admin','المسؤول التقني','Connections, AI settings, job logs') RETURNING id INTO r;
  INSERT INTO public.alk_workspace_role_permissions(role_id,permission_key,scope)
    SELECT r, key, 'all' FROM public.alk_permission_catalog WHERE workspace_kind IN ('any','technical');
  INSERT INTO public.alk_workspace_roles(workspace_id,key,name_en,name_ar,description) VALUES (tc,'viewer','Technical Viewer','مشاهد تقني','Read-only status and logs') RETURNING id INTO r;
  INSERT INTO public.alk_workspace_role_permissions VALUES (r,'connections.view','all'),(r,'jobs.view','all');
END $seed$;

NOTIFY pgrst, 'reload schema';
COMMIT;
