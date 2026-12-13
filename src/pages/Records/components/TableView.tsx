import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { Pencil, Trash2, ArrowUpDown, Check, X, Link2, ExternalLink } from 'lucide-react';
import DynamicCell from './DynamicCell';
import DynamicField from './DynamicField';
import PhoneInput from './PhoneInput';
import RangeField from './RangeField';
import LookupCombobox from './LookupCombobox';
import { lookupFilterPredicate, lookupFilterDefaults } from '@/lib/lookupFilter';
import LocationCascadeField from './LocationCascadeField';
import MultiSelect from './MultiSelect';
import {
  ImageFieldInput,
  MultiImageFieldInput,
  FileFieldInput,
  MultiFileFieldInput,
} from './DriveFieldInputs';
import { VideoFieldInput, MultiVideoFieldInput } from './VideoField';
import AttachmentFieldInput from './AttachmentFieldInput';
import { filterEligibleAssignees } from '@/lib/assigneeEligibility';
import { collectViewFields, readExpandedValue, type ExpandedField } from '@/lib/sectionMirrorExpand';
import { canEditRecord, getFieldPermission, hasPermission } from '@/lib/permissions';
import type { AppModel, AppRecord, AttachmentRef, ModelField, ModelView } from '@/types';
import { sortRecordsByFieldName, type SortCtx } from '@/lib/recordSort';
import { getEntityFieldText, useRecordTranslationVersion } from '@/lib/recordTranslation/store';
import { shortenGoogleMapsUrl } from '@/lib/urlUtils';
import { resolveLookupLabel } from '@/lib/mirrorResolver';
import { unitNames, unitRecordTitle, unitSearchText } from '@/lib/projects/unitTitle';
import { rowById } from '@/lib/records/largeCollections';
import { riyadhInputValue } from '@/lib/time/riyadhInput';
import { formatDate, formatTime } from '@/components/ui/standard/dates';
import { DELETE_TEXT, salesRouted } from '../salesRouted';
import type { RowLinkHold } from '../useRecordDelete';
import { OWN_NAME_SLUGS } from '../recordTitles';
import { saveConflictText } from '@/lib/parties/errors';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import '../records.css';

interface TableViewProps {
  model: AppModel;
  records: AppRecord[];
  onRowClick: (record: AppRecord) => void;
  onDelete: (record: AppRecord) => void;
  /**
   * DHI-BW-4: rows other records link to (known in the browser). Their «حذف» opens the held explanation (with retire
   * for a client someone may change) instead of the delete question; the reason, worked out once per row, is its
   * description and tooltip, with one line under the table (BW4-BW-1, BW4-RV-2).
   */
  linkHold?: RowLinkHold | null;
  /** The row whose linked-record check is running (its «حذف» is busy meanwhile). */
  checkingDeleteId?: string | null;
  /**
   * Optional saved view. When provided, its field_ids (in order) drive columns
   * and its sort is used as the initial sort. When absent, columns fall back
   * to fields with `show_in_table=true` (with the title field prepended).
   */
  view?: ModelView | null;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onToggleSelectAll?: () => void;
  /**
   * Read-only overview mode. When true: clicking a row calls `onRowClick`
   * (instead of starting inline edit), and the per-row actions column (open /
   * delete) is hidden. Columns are still sortable. Used by the Client Details
   * "Related Records" tables, which are a read-only 360 view — edits happen on
   * each record's own page.
   */
  readOnly?: boolean;
  /**
   * Controlled sort. The paginated list pages (Records list, Units tab) own the
   * sort so it applies to the FULL dataset before pagination — otherwise a
   * column-header click would only reorder the visible page, and computed
   * rollup columns (e.g. All Projects' Project Details) couldn't sort globally.
   * When `onToggleSort` is provided, TableView renders `records` as-is (already
   * sorted upstream) and reports header clicks via `onToggleSort`. When omitted,
   * TableView sorts internally — used by the read-only Related-Records tables,
   * which receive the full unpaginated match set.
   */
  sortField?: string | null;
  sortDir?: 'asc' | 'desc';
  onToggleSort?: (fieldName: string) => void;
  /**
   * Optional leading badge column, rendered between the selection checkbox and
   * the first field column. Returning null for a row leaves its cell empty.
   *
   * Deliberately generic — TableView stays a schema-driven table and knows
   * nothing about what the badge means. The market listings page uses it to mark
   * a row that represents several broker ads for one property; anything else
   * that needs a per-row affordance can reuse it.
   */
  rowBadge?: (record: AppRecord) => React.ReactNode;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The name a row's buttons («تحديد …», «فتح …», «حذف …») use. A title that links to another record (a follow-up's
 * client) reads as that record's label, never its id (DB-BW-4); with no readable name it says «السجل».
 */
/** The readable name a field gives this record: a linked record's label, or its own text; null when it has none. */
function fieldName(record: AppRecord, field: ModelField, ctx: { models: AppModel[]; allRecords: Record<string, AppRecord[]> }, isAr: boolean): string | null {
  const raw = record.data[field.name];
  if (field.type === 'lookup') {
    if (!field.lookup_model_id || !field.lookup_display_field) return null;
    const targetModel = ctx.models.find((m) => m.id === field.lookup_model_id);
    const linked = ctx.allRecords[field.lookup_model_id] ?? [];
    const names = (Array.isArray(raw) ? raw : [raw])
      .map((id) => rowById(linked, id))
      .map((row) => (row ? resolveLookupLabel(row, field.lookup_display_field!, { targetModel, allModels: ctx.models, allRecords: ctx.allRecords }) : null))
      .filter((name): name is string => !!name);
    return names.length ? names.join(isAr ? '، ' : ', ') : null;
  }
  const text = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
  return text && !UUID.test(text) ? text : null;
}

/** A date or time is no name (DHI-UI-1, as recordPageTitle's DF-RV-2): an appointment's «2026-11-08T18:00:00+03:00». */
const TIME_FIELD_TYPES = new Set(['date', 'datetime', 'time']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/**
 * The name a row's buttons («تحديد …», «فتح …», «حذف …») use: the title field, a linked title read as the linked
 * record's name, never its id (DB-BW-4). A date or time title is no name (DHI-UI-1). When the title gives no name,
 * the first linked client names it (DG-BW-2); with no readable name it says «السجل».
 */
export function recordRowName(
  record: AppRecord,
  titleField: ModelField | null,
  ctx: { models: AppModel[]; allRecords: Record<string, AppRecord[]>; model?: AppModel },
  isAr: boolean,
): string {
  const fallback = isAr ? 'السجل' : 'record';
  if (ctx.model?.name === 'units' && unitSearchText(unitNames(record.data))) return unitRecordTitle(ctx.allRecords[ctx.model.id], record, isAr);
  const own = titleField && !TIME_FIELD_TYPES.has(titleField.type) ? fieldName(record, titleField, ctx, isAr) : null;
  if (own) return own;
  // DHI-UI-2: the record's own name (a unit's unit_number …) before the client and before «السجل», as recordPageTitle.
  for (const slug of OWN_NAME_SLUGS) {
    const raw = record.data[slug];
    const text = typeof raw === 'string' || (typeof raw === 'number' && Number.isFinite(raw)) ? String(raw).trim() : '';
    if (text && !UUID.test(text) && !ISO_DATE.test(text)) return text;
  }
  const clientsId = ctx.models.find((m) => m.name === 'clients')?.id;
  const clientField = clientsId
    ? ctx.model?.schema.sections.flatMap((section) => section.fields).find((f) => f.type === 'lookup' && f.lookup_model_id === clientsId && f.id !== titleField?.id)
    : undefined;
  return (clientField && fieldName(record, clientField, ctx, isAr)) || fallback;
}

/** A choice field that says what kind of record this is (followup_type, unit_type, type …). */
const isTypeField = (field: ModelField) => /(^|_)type$/.test(field.name);
const CHOICE_TYPES = ['dropdown', 'multiselect', 'section_selector'];

/**
 * What tells apart rows that share a name (DG-UI-4): the record's type (DHI-UI-2: followup_type before its status),
 * else its first choice, and the first date column's day, «متابعة واتس اب · 13 نوفمبر». With `withTime`, a time of
 * day is added for rows that fall on the same day. Empty when the row has neither.
 */
export function recordRowDetail(record: AppRecord, fields: ModelField[], isAr: boolean, withTime = false): string {
  const parts: string[] = [];
  const choices = fields.filter((f) => CHOICE_TYPES.includes(f.type) && !isEmptyValue(record.data[f.name]));
  for (const choice of [...choices.filter(isTypeField), ...choices.filter((f) => !isTypeField(f))]) {
    const values = Array.isArray(record.data[choice.name]) ? (record.data[choice.name] as unknown[]) : [record.data[choice.name]];
    const labels = values.map((v) => choice.options?.find((o) => o.value === v)).map((o) => (o ? (isAr ? o.label_ar : o.label_en) || o.label_en || o.label_ar : null)).filter((x): x is string => !!x);
    if (labels.length) { parts.push(labels.join(isAr ? '، ' : ', ')); break; }
  }
  const dateField = fields.find((f) => (f.type === 'date' || f.type === 'datetime') && typeof record.data[f.name] === 'string' && record.data[f.name]);
  const source = dateField ? record.data[dateField.name] : record.created_at;
  // A date-only value is its own day; a time is read as its Riyadh day.
  const dateOnly = typeof source === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(source);
  const local = dateOnly ? `${source}T` : riyadhInputValue(source);
  const day = local.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const time = local.slice(11, 16);
    parts.push(withTime && /^\d{2}:\d{2}$/.test(time)
      ? `${formatDate(day, new Date(), isAr ? 'ar' : 'en')} ${formatTime(time, isAr ? 'ar' : 'en')}`
      : formatDate(day, new Date(), isAr ? 'ar' : 'en'));
  }
  return parts.join(' · ');
}

/**
 * The names the rows on one page use for their buttons (DG-UI-4): recordRowName, and when names repeat on the page,
 * recordRowDetail before it. Shared by the table and the cards (never an id).
 */
export function useRowNames(model: AppModel, records: AppRecord[], titleField: ModelField | null, isAr: boolean) {
  const models = useAppStore((s) => s.models);
  const allRecords = useAppStore((s) => s.records);
  const baseNames = useMemo(
    () => new Map(records.map((r) => [r.id, recordRowName(r, titleField, { models, allRecords, model }, isAr)])),
    [records, titleField, models, allRecords, model, isAr],
  );
  const repeated = useMemo(() => {
    const counts = new Map<string, number>();
    for (const name of baseNames.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  }, [baseNames]);
  const modelFields = useMemo(() => model.schema.sections.flatMap((section) => section.fields), [model]);
  // DHI-UI-2: rows whose name and detail still match (same type, same day) gain the time of day.
  const sameDetail = useMemo(() => {
    const counts = new Map<string, number>();
    for (const record of records) {
      const name = baseNames.get(record.id) ?? '';
      if ((repeated.get(name) ?? 0) < 2) continue;
      const key = `${recordRowDetail(record, modelFields, isAr)} · ${name}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [records, baseNames, repeated, modelFields, isAr]);
  return (record: AppRecord) => {
    const name = baseNames.get(record.id) ?? recordRowName(record, titleField, { models, allRecords, model }, isAr);
    if ((repeated.get(name) ?? 0) < 2) return name;
    const detail = recordRowDetail(record, modelFields, isAr);
    if (!detail) return name;
    if ((sameDetail.get(`${detail} · ${name}`) ?? 0) < 2) return `${detail} · ${name}`;
    return `${recordRowDetail(record, modelFields, isAr, true)} · ${name}`;
  };
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
}

export default function TableView({ model, records, onRowClick, onDelete, linkHold = null, checkingDeleteId = null, view, selectedIds, onToggleSelect, onToggleSelectAll, readOnly = false, sortField: controlledSortField, sortDir: controlledSortDir, onToggleSort, rowBadge }: TableViewProps) {
  const { t } = useTranslation();
  // Narrow per-field selectors (not a whole-store `useAppStore()`): this
  // component and its ~pageSize×columns DynamicCell children used to re-render
  // on EVERY store write (a WhatsApp message, a workflow tick, anything). Now
  // it re-renders only when a slice it actually reads changes. (2026-08 perf
  // audit, Symptom B1.)
  const language = useAppStore((s) => s.language);
  const allRecords = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const addToast = useAppStore((s) => s.addToast);
  const models = useAppStore((s) => s.models);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const users = useAppStore((s) => s.users);
  const profiles = useAppStore((s) => s.profiles);
  const roles = useAppStore((s) => s.roles);
  const previewProfileId = useAppStore((s) => s.previewProfileId);
  const isAr = language === 'ar';
  // Edit eligibility per row (canEditRecord = model.edit perm AND view_scope AND
  // edit_scope). Per-field permission for each cell. Both bypass for admins.
  const canEditFor = (record: AppRecord): boolean =>
    canEditRecord(currentUserId, users, profiles, roles, model, record, previewProfileId);
  const fieldPermFor = (field: ModelField) =>
    getFieldPermission(currentUserId, users, profiles, model.id, field, previewProfileId);

  // Build column list from the expanded field set (local + virtual mirrored children).
  // With view: use view.field_ids in order (skipping any fields removed from the model).
  // Without view: fall back to show_in_table on local fields, with title field prepended.
  const expandedFields = useMemo(() => collectViewFields(model, models), [model, models]);
  const titleFieldId = model.card_config.title_field_id;
  const titleExpanded = titleFieldId
    ? expandedFields.find((f) => f.kind === 'local' && f.id === titleFieldId) ?? null
    : null;

  // sortField is the LOCAL field name (slug); view stores the field id, so resolve it.
  // Mirrored virtual columns are not sortable in v1 (per-record resolve on every compare
  // is too expensive and UX is unclear), so view.sort_field_id pointing at a virtual id
  // naturally resolves to null here.
  const viewId = view?.id ?? null;
  const resolveSortName = (id: string | null | undefined): string | null => {
    if (!id) return null;
    const ef = expandedFields.find((f) => f.id === id);
    if (!ef || ef.kind !== 'local') return null;
    return ef.field.name;
  };

  // Sort is CONTROLLED when the parent passes onToggleSort (paginated list
  // pages — so the sort drives the full dataset before pagination), otherwise
  // UNCONTROLLED with local state (read-only Related-Records tables, which get
  // the full unpaginated set so a local sort covers everything).
  const controlledSort = !!onToggleSort;
  const [localSortField, setLocalSortField] = useState<string | null>(resolveSortName(view?.sort_field_id));
  const [localSortDir, setLocalSortDir] = useState<'asc' | 'desc'>(view?.sort_direction ?? 'asc');
  const sortField = controlledSort ? (controlledSortField ?? null) : localSortField;
  const sortDir = controlledSort ? (controlledSortDir ?? 'asc') : localSortDir;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editData, setEditData] = useState<Record<string, unknown>>({});
  // A refused inline save: which row, and the server's reason in words (lesson 3). The edit stays open.
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  // When the active view changes, reset the LOCAL sort to the view's sort.
  // (Controlled mode ignores local state — the parent owns + resets its sort.)
  useEffect(() => {
    setLocalSortField(resolveSortName(view?.sort_field_id));
    setLocalSortDir(view?.sort_direction ?? 'asc');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewId, view?.sort_field_id, view?.sort_direction]);

  let columns: ExpandedField[] = [];
  if (view) {
    for (const id of view.field_ids) {
      const ef = expandedFields.find((x) => x.id === id);
      if (ef) columns.push(ef);
    }
  } else {
    const tableFields = expandedFields.filter((ef) => ef.kind === 'local' && ef.field.show_in_table);
    if (titleExpanded && !tableFields.find((f) => f.id === titleExpanded.id)) {
      columns.push(titleExpanded);
    }
    for (const ef of tableFields) {
      if (!columns.find((c) => c.id === ef.id)) columns.push(ef);
    }
  }
  // Drop columns the current profile is not allowed to see. Only filter
  // local (non-mirrored) fields — mirrored children belong to a different
  // model with its own permission rules.
  columns = columns.filter((ef) => {
    if (ef.kind !== 'local') return true;
    return fieldPermFor(ef.field) !== 'hidden';
  });

  const toggleSort = (fieldName: string) => {
    if (controlledSort) {
      onToggleSort!(fieldName);
      return;
    }
    if (localSortField === fieldName) {
      setLocalSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setLocalSortField(fieldName);
      setLocalSortDir('asc');
    }
  };

  const selectionEnabled = !!selectedIds && !!onToggleSelect && !!onToggleSelectAll;
  const allSelected = selectionEnabled && records.length > 0 && records.every((r) => selectedIds!.has(r.id));
  const someSelected = selectionEnabled && records.some((r) => selectedIds!.has(r.id));
  const headerCheckboxRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = !allSelected && someSelected;
    }
  }, [allSelected, someSelected]);

  const translationVersion = useRecordTranslationVersion();
  const sortedRecords = useMemo(() => {
    // Controlled: the parent already sorted the full list (and paginated), so
    // render rows in the order received.
    if (controlledSort) return records;
    const ctx: SortCtx = { isAr, allRecords, models, users, translate: getEntityFieldText };
    return sortRecordsByFieldName(records, model, sortField, sortDir, ctx);
  }, [controlledSort, records, model, sortField, sortDir, isAr, allRecords, models, users, translationVersion]);

  const startEdit = (record: AppRecord) => {
    // Inline-edit is gated by the same edit-scope check the form page uses.
    // When the user can't edit this record (no edit perm, or the row fails
    // edit_scope), fall through to opening the form so they at least get a
    // read-only view instead of a click that silently does nothing.
    if (!canEditFor(record)) {
      onRowClick(record);
      return;
    }
    setEditingId(record.id);
    setEditData({ ...record.data });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditData({});
    setRowError(null);
  };

  const saveEdit = async (record: AppRecord) => {
    if (savingId) return;
    setSavingId(record.id);
    try {
      const result = await saveRecord({ ...record, data: editData, updated_at: new Date().toISOString() });
      if (result.status === 'conflict') {
        // A refusal is said in the server's words and nothing is lost: the edit stays open for another try.
        setRowError({ id: record.id, message: saveConflictText(result, isAr) });
        return;
      }
      addToast(
        result.status === 'queued'
          ? (isAr ? 'حُفظ محلياً؛ ينتظر المزامنة' : 'Saved locally; awaiting sync')
          : (isAr ? 'تم الحفظ' : 'Saved'),
        'success',
      );
      setEditingId(null);
      setEditData({});
      setRowError(null);
    } catch (error) {
      console.error('[TableView] inline save failed', error);
      setRowError({ id: record.id, message: isAr ? 'لم يُحفظ التعديل، وما زال هنا. أعد المحاولة.' : 'The change was not saved and is still here. Try again.' });
    } finally {
      setSavingId(null);
    }
  };

  /** The words a row's buttons use for it: its title field, a linked title read as the linked record's name. */
  const titleField = titleExpanded?.field ?? null;
  const rowName = useRowNames(model, records, titleField, isAr);
  const routedNoteId = useId();
  const noDeleteNoteId = useId();
  const linkedNoteId = useId();
  // DHI-BW-3: a role without the delete permission is never offered «حذف»: the row keeps it held, with the reason.
  const canDelete = hasPermission(currentUserId, users, profiles, model.id, 'delete', previewProfileId);
  const deleteHeldFor = (record: AppRecord): 'permission' | 'routed' | 'linked' | null => (!canDelete ? 'permission'
    : salesRouted(model, record) ? 'routed'
      : linkHold?.isLinked(record) ? 'linked' : null);

  const updateField = (fieldName: string, value: unknown) => {
    setEditData((prev) => ({ ...prev, [fieldName]: value }));
  };

  // Dual horizontal scrollbars: a ghost scrollbar above the table mirrors the
  // real one below so the user can scroll wide tables from the top without
  // having to reach for the bottom edge. We sync scrollLeft in both directions
  // and hide the top bar entirely when the table doesn't overflow.
  const topScrollRef = useRef<HTMLDivElement>(null);
  const bottomScrollRef = useRef<HTMLDivElement>(null);
  const [contentWidth, setContentWidth] = useState(0);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = bottomScrollRef.current;
    if (!el) return;
    const update = () => {
      setContentWidth(el.scrollWidth);
      setOverflows(el.scrollWidth > el.clientWidth + 1);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const tbl = el.querySelector('table');
    if (tbl) ro.observe(tbl);
    return () => ro.disconnect();
  }, [records.length, sortedRecords.length, editingId]);

  const syncingRef = useRef<'top' | 'bottom' | null>(null);
  const handleTopScroll = () => {
    if (syncingRef.current === 'bottom') return;
    syncingRef.current = 'top';
    if (bottomScrollRef.current && topScrollRef.current) {
      bottomScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
    }
    requestAnimationFrame(() => { syncingRef.current = null; });
  };
  const handleBottomScroll = () => {
    if (syncingRef.current === 'top') return;
    syncingRef.current = 'bottom';
    if (bottomScrollRef.current && topScrollRef.current) {
      topScrollRef.current.scrollLeft = bottomScrollRef.current.scrollLeft;
    }
    requestAnimationFrame(() => { syncingRef.current = null; });
  };

  if (records.length === 0) {
    return (
      <div className="records-table records-subtable__empty">
        <p className="records-note">{t('records.no_records')}</p>
      </div>
    );
  }

  return (
    <div className="records-table">
      {overflows && (
        <div
          ref={topScrollRef}
          onScroll={handleTopScroll}
          className="records-table__ghost"
          aria-hidden="true"
        >
          <div style={{ width: contentWidth, height: 1 }} />
        </div>
      )}
      <div
        ref={bottomScrollRef}
        onScroll={handleBottomScroll}
        className="records-table__scroll"
      >
      <table>
        <thead>
          <tr>
            {selectionEnabled && (
              <th>
                <label className="records-tick">
                  <input
                    ref={headerCheckboxRef}
                    type="checkbox"
                    checked={allSelected}
                    onChange={onToggleSelectAll}
                    aria-label={isAr ? (allSelected ? 'إلغاء تحديد الكل في الصفحة' : 'تحديد الكل في الصفحة') : (allSelected ? 'Deselect all on this page' : 'Select all on this page')}
                  />
                </label>
              </th>
            )}
            {rowBadge && <th><span className="sr-only">{isAr ? 'الإعلانات' : 'Listings'}</span></th>}
            {columns.map((ef) => {
              const field = ef.field;
              const sortable = ef.kind === 'local' && field.type !== 'mirror';
              return (
                <th key={ef.id} aria-sort={sortable && sortField === field.name ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(field.name)}
                      className="records-table__sort"
                      aria-sort={sortField === field.name ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                      aria-label={isAr ? `ترتيب حسب ${field.label_ar}` : `Sort by ${field.label_en}`}
                    >
                      {isAr ? field.label_ar : field.label_en}
                      <ArrowUpDown aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="records-tools">
                      {isAr ? field.label_ar : field.label_en}
                      {ef.kind === 'mirrored' && (
                        <span className="records-mirror-chip">
                          <Link2 size={10} aria-hidden="true" />
                          {isAr ? 'مرآة' : 'Mirrored'}
                        </span>
                      )}
                    </span>
                  )}
                </th>
              );
            })}
            {!readOnly && <th>{t('common.actions')}</th>}
          </tr>
        </thead>
        <tbody>
          {sortedRecords.map((record) => {
            const isEditing = editingId === record.id;
            const isSelected = selectionEnabled && selectedIds!.has(record.id);

            return (
              <tr
                key={record.id}
                data-record-row={record.id}
                data-editing={isEditing || undefined}
                data-selected={isSelected || undefined}
                onClick={() => {
                  if (readOnly) { onRowClick(record); return; }
                  if (!isEditing) startEdit(record);
                }}
              >
                {selectionEnabled && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <label className="records-tick">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelect!(record.id)}
                        aria-label={isAr ? `تحديد ${rowName(record)}` : `Select ${rowName(record)}`}
                      />
                    </label>
                  </td>
                )}
                {rowBadge && (
                  // stopPropagation: the badge opens its own detail modal; the
                  // row's click starts inline edit, which would fight it.
                  <td onClick={(e) => e.stopPropagation()}>{rowBadge(record)}</td>
                )}
                {columns.map((ef) => {
                  const field = ef.field;
                  const value = ef.kind === 'local'
                    ? record.data[field.name]
                    : readExpandedValue(ef, record, allRecords, model, models);
                  const effectiveData = ef.kind === 'local' ? (isEditing ? editData : record.data) : record.data;
                  // Inline-edit is disabled for virtual mirrored columns (wiring edits
                  // back to the source record from a table row is v2 work) AND for
                  // fields the profile has marked read-only — the cell renders as
                  // DynamicCell instead so the value is visible but not writable.
                  const fieldPerm = ef.kind === 'local' ? fieldPermFor(field) : 'editable';
                  const canInlineEdit =
                    ef.kind === 'local' && field.type !== 'mirror' && fieldPerm === 'editable';
                  return (
                    <td key={ef.id}>
                      {isEditing && canInlineEdit ? (
                        <InlineInput
                          field={field}
                          value={editData[field.name]}
                          onChange={(val) => updateField(field.name, val)}
                          modelId={model.id}
                          recordId={record.id}
                        />
                      ) : (
                        <DynamicCell
                          field={field}
                          value={value}
                          allRecords={allRecords}
                          recordData={effectiveData}
                          recordId={record.id}
                        />
                      )}
                    </td>
                  );
                })}
                {!readOnly && (
                <td>
                  <div className="records-table__actions" onClick={(e) => e.stopPropagation()}>
                    {isEditing ? (
                      <>
                        <Button
                          tone="secondary"
                          icon={<Check />}
                          busy={savingId === record.id}
                          onClick={() => { void saveEdit(record); }}
                          aria-label={isAr ? `حفظ تعديل ${rowName(record)}` : `Save the change to ${rowName(record)}`}
                        >
                          {isAr ? 'حفظ' : 'Save'}
                        </Button>
                        <IconButton
                          label={isAr ? 'إلغاء التعديل' : 'Cancel the change'}
                          icon={<X />}
                          onClick={cancelEdit}
                        />
                      </>
                    ) : (
                      <>
                        <IconButton
                          label={isAr ? `فتح ${rowName(record)}` : `Open ${rowName(record)}`}
                          icon={<Pencil />}
                          data-record-open={record.id}
                          onClick={() => onRowClick(record)}
                        />
                        {(canEditFor(record) || canDelete) && (deleteHeldFor(record) === 'permission' ? (
                          // DHI-BW-3: no delete permission here: the same held 44 px icon, with that reason.
                          <IconButton
                            label={isAr ? `حذف ${rowName(record)}` : `Delete ${rowName(record)}`}
                            icon={<Trash2 />}
                            aria-disabled="true"
                            aria-describedby={noDeleteNoteId}
                            title={DELETE_TEXT[isAr ? 'ar' : 'en'].noDeleteHere}
                            className="records-table__held-delete"
                            data-no-delete={record.id}
                            onClick={(event) => event.preventDefault()}
                          />
                        ) : deleteHeldFor(record) === 'routed' ? (
                          // DG-RV-2b, DG-UI-5: a follow-up sales routing assigned keeps the 44 px icon, held
                          // (aria-disabled), with the reason as its description and tooltip, and once under the table.
                          <IconButton
                            label={isAr ? `حذف ${rowName(record)}` : `Delete ${rowName(record)}`}
                            icon={<Trash2 />}
                            aria-disabled="true"
                            aria-describedby={routedNoteId}
                            title={DELETE_TEXT[isAr ? 'ar' : 'en'].routed}
                            className="records-table__held-delete"
                            data-routed-delete={record.id}
                            onClick={(event) => event.preventDefault()}
                          />
                        ) : deleteHeldFor(record) === 'linked' ? (() => {
                          // DHI-BW-4, BW4-BW-1: other records link to this one: the held 44 px icon, its own reason
                          // (naming the first linked record) as description and tooltip; pressing it explains, and
                          // offers retire where that is open, instead of the delete question.
                          const reason = linkHold?.reasonFor(record) ?? '';
                          return (
                            <>
                              <IconButton
                                label={isAr ? `حذف ${rowName(record)}` : `Delete ${rowName(record)}`}
                                icon={<Trash2 />}
                                aria-haspopup="dialog"
                                aria-busy={checkingDeleteId === record.id ? 'true' : undefined}
                                aria-describedby={`${linkedNoteId}-${record.id}`}
                                title={reason}
                                className="records-table__held-delete"
                                data-linked-delete={record.id}
                                onClick={() => onDelete(record)}
                              />
                              <span id={`${linkedNoteId}-${record.id}`} hidden>{reason}</span>
                            </>
                          );
                        })() : (
                          <IconButton
                            label={isAr ? `حذف ${rowName(record)}` : `Delete ${rowName(record)}`}
                            icon={<Trash2 />}
                            aria-busy={checkingDeleteId === record.id ? 'true' : undefined}
                            aria-disabled={checkingDeleteId === record.id ? 'true' : undefined}
                            title={checkingDeleteId === record.id ? DELETE_TEXT[isAr ? 'ar' : 'en'].checking : undefined}
                            data-delete={record.id}
                            onClick={() => { if (checkingDeleteId !== record.id) onDelete(record); }}
                          />
                        ))}
                      </>
                    )}
                  </div>
                  {isEditing && rowError?.id === record.id && (
                    <p className="records-table__error" role="alert">{rowError.message}</p>
                  )}
                </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {!readOnly && canDelete && records.some((r) => salesRouted(model, r)) && (
        <p id={routedNoteId} className="records-note" data-routed-note>{DELETE_TEXT[isAr ? 'ar' : 'en'].routedLine}</p>
      )}
      {!readOnly && canDelete && records.some((r) => deleteHeldFor(r) === 'linked') && (
        <p id={linkedNoteId} className="records-note" data-linked-note>{linkHold?.line}</p>
      )}
      {!readOnly && !canDelete && records.some(canEditFor) && (
        <p id={noDeleteNoteId} className="records-note" data-no-delete-note>{DELETE_TEXT[isAr ? 'ar' : 'en'].noDeleteHere}</p>
      )}
    </div>
  );
}

/** Compact inline input for table cells — uses native elements to avoid overflow issues */
function InlineInput({
  field,
  value,
  onChange,
  modelId,
  recordId,
}: {
  field: ModelField;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Owning model + record id — passed through to the Drive-backed inputs so
   *  files uploaded while inline-editing get tagged to this record. */
  modelId: string;
  recordId: string;
}) {
  const { language, users } = useAppStore();
  const isAr = language === 'ar';
  const fieldLabel = (isAr ? field.label_ar : field.label_en) || field.name;

  const cls = 'records-subtable__cell';

  // Width = (content length + padding) in ch units, clamped so the input stays
  // usable but grows to fit what the user is typing. Matches the user's ask
  // that the field adjust to the text inside it.
  const autoWidth = (text: string, min = 8, max = 48) => {
    const len = Math.max(text.length, 0) + 2;
    const ch = Math.min(Math.max(len, min), max);
    return `${ch}ch`;
  };

  switch (field.type) {
    case 'text':
    case 'email':
    case 'textarea': {
      const text = String(value ?? '');
      return (
        <input
          type={field.type === 'email' ? 'email' : 'text'}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          className={cls}
          style={{ width: autoWidth(text) }}
          dir={field.type === 'email' ? 'ltr' : undefined}
          onClick={(e) => e.stopPropagation()}
          aria-label={fieldLabel}
        />
      );
    }

    case 'url':
      return <UrlInlineEditor value={value} onChange={onChange} isAr={isAr} />;

    case 'multi_link':
      // Variable-length link list — edited in the full form page. Inline table
      // edit shows a read-only hint (like notes) so the default text input
      // never clobbers the string[] with a stringified value.
      return (
        <span className="records-hint" onClick={(e) => e.stopPropagation()}>
          {isAr ? 'افتح السجل للتعديل' : 'Open record to edit'}
        </span>
      );

    case 'phone':
      return (
        <PhoneInput
          value={value as string | null | undefined}
          onChange={onChange}
          defaultCountryCode={field.default_country_code}
          compact
        />
      );

    case 'number':
    case 'currency':
      return (
        <input
          type="number"
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
          className={cls}
          onClick={(e) => e.stopPropagation()}
          aria-label={fieldLabel}
        />
      );

    case 'range':
      return <RangeField field={field} value={value} onChange={onChange} />;

    case 'notes':
      // Notes are edited in the full form page; inline table edit is a read-only hint.
      return (
        <span className="records-hint" onClick={(e) => e.stopPropagation()}>
          {isAr ? 'افتح السجل للتعديل' : 'Open record to edit'}
        </span>
      );

    case 'date':
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <DatePicker label={fieldLabel} value={typeof value === 'string' ? value : ''} onChange={(next) => onChange(next)} allowPast clearable />
        </div>
      );

    case 'datetime':
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-56">
          <DateTimePicker
            label={fieldLabel}
            value={typeof value === 'string' ? (/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value) : ''}
            onChange={(next) => onChange(next)}
            allowPast
            clearable
            from="00:00"
            to="23:45"
            step={15}
            confirmLabel={isAr ? `تأكيد ${fieldLabel}` : `Confirm ${fieldLabel}`}
          />
        </div>
      );

    case 'checkbox':
      return (
        <span className="records-tick" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked)}
            aria-label={fieldLabel}
          />
        </span>
      );

    case 'dropdown':
    case 'multiselect':
      // The same pieces as the form (UI-REC-4): up to seven choices as buttons with «إضافة خيار», more in a picker.
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-56">
          <DynamicField field={field} value={value} onChange={onChange} compact allowCreateOption={false} modelId={modelId} recordId={recordId} />
        </div>
      );

    case 'section_selector': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-40">
          <MultiSelect
            options={field.options ?? []}
            groups={field.option_groups}
            value={selected}
            onChange={onChange as (v: string[]) => void}
            compact
          />
        </div>
      );
    }

    case 'lookup': {
      if (!field.lookup_model_id || !field.lookup_display_field) {
        return <span className="records-hint">—</span>;
      }
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <LookupCombobox
            lookupModelId={field.lookup_model_id} lookupDisplayField={field.lookup_display_field}
            isMulti={field.is_multi} maxRecords={field.lookup_max_records}
            candidatePredicate={lookupFilterPredicate(field)} createDefaults={lookupFilterDefaults(field)}
            disableCreate={!field.is_multi} value={value as string | string[] | undefined} onChange={onChange}
          />
        </div>
      );
    }

    case 'location':
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <LocationCascadeField field={field} value={value} onChange={onChange} />
        </div>
      );

    case 'assignee': {
      const eligibleUsers = filterEligibleAssignees(field, users);
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <SearchPicker
            label={fieldLabel}
            options={[
              { value: NO_ASSIGNEE, label: isAr ? 'بدون مسؤول' : 'No one' },
              ...eligibleUsers.map((u) => ({ value: u.id, label: (isAr ? u.name_ar : u.name_en) || u.email, description: u.email })),
            ]}
            value={typeof value === 'string' ? value : ''}
            onChange={(next) => onChange(next === NO_ASSIGNEE ? undefined : next)}
            recentKey={`record-assignee-${field.id}`}
          />
        </div>
      );
    }

    // Drive-backed file fields (image / multi_image / file / multi_file /
    // attachment). Reuse the EXACT same Files-system inputs the record form
    // uses, wired with the field's accept/size/folder/cap config. Without
    // these cases they'd fall through to the `default` text input below, which
    // stringifies and clobbers the structured value (a `files.id` string,
    // string[], or AttachmentRef[]) — destroying the file links on save.
    // Wrapped in a stopPropagation div like the other rich inputs; the pickers
    // themselves portal out (fixed inset-0), so they escape the table scroll box.
    case 'image':
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <ImageFieldInput
            value={typeof value === 'string' ? value : ''}
            acceptMime={field.image_accept ?? 'image/*'}
            maxSizeMb={field.image_max_size_mb ?? 25}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId}
            recordId={recordId}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        </div>
      );

    case 'multi_image': {
      const list = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [];
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <MultiImageFieldInput
            value={list}
            acceptMime={field.image_accept ?? 'image/*'}
            maxSizeMb={field.image_max_size_mb ?? 25}
            maxItems={field.attachment_max_items}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId}
            recordId={recordId}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        </div>
      );
    }

    case 'video':
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <VideoFieldInput
            value={typeof value === 'string' ? value : ''}
            acceptMime={field.image_accept ?? 'video/*'}
            maxSizeMb={field.image_max_size_mb ?? 200}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId}
            recordId={recordId}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        </div>
      );

    case 'multi_video': {
      const list = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [];
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <MultiVideoFieldInput
            value={list}
            acceptMime={field.image_accept ?? 'video/*'}
            maxSizeMb={field.image_max_size_mb ?? 200}
            maxItems={field.attachment_max_items}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId}
            recordId={recordId}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        </div>
      );
    }

    case 'file':
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <FileFieldInput
            value={typeof value === 'string' ? value : ''}
            acceptMime={field.image_accept}
            maxSizeMb={field.image_max_size_mb ?? 500}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId}
            recordId={recordId}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        </div>
      );

    case 'multi_file': {
      const list = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [];
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <MultiFileFieldInput
            value={list}
            acceptMime={field.image_accept}
            maxSizeMb={field.image_max_size_mb ?? 500}
            maxItems={field.attachment_max_items}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            modelId={modelId}
            recordId={recordId}
            onChange={(v) => onChange(v)}
            isAr={isAr}
          />
        </div>
      );
    }

    case 'attachment': {
      // Tolerant parse — legacy/empty/malformed values become an empty list,
      // matching DynamicField's attachment case.
      const refs: AttachmentRef[] = Array.isArray(value)
        ? value.filter(
            (r): r is AttachmentRef =>
              !!r && typeof r === 'object' && 'type' in r && 'id' in r &&
              ((r as AttachmentRef).type === 'file' || (r as AttachmentRef).type === 'folder') &&
              typeof (r as AttachmentRef).id === 'string',
          )
        : [];
      return (
        <div onClick={(e) => e.stopPropagation()} className="min-w-48">
          <AttachmentFieldInput
            value={refs}
            onChange={(v) => onChange(v)}
            isAr={isAr}
            defaultFolderId={field.attachment_default_folder_id ?? null}
            maxItems={field.attachment_max_items}
            modelId={modelId}
            recordId={recordId}
          />
        </div>
      );
    }

    default:
      return (
        <input
          type="text"
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          className={cls}
          onClick={(e) => e.stopPropagation()}
          aria-label={fieldLabel}
        />
      );
  }
}

/** Stands for "no assignee" in the picker; saved as no value, as the old empty option was. */
const NO_ASSIGNEE = '__no_assignee';

/**
 * Inline URL editor — renders as an "Edit link" chip in the table cell. Clicking
 * opens a small popover with a real URL input so the user can edit the value
 * without a full-width input crowding the row. Enter / Save commits, Escape /
 * click-outside discards.
 */
function UrlInlineEditor({
  value,
  onChange,
  isAr,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  isAr: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(value ?? ''));
  const inputId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const current = String(value ?? '');
  const hasValue = current.trim() !== '';
  const safeHref = hasValue
    ? (/^https?:\/\//i.test(current) ? current : `https://${current}`)
    : '';

  useEffect(() => {
    if (open) {
      setDraft(current);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  const commit = () => {
    // Shorten a pasted Google Maps link to its compact ?q=lat,lng form on save
    // (no-op for any other URL); empty input clears the value.
    onChange(draft.trim() === '' ? undefined : shortenGoogleMapsUrl(draft));
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="records-inline-url" onClick={(e) => e.stopPropagation()}>
      <Button
        tone="quiet"
        type="button"
        icon={<Link2 />}
        onClick={() => setOpen((v) => !v)}
        title={hasValue ? current : isAr ? 'أضف رابطًا' : 'Add a link'}
        aria-expanded={open}
      >
        {isAr ? 'تعديل الرابط' : 'Edit link'}
      </Button>
      {hasValue && safeHref && (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="records-link"
          title={isAr ? 'فتح' : 'Open'}
          aria-label={isAr ? 'فتح الرابط' : 'Open the link'}
          dir="ltr"
        >
          <ExternalLink aria-hidden="true" />
        </a>
      )}
      {open && (
        <div className="records-inline-url__panel" role="group" aria-label={isAr ? 'الرابط' : 'Link URL'}>
          <label className="records-label" htmlFor={inputId}>
            {isAr ? 'الرابط' : 'Link URL'}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="url"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commit(); }
              else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
            }}
            className="records-subtable__cell"
            placeholder="https://..."
            dir="ltr"
          />
          <div className="records-tools records-tools--end">
            <Button tone="quiet" type="button" onClick={() => setOpen(false)}>
              {isAr ? 'إلغاء' : 'Cancel'}
            </Button>
            <Button tone="secondary" type="button" onClick={commit}>
              {isAr ? 'حفظ الرابط' : 'Save link'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
