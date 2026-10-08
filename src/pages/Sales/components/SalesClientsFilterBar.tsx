import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import type { FilterOption } from '@/pages/Clients/components/ClientsFilterBar';
import {
  EMPTY_CONDITION,
  EMPTY_SALES_FILTERS,
  MAIN_FIELDS,
  PREFERENCE_FIELDS,
  activeFilterCount,
  activePreferenceCount,
  conditionIsActive,
  opsFor,
  type FieldCondition,
  type FieldKey,
  type FilterMatch,
  type FilterOp,
  type SalesClientFilters,
} from '../lib/salesClientFilters';

export type SalesFilterOptions = Record<FieldKey, FilterOption[]>;

interface Props {
  filters: SalesClientFilters;
  onChange: (next: SalesClientFilters) => void;
  options: SalesFilterOptions;
  isAr: boolean;
}

const FIELD_LABELS: Record<FieldKey, { ar: string; en: string }> = {
  stage: { ar: 'المرحلة', en: 'Stage' },
  status: { ar: 'الحالة', en: 'Status' },
  nextAction: { ar: 'الإجراء التالي', en: 'Next action' },
  projects: { ar: 'المشاريع', en: 'Projects' },
  units: { ar: 'الوحدات', en: 'Units' },
  tags: { ar: 'الوسوم', en: 'Tags' },
  unitType: { ar: 'نوع الوحدة المفضل', en: 'Preferred unit type' },
  readiness: { ar: 'جاهز أو على الخارطة', en: 'Ready or off-plan' },
  city: { ar: 'المدينة المفضلة', en: 'Preferred city' },
  district: { ar: 'الحي المفضل', en: 'Preferred district' },
};

const OP_LABELS: Record<FilterOp, { ar: string; en: string; short_ar: string; short_en: string }> = {
  any: { ar: 'أيٌّ من (أو)', en: 'Is any of (OR)', short_ar: 'أيٌّ من', short_en: 'any of' },
  all: { ar: 'جميع ما يلي (و)', en: 'Has all of (AND)', short_ar: 'جميع', short_en: 'all of' },
  none: { ar: 'ليس أيًّا من (ليس)', en: 'Is none of (NOT)', short_ar: 'ليس', short_en: 'none of' },
  empty: { ar: 'فارغ', en: 'Is empty', short_ar: 'فارغ', short_en: 'is empty' },
  not_empty: { ar: 'غير فارغ', en: 'Is not empty', short_ar: 'غير فارغ', short_en: 'is not empty' },
};

const fieldLabel = (k: FieldKey, isAr: boolean) => (isAr ? FIELD_LABELS[k].ar : FIELD_LABELS[k].en);

/** "any of A, B" / "is empty" — the chip's one-line summary of a condition. */
function summarize(c: FieldCondition, options: FilterOption[], isAr: boolean): string {
  const op = isAr ? OP_LABELS[c.op].short_ar : OP_LABELS[c.op].short_en;
  if (c.op === 'empty' || c.op === 'not_empty') return op;
  const names = c.values.map((v) => options.find((o) => o.value === v)?.label.replace(/ \(\d+\)$/, '') ?? v);
  const shown = names.length > 2 ? `${names.slice(0, 2).join('، ')} +${names.length - 2}` : names.join(isAr ? '، ' : ', ');
  return `${op} ${shown}`;
}

function AndOrToggle({ value, onChange, isAr }: { value: FilterMatch; onChange: (m: FilterMatch) => void; isAr: boolean }) {
  const items: { v: FilterMatch; label: string }[] = [
    { v: 'and', label: isAr ? 'جميعها (و)' : 'All (AND)' },
    { v: 'or', label: isAr ? 'أيٌّ منها (أو)' : 'Any (OR)' },
  ];
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-sand/50 text-xs font-bold">
      {items.map((i) => (
        <button
          key={i.v}
          type="button"
          onClick={() => onChange(i.v)}
          aria-pressed={value === i.v}
          className={`px-2.5 py-1 transition ${value === i.v ? 'bg-copper text-white' : 'bg-white text-charcoal/60 hover:bg-cream'}`}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

/** Operator picker + value checklist for one field. */
function ConditionEditor({
  fieldKey,
  condition,
  options,
  onChange,
  isAr,
}: {
  fieldKey: FieldKey;
  condition: FieldCondition;
  options: FilterOption[];
  onChange: (c: FieldCondition) => void;
  isAr: boolean;
}) {
  const [query, setQuery] = useState('');
  const needsValues = condition.op !== 'empty' && condition.op !== 'not_empty';
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  const toggle = (v: string) =>
    onChange({ ...condition, values: condition.values.includes(v) ? condition.values.filter((x) => x !== v) : [...condition.values, v] });

  return (
    <div className="space-y-2">
      <select
        className="form-input py-1.5! text-sm"
        value={condition.op}
        onChange={(e) => onChange({ ...condition, op: e.target.value as FilterOp })}
        aria-label={isAr ? `طريقة مطابقة ${fieldLabel(fieldKey, true)}` : `${fieldLabel(fieldKey, false)} match`}
      >
        {opsFor(fieldKey).map((op) => (
          <option key={op} value={op}>
            {isAr ? OP_LABELS[op].ar : OP_LABELS[op].en}
          </option>
        ))}
      </select>
      {needsValues &&
        (options.length === 0 ? (
          <p className="px-1 py-2 text-xs text-charcoal/50">{isAr ? 'لا توجد قيم مسجلة بعد.' : 'No values recorded yet.'}</p>
        ) : (
          <>
            {options.length > 8 && (
              <input
                type="search"
                className="form-input py-1! text-sm"
                placeholder={isAr ? 'ابحث في القيم…' : 'Find a value…'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              {shown.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-cream">
                  <input type="checkbox" className="accent-copper" checked={condition.values.includes(o.value)} onChange={() => toggle(o.value)} />
                  <span className="min-w-0 truncate">{o.label}</span>
                </label>
              ))}
              {shown.length === 0 && <p className="px-1.5 py-1 text-xs text-charcoal/50">{isAr ? 'لا نتائج' : 'No matches'}</p>}
            </div>
          </>
        ))}
    </div>
  );
}

/** A filter chip that opens its editor in a popover. */
function FilterChip({
  label,
  summary,
  active,
  onClear,
  isAr,
  wide,
  children,
}: {
  label: string;
  summary: string | null;
  active: boolean;
  onClear: () => void;
  isAr: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <div
        className={`inline-flex max-w-full items-center rounded-lg border text-sm font-semibold transition ${
          active ? 'border-copper bg-copper/10 text-copper' : 'border-sand/60 bg-white text-charcoal/70 hover:bg-cream'
        }`}
      >
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex min-w-0 items-center gap-1.5 px-3 py-1.5">
          <span className="shrink-0">{label}</span>
          {summary && <span className="min-w-0 truncate font-normal">: {summary}</span>}
          <ChevronDown size={14} className="shrink-0 opacity-60" />
        </button>
        {active && (
          <button type="button" onClick={onClear} className="pe-2 ps-0.5" aria-label={isAr ? `إزالة فلتر ${label}` : `Remove ${label} filter`}>
            <X size={14} />
          </button>
        )}
      </div>
      {open && (
        <div
          className={`absolute top-full z-30 mt-1 max-w-[calc(100vw-2rem)] rounded-xl border border-sand/50 bg-white p-3 shadow-lg inset-s-0 ${wide ? 'w-[min(40rem,calc(100vw-2rem))]' : 'w-72'}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Sales workspace Clients filters: name/phone search, then one chip per field
 * (stage, status, next action, projects, units, tags, client preferences). Each
 * field has its own any / all / none / empty condition; the fields combine
 * with AND or OR.
 */
export default function SalesClientsFilterBar({ filters, onChange, options, isAr }: Props) {
  const setField = (k: (typeof MAIN_FIELDS)[number], c: FieldCondition) => onChange({ ...filters, fields: { ...filters.fields, [k]: c } });
  const setPref = (k: (typeof PREFERENCE_FIELDS)[number], c: FieldCondition) =>
    onChange({ ...filters, preferences: { ...filters.preferences, fields: { ...filters.preferences.fields, [k]: c } } });
  const activeCount = activeFilterCount(filters);
  const prefCount = activePreferenceCount(filters);
  const hasAny = activeCount > 0 || !!filters.search.trim();

  return (
    <div className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="pointer-events-none absolute top-1/2 -translate-y-1/2 text-charcoal/40 inset-s-3" />
          <input
            type="search"
            className="form-input py-1.5! ps-9 text-sm"
            placeholder={isAr ? 'ابحث باسم العميل أو رقم الجوال…' : 'Search by client name or phone number…'}
            value={filters.search}
            onChange={(e) => onChange({ ...filters, search: e.target.value })}
            aria-label={isAr ? 'بحث بالاسم أو رقم الجوال' : 'Search by name or phone number'}
          />
        </div>
        {hasAny && (
          <button
            type="button"
            onClick={() => onChange(EMPTY_SALES_FILTERS)}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-terracotta hover:bg-terracotta/10"
          >
            <X size={14} /> {isAr ? 'مسح الكل' : 'Clear all'}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {MAIN_FIELDS.map((k) => {
          const c = filters.fields[k];
          const active = conditionIsActive(c);
          return (
            <FilterChip
              key={k}
              label={fieldLabel(k, isAr)}
              summary={active ? summarize(c, options[k], isAr) : null}
              active={active}
              onClear={() => setField(k, EMPTY_CONDITION)}
              isAr={isAr}
            >
              <ConditionEditor fieldKey={k} condition={c} options={options[k]} onChange={(next) => setField(k, next)} isAr={isAr} />
            </FilterChip>
          );
        })}
        <FilterChip
          label={isAr ? 'تفضيلات العميل' : 'Client preferences'}
          summary={prefCount > 0 ? (isAr ? `${prefCount} شروط` : `${prefCount} condition${prefCount > 1 ? 's' : ''}`) : null}
          active={prefCount > 0}
          onClear={() => onChange({ ...filters, preferences: EMPTY_SALES_FILTERS.preferences })}
          isAr={isAr}
          wide
        >
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-charcoal/60">
            {isAr ? 'العلاقة بين التفضيلات:' : 'Match preferences:'}
            <AndOrToggle value={filters.preferences.match} onChange={(m) => onChange({ ...filters, preferences: { ...filters.preferences, match: m } })} isAr={isAr} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {PREFERENCE_FIELDS.map((k) => (
              <div key={k} className="rounded-lg border border-sand/40 p-2">
                <p className="mb-1.5 text-xs font-bold text-chocolate">{fieldLabel(k, isAr)}</p>
                <ConditionEditor fieldKey={k} condition={filters.preferences.fields[k]} options={options[k]} onChange={(next) => setPref(k, next)} isAr={isAr} />
              </div>
            ))}
          </div>
        </FilterChip>
      </div>

      {activeCount > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-charcoal/60">
          {isAr ? 'إظهار العملاء المطابقين لـ' : 'Show clients matching'}
          <AndOrToggle value={filters.match} onChange={(m) => onChange({ ...filters, match: m })} isAr={isAr} />
          {isAr ? 'الفلاتر أعلاه' : 'of the filters above'}
        </div>
      )}
    </div>
  );
}
