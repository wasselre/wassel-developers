-- CRM inbox state only; no ManyChat requests, sends, jobs or source payload edits.
CREATE TABLE public.alkhoyool_manychat_inbox (
  account_id text NOT NULL CHECK(account_id='1569714'), contact_id text NOT NULL,
  state text NOT NULL CHECK(state IN ('open','closed')), revision bigint NOT NULL CHECK(revision>0),
  closed_inbound_sort bigint NOT NULL DEFAULT 0, updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,contact_id),
  FOREIGN KEY(account_id,contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id,contact_id) ON DELETE CASCADE
);
CREATE TABLE public.alkhoyool_manychat_inbox_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id text NOT NULL CHECK(account_id='1569714'),
  contact_id text NOT NULL, actor_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('open','closed','link','unlink')),
  previous_client uuid, next_client uuid, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(account_id,contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id,contact_id) ON DELETE CASCADE
);
ALTER TABLE public.alkhoyool_manychat_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alkhoyool_manychat_inbox_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alkhoyool_manychat_inbox,public.alkhoyool_manychat_inbox_actions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.alkhoyool_manychat_inbox,public.alkhoyool_manychat_inbox_actions TO authenticated;
CREATE POLICY manychat_inbox_admin_read ON public.alkhoyool_manychat_inbox FOR SELECT TO authenticated USING((SELECT alkhoyool_private.is_foundation_administrator()));
CREATE POLICY manychat_inbox_actions_admin_read ON public.alkhoyool_manychat_inbox_actions FOR SELECT TO authenticated USING((SELECT alkhoyool_private.is_foundation_administrator()));
CREATE INDEX manychat_inbox_inbound ON public.alkhoyool_manychat_items(account_id,contact_id,sort_id DESC) WHERE item_kind='message' AND direction='in';

CREATE FUNCTION alkhoyool_private.manychat_inbox_context(p_contact text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.alkhoyool_manychat_contacts; s public.alkhoyool_manychat_inbox; latest bigint; client jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714' AND contact_id=p_contact;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
  SELECT * INTO s FROM public.alkhoyool_manychat_inbox WHERE account_id=c.account_id AND contact_id=c.contact_id;
  SELECT coalesce(max(sort_id),0) INTO latest FROM public.alkhoyool_manychat_items WHERE account_id=c.account_id AND contact_id=c.contact_id AND item_kind='message' AND direction='in';
  SELECT jsonb_build_object('id',r.id,'model_id',r.model_id,'data',r.data) INTO client
  FROM public.alkhoyool_manychat_client_links l JOIN public.records r ON r.id=l.client_id JOIN public.models m ON m.id=r.model_id AND m.name='clients'
  WHERE l.account_id=c.account_id AND l.contact_id=c.contact_id;
  RETURN jsonb_build_object('contactId',p_contact,'state',CASE WHEN s.state='closed' AND latest<=s.closed_inbound_sort THEN 'closed' ELSE 'open' END,'revision',coalesce(s.revision,0),'client',client);
END $$;
CREATE FUNCTION alkhoyool_private.manychat_inbox_state(p_contact text,p_state text,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE latest bigint; revision bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_state IS NULL OR p_state NOT IN ('open','closed') OR p_revision IS NULL OR p_revision<0 THEN RAISE EXCEPTION 'invalid_inbox_state'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manychat-inbox:'||coalesce(p_contact,''),0));
  PERFORM 1 FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714' AND contact_id=p_contact;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
  SELECT coalesce((SELECT i.revision FROM public.alkhoyool_manychat_inbox i WHERE account_id='1569714' AND contact_id=p_contact),0) INTO revision;
  IF revision<>p_revision THEN RAISE EXCEPTION 'inbox_conflict'; END IF;
  SELECT coalesce(max(sort_id),0) INTO latest FROM public.alkhoyool_manychat_items WHERE account_id='1569714' AND contact_id=p_contact AND item_kind='message' AND direction='in';
  INSERT INTO public.alkhoyool_manychat_inbox(account_id,contact_id,state,revision,closed_inbound_sort,updated_by)
  VALUES('1569714',p_contact,p_state,revision+1,latest,auth.uid())
  ON CONFLICT(account_id,contact_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,closed_inbound_sort=excluded.closed_inbound_sort,updated_by=excluded.updated_by,updated_at=now();
  INSERT INTO public.alkhoyool_manychat_inbox_actions(account_id,contact_id,actor_id,action) VALUES('1569714',p_contact,auth.uid(),p_state);
  RETURN alkhoyool_private.manychat_inbox_context(p_contact);
END $$;
CREATE FUNCTION alkhoyool_private.manychat_inbox_list(p_offset integer DEFAULT 0,p_search text DEFAULT '',p_state text DEFAULT 'all',p_kind text DEFAULT 'all') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_search IS NULL OR length(p_search)>100 OR p_state IS NULL OR p_state NOT IN ('all','open','closed') OR p_kind IS NULL OR p_kind NOT IN ('all','clients','other') THEN RAISE EXCEPTION 'invalid_inbox_filter'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.last_activity_at DESC NULLS LAST,page.contact_id),'[]'::jsonb) INTO result FROM (
    SELECT c.*,l.client_id,coalesce(r.data->>'client_name',r.data->>'name') client_name,
      CASE WHEN s.state='closed' AND coalesce(latest.sort_id,0)<=s.closed_inbound_sort THEN 'closed' ELSE 'open' END inbox_state
    FROM public.alkhoyool_manychat_contacts c
    LEFT JOIN public.alkhoyool_manychat_inbox s ON s.account_id=c.account_id AND s.contact_id=c.contact_id
    LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id=c.account_id AND l.contact_id=c.contact_id
    LEFT JOIN public.records r ON r.id=l.client_id
    LEFT JOIN LATERAL (SELECT sort_id FROM public.alkhoyool_manychat_items i WHERE i.account_id=c.account_id AND i.contact_id=c.contact_id AND i.item_kind='message' AND i.direction='in' ORDER BY sort_id DESC LIMIT 1) latest ON true
    WHERE c.account_id='1569714'
      AND (p_search='' OR strpos(lower(coalesce(c.display_name,'')||' '||coalesce(c.phone,'')||' '||coalesce(c.whatsapp_id,'')||' '||coalesce(r.data->>'client_name',r.data->>'name','')),lower(btrim(p_search)))>0)
      AND (p_kind='all' OR (p_kind='clients' AND l.client_id IS NOT NULL) OR (p_kind='other' AND l.client_id IS NULL))
      AND (p_state='all' OR p_state=CASE WHEN s.state='closed' AND coalesce(latest.sort_id,0)<=s.closed_inbound_sort THEN 'closed' ELSE 'open' END)
    ORDER BY c.last_activity_at DESC NULLS LAST,c.contact_id OFFSET p_offset LIMIT 60
  ) page;
  RETURN result;
END $$;

CREATE FUNCTION public.alkhoyool_manychat_inbox_context(p_contact text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_inbox_context(p_contact) $$;
CREATE FUNCTION public.alkhoyool_manychat_inbox_state(p_contact text,p_state text,p_revision bigint) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_inbox_state(p_contact,p_state,p_revision) $$;
CREATE FUNCTION public.alkhoyool_manychat_inbox_list(p_offset integer DEFAULT 0,p_search text DEFAULT '',p_state text DEFAULT 'all',p_kind text DEFAULT 'all') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_inbox_list(p_offset,p_search,p_state,p_kind) $$;
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_inbox_context(text),alkhoyool_private.manychat_inbox_state(text,text,bigint),alkhoyool_private.manychat_inbox_list(integer,text,text,text),public.alkhoyool_manychat_inbox_context(text),public.alkhoyool_manychat_inbox_state(text,text,bigint),public.alkhoyool_manychat_inbox_list(integer,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.manychat_inbox_context(text),alkhoyool_private.manychat_inbox_state(text,text,bigint),alkhoyool_private.manychat_inbox_list(integer,text,text,text),public.alkhoyool_manychat_inbox_context(text),public.alkhoyool_manychat_inbox_state(text,text,bigint),public.alkhoyool_manychat_inbox_list(integer,text,text,text) TO authenticated;

-- Preserve the exact-phone backfill while distinguishing an operator's choice.
ALTER TABLE public.alkhoyool_manychat_client_links DROP CONSTRAINT alkhoyool_manychat_client_links_match_method_check;
ALTER TABLE public.alkhoyool_manychat_client_links ADD CONSTRAINT alkhoyool_manychat_client_links_match_method_check CHECK(match_method IN ('exact_normalized_phone','manual'));
CREATE FUNCTION alkhoyool_private.manychat_inbox_link(p_contact text,p_client uuid,p_expected uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous uuid; source_phone text;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  -- Lock the source identity so simultaneous first links cannot both succeed.
  SELECT alkhoyool_private.manychat_client_phone(coalesce(c.whatsapp_id,c.phone)) INTO source_phone
    FROM public.alkhoyool_manychat_contacts c WHERE c.account_id='1569714' AND c.contact_id=p_contact FOR UPDATE;
  IF NOT FOUND OR source_phone IS NULL THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
  SELECT client_id INTO previous FROM public.alkhoyool_manychat_client_links WHERE account_id='1569714' AND contact_id=p_contact FOR UPDATE;
  IF previous IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'link_conflict'; END IF;
  IF p_client IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id=p_client AND m.name='clients') THEN RAISE EXCEPTION 'invalid_client'; END IF;
  IF previous IS NOT DISTINCT FROM p_client THEN RETURN alkhoyool_private.manychat_inbox_context(p_contact); END IF;
  IF p_client IS NULL THEN
    DELETE FROM public.alkhoyool_manychat_client_links WHERE account_id='1569714' AND contact_id=p_contact;
  ELSE
    INSERT INTO public.alkhoyool_manychat_client_links(account_id,contact_id,client_id,matched_phone,match_method)
      VALUES('1569714',p_contact,p_client,source_phone,'manual')
      ON CONFLICT(account_id,contact_id) DO UPDATE SET client_id=excluded.client_id,matched_phone=excluded.matched_phone,match_method='manual',linked_at=now();
  END IF;
  INSERT INTO public.alkhoyool_manychat_inbox_actions(account_id,contact_id,actor_id,action,previous_client,next_client)
    VALUES('1569714',p_contact,auth.uid(),CASE WHEN p_client IS NULL THEN 'unlink' ELSE 'link' END,previous,p_client);
  RETURN alkhoyool_private.manychat_inbox_context(p_contact);
END $$;
CREATE FUNCTION public.alkhoyool_manychat_inbox_link(p_contact text,p_client uuid,p_expected uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_inbox_link(p_contact,p_client,p_expected) $$;
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_inbox_link(text,uuid,uuid),public.alkhoyool_manychat_inbox_link(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.manychat_inbox_link(text,uuid,uuid),public.alkhoyool_manychat_inbox_link(text,uuid,uuid) TO authenticated;
