/**
 * One group of the board's items: its name with the full count, the first 10, and «عرض المزيد» for 20 more at a time.
 * How far each group is open is kept in the page's address (?more=overdue-30), so it stays after an action, a refresh
 * and coming back from an item (F5).
 */
import { useCallback, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ShortList } from '@/components/ui/standard/ShortList';
import { n } from './boardFormat';

export const GROUP_FIRST = 10;
export const GROUP_STEP = 20;

export function readShown(raw: string | null, group: string): number {
  const own = (raw ?? '').split('.').find((part) => part.startsWith(`${group}-`));
  const shown = Number(own?.slice(group.length + 1));
  return Number.isInteger(shown) && shown > GROUP_FIRST ? shown : GROUP_FIRST;
}
export const writeShown = (raw: string | null, group: string, shown: number): string =>
  [...(raw ?? '').split('.').filter((part) => part && !part.startsWith(`${group}-`)), `${group}-${shown}`].join('.');

export function BoardGroup<T>({ group, title, items, itemKey, renderItem }: {
  /** The group's name in the address; letters only. */
  group: string; title: string; items: readonly T[]; itemKey: (item: T) => string; renderItem: (item: T) => ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const setShown = useCallback((shown: number) => setParams((old) => {
    const next = new URLSearchParams(old); next.set('more', writeShown(old.get('more'), group, shown)); return next;
  }, { replace: true, preventScrollReset: true }), [group, setParams]);
  if (!items.length) return null;
  return (
    <div className="board__section" data-board-group={group}>
      <h3 className="board__panel-kicker">{title} · <bdi>{n(items.length)}</bdi></h3>
      <ShortList label={title} items={items} itemKey={itemKey} renderItem={renderItem} ownRows rowsClassName="board__items"
        limit={GROUP_FIRST} step={GROUP_STEP} shown={readShown(params.get('more'), group)} onShown={setShown} />
    </div>
  );
}
