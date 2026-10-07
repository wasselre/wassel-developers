-- Indexed, derived phone identities. Source records/messages are never rewritten.
CREATE TABLE alkhoyool_private.manychat_client_phones (
  client_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  phone text NOT NULL CHECK(phone ~ '^[0-9]{7,15}$')
);
CREATE INDEX manychat_client_phones_phone ON alkhoyool_private.manychat_client_phones(phone,client_id);
CREATE TABLE alkhoyool_private.manychat_contact_phones (
  account_id text NOT NULL CHECK(account_id='1569714'), contact_id text NOT NULL,
  phone text NOT NULL CHECK(phone ~ '^[0-9]{7,15}$'), PRIMARY KEY(account_id,contact_id,phone),
  FOREIGN KEY(account_id,contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id,contact_id) ON DELETE CASCADE
);
CREATE INDEX manychat_contact_phones_phone ON alkhoyool_private.manychat_contact_phones(phone,account_id,contact_id);
ALTER TABLE alkhoyool_private.manychat_client_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE alkhoyool_private.manychat_contact_phones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alkhoyool_private.manychat_client_phones,alkhoyool_private.manychat_contact_phones FROM PUBLIC,anon,authenticated,service_role;
-- All supported mapping writes now come from the private automatic hooks.
REVOKE INSERT,UPDATE ON public.alkhoyool_manychat_client_links FROM service_role;

CREATE FUNCTION alkhoyool_private.manychat_auto_sync(p_contact text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE candidate uuid; matched text; matches integer;
BEGIN
  SELECT count(DISTINCT r.client_id),min(r.client_id::text)::uuid,min(c.phone) INTO matches,candidate,matched
  FROM alkhoyool_private.manychat_contact_phones c JOIN alkhoyool_private.manychat_client_phones r ON r.phone=c.phone
  WHERE c.account_id='1569714' AND c.contact_id=p_contact;
  IF matches=1 THEN
    INSERT INTO public.alkhoyool_manychat_client_links(account_id,contact_id,client_id,matched_phone,match_method)
    VALUES('1569714',p_contact,candidate,matched,'exact_normalized_phone')
    ON CONFLICT(account_id,contact_id) DO UPDATE SET client_id=excluded.client_id,matched_phone=excluded.matched_phone,linked_at=now()
    WHERE alkhoyool_manychat_client_links.client_id IS DISTINCT FROM excluded.client_id
       OR alkhoyool_manychat_client_links.matched_phone IS DISTINCT FROM excluded.matched_phone;
  ELSE
    DELETE FROM public.alkhoyool_manychat_client_links WHERE account_id='1569714' AND contact_id=p_contact;
  END IF;
END $$;

-- A shared short-lived lock serializes derived identity changes. Acquire it
-- before DELETE statements take source row locks/FK cascades, keeping FK and
-- advisory lock order consistent with the row hooks for inserts/phone updates.
CREATE FUNCTION alkhoyool_private.manychat_auto_delete_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('manychat-auto:1569714',0)); RETURN NULL;
END $$;
CREATE TRIGGER manychat_auto_record_delete_lock BEFORE DELETE ON public.records
FOR EACH STATEMENT EXECUTE FUNCTION alkhoyool_private.manychat_auto_delete_lock();
CREATE TRIGGER manychat_auto_contact_delete_lock BEFORE DELETE ON public.alkhoyool_manychat_contacts
FOR EACH STATEMENT EXECUTE FUNCTION alkhoyool_private.manychat_auto_delete_lock();

CREATE FUNCTION alkhoyool_private.manychat_auto_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_phone text; new_phone text; old_client boolean:=false; new_client boolean:=false; source_contact text;
BEGIN
  IF TG_OP<>'INSERT' THEN
    SELECT EXISTS(SELECT 1 FROM public.models WHERE id=OLD.model_id AND name='clients') INTO old_client;
    IF old_client THEN old_phone:=alkhoyool_private.manychat_client_phone(OLD.data->>'phone_number'); END IF;
  END IF;
  IF TG_OP<>'DELETE' THEN
    SELECT EXISTS(SELECT 1 FROM public.models WHERE id=NEW.model_id AND name='clients') INTO new_client;
    IF new_client THEN new_phone:=alkhoyool_private.manychat_client_phone(NEW.data->>'phone_number'); END IF;
  END IF;
  IF NOT old_client AND NOT new_client THEN RETURN NULL; END IF;
  IF TG_OP='UPDATE' AND old_phone IS NOT DISTINCT FROM new_phone AND old_client=new_client THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manychat-auto:1569714',0));
  IF TG_OP<>'INSERT' THEN DELETE FROM alkhoyool_private.manychat_client_phones WHERE client_id=OLD.id; END IF;
  IF new_client AND new_phone IS NOT NULL THEN
    INSERT INTO alkhoyool_private.manychat_client_phones(client_id,phone) VALUES(NEW.id,new_phone);
  END IF;
  FOR source_contact IN SELECT DISTINCT contact_id FROM alkhoyool_private.manychat_contact_phones
    WHERE account_id='1569714' AND phone IN (old_phone,new_phone) ORDER BY contact_id LOOP
    PERFORM alkhoyool_private.manychat_auto_sync(source_contact);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER manychat_auto_record_insert AFTER INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_auto_record();
CREATE TRIGGER manychat_auto_record_update AFTER UPDATE OF data,model_id ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_auto_record();
CREATE TRIGGER manychat_auto_record_delete AFTER DELETE ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_auto_record();

CREATE FUNCTION alkhoyool_private.manychat_auto_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.account_id<>'1569714' THEN RETURN NULL; END IF;
  IF TG_OP='UPDATE' AND NEW.phone IS NOT DISTINCT FROM OLD.phone AND NEW.whatsapp_id IS NOT DISTINCT FROM OLD.whatsapp_id THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manychat-auto:1569714',0));
  DELETE FROM alkhoyool_private.manychat_contact_phones WHERE account_id=NEW.account_id AND contact_id=NEW.contact_id;
  INSERT INTO alkhoyool_private.manychat_contact_phones(account_id,contact_id,phone)
    SELECT DISTINCT NEW.account_id,NEW.contact_id,normalized FROM (SELECT alkhoyool_private.manychat_client_phone(p.phone) normalized FROM (VALUES(NEW.phone),(NEW.whatsapp_id)) p(phone)) phones WHERE normalized IS NOT NULL;
  PERFORM alkhoyool_private.manychat_auto_sync(NEW.contact_id); RETURN NULL;
END $$;
CREATE TRIGGER manychat_auto_contact_insert AFTER INSERT ON public.alkhoyool_manychat_contacts FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_auto_contact();
CREATE TRIGGER manychat_auto_contact_update AFTER UPDATE OF phone,whatsapp_id ON public.alkhoyool_manychat_contacts FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_auto_contact();
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_auto_sync(text),alkhoyool_private.manychat_auto_delete_lock(),alkhoyool_private.manychat_auto_record(),alkhoyool_private.manychat_auto_contact() FROM PUBLIC,anon,authenticated,service_role;

-- Seed the private indexes and reconcile only derived links. Unambiguous full
-- numbers use the existing normalization rules; duplicates/conflicting variants
-- stay unmatched. Future record/contact changes use the same rule automatically.
INSERT INTO alkhoyool_private.manychat_client_phones(client_id,phone)
SELECT r.id,alkhoyool_private.manychat_client_phone(r.data->>'phone_number')
FROM public.records r JOIN public.models m ON m.id=r.model_id AND m.name='clients'
WHERE alkhoyool_private.manychat_client_phone(r.data->>'phone_number') IS NOT NULL;
INSERT INTO alkhoyool_private.manychat_contact_phones(account_id,contact_id,phone)
SELECT DISTINCT c.account_id,c.contact_id,alkhoyool_private.manychat_client_phone(p.phone)
FROM public.alkhoyool_manychat_contacts c CROSS JOIN LATERAL(VALUES(c.phone),(c.whatsapp_id)) p(phone)
WHERE c.account_id='1569714' AND alkhoyool_private.manychat_client_phone(p.phone) IS NOT NULL;
DO $$ DECLARE source_contact text; BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('manychat-auto:1569714',0));
  FOR source_contact IN SELECT contact_id FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714' ORDER BY contact_id LOOP
    PERFORM alkhoyool_private.manychat_auto_sync(source_contact);
  END LOOP;
END $$;
