-- Content: a returned row's notice counts its other pieces (docs/marketing/content.md).
--
-- 20261226500000 names a row's «أُعيد إليك» notice after its first piece with a title. A row with several
-- pieces now reads «<title> (+N)», N being its other live pieces. The helper takes one name for both the
-- Arabic and the English notice, so the count is written as a number, not as words. Replaces the trigger
-- function only, with the same signature, owner rules and grants; the trigger itself is unchanged.

CREATE OR REPLACE FUNCTION app_private.mkt_content_return_notice_trg() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  returned record;
  content_id uuid;
  content_title text;
  pieces int := 1;
BEGIN
  IF NEW.round IS NULL OR NEW.round < 2 OR NEW.assignee_user_id IS NULL
     OR NEW.subject_table NOT IN ('mos_content', 'mos_content_rows') THEN
    RETURN NULL;
  END IF;
  IF to_regprocedure('app_private.mkt_notify_returned(uuid,text,uuid,text,text,text)') IS NULL THEN
    RETURN NULL;
  END IF;
  -- Only the task the previous round's decision reopened: the first task of its round (later steps
  -- of that round keep its number), when the round before closed 'changes_requested'. A manual
  -- revision or a later round of normal work is not "sent back to you".
  IF EXISTS (SELECT 1 FROM public.workflow_role_tasks x
              WHERE x.subject_table = NEW.subject_table AND x.subject_id = NEW.subject_id
                AND x.round = NEW.round AND x.id <> NEW.id) THEN
    RETURN NULL;
  END IF;
  SELECT wt.note INTO returned
    FROM public.workflow_role_tasks wt
   WHERE wt.subject_table = NEW.subject_table AND wt.subject_id = NEW.subject_id AND wt.id <> NEW.id
     AND wt.round = NEW.round - 1 AND wt.status = 'done' AND wt.result = 'changes_requested'
   ORDER BY wt.closed_at DESC NULLS LAST
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.subject_table = 'mos_content' THEN
    SELECT mc.id, mc.title INTO content_id, content_title FROM public.mos_content mc WHERE mc.id = NEW.subject_id;
  ELSE
    -- A row has no title of its own: its first piece that has one names it, and the link opens the row.
    SELECT mc.id, mc.title INTO content_id, content_title FROM public.mos_content mc
     WHERE mc.row_id = NEW.subject_id
     ORDER BY (mc.archived_at IS NOT NULL), (NULLIF(btrim(mc.title), '') IS NULL), mc.row_order NULLS LAST, mc.id LIMIT 1;
    -- The other live pieces, whichever piece names the row.
    SELECT count(*)::int + 1 INTO pieces FROM public.mos_content mc
     WHERE mc.row_id = NEW.subject_id AND mc.archived_at IS NULL AND mc.id <> content_id;
  END IF;
  IF content_id IS NULL THEN
    RETURN NULL;
  END IF;
  BEGIN
    -- One name serves both languages of the notice, so the other pieces are counted as «+N».
    PERFORM app_private.mkt_notify_returned(NEW.assignee_user_id, 'content', content_id, returned.note,
      CASE WHEN NULLIF(btrim(content_title), '') IS NULL THEN NULL
           -- The helper keeps 160 characters: a long title is shortened so the count survives.
           WHEN pieces > 1 THEN left(btrim(content_title), 150) || ' (+' || (pieces - 1) || ')'
           ELSE btrim(content_title) END, NULL);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'marketing return notice skipped for task %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_content_return_notice_trg() FROM PUBLIC, anon, authenticated;
