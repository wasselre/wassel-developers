-- The WhatsApp workspace «واتساب» (owner, 2026-12-15: WhatsApp is its own workspace, holding both products;
-- study https://claude.ai/artifact/LybGj53kY5XXXxzPtQVuS5, part 1; docs/whatsapp/workspace.md).
--
-- WhatsApp was managed in three places: Sales (chats, templates, broadcasts, flows, the assistant), Technical
-- (ordering lines, the official number, usage, line alerts) and a Settings page. Its setup and daily campaign work
-- now live in one workspace kind, `whatsapp`, with its own roles. Sales keeps its chat section.
--
-- Access before = access after (this migration changes no one's access):
--   * Twelve Sales keys move to new names under `whatsapp` (`whatsapp.templates.manage` ... `whatsapp.lines.assign`,
--     same labels, flags and module). Four Technical keys keep their names and become `whatsapp` keys
--     (`whatsapp.lines.order`, `whatsapp.lines.cancel`, `whatsapp.usage.view`, `whatsapp.official.connect`), and
--     `connections.alerts.manage` becomes `whatsapp.alerts.manage`. Every move is a row of
--     app_private.permission_moves, so a function, row rule or endpoint that still asks for the old key under its old
--     kind (app_private.can / has, app_authorize, app_user_holds) is answered from the new key in this workspace.
--   * The conversation keys (`conversations.*`) stay in Sales. `conversations.view` also opens calls and decides
--     which clients a person sees (sales_client_scope, with Sales teams), and the Sales chat section is where the
--     WhatsApp Business product earns its value. The workspace's own chats section gets its own key,
--     `whatsapp.inbox.view`, given to the twin of every Sales role that held `conversations.view`. The chats it shows
--     are still the ones Sales `conversations.view` lets the person see.
--   * Every Sales role that held a moved key (or `conversations.view`) gets a twin in this workspace that follows it
--     (app_workspace_roles.follows_role_id, 20261117900000), as the Brokers twins do: same names, the matching new
--     keys, the workspace administration keys the Sales role held (not teams.manage: this workspace has no teams),
--     the same members with their Sales status. The Sales default role's twin is this workspace's default role, and
--     whoever is invited to or removed from Sales is not active here either, so the default reaches the same people.
--   * Every Technical role that held a moved Technical key gets a twin too, with key `technical_<key>`, the matching
--     keys and administration keys, and its active members. It does not follow the Technical role: from now on these
--     keys are given in this workspace's Roles (a person's status here follows Sales only, as Brokers' does).
--     If the Technical default role held one, its twin is an ordinary role holding everyone it reached.
--   * The old grants leave the Sales and Technical roles; the old Sales names and `connections.alerts.manage` leave
--     the catalogue.
--
-- Backward compatible and replayable: every write is guarded (ON CONFLICT, NOT EXISTS, a replay check), the access
-- functions keep their signatures and already read permission_moves (20261206210000), and on a blank chain the
-- seeded roles are mirrored the same way. No company data is written: only access settings copied from what each
-- company already had.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the kind
-- The workspace, a manager role and a default role follow (app_private.workspace_kind_created). The kind comes
-- before its keys so the automatic manager role starts with workspace administration only.
INSERT INTO public.app_workspace_kinds(kind, is_workspace, name_en, name_ar, icon, sort) VALUES
  ('whatsapp', true, 'WhatsApp', 'واتساب', 'message-circle', 22)
ON CONFLICT (kind) DO NOTHING;

-- ---------------------------------------------------------------- the keys
-- Old key -> new key, from each workspace. A moved key keeps the old one's labels, flags and module.
CREATE TEMP TABLE wa_moves(from_kind text, from_key text, to_key text, sort int) ON COMMIT DROP;
INSERT INTO pg_temp.wa_moves VALUES
  ('sales', 'lines.assign', 'whatsapp.lines.assign', 20),
  ('technical', 'whatsapp.lines.order', 'whatsapp.lines.order', 21),
  ('technical', 'whatsapp.lines.cancel', 'whatsapp.lines.cancel', 22),
  ('technical', 'whatsapp.official.connect', 'whatsapp.official.connect', 23),
  ('technical', 'connections.alerts.manage', 'whatsapp.alerts.manage', 24),
  ('technical', 'whatsapp.usage.view', 'whatsapp.usage.view', 30),
  ('sales', 'templates.manage', 'whatsapp.templates.manage', 40),
  ('sales', 'tags.manage', 'whatsapp.tags.manage', 41),
  ('sales', 'broadcasts.view', 'whatsapp.broadcasts.view', 50),
  ('sales', 'broadcasts.send', 'whatsapp.broadcasts.send', 51),
  ('sales', 'automations.view', 'whatsapp.automations.view', 60),
  ('sales', 'automations.manage', 'whatsapp.automations.manage', 61),
  ('sales', 'assistant.view', 'whatsapp.assistant.view', 70),
  ('sales', 'assistant.manage', 'whatsapp.assistant.manage', 71),
  ('sales', 'assistant.try', 'whatsapp.assistant.try', 72),
  ('sales', 'assistant.rules', 'whatsapp.assistant.rules', 73),
  ('sales', 'assistant.stop', 'whatsapp.assistant.stop', 74);

-- The workspace's own chats section: a new key, given below to whoever had the Sales chats.
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('whatsapp.inbox.view', 'whatsapp', false, false, 'Open the chats in the WhatsApp workspace', 'فتح المحادثات في مساحة واتساب', 10)
ON CONFLICT (key) DO NOTHING;

-- Renamed keys: a new row with the old one's labels and flags (none of them scoped or external).
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('whatsapp.lines.assign', 'whatsapp', false, false, 'See WhatsApp lines and choose who owns each', 'عرض خطوط واتساب وتحديد مسؤول كل خط', 20),
  ('whatsapp.alerts.manage', 'whatsapp', false, false, 'Choose who is told when a WhatsApp line drops', 'اختيار من يُبلَّغ عند انقطاع خط واتساب', 24),
  ('whatsapp.templates.manage', 'whatsapp', false, false, 'Create and delete WhatsApp message templates', 'إنشاء قوالب رسائل واتساب وحذفها', 40),
  ('whatsapp.tags.manage', 'whatsapp', false, false, 'Create, rename and delete conversation tags', 'إنشاء وسوم المحادثات وتعديلها وحذفها', 41),
  ('whatsapp.broadcasts.view', 'whatsapp', false, false, 'See WhatsApp broadcasts and their results', 'عرض رسائل واتساب الجماعية ونتائجها', 50),
  ('whatsapp.broadcasts.send', 'whatsapp', false, false, 'Prepare and send WhatsApp broadcasts', 'إعداد رسائل واتساب الجماعية وإرسالها', 51),
  ('whatsapp.automations.view', 'whatsapp', false, false, 'See WhatsApp flows and how they run', 'عرض مسارات واتساب الآلية ونتائجها', 60),
  ('whatsapp.automations.manage', 'whatsapp', false, false, 'Build WhatsApp flows and switch them on or off', 'بناء مسارات واتساب الآلية وتشغيلها وإيقافها', 61),
  ('whatsapp.assistant.view', 'whatsapp', false, false, 'See the WhatsApp assistant''s settings', 'الاطلاع على إعدادات مساعد واتساب', 70),
  ('whatsapp.assistant.manage', 'whatsapp', false, false, 'Set up the WhatsApp assistant', 'إعداد مساعد واتساب', 71),
  ('whatsapp.assistant.try', 'whatsapp', false, false, 'Try the WhatsApp assistant without sending', 'تجربة مساعد واتساب دون إرسال', 72),
  ('whatsapp.assistant.rules', 'whatsapp', false, false, 'Change the WhatsApp assistant''s rules before the AI', 'تعديل قواعد مساعد واتساب قبل الذكاء الاصطناعي', 73),
  ('whatsapp.assistant.stop', 'whatsapp', false, false, 'Use the WhatsApp assistant''s emergency stop', 'استخدام الإيقاف الطارئ لمساعد واتساب', 74)
ON CONFLICT (key) DO NOTHING;

-- The module column exists once the module chain has run (20261112050000); a harness without it skips this.
-- Each new key keeps the module of the key it replaces, so the plan opens exactly what it opened before.
DO $module$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module') THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module
      FROM wa_moves m JOIN public.app_permission_catalog o ON o.key = m.from_key
     WHERE n.key = m.to_key AND m.to_key <> m.from_key AND n.module IS DISTINCT FROM o.module$sql$;
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module
      FROM public.app_permission_catalog o
     WHERE n.key = 'whatsapp.inbox.view' AND o.key = 'conversations.view' AND n.module IS DISTINCT FROM o.module$sql$;
  END IF;
END $module$;

-- ---------------------------------------------------------------- old key -> new key
-- (The table exists since 20261117800000.) A Technical key that keeps its name still needs its row: asked under
-- `technical`, it is answered here.
INSERT INTO app_private.permission_moves(from_kind, from_key, to_kind, to_key) VALUES
  ('sales', 'lines.assign', 'whatsapp', 'whatsapp.lines.assign'),
  ('technical', 'whatsapp.lines.order', 'whatsapp', 'whatsapp.lines.order'),
  ('technical', 'whatsapp.lines.cancel', 'whatsapp', 'whatsapp.lines.cancel'),
  ('technical', 'whatsapp.official.connect', 'whatsapp', 'whatsapp.official.connect'),
  ('technical', 'connections.alerts.manage', 'whatsapp', 'whatsapp.alerts.manage'),
  ('technical', 'whatsapp.usage.view', 'whatsapp', 'whatsapp.usage.view'),
  ('sales', 'templates.manage', 'whatsapp', 'whatsapp.templates.manage'),
  ('sales', 'tags.manage', 'whatsapp', 'whatsapp.tags.manage'),
  ('sales', 'broadcasts.view', 'whatsapp', 'whatsapp.broadcasts.view'),
  ('sales', 'broadcasts.send', 'whatsapp', 'whatsapp.broadcasts.send'),
  ('sales', 'automations.view', 'whatsapp', 'whatsapp.automations.view'),
  ('sales', 'automations.manage', 'whatsapp', 'whatsapp.automations.manage'),
  ('sales', 'assistant.view', 'whatsapp', 'whatsapp.assistant.view'),
  ('sales', 'assistant.manage', 'whatsapp', 'whatsapp.assistant.manage'),
  ('sales', 'assistant.try', 'whatsapp', 'whatsapp.assistant.try'),
  ('sales', 'assistant.rules', 'whatsapp', 'whatsapp.assistant.rules'),
  ('sales', 'assistant.stop', 'whatsapp', 'whatsapp.assistant.stop')
ON CONFLICT (from_kind, from_key) DO NOTHING;

-- ---------------------------------------------------------------- the twin roles and members
-- Access settings, not business rows: they copy who held the old keys, so the release changes no one's access.
DO $mirror$
DECLARE
  sales_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'sales' ORDER BY created_at LIMIT 1);
  tech_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'technical' ORDER BY created_at LIMIT 1);
  wa_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'whatsapp' ORDER BY created_at LIMIT 1);
  -- No teams here: every moved key is unscoped, so teams.manage is not copied.
  admin_keys text[] := ARRAY['workspace.members.manage', 'workspace.roles.manage', 'workspace.settings.manage', 'workspace.settings.view'];
  r record; twin uuid; src_default uuid; twin_key text; twin_en text; twin_ar text;
  sales_twins int := 0; tech_twins int := 0; held_out uuid[] := '{}'; out_now uuid[];
BEGIN
  IF wa_ws IS NULL THEN RETURN; END IF;
  -- Already mirrored (a replay after the old grants left their roles): nothing left to copy.
  IF EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp JOIN public.app_workspace_roles wr ON wr.id = rp.role_id
              WHERE wr.workspace_id = wa_ws AND rp.permission_key = 'whatsapp.inbox.view')
     OR NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp
                      JOIN public.app_workspace_roles sr ON sr.id = rp.role_id
                      JOIN public.app_workspaces w ON w.id = sr.workspace_id
                      JOIN wa_moves m ON m.from_kind = w.kind AND m.from_key = rp.permission_key
                     WHERE w.id IN (sales_ws, tech_ws)) THEN
    RETURN;
  END IF;

  -- ---- Sales: twins that follow their Sales role (the Brokers pattern, 20261117800000 and 20261117900000).
  -- Only roles that held a moved key get one (review BW-3): a role that held only the chats keeps them in Sales, so
  -- an agent has one inbox, not two. A twin gets the chats section here when its Sales role also opened the chats.
  IF sales_ws IS NOT NULL THEN
    src_default := (SELECT default_role_id FROM public.app_workspaces WHERE id = sales_ws);
    FOR r IN
      SELECT sr.* FROM public.app_workspace_roles sr
       WHERE sr.workspace_id = sales_ws
         AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp
                      WHERE rp.role_id = sr.id
                        AND rp.permission_key IN (SELECT from_key FROM wa_moves WHERE from_kind = 'sales'))
       ORDER BY sr.sort, sr.created_at
    LOOP
      -- The twin: this workspace's role with the same key (the automatic manager for `manager`, the default for
      -- `member`), else a new one.
      twin := NULL;
      IF r.id = src_default THEN
        twin := (SELECT default_role_id FROM public.app_workspaces WHERE id = wa_ws);
      ELSIF r.key IS NOT NULL THEN
        -- Never this workspace's default role by key (review RV-2): it reaches everyone.
        SELECT id INTO twin FROM public.app_workspace_roles WHERE workspace_id = wa_ws AND key = r.key
           AND id IS DISTINCT FROM (SELECT default_role_id FROM public.app_workspaces WHERE id = wa_ws);
      END IF;
      IF twin IS NULL THEN
        INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
        VALUES (wa_ws, r.key, r.name_en, r.name_ar, r.description, r.sort) RETURNING id INTO twin;
      END IF;
      -- Follows its Sales role, except the default, which reaches everyone and is not linked (as in Brokers).
      IF r.id IS DISTINCT FROM src_default THEN
        UPDATE public.app_workspace_roles SET follows_role_id = r.id WHERE id = twin AND follows_role_id IS NULL;
      END IF;
      -- Workspace administration: exactly what the Sales role held, nothing more.
      DELETE FROM public.app_workspace_role_permissions rp
       USING public.app_permission_catalog c
       WHERE rp.role_id = twin AND c.key = rp.permission_key AND c.workspace_kind = 'any'
         AND NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions s WHERE s.role_id = r.id AND s.permission_key = rp.permission_key AND rp.permission_key = ANY(admin_keys));
      INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT twin, s.permission_key, s.scope FROM public.app_workspace_role_permissions s
       WHERE s.role_id = r.id AND s.permission_key = ANY(admin_keys)
      ON CONFLICT (role_id, permission_key) DO UPDATE SET scope = EXCLUDED.scope;
      -- The moved keys, at the same scope; the chats section where the Sales chats opened.
      INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT twin, m.to_key, s.scope FROM public.app_workspace_role_permissions s
        JOIN wa_moves m ON m.from_kind = 'sales' AND m.from_key = s.permission_key
       WHERE s.role_id = r.id
      ON CONFLICT (role_id, permission_key) DO UPDATE SET scope = EXCLUDED.scope;
      INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT twin, 'whatsapp.inbox.view', 'all' FROM public.app_workspace_role_permissions s
       WHERE s.role_id = r.id AND s.permission_key = 'conversations.view'
      ON CONFLICT (role_id, permission_key) DO NOTHING;
      -- Its members, with their Sales status (the default role has none: it reaches everyone).
      INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
      SELECT wa_ws, sm.user_id, sm.status FROM public.app_workspace_members sm
        JOIN public.app_workspace_member_roles smr ON smr.member_id = sm.id AND smr.role_id = r.id
       WHERE sm.workspace_id = sales_ws
      ON CONFLICT (workspace_id, user_id) DO NOTHING;
      INSERT INTO public.app_workspace_member_roles(member_id, role_id)
      SELECT wm.id, twin FROM public.app_workspace_members sm
        JOIN public.app_workspace_member_roles smr ON smr.member_id = sm.id AND smr.role_id = r.id
        JOIN public.app_workspace_members wm ON wm.workspace_id = wa_ws AND wm.user_id = sm.user_id
       WHERE sm.workspace_id = sales_ws
      ON CONFLICT DO NOTHING;
      sales_twins := sales_twins + 1;
    END LOOP;

    -- Whoever is invited to or removed from Sales is not active here either, so the default role reaches the same
    -- people in both.
    INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
    SELECT wa_ws, sm.user_id, sm.status FROM public.app_workspace_members sm
     WHERE sm.workspace_id = sales_ws AND sm.status <> 'active'
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  END IF;

  -- ---- Technical: ordinary twins with their active members.
  IF tech_ws IS NOT NULL THEN
    src_default := (SELECT default_role_id FROM public.app_workspaces WHERE id = tech_ws);
    FOR r IN
      SELECT tr.* FROM public.app_workspace_roles tr
       WHERE tr.workspace_id = tech_ws
         AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp
                      WHERE rp.role_id = tr.id AND rp.permission_key IN (SELECT from_key FROM wa_moves WHERE from_kind = 'technical'))
       ORDER BY tr.sort, tr.created_at
    LOOP
      twin_key := CASE WHEN r.key IS NULL THEN NULL ELSE 'technical_' || r.key END;
      -- Its names, marked as Technical's when this workspace already has a role with them.
      twin_en := r.name_en; twin_ar := r.name_ar;
      IF EXISTS (SELECT 1 FROM public.app_workspace_roles WHERE workspace_id = wa_ws AND (name_ar = r.name_ar OR name_en = r.name_en)
                   AND key IS DISTINCT FROM twin_key) THEN
        twin_en := left(r.name_en || ' (Technical)', 80); twin_ar := left(r.name_ar || ' (التقنية)', 80);
      END IF;
      twin := NULL;
      IF twin_key IS NOT NULL THEN
        SELECT id INTO twin FROM public.app_workspace_roles WHERE workspace_id = wa_ws AND key = twin_key;
      END IF;
      IF twin IS NULL THEN
        INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
        VALUES (wa_ws, twin_key, twin_en, twin_ar, r.description, 500 + coalesce(r.sort, 0)) RETURNING id INTO twin;
      END IF;
      -- Only the moved keys (review BW-4): administering this workspace stays with the Sales twins and system owners,
      -- as Technical could not change Sales people's access before.
      INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT twin, m.to_key, s.scope FROM public.app_workspace_role_permissions s
        JOIN wa_moves m ON m.from_kind = 'technical' AND m.from_key = s.permission_key
       WHERE s.role_id = r.id
      ON CONFLICT (role_id, permission_key) DO UPDATE SET scope = EXCLUDED.scope;

      -- Who held it: its active members, or, for the Technical default role, every active person it reached.
      CREATE TEMP TABLE IF NOT EXISTS wa_holders(user_id uuid PRIMARY KEY) ON COMMIT DROP;
      TRUNCATE wa_holders;
      IF r.id = src_default THEN
        INSERT INTO wa_holders SELECT u.id FROM public.users u
         WHERE u.is_active AND NOT EXISTS (SELECT 1 FROM public.app_workspace_members tm WHERE tm.workspace_id = tech_ws AND tm.user_id = u.id AND tm.status <> 'active');
      ELSE
        INSERT INTO wa_holders SELECT tm.user_id FROM public.app_workspace_members tm
          JOIN public.app_workspace_member_roles tmr ON tmr.member_id = tm.id AND tmr.role_id = r.id
         WHERE tm.workspace_id = tech_ws AND tm.status = 'active'
        ON CONFLICT DO NOTHING;
      END IF;
      -- Status here follows Sales; someone not active in Sales cannot be active here (counted below).
      -- They are listed in the access record below (review BW-5), so the owner can see them and grant again.
      SELECT coalesce(array_agg(h.user_id), '{}') INTO out_now FROM wa_holders h
        JOIN public.app_workspace_members wm ON wm.workspace_id = wa_ws AND wm.user_id = h.user_id AND wm.status <> 'active';
      IF cardinality(out_now) > 0 THEN
        held_out := held_out || out_now;
        RAISE NOTICE 'whatsapp workspace: % holder(s) of Technical role % are not active in Sales and stay inactive here', cardinality(out_now), coalesce(r.key, r.name_en);
      END IF;
      INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
      SELECT wa_ws, h.user_id, 'active' FROM wa_holders h
      ON CONFLICT (workspace_id, user_id) DO NOTHING;
      INSERT INTO public.app_workspace_member_roles(member_id, role_id)
      SELECT wm.id, twin FROM wa_holders h JOIN public.app_workspace_members wm ON wm.workspace_id = wa_ws AND wm.user_id = h.user_id
      ON CONFLICT DO NOTHING;
      tech_twins := tech_twins + 1;
    END LOOP;
  END IF;

  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  SELECT NULL, wa_ws, 'workspace_split', jsonb_build_object(
    'from', jsonb_build_array('sales', 'technical'),
    'note', 'WhatsApp setup and campaigns moved from Sales and Technical (migration 20261218400000)',
    'sales_twins', sales_twins, 'technical_twins', tech_twins,
    'technical_holders_not_active_in_sales', to_jsonb(held_out),
    'grants', coalesce((SELECT jsonb_agg(jsonb_build_object('workspace', w.kind, 'role', sr.key, 'role_name', sr.name_en, 'key', rp.permission_key, 'scope', rp.scope) ORDER BY w.kind, sr.sort, rp.permission_key)
       FROM public.app_workspace_role_permissions rp JOIN public.app_workspace_roles sr ON sr.id = rp.role_id
       JOIN public.app_workspaces w ON w.id = sr.workspace_id
       JOIN wa_moves m ON m.from_kind = w.kind AND m.from_key = rp.permission_key
      WHERE w.id IN (sales_ws, tech_ws)), '[]'::jsonb));
END $mirror$;

-- ---------------------------------------------------------------- status follows Sales, for everyone (review BW-1)
-- A workspace with roles that follow Sales (Brokers, WhatsApp) takes each person's Sales status, also when that
-- person has no row there yet: someone invited to or removed from Sales after the split is not active there either,
-- so its default role reaches the same people. Before, only an existing row was updated, and only on a change.
CREATE OR REPLACE FUNCTION app_private.role_follow_members() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid;
BEGIN
  IF pg_trigger_depth() > 2 THEN RETURN NULL; END IF;
  FOR ws IN SELECT DISTINCT r.workspace_id FROM public.app_workspace_roles r JOIN public.app_workspace_roles s ON s.id = r.follows_role_id
             WHERE s.workspace_id = coalesce(NEW.workspace_id, OLD.workspace_id) LOOP
    IF TG_OP = 'DELETE' THEN
      DELETE FROM public.app_workspace_member_roles mr USING public.app_workspace_members m, public.app_workspace_roles r
       WHERE mr.member_id = m.id AND m.workspace_id = ws AND m.user_id = OLD.user_id AND r.id = mr.role_id AND r.follows_role_id IS NOT NULL;
    ELSIF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
      UPDATE public.app_workspace_members SET status = NEW.status, updated_at = now()
       WHERE workspace_id = ws AND user_id = NEW.user_id AND status IS DISTINCT FROM NEW.status;
      IF NOT FOUND AND NEW.status <> 'active'
         AND NOT EXISTS (SELECT 1 FROM public.app_workspace_members WHERE workspace_id = ws AND user_id = NEW.user_id) THEN
        INSERT INTO public.app_workspace_members(workspace_id, user_id, status) VALUES (ws, NEW.user_id, NEW.status)
        ON CONFLICT (workspace_id, user_id) DO NOTHING;
      END IF;
      IF FOUND THEN
        INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
        VALUES (app_private.app_user_id(), ws, 'role_follow_status', jsonb_build_object('user_id', NEW.user_id, 'status', NEW.status));
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.role_follow_members() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS app_role_follow_members ON public.app_workspace_members;
CREATE TRIGGER app_role_follow_members AFTER INSERT OR UPDATE OF status OR DELETE ON public.app_workspace_members
  FOR EACH ROW EXECUTE FUNCTION app_private.role_follow_members();

-- Catch up Brokers too: anyone not active in Sales who has no row there yet. Access settings, not business rows,
-- in a block as the Brokers catch-up was (20261117900000 $link$).
DO $catchup$
BEGIN
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
  SELECT DISTINCT r.workspace_id, sm.user_id, sm.status
    FROM public.app_workspace_roles r
    JOIN public.app_workspace_roles s ON s.id = r.follows_role_id
    JOIN public.app_workspace_members sm ON sm.workspace_id = s.workspace_id AND sm.status <> 'active'
  ON CONFLICT (workspace_id, user_id) DO NOTHING;
END $catchup$;

-- ---------------------------------------------------------------- the old grants and names leave
-- Only from roles of the workspace each key left: a Technical key that kept its name is now granted here.
DELETE FROM public.app_workspace_role_permissions rp
 USING public.app_workspace_roles r, public.app_workspaces w, wa_moves m
 WHERE r.id = rp.role_id AND w.id = r.workspace_id AND w.kind = m.from_kind AND rp.permission_key = m.from_key;
-- A renamed key leaves the catalogue; permission_moves answers for it from now on.
DELETE FROM public.app_permission_catalog c USING wa_moves m
 WHERE c.key = m.from_key AND m.to_key <> m.from_key;
-- A key that kept its name now belongs to this workspace.
UPDATE public.app_permission_catalog SET workspace_kind = 'whatsapp', sort = 21 WHERE key = 'whatsapp.lines.order';
UPDATE public.app_permission_catalog SET workspace_kind = 'whatsapp', sort = 22 WHERE key = 'whatsapp.lines.cancel';
UPDATE public.app_permission_catalog SET workspace_kind = 'whatsapp', sort = 23 WHERE key = 'whatsapp.official.connect';
UPDATE public.app_permission_catalog SET workspace_kind = 'whatsapp', sort = 30 WHERE key = 'whatsapp.usage.view';

NOTIFY pgrst, 'reload schema';
COMMIT;
