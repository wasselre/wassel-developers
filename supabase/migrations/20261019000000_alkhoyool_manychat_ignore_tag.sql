-- ManyChat «تجاهل» → not qualified (owner, 2026-10-18; docs/manychat-ignore-tag.md).
--
-- A client whose ManyChat contact carries the «تجاهل» tag (49031439):
--   • at stage «جديد» or «مهتم» becomes «غير مؤهل» / «غير مهتم» (marked
--     not_qualified_source = manychat_ignore); clients further along (visit
--     booked, visited, reservation, closed) are left alone;
--   • has its open follow-up tasks cancelled (cancel_reason manychat_ignore),
--     and while the tag stays, any new task for it is born cancelled and
--     unassigned (like test numbers) — at stages «جديد», «مهتم», «غير مؤهل», «خاسر».
-- When the tag is removed in ManyChat, a client this rule made «غير مؤهل»
-- returns to «جديد» / «جديد», and new tasks are allowed again.
--
-- The tag's state comes from ManyChat's own tag_added / tag_removed events in
-- the mirror (the latest one wins), so a re-read never flips it.
BEGIN;

CREATE TABLE public.alk_manychat_ignore_tags (
  tag_id bigint PRIMARY KEY,
  label text CHECK (label IS NULL OR char_length(label) <= 80),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.alk_manychat_ignore_tags(tag_id, label) VALUES (49031439, 'تجاهل');

CREATE TABLE public.alk_manychat_ignored (
  contact_id text PRIMARY KEY CHECK (contact_id ~ '^[0-9]{1,20}$'),
  tag_id bigint NOT NULL,
  tagged_at timestamptz NOT NULL,
  removed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_manychat_ignored_active ON public.alk_manychat_ignored (contact_id) WHERE removed_at IS NULL;
ALTER TABLE public.alk_manychat_ignore_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_manychat_ignored ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_manychat_ignore_tags, public.alk_manychat_ignored FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_manychat_ignore_tags, public.alk_manychat_ignored TO service_role;

-- Whether one of the client's ManyChat contacts currently carries the tag.
CREATE FUNCTION alkhoyool_private.client_manychat_ignored(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p_client IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.alkhoyool_manychat_client_links l JOIN public.alk_manychat_ignored i ON i.contact_id = l.contact_id AND i.removed_at IS NULL
     WHERE l.client_id = p_client AND l.account_id = '1569714') $$;

-- Turns the rule on or off for one client.
CREATE FUNCTION alkhoyool_private.manychat_ignore_apply(p_client uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE c public.records;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));
  SELECT r.* INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_client AND m.name = 'clients' FOR UPDATE OF r;
  IF c.id IS NULL THEN RETURN; END IF;
  IF p_on THEN
    IF coalesce(c.data->>'client_stage', 'جديد') IN ('جديد', 'مهتم') THEN
      UPDATE public.records SET data = data || jsonb_build_object('client_stage', 'غير مؤهل', 'client_status', 'غير مهتم',
             'not_qualified_source', 'manychat_ignore', 'not_qualified_at', now(),
             'stage_before_ignore', c.data->>'client_stage', 'status_before_ignore', c.data->>'client_status')
       WHERE id = c.id;
    END IF;
    IF coalesce(c.data->>'client_stage', 'جديد') IN ('جديد', 'مهتم', 'غير مؤهل', 'خاسر') THEN
      PERFORM set_config('alk.sales_reassigning', 'true', true);
      UPDATE public.records f SET data = f.data || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'manychat_ignore',
             'cancelled_at', now(), 'sales_rep', NULL)
       WHERE f.model_id = (SELECT id FROM public.models WHERE name = 'followups')
         AND alkhoyool_private.sales_id(f.data->'client_id') = c.id::text
         AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled');
      PERFORM set_config('alk.sales_reassigning', 'false', true);
    END IF;
  ELSIF c.data->>'not_qualified_source' = 'manychat_ignore' AND c.data->>'client_stage' = 'غير مؤهل'
        AND NOT alkhoyool_private.client_manychat_ignored(c.id) THEN
    UPDATE public.records SET data = (data - 'not_qualified_source' - 'not_qualified_at' - 'stage_before_ignore' - 'status_before_ignore')
           || jsonb_build_object('client_stage', 'جديد', 'client_status', 'جديد', 'ignore_removed_at', now())
     WHERE id = c.id;
  END IF;
END $$;

-- Recomputes one contact from its tag events; acts only when its state changes.
CREATE FUNCTION alkhoyool_private.manychat_ignore_sync(p_contact text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE last record; was boolean; client uuid;
BEGIN
  SELECT i.payload->>'sourceEventType' AS ev, (i.payload->'model'->>'tag_id')::bigint AS tag_id, i.occurred_at INTO last
    FROM public.alkhoyool_manychat_items i
   WHERE i.account_id = '1569714' AND i.contact_id = p_contact AND i.item_kind = 'system'
     AND i.payload->>'sourceEventType' IN ('tag_added', 'tag_removed')
     AND i.payload->'model'->>'tag_id' IN (SELECT tag_id::text FROM public.alk_manychat_ignore_tags)
   ORDER BY i.occurred_at DESC, i.sort_id DESC LIMIT 1;
  IF last.ev IS NULL THEN RETURN; END IF;
  was := EXISTS (SELECT 1 FROM public.alk_manychat_ignored WHERE contact_id = p_contact AND removed_at IS NULL);
  IF last.ev = 'tag_added' THEN
    INSERT INTO public.alk_manychat_ignored AS x (contact_id, tag_id, tagged_at) VALUES (p_contact, last.tag_id, last.occurred_at)
    ON CONFLICT (contact_id) DO UPDATE SET tag_id = excluded.tag_id, tagged_at = excluded.tagged_at, removed_at = NULL, updated_at = now();
  ELSE
    UPDATE public.alk_manychat_ignored SET removed_at = last.occurred_at, updated_at = now() WHERE contact_id = p_contact AND removed_at IS NULL;
  END IF;
  IF was = (last.ev = 'tag_added') THEN RETURN; END IF;
  FOR client IN SELECT l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = '1569714' AND l.contact_id = p_contact AND l.client_id IS NOT NULL LOOP
    PERFORM alkhoyool_private.manychat_ignore_apply(client, last.ev = 'tag_added');
  END LOOP;
END $$;

-- A new tag event from the collector. Never fails the collector's write.
CREATE FUNCTION alkhoyool_private.manychat_ignore_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  IF NEW.payload->>'sourceEventType' IN ('tag_added', 'tag_removed')
     AND NEW.payload->'model'->>'tag_id' IN (SELECT tag_id::text FROM public.alk_manychat_ignore_tags) THEN
    BEGIN
      PERFORM alkhoyool_private.manychat_ignore_sync(NEW.contact_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'manychat_ignore_sync failed for %: %', NEW.contact_id, SQLERRM;
    END;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_manychat_ignore AFTER INSERT ON public.alkhoyool_manychat_items
  FOR EACH ROW WHEN (NEW.item_kind = 'system') EXECUTE FUNCTION alkhoyool_private.manychat_ignore_event();

-- A contact linked to a client later (a new client, a phone change): the rule follows it.
CREATE FUNCTION alkhoyool_private.manychat_ignore_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  IF NEW.client_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_manychat_ignored WHERE contact_id = NEW.contact_id AND removed_at IS NULL) THEN
    BEGIN
      PERFORM alkhoyool_private.manychat_ignore_apply(NEW.client_id, true);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'manychat_ignore_apply failed for %: %', NEW.client_id, SQLERRM;
    END;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_manychat_ignore_link AFTER INSERT OR UPDATE OF client_id ON public.alkhoyool_manychat_client_links
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_ignore_link();

-- While the tag stays: a task for the client is born cancelled and unassigned.
CREATE FUNCTION alkhoyool_private.manychat_ignore_task_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cid text; stage text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NEW; END IF;
  IF coalesce(NEW.data->>'followup_status', 'open') NOT IN ('open', 'in_progress', 'scheduled') THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alk_manychat_ignored WHERE removed_at IS NULL) THEN RETURN NEW; END IF;
  cid := alkhoyool_private.sales_id(NEW.data->'client_id');
  IF coalesce(cid, '') !~ '^[0-9a-f-]{36}$' OR NOT alkhoyool_private.client_manychat_ignored(cid::uuid) THEN RETURN NEW; END IF;
  SELECT r.data->>'client_stage' INTO stage FROM public.records r WHERE r.id = cid::uuid;
  IF coalesce(stage, 'جديد') NOT IN ('جديد', 'مهتم', 'غير مؤهل', 'خاسر') THEN RETURN NEW; END IF;
  NEW.data := NEW.data || jsonb_build_object('sales_rep', NULL, 'followup_status', 'cancelled', 'cancel_reason', 'manychat_ignore',
    'cancelled_at', coalesce(NEW.data->'cancelled_at', to_jsonb(now())));
  RETURN NEW;
END $$;
CREATE TRIGGER zzzz_alk_task_manychat_ignore BEFORE INSERT OR UPDATE ON public.records FOR EACH ROW
  EXECUTE FUNCTION alkhoyool_private.manychat_ignore_task_guard();

REVOKE ALL ON FUNCTION alkhoyool_private.client_manychat_ignored(uuid), alkhoyool_private.manychat_ignore_apply(uuid, boolean),
  alkhoyool_private.manychat_ignore_sync(text), alkhoyool_private.manychat_ignore_event(), alkhoyool_private.manychat_ignore_link(),
  alkhoyool_private.manychat_ignore_task_guard() FROM PUBLIC, anon, authenticated;

-- Clients already tagged today are classified after this migration in short
-- batches (docs/manychat-ignore-tag.md), so the sales lock is never held long.

COMMIT;
