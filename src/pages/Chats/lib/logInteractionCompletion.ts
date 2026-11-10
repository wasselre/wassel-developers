import type { AppRecord } from '@/types';
import { completeFollowUp, type CompleteFollowUpArgs, type CompleteFollowUpResult } from '@/pages/Followups/lib/completeFollowup';
import { buildFieldLabels, validateFollowUpCompletion } from '@/lib/salesProcess';

type Result = CompleteFollowUpResult | { ok: false; reason: 'pending' | 'missing_task' };
export async function completeLoggedInteraction(args: Omit<CompleteFollowUpArgs, 'record' | 'expectedVersion'> & {
  openTask: AppRecord | null;
  taskAction: 'complete' | 'keep' | 'cancel';
  /** Reused across retries; never generate a new task id after a partial save. */
  newTask: AppRecord;
  readTask: (id: string) => AppRecord | undefined;
}): Promise<Result> {
  const validation = validateFollowUpCompletion({ followupType: args.typeKey ?? '', selectedOutcome: args.outcomeKey,
    draft: { ...(args.taskAction === 'complete' ? args.openTask?.data : {}), ...args.draft },
    clientData: args.clientData, fieldLabels: buildFieldLabels(args.model.schema.sections.flatMap(s => s.fields)),
  });
  if (!validation.ok) return { ok: false, reason: 'validation', message_ar: validation.hardErrors[0]?.message_ar ?? 'حقول مطلوبة ناقصة', message_en: validation.hardErrors[0]?.message_en ?? 'Required fields missing' };
  let task = args.taskAction === 'complete' ? args.openTask : null;
  if (!task) {
    // The interaction's own task first (reused on a retry): a refused or queued create leaves the
    // open task as it was. The open task is cancelled only once its replacement exists.
    task = args.readTask(args.newTask.id) ?? null;
    if (!task) {
      const create = await args.saveRecord(args.newTask, { expectedVersion: null });
      if (create.status === 'conflict') return { ok: false, reason: 'conflict', conflict: create };
      if (create.status === 'queued') return { ok: false, reason: 'pending' };
      task = args.readTask(args.newTask.id) ?? null;
      if (!task) return { ok: false, reason: 'missing_task' };
    }
    if (args.openTask && args.taskAction === 'cancel' && args.openTask.data.followup_status !== 'cancelled') {
      const cancel = await args.saveRecord({ ...args.openTask, data: { ...args.openTask.data, followup_status: 'cancelled', cancel_reason: 'superseded_by_logged_interaction', cancelled_at: new Date().toISOString() } }, { expectedVersion: args.openTask.version ?? null });
      if (cancel.status === 'conflict') return { ok: false, reason: 'conflict', conflict: cancel };
      if (cancel.status === 'queued') return { ok: false, reason: 'pending' };
    }
  }
  return completeFollowUp({ ...args, record: task, draft: { ...task.data, ...args.draft }, expectedVersion: task.version ?? null });
}
