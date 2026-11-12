import { appLocalStorage } from '../../../lib/isolation/storage';
import { forwardRef, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Filter, Plus, X } from 'lucide-react';
import '../records.css';
import { useAppStore } from '@/stores/appStore';
import FieldFilterPopover from './FieldFilterPopover';
import {
  getAdhocFilterableFields,
  isAdhocActive,
  summarizeAdhoc,
  type AdhocFieldFilter,
  type AdhocFilterState,
} from '@/lib/adhocFilterUtils';
import type { AppModel, ModelField } from '@/types';

interface AdvancedFilterPanelProps {
  model: AppModel;
  state: AdhocFilterState;
  onChange: (next: AdhocFilterState) => void;
  /** appLocalStorage key used to persist collapsed/expanded between visits. */
  collapseKey: string;
  /** Initial collapsed state when no appLocalStorage entry exists yet. Defaults
   * to true (collapsed) so every module opens with the filter tucked away;
   * the user's per-model expand/collapse choice is still remembered after
   * the first toggle. */
  defaultCollapsed?: boolean;
  /** Use a fully opaque white background instead of the default translucent
   * `bg-white/50`. Set when the panel floats over the map view, where a
   * 50%-transparent panel let the map bleed through and made the text
   * unreadable. Over a solid page background the translucent default is fine. */
  solid?: boolean;
}

/**
 * Collapsible panel above the toolbar with one chip per filterable field.
 * Click a chip to open a type-aware popover (select, date range, number range, text).
 * Active chips show a summary + clear (X) button.
 */
export default function AdvancedFilterPanel({
  model,
  state,
  onChange,
  collapseKey,
  defaultCollapsed = true,
  solid = false,
}: AdvancedFilterPanelProps) {
  const { t } = useTranslation();
  const { language, records, users, models } = useAppStore();
  const isAr = language === 'ar';

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      const stored = appLocalStorage.getItem(collapseKey);
      if (stored === '1') return true;
      if (stored === '0') return false;
      return defaultCollapsed;
    } catch {
      return defaultCollapsed;
    }
  });
  const [openFieldId, setOpenFieldId] = useState<string | null>(null);
  const anchorsRef = useRef<Record<string, HTMLButtonElement | null>>({});

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try { appLocalStorage.setItem(collapseKey, next ? '1' : '0'); } catch { /* ignore */ }
  };

  // All filterable entries (skip field types with no useful filter input).
  // Mirrored values — scalar `mirror` fields, mirrored sections, and
  // section_mirror fields — are surfaced alongside the model's own fields so
  // users can filter by them too. See getAdhocFilterableFields.
  const filterableFields = useMemo(
    () => getAdhocFilterableFields(model, models),
    [model, models],
  );

  // Count only active filters that still map to a live filterable field. A filter
  // keyed on a deleted field (or a mirror whose hop broke) has no chip to clear
  // it and is ignored by applyAdhocFilters, so it must not inflate the badge.
  const activeCount = useMemo(() => {
    const liveKeys = new Set(filterableFields.map((e) => e.field.id));
    return Object.entries(state).filter(([id, f]) => liveKeys.has(id) && isAdhocActive(f)).length;
  }, [state, filterableFields]);

  const updateFilter = (fieldId: string, next: AdhocFieldFilter | undefined) => {
    const n = { ...state };
    if (!next || !isAdhocActive(next)) delete n[fieldId];
    else n[fieldId] = next;
    onChange(n);
  };

  const clearAll = () => onChange({});

  const openField = filterableFields.find((e) => e.field.id === openFieldId)?.field ?? null;

  return (
    <div className="records-filters" data-solid={solid || undefined}>
      {/* Header (clickable to collapse/expand) */}
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        className="records-filters__head"
      >
        <span className="records-tools">
          <Filter aria-hidden="true" />
          <span>{t('adhoc.title')}</span>
          {activeCount > 0 && <span className="records-filters__count">{activeCount}</span>}
        </span>
        <span className="records-tools">
          {activeCount > 0 && !collapsed && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); clearAll(); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); clearAll(); }
              }}
              className="records-filters__clear"
            >
              {t('adhoc.clear_all')}
            </span>
          )}
          {collapsed ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
        </span>
      </button>

      {/* Body — grid of chips */}
      {!collapsed && (
        <div>
          {filterableFields.length === 0 ? (
            <p className="records-note px-4 pb-4">{t('adhoc.no_filterable_fields')}</p>
          ) : (
            <div className="records-filters__body">
              {filterableFields.map(({ field }) => (
                <FieldChip
                  key={field.id}
                  ref={(el) => { anchorsRef.current[field.id] = el; }}
                  field={field}
                  isAr={isAr}
                  filter={state[field.id]}
                  recordsByModel={records}
                  allModels={models}
                  users={users}
                  onClick={() => setOpenFieldId(openFieldId === field.id ? null : field.id)}
                  onClear={() => updateFilter(field.id, undefined)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {openField && (
        <FieldFilterPopover
          anchorEl={anchorsRef.current[openField.id] ?? null}
          field={openField}
          value={state[openField.id]}
          onChange={(next) => updateFilter(openField.id, next)}
          onClose={() => setOpenFieldId(null)}
        />
      )}
    </div>
  );
}

interface FieldChipProps {
  field: ModelField;
  isAr: boolean;
  filter: AdhocFieldFilter | undefined;
  recordsByModel: Record<string, import('@/types').AppRecord[]>;
  allModels: import('@/types').AppModel[];
  users: import('@/types').User[];
  onClick: () => void;
  onClear: () => void;
}

const FieldChip = forwardRef<HTMLButtonElement, FieldChipProps>(function FieldChip(
  { field, isAr, filter, recordsByModel, allModels, users, onClick, onClear },
  ref,
) {
    const label = isAr ? field.label_ar : field.label_en;
    const active = isAdhocActive(filter);
    const summary = active && filter
      ? summarizeAdhoc(
          filter,
          field,
          isAr,
          field.lookup_model_id
            ? {
                records: recordsByModel[field.lookup_model_id] ?? [],
                displayField: field.lookup_display_field ?? null,
                targetModel: allModels.find((m) => m.id === field.lookup_model_id),
                allModels,
                allRecords: recordsByModel,
              }
            : undefined,
          users,
          field.type === 'location' ? { recordsByModel, models: allModels } : undefined,
        )
      : '';

    return (
      <div className="relative">
        <button
          ref={ref}
          type="button"
          onClick={onClick}
          data-active={active || undefined}
          className="records-filters__chip"
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {!active && <Plus size={14} className="text-copper shrink-0" aria-hidden="true" />}
            <div className="min-w-0 flex-1 flex flex-col">
              <span className="records-filters__chip-label truncate">{label}</span>
              {active && <span className="records-filters__chip-value truncate">{summary || label}</span>}
            </div>
          </div>
          {active && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onClear(); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onClear(); }
              }}
              className="records-filters__clear"
              aria-label={isAr ? `مسح تصفية ${label}` : `Clear the ${label} filter`}
            >
              <X size={14} aria-hidden="true" />
            </span>
          )}
        </button>
      </div>
    );
  });
