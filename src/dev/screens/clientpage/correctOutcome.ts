/**
 * Sample answers for «تصحيح النتيجة» on the client page's preview: ?client=financing&correct=<case>. They stand in for the
 * database; scripts/test-correct-outcome-database.mjs proves the real ones.
 *   today | request | review | mine | time | appointment | old | deal | later | failed | refused   (each opens the window)
 */
import { correctionApi, type CorrectionApi, type CorrectionReport, type CorrectionSaved, type CorrectionStart, type CorrectionTask } from '@/lib/appSales/outcomeCorrection';

export const CORRECT_CASES = ['today', 'request', 'review', 'mine', 'time', 'appointment', 'old', 'deal', 'later', 'failed', 'refused'] as const;
export type CorrectCase = (typeof CORRECT_CASES)[number];
export const isCorrectCase = (value: string | null): value is CorrectCase => (CORRECT_CASES as readonly string[]).includes(value ?? '');

const HOUR = 3600_000;
const iso = (hours: number) => new Date(Math.ceil(Date.now() / HOUR) * HOUR + hours * HOUR).toISOString();

export function installCorrectOutcomePreview(which: CorrectCase, ids: { followup: string; client: string; rep: string; colleague: string; project: string | null }) {
  const asked: Array<{ name: string; args: unknown[] }> = [];
  const decided = which === 'review' || which === 'mine';
  const manager = which === 'review';
  const request = { id: 'request-1', result: 'recontact_later', fields: { reschedule_contact_date: iso(72), outcome_notes: 'طلب أن نتصل به بعد أن يرد البنك.' }, choices: {}, note: 'ضغطت النتيجة الخطأ أمس.', why: ['day'], requested_by: ids.rep, requested_at: iso(-3), mine: which === 'mine' };
  let pending: typeof request | null = decided ? request : null;
  const gate: CorrectionStart['gate'] = {
    mode: which === 'deal' ? 'blocked' : which === 'request' || which === 'mine' ? 'request' : 'direct', blocked: which === 'deal' ? 'deal' : null,
    why: which === 'request' || decided ? ['day'] : [], recorded_at: iso(which === 'today' ? -2 : -26), approver: manager,
  };
  const stage = { now: 'خاسر', stage: 'زيارة', ours: true, confirm: which === 'old', allowed: which === 'old' ? ['مهتم', 'موعد زيارة', 'زيارة'] : null };
  const start = (): CorrectionStart => ({
    gate, later_outcome: which === 'later', stage: which === 'deal' ? null : stage, request: pending,
    followup: { id: ids.followup, type: which === 'deal' ? 'reservation_document_follow_up' : 'follow_up_call_after_visit', result: which === 'deal' ? 'payment_received' : 'not_interested', lost_reason: which === 'deal' ? null : 'financing_issue', notes: null, at: gate.recorded_at, by: ids.rep },
    client: { id: ids.client, name: null, stage: 'خاسر', status: 'غير مهتم' }, appointments: [],
  });
  const task = (id: string, type: string, due: string, how: CorrectionTask['how'], needs = false): CorrectionTask => ({ id, type, due_at: due, person: how === 'kept' ? ids.colleague : ids.rep, how, needs_time: needs });
  const api: CorrectionApi = {
    open: async (...args) => { asked.push({ name: 'open', args }); return start(); },
    preview: async (followupId, result, fields, choices) => {
      asked.push({ name: 'preview', args: [followupId, result, fields, choices] });
      await new Promise((done) => setTimeout(done, 150));
      const closes = result === 'invalid_number' || result === 'not_interested';
      const late = which === 'time' && !choices.times?.['task-late'];
      const choice = choices.appointments?.['appointment-1'];
      const next: CorrectionTask | null = result === 'recontact_later' ? task('task-next', 'follow_up_call_after_visit', fields.reschedule_contact_date ?? iso(48), 'new') : result === 'no_answer' ? task('task-next', 'follow_up_call_after_visit', iso(22), 'new') : closes ? null : task('task-next', 'whatsapp_follow_up', iso(47), 'new');
      const report: CorrectionReport = {
        gate, to: result, later_outcome: which === 'later', stage_choice: stage, needs: [...(late && !closes ? ['time' as const] : []), ...(which === 'appointment' && !choice ? ['appointment' as const] : [])],
        client: { stage: ['خاسر', closes ? 'غير مؤهل' : choices.stage ?? 'زيارة'], status: which === 'later' ? ['لا يوجد رد', 'لا يوجد رد'] : ['غير مهتم', result === 'no_answer' ? 'لا يوجد رد' : result === 'recontact_later' ? 'إعادة تواصل لاحقًا' : closes ? 'رقم خاطئ' : 'مهتم'], lost_reason: ['financing_issue', closes ? fields.lost_reason ?? null : null] },
        open: closes ? [] : which === 'later' ? [task('task-kept', 'follow_up_call_after_visit', iso(20), 'kept')] : [...(next ? [next] : []), task('task-late', 'promised_answer', choices.times?.['task-late'] ?? iso(which === 'time' ? -5 : 26), 'back', late)],
        stopped: [], stays_cancelled: which === 'time' ? [{ id: 'task-old', type: 'whatsapp_follow_up', due_at: iso(10), why: 'newer_task' }] : [],
        appointments: which === 'appointment' ? [{ id: 'appointment-1', at: iso(50), now_at: iso(50), now_status: 'cancelled', project_id: ids.project, back: choice === 'back', why: choice === 'back' ? null : choice === 'leave' ? 'left' : 'choose', issues: ['unit_sold'] }] : [],
        messages: { back: which === 'today' ? 2 : 0, left: which === 'time' ? 1 : 0, stopped: 0 }, series: which === 'today' ? [{ sequence: 'sample', change: 'back' }] : [],
      };
      return report;
    },
    correct: async (...args): Promise<CorrectionSaved> => {
      asked.push({ name: 'correct', args });
      if (which === 'failed' && asked.filter((x) => x.name === 'correct').length === 1) throw new Error('Failed to fetch');
      if (which === 'refused') throw new Error('This follow-up was already corrected; choose the newer one');
      if (gate.mode === 'request') { pending = { ...request, result: args[1], mine: true }; return { status: 'requested', replayed: false, request_id: request.id }; }
      return { status: 'corrected', replayed: false, correction_id: 'correction-1' };
    },
    decide: async (...args): Promise<CorrectionSaved> => { asked.push({ name: 'decide', args }); pending = null; return { status: args[1] === 'approve' ? 'approved' : args[1] === 'reject' ? 'rejected' : 'withdrawn', replayed: false }; },
    waiting: async () => ({ approver: manager, requests: pending ? [{ id: request.id, followup_id: ids.followup, client_id: ids.client, client_name: null, from: 'not_interested', to: pending.result, why: pending.why, note: pending.note, requested_by: ids.rep, requested_at: pending.requested_at, mine: pending.mine }] : [] }),
  };
  Object.assign(correctionApi, api);
  return asked;
}
