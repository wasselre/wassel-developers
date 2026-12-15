-- Content: a notice when the workflow sends work back (docs/marketing/content.md).
--
-- Turning work down at an approval step (`app_marketing` 'task_complete' / 'row_task_complete' with
-- result 'changes_requested') already reopens it at an earlier step, for whoever did that step before,
-- with the note kept. Until now that person only found the reopened task in their list. This sends them
-- the shared Marketing notice (Plans and Home's `app_private.mkt_notify_returned`, «أُعيد إليك» on Home)
-- with the note and a link to the work.
--
-- Additive only: one trigger on workflow_role_tasks that reads and never changes a task. It calls the
-- helper only when it exists (it may land after this file), and a failing notice never fails the return.
-- No permission changes: the notice goes to the person the engine already assigned the work to.

CREATE OR REPLACE FUNCTION app_private.mkt_content_return_notice_trg() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  returned record;
  content_id uuid;
  content_title text;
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
     ORDER BY (NULLIF(btrim(mc.title), '') IS NULL), mc.row_order NULLS LAST, mc.id LIMIT 1;
  END IF;
  IF content_id IS NULL THEN
    RETURN NULL;
  END IF;
  BEGIN
    PERFORM app_private.mkt_notify_returned(NEW.assignee_user_id, 'content', content_id, returned.note,
      NULLIF(btrim(content_title), ''), NULL);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'marketing return notice skipped for task %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_content_return_notice_trg() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_mkt_content_return_notice ON public.workflow_role_tasks;
CREATE TRIGGER zz_mkt_content_return_notice
  AFTER INSERT ON public.workflow_role_tasks
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_content_return_notice_trg();
