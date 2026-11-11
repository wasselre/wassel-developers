import { Search, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { FilterChip } from './Chips';
import { TextField } from './Field';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './ListControls.css';

export interface ListView {
  key: string;
  label: string;
  count: number;
}

export interface QuickFilter {
  key: string;
  label: string;
}

export interface ListControlsProps {
  views: ListView[];
  activeView: string;
  onViewChange: (key: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  quickFilters: QuickFilter[];
  activeFilters: string[];
  onActiveFiltersChange: (keys: string[]) => void;
  resultCount: number;
  onClearFilters: () => void;
  searchLabel?: string;
  searchPlaceholder?: string;
}

export function ListControls({
  views,
  activeView,
  onViewChange,
  search,
  onSearchChange,
  quickFilters,
  activeFilters,
  onActiveFiltersChange,
  resultCount,
  onClearFilters,
  searchLabel,
  searchPlaceholder,
}: ListControlsProps) {
  const language = useStandardLanguage();
  const selected = quickFilters.filter((filter) => activeFilters.includes(filter.key));
  const clear = () => {
    onSearchChange('');
    onActiveFiltersChange([]);
    onClearFilters();
  };
  return (
    <div className="standard-list-controls" dir={standardDirection(language)}>
      {views.length > 0 && (
        <div className="standard-list-controls__views" aria-label={language === 'ar' ? 'العروض المحفوظة' : 'Saved views'}>
          {views.map((view) => (
            <button
              key={view.key}
              type="button"
              className="standard-list-controls__view"
              aria-pressed={activeView === view.key}
              onClick={() => onViewChange(view.key)}
            >
              <span>{view.label}</span>
              <Num className="standard-list-controls__view-count">{view.count}</Num>
            </button>
          ))}
        </div>
      )}
      <div className="standard-list-controls__search">
        <Search aria-hidden="true" />
        <TextField
          label={searchLabel ?? (language === 'ar' ? 'بحث في القائمة' : 'Search the list')}
          value={search}
          onChange={onSearchChange}
          type="search"
          placeholder={searchPlaceholder ?? (language === 'ar' ? 'الاسم أو الرقم' : 'Name or number')}
          autoComplete="off"
        />
      </div>
      <div className="standard-list-controls__quick-heading">
        <span>{language === 'ar' ? 'تصفية سريعة' : 'Quick filters'}</span>
        <span className="standard-list-controls__count" role="status" aria-live="polite">
          {language === 'ar' ? 'النتائج:' : 'Results:'} <Num>{resultCount}</Num>
        </span>
      </div>
      <div className="standard-list-controls__quick-mask">
        <div className="standard-list-controls__quick">
          {quickFilters.map((filter) => (
            <FilterChip
              key={filter.key}
              pressed={activeFilters.includes(filter.key)}
              onChange={(pressed) => onActiveFiltersChange(pressed
                ? [...activeFilters, filter.key]
                : activeFilters.filter((key) => key !== filter.key))}
            >
              {filter.label}
            </FilterChip>
          ))}
        </div>
      </div>
      {selected.length > 0 && (
        <div className="standard-list-controls__active" aria-label={language === 'ar' ? 'عوامل التصفية النشطة' : 'Active filters'}>
          {selected.map((filter) => (
            <span key={filter.key} className="standard-list-controls__active-chip">
              <span>{filter.label}</span>
              <IconButton
                label={language === 'ar' ? `إزالة تصفية ${filter.label}` : `Remove ${filter.label} filter`}
                icon={<X />}
                onClick={() => onActiveFiltersChange(activeFilters.filter((key) => key !== filter.key))}
              />
            </span>
          ))}
          {selected.length >= 2 && <Button tone="quiet" onClick={clear}>{language === 'ar' ? 'مسح الكل' : 'Clear all'}</Button>}
        </div>
      )}
      {resultCount === 0 && (
        <div className="standard-list-controls__empty" role="status">
          <p>{language === 'ar'
            ? `لا نتائج${search.trim() ? ` لـ «${search.trim()}»` : ''}. امسح عوامل التصفية أو جرّب بحثاً آخر.`
            : `No results${search.trim() ? ` for “${search.trim()}”` : ''}. Clear the filters or try another search.`}</p>
          <Button tone="secondary" onClick={clear}>{language === 'ar' ? 'مسح عوامل التصفية' : 'Clear filters'}</Button>
        </div>
      )}
    </div>
  );
}
