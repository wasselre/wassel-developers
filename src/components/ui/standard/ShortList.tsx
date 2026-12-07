import { useEffect, useRef, useState, type ReactNode } from 'react';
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
}

export function ShortList<T>({ label, items, itemKey, renderItem, limit = 5, total, all, empty = null, className = '' }: ShortListProps<T>) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const [expanded, setExpanded] = useState(false);
  const firstNew = useRef<HTMLLIElement>(null);
  const focusNew = useRef(false);
  const count = Math.max(total ?? items.length, items.length);
  const shown = expanded && !all ? items : items.slice(0, limit);
  useEffect(() => {
    if (!expanded || !focusNew.current) return;
    focusNew.current = false;
    // The rows that just opened start where the list stopped: focus goes there, not back to the top.
    firstNew.current?.focus({ preventScroll: false });
  }, [expanded]);
  if (items.length === 0) return <>{empty}</>;
  return (
    <div className={`standard-short-list ${className}`.trim()} dir={standardDirection(language)}>
      <ul className="standard-short-list__rows" aria-label={label}>
        {shown.map((item, index) => (
          <li key={itemKey(item)} className="standard-short-list__row" ref={index === limit ? firstNew : undefined} tabIndex={index === limit ? -1 : undefined}>
            {renderItem(item)}
          </li>
        ))}
      </ul>
      {all && count > shown.length && (
        <a className={standardLinkClassName('standard-short-list__more', true)} href={all.href} onClick={navigateOnClick(all.href, all.onNavigate)}>
          {ar ? 'عرض الكل' : 'Show all'} (<Num>{count}</Num>)
        </a>
      )}
      {!all && !expanded && items.length > limit && (
        <Button tone="quiet" className="standard-short-list__more" onClick={() => { focusNew.current = true; setExpanded(true); }}>
          {ar ? 'عرض المزيد' : 'Show more'}
        </Button>
      )}
    </div>
  );
}
