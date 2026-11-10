-- Shared groundwork: the file rules of handoffs work out each type's scopes once per check (review round 10,
-- R15-B-1; docs/shared-groundwork.md). The rules themselves are unchanged (D-4, D-5/D-5a, D-6, D-7, kept papers).
--
-- Before, file_groundwork_visible and file_groundwork_named_visible ran handoff_row_visible (three permission
-- lookups) for every handoff naming the file: one file named in 200 handoffs took 2.6 s for a receiver at 'own'.
-- Now the types among the file's open handoffs get their scopes and teams once (materialized), and each handoff
-- is tested with plain lookups (handoff_reached), as the list does (20261111140450).
--
-- Replaces two functions. No table, data or read rule changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.file_groundwork_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH hs AS MATERIALIZED (
    SELECT h FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
     WHERE hf.file_id = p_file AND app_private.handoff_files_open(h)),
  me AS MATERIALIZED (SELECT auth.uid() IS NULL OR app_private.is_system_owner() AS any_handoff, app_private.app_user_id() AS id),
  tr AS MATERIALIZED (
    SELECT t.key AS type, x.s_from, x.s_to, x.s_manual,
           CASE WHEN 'team' IN (x.s_from, x.s_manual) THEN app_private.handoff_team(t.from_kind) END AS team_from,
           CASE WHEN x.s_to = 'team' THEN app_private.handoff_team(t.to_kind) END AS team_to
      FROM public.app_handoff_types t
      CROSS JOIN LATERAL (SELECT app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
                                 app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
                                 app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual) x
     WHERE NOT (SELECT any_handoff FROM me) AND t.key IN (SELECT (hs.h).type FROM hs))
  SELECT app_private.file_kept_by(p_file) IS NULL AND (
    (EXISTS (SELECT 1 FROM hs) AND (SELECT any_handoff FROM me))
    OR EXISTS (SELECT 1 FROM hs JOIN tr ON tr.type = (hs.h).type CROSS JOIN me
                WHERE app_private.handoff_reached(hs.h, tr.s_from, me.id, tr.team_from)
                   OR app_private.handoff_reached(hs.h, tr.s_to, me.id, tr.team_to)
                   OR app_private.handoff_reached(hs.h, tr.s_manual, me.id, tr.team_from))
    OR (EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
        AND app_private.has('finance', 'finance.payees.bank'))) $$;

-- Named papers: never from Legal or HR, never one they keep; bank evidence only as a bank letter (D-7).
CREATE OR REPLACE FUNCTION app_private.file_groundwork_named_visible(p_file uuid, p_document_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH hs AS MATERIALIZED (
    SELECT h FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
      JOIN public.app_handoff_types t ON t.key = h.type
     WHERE hf.file_id = p_file AND t.from_kind NOT IN ('legal', 'hr') AND app_private.handoff_files_open(h)),
  me AS MATERIALIZED (SELECT auth.uid() IS NULL OR app_private.is_system_owner() AS any_handoff, app_private.app_user_id() AS id),
  tr AS MATERIALIZED (
    SELECT t.key AS type, x.s_from, x.s_to, x.s_manual,
           CASE WHEN 'team' IN (x.s_from, x.s_manual) THEN app_private.handoff_team(t.from_kind) END AS team_from,
           CASE WHEN x.s_to = 'team' THEN app_private.handoff_team(t.to_kind) END AS team_to
      FROM public.app_handoff_types t
      CROSS JOIN LATERAL (SELECT app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
                                 app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
                                 app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual) x
     WHERE NOT (SELECT any_handoff FROM me) AND t.key IN (SELECT (hs.h).type FROM hs))
  SELECT app_private.file_kept_by(p_file) IS NULL AND (
    (EXISTS (SELECT 1 FROM hs) AND (SELECT any_handoff FROM me))
    OR EXISTS (SELECT 1 FROM hs JOIN tr ON tr.type = (hs.h).type CROSS JOIN me
                WHERE app_private.handoff_reached(hs.h, tr.s_from, me.id, tr.team_from)
                   OR app_private.handoff_reached(hs.h, tr.s_to, me.id, tr.team_to)
                   OR app_private.handoff_reached(hs.h, tr.s_manual, me.id, tr.team_from))
    OR (p_document_type = 'bank_letter'
        AND EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
        AND app_private.has('finance', 'finance.payees.bank'))) $$;

-- Read rules on public.files run as the reader, so both stay callable by signed-in people (as before).
REVOKE ALL ON FUNCTION app_private.file_groundwork_visible(uuid), app_private.file_groundwork_named_visible(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_groundwork_visible(uuid), app_private.file_groundwork_named_visible(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
