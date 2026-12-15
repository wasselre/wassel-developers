/**
 * When an enquiry in «التأجير والعقود» reads «متأخرة»: once its next step has passed and, for one sent by Sales or the
 * assistant, once its reply deadline has passed too (reply_due_at: the property setting «دقائق الرد على استفسار إيجار
 * جديد» counted in working hours, migration 20261219500000). So one that has just arrived is due, not late.
 */
export function enquiryOverdue(row: Readonly<Record<string, unknown>>, now = Date.now()): boolean {
  const at = (value: unknown) => (value ? new Date(String(value)).getTime() : NaN);
  const next = at(row.next_step_at), reply = at(row.reply_due_at);
  if (Number.isNaN(next) || next >= now) return false;
  return Number.isNaN(reply) || reply < now;
}
