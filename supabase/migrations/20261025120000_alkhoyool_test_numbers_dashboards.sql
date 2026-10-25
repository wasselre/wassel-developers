-- Test numbers are never counted in any dashboard either (owner, 25 October 2026).
--
-- The test numbers are the list in Settings → Sales → «مهام الاتصال من البوت»
-- (alk_task_exclusions, 20261013230000): staff who test the bot and the phones
-- from their own numbers. Until now the list only kept their tasks and ad leads
-- out; the dashboards counted them. In the 7 days to 25 October, 10 of the 12
-- inbound calls in «الأهم» were test calls.
--
-- Dashboards leave a test number out exactly like a client tagged «تجاهل»
-- (20261025100000, 20261025110000): the one test, dashboard_ignored(client), and
-- its sets dashboard_ignored_clients(), _contacts() and _phones() now cover both.
-- So every card, «الأهم», «ملخص اليوم», paid ads, the WhatsApp report and the
-- calls and sales results reports (alk_dashboard_ignored) leave them out.
--
-- - A test client: their phone number is listed (found through the phone index).
--   A ManyChat contact is linked to a client by that client's phone, so it is the
--   same number. The clients' other phone is not looked at: on 25 October 5 of
--   11,689 clients had one, none listed, and reading it means reading every client.
-- - A test contact: their WhatsApp number is listed (also when no client has it),
--   or they are linked to a test client.
-- - Test phones: the listed numbers and the test clients' phones.
-- - «الأهم» also tests a call or a conversation by its own phone, because some
--   have no client (a test number that called before it was a client).
--
-- Removing a number from the list counts it again everywhere.
BEGIN;

-- A phone as 966XXXXXXXXX, exactly as public.ksa_phone_canon gives it, cheap
-- enough for every call and conversation: one expression without a search_path of
-- its own, so Postgres inlines it (ksa_phone_canon costs about 0.2 ms a call).
CREATE OR REPLACE FUNCTION alkhoyool_private.phone_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT nullif(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(
           coalesce(p, ''), '\D', '', 'g'), '^00', ''), '^(?!966)0', '966'), '^(?!966)(\d{9})$', '966\1'), '')
$$;

-- The clients on a test number: their phone number is listed (the phone index).
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_test_clients() RETURNS SETOF uuid
LANGUAGE sql STABLE
AS $$
  SELECT r.id FROM public.records r
   WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'clients')
     AND public.ksa_phone_canon(r.data->>'phone_number') IN (SELECT x.phone FROM public.alk_task_exclusions x)
$$;

-- The ManyChat contacts on a test number: their WhatsApp number is listed, or they are linked to a test client.
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_test_contacts() RETURNS SETOF text
LANGUAGE sql STABLE
AS $$
  SELECT c.contact_id FROM public.alkhoyool_manychat_contacts c
   WHERE c.account_id = '1569714' AND c.whatsapp_id IN (SELECT x.phone FROM public.alk_task_exclusions x)
  UNION
  SELECT l.contact_id FROM public.alkhoyool_manychat_client_links l
   WHERE l.account_id = '1569714' AND l.client_id IN (SELECT t FROM alkhoyool_private.dashboard_test_clients() t)
$$;

-- The one test: tagged «تجاهل», or a test client.
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT p_client IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links l
              JOIN public.alk_manychat_ignored i ON i.contact_id = l.contact_id AND i.removed_at IS NULL
             WHERE l.account_id = '1569714' AND l.client_id = p_client)
    OR p_client IN (SELECT t FROM alkhoyool_private.dashboard_test_clients() t))
$$;

-- The same as sets.
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored_clients() RETURNS SETOF uuid
LANGUAGE sql STABLE
AS $$
  SELECT l.client_id FROM public.alkhoyool_manychat_client_links l
    JOIN public.alk_manychat_ignored i ON i.contact_id = l.contact_id AND i.removed_at IS NULL
   WHERE l.account_id = '1569714' AND l.client_id IS NOT NULL
  UNION ALL
  SELECT t FROM alkhoyool_private.dashboard_test_clients() t
$$;

CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored_contacts() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  SELECT s.contact_id FROM (
    SELECT i.contact_id FROM public.alk_manychat_ignored i WHERE i.removed_at IS NULL
    UNION ALL
    SELECT t FROM alkhoyool_private.dashboard_test_contacts() t) s
   WHERE alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_member()
$$;

-- Phones as 966XXXXXXXXX: the «تجاهل» contacts' (the contact's phone and WhatsApp
-- number, the matched phone, the linked client's two phones), the listed numbers,
-- and the test clients' two phones.
CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_ignored_phones() RETURNS SETOF text
LANGUAGE sql STABLE
AS $$
  SELECT z.p
    FROM public.alk_manychat_ignored i
    LEFT JOIN public.alkhoyool_manychat_contacts c ON c.account_id = '1569714' AND c.contact_id = i.contact_id
    LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = '1569714' AND l.contact_id = i.contact_id
    LEFT JOIN public.records r ON r.id = l.client_id,
    LATERAL unnest(ARRAY[c.phone, c.whatsapp_id, l.matched_phone, r.data->>'phone_number', r.data->>'other_phone']) raw(v),
    LATERAL (SELECT alkhoyool_private.phone_key(raw.v) AS p) z
   WHERE i.removed_at IS NULL AND length(z.p) >= 9
  UNION
  SELECT x.phone FROM public.alk_task_exclusions x
  UNION
  SELECT z.p
    FROM alkhoyool_private.dashboard_test_clients() t JOIN public.records r ON r.id = t,
    LATERAL unnest(ARRAY[r.data->>'phone_number', r.data->>'other_phone']) raw(v),
    LATERAL (SELECT alkhoyool_private.phone_key(raw.v) AS p) z
   WHERE length(z.p) >= 9
$$;

REVOKE ALL ON FUNCTION alkhoyool_private.phone_key(text), alkhoyool_private.dashboard_test_clients(),
  alkhoyool_private.dashboard_test_contacts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.phone_key(text), alkhoyool_private.dashboard_test_clients(),
  alkhoyool_private.dashboard_test_contacts() TO service_role;

-- «الأهم»: a call or a conversation is also tested by its own phone, so one with
-- no client is left out too. The key numbers read the phones once (ig_phones).
-- Each anchor must appear exactly once; a function that already has the test is
-- skipped, so this file can run again.
CREATE FUNCTION pg_temp.test_numbers_patch(p_fn regprocedure, p_edits text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE src text := pg_get_functiondef(p_fn); i integer; n integer;
BEGIN
  IF position('dashboard_ignored_phones' IN src) > 0 THEN RAISE NOTICE '% already tests phones', p_fn; RETURN; END IF;
  FOR i IN 1 .. array_length(p_edits, 1) / 2 LOOP
    n := (length(src) - length(replace(src, p_edits[2 * i - 1], ''))) / length(p_edits[2 * i - 1]);
    IF n <> 1 THEN RAISE EXCEPTION '%: anchor found % times: %', p_fn, n, p_edits[2 * i - 1]; END IF;
    src := replace(src, p_edits[2 * i - 1], p_edits[2 * i]);
  END LOOP;
  EXECUTE src;
END $$;

SELECT pg_temp.test_numbers_patch('public.alk_key_numbers(timestamptz, timestamptz, integer)', ARRAY[
  $a$WITH w AS (SELECT * FROM (VALUES ('now', p_from, t), ('before', p_from - shift, p_from)) v(k, f, e)),$a$,
  $b$WITH w AS (SELECT * FROM (VALUES ('now', p_from, t), ('before', p_from - shift, p_from)) v(k, f, e)),
  ig_phones AS MATERIALIZED (SELECT y FROM alkhoyool_private.dashboard_ignored_phones() y),$b$,
  $a$alkhoyool_private.ts_or(r.data->>'call_time', NULL) >= p_from - shift AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) < t),$a$,
  $b$alkhoyool_private.ts_or(r.data->>'call_time', NULL) >= p_from - shift AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) < t
       AND coalesce(alkhoyool_private.phone_key(r.data->>'customer_phone'), '') NOT IN (SELECT y FROM ig_phones)),$b$,
  $a$o.first_arrival_at >= p_from - shift AND o.first_arrival_at < t$a$,
  $b$o.first_arrival_at >= p_from - shift AND o.first_arrival_at < t
       AND coalesce(alkhoyool_private.phone_key(o.customer_phone), '') NOT IN (SELECT y FROM ig_phones)$b$]);

SELECT pg_temp.test_numbers_patch('public.alk_key_drill(text, timestamptz, timestamptz, integer)', ARRAY[
  $a$alkhoyool_private.ts_or(r.data->>'call_time', NULL) >= p_from AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) < t),$a$,
  $b$alkhoyool_private.ts_or(r.data->>'call_time', NULL) >= p_from AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) < t
         AND coalesce(alkhoyool_private.phone_key(r.data->>'customer_phone'), '') NOT IN (SELECT y FROM alkhoyool_private.dashboard_ignored_phones() y)),$b$,
  $a$o.first_arrival_at >= p_from AND o.first_arrival_at < t$a$,
  $b$o.first_arrival_at >= p_from AND o.first_arrival_at < t
         AND coalesce(alkhoyool_private.phone_key(o.customer_phone), '') NOT IN (SELECT y FROM alkhoyool_private.dashboard_ignored_phones() y)$b$]);

COMMIT;
