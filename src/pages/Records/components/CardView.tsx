import { rowById } from '@/lib/records/largeCollections';
import { unitTitleById } from '@/lib/projects/unitTitle';
import { UnitName } from '@/components/projects/UnitName';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { useRowNames } from './TableView';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatDate, normalizeDateValue, toDateValue } from '@/components/ui/standard/dates';
import { money } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import DynamicCell from './DynamicCell';
import '../records.css';
import { resolveMirror, resolveLookupDisplayValue } from '@/lib/mirrorResolver';
import { collectViewFields, readExpandedValue, type ExpandedField } from '@/lib/sectionMirrorExpand';
import { resolveFieldDisplay as resolveTranslatedText, useFieldDisplayVersion } from '@/lib/recordTranslation/resolver';
import { isTranslatableField, kindForField } from '@/lib/valueTranslation/config';
import type { AppModel, AppRecord, ModelField, FieldOption } from '@/types';

/**
 * Resolve a field value to a display string for card title/subtitle.
 * Handles lookups and mirrors so cards never show raw UUIDs or blanks.
 */
function resolveFieldDisplay(
  field: ModelField,
  record: AppRecord,
  allRecords: Record<string, AppRecord[]>,
  allModels: AppModel[],
  isAr: boolean,
): string {
  if (field.type === 'mirror') {
    const res = resolveMirror(field, record.data, allRecords, allModels);
    if (res.status !== 'ok' || !res.targetField) return '—';
    return formatScalar(res.targetField, res.value, isAr, res.targetRecord?.id);
  }
  if (field.type === 'lookup') {
    if (!field.lookup_model_id || !field.lookup_display_field) return '—';
    const linkedRecords = allRecords[field.lookup_model_id] ?? [];
    const targetModel = allModels.find((m) => m.id === field.lookup_model_id);
    const raw = record.data[field.name];
    const resolveOne = (id: unknown): string | null => {
      if (typeof id !== 'string' || !id) return null;
      const linked = rowById(linkedRecords, id);
      if (!linked) return null;
      const v = resolveLookupDisplayValue(linked, field.lookup_display_field!, { targetModel, allModels, allRecords });
      if (v === null || v === undefined || typeof v === 'object') return null;
      return resolveTranslatedText(linked.id, field.lookup_display_field!, String(v), isAr ? 'ar' : 'en', { kind: 'name' });
    };
    if (Array.isArray(raw)) {
      const labels = raw.map(resolveOne).filter((x): x is string => !!x);
      return labels.length > 0 ? labels.join(isAr ? '، ' : ', ') : '—';
    }
    return resolveOne(raw) ?? '—';
  }
  if (field.type === 'unit_picker') {
    const unitModelId = field.unit_picker_unit_model_id ?? allModels.find((m) => m.name === 'units')?.id ?? null;
    const unitRecords = unitModelId ? allRecords[unitModelId] ?? [] : [];
    const raw = record.data[field.name];
    const ids = Array.isArray(raw)
      ? (raw as unknown[]).filter((v): v is string => typeof v === 'string')
      : typeof raw === 'string' && raw
        ? [raw]
        : [];
    const labels = ids
      .map((id) => unitTitleById(unitRecords, id, isAr))
      .filter((x): x is string => !!x);
    return labels.length > 0 ? labels.join(isAr ? '، ' : ', ') : '—';
  }
  return formatScalar(field, record.data[field.name], isAr, record.id);
}

function formatScalar(field: ModelField, value: unknown, isAr: boolean, entityId?: string): string {
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'dropdown') {
    const opt = field.options?.find((o) => o.value === value);
    return opt ? (isAr ? opt.label_ar : opt.label_en) : String(value);
  }
  if (field.type === 'currency') {
    // B6.2: money with «ر.س», Latin digits.
    const n = Number(value);
    if (Number.isFinite(n)) return money(n, isAr ? 'ar' : 'en');
  }
  if (field.type === 'date' || field.type === 'datetime') {
    // The standard's Riyadh calendar day, Latin digits (B6.1).
    const day = normalizeDateValue(String(value));
    return day ? formatDate(day, new Date(), isAr ? 'ar' : 'en') : String(value);
  }
  if (field.type === 'multi_link') {
    const links = Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
    return links.length ? links.join(isAr ? '، ' : ', ') : '—';
  }
  if (isTranslatableField(field)) {
    return resolveTranslatedText(entityId, field.name, value, isAr ? 'ar' : 'en', { kind: kindForField(field) });
  }
  return String(value);
}

/**
 * Resolve the badge option for the card. Handles mirrors of dropdown fields by
 * walking to the TARGET field's options (the mirror carries no options of its own).
 */
function resolveBadgeOption(
  field: ModelField,
  record: AppRecord,
  allRecords: Record<string, AppRecord[]>,
  allModels: AppModel[],
): FieldOption | null {
  if (field.type === 'mirror') {
    const res = resolveMirror(field, record.data, allRecords, allModels);
    if (res.status !== 'ok' || !res.targetField) return null;
    return res.targetField.options?.find((o) => o.value === res.value) ?? null;
  }
  return field.options?.find((o) => o.value === record.data[field.name]) ?? null;
}

/**
 * Display string for an ExpandedField (local OR a section-mirror child). Local
 * fields keep the existing record-based resolution; mirrored children read their
 * value through the section mirror (readExpandedValue) and then format it,
 * resolving lookups against the child's own target model.
 */
function displayExpandedField(
  ef: ExpandedField,
  record: AppRecord,
  allRecords: Record<string, AppRecord[]>,
  allModels: AppModel[],
  model: AppModel,
  isAr: boolean,
): string {
  if (ef.kind === 'local') return resolveFieldDisplay(ef.field, record, allRecords, allModels, isAr);
  const value = readExpandedValue(ef, record, allRecords, model, allModels);
  const field = ef.field;
  if (field.type === 'lookup') {
    if (!field.lookup_model_id || !field.lookup_display_field) return '—';
    const linkedRecords = allRecords[field.lookup_model_id] ?? [];
    const targetModel = allModels.find((m) => m.id === field.lookup_model_id);
    const resolveOne = (id: unknown): string | null => {
      if (typeof id !== 'string' || !id) return null;
      const linked = rowById(linkedRecords, id);
      if (!linked) return null;
      const v = resolveLookupDisplayValue(linked, field.lookup_display_field!, { targetModel, allModels, allRecords });
      if (v === null || v === undefined || typeof v === 'object') return null;
      return resolveTranslatedText(linked.id, field.lookup_display_field!, String(v), isAr ? 'ar' : 'en', { kind: 'name' });
    };
    if (Array.isArray(value)) {
      const labels = value.map(resolveOne).filter((x): x is string => !!x);
      return labels.length > 0 ? labels.join(isAr ? '، ' : ', ') : '—';
    }
    return resolveOne(value) ?? '—';
  }
  return formatScalar(field, value, isAr);
}

/** Badge option for an ExpandedField — mirrored children read the value through the section mirror. */
function badgeOptionForExpanded(
  ef: ExpandedField,
  record: AppRecord,
  allRecords: Record<string, AppRecord[]>,
  allModels: AppModel[],
  model: AppModel,
): FieldOption | null {
  if (ef.kind === 'local') return resolveBadgeOption(ef.field, record, allRecords, allModels);
  const value = readExpandedValue(ef, record, allRecords, model, allModels);
  const v = Array.isArray(value) ? value[0] : value;
  return ef.field.options?.find((o) => o.value === v) ?? null;
}

interface CardViewProps {
  model: AppModel;
  records: AppRecord[];
  onCardClick: (record: AppRecord) => void;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onToggleSelectAll?: () => void;
}

export default function CardView({ model, records, onCardClick, selectedIds, onToggleSelect, onToggleSelectAll }: CardViewProps) {
  const { t } = useTranslation();
  // Narrow selectors — see TableView. (2026-08 perf audit, Symptom B1.)
  const language = useAppStore((s) => s.language);
  const allRecords = useAppStore((s) => s.records);
  const models = useAppStore((s) => s.models);
  const isAr = language === 'ar';
  // Re-render when async translations arrive (titles/subtitles resolve).
  useFieldDisplayVersion();

  const selectionEnabled = !!selectedIds && !!onToggleSelect && !!onToggleSelectAll;
  const allSelected = selectionEnabled && records.length > 0 && records.every((r) => selectedIds!.has(r.id));

  // Resolve config field ids against the expanded field set (local fields PLUS
  // section-mirror children) so cards can show mirrored data the same way the
  // table view does.
  const expandedById = useMemo(() => {
    const m = new Map<string, ExpandedField>();
    for (const ef of collectViewFields(model, models)) m.set(ef.id, ef);
    return m;
  }, [model, models]);
  const titleEf = model.card_config.title_field_id ? expandedById.get(model.card_config.title_field_id) : undefined;
  const subtitleEf = model.card_config.subtitle_field_id ? expandedById.get(model.card_config.subtitle_field_id) : undefined;
  const badgeEf = model.card_config.badge_field_id ? expandedById.get(model.card_config.badge_field_id) : undefined;
  // DG-UI-4a: the same names as the table's row buttons: the linked client for an empty title, type and day when
  // repeated, never an id.
  const rowName = useRowNames(model, records, titleEf?.kind === 'local' ? titleEf.field : null, isAr);
  const shownEfs = model.card_config.shown_field_ids
    .map((id) => expandedById.get(id))
    .filter((ef): ef is ExpandedField => Boolean(ef));

  if (records.length === 0) {
    return (
      <div className="records-panel" style={{ marginBlockStart: 0 }}>
        <p className="records-note">{isAr ? 'لا توجد سجلات بعد' : 'No records yet'}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {selectionEnabled && (
        <div>
          <Button tone="quiet" onClick={onToggleSelectAll}>
            {allSelected ? t('records.deselect_all') : t('records.select_all')}
          </Button>
        </div>
      )}
      <div className="records-record-cards">
      {records.map((record) => {
        const badgeOption = badgeEf ? badgeOptionForExpanded(badgeEf, record, allRecords, models, model) : null;
        const isSelected = selectionEnabled && selectedIds!.has(record.id);
        const name = rowName(record);
        const shownTitle = titleEf ? displayExpandedField(titleEf, record, allRecords, models, model, isAr) : null;
        const title = model.name === 'units' ? name : typeof shownTitle === 'string' && shownTitle.trim() && shownTitle.trim() !== '—' ? shownTitle : name;
        let created = '';
        try { created = formatDate(toDateValue(new Date(record.created_at)), new Date(), isAr ? 'ar' : 'en'); } catch { created = ''; }

        return (
          <article key={record.id} className="records-record-card" data-selected={isSelected || undefined} data-record-card={record.id}>
            <div className="records-record-card__top">
              {/* UI-REC-3: a status chip says the state (no coloured stripe). */}
              {badgeOption ? (
                <StatusChip tone="quiet">
                  <span className="records-tools" style={{ gap: 6 }}>
                    {badgeOption.color && <span className="records-dot" style={{ backgroundColor: badgeOption.color }} aria-hidden="true" />}
                    {isAr ? badgeOption.label_ar : badgeOption.label_en}
                  </span>
                </StatusChip>
              ) : <span />}
              {selectionEnabled && (
                <label className="records-tick records-tick--label" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggleSelect!(record.id)}
                    aria-label={isAr ? `تحديد ${name}` : `Select ${name}`}
                  />
                </label>
              )}
            </div>

            <button type="button" className="records-record-card__open" data-record-open={record.id} onClick={() => onCardClick(record)}>
              <span className="records-record-card__title">{model.name === 'units' ? <UnitName text={title} /> : title}</span>
              {subtitleEf && (
                <span className="records-record-card__subtitle">
                  {displayExpandedField(subtitleEf, record, allRecords, models, model, isAr)}
                </span>
              )}
            </button>

            {shownEfs.length > 0 && (
              <dl className="records-record-card__facts">
                {shownEfs.map((ef) => (
                  <div key={ef.id}>
                    <dt>{isAr ? ef.field.label_ar : ef.field.label_en}</dt>
                    <dd>
                      <DynamicCell
                        field={ef.field}
                        value={readExpandedValue(ef, record, allRecords, model, models)}
                        allRecords={allRecords}
                        recordData={record.data}
                        recordId={record.id}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {created && <Num className="records-record-card__date">{created}</Num>}
          </article>
        );
      })}
      </div>
    </div>
  );
}
