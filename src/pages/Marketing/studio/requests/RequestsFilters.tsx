import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { stepsFor } from '@/lib/marketingOS/app';
import { MarketingSelect } from '../../StandardControls';
import { useStudio } from '../../StudioWorkspace';

export interface RequestFilters { purpose: string; type: string; stage: string; owner: string; query: string }
export const NO_FILTERS: RequestFilters = { purpose: '', type: '', stage: '', owner: '', query: '' };

/** The list's one filter row (P8.1, P13.S5.6), alone in this file for the workspace's own filter row. */
export function RequestsFilters({ value, onChange, figureOn, figureIsCount, onClear, count }: {
  value: RequestFilters; onChange: (value: RequestFilters) => void; figureOn: boolean; figureIsCount: boolean; onClear: () => void; count: number;
}) {
  const s = useStudio();
  const stages = [...new Map([
    ...s.data.content.flatMap((c) => stepsFor(c, s.data.versions)),
    ...s.data.versions.flatMap((v) => v.definition.metadata?.steps ?? []),
  ].map((x) => [x.key, x])).values()];
  const fields: { key: 'purpose' | 'type' | 'stage' | 'owner'; label: string; all: string; options: [string, string][] }[] = [
    { key: 'purpose', label: s.text('الغرض', 'Purpose'), all: s.text('جميع الأغراض', 'All purposes'),
      options: [['paid', s.text('مدفوع', 'Paid')], ['organic', s.text('عضوي', 'Organic')], ['both', s.text('كلاهما', 'Both')]] },
    { key: 'type', label: s.text('نوع المحتوى', 'Content type'), all: s.text('جميع الأنواع', 'All types'),
      options: s.data.types.map((t) => [t.id, s.ar ? t.label_ar : t.label_en]) },
    // «معتمد» is the last of the four figures above, not a second way to the same filter (owner rule 12).
    { key: 'stage', label: s.text('المرحلة', 'Stage'), all: s.text('جميع المراحل', 'All stages'),
      options: stages.map((t) => [t.key, s.ar ? t.label_ar : t.label_en]) },
    { key: 'owner', label: s.text('المسؤول', 'Owner'), all: s.text('كل المسؤولين', 'All owners'),
      options: [['unassigned', s.text('غير مسند', 'Unassigned')], ...s.data.people.map((p): [string, string] => [p.id, s.personName(p.id)])] },
  ];
  const on: ActiveFilter[] = fields.filter((f) => value[f.key]).map((f) => ({
    key: f.key, label: `${f.label}: ${f.options.find(([key]) => key === value[f.key])?.[1] ?? value[f.key]}`, onRemove: () => onChange({ ...value, [f.key]: '' }),
  }));
  return (
    <ListControls
      search={value.query} onSearchChange={(query) => onChange({ ...value, query })}
      searchLabel={s.text('بحث المحتوى', 'Search content')} searchPlaceholder={s.text('ابحث عن محتوى…', 'Search content…')}
      quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} extraFilters={on}
      outsideFiltersOn={figureOn ? 1 : 0} outsideFigureIsCount={figureIsCount} totalShownElsewhere
      resultCount={count} onClearFilters={onClear}
      moreFilters={(
        <div className="rq-more">
          {fields.map((f) => (
            <MarketingSelect key={f.key} label={f.label} value={value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}>
              <option value="">{f.all}</option>
              {f.options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </MarketingSelect>
          ))}
        </div>
      )}
    />
  );
}
