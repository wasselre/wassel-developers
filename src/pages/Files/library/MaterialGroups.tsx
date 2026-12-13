/**
 * The results of Marketing material: groups of picture cards, or of rows.
 *
 * Every card on the page has one size. The page is one grid of card columns; a group takes as many of them as it has
 * cards, so groups with few files stand side by side, in their order, each heading above its own cards. On a phone every
 * group takes the whole width.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ListFilter } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { BusinessFileRow, FileDocumentTypeRow, LibraryGrouping, LibraryLayout, PageLinkSummary } from '@/types';
import MaterialRow from './MaterialRow';
import MaterialTile from './MaterialTile';
import './material.css';

export interface MaterialGroup { key: string; label: string; rows: BusinessFileRow[]; facetTotal: number | null }

interface Props {
  groups: MaterialGroup[];
  grouping: LibraryGrouping;
  layout: LibraryLayout;
  types: FileDocumentTypeRow[];
  links: Map<string, PageLinkSummary[]>;
  thumbs: Record<string, string>;
  fullUrls: Record<string, string>;
  picturesReady: boolean;
  selectedId: string | null;
  selectedIds: Set<string>;
  onOpen: (f: BusinessFileRow) => void;
  onToggle: (f: BusinessFileRow, additive: boolean) => void;
  onDrillDown: (grouping: LibraryGrouping, key: string) => void;
}

const GAP = 16, NARROWEST = 208, PHONE = 768;
/** How many cards fit beside each other in this width. */
export function cardColumns(width: number, windowWidth: number): number {
  return windowWidth < PHONE ? 2 : Math.max(1, Math.floor((width + GAP) / (NARROWEST + GAP)));
}

export default function MaterialGroups({ groups, grouping, layout, types, links, thumbs, fullUrls, picturesReady, selectedId, selectedIds, onOpen, onToggle, onDrillDown }: Props) {
  const { t } = useTranslation();
  const ar = useAppStore((s) => s.language === 'ar');
  const box = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(4);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setColumns(cardColumns(element.clientWidth, window.innerWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const press = { selectionActive: selectedIds.size > 0, onOpen, onToggle };
  const grid = layout === 'grid';
  return (
    <div ref={box} className={`material-groups${grid ? '' : ' material-groups--list'}`} style={{ '--material-columns': columns } as CSSProperties}>
      {groups.map((group) => (
        <section key={group.key} className="material-group" style={{ '--material-span': Math.min(columns, group.rows.length) } as CSSProperties}>
          {grouping !== 'none' && <GroupHead group={group} grouping={grouping} onDrillDown={onDrillDown} />}
          <div className={grid ? 'material-grid' : 'material-list'}>
            {!grid && (
              <div className="material-list__heads" aria-hidden="true">
                <span>{t('files.library.col.title')}</span>
                <span>{ar ? 'من يراه' : 'Who can see it'}</span>
                <span>{ar ? 'مرتبط بـ' : 'Linked to'}</span>
                <span>{t('files.library.col.owner')}</span>
                <span>{t('files.library.col.date_size')}</span>
              </div>
            )}
            {group.rows.map((file) => {
              const shared = {
                file, types, thumbUrl: thumbs[file.id] ?? null, fullUrl: fullUrls[file.id] ?? null, hideType: grouping === 'document_type',
                active: selectedId === file.id, selected: selectedIds.has(file.id), ...press,
              };
              return grid
                ? <MaterialTile key={`${group.key}:${file.id}`} {...shared} picturesReady={picturesReady} />
                : <MaterialRow key={`${group.key}:${file.id}`} {...shared} links={links.get(file.id)} />;
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function GroupHead({ group, grouping, onDrillDown }: { group: MaterialGroup; grouping: LibraryGrouping; onDrillDown: Props['onDrillDown'] }) {
  const { t } = useTranslation();
  const ar = useAppStore((s) => s.language === 'ar');
  return (
    <div className="material-group__head">
      <h2 className="material-group__name" dir="auto">
        {/* A month and "not linked" have no filter to press. */}
        {group.key === '__none__' || grouping === 'month' ? group.label : (
          <button type="button" onClick={() => onDrillDown(grouping, group.key)} title={ar ? `عرض ${group.label} فقط` : `Show only ${group.label}`}>
            <span>{group.label}</span>
            <ListFilter aria-hidden />
          </button>
        )}
      </h2>
      <span className="material-group__count">
        {group.facetTotal !== null && group.facetTotal !== group.rows.length
          ? t('files.library.group.count_of_total', { shown: group.rows.length, total: group.facetTotal })
          : t('files.library.group.count', { count: group.rows.length })}
      </span>
    </div>
  );
}
