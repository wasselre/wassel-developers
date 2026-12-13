/**
 * One filter row for a marketing list (P8.1, P13.S5.6): the search, up to three compact filters, «المزيد من التصفية» for
 * the rest, and the count while something is on. A filter in MarketingSelect is drawn as a row of pills, which suits a
 * choice inside a form and fills half a list page; here each filter is one 40 px box that opens a short list.
 *
 * Drawn here rather than by ListControls, whose search and «المزيد» are one block: between them Tab would pass the boxes
 * in another order than the eye. It keeps ListControls' looks. Pages choose this row when they are redesigned;
 * MarketingSelect is unchanged, so a page that is not redesigned yet keeps its look.
 */
import { useMemo, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { SelectField } from '@/components/ui/standard/SelectField';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import '@/components/ui/standard/ListControls.css';
import './marketingFilterRow.css';

export interface MarketingFilter {
  key: string;
  /** The filter's name: «الفترة», «الحالة». Read aloud with the choice. */
  label: string;
  value: string;
  /** The first option is the one the list starts on, and says so in full: «كل الحالات», not «الكل». */
  options: readonly { value: string; label: string; description?: string }[];
  onChange: (value: string) => void;
  /** The value «مسح الكل» returns to; default: the first option's. */
  home?: string;
}

export interface MarketingFilterRowProps {
  /** Names the row for screen readers: «تصفية المنشورات». */
  label: string;
  /** Leave out on a list without a search. */
  search?: { value: string; onChange: (value: string) => void; label: string; placeholder: string };
  /** Up to three stay in the row; the rest open from «المزيد من التصفية». */
  filters?: readonly MarketingFilter[];
  more?: readonly MarketingFilter[];
  /**
   * Returns the whole row to its start in one step: the search emptied and every filter at home. One call on purpose. A
   * page that keeps its filters in one object would otherwise lose all but the last change.
   */
  onClear: () => void;
  /** Leave out where the list has no count of its own. */
  resultCount?: number;
  /** The page says the total elsewhere, in a figure box or a tab (P13.S2.2). */
  totalShownElsewhere?: boolean;
}

const homeOf = (filter: MarketingFilter) => filter.home ?? filter.options[0]?.value ?? '';
const isOn = (filter: MarketingFilter) => filter.value !== homeOf(filter);

/** One filter as a compact box: its choice is always in view (P4.5), and the list opens with a search. */
export function CompactFilter({ filter }: { filter: MarketingFilter }) {
  const options = useMemo(() => filter.options.map((option) => ({ ...option })), [filter.options]);
  return (
    <div className="marketing-filter" data-filter={filter.key} data-on={isOn(filter) || undefined}>
      <SearchPicker label={filter.label} hideLabel noRecent value={filter.value} options={options} onChange={(value) => filter.onChange(value)} />
    </div>
  );
}

export function MarketingFilterRow({ label, search, filters = [], more = [], resultCount, totalShownElsewhere = false, onClear }: MarketingFilterRowProps) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const [open, setOpen] = useState(false);
  const inRow = filters.slice(0, 3), rest = [...filters.slice(3), ...more];
  const restOn = rest.filter(isOn), searching = Boolean(search?.value.trim());
  const on = inRow.filter(isOn).length + restOn.length, narrowed = on > 0 || searching;
  const moreLabel = ar ? 'المزيد من التصفية' : 'More filters';
  const clearAll = <Button tone="secondary" className="standard-list-controls__clear-all" onClick={onClear}>{ar ? 'مسح الكل' : 'Clear all'}</Button>;
  // In the order it is read and tabbed: the search, the boxes, the rest, what the rest has on, «مسح الكل», the count.
  return (
    <div className="marketing-filter-row" role="group" aria-label={label} dir={standardDirection(language)}>
      {search && (
        <div className={`standard-list-controls__search${searching ? ' standard-list-controls__search--filled' : ''}`}>
          <Search aria-hidden="true" />
          <TextField label={search.label} hideLabel value={search.value} onChange={search.onChange} type="search" placeholder={search.placeholder} autoComplete="off"
            suffix={searching ? <IconButton label={ar ? 'مسح البحث' : 'Clear search'} icon={<X />} className="standard-list-controls__clear-search" onClick={() => search.onChange('')} /> : undefined} />
        </div>
      )}
      {inRow.map((filter) => <CompactFilter key={filter.key} filter={filter} />)}
      {rest.length > 0 && (
        <button type="button" className="standard-list-controls__more" aria-haspopup="dialog" onClick={() => setOpen(true)}><SlidersHorizontal aria-hidden="true" /><span>{moreLabel}</span></button>
      )}
      {restOn.map((filter) => {
        const said = `${filter.label}: ${filter.options.find((option) => option.value === filter.value)?.label ?? filter.value}`;
        return (
          <span key={filter.key} className="standard-list-controls__active-chip"><span>{said}</span>
            <IconButton label={ar ? `إزالة تصفية ${said}` : `Remove ${said} filter`} icon={<X />} onClick={() => filter.onChange(homeOf(filter))} /></span>
        );
      })}
      {on > 1 && clearAll}
      {resultCount !== undefined && (
        <span className={narrowed || !totalShownElsewhere ? 'marketing-filter-row__count' : 'standard-visually-hidden'} role="status">{ar ? 'النتائج:' : 'Results:'} <Num>{resultCount}</Num></span>
      )}
      {resultCount === 0 && narrowed && (
        <div className="standard-list-controls__empty" role="status">
          <p>{!searching ? (ar ? 'لا نتائج لهذا الاختيار.' : 'Nothing matches this choice.')
            : ar ? `لا نتائج لـ «${search!.value.trim()}». امسح عوامل التصفية أو جرّب بحثاً آخر.` : `No results for “${search!.value.trim()}”. Clear the filters or try another search.`}</p>
          <Button tone="secondary" onClick={onClear}>{ar ? 'مسح عوامل التصفية' : 'Clear filters'}</Button>
        </div>
      )}
      {rest.length > 0 && (
        <Overlay open={open} onClose={() => setOpen(false)} title={moreLabel}
          primary={{ label: `${ar ? 'عرض النتائج' : 'Show results'}${resultCount === undefined ? '' : ` (${resultCount})`}`, onClick: () => setOpen(false) }}>
          <div className="marketing-filter-row__more">
            {rest.map((filter) => <SelectField key={filter.key} label={filter.label} value={filter.value} options={filter.options} onChange={filter.onChange} />)}
          </div>
        </Overlay>
      )}
    </div>
  );
}
