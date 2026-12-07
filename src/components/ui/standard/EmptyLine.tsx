import { Button } from './Button';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './EmptyLine.css';

/**
 * P13.S4.5 (owner approved 7 Dec 2026): inside a page, a card, list or section with nothing in it is ONE quiet line
 * with its first action («لا توجد صيانة مفتوحة — طلب صيانة»), never a box, an icon block or a table with headers.
 * EmptyState (S1) stays for a screen that is empty as a whole.
 */
export interface EmptyLineProps {
  /** What is not there, in a few words: «لا توجد صيانة مفتوحة». */
  message: string;
  /** The first thing to do about it. A greyed action keeps its reason visible (P13.S7.2). */
  action?: { label: string; onClick: () => void; disabledReason?: string };
  className?: string;
}

export function EmptyLine({ message, action, className = '' }: EmptyLineProps) {
  const language = useStandardLanguage();
  return (
    <div className={`standard-empty-line ${className}`.trim()} dir={standardDirection(language)}>
      <span className="standard-empty-line__message">{message}</span>
      {action && (
        <Button tone="quiet" className="standard-empty-line__action" onClick={action.onClick} disabledReason={action.disabledReason}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
