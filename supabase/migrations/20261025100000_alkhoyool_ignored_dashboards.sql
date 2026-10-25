-- Clients tagged «تجاهل» in ManyChat (not qualified) are never counted in any
-- dashboard (owner, 2026-10-20). 20261020150000 covered the dashboard cards,
-- paid ads and the key numbers; this covers the rest of the home page's tabs:
--
-- 1. «ملخص اليوم» (alk_home_now, alk_home_period, home_metrics): every client
--    set leaves them out (the clients list, missed calls, visits, the tasks per
--    person, reached/booked/visits/reserved, project interest), and so do the
--    bot signals of an ignored ManyChat contact. A person's calls (call_logs)
--    leave out calls with an ignored client's phone.
-- 2. The WhatsApp report (alkhoyool_whatsapp_insights and its evidence): the
--    messages and contact origins it is built from leave out ignored contacts.
-- 3. alk_dashboard_ignored(): the ignored client ids and their phones, for the
--    calls and sales results reports, which count in the browser.
--
-- The test is the same as alkhoyool_private.dashboard_ignored(client). Large
-- sets use it as a set (x NOT IN dashboard_ignored_clients(), hashed once per
-- query): Postgres never inlines a SQL function with a subquery, so the per-row
-- test cost about 20 µs a row (+0.25 s for «ملخص اليوم» over 11,640 clients).
-- Measured live 20 October (rolled back, warm): alk_home_now 0.19 s (0.21
-- before), the week 2.5 s (2.4-3.4), the 30-day WhatsApp report 0.37 s (0.4-0.7),
-- alk_dashboard_ignored 36 ms for 534 clients and 535 phones.
--
-- The function bodies are patched as they are when this runs (the shift-based
-- late rule, 20261020200000, rewrote alk_home_now and alk_home_period; every
-- anchor below is in both versions). Each patch is skipped when the function
-- already has the test, so this file can be run again: if a later migration
-- rewrites one of them whole, run this file once more to put the test back.
--
-- Written 20 October as 20261020180000; released 25 October under this number,
-- after the shift-based late rule (20261020200000), with 20261025110000 and
-- 20261025120000 (test numbers are left out the same way).

BEGIN;

-- dashboard_ignored(client) as a set: the clients whose ManyChat contact carries «تجاهل» now
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored_clients() RETURNS SETOF uuid
LANGUAGE sql STABLE
AS $$
  SELECT l.client_id FROM public.alkhoyool_manychat_client_links l
    JOIN public.alk_manychat_ignored i ON i.contact_id = l.contact_id AND i.removed_at IS NULL
   WHERE l.account_id = '1569714' AND l.client_id IS NOT NULL
$$;

-- The ignored ManyChat contacts. Administrators and Sales members only, so the
-- WhatsApp report, which runs as the caller, can use it.
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored_contacts() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  SELECT i.contact_id FROM public.alk_manychat_ignored i
   WHERE i.removed_at IS NULL AND (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_member())
$$;

-- Their phones as 966XXXXXXXXX: the ManyChat contact's, the matched one and the
-- linked client's. The normalization is public.ksa_phone_canon written inline:
-- the function itself took 0.54 s for these 2,700 values, inline 35 ms.
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored_phones() RETURNS SETOF text
LANGUAGE sql STABLE
AS $$
  SELECT DISTINCT z.p
    FROM public.alk_manychat_ignored i
    LEFT JOIN public.alkhoyool_manychat_contacts c ON c.account_id = '1569714' AND c.contact_id = i.contact_id
    LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = '1569714' AND l.contact_id = i.contact_id
    LEFT JOIN public.records r ON r.id = l.client_id,
    LATERAL unnest(ARRAY[c.phone, c.whatsapp_id, l.matched_phone, r.data->>'phone_number', r.data->>'other_phone']) raw(v),
    LATERAL (SELECT regexp_replace(regexp_replace(coalesce(raw.v, ''), '\D', '', 'g'), '^00', '') AS d) a,
    LATERAL (SELECT CASE WHEN a.d ~ '^966' THEN a.d WHEN a.d ~ '^0' THEN '966' || substr(a.d, 2)
                         WHEN length(a.d) = 9 THEN '966' || a.d ELSE a.d END AS p) z
   WHERE i.removed_at IS NULL AND length(z.p) >= 9
$$;

-- For the reports counted in the browser: { clients: [ids], phones: ["9665…"] }.
CREATE OR REPLACE FUNCTION public.alk_dashboard_ignored() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  RETURN jsonb_build_object(
    'clients', coalesce((SELECT jsonb_agg(DISTINCT c) FROM alkhoyool_private.dashboard_ignored_clients() c), '[]'),
    'phones', coalesce((SELECT jsonb_agg(p) FROM alkhoyool_private.dashboard_ignored_phones() p), '[]'));
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.dashboard_ignored_clients(), alkhoyool_private.dashboard_ignored_contacts(),
  alkhoyool_private.dashboard_ignored_phones(), public.alk_dashboard_ignored() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.dashboard_ignored_clients(), alkhoyool_private.dashboard_ignored_phones() TO service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.dashboard_ignored_contacts(), public.alk_dashboard_ignored() TO authenticated, service_role;

-- Replaces each anchor, which must appear exactly once, and re-creates the function.
CREATE FUNCTION pg_temp.ignored_patch(p_fn regprocedure, p_marker text, p_edits text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE src text := pg_get_functiondef(p_fn); i integer; n integer;
BEGIN
  IF position(p_marker IN src) > 0 THEN RAISE NOTICE '% already leaves out «تجاهل»', p_fn; RETURN; END IF;
  FOR i IN 1 .. array_length(p_edits, 1) / 2 LOOP
    n := (length(src) - length(replace(src, p_edits[2 * i - 1], ''))) / length(p_edits[2 * i - 1]);
    IF n <> 1 THEN RAISE EXCEPTION '%: anchor found % times: %', p_fn, n, p_edits[2 * i - 1]; END IF;
    src := replace(src, p_edits[2 * i - 1], p_edits[2 * i]);
  END LOOP;
  EXECUTE src;
END $$;

-- what needs attention now (overdue, waiting, no task and hot all join the clients list)
SELECT pg_temp.ignored_patch('public.alk_home_now()', 'dashboard_ignored', ARRAY[
  $a$coalesce(r.data->>'is_retired', 'false') <> 'true'),$a$,
  $b$coalesce(r.data->>'is_retired', 'false') <> 'true'
       AND r.id NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_clients() x)),$b$,
  $a$WHERE k.outcome = 'missed'),$a$,
  $b$WHERE k.outcome = 'missed' AND NOT alkhoyool_private.dashboard_ignored(o.client_id)),$b$,
  $a$coalesce(e.meaning, '') <> 'campaign'),$a$,
  $b$coalesce(e.meaning, '') <> 'campaign'
       AND coalesce(e.contact_id, '') NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_contacts() x)),$b$,
  $a$e.meaning IN ('visit_request', 'sales_request', 'register_interest')$a$,
  $b$e.meaning IN ('visit_request', 'sales_request', 'register_interest')
       AND coalesce(e.contact_id, '') NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_contacts() x)$b$,
  $a$::date IN (today, today + 1))$a$,
  $b$::date IN (today, today + 1)
       AND NOT alkhoyool_private.dashboard_ignored(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'client_id'))))$b$]);

-- how today / the week went (new clients and their sources come from dashboard_group, already covered)
SELECT pg_temp.ignored_patch('public.alk_home_period(text)', 'dashboard_ignored', ARRAY[
  $a$FROM public.records t WHERE t.model_id = m_f),$a$,
  $b$FROM public.records t WHERE t.model_id = m_f
       AND coalesce(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')), '00000000-0000-0000-0000-000000000000')
           NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_clients() x)),$b$,
  $a$WHERE cl.agent_user_id IS NOT NULL AND$a$,
  $b$WHERE cl.agent_user_id IS NOT NULL
       AND coalesce(public.ksa_phone_canon(cl.contact_phone), '') NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_phones() x) AND$b$,
  $a$a.created_at >= p_from AND a.created_at < p_to),$a$,
  $b$a.created_at >= p_from AND a.created_at < p_to
       AND NOT alkhoyool_private.dashboard_ignored(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'client_id')))),$b$,
  $a$WHERE e.project_id IS NOT NULL AND e.at >= p_from AND e.at < p_to GROUP BY 1),$a$,
  $b$WHERE e.project_id IS NOT NULL AND e.at >= p_from AND e.at < p_to AND NOT alkhoyool_private.dashboard_ignored(e.client_id)
              AND coalesce(e.contact_id, '') NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_contacts() x) GROUP BY 1),$b$,
  $a$a.created_at >= p_from AND a.created_at < p_to GROUP BY 1),$a$,
  $b$a.created_at >= p_from AND a.created_at < p_to
              AND NOT alkhoyool_private.dashboard_ignored(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'client_id'))) GROUP BY 1),$b$,
  $a$WHERE v.model_id = m_v$a$,
  $b$WHERE v.model_id = m_v AND NOT alkhoyool_private.dashboard_ignored(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(v.data->'client_id')))$b$,
  $a$WHERE s.model_id = m_s AND$a$,
  $b$WHERE s.model_id = m_s AND NOT alkhoyool_private.dashboard_ignored(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(s.data->'client_id'))) AND$b$]);

-- reached / booked / visits / reserved
SELECT pg_temp.ignored_patch('alkhoyool_private.home_metrics(timestamptz, timestamptz, interval)', 'dashboard_ignored', ARRAY[
  $a$AND r.data->>'status' = 'completed'$a$,
  $b$AND r.data->>'status' = 'completed'
       AND coalesce(alkhoyool_private.as_uuid(public._link_client_id_of(r.data)), '00000000-0000-0000-0000-000000000000')
           NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_clients() x)$b$,
  $a$NOT IN ('', 'no_answer', 'no_response')),$a$,
  $b$NOT IN ('', 'no_answer', 'no_response')
       AND coalesce(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')), '00000000-0000-0000-0000-000000000000')
           NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_clients() x)),$b$,
  $a$mm.name IN ('appointments', 'visits', 'reservations'))$a$,
  $b$mm.name IN ('appointments', 'visits', 'reservations')
     WHERE NOT alkhoyool_private.dashboard_ignored(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(r.data->'client_id'))))$b$]);

-- the WhatsApp report: its messages and contact origins
SELECT pg_temp.ignored_patch('alkhoyool_private.whatsapp_insight_messages(timestamptz, timestamptz)', 'dashboard_ignored', ARRAY[
  $a$FROM alkhoyool_private.whatsapp_report_messages(p_start,p_end) m$a$,
  $b$FROM alkhoyool_private.whatsapp_report_messages(p_start,p_end) m
   WHERE coalesce(m.contact_id,'') NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_contacts() x)$b$]);
SELECT pg_temp.ignored_patch('alkhoyool_private.whatsapp_contact_origins(timestamptz, timestamptz)', 'dashboard_ignored', ARRAY[
  $a$AND i.occurred_at>=p_start AND i.occurred_at<p_end GROUP BY i.contact_id)$a$,
  $b$AND i.occurred_at>=p_start AND i.occurred_at<p_end
     AND i.contact_id NOT IN (SELECT x FROM alkhoyool_private.dashboard_ignored_contacts() x) GROUP BY i.contact_id)$b$]);

COMMIT;
