/**
 * Grid | List, Grid first, as the Files library offers it. The choice is kept the way the library keeps it: in the page's
 * own address (`?layout=list`; Grid is the address without it), so a reload, Back and a copied link all return to it and
 * every screen keeps its own.
 */
import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';

export type GridList = 'grid' | 'list';

export function useGridList(): [GridList, (next: GridList) => void] {
  const [params, setParams] = useSearchParams();
  const value: GridList = params.get('layout') === 'list' ? 'list' : 'grid';
  const set = useCallback((next: GridList) => {
    if (next === value) return;
    setParams((old) => {
      const changed = new URLSearchParams(old);
      if (next === 'list') changed.set('layout', 'list'); else changed.delete('layout');
      return changed;
    });
  }, [setParams, value]);
  return [value, set];
}

/** What the element that shows the list needs, so the switch and the list are one thing to a screen reader. */
export function gridListPanel(id: string, value: GridList) {
  return { id: `${id}-panel`, role: 'tabpanel', 'aria-labelledby': viewSwitchTabId(id, value) } as const;
}

export function GridListSwitch({ id, value, onChange, label, className }: {
  /** A stable id on the page; the list's element takes `{...gridListPanel(id, value)}`. */
  id: string;
  value: GridList;
  onChange: (next: GridList) => void;
  /** Names the switch for screen readers: «عرض التصاميم». */
  label: string;
  className?: string;
}) {
  const ar = useStandardLanguage() === 'ar';
  return (
    <ViewSwitch id={id} panelId={`${id}-panel`} label={label} value={value} className={className} onChange={(key) => onChange(key === 'list' ? 'list' : 'grid')}
      items={[{ key: 'grid', label: ar ? 'شبكة' : 'Grid' }, { key: 'list', label: ar ? 'قائمة' : 'List' }]} />
  );
}
