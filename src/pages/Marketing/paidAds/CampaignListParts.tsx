import { forwardRef, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { PlatformMark, type PlatformKey } from '@/components/ui/standard/PlatformMark';
import './campaignsList.css';

/** A notice that applies now: one compact line with its link, always visible (P13.S7.3, P13.S7.4). */
export const ListNotice = forwardRef<HTMLDivElement, {
  children: ReactNode;
  danger?: boolean;
  /** A result («Updated.») needs no warning icon. */
  plain?: boolean;
  id?: string;
  role?: 'status' | 'alert';
  tabIndex?: number;
  'data-testid'?: string;
}>(function ListNotice({ children, danger = false, plain = false, ...rest }, ref) {
  return <div ref={ref} className={`app-notice cl-notice${danger ? ' danger' : ''}`} {...rest}>
    {!plain && <AlertCircle size={17} aria-hidden="true" />}
    <span>{children}</span>
  </div>;
});

/**
 * One platform's block on the Campaigns list: its mark, its title with the general explanation behind ⓘ, and one line
 * of buttons. `line` is the quiet line under the title: the account, and that there are no campaigns yet (P13.S4.5).
 */
export function PlatformHead({ platform, titleId, title, help, line, children }: {
  platform: PlatformKey; titleId: string; title: string; help: string; line?: ReactNode; children?: ReactNode;
}) {
  return <div className="cl-head">
    <PlatformMark platform={platform} />
    <div className="cl-head__words">
      <div className="cl-title"><h2 id={titleId}>{title}</h2><HelpButton topic={title}>{help}</HelpButton></div>
      {line && <p className="cl-line">{line}</p>}
    </div>
    <div className="cl-head__actions">{children}</div>
  </div>;
}

/** Paused and ended read the same in every table here: the sand chip Google's and LinkedIn's rows already use. */
export const chipTone = (tone: string) => (tone === 'neutral' ? 'info' : tone);

/** The menu's accessible name in a row, and why its actions wait while another one runs. */
export const rowMenuName = (name: string, ar: boolean) => (ar ? `إجراءات أخرى لـ ${name}` : `More actions for ${name}`);
export const busyReason = (busy: boolean, ar: boolean) => (busy ? (ar ? 'انتظر اكتمال الإجراء الحالي.' : 'Wait for the current action to finish.') : undefined);
