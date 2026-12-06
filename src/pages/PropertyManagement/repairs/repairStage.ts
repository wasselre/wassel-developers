/** The six repair stages over the stored request status (display only; the database keeps every state). */
import type { Row } from '@/lib/propertyManagement/api';

export type RepairStage = 'new' | 'quoted' | 'owner' | 'in_progress' | 'done' | 'billed' | 'cancelled';
export const REPAIR_STEPS: Array<Exclude<RepairStage, 'cancelled'>> = ['new', 'quoted', 'owner', 'in_progress', 'done', 'billed'];
export const REPAIR_STAGE_WORDS: Record<RepairStage, [string, string]> = {
  new: ['جديد', 'New'],
  quoted: ['عرض سعر', 'Quoted'],
  owner: ['موافقة المالك', 'Owner approval'],
  in_progress: ['قيد التنفيذ', 'In progress'],
  done: ['منجز', 'Done'],
  billed: ['مفوتر', 'Billed'],
  cancelled: ['ملغى', 'Cancelled'],
};

/** The submitted quote, from a request read (quotes) or a list row (quote). */
export function submittedQuote(row: Row): Row | undefined {
  const quotes = row.quotes as Row[] | undefined;
  if (quotes) return quotes.find((q) => q.status === 'submitted');
  const quote = row.quote as Row | null | undefined;
  return quote && quote.status === 'submitted' ? quote : undefined;
}

export function overOfficeLimit(row: Row, quote = submittedQuote(row)): boolean {
  return !!quote && row.office_limit !== undefined && row.office_limit !== null && Number(quote.amount) > Number(row.office_limit);
}

/** Where a request stands. `billed` needs the request read's bills; a list row stops at `done`. */
export function repairStage(row: Row): RepairStage {
  const status = String(row.status);
  if (status === 'cancelled') return 'cancelled';
  if (status === 'completed' || status === 'closed') {
    const bills = (row.bills ?? []) as Row[];
    return bills.some((b) => b.status !== 'cancelled') ? 'billed' : 'done';
  }
  if (['approved', 'scheduled', 'in_progress'].includes(status)) return 'in_progress';
  const quote = submittedQuote(row);
  if (quote) return overOfficeLimit(row, quote) ? 'owner' : 'quoted';
  if (status === 'awaiting_approval') return 'owner';
  return 'new';
}
