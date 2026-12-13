import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { stepsFor } from '@/lib/marketingOS/app';
import { MarketingFilterRow, type MarketingFilter } from '../../MarketingFilterRow';
import { useStudio } from '../../StudioWorkspace';

export interface RequestFilters { purpose: string; type: string; stage: string; owner: string; query: string }
export const NO_FILTERS: RequestFilters = { purpose: '', type: '', stage: '', owner: '', query: '' };

/** The list's one filter row. «معتمد» is the last of the four figures above, not a second way to the same filter. */
export function RequestsFilters({ value, onChange, count, countSaid, tight = false }: {
  value: RequestFilters;
  /** Takes one change at a time, so clearing several filters at once loses none. */
  onChange: (change: Partial<RequestFilters>) => void;
  count: number;
  /** A pressed figure already says how many rows there are (P13.S2.2). */
  countSaid: boolean;
  /** No room for the boxes beside the search, such as a tablet beside the side menu. */
  tight?: boolean;
}) {
  const s = useStudio(), phone = useNarrowScreen(), narrow = phone || tight;
  const stages = [...new Map([
    ...s.data.content.flatMap((c) => stepsFor(c, s.data.versions)),
    ...s.data.versions.flatMap((v) => v.definition.metadata?.steps ?? []),
  ].map((x) => [x.key, x])).values()];
  const filter = (key: 'purpose' | 'type' | 'stage' | 'owner', label: string, all: string, options: [string, string][]): MarketingFilter => ({
    key, label, value: value[key], options: [{ value: '', label: all }, ...options.map(([id, name]) => ({ value: id, label: name }))], onChange: (next) => onChange({ [key]: next }),
  });
  const often = [
    filter('stage', s.text('المرحلة', 'Stage'), s.text('جميع المراحل', 'All stages'), stages.map((t) => [t.key, s.ar ? t.label_ar : t.label_en])),
    filter('owner', s.text('المسؤول', 'Owner'), s.text('كل المسؤولين', 'All owners'), [['unassigned', s.text('غير مسند', 'Unassigned')], ...s.data.people.map((p): [string, string] => [p.id, s.personName(p.id)])]),
    filter('purpose', s.text('الغرض', 'Purpose'), s.text('جميع الأغراض', 'All purposes'), [['paid', s.text('مدفوع', 'Paid')], ['organic', s.text('عضوي', 'Organic')], ['both', s.text('كلاهما', 'Both')]]),
  ];
  const type = filter('type', s.text('نوع المحتوى', 'Content type'), s.text('جميع الأنواع', 'All types'), s.data.types.map((t) => [t.id, s.ar ? t.label_ar : t.label_en]));
  return (
    <MarketingFilterRow label={s.text('تصفية الطلبات', 'Filter requests')}
      search={{ value: value.query, onChange: (query) => onChange({ query }), label: s.text('بحث المحتوى', 'Search content'), placeholder: s.text('ابحث عن محتوى…', 'Search content…') }}
      // A phone, or a page as narrow, keeps them all behind «المزيد», so the list starts higher.
      filters={narrow ? [] : often} more={narrow ? [...often, type] : [type]} onClear={() => onChange(NO_FILTERS)} resultCount={count} totalShownElsewhere={countSaid} />
  );
}
