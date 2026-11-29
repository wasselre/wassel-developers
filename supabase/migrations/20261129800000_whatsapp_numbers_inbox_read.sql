-- The company's WhatsApp lines are readable by the people who use them (TEST, 29 Nov 2026).
--
-- public.whatsapp_numbers is the list of the company's lines: device id, phone, names, the default and
-- operations flags, active, provider ('waha' for a Wassel line, 'meta_cloud' for an official one) and the
-- gateway session. The browser loads it at sign-in (loadWhatsAppNumbers in src/stores/appStore.ts), and
-- the Chats list and the open chat read it to know which line a chat is on (chatLineKindOf in
-- src/pages/Chats/lib/chatLines.ts): the «رسمي» / «خط وصل» chip, the official chat bar (reply window,
-- tags, Start a flow), the per-number switcher and the operations-line rule all come from it.
--
-- 20261005163030_administrator_access moved every inherited policy to service_role "for later permission
-- review", so the table has been readable only by the foundation administrator. That review was never
-- done for this table. Anyone else, a Sales member who sees and answers every chat included, got an
-- empty list, so an official chat showed no chip and no official chat bar. Seen on the test company on
-- 29 Nov: the official test line's chat showed the plain "Active" chip and no bar; signed in as that
-- member, the table returned 0 of its 1 row while the chat's messages and the line's connection row were
-- readable.
--
-- Now: one read policy, from the permissions that already open these screens (no new key): Sales
-- conversations.view (sees WhatsApp, at any scope) or conversations.send (replies on WhatsApp), or
-- whoever manages lines (app_private.whatsapp_lines_access(): Technical connections.manage or
-- whatsapp.official.connect, Sales lines.assign). Seeing a chat includes seeing which of the company's
-- lines it is on. Each check runs once per statement. app_account_boundary (restrictive) still applies,
-- so a person who left, an unapproved account and anon see nothing.
--
-- Unchanged: writes (the inherited insert, update and delete policies stay on service_role; lines are
-- written by the activation functions and the server), the foundation administrator policy, the grants.
-- Replayable and backward compatible: a new policy only, dropped first if it exists.

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS app_whatsapp_lines_read ON public.whatsapp_numbers;
CREATE POLICY app_whatsapp_lines_read ON public.whatsapp_numbers AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'conversations.view'))
      OR (SELECT app_private.has('sales', 'conversations.send'))
      OR (SELECT app_private.whatsapp_lines_access()));

-- The policy landed as intended, and nothing else on the table opened to the browser.
DO $assert$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT p.polname, p.polcmd, p.polpermissive, p.polroles::regrole[]::text[] AS roles, p.polwithcheck IS NULL AS no_check
             FROM pg_policy p WHERE p.polrelid = 'public.whatsapp_numbers'::regclass LOOP
    IF r.polname = 'app_whatsapp_lines_read' THEN
      n := n + 1;
      IF r.polcmd <> 'r' OR NOT r.polpermissive OR r.roles <> ARRAY['authenticated'] OR NOT r.no_check THEN
        RAISE EXCEPTION 'app_whatsapp_lines_read unexpected: cmd=% permissive=% roles=%', r.polcmd, r.polpermissive, r.roles;
      END IF;
    ELSIF r.polname NOT IN ('app_account_boundary', 'app_foundation_administrator') AND r.roles <> ARRAY['service_role'] THEN
      RAISE EXCEPTION 'whatsapp_numbers policy % is open to %', r.polname, r.roles;
    END IF;
  END LOOP;
  IF n <> 1 THEN RAISE EXCEPTION 'expected app_whatsapp_lines_read once, found %', n; END IF;
END
$assert$;
