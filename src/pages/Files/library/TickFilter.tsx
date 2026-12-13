/**
 * One filter that holds several values: a compact box that always says its choice («كل الأنواع», the one name, or
 * «نوعان»), opening a short list of the shared ticks with how many files stand behind each. It is the standard's own
 * box and panel (PickerTrigger, PickerPanel), as the marketing CompactFilter is for a single choice.
 */
import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { PickerPanel, PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { searchMatches } from '@/components/ui/standard/search';
import './material.css';

export interface TickOption { value: string; label: string; count?: number }

/** P4.2: a list longer than this starts with a search. */
const SEARCH_FROM = 8;

export function TickFilter({ name, label, all, some, options, value, onChange, hideLabel = false }: {
  /** Marks the box in the page, for checks and styles. */
  name: string;
  label: string;
  /** What the box says with nothing ticked, in full: «كل الأنواع». */
  all: string;
  /** What it says with two ticked or more; default «المختار: 2». */
  some?: (count: number) => string;
  options: readonly TickOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  hideLabel?: boolean;
}) {
  const ar = useStandardLanguage() === 'ar';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const shown = value.length === 0 ? all
    : value.length === 1 ? options.find((option) => option.value === value[0])?.label ?? value[0]!
    : some?.(value.length) ?? (ar ? `المختار: ${value.length}` : `${value.length} chosen`);
  const rows = options.filter((option) => searchMatches(query, option.label));
  const toggle = (option: TickOption) => onChange(value.includes(option.value)
    ? value.filter((chosen) => chosen !== option.value) : [...value, option.value]);

  return (
    <div ref={container} className="marketing-filter tick-filter" data-filter={name} data-on={value.length > 0 || undefined}>
      <PickerTrigger label={label} hideLabel={hideLabel} value={shown} open={open} icon={<ChevronDown />}
        onClick={() => { setQuery(''); setOpen((now) => !now); }} />
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={container}>
        {options.length >= SEARCH_FROM && (
          <TextField label={ar ? `ابحث في ${label}` : `Search ${label}`} hideLabel type="search" value={query} onChange={(next) => setQuery(next)}
            placeholder={ar ? 'ابحث في القائمة' : 'Search the list'} autoComplete="off" />
        )}
        {/* Pressing a tick's words must not hand the focus to the pop-up around this list: the panel would take that as
            leaving it, and close before the tick is made. */}
        <div className="tick-filter__list" role="group" aria-label={label} onMouseDown={(event) => event.preventDefault()}>
          {rows.map((option) => (
            <Tick key={option.value} className="tick-filter__row" checked={value.includes(option.value)} onChange={() => toggle(option)}
              label={<span className="tick-filter__choice"><bdi>{option.label}</bdi>{option.count !== undefined && <Num className="tick-filter__count">{option.count}</Num>}</span>} />
          ))}
          {rows.length === 0 && <p className="tick-filter__none">{options.length === 0
            ? (ar ? 'لا شيء للاختيار منه هنا.' : 'Nothing to choose from here.')
            : (ar ? 'لا نتائج. جرّب كلمة أخرى.' : 'No results. Try another word.')}</p>}
        </div>
        {value.length > 0 && <Button tone="quiet" onClick={() => onChange([])}>{ar ? 'إلغاء كل الاختيارات' : 'Untick all'}</Button>}
      </PickerPanel>
    </div>
  );
}
