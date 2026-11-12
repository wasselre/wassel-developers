import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';
import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Trash2, Filter, Link2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FormRow, TextField, Tick } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { parseTypedNumber } from './DynamicField';
import '../records.css';
import { collectViewFields, type ExpandedField } from '@/lib/sectionMirrorExpand';
import type {
  AppModel,
  ModelField,
  ModelView,
  WidgetFilterCondition,
  WidgetFilterOperator,
} from '@/types';

interface ViewEditorProps {
  open: boolean;
  onClose: () => void;
  model: AppModel;
  /** View to edit; null = creating a new view. */
  view: ModelView | null;
  /** Seed field_ids when creating (e.g. current effective columns). */
  initialFieldIds?: string[];
  /** Seed sort when creating. */
  initialSort?: { field_id: string | null; direction: 'asc' | 'desc' | null };
  onSaved: (view: ModelView) => void;
}

export default function ViewEditor({
  open,
  onClose,
  model,
  view,
  initialFieldIds,
  initialSort,
  onSaved,
}: ViewEditorProps) {
  const { t } = useTranslation();
  const { language, currentUserId, saveView, addToast, models } = useAppStore();
  const isAr = language === 'ar';

  // Columns list: local fields (section_mirror containers filtered out) plus
  // virtual mirrored children expanded out of each container. Both are
  // identified by the same compound `id` — local ids are plain field UUIDs;
  // mirrored ids are `${containerId}::${childSlug}`.
  const expandedFields: ExpandedField[] = useMemo(
    () => collectViewFields(model, models),
    [model, models],
  );
  // Only local fields are usable for sort + filter (those need per-record
  // resolution to compare values; we don't do that for mirrored children yet).
  const localFields: ModelField[] = useMemo(
    () => expandedFields.filter((f) => f.kind === 'local').map((f) => f.field),
    [expandedFields],
  );

  const isEdit = view !== null;

  // Seed state — default to fields with show_in_table=true (local only, since
  // mirrored children have no show_in_table semantics).
  const seedFieldIds = view?.field_ids
    ?? initialFieldIds
    ?? localFields.filter((f) => f.show_in_table).map((f) => f.id);

  const [labelAr, setLabelAr] = useState(view?.label_ar ?? '');
  const [labelEn, setLabelEn] = useState(view?.label_en ?? '');
  const [fieldIds, setFieldIds] = useState<string[]>(seedFieldIds);
  const [sortFieldId, setSortFieldId] = useState<string | null>(
    view?.sort_field_id ?? initialSort?.field_id ?? null,
  );
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(
    (view?.sort_direction ?? initialSort?.direction ?? 'asc') as 'asc' | 'desc',
  );
  const [conditions, setConditions] = useState<WidgetFilterCondition[]>(view?.conditions ?? []);
  const [isShared, setIsShared] = useState<boolean>(view?.is_shared ?? false);
  const [isDefault, setIsDefault] = useState<boolean>(view?.is_default ?? false);
  const [error, setError] = useState<string | null>(null);

  // Re-seed the form every time the editor opens (or the target view changes
  // while open). The `useState` initializers above only run on the first
  // mount, and this component stays mounted across opens (the parent toggles
  // `open`). Without this effect, clicking "Edit" on a saved view would show
  // the values from whenever the editor first mounted — usually the blank
  // "create" state — so edits never loaded and users worked around it by
  // creating duplicate views. Guarded on `open` so it doesn't clobber edits
  // while the modal is already open.
  useEffect(() => {
    if (!open) return;
    setLabelAr(view?.label_ar ?? '');
    setLabelEn(view?.label_en ?? '');
    setFieldIds(
      view?.field_ids
        ?? initialFieldIds
        ?? localFields.filter((f) => f.show_in_table).map((f) => f.id),
    );
    setSortFieldId(view?.sort_field_id ?? initialSort?.field_id ?? null);
    setSortDir((view?.sort_direction ?? initialSort?.direction ?? 'asc') as 'asc' | 'desc');
    setConditions(view?.conditions ?? []);
    setIsShared(view?.is_shared ?? false);
    setIsDefault(view?.is_default ?? false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, view]);

  const orderedSelected: ExpandedField[] = fieldIds
    .map((id) => expandedFields.find((f) => f.id === id))
    .filter((f): f is ExpandedField => !!f);
  const unselectedFields: ExpandedField[] = expandedFields.filter((f) => !fieldIds.includes(f.id));

  const toggleField = (id: string) => {
    setFieldIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = fieldIds.indexOf(String(active.id));
    const newIndex = fieldIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    setFieldIds(arrayMove(fieldIds, oldIndex, newIndex));
  };

  const handleSave = () => {
    if (fieldIds.length === 0) {
      setError(t('views.at_least_one_column'));
      return;
    }
    const now = new Date().toISOString();
    const saved: ModelView = {
      id: view?.id ?? uuid(),
      model_id: model.id,
      user_id: view?.user_id ?? currentUserId ?? 'anonymous',
      is_shared: isShared,
      is_default: isDefault,
      label_ar: labelAr.trim() || (labelEn.trim() || t('views.unnamed_view')),
      label_en: labelEn.trim() || (labelAr.trim() || t('views.unnamed_view')),
      field_ids: fieldIds,
      sort_field_id: sortFieldId,
      sort_direction: sortFieldId ? sortDir : null,
      conditions,
      created_at: view?.created_at ?? now,
      updated_at: now,
    };
    saveView(saved);
    addToast(t('toast.saved'), 'success');
    onSaved(saved);
    onClose();
  };

  const NO_SORT = '__none';
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={isEdit ? t('views.edit_current') : t('views.new_view')}
      phonePresentation="full-screen"
      primary={{ label: isEdit ? (isAr ? 'حفظ العرض' : 'Save view') : (isAr ? 'إنشاء العرض' : 'Create view'), onClick: handleSave }}
      secondary={{ label: t('common.cancel'), onClick: onClose }}
    >
      <div className="flex flex-col gap-6">
        {/* Names */}
        <FormRow>
          <TextField label={t('views.view_name_ar')} value={labelAr} onChange={setLabelAr} dir="rtl" />
          <TextField label={t('views.view_name_en')} value={labelEn} onChange={setLabelEn} dir="ltr" />
        </FormRow>

        {/* Columns */}
        <section className="flex flex-col gap-2" aria-labelledby="view-editor-columns">
          <div>
            <h3 id="view-editor-columns" className="records-h3">{t('views.columns')}</h3>
            <p className="records-note">{t('views.columns_hint')}</p>
          </div>

          {/* Selected columns (reorderable) */}
          {orderedSelected.length > 0 && (
            <div className="records-subtable p-2">
              <DndContext collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={fieldIds} strategy={verticalListSortingStrategy}>
                  <div className="flex flex-col gap-1">
                    {orderedSelected.map((ef) => (
                      <ColumnRow
                        key={ef.id}
                        expanded={ef}
                        isAr={isAr}
                        onRemove={() => toggleField(ef.id)}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
          )}

          {/* Add more columns */}
          {unselectedFields.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="records-note">{isAr ? 'حقول أخرى' : 'Other fields'}</span>
              <div className="records-tools">
                {unselectedFields.map((ef) => (
                  <Button key={ef.id} tone="quiet" type="button" icon={<Plus />} onClick={() => toggleField(ef.id)}>
                    {isAr ? ef.field.label_ar : ef.field.label_en}
                    {ef.kind === 'mirrored' && (
                      <span className="records-mirror-chip ms-1">
                        <Link2 size={10} aria-hidden="true" />
                        {isAr ? 'مرآة' : 'Mirrored'}
                      </span>
                    )}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {error && <p className="records-table__error" role="alert">{error}</p>}
        </section>

        {/* Sort — local fields only; mirrored children can't be sorted yet. */}
        <section className="flex flex-col gap-2" aria-labelledby="view-editor-sort">
          <h3 id="view-editor-sort" className="records-h3">{t('views.sort')}</h3>
          <SearchPicker
            label={isAr ? 'الترتيب حسب' : 'Sort by'}
            options={[
              { value: NO_SORT, label: t('views.sort_none') },
              ...localFields.map((f) => ({ value: f.id, label: (isAr ? f.label_ar : f.label_en) || f.name })),
            ]}
            value={sortFieldId ?? NO_SORT}
            onChange={(next) => setSortFieldId(next === NO_SORT ? null : next)}
            recentKey={`view-editor-sort-${model.id}`}
          />
          {sortFieldId && (
            <ChoiceButtons
              label={isAr ? 'اتجاه الترتيب' : 'Sort direction'}
              options={[
                { value: 'asc', label: t('views.sort_asc') },
                { value: 'desc', label: t('views.sort_desc') },
              ]}
              value={sortDir}
              onChange={(next) => setSortDir(next as 'asc' | 'desc')}
            />
          )}
        </section>

        {/* Filters — local fields only. */}
        <ConditionsEditor
          conditions={conditions}
          onChange={setConditions}
          allFields={localFields}
          modelId={model.id}
        />

        {/* Sharing + default */}
        <div className="flex flex-col gap-2">
          <Tick label={t('views.is_shared')} checked={isShared} onChange={setIsShared} />
          <Tick label={t('views.is_default')} checked={isDefault} onChange={setIsDefault} />
        </div>
      </div>
    </Overlay>
  );
}

/** One draggable row in the selected-columns list. */
function ColumnRow({
  expanded,
  isAr,
  onRemove,
}: {
  expanded: ExpandedField;
  isAr: boolean;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: expanded.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };
  const name = (isAr ? expanded.field.label_ar : expanded.field.label_en) || expanded.field.name;
  return (
    <div
      ref={setNodeRef}
      style={style}
      className="records-file records-file--row"
    >
      <IconButton
        {...attributes}
        {...listeners}
        className="cursor-grab"
        label={isAr ? `اسحب لترتيب ${name}` : `Drag to reorder ${name}`}
        icon={<GripVertical />}
      />
      <span className="records-file__title flex-1">{name}</span>
      {expanded.kind === 'mirrored' && (
        <span className="records-mirror-chip">
          <Link2 size={10} aria-hidden="true" />
          {isAr ? 'مرآة' : 'Mirrored'}
        </span>
      )}
      <IconButton tone="danger" label={isAr ? `إزالة عمود ${name}` : `Remove column ${name}`} icon={<Trash2 />} onClick={onRemove} />
    </div>
  );
}

/** Multi-condition filter editor (mirrors dashboard widget pattern). */
function ConditionsEditor({
  conditions,
  onChange,
  allFields,
  modelId,
}: {
  conditions: WidgetFilterCondition[];
  onChange: (conditions: WidgetFilterCondition[]) => void;
  allFields: ModelField[];
  modelId: string;
}) {
  const { t } = useTranslation();
  const { language } = useAppStore();
  const isAr = language === 'ar';

  const operators: { value: WidgetFilterOperator; key: string }[] = [
    { value: 'equals', key: 'condition.equals' },
    { value: 'not_equals', key: 'condition.not_equals' },
    { value: 'contains', key: 'condition.contains' },
    { value: 'greater_than', key: 'condition.greater_than' },
    { value: 'less_than', key: 'condition.less_than' },
    { value: 'is_empty', key: 'condition.is_empty' },
    { value: 'is_not_empty', key: 'condition.is_not_empty' },
  ];

  const needsValue = (op: WidgetFilterOperator) => op !== 'is_empty' && op !== 'is_not_empty';

  const addCondition = () => {
    onChange([...conditions, { id: uuid(), field_id: '', operator: 'equals', value: '' }]);
  };
  const updateCondition = (id: string, updates: Partial<WidgetFilterCondition>) => {
    onChange(conditions.map((c) => (c.id === id ? { ...c, ...updates } : c)));
  };
  // Seed field_path only for range fields; clear it otherwise so stored
  // conditions don't carry a stale path after the user switches field type.
  const pickField = (id: string, nextFieldId: string) => {
    const nextField = allFields.find((f) => f.id === nextFieldId);
    const field_path = nextField?.type === 'range' ? 'min' : undefined;
    updateCondition(id, { field_id: nextFieldId, field_path, value: '' });
  };
  const deleteCondition = (id: string) => {
    onChange(conditions.filter((c) => c.id !== id));
  };

  return (
    <section className="flex flex-col gap-2" aria-labelledby="view-editor-filters">
      <h3 id="view-editor-filters" className="records-h3 records-tools">
        <Filter size={16} aria-hidden="true" />
        {t('views.filters')}
        {conditions.length > 0 && <span className="records-mirror-chip">{conditions.length}</span>}
      </h3>

      {conditions.map((cond, index) => {
        const selectedField = allFields.find((f) => f.id === cond.field_id);
        const n = index + 1;
        const valueLabel = isAr ? `قيمة الشرط ${n}` : `Condition ${n} value`;
        return (
          <div key={cond.id} className="records-papers">
            <div className="records-tools" style={{ justifyContent: 'space-between' }}>
              <span className="records-card__label">{isAr ? `الشرط ${n}` : `Condition ${n}`}</span>
              <IconButton tone="danger" label={isAr ? `حذف الشرط ${n}` : `Delete condition ${n}`} icon={<Trash2 />} onClick={() => deleteCondition(cond.id)} />
            </div>
            <SearchPicker
              label={isAr ? 'الحقل' : 'Field'}
              options={allFields.map((f) => ({ value: f.id, label: (isAr ? f.label_ar : f.label_en) || f.name }))}
              value={cond.field_id}
              onChange={(next) => pickField(cond.id, next)}
              recentKey={`view-editor-field-${modelId}`}
            />
            {/* Range sub-path picker (min vs max). Hidden for empty-checks
                since they evaluate against the whole range value. */}
            {selectedField?.type === 'range' && needsValue(cond.operator) && (
              <ChoiceButtons
                label={isAr ? 'الحد' : 'Bound'}
                options={[
                  { value: 'min', label: isAr ? 'الحد الأدنى' : 'Min' },
                  { value: 'max', label: isAr ? 'الحد الأعلى' : 'Max' },
                ]}
                value={cond.field_path ?? 'min'}
                onChange={(next) => updateCondition(cond.id, { field_path: next })}
              />
            )}
            <SearchPicker
              label={isAr ? 'المقارنة' : 'Comparison'}
              options={operators.map((op) => ({ value: op.value, label: t(op.key) }))}
              value={cond.operator}
              onChange={(next) => updateCondition(cond.id, { operator: next as WidgetFilterOperator })}
              recentKey={`view-editor-operator-${modelId}`}
            />
            {needsValue(cond.operator) && selectedField && (
              selectedField.type === 'dropdown' || selectedField.type === 'multiselect' ? (
                <SearchPicker
                  label={valueLabel}
                  options={(selectedField.options ?? []).map((opt) => ({ value: opt.value, label: (isAr ? opt.label_ar : opt.label_en) || opt.value }))}
                  value={String(cond.value ?? '')}
                  onChange={(next) => updateCondition(cond.id, { value: next })}
                  recentKey={`view-editor-value-${selectedField.id}`}
                />
              ) : selectedField.type === 'checkbox' ? (
                <ChoiceButtons
                  label={valueLabel}
                  options={[
                    { value: 'true', label: t('common.yes') },
                    { value: 'false', label: t('common.no') },
                  ]}
                  value={String(cond.value ?? 'true')}
                  onChange={(next) => updateCondition(cond.id, { value: next === 'true' })}
                />
              ) : selectedField.type === 'number' || selectedField.type === 'currency' || selectedField.type === 'range' ? (
                <NumberCondition
                  label={valueLabel}
                  value={cond.value}
                  onChange={(next) => updateCondition(cond.id, { value: next })}
                />
              ) : selectedField.type === 'date' ? (
                <DatePicker
                  label={valueLabel}
                  value={typeof cond.value === 'string' ? cond.value : ''}
                  onChange={(next) => updateCondition(cond.id, { value: next })}
                  allowPast
                  clearable
                />
              ) : (
                <TextField
                  label={valueLabel}
                  value={String(cond.value ?? '')}
                  onChange={(next) => updateCondition(cond.id, { value: next })}
                />
              )
            )}
            {needsValue(cond.operator) && !selectedField && (
              <TextField
                label={valueLabel}
                value={String(cond.value ?? '')}
                onChange={(next) => updateCondition(cond.id, { value: next })}
              />
            )}
          </div>
        );
      })}

      <div>
        <Button tone="quiet" type="button" icon={<Plus />} onClick={addCondition}>
          {t('views.add_filter')}
        </Button>
      </div>
    </section>
  );
}

/** A number value: keeps what is typed («12.» on the way to «12.5»), saves the number or '' as before. */
function NumberCondition({ label, value, onChange }: { label: string; value: unknown; onChange: (value: number | '') => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextField
      label={label}
      inputMode="decimal"
      dir="ltr"
      value={draft ?? (value === '' || value == null ? '' : String(value))}
      onChange={(next) => {
        setDraft(next);
        const parsed = parseTypedNumber(next);
        onChange(parsed === undefined ? '' : parsed);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
