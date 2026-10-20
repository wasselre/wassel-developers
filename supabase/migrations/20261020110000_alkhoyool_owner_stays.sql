-- A client's owner stays put (owner, 2026-10-20).
--
-- recalc_client_derived_data (inherited; merged into every client save by
-- records_fill_client_next_action) set client_owner to the rep of the
-- client's latest task. So whenever a task went to someone else (overflow
-- when the owner is at capacity, absence cover, a reassignment), the next
-- client update silently moved the client: 51 owner changes since the change
-- history began on 2026-10-15, against the rule that only a sales manager
-- transfers ownership. The owner is now filled from tasks only while the
-- client has none; allocation and the new-client save still set it then.
-- A walk-in client created from a visit therefore stays with the rep who
-- recorded it (sales_save sets the actor for «سجل فقط» clients).
--
-- Data (owner decision):
--  - the clients whose tasks were moved from Yousef Saleh to Ahmed for
--    2026-10-19 and that the rule then gave to Ahmed go back to Yousef;
--  - every other client whose owner changed between two people goes back to
--    its earliest owner in the change history, when that owner is an active
--    member of the sales team (the imported names-only reps are not: those
--    clients keep their current owner).
-- Each restored client carries owner_restored {from, to, at, reason}.
--
-- recalc_client_derived_data is the live definition (md5 6fdbe687…) with
-- only the owner clause changed.
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));

CREATE OR REPLACE FUNCTION public.recalc_client_derived_data(p_client_id uuid, p_stage text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_followups uuid := public._sales_followups_model_id();
  v_clients   uuid := public._sales_clients_model_id();
  v_calls     uuid := (SELECT id FROM public.models WHERE name = 'phone_calls' LIMIT 1);
  v_chats     uuid := (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1);
  v_cid  text := p_client_id::text;
  v_stage text := p_stage;
  v_na   record;
  v_next_id text; v_next_type text; v_next_due text;
  v_last timestamptz;
  v_lost_reason text; v_lost_at text;
  v_lifecycle text;
  v_terminal boolean;
  v_lost boolean;
  v_owner text;
BEGIN
  IF v_followups IS NULL OR v_clients IS NULL THEN RETURN '{}'::jsonb; END IF;

  IF v_stage IS NULL THEN
    SELECT data->>'client_stage' INTO v_stage FROM public.records WHERE id = p_client_id;
  END IF;
  v_terminal := v_stage IN ('خاسر', 'غير مؤهل', 'مغلق ناجح', 'يريد إيجار');
  v_lost     := v_stage IN ('خاسر', 'غير مؤهل');

  SELECT f.id, f.data->>'scheduled_datetime' AS due, public._followup_next_action_type(f.data) AS nat
  INTO v_na
  FROM public.records f
  WHERE f.model_id = v_followups
    AND public._followup_client_id_of(f.data) = v_cid
    AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
  ORDER BY public.try_timestamptz(f.data->>'scheduled_datetime') ASC NULLS LAST, f.created_at ASC
  LIMIT 1;
  IF v_na.id IS NOT NULL THEN
    v_next_id := v_na.id::text; v_next_type := v_na.nat; v_next_due := v_na.due;
  END IF;

  SELECT GREATEST(
    (SELECT max(public.try_timestamptz(f.data->>'actual_datetime')) FROM public.records f
       WHERE f.model_id = v_followups AND public._followup_client_id_of(f.data) = v_cid),
    (SELECT max(public.try_timestamptz(c.data->>'call_time')) FROM public.records c
       WHERE v_calls IS NOT NULL AND c.model_id = v_calls AND public._link_client_id_of(c.data) = v_cid),
    (SELECT max(public.try_timestamptz(ch.data->>'last_message_at')) FROM public.records ch
       WHERE v_chats IS NOT NULL AND ch.model_id = v_chats AND public._link_client_id_of(ch.data) = v_cid)
  ) INTO v_last;

  SELECT CASE WHEN jsonb_typeof(f.data->'sales_rep') = 'array'
              THEN nullif(f.data->'sales_rep'->>0, '')
              ELSE nullif(f.data->>'sales_rep', '') END
  INTO v_owner
  FROM public.records f
  WHERE f.model_id = v_followups
    AND public._followup_client_id_of(f.data) = v_cid
    AND (CASE WHEN jsonb_typeof(f.data->'sales_rep') = 'array'
              THEN nullif(f.data->'sales_rep'->>0, '')
              ELSE nullif(f.data->>'sales_rep', '') END) IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id::text = (CASE WHEN jsonb_typeof(f.data->'sales_rep') = 'array'
                               THEN nullif(f.data->'sales_rep'->>0, '')
                               ELSE nullif(f.data->>'sales_rep', '') END)
        AND u.is_active = false
    )
  ORDER BY f.created_at DESC, public.try_timestamptz(f.data->>'scheduled_datetime') DESC NULLS LAST
  LIMIT 1;

  IF v_lost THEN
    SELECT f.data->>'lost_reason',
           COALESCE(nullif(f.data->>'actual_datetime',''), to_char(f.created_at, 'YYYY-MM-DD"T"HH24:MI:SS'))
    INTO v_lost_reason, v_lost_at
    FROM public.records f
    WHERE f.model_id = v_followups
      AND public._followup_client_id_of(f.data) = v_cid
      AND nullif(f.data->>'lost_reason','') IS NOT NULL
    ORDER BY public.try_timestamptz(COALESCE(nullif(f.data->>'actual_datetime',''), f.created_at::text)) DESC NULLS LAST,
             f.created_at DESC
    LIMIT 1;

    IF v_lost_at IS NULL THEN
      SELECT f.data->>'actual_datetime' INTO v_lost_at
      FROM public.records f
      WHERE f.model_id = v_followups
        AND public._followup_client_id_of(f.data) = v_cid
        AND nullif(f.data->>'actual_datetime','') IS NOT NULL
      ORDER BY public.try_timestamptz(f.data->>'actual_datetime') DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_stage = 'طلب غير مجاب' THEN
    v_lifecycle := 'searching';
  ELSIF v_terminal THEN
    v_lifecycle := 'closed';
  ELSIF v_next_id IS NULL THEN
    v_lifecycle := 'no_next_action';
  ELSIF public.try_timestamptz(v_next_due) IS NOT NULL AND public.try_timestamptz(v_next_due) < now() THEN
    v_lifecycle := 'overdue';
  ELSE
    v_lifecycle := 'on_track';
  END IF;

  RETURN jsonb_build_object(
    'next_followup_id',   v_next_id,
    'next_action_type',   v_next_type,
    'next_action_due_at', v_next_due,
    'last_activity_at',   to_jsonb(v_last),
    'lifecycle_health',   v_lifecycle,
    'lost_reason',        v_lost_reason,
    'lost_at',            v_lost_at
  )
  -- The client's owner is filled from its tasks only while it has none
  -- (owner, 2026-10-20): a task given to someone else (overflow, cover, a
  -- reassignment) no longer moves the client. Transfers are a manager's.
  || CASE WHEN v_owner IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.records r WHERE r.id = p_client_id
               AND nullif(CASE WHEN jsonb_typeof(r.data->'client_owner') = 'array' THEN r.data->'client_owner'->>0 ELSE r.data->>'client_owner' END, '') IS NOT NULL)
          THEN jsonb_build_object('client_owner', v_owner)
          ELSE '{}'::jsonb END;
END;
$function$;

-- Restore as a sales manager (the client guard allows only a manager to
-- change an owner): the system administrator account.
SELECT set_config('request.jwt.claims', json_build_object('sub', u.auth_uid, 'role', 'authenticated')::text, true)
  FROM public.users u WHERE u.id = 'a211f201-2e42-4827-a2f0-f6009094040c';

DO $restore$
DECLARE r record; n int := 0; ws uuid := alkhoyool_private.workspace_of_kind('sales');
  yousef text := 'c7d0ce83-f1f2-5635-8047-78a290cb5883'; ahmed text := 'e712aea5-3665-552a-874e-cd2a6ab47368';
BEGIN
  IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'The restore must run as a sales manager'; END IF;
  FOR r IN
    WITH flips AS (
      SELECT h.record_id AS cid, h.at, h.before->>'client_owner' AS b FROM public.alk_record_history h
       WHERE h.model_name = 'clients' AND 'client_owner' = ANY (h.changed) AND h.op = 'update'
         AND coalesce(h.before->>'client_owner', '') <> '' AND coalesce(h.after->>'client_owner', '') <> ''
         AND h.before->>'client_owner' <> h.after->>'client_owner'),
    earliest AS (SELECT DISTINCT ON (cid) cid, b FROM flips ORDER BY cid, at),
    moved AS (SELECT DISTINCT alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'client_id')) AS cid
                FROM public.records t WHERE t.data->>'reassigned_for_day' = '2026-10-19' AND t.data->>'rep_before' = yousef)
    SELECT e.cid, alkhoyool_private.sales_id(c.data->'client_owner') AS cur,
      CASE WHEN e.cid IN (SELECT cid FROM moved) AND alkhoyool_private.sales_id(c.data->'client_owner') = ahmed THEN yousef
           WHEN EXISTS (SELECT 1 FROM public.alk_workspace_members m JOIN public.users u ON u.id = m.user_id
                         WHERE m.workspace_id = ws AND m.user_id::text = e.b AND m.status = 'active' AND u.is_active) THEN e.b END AS target,
      CASE WHEN e.cid IN (SELECT cid FROM moved) AND alkhoyool_private.sales_id(c.data->'client_owner') = ahmed THEN 'exception_2026-10-19' ELSE 'earliest_owner' END AS reason
      FROM earliest e JOIN public.records c ON c.id = e.cid
  LOOP
    CONTINUE WHEN r.target IS NULL OR r.target = r.cur;
    UPDATE public.records SET data = data || jsonb_build_object('client_owner', r.target,
        'owner_restored', jsonb_build_object('from', r.cur, 'to', r.target, 'at', now(), 'reason', r.reason))
     WHERE id = r.cid;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Client owners restored: %', n;
END $restore$;

COMMIT;
