import type { MouseEvent, ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './KeyFigure.css';

/**
 * P13.S3 key-figure boxes (owner approved 7 Dec 2026): the 3–4 figures a person acts on, each a big value, a short label
 * and an optional small hint line, at most about 88 px tall. The value may be a number, an amount, a date or a short
 * status. Units go in the label («المتأخر (ر.س)», P13.S3.3). Only figures the app already has (P13.S3.5).
 */
interface KeyFigureBase {
  key: string;
  label: string;
  /**
   * A number, or text without letters («-1,250», «7/12/2026»), is drawn with Num so its digits and signs keep their
   * order; a date in words or a short status is drawn as given. Leave it undefined while the figure is not known yet: the box shows a quiet «—»,
   * never a false zero (P13.S3.5).
   */
  value: ReactNode;
  /** One short line under the value: a fifth figure, a date, what the figure counts (P13.S3.1). */
  hint?: ReactNode;
  /** `danger` colours the value (late money, overdue work); the label still says what it is. */
  tone?: 'default' | 'danger';
  /**
   * `figure` (24 px) for a number or an amount; `text` (18 px) for a date or a short status, which may take two lines
   * when the box has no hint, so it is never cut on a phone. Default: `text` for a value given as words (a string that
   * holds a letter), else `figure`. On a 390 px phone a box's text has about 140 px (two boxes to a row), so keep dates
   * short («30 نوفمبر», the year in the hint) and hints to a few words: a value that does not fit takes a second line and is
   * never cut; a label or a hint that does not fit ends in an ellipsis.
   */
  kind?: 'figure' | 'text';
}

/**
 * A box that counts something other than the list's own rows opens its list instead of filtering (units on a buildings
 * list, money owed opening collection): with `href` it is a link, else a button. `onOpen` is required: it does the
 * app's own navigation on a plain click, and a modifier or middle click keeps the link's behaviour (a new tab). It
 * shows a chevron at its end and is never shown as pressed. Never together with `onSelect`.
 */
export interface KeyFigureOpens {
  onOpen: () => void;
  href?: string;
  /** What opening it does, for screen readers («عرض الوحدات الشاغرة»). */
  openLabel?: string;
}
interface KeyFigureStill { onOpen?: never; href?: never; openLabel?: never }

export type KeyFigureItem = KeyFigureBase & (KeyFigureStill | KeyFigureOpens);

/** A box that opens its list only when `open` is given (the person may open it), else a plain box. */
export function withOpen(item: KeyFigureBase & KeyFigureStill, open: KeyFigureOpens | null | undefined): KeyFigureItem {
  return open ? { ...item, onOpen: open.onOpen, href: open.href, openLabel: open.openLabel } : item;
}

/** The size a value is drawn at: words get the text size, numbers and amounts the figure size. */
export function keyFigureKind(value: ReactNode, kind?: 'figure' | 'text'): 'figure' | 'text' {
  if (kind) return kind;
  return typeof value === 'string' && /\p{L}/u.test(value) ? 'text' : 'figure';
}

const hasHint = (hint: ReactNode) => hint !== undefined && hint !== null && hint !== '';

/** A box is one of three forms: a filter (`onSelect`, pressed while on, P13.S3.4), one that opens its list (`onOpen`), or plain. */
export type KeyFigureProps = Omit<KeyFigureBase, 'key'> & { className?: string } & (
  | ({ selected?: boolean; onSelect: () => void } & KeyFigureStill)
  | ({ selected?: never; onSelect?: never } & KeyFigureOpens)
  | ({ selected?: boolean; onSelect?: undefined } & KeyFigureStill)
);

/** Refuses a box that is asked to both filter and open: one must go (the type already refuses it at compile time). */
function refuseBoth(label: string) {
  if (import.meta.env?.DEV) throw new Error(`KeyFigure «${label}»: onSelect and onOpen/href are exclusive (P13.S3.4, gap G1)`);
}

/** A part's whole text for its hover title, when it is plain text. */
const fullText = (part: ReactNode) => (typeof part === 'string' && part !== '' ? part : undefined);

const isDigits = (value: ReactNode) => typeof value === 'number' || (typeof value === 'string' && value !== '' && !/\p{L}/u.test(value));

function Parts({ label, value, hint, tone = 'default', kind }: Omit<KeyFigureBase, 'key'>) {
  const unknown = value === undefined || value === null;
  const language = useStandardLanguage();
  const valueClass = ['standard-key-figure__value',
    unknown ? 'standard-key-figure__value--unknown' : '',
    !unknown && keyFigureKind(value, kind) === 'text' ? 'standard-key-figure__value--text' : '',
    !unknown && tone === 'danger' ? 'standard-key-figure__value--danger' : ''].filter(Boolean).join(' ');
  return (
    <>
      {/* P13.S5.7: text cut with «…» shows whole on hover. */}
      <span className="standard-key-figure__label" title={fullText(label)}>{label}</span>
      {unknown ? (
        <span className={valueClass}>
          <span aria-hidden="true">—</span>
          <span className="standard-visually-hidden">{language === 'ar' ? 'لم يُعرف بعد' : 'Not known yet'}</span>
        </span>
      ) : (
        <span className={valueClass} title={isDigits(value) ? undefined : fullText(value)}>{isDigits(value) ? <Num>{value}</Num> : value}</span>
      )}
      {hasHint(hint) && <span className="standard-key-figure__hint" title={fullText(hint)}>{hint}</span>}
    </>
  );
}

/** One key-figure box: a button that filters when `onSelect` is given, else a plain box. */
export function KeyFigure(props: KeyFigureProps) {
  const { selected = false, onSelect, className = '', onOpen, href, openLabel, ...figure } = props;
  const base = `standard-key-figure${hasHint(figure.hint) ? ' standard-key-figure--hinted' : ''}`;
  const language = useStandardLanguage();
  if (onSelect && (onOpen || href)) refuseBoth(figure.label);
  if (onOpen && !onSelect) {
    const Chevron = standardDirection(language) === 'rtl' ? ChevronLeft : ChevronRight;
    const inner = <>
      <Parts {...figure} />
      {openLabel && <span className="standard-visually-hidden">{openLabel}</span>}
      <Chevron className="standard-key-figure__chevron" aria-hidden="true" />
    </>;
    const openClass = `${base} standard-key-figure--open ${className}`.trim();
    if (href) {
      const click = (event: MouseEvent<HTMLAnchorElement>) => {
        // A plain click opens in place; a modifier click keeps the link's own behaviour (a new tab).
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onOpen();
      };
      return <a className={openClass} href={href} onClick={click}>{inner}</a>;
    }
    return <button type="button" className={openClass} onClick={onOpen}>{inner}</button>;
  }
  if (onSelect) {
    return (
      <button type="button" className={`${base} standard-key-figure--filter ${className}`.trim()} aria-pressed={selected} onClick={onSelect}>
        <Parts {...figure} />
      </button>
    );
  }
  return (
    <div className={`${base} ${className}`.trim()}>
      <Parts {...figure} />
    </div>
  );
}

export interface KeyFiguresProps {
  /** Names the group for screen readers («أرقام الصيانة»). */
  label: string;
  items: KeyFigureItem[];
  /**
   * On a list page the boxes are its filters (P13.S3.4): the box whose key is `selected` shows pressed, and choosing a
   * box calls `onSelect` with its key (the page decides what choosing the pressed box again does). Leave both out for
   * plain boxes. Do not also offer the same counts as chips in the filter row.
   */
  selected?: string | null;
  onSelect?: (key: string) => void;
  className?: string;
}

/** The row of key-figure boxes: four per row on a computer, two on a phone (P13.S3.2, P13.S9.3). */
export function KeyFigures({ label, items, selected = null, onSelect, className = '' }: KeyFiguresProps) {
  const language = useStandardLanguage();
  if (items.length === 0) return null;
  return (
    <div
      className={`standard-key-figures ${className}`.trim()}
      role="group"
      aria-label={label}
      dir={standardDirection(language)}
    >
      {/* Four columns on a computer whatever the count (P13.S3.2), so a box keeps its width and one alone never
          stretches across the page (P13.S4.2); two on a phone (KeyFigure.css). */}
      {items.map(({ key, ...figure }) => {
        if (figure.onOpen || figure.href) {
          // Boxes that filter the list and a box that opens another list do not share a row (gap G1).
          if (onSelect) refuseBoth(figure.label);
          return <KeyFigure key={key} {...(figure as Omit<KeyFigureBase, 'key'> & KeyFigureOpens)} />;
        }
        const still = figure as Omit<KeyFigureBase, 'key'>;
        return onSelect ? <KeyFigure key={key} {...still} selected={selected === key} onSelect={() => onSelect(key)} /> : <KeyFigure key={key} {...still} />;
      })}
    </div>
  );
}
