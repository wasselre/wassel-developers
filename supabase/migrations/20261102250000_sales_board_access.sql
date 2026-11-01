-- The manager board (owner, 2026-11-02): one screen that joins Level Zero's measures and the
-- Command Center. This file holds what the rest stands on: the permissions, the alarm and target
-- tables, and the scope helper. docs/sales/manager-board.md describes the whole thing.
--
-- Every zone has its own key, and the role picks own, team or all. Seeded so nobody loses access:
-- whoever held workspace.reports.view (the old Sales Overview) gets every zone with all; everyone
-- else who works follow-ups gets the zones with own. The Deals zone keeps its own key, deals.view
-- (20261102100200_deals_permission.sql), and the section opens for any zone a person holds.
--
-- Alarm rules and targets are workspace settings, edited by holders of board.settings.manage.
-- Nothing here decides access by a role's name, an owner flag or an administrator flag.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('board.attention.view', 'sales', true, false, 'Manager board: what needs attention now', 'لوحة المدير: ما يحتاج انتباهك الآن', 90),
 ('board.performance.view', 'sales', true, false, 'Manager board: pipeline and measures', 'لوحة المدير: مسار البيع والمؤشرات', 91),
 ('board.alarms.view', 'sales', true, false, 'Manager board: alarms', 'لوحة المدير: التنبيهات', 92),
 ('board.alarms.answer', 'sales', true, false, 'Give an exception or dispute an alarm', 'تقديم استثناء أو اعتراض على تنبيه', 93),
 ('board.alarms.rule', 'sales', false, false, 'Rule on alarm disputes and exceptions', 'الحكم في اعتراضات التنبيهات واستثناءاتها', 94),
 ('board.settings.manage', 'sales', false, false, 'Set alarm rules and sales targets', 'ضبط قواعد التنبيهات وأهداف المبيعات', 95)
ON CONFLICT (key) DO NOTHING;

-- The zones: all to whoever opened the old overview, own to whoever works follow-ups.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, k.key,
  CASE WHEN EXISTS (SELECT 1 FROM public.app_workspace_role_permissions x WHERE x.role_id = r.id AND x.permission_key = 'workspace.reports.view')
       THEN 'all' ELSE 'own' END
FROM public.app_workspace_roles r
CROSS JOIN (VALUES ('board.attention.view'), ('board.performance.view'), ('board.alarms.view'), ('board.alarms.answer')) k(key)
WHERE r.workspace_id = app_private.workspace_of_kind('sales')
  AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions x
               WHERE x.role_id = r.id AND x.permission_key IN ('workspace.reports.view', 'followups.view'))
ON CONFLICT DO NOTHING;

-- Ruling and settings go to the roles that configure the Sales workspace.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, k.key, 'all'
FROM public.app_workspace_roles r
CROSS JOIN (VALUES ('board.alarms.rule'), ('board.settings.manage')) k(key)
WHERE r.workspace_id = app_private.workspace_of_kind('sales')
  AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions x WHERE x.role_id = r.id AND x.permission_key = 'workspace.settings.manage')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- settings
-- One row per rule. threshold is in unit; escalate_after_minutes counts covered time from the
-- moment the alarm opened, and NULL means it never escalates by time.
CREATE TABLE public.app_sales_alarm_rules (
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id) ON DELETE CASCADE,
  rule text NOT NULL CHECK (rule ~ '^[a-z_]{3,40}$'),
  enabled boolean NOT NULL DEFAULT true,
  threshold integer NOT NULL CHECK (threshold BETWEEN 0 AND 100000),
  unit text NOT NULL CHECK (unit IN ('minutes', 'hours', 'days', 'times')),
  urgency text NOT NULL CHECK (urgency IN ('now', 'today', 'watch', 'system')),
  escalate_after_minutes integer CHECK (escalate_after_minutes IS NULL OR escalate_after_minutes BETWEEN 0 AND 100000),
  sort integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  PRIMARY KEY (workspace_id, rule)
);
INSERT INTO public.app_sales_alarm_rules(workspace_id, rule, threshold, unit, urgency, escalate_after_minutes, sort)
SELECT w.id, v.rule, v.threshold, v.unit, v.urgency, v.escalate, v.sort
FROM public.app_workspaces w
CROSS JOIN (VALUES
  ('customer_waiting', 0, 'minutes', 'now', 60, 10),
  ('missed_call', 0, 'minutes', 'now', 60, 20),
  ('new_lead_waiting', 0, 'minutes', 'now', 60, 30),
  ('task_overdue', 24, 'hours', 'today', 480, 40),
  ('task_postponed', 3, 'times', 'today', 0, 50),
  ('visit_result_missing', 3, 'hours', 'today', 480, 60),
  ('no_next_step', 60, 'minutes', 'today', 480, 70),
  ('reservation_hold_ending', 3, 'days', 'now', 60, 80),
  ('reservation_unconfirmed', 2, 'hours', 'now', 60, 90),
  ('financing_decision', 0, 'minutes', 'now', 480, 100),
  ('financing_stalled', 7, 'days', 'today', 480, 110),
  ('transfer_overdue', 0, 'minutes', 'now', 480, 120),
  ('handover_overdue', 0, 'minutes', 'now', 480, 130),
  ('handover_unplanned', 3, 'days', 'today', 480, 140),
  ('refund_pending', 3, 'days', 'today', 480, 150),
  ('deal_stalled', 7, 'days', 'today', 480, 160),
  ('contact_unlinked', 7, 'days', 'today', NULL, 170)
) v(rule, threshold, unit, urgency, escalate, sort)
WHERE w.kind = 'sales'
ON CONFLICT DO NOTHING;

-- answers_enabled keeps exceptions and disputes out of sight until a company wants them.
CREATE TABLE public.app_sales_board_state (
  workspace_id uuid PRIMARY KEY REFERENCES public.app_workspaces(id) ON DELETE CASCADE,
  answers_enabled boolean NOT NULL DEFAULT false,
  repeat_alarms integer NOT NULL DEFAULT 3 CHECK (repeat_alarms BETWEEN 0 AND 50),
  repeat_days integer NOT NULL DEFAULT 14 CHECK (repeat_days BETWEEN 1 AND 90),
  dispute_exclusion_days integer NOT NULL DEFAULT 30 CHECK (dispute_exclusion_days BETWEEN 1 AND 365),
  exception_max_days integer NOT NULL DEFAULT 31 CHECK (exception_max_days BETWEEN 1 AND 365),
  last_sweep_at timestamptz,
  last_result jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
INSERT INTO public.app_sales_board_state(workspace_id) SELECT id FROM public.app_workspaces WHERE kind = 'sales' ON CONFLICT DO NOTHING;

-- One target per metric and subject. A count is per month; a pct is a percentage.
CREATE TABLE public.app_sales_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id) ON DELETE CASCADE,
  metric text NOT NULL,
  subject text NOT NULL CHECK (subject IN ('team', 'role', 'person')),
  role_id uuid REFERENCES public.app_workspace_roles(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  value numeric NOT NULL CHECK (value >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  CHECK ((subject = 'team' AND role_id IS NULL AND user_id IS NULL)
      OR (subject = 'role' AND role_id IS NOT NULL AND user_id IS NULL)
      OR (subject = 'person' AND user_id IS NOT NULL AND role_id IS NULL))
);
CREATE UNIQUE INDEX app_sales_targets_one ON public.app_sales_targets
  (workspace_id, metric, subject, coalesce(role_id, user_id, '00000000-0000-0000-0000-000000000000'::uuid));
INSERT INTO public.app_sales_targets(workspace_id, metric, subject, value)
SELECT w.id, v.metric, 'team', v.value FROM public.app_workspaces w
CROSS JOIN (VALUES ('tasks_on_time', 95), ('attendance', 80)) v(metric, value)
WHERE w.kind = 'sales'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- alarms
CREATE TABLE public.app_sales_alarms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id) ON DELETE CASCADE,
  rule text NOT NULL,
  dedup_key text NOT NULL,
  client_id uuid,
  subject_type text NOT NULL,
  subject_id text,
  owner_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  urgency text NOT NULL CHECK (urgency IN ('now', 'today', 'watch', 'system')),
  is_deal boolean NOT NULL DEFAULT false,
  occurred_at timestamptz,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'snoozed', 'disputed', 'closed')),
  opened_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  seen_count integer NOT NULL DEFAULT 1,
  reopened_at timestamptz,
  closed_at timestamptz,
  closed_kind text CHECK (closed_kind IS NULL OR closed_kind IN ('cleared', 'dispute_accepted', 'rule_off')),
  fix jsonb,
  exception_reason text,
  exception_note text,
  exception_until timestamptz,
  exception_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  exception_at timestamptz,
  exception_ruling text CHECK (exception_ruling IS NULL OR exception_ruling IN ('approved', 'rejected')),
  exception_ruling_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  exception_ruling_at timestamptz,
  dispute_reason text,
  dispute_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  dispute_at timestamptz,
  ruling text CHECK (ruling IS NULL OR ruling IN ('accepted', 'stands')),
  ruling_note text,
  ruling_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ruling_at timestamptz,
  escalated_at timestamptz,
  escalation_reason text,
  escalation_notified_at timestamptz
);
COMMENT ON TABLE public.app_sales_alarms IS 'The manager board''s alarms. Opened, refreshed and closed by app_private.board_sweep from board_alarm_conditions; answers and rulings only through app_sales_alarm_action.';
CREATE UNIQUE INDEX app_sales_alarms_open_key ON public.app_sales_alarms(workspace_id, dedup_key) WHERE status <> 'closed';
CREATE INDEX app_sales_alarms_status ON public.app_sales_alarms(workspace_id, status, urgency);
CREATE INDEX app_sales_alarms_owner ON public.app_sales_alarms(owner_user_id) WHERE status <> 'closed';
CREATE INDEX app_sales_alarms_client ON public.app_sales_alarms(client_id, opened_at DESC);
CREATE INDEX app_sales_alarms_closed ON public.app_sales_alarms(workspace_id, closed_at DESC) WHERE status = 'closed';

-- An accepted dispute: the rule skips that alarm's key until the date.
CREATE TABLE public.app_sales_alarm_exclusions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id) ON DELETE CASCADE,
  rule text NOT NULL,
  dedup_key text NOT NULL,
  until timestamptz NOT NULL,
  reason text,
  alarm_id uuid REFERENCES public.app_sales_alarms(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_sales_alarm_exclusions_key ON public.app_sales_alarm_exclusions(workspace_id, dedup_key, until);

-- Reads and writes go only through the functions.
DO $tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_sales_alarm_rules', 'app_sales_board_state', 'app_sales_targets', 'app_sales_alarms', 'app_sales_alarm_exclusions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $tables$;

-- ---------------------------------------------------------------- whose work a zone shows
-- NULL means everyone. A person may be picked only inside the caller's own scope, so nobody can
-- read past it by asking for someone else. Refusals are WS403.
CREATE FUNCTION app_private.board_people(p_key text, p_person uuid DEFAULT NULL) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE s text := app_private.can('sales', p_key); me uuid := app_private.app_user_id(); people uuid[];
BEGIN
  IF s = 'none' THEN RAISE EXCEPTION 'Permission required: %', p_key USING ERRCODE = 'WS403'; END IF;
  IF s = 'all' THEN people := NULL;
  ELSIF s = 'team' THEN people := ARRAY(SELECT x FROM app_private.team_user_ids(app_private.workspace_of_kind('sales')) x);
  ELSE people := ARRAY[me];
  END IF;
  IF p_person IS NULL THEN RETURN people; END IF;
  IF people IS NOT NULL AND NOT p_person = ANY (people) THEN
    RAISE EXCEPTION 'That person is outside your view' USING ERRCODE = 'WS403';
  END IF;
  RETURN ARRAY[p_person];
END $$;
REVOKE ALL ON FUNCTION app_private.board_people(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.board_people(text, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
