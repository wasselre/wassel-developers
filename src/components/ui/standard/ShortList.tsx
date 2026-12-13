import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { navigateOnClick } from './frameLinks';
import { standardDirection, useStandardLanguage } from './language';
import { standardLinkClassName } from './Link';
import { Num } from './Num';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Link.css';
import './ShortList.css';

/**
 * P13.S4.3 (owner approved 7 Dec 2026): a card's list shows its first rows only, 5 by default and 10 for a home page's
 * main card, then «عرض المزيد» opens the rest in place, or «عرض الكل (n)» opens the full list (a page or section) when
 * the card did not load every row. The total shows once, in «عرض الكل (n)»: the card's head does not repeat it
 * (P13.S2.2). Side cards on record pages and the papers card in Settings use it.
 */
export interface ShortListProps<T> {
  /** Names the list for screen readers («آخر الأوراق»). */
  label: string;
  items: readonly T[];
  itemKey: (item: T) => string;
  /** One row's content: a name, a link, a short line; the row itself is drawn here. */
  renderItem: (item: T) => ReactNode;
  /** How many rows show before the rest: 5 (P13.S4.3); 10 for a home page's main card. */
  limit?: number;
  /** How many there are in all when the card loaded only the first rows; default the rows given. */
  total?: number;
  /**
   * The full list, opened with «عرض الكل (n)». Give it whenever the card did not load every row; without it the rest
   * of the rows given open in place with «عرض المزيد».
   */
  all?: { href: string; onNavigate?: Navigate };
  /** What shows when there is nothing: one quiet line (EmptyLine, P13.S4.5). */
  empty?: ReactNode;
  className?: string;
  /**
   * Opens this many more rows at a time instead of all the rest, for a list that can be hundreds long; the button then
   * says how many are left, which a screen reader hears too. With `all`, step and shown do nothing.
   */
  step?: number;
  /** How many rows show now, when the page keeps it (an address, a list that loads again); with onShown. */
  shown?: number;
  onShown?: (shown: number) => void;
  /** renderItem returns exactly one <li>, for a page with its own cards (focus goes to the list's n-th child); rowsClassName then lays them out. */
  ownRows?: boolean;
  rowsClassName?: string;
}

export function ShortList<T>({ label, items, itemKey, renderItem, limit = 5, total, all, empty = null, className = '', step, shown: shownByPage, onShown, ownRows = false, rowsClassName = '' }: ShortListProps<T>) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const [open, setOpen] = useState(limit);
  const list = useRef<HTMLUListElement>(null);
  /** The index of the first row a press opened. */
  const focusNew = useRef<number | null>(null);
  const visible = all ? limit : Math.max(limit, shownByPage ?? open);
  const count = Math.max(total ?? items.length, items.length);
  const shown = items.slice(0, visible);
  const left = items.length - shown.length;
  const openMore = () => {
    // Without a step, opened means every row, also one added later.
    const next = step ? shown.length + step : Infinity;
    focusNew.current = shown.length;
    setOpen(next);
    onShown?.(next);
  };
  useEffect(() => {
    const first = focusNew.current;
    if (first === null) return;
    // Cleared in every case: a later change of the list must not take the focus from somebody who is typing.
    focusNew.current = null;
    const row = list.current?.children[first] as HTMLElement | undefined;
    if (!row) return;
    // The rows that just opened start where the list stopped: focus goes there, not back to the top.
    row.tabIndex = -1;
    row.focus({ preventScroll: false });
  }, [visible]);
  if (items.length === 0) return <>{empty}</>;
  return (
    <div className={`standard-short-list ${className}`.trim()} dir={standardDirection(language)}>
      <ul ref={list} className={`${ownRows ? 'standard-short-list__own' : 'standard-short-list__rows'} ${rowsClassName}`.trim()} aria-label={label}>
        {shown.map((item) => (ownRows
          ? <Fragment key={itemKey(item)}>{renderItem(item)}</Fragment>
          : <li key={itemKey(item)} className="standard-short-list__row">{renderItem(item)}</li>))}
      </ul>
      {all && count > shown.length && (
        <a className={standardLinkClassName('standard-short-list__more', true)} href={all.href} onClick={navigateOnClick(all.href, all.onNavigate)}>
          {ar ? 'عرض الكل' : 'Show all'} (<Num>{count}</Num>)
        </a>
      )}
      {!all && left > 0 && (
        <Button tone="quiet" className="standard-short-list__more" onClick={openMore}>
          {step ? <>{ar ? 'عرض المزيد · بقي' : 'Show more ·'} <Num>{left}</Num>{ar ? '' : ' left'}</> : ar ? 'عرض المزيد' : 'Show more'}
        </Button>
      )}
    </div>
  );
}
