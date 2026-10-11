-- Owner decisions, 2026-10-11 (docs/manychat-signals.md, "Go-live configuration").
-- Run once, after migration 20261011093000, in one transaction. Each change is
-- visible and reversible in Settings → Workspaces → Sales.
--  1. No automatic tasks for old clients: the backstop ("no next action") and
--     the weekly quality reviews are off. Tasks come from what clients do
--     (a message, a missed call, a request) and from new clients' first call.
--  2. Official WhatsApp outside the hours: due 30 minutes after opening
--     (Sun–Thu 08:30, Fri–Sat 16:30).
--  3. Ahmed (a.alnumani@alkhoyool.com) gets all the work: the other members
--     stay in their roles but are unavailable for assignment and off the duty
--     roster; Ahmed's Maqsam account is linked (calls credited to him).
BEGIN;
DO $cfg$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ahmed uuid; u uuid; r record;
BEGIN
  SELECT id INTO ahmed FROM public.users WHERE lower(email) = 'a.alnumani@alkhoyool.com' AND is_active;
  IF ws IS NULL OR ahmed IS NULL THEN RAISE EXCEPTION 'Sales workspace or Ahmed not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = ws AND m.user_id = ahmed AND m.status = 'active') THEN
    RAISE EXCEPTION 'Ahmed is not an active Sales member'; END IF;

  -- 1. Automatic tasks for old clients off.
  UPDATE public.alk_sales_policy SET config = config || jsonb_build_object('backstop_enabled', false) WHERE id;
  INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
  SELECT catalog, NULL, 'Go-live 2026-10-11: backstop off (no automatic tasks for old clients)' FROM public.alk_sales_policy WHERE id;
  UPDATE public.alk_workspaces SET settings = jsonb_set(settings, '{quality,enabled}', 'false'::jsonb), updated_at = now() WHERE id = ws;

  -- 2. Official WhatsApp outside the hours: 30 minutes after opening.
  UPDATE public.alk_service_rules SET outside = jsonb_set(outside, '{after_open_minutes}', '30'::jsonb), updated_at = now()
   WHERE workspace_id = ws AND what = 'message_reply' AND enabled;
  INSERT INTO public.alk_service_rule_versions(workspace_id, rules, saved_by, note)
  SELECT ws, jsonb_agg(to_jsonb(s) ORDER BY s.sort), NULL, 'Go-live 2026-10-11: official WhatsApp due 30 min after opening (08:30 / 16:30)'
    FROM public.alk_service_rules s WHERE s.workspace_id = ws;

  -- 3. All work to Ahmed.
  INSERT INTO public.alk_sales_agents(user_id, role, available) VALUES (ahmed, 'agent', true)
  ON CONFLICT (user_id) DO UPDATE SET available = true;
  FOR r IN SELECT DISTINCT m.user_id FROM public.alk_workspace_members m WHERE m.workspace_id = ws AND m.status = 'active' AND m.user_id <> ahmed LOOP
    INSERT INTO public.alk_sales_agents(user_id, role, available) VALUES (r.user_id, 'agent', false)
    ON CONFLICT (user_id) DO UPDATE SET available = false;
    IF NOT EXISTS (SELECT 1 FROM public.alk_member_schedules s WHERE s.workspace_id = ws AND s.user_id = r.user_id AND s.mode = 'off'
                    AND s.note = 'Go-live 2026-10-11: Ahmed takes all the work') THEN
      INSERT INTO public.alk_member_schedules(workspace_id, user_id, mode, days, start_time, end_time, note)
      VALUES (ws, r.user_id, 'off', ARRAY[0,1,2,3,4,5,6]::smallint[], '00:00', '24:00', 'Go-live 2026-10-11: Ahmed takes all the work');
    END IF;
  END LOOP;
  INSERT INTO public.alk_member_profiles(workspace_id, user_id, manychat_email) VALUES (ws, ahmed, 'a.alnumani@alkhoyool.com')
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET manychat_email = coalesce(alk_member_profiles.manychat_email, excluded.manychat_email), updated_at = now();
  INSERT INTO public.alk_maqsam_voice_agents(user_id, provider_email, enabled) VALUES (ahmed, 'a.alnumani@alkhoyool.com', true)
  ON CONFLICT (user_id) DO UPDATE SET provider_email = excluded.provider_email, enabled = true;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (NULL, ws, 'go_live_configuration', jsonb_build_object('backstop', false, 'quality', false, 'whatsapp_after_open_minutes', 30, 'all_work_to', ahmed));
END $cfg$;
COMMIT;
