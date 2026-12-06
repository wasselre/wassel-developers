/** The owner statement read, explained: the summary line and each line's running balance (display only). */
import type { Row } from '@/lib/propertyManagement/api';
import { PM_STATEMENT_FIELDS } from '../pmFinanceDesign';

export interface SummaryTerm { key: string; ar: string; en: string; amount: number }
/** Opening, every movement in the period that is not zero, and closing, with the database's own signs. */
export function statementTerms(value: Row): { opening: SummaryTerm; moves: SummaryTerm[]; closing: SummaryTerm } {
  const term = (key: string) => { const found = PM_STATEMENT_FIELDS.find(([id]) => id === key)!; return { key, ar: found[1], en: found[2], amount: Number(value[key] ?? 0) }; };
  return {
    opening: term('opening'),
    moves: PM_STATEMENT_FIELDS.map(([key]) => key).filter((key) => key !== 'opening' && key !== 'closing').map(term).filter((t) => t.amount !== 0),
    closing: term('closing'),
  };
}

/** Lines arrive in date order; each carries the balance after it, starting from the opening balance. */
export function withRunningBalance(value: Row): Array<Row & { id: string; balance: number }> {
  let balance = Number(value.opening ?? 0);
  return ((value.lines ?? []) as Row[]).map((line, index) => {
    balance = Math.round((balance + Number(line.amount ?? 0)) * 100) / 100;
    return { ...line, id: String(line.journal_id) + ':' + index, balance };
  });
}
