/**
 * Marketing material's one search and filter row (P8.1, P13.S5.6): search, document type, who can see it, sort, «المزيد من
 * التصفية» and the count. The rest is in that sheet, each filter in one place, and whatever is on there shows as a chip
 * that takes itself off.
 *
 * The row is the shared ListControls with the marketing row's classes and its CompactFilter. Most filters here hold
 * several values, which the marketing filter cannot, so those are TickFilter.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { SelectField } from '@/components/ui/standard/SelectField';
import { Tick } from '@/components/ui/standard/Field';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { searchMatches } from '@/components/ui/standard/search';
import { recordTitle } from '@/lib/documents/links';
import { ASPECT_FAMILIES, aspectFamilyLabel } from '@/lib/files/library';
import { LIBRARY_GROUPINGS, LIBRARY_SORTS } from '@/lib/files/libraryUrl';
import { reachLabel } from '@/lib/files/reach';
import { CompactFilter } from '@/pages/Marketing/MarketingFilterRow';
import { useAppStore } from '@/stores/appStore';
import type { BusinessFileFacets, BusinessFileSort, FileDocumentTypeRow, FileVocabDimension, FileVocabRow, LibraryFilters, LibraryGrouping } from '@/types';
import type { AspectFamily, FileReach } from '@/types/files';
import { confidentialityLabel, documentTypeLabel, modelLabel, originLabel, ownerLabel, primaryCategoryLabel, shortDate, statusLabel } from './labels';
import { MATERIAL_GROUPING } from './materialAddress';
import { choicesOf, rememberCounts, type AnyOfKey, type Asked, type RememberedCounts } from './materialChoices';
import { TickFilter, type TickOption } from './TickFilter';
import './material.css';

interface Props {
  /** The live text in the box; the page waits 400 ms before it searches. */
  searchInput: string;
  onSearchInput: (value: string) => void;
  /** What is asked now. */
  q: string;
  filters: LibraryFilters;
  onFilters: (next: LibraryFilters) => void;
  /** The last answer's counts, and the question they answer. */
  facets: BusinessFileFacets | null;
  counted: Asked | null;
  types: FileDocumentTypeRow[];
  vocab: FileVocabRow[];
  sort: BusinessFileSort;
  onSort: (sort: BusinessFileSort) => void;
  grouping: LibraryGrouping;
  onGrouping: (grouping: LibraryGrouping) => void;
  total: number;
  /** No answer yet, so there is no count and no "no results" to show. */
  unanswered: boolean;
  /** Empties the search, every filter here and the grouping; the project stays. */
  onClear: () => void;
}

/** The filters that hold a list of values. */
type ListKey = 'document_type' | 'reach' | 'kind' | 'aspect_family' | 'primary_category' | 'subject' | 'tags' | 'owner_user_id' | 'status' | 'origin' | 'role' | 'asset_nature' | 'acquisition_source' | 'production_state' | 'confidentiality';
const FLAGS = ['unlinked', 'expired', 'duplicate', 'include_archived'] as const;
/** A model can hold tens of thousands of records: the picker is given only the first matches. */
const RECORDS_SHOWN = 30;

export function MaterialBar({ searchInput, onSearchInput, q, filters, onFilters, facets, counted, types, vocab, sort, onSort, grouping, onGrouping, total, unanswered, onClear }: Props) {
  const { t } = useTranslation();
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const text = (a: string, e: string) => (ar ? a : e);
  const users = useAppStore((s) => s.users);
  const models = useAppStore((s) => s.models);

  const [remembered, setRemembered] = useState<RememberedCounts>({});
  useEffect(() => {
    if (facets && counted) setRemembered((before) => rememberCounts(before, counted, facets));
  }, [facets, counted]);

  const listOf = (key: ListKey) => (filters[key] as string[] | undefined) ?? [];
  const set = (key: keyof LibraryFilters, value: unknown) => {
    const next: Record<string, unknown> = { ...filters };
    // An empty list is "match nothing" to the search, so the last value takes the filter with it.
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete next[key]; else next[key] = value;
    onFilters(next as LibraryFilters);
  };

  /* ── names ─────────────────────────────────────────────────────────────── */
  const vocabLabel = (dimension: FileVocabDimension, value: string) => {
    const row = vocab.find((entry) => entry.dimension === dimension && entry.value === value);
    return row ? text(row.label_ar, row.label_en) : dimension === 'primary_category' ? primaryCategoryLabel(value, ar) : value;
  };
  const names: Record<ListKey, { label: string; of: (value: string) => string }> = {
    document_type: { label: text('نوع المستند', 'Document type'), of: (v) => documentTypeLabel(v, types, ar) },
    reach: { label: text('من يراه', 'Who can see it'), of: (v) => reachLabel(v as FileReach, ar) },
    kind: { label: t('files.library.filter.kind'), of: (v) => t(`files.library.kind.${v}`, { defaultValue: v }) },
    aspect_family: { label: text('الاتجاه', 'Orientation'), of: (v) => aspectFamilyLabel(v as AspectFamily, ar) },
    // Two filters were both named after the type. The groups and the row use the document type; this one says what is in it.
    primary_category: { label: text('تصنيف المحتوى', 'Content category'), of: (v) => vocabLabel('primary_category', v) },
    subject: { label: text('التصنيفات الفرعية', 'Secondary types'), of: (v) => documentTypeLabel(v, types, ar) },
    tags: { label: t('files.library.filter.tag'), of: (v) => v },
    owner_user_id: { label: t('files.library.filter.owner'), of: (v) => ownerLabel(v, users, ar) },
    status: { label: t('files.library.filter.status'), of: (v) => statusLabel(v, t) },
    origin: { label: t('files.library.filter.origin'), of: (v) => originLabel(v, t) },
    role: { label: t('files.library.filter.role'), of: (v) => documentTypeLabel(v, types, ar) },
    asset_nature: { label: t('files.library.meta.asset_nature'), of: (v) => vocabLabel('asset_nature', v) },
    acquisition_source: { label: t('files.library.meta.acquisition_source'), of: (v) => vocabLabel('acquisition_source', v) },
    production_state: { label: t('files.library.meta.production_state'), of: (v) => vocabLabel('production_state', v) },
    confidentiality: { label: t('files.library.filter.confidentiality'), of: (v) => confidentialityLabel(v, t) },
  };

  /* ── choices: counted where the search counts them, the company's own list where it does not ─────────── */
  const named = (key: ListKey, values: Array<{ value: string; count?: number }>): TickOption[] => values.map((choice) => ({ ...choice, label: names[key].of(choice.value) }));
  const countedChoices = (key: AnyOfKey & ListKey, known?: readonly string[]) => named(key, choicesOf(key, { q, filters }, facets, remembered, known));
  const listed = (key: ListKey, values: readonly string[]) => named(key, [...new Set([...values, ...listOf(key)])].map((value) => ({ value })));
  const fromVocab = (key: FileVocabDimension & ListKey) => listed(key, vocab.filter((entry) => entry.dimension === key).map((entry) => entry.value));
  const tags = facets?.tag ?? {};

  const ticks = (key: ListKey, options: TickOption[]) => (
    <TickFilter key={key} name={key} label={names[key].label} all={text('الكل', 'All')} options={options} value={listOf(key)} onChange={(next) => set(key, next)} />
  );

  /* ── what is on in the sheet, one chip a value ───────────────────────────── */
  const chips: ActiveFilter[] = [];
  const chip = (key: string, label: string, value: string, onRemove: () => void) => chips.push({ key, label: `${label}: ${value}`, onRemove });
  if (grouping !== MATERIAL_GROUPING) chip('group', t('files.library.group_by'), t(`files.library.grouping.${grouping}`), () => onGrouping(MATERIAL_GROUPING));
  for (const key of ['kind', 'aspect_family', 'primary_category', 'subject', 'tags', 'owner_user_id', 'status', 'origin', 'role', 'asset_nature', 'acquisition_source', 'production_state', 'confidentiality'] as ListKey[]) {
    for (const value of listOf(key)) chip(`${key}:${value}`, names[key].label, names[key].of(value), () => set(key, listOf(key).filter((other) => other !== value)));
  }
  if (filters.linked_model) chip('linked_model', t('files.library.filter.linked_model'), modelLabel(filters.linked_model, models, ar), () => set('linked_model', undefined));
  const withoutRecord = () => { const next = { ...filters }; delete next.record_id; delete next.model_id; return next; };
  const record = useRecordChoice(filters, ar);
  if (filters.record_id) chip('record', t('files.library.filter.record'), record.chosen, () => onFilters(withoutRecord()));
  if (filters.created_from) chip('from', t('files.library.filter.created_from'), shortDate(filters.created_from, ar), () => set('created_from', undefined));
  if (filters.created_to) chip('to', t('files.library.filter.created_to'), shortDate(filters.created_to, ar), () => set('created_to', undefined));
  const flagName = (flag: typeof FLAGS[number]) => (flag === 'include_archived' ? t('files.library.include_archived') : t(`files.library.health.${flag}`));
  for (const flag of FLAGS) if (filters[flag]) chips.push({ key: flag, label: flagName(flag), onRemove: () => set(flag, undefined) });
  if (filters.waiting) chips.push({ key: 'waiting', label: text('بانتظار الاعتماد', 'Waiting for approval'), onRemove: () => set('waiting', undefined) });

  const modelChoices = choicesOf('linked_model', { q, filters }, facets, remembered);
  const sheet = (
    <div className="marketing-filter-row__more material-sheet">
      <SelectField label={t('files.library.group_by')} value={grouping} onChange={(next) => onGrouping(next as LibraryGrouping)}
        options={LIBRARY_GROUPINGS.map((value) => ({ value, label: t(`files.library.grouping.${value}`) }))} />
      <Section title={text('الملف', 'The file')}>
        {ticks('kind', countedChoices('kind'))}
        {ticks('aspect_family', listed('aspect_family', ASPECT_FAMILIES))}
        {ticks('primary_category', fromVocab('primary_category'))}
        {ticks('subject', listed('subject', types.map((type) => type.value)))}
        {ticks('tags', named('tags', [...new Set([...Object.keys(tags), ...listOf('tags')])].map((value) => ({ value, count: tags[value] })).sort((a, b) => (b.count ?? 0) - (a.count ?? 0))))}
      </Section>
      <Section title={text('مرتبط بـ', 'Linked to')}>
        <SearchPicker label={t('files.library.filter.linked_model')} noRecent value={filters.linked_model ?? ''}
          options={[{ value: '', label: text('الكل', 'All') }, ...modelChoices.map(({ value, count }) => ({ value, label: modelLabel(value, models, ar), description: count === undefined ? undefined : t('files.library.group.count', { count }) }))]}
          onChange={(value) => set('linked_model', value)} />
        <SearchPicker label={t('files.library.filter.record')} noRecent value={filters.record_id ?? ''} valueLabel={filters.record_id ? record.chosen : undefined}
          placeholder={filters.linked_model ? text('الكل', 'All') : text('اختر النموذج أولاً', 'Choose a model first')} disabled={!filters.linked_model && !filters.record_id}
          searchPlaceholder={t('files.library.filter.record_search')} onSearch={record.search} options={record.options}
          onChange={(value) => { if (value && record.modelId) onFilters({ ...filters, model_id: record.modelId, record_id: value }); else onFilters(withoutRecord()); }} />
        {ticks('owner_user_id', countedChoices('owner_user_id'))}
      </Section>
      <Section title={text('الحالة والمصدر', 'State and source')}>
        {ticks('status', countedChoices('status'))}
        {ticks('origin', countedChoices('origin'))}
        {ticks('role', countedChoices('role'))}
        {ticks('asset_nature', fromVocab('asset_nature'))}
        {ticks('acquisition_source', fromVocab('acquisition_source'))}
        {ticks('production_state', fromVocab('production_state'))}
      </Section>
      <Section title={text('المتابعة', 'Upkeep')}>
        {FLAGS.map((flag) => (
          <Tick key={flag} checked={Boolean(filters[flag])} onChange={(on) => set(flag, on || undefined)}
            label={<span className="tick-filter__choice">{flagName(flag)}{flag !== 'include_archived' && facets?.health && <Num className="tick-filter__count">{facets.health[flag]}</Num>}</span>} />
        ))}
      </Section>
    </div>
  );

  // Given to ListControls, so they come after the search for the eye and for Tab.
  const boxes = (
    <div className="marketing-filter-row__filters">
      <TickFilter name="document_type" hideLabel label={names.document_type.label} all={text('كل الأنواع', 'All types')}
        some={(count) => text(count === 2 ? 'نوعان' : count <= 10 ? `${count} أنواع` : `${count} نوعاً`, `${count} types`)}
        options={countedChoices('document_type', types.map((type) => type.value))} value={listOf('document_type')} onChange={(next) => set('document_type', next)} />
      <TickFilter name="reach" hideLabel label={names.reach.label} all={text('يراه: الكل', 'Seen by: all')}
        options={countedChoices('reach')} value={listOf('reach')} onChange={(next) => set('reach', next)} />
      <CompactFilter filter={{ key: 'sort', label: t('files.library.sort_by'), value: sort, onChange: (next) => onSort(next as BusinessFileSort), options: LIBRARY_SORTS.map((value) => ({ value, label: t(`files.library.sort.${value}`) })) }} />
    </div>
  );

  return (
    <div className="marketing-filter-row material-bar" role="group" aria-label={text('تصفية مواد التسويق', 'Filter the marketing material')} dir={standardDirection(language)} data-unanswered={unanswered || undefined}>
      <ListControls search={searchInput} onSearchChange={onSearchInput} searchLabel={text('ابحث في مواد التسويق', 'Search the marketing material')} searchPlaceholder={text('عنوان أو وصف أو وسم', 'Title, description or tag')}
        afterSearch={boxes} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} extraFilters={chips}
        outsideFiltersOn={(listOf('document_type').length > 0 ? 1 : 0) + (listOf('reach').length > 0 ? 1 : 0)} outsideFigureIsCount={false}
        moreFilters={sheet} resultCount={total} onClearFilters={onClear} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="material-sheet__section" aria-label={title}>
      <h3>{title}</h3>
      <div className="material-sheet__fields">{children}</div>
    </section>
  );
}

/** One record of the linked model, from what the app already holds: a record the person cannot see was never there. */
function useRecordChoice(filters: LibraryFilters, ar: boolean) {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const [term, setTerm] = useState('');
  const model = models.find((entry) => entry.name === filters.linked_model);
  const options: Array<{ value: string; label: string }> = [];
  for (const record of (model && records[model.id]) || []) {
    const label = recordTitle(model, record, ar);
    if (searchMatches(term, label)) options.push({ value: record.id, label });
    if (options.length >= RECORDS_SHOWN) break;
  }
  const held = filters.record_id && filters.model_id ? (records[filters.model_id] ?? []).find((record) => record.id === filters.record_id) : undefined;
  return {
    modelId: model?.id ?? null,
    options: model ? [{ value: '', label: ar ? 'الكل' : 'All' }, ...options] : [],
    search: setTerm,
    /** A record the app does not hold shows the start of its id: it is what narrows the list, and it can be removed. */
    chosen: held ? recordTitle(models.find((entry) => entry.id === held.model_id), held, ar) : filters.record_id?.slice(0, 8) ?? '',
  };
}
