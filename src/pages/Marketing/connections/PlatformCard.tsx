import { useId, type ReactNode } from 'react';
import { ChevronDown, CircleUserRound } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { PlatformMark, type PlatformKey } from '@/components/ui/standard/PlatformMark';
import '@/components/ui/standard/tokens.css';
import './PlatformCard.css';

/**
 * One platform as an equal, calm card: its mark, name, one status, a line or two, and its button on the bottom line.
 * Shared by Connections and Accounts (Marketing redesign, 13 Dec 2026) so both pages match. It holds no words, data or
 * permissions of its own: the page passes them, and its own button, so what a button says and does stays the page's.
 */
export interface PlatformCardDetails {
  /** The button that opens them («التفاصيل»). */
  label: string;
  open: boolean;
  onToggle: () => void;
  content: ReactNode;
}

export interface PlatformCardProps {
  platform: PlatformKey;
  /** The heading's id. */
  id?: string;
  name: string;
  headingLevel?: 2 | 3;
  /** One quiet line directly under the name: what the platform supports. */
  subtitle?: ReactNode;
  status: { label: string; tone: StatusTone };
  /**
   * The connected account's own name, «@company»: earth on sand with an account icon (Saad, 13 Dec 2026). Pass it only for
   * a real account that is connected. It is text, not a control. A handle reads left to right in Arabic too; an Arabic
   * page name reads right to left, so a long one is cut at its end and not at its first word.
   */
  account?: string;
  /** The first line: «5 حسابات», or an account that is not connected now. */
  line?: ReactNode;
  /** The second, quieter line: the reason or the next step. The page's own markup is drawn unchanged. */
  note?: ReactNode;
  /** Long text that must be read before the button, always in full (Google's data notice). */
  notice?: ReactNode;
  /** The page's own button, link, or plain text. */
  action?: ReactNode;
  details?: PlatformCardDetails;
}

/** The cards in rows of equal height: three across on a computer, two on a narrow one, one on a phone. */
export function PlatformCardGrid({ label, children }: { label: string; children: ReactNode }) {
  const language = useStandardLanguage();
  return <div className="platform-cards" dir={standardDirection(language)}>
    <div className="platform-cards__grid" role="list" aria-label={label}>{children}</div>
  </div>;
}

export function PlatformCard({ platform, id, name, headingLevel = 2, subtitle, status, account, line, note, notice, action, details }: PlatformCardProps) {
  const generated = useId();
  const headingId = id ?? `${generated}-name`;
  const panelId = `${generated}-details`;
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return <>
    <article className="platform-card" role="listitem" data-platform={platform} aria-labelledby={headingId}>
      <div className="platform-card__head">
        <PlatformMark platform={platform} />
        <div className="platform-card__title">
          <Heading id={headingId} className="platform-card__name">{name}</Heading>
          <StatusChip tone={status.tone} className="platform-card__status">{status.label}</StatusChip>
          {subtitle && <p className="platform-card__subtitle">{subtitle}</p>}
        </div>
      </div>
      {account && <div className="platform-card__account">
        <CircleUserRound aria-hidden="true" />
        <bdi dir="auto" title={account}>{account}</bdi>
      </div>}
      {line && <div className="platform-card__line">{line}</div>}
      {note && <div className="platform-card__note">{note}</div>}
      {notice && <div className="platform-card__notice">{notice}</div>}
      {(action || details) && <div className="platform-card__foot">
        {action}
        {details && <Button type="button" tone="quiet" className="platform-card__toggle" aria-expanded={details.open} aria-controls={details.open ? panelId : undefined}
          aria-label={`${details.label}: ${name}`} icon={<ChevronDown aria-hidden="true" />} onClick={details.onToggle}>{details.label}</Button>}
      </div>}
    </article>
    {/* Full width under the card's row: the grid fills the row's empty places first (dense). */}
    {details?.open && <div className="platform-card__details" id={panelId} role="listitem" aria-label={`${details.label}: ${name}`}>{details.content}</div>}
  </>;
}
