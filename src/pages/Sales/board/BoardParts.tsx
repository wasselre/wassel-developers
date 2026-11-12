/**
 * The small pieces every zone of the manager board shares, built from the standard: a section with
 * its h2, a counter (L3.1), an item with its next step and owner (L3.4), a figure that opens its
 * list, a notice, and the panel a list opens in: beside the grid on a computer (L3.3), a sheet on a
 * phone (P3.5).
 */
import type { ReactNode } from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Num } from '@/components/ui/standard/Num';
import { IconButton } from '@/components/ui/standard/Button';
import { icons } from '@/components/ui/standard/icons';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import './board.css';

export function useBoardWords() {
  const isAr = useStandardLanguage() === 'ar';
  return { isAr, t: (en: string, ar: string) => (isAr ? ar : en) };
}

export function BoardSection({ title, meta, children, label }: { title: ReactNode; meta?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <section className="board__section" aria-label={label}>
      <div className="board__section-head">
        <h2 className="board__section-title">{title}</h2>
        {meta && <span className="board__meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

/** L3.1: a number with what it means; red only when it counts late work. Pressing it filters the list under it. */
export function Counter({ value, label, late, pressed, onClick }: { value: string; label: string; late?: boolean; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`board__counter${late ? ' board__counter--late' : ''}`} aria-pressed={pressed} onClick={onClick}>
      <Num className="board__counter-number">{value}</Num>
      <span className="board__counter-label">{label}</span>
    </button>
  );
}

export function Notice({ tone = 'sand', children, role }: { tone?: 'sand' | 'success'; children: ReactNode; role?: 'status' | 'alert' }) {
  const Icon = tone === 'success' ? CheckCircle2 : Info;
  return <p className={`board__notice${tone === 'success' ? ' board__notice--success' : ''}`} role={role}><Icon aria-hidden="true" />{children}</p>;
}

export interface Fact { key: string; label: ReactNode; late?: boolean }

/**
 * One item on a board (L3.4). `title` is the next step or what is wrong, `reason` why, `owner` who owns
 * it. A late item has a red edge and says how late in words (P11.2).
 */
export function BoardItem({ title, reason, owner, ownerLabel, facts = [], chips, late, quiet, actions }: {
  title: ReactNode; reason?: ReactNode; owner?: string | null; ownerLabel: string; facts?: Fact[]; chips?: ReactNode;
  late?: boolean; quiet?: boolean; actions?: ReactNode;
}) {
  return (
    <li className={`board__item${late ? ' board__item--late' : ''}${quiet ? ' board__item--quiet' : ''}`}>
      <div className="board__item-top">
        {chips}
        <h3 className="board__item-title">{title}</h3>
      </div>
      {reason && <p className="board__item-reason">{reason}</p>}
      <ul className="board__facts">
        {owner !== undefined && <li>{ownerLabel}: <strong dir="auto">{owner}</strong></li>}
        {facts.map((f) => <li key={f.key} className={f.late ? 'board__fact--late' : undefined}>{f.label}</li>)}
      </ul>
      {actions && <div className="board__actions">{actions}</div>}
    </li>
  );
}

export type Verdict = boolean | null | 'none';
/** Meets / below / no data, in words; green only for on track (B1.6). */
export function VerdictChip({ ok, t, below = ['Below', 'دون المعيار'], meets = ['Meets', 'ضمن المعيار'] }: {
  ok: Verdict; t: (en: string, ar: string) => string; below?: [string, string]; meets?: [string, string];
}) {
  if (ok === null) return null;
  const tone: StatusTone = ok === 'none' ? 'quiet' : ok ? 'success' : 'sand';
  const text = ok === 'none' ? t('No data', 'لا بيانات') : ok ? t(...meets) : t(...below);
  return <StatusChip tone={tone}>{text}</StatusChip>;
}

/** A figure that opens the rows behind it. */
export function Figure({ label, value, measured = true, note, verdict, facts, pressed, onClick, t, target = false }: {
  label: string; value: string; measured?: boolean; note?: ReactNode; verdict?: Verdict; facts?: Fact[]; pressed: boolean; onClick: () => void;
  t: (en: string, ar: string) => string; target?: boolean;
}) {
  return (
    <button type="button" className="board__figure" aria-pressed={pressed} onClick={onClick}>
      <span className="board__figure-head"><span>{label}</span>{verdict !== undefined && <VerdictChip ok={verdict} t={t} {...(target ? { meets: ['Meets', 'ضمن الهدف'] as [string, string], below: ['Below', 'دون الهدف'] as [string, string] } : {})} />}</span>
      <Num className={`board__figure-value${measured ? '' : ' board__figure-value--none'}`}>{value}</Num>
      {note && <span className="board__figure-note">{note}</span>}
      {!!facts?.length && <span className="board__facts">{facts.map((f) => <span key={f.key} className={f.late ? 'board__fact--late' : undefined}>{f.label}</span>)}</span>}
    </button>
  );
}

/**
 * Where a cell's or a figure's list opens: on a computer beside the grid (L3.3), on a phone as a
 * full-screen sheet (P3.5). With nothing chosen the computer panel says what will appear (W6).
 */
export function DetailPanel({ open, kicker, title, onClose, children, emptyText, closeLabel }: {
  open: boolean; kicker?: string; title: string; onClose: () => void; children: ReactNode; emptyText: string; closeLabel: string;
}) {
  const narrow = useNarrowScreen();
  if (narrow) return <Overlay open={open} onClose={onClose} title={title} phonePresentation="full-screen"><div className="board__dialog">{children}</div></Overlay>;
  return (
    <aside className="board__panel board__card" aria-label={open ? title : emptyText}>
      {open ? <>
        <div className="board__section-head">
          <div>
            {kicker && <p className="board__panel-kicker">{kicker}</p>}
            <h2 className="board__section-title">{title}</h2>
          </div>
          <IconButton label={closeLabel} icon={<icons.close />} onClick={onClose} />
        </div>
        {children}
      </> : <p className="board__meta">{emptyText}</p>}
    </aside>
  );
}
