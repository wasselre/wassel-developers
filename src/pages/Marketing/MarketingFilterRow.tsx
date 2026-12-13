/**
 * One filter row for a marketing list (P8.1, P13.S5.6): the search, up to three compact filters, «المزيد من التصفية» for
 * the rest, and the count while something is on. A filter in MarketingSelect is drawn as a row of pills, which suits a
 * choice inside a form and fills half a list page; here each filter is one 40 px box that opens a short list.
 *
 * The search, «المزيد» and the count are the shared ListControls. Pages choose this row when they are redesigned;
 * MarketingSelect is unchanged, so a page that is not redesigned yet keeps its look.
 */
import { useMemo } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { SelectField } from '@/components/ui/standard/SelectField';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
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
  resultCount: number;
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

export function MarketingFilterRow({ label, search, filters = [], more = [], resultCount, totalShownElsewhere = false }: MarketingFilterRowProps) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const inRow = filters.slice(0, 3), rest = [...filters.slice(3), ...more];
  const rowOn = inRow.filter(isOn);
  const chosen: ActiveFilter[] = rest.filter(isOn).map((filter) => ({
    key: filter.key,
    label: `${filter.label}: ${filter.options.find((option) => option.value === filter.value)?.label ?? filter.value}`,
    onRemove: () => filter.onChange(homeOf(filter)),
  }));
  const clear = () => {
    search?.onChange('');
    for (const filter of [...inRow, ...rest]) if (isOn(filter)) filter.onChange(homeOf(filter));
  };
  const boxes = inRow.length > 0 && <div className="marketing-filter-row__filters">{inRow.map((filter) => <CompactFilter key={filter.key} filter={filter} />)}</div>;
  if (!search) {
    return (
      <div className="marketing-filter-row" role="group" aria-label={label} dir={standardDirection(language)}>
        {boxes}
        {rowOn.length > 1 && <Button tone="secondary" onClick={clear}>{ar ? 'مسح الكل' : 'Clear all'}</Button>}
        <span className={rowOn.length || !totalShownElsewhere ? 'marketing-filter-row__count' : 'standard-visually-hidden'} role="status">{ar ? 'النتائج:' : 'Results:'} <Num>{resultCount}</Num></span>
      </div>
    );
  }
  return (
    <div className="marketing-filter-row" role="group" aria-label={label} dir={standardDirection(language)}>
      {boxes}
      <ListControls search={search.value} onSearchChange={search.onChange} searchLabel={search.label} searchPlaceholder={search.placeholder}
        quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} extraFilters={chosen}
        outsideFiltersOn={rowOn.length} outsideFigureIsCount={false} totalShownElsewhere={totalShownElsewhere} resultCount={resultCount} onClearFilters={clear}
        moreFilters={rest.length > 0 ? (
          <div className="marketing-filter-row__more">
            {rest.map((filter) => <SelectField key={filter.key} label={filter.label} value={filter.value} options={filter.options} onChange={filter.onChange} />)}
          </div>
        ) : undefined} />
    </div>
  );
}
