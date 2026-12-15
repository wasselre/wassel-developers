-- WhatsApp assistant (28 Dec 2026): a customer who wants to rent gets the renting line.
--
-- The server opened the renting enquiry in Property Management BEFORE the turn was saved. An open enquiry makes the
-- customer Property Management's contact (app_private.pm_property_contact), so the save itself refused the turn
-- (wa_agent_block: property_contact) and the customer got no answer at all (scenario lab, 16 Dec: B2-B4).
-- Now the save opens it, after its own checks, in the same transaction:
--   1. wa_agent_commit, for a hand-over with reason not_buying and intent rent, calls Property Management's own
--      app_private.inquiry_route (unchanged). Opened: the hand-over is no Sales task, as before. Not opened (no
--      Property Management, or it refused): the Sales task stays, its note saying why, so a person still answers.
--   2. That turn's reply still reaches the new contact: the save marks it (payload rent_routed), both delivery checks
--      say so (alk.wa_rent_routed), and wa_agent_block lets only such a marked hand-over line past property_contact.
--      Any other line, an older Sales hand-over reply too, stays blocked, so after this turn the assistant is off in
--      that chat: the chat is Property Management's.
-- Nothing of Sales or Property Management changes. No existing row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Patch a function's live text. A pair already applied is skipped, so this file can run twice.
CREATE OR REPLACE FUNCTION pg_temp.rent_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    CONTINUE WHEN position(p_pairs[i + 1] IN def) > 0;
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- 1. The renting enquiry, opened by the save.
SELECT pg_temp.rent_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$said_id text;$p$,
  $p$said_id text; rent_routed boolean:=false;$p$,
  $p$'handoff_ack',v_status='human','relayed_question_ids',coalesce(p_plan->'relayed_question_ids','[]'))$p$,
  $p$'handoff_ack',v_status='human','relayed_question_ids',coalesce(p_plan->'relayed_question_ids','[]'))||CASE WHEN rent_routed THEN '{"rent_routed":true}'::jsonb ELSE '{}'::jsonb END$p$,
  $p$  ELSIF a->>'kind'='handoff' THEN
   IF v_status<>'stopped' THEN v_status:='human'; END IF;
$p$,
  $p$  ELSIF a->>'kind'='handoff' THEN
   IF v_status<>'stopped' THEN v_status:='human'; END IF;
   -- A renter goes to Property Management here, after the checks above (20261228500000). The phone only from a phone
   -- chat id; a hidden-number id gives none. Property Management reuses an open enquiry of the same person.
   -- Never in a turn that ends with the customer's stop: they asked for nothing more.
   IF a->>'reason'='not_buying' AND a->>'intent'='rent' AND v_status<>'stopped'
      AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_plan->'actions') x WHERE x->>'kind'='stop') THEN
    BEGIN
     IF app_private.pm_ws() IS NULL THEN RAISE EXCEPTION 'no_property_workspace: Renting needs the Property Management workspace'; END IF;
     PERFORM app_private.inquiry_route('rent', jsonb_build_object('client_id',c.client_id,'phone',CASE WHEN j.chat_wid ~ '^[0-9]{6,15}@(c\.us|s\.whatsapp\.net)$' THEN split_part(j.chat_wid,'@',1) END),
       NULL, 'whatsapp', coalesce('«'||nullif(btrim(a->>'customer_words'),'')||'»', a->>'note'), NULL);
     a:=a||jsonb_build_object('task',false,'note',btrim(coalesce(a->>'note','')||' (renting enquiry opened in Property Management)'));
     rent_routed:=true;
    EXCEPTION WHEN OTHERS THEN
     a:=a||jsonb_build_object('note',btrim(coalesce(a->>'note','')||' (renting enquiry not opened: '||left(split_part(SQLERRM,':',1),60)||')'));
    END;
   END IF;
$p$);

-- 2. That turn's marked reply reaches the customer; nothing else does. A function whose Property Management check is
-- there in other words than expected stops this migration (rent_patch raises), so a company never half-applies it.
-- One with no such check at all has nothing to let through (only a chain without Property Management).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)', 'app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)'] LOOP
    CONTINUE WHEN to_regprocedure(f) IS NULL OR position('pm_property_contact' IN pg_get_functiondef(f::regprocedure)) = 0;
    PERFORM pg_temp.rent_patch(f,
      $p$ IF app_private.pm_property_contact(c.client_id,p_chat) THEN RETURN 'property_contact'; END IF;$p$,
      $p$ -- The renting reply of the turn that made them Property Management's contact still goes out (20261228500000).
 IF NOT (p_handoff AND current_setting('alk.wa_rent_routed',true) IS NOT DISTINCT FROM 'on') AND app_private.pm_property_contact(c.client_id,p_chat) THEN RETURN 'property_contact'; END IF;$p$);
  END LOOP;
END $$;
-- Both delivery checks say whether the row they look at is that reply, before they ask the block.
SELECT pg_temp.rent_patch('app_private.wa_agent_delivery_claim()',
  $p$ IF c.version<>o.conversation_version OR (coalesce((o.payload->>'followup')::boolean,false)$p$,
  $p$ PERFORM set_config('alk.wa_rent_routed', CASE WHEN o.payload->>'rent_routed'='true' THEN 'on' ELSE '' END, true);
 IF c.version<>o.conversation_version OR (coalesce((o.payload->>'followup')::boolean,false)$p$);
SELECT pg_temp.rent_patch('app_private.wa_agent_delivery_ready(uuid,uuid)',
  $p$ IF c.version<>o.conversation_version OR app_private.wa_agent_client_changed(j,c.client_id)$p$,
  $p$ PERFORM set_config('alk.wa_rent_routed', CASE WHEN o.payload->>'rent_routed'='true' THEN 'on' ELSE '' END, true);
 IF c.version<>o.conversation_version OR app_private.wa_agent_client_changed(j,c.client_id)$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;
