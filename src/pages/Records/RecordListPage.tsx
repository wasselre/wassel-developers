import { appLocalStorage } from '../../lib/isolation/storage';
import { useState, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { Plus, Trash2, Download, Upload, Pencil, FileDown, Star, Users, X, ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { openKeepingPlace, useBackWithState, useKeptState } from '@/components/ui/standard/useBackWithState';
import TableView from './components/TableView';
import CardView from './components/CardView';
import MapsView from './components/MapsView';
// Excel (ExcelJS + SheetJS) is ~1.4 MB: load it only when the user imports or exports.
const ImportModal = lazy(() => import('./components/ImportModal'));
const loadExcel = () => import('@/lib/excelUtils');
import BulkEditModal from './components/BulkEditModal';
import ViewEditor from './components/ViewEditor';
import AdvancedFilterPanel from './components/AdvancedFilterPanel';
import { PAGE_SIZE_OPTIONS } from './components/PaginationControls';
import { applyConditions } from '@/lib/dashboardUtils';
import { buildRecordSearchText, buildExpandedFieldSearchText, normalizeForSearch } from '@/lib/recordSearch';
import { getEntityFieldText, useRecordTranslationVersion } from '@/lib/recordTranslation/store';
import { useRecordsMemo } from '@/lib/records/trackedRecords';
import { collectViewFields, type ExpandedField } from '@/lib/sectionMirrorExpand';
import {
  adhocStorageKey,
  applyAdhocFilters,
  loadAdhocFilters,
  pruneAdhocFilters,
  saveAdhocFilters,
  type AdhocFilterState,
} from '@/lib/adhocFilterUtils';
import { useApplyViewScope, useApplyVisibleViews, useModelPermissions, useViewScopeState } from '@/hooks/usePermission';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import { modelGrantFor } from '@/lib/access/workspaceProfile';
import { bulkDeleteResultText, DELETE_TEXT, deleteFailureText, deleteRecordConfirmed, deleteSelectionConfirmed, findLinkedRecord, firstLinkedRecordName, linkedNameFromIndex, linkedRecordIndex, retireOffered, salesRouted, type LinkCheck } from './salesRouted';
import { LinkedDeleteHold } from './components/LinkedDeleteHold';
import { recordModalTitle, recordPageTitle } from './recordTitles';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { sortRecordsByFieldName, type SortCtx } from '@/lib/recordSort';
import { bootSlimKeys } from '@/lib/bootRecords';
import { useModelDisplayKeysPending, whenModelDisplayKeysRead } from '@/lib/recordHydration';
import { isSummaryModel } from '@/lib/lazyModels';
import { groupRecordsByProperty, type PropertyGroup } from '@/lib/marketListings/propertyGroups';
import PropertyGroupModal from './components/PropertyGroupModal';
import type { AppRecord, ModelView } from '@/types';
import './records.css';

// Stable empty array reference. Returned when a model has no records yet
// (the key is simply missing from the store's `records` map — not initialized
// to `[]` by refreshSystemModels for freshly seeded models). Using a module-
// scoped constant keeps `modelRecords`, `filteredRecords`, and
// `orderedFilteredRecords` referentially stable across renders, which
// prevents the setRecordNavContext effect below from looping.
const EMPTY_RECORDS: AppRecord[] = [];

/** «كل الحقول» in the search-scope picker. */
const ALL_FIELDS = 'all';
/** The default view (fields with show_in_table) in the view picker. */
const DEFAULT_VIEW = '__default';

/**
 * C2: the record last opened from a list, so coming back puts focus on its open button again. Module state, like
 * the HR and Legal lists: it survives the list unmounting while the record is open and is used once.
 */
let lastOpened: { model: string; id: string } | null = null;

/** The words this page adds (existing ones stay in i18n). */
const TEXT = {
  ar: {
    notFound: 'النموذج غير موجود. ربما حُذف أو تغيّر اسمه.',
    loading: 'جارٍ تحميل السجلات',
    loadingListings: 'جارٍ تحميل القوائم',
    failedListings: 'تعذّر تحميل القوائم. ما زالت محفوظة؛ أعد المحاولة.',
    failedScope: 'تعذّر تحميل صلاحياتك، فلا نعرف بعد أي السجلات تظهر لك. السجلات محفوظة؛ أعد المحاولة.',
    noneInView: 'لا توجد سجلات مسندة إليك هنا بعد.',
    export: 'تصدير',
    template: 'قالب',
    import: 'استيراد',
    view: 'العرض',
    viewMode: 'طريقة العرض',
    modes: { table: 'جدول', cards: 'بطاقات', maps: 'خريطة' },
    newView: 'عرض جديد',
    editView: 'تعديل العرض',
    deleteView: 'حذف العرض',
    setDefault: 'اجعله العرض الافتراضي',
    clearDefault: 'إلغاء الافتراضي',
    mine: 'عرضي',
    sharedBy: (name: string) => (name ? `مشترك من ${name}` : 'مشترك'),
    scope: 'نطاق البحث',
    scopeSearch: 'اسم الحقل',
    allFields: 'كل الحقول',
    mirror: ' (مرآة)',
    search: 'بحث في السجلات',
    searchIn: (label: string) => `بحث في «${label}»`,
    clearSearch: 'مسح البحث',
    results: 'النتائج:',
    loadingFields: 'جارٍ تحميل بقية الحقول…',
    noMatch: (q: string) => (q ? `لا نتائج لـ «${q}». امسح البحث أو التصفية أو جرّب بحثاً آخر.` : 'لا نتائج لهذه التصفية. امسح التصفية أو اختر عرضاً آخر.'),
    clearAll: 'مسح البحث والتصفية',
    searchNote: 'يبحث في كل السجلات التي تراها، لا في هذه الصفحة وحدها.',
    pageSize: 'عدد السجلات في الصفحة',
    page: (current: number, total: number) => `الصفحة ${current} من ${total}`,
    showing: (from: number, to: number, total: number) => `${from}–${to} من ${total}`,
    first: 'الصفحة الأولى',
    previous: 'الصفحة السابقة',
    next: 'الصفحة التالية',
    last: 'الصفحة الأخيرة',
    deleteTitle: 'حذف السجل',
    deleteAction: 'حذف السجل نهائياً',
    bulkDeleteTitle: (n: number) => `حذف ${n} سجل`,
    bulkDeleteAction: (n: number) => `حذف ${n} سجل نهائياً`,
    viewDeleteConsequence: 'يُحذف هذا العرض المحفوظ لك ولمن شاركته معهم. السجلات لا تتغيّر.',
    exportFailed: 'تعذّر تحميل كل البيانات للتصدير — حاول مرة أخرى.',
    templateFailed: 'تعذّر تنزيل القالب',
    grouped: (properties: number, merged: number) => `${properties} عقار — تم دمج ${merged} إعلاناً مكرراً لنفس العقارات من معلنين مختلفين`,
    groupTitle: (n: number) => `${n} إعلانات لنفس العقار`,
  },
  en: {
    notFound: 'This model was not found. It may have been deleted or renamed.',
    loading: 'Loading records',
    loadingListings: 'Loading listings',
    failedListings: 'Could not load listings. They are still saved; try again.',
    failedScope: 'Could not load your permissions, so the records you can see are not known yet. The records are saved; try again.',
    noneInView: 'Nothing assigned to you here yet.',
    export: 'Export',
    template: 'Template',
    import: 'Import',
    view: 'View',
    viewMode: 'Show as',
    modes: { table: 'Table', cards: 'Cards', maps: 'Map' },
    newView: 'New view',
    editView: 'Edit view',
    deleteView: 'Delete view',
    setDefault: 'Make it the default view',
    clearDefault: 'Clear the default',
    mine: 'My view',
    sharedBy: (name: string) => (name ? `Shared by ${name}` : 'Shared'),
    scope: 'Search in',
    scopeSearch: 'Field name',
    allFields: 'All fields',
    mirror: ' (mirror)',
    search: 'Search records',
    searchIn: (label: string) => `Search ${label}`,
    clearSearch: 'Clear search',
    results: 'Results:',
    loadingFields: 'Loading the remaining fields…',
    noMatch: (q: string) => (q ? `No results for “${q}”. Clear the search or filters, or try another search.` : 'No results for these filters. Clear them or pick another view.'),
    clearAll: 'Clear search and filters',
    searchNote: 'Searches every record you can see, not only this page.',
    pageSize: 'Records per page',
    page: (current: number, total: number) => `Page ${current} of ${total}`,
    showing: (from: number, to: number, total: number) => `${from}–${to} of ${total}`,
    first: 'First page',
    previous: 'Previous page',
    next: 'Next page',
    last: 'Last page',
    deleteTitle: 'Delete the record',
    deleteAction: 'Delete the record for good',
    bulkDeleteTitle: (n: number) => `Delete ${n} records`,
    bulkDeleteAction: (n: number) => `Delete ${n} records for good`,
    viewDeleteConsequence: 'This saved view is deleted for you and anyone you shared it with. The records do not change.',
    exportFailed: 'Could not load every value for the export — try again.',
    templateFailed: 'Could not download template',
    grouped: (properties: number, merged: number) => `${properties} properties — ${merged} duplicate listings from different advertisers merged in`,
    groupTitle: (n: number) => `${n} listings for this property`,
  },
} as const;

export default function RecordListPage() {
  const { modelName } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const { models, records, summaryLoadState, loadSummaryRecords, views, language, currentUserId, users, addToast, setRecordNavContext, loadChatsFromHaberchat, initialized, bootPendingModelIds, deleteView, setDefaultView } = useAppStore();
  const isAr = language === 'ar';
  const lang = useStandardLanguage();
  const words = TEXT[lang];
  const narrow = useNarrowScreen();
  // Rebuilds the search index when record translations arrive (W5).
  const translationVersion = useRecordTranslationVersion();

  const model = models.find((m) => m.name === modelName);
  // Summary models (e.g. market_listings) browse the NORMAL full-store
  // path — all rows live in `records[model.id]`, loaded as a slim full set
  // in the background after boot. The only difference from a normal model:
  // a brief "loading listings…" state if the user lands here before that
  // background load finishes.
  const isSummary = isSummaryModel(model);
  const summaryState = model && isSummary ? summaryLoadState[model.id] : undefined;
  // Boot loads records in two waves: the light user-facing models first, then
  // the heavy deferred models (units). For a NORMAL model, records are still
  // loading while boot hasn't finished OR while this model is in the deferred
  // wave — show a skeleton instead of the "no records" empty state so an
  // in-progress load never reads as "nothing here". (Summary models have their
  // own loading state, keyed on summaryState.)
  const recordsPending =
    !!model && !isSummary && (!initialized || bootPendingModelIds.includes(model.id));
  const rawModelRecords = model ? (records[model.id] ?? EMPTY_RECORDS) : EMPTY_RECORDS;
  // Project rollup fields are STORED in record.data (maintained by a DB
  // trigger), so the raw records already carry them — no read-time rollup.
  const allModelRecords = rawModelRecords as AppRecord[];
  // Apply the profile's view-scope BEFORE any user-controlled filter runs.
  // Records that don't pass view-scope are invisible everywhere downstream:
  // counts, search, ad-hoc filters, exports, sort/pagination, prev/next nav.
  const modelRecords = useApplyViewScope(model, allModelRecords);
  // DHI-BW-4: the records of this type that a record in the browser links to (a follow-up's client), for the rows.
  const linkIndex = useMemo(() => (model ? linkedRecordIndex(model, models, records) : new Map()), [model, models, records]);
  // DB-BW-1: until workspace access has loaded, the scope above comes from the older account profile and can hide
  // every row. The list keeps loading until both this model's records and the scope are in.
  const viewScope = useViewScopeState();
  const perms = useModelPermissions(model?.id ?? '');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);

  // Pagination — persisted page size per-model (survives refresh); the page is kept on this history entry, so Back
  // from a record returns to it (C1), and resets to 1 whenever the filter pipeline's output changes length.
  const pageSizeKey = model ? `wassell_page_size_${model.id}` : null;
  const [pageSize, setPageSize] = useState<number>(() => {
    const stored = pageSizeKey ? appLocalStorage.getItem(pageSizeKey) : null;
    const n = stored ? Number(stored) : 25;
    return Number.isFinite(n) && n > 0 ? n : 25;
  });
  const [currentPage, setCurrentPage] = useKeptState<number>(`records-page-${modelName ?? ''}`, 1);
  const updatePageSize = (n: number) => {
    setPageSize(n);
    setCurrentPage(1);
    if (pageSizeKey) appLocalStorage.setItem(pageSizeKey, String(n));
  };

  const storedView = modelName ? appLocalStorage.getItem(`view_mode_${modelName}`) : null;
  // UI-REC-3: a phone opens cards (P10.1) unless the person chose a view for this model.
  const [viewMode, setViewMode] = useState<'table' | 'cards' | 'maps'>(
    (storedView as 'table' | 'cards' | 'maps') ?? (narrow ? 'cards' : 'table'),
  );
  const [moreOpen, setMoreOpen] = useState(false);
  // The search and its scope are kept on this history entry: Back from a record finds them as they were (C1).
  const [search, setSearch] = useKeptState<string>(`records-search-${modelName ?? ''}`, '');
  const [searchField, setSearchField] = useKeptState<string>(`records-scope-${modelName ?? ''}`, ALL_FIELDS); // 'all' or an expanded field id
  const [deletingRecord, setDeletingRecord] = useState<AppRecord | null>(null);
  // DHI-BW-4: «حذف» first asks whether a record links to this one; while it asks, the row's icon is busy. A link found
  // (or a lookup that failed) opens the held explanation instead of the delete question.
  const [checkingDeleteId, setCheckingDeleteId] = useState<string | null>(null);
  const [heldDelete, setHeldDelete] = useState<{ record: AppRecord; check: Exclude<LinkCheck, { kind: 'none' }> } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const accessMe = useAccessStore((s) => s.me);
  const [deletingView, setDeletingView] = useState<ModelView | null>(null);
  /** The property group whose member listings are being inspected, if any. */
  const [openGroup, setOpenGroup] = useState<PropertyGroup | null>(null);
  const [showImport, setShowImport] = useState(false);

  // Saved-view state: null = "Default view" (show_in_table fallback).
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingView, setEditingView] = useState<ModelView | null>(null);

  const rawModelViews = useMemo(
    () => (model ? views.filter((v) => v.model_id === model.id && (v.user_id === currentUserId || v.is_shared)) : []),
    [views, model, currentUserId],
  );
  // Apply per-profile view-visibility (deny-list). Author always sees their
  // own views; admins see everything; otherwise filter by hidden_view_ids.
  const modelViews = useApplyVisibleViews(rawModelViews);
  const activeView = modelViews.find((v) => v.id === activeViewId) ?? null;

  // Column-header sort, lifted out of TableView so it sorts the FULL filtered
  // list before pagination — otherwise a header click would only reorder the
  // visible page, and computed rollup columns (e.g. All Projects' Project
  // Details) couldn't sort across all pages. Seeded from the active view's
  // default sort; reset whenever the active view changes.
  const resolveViewSortName = (v: ModelView | null): string | null => {
    const id = v?.sort_field_id ?? null;
    if (!id || !model) return null;
    const f = model.schema.sections.flatMap((s) => s.fields).find((x) => x.id === id);
    return f ? f.name : null;
  };
  const [sortFieldName, setSortFieldName] = useState<string | null>(() => resolveViewSortName(activeView));
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(activeView?.sort_direction ?? 'asc');
  useEffect(() => {
    setSortFieldName(resolveViewSortName(activeView));
    setSortDir(activeView?.sort_direction ?? 'asc');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeViewId, activeView?.sort_field_id, activeView?.sort_direction]);
  const toggleColumnSort = (fieldName: string) => {
    setCurrentPage(1);
    if (sortFieldName === fieldName) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortFieldName(fieldName);
      setSortDir('asc');
    }
  };

  // If the previously-active view becomes hidden after a permission change,
  // reset to the Default view so the table doesn't render against a view
  // the user can no longer pick.
  useEffect(() => {
    if (activeViewId && !modelViews.find((v) => v.id === activeViewId)) {
      setActiveViewId(null);
    }
  }, [activeViewId, modelViews]);
  const lastUsedKey = model && currentUserId ? `wassell_view_last_${model.id}_${currentUserId}` : null;

  // On mount / model switch: pick last-used view, then user's default, else "Default".
  useEffect(() => {
    if (!model || !currentUserId) return;
    const last = lastUsedKey ? appLocalStorage.getItem(lastUsedKey) : null;
    const lastValid = last && modelViews.some((v) => v.id === last) ? last : null;
    if (lastValid) {
      setActiveViewId(lastValid);
      return;
    }
    const userDefault = modelViews.find((v) => v.user_id === currentUserId && v.is_default);
    setActiveViewId(userDefault?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.id, currentUserId]);

  const selectView = (viewId: string | null) => {
    setActiveViewId(viewId);
    if (lastUsedKey) {
      if (viewId) appLocalStorage.setItem(lastUsedKey, viewId);
      else appLocalStorage.removeItem(lastUsedKey);
    }
  };

  // Ad-hoc faceted filters — scoped per (user, model, view); persisted in appLocalStorage.
  const adhocKey = model && currentUserId
    ? adhocStorageKey(model.id, currentUserId, activeViewId)
    : null;
  const [adhocFilters, setAdhocFilters] = useState<AdhocFilterState>({});

  // Rehydrate when scope changes (model / user / active view). Prune any keys
  // that no longer map to a live filterable field (field deleted in the Builder
  // or the model rebuilt with new ids) so stale filters can't inflate the badge
  // or silently affect the view; re-persist the cleaned state to drop them from
  // appLocalStorage for good.
  useEffect(() => {
    if (!adhocKey || !model) { setAdhocFilters({}); return; }
    const loaded = loadAdhocFilters(adhocKey);
    const pruned = pruneAdhocFilters(loaded, model, models);
    setAdhocFilters(pruned);
    if (pruned !== loaded) saveAdhocFilters(adhocKey, pruned);
  }, [adhocKey, model, models]);

  const updateAdhocFilters = (next: AdhocFilterState) => {
    setAdhocFilters(next);
    if (adhocKey) saveAdhocFilters(adhocKey, next);
  };

  const openEditor = (view: ModelView | null) => {
    setEditingView(view);
    setEditorOpen(true);
  };

  const toggleView = (mode: 'table' | 'cards' | 'maps') => {
    setViewMode(mode);
    if (modelName) appLocalStorage.setItem(`view_mode_${modelName}`, mode);
  };

  // Reset selection + search scope when the model changes (field ids are
  // model-specific, so a carried-over scope would be meaningless). The first run keeps a scope Back brought back.
  const scopedModel = useRef(model?.id);
  useEffect(() => {
    setSelectedIds(new Set());
    if (scopedModel.current !== model?.id) setSearchField(ALL_FIELDS);
    scopedModel.current = model?.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.id]);

  // Chats-specific: on every mount of /model/chats, pull fresh conversations
  // from Haberchat (via our proxy) into the records store. Idempotent — the
  // store merges new rows and preserves manual fields. Silent failure keeps
  // the list usable offline; the Settings page surfaces token/device errors.
  useEffect(() => {
    if (model?.name !== 'chats') return;
    void loadChatsFromHaberchat();
  }, [model?.id, model?.name, loadChatsFromHaberchat]);

  // Summary-model first-visit kick: ensure the slim full set is loading
  // even if the user landed on this list before the post-boot background
  // load fired. Idempotent — loadSummaryRecords no-ops if already
  // loading/loaded for this session.
  useEffect(() => {
    if (!model || !isSummary) return;
    void loadSummaryRecords(model.id);
  }, [model, isSummary, loadSummaryRecords]);

  // Filter pipeline: view conditions → ad-hoc faceted filters → text search.
  // Scope options for the search box: local fields + mirrored children (so search
  // can target a lookup or a mirrored field). Same expansion the table columns use.
  const expandedSearchFields = useMemo<ExpandedField[]>(
    () => (model ? collectViewFields(model, models) : []),
    [model, models],
  );

  // Per-record searchable text, built once per data/scope change (NOT per
  // keystroke — resolving lookups/mirrors is O(linked rows)). Scope is a single
  // picked field, or ALL fields (resolving dropdown labels + lookup/mirror
  // display values + Arabic/ASCII digits). The keystroke filter below just does
  // a Map lookup + substring test, so typing stays fast even on large models.
  // Keyed on this model's rows plus only the other models' rows the build
  // actually read (lookup / mirror / location / unit targets), so a record
  // change in an unrelated model no longer rebuilds it.
  const searchIndex = useRecordsMemo((trackedRecords) => {
    const idx = new Map<string, string>();
    if (!model) return idx;
    // Summary models (market_listings, ~46k rows): index the slim stored JSON
    // directly — O(1) per record, no lookup resolution (see bootRecords).
    if (isSummary) {
      for (const rec of modelRecords) {
        idx.set(rec.id, normalizeForSearch(JSON.stringify(rec.data ?? {})));
      }
      return idx;
    }
    // Bilingual W5: resolve assignee names + translated field displays so a
    // cross-language query matches. `getEntityFieldText` also enqueues any
    // un-hydrated record for translation fetch; when those land the store's
    // version bumps and this memo (keyed on translationVersion) rebuilds.
    const ctx = { models, records: trackedRecords, users, translate: getEntityFieldText };
    const scopedField =
      searchField === ALL_FIELDS ? null : expandedSearchFields.find((f) => f.id === searchField) ?? null;
    for (const rec of modelRecords) {
      const text = scopedField
        ? buildExpandedFieldSearchText(scopedField, rec, model, ctx)
        : buildRecordSearchText(rec, model, ctx);
      idx.set(rec.id, normalizeForSearch(text));
    }
    return idx;
  }, records, [isSummary, modelRecords, model, models, users, searchField, expandedSearchFields, translationVersion]);

  const scopedSearchField = searchField === ALL_FIELDS ? null : expandedSearchFields.find((f) => f.id === searchField) ?? null;
  const searchLabel = scopedSearchField
    ? words.searchIn((isAr ? scopedSearchField.field.label_ar : scopedSearchField.field.label_en) || scopedSearchField.field.name)
    : words.search;

  // Like the search index, the filter and sort below rerun only when a model
  // whose rows they actually read changes.
  const filteredRecords = useRecordsMemo((trackedRecords) => {
    if (!model) return modelRecords;
    const allFields = model.schema.sections.flatMap((s) => s.fields);

    // 1. Saved view filter conditions (AND-only).
    let out = activeView
      ? applyConditions(modelRecords, activeView.conditions, allFields)
      : modelRecords;

    // 2. Ad-hoc faceted filters (OR within field, AND across fields).
    out = applyAdhocFilters(out, adhocFilters, model, models, trackedRecords);

    // 3. Text search — matches the scoped field, or ALL fields, via the prebuilt `searchIndex`.
    if (search.trim()) {
      const q = normalizeForSearch(search.trim());
      out = out.filter((rec) => (searchIndex.get(rec.id) ?? '').includes(q));
    }
    return out;
  }, records, [search, modelRecords, model, models, activeView, adhocFilters, searchIndex]);

  // Sort the FULL filtered list before pagination, using the lifted column-header sort (seeded from the active view's
  // default sort). Also drives prev/next nav context, so the record form's arrows follow the user's order here.
  const orderedFilteredRecords = useRecordsMemo((trackedRecords) => {
    if (!model) return filteredRecords;
    // W5: sort text/lookup columns by their translated display in the current language.
    const ctx: SortCtx = { isAr, allRecords: trackedRecords, models, users, translate: getEntityFieldText };
    return sortRecordsByFieldName(filteredRecords, model, sortFieldName, sortDir, ctx);
  }, records, [filteredRecords, model, sortFieldName, sortDir, isAr, models, users, translationVersion]);

  // One property, many broker listings: collapse rows the database resolved to
  // the same dupe_group_id into a single representative row carrying the agent
  // count and price spread. Runs AFTER the sort and BEFORE pagination (so a page holds N properties, not N ad rows).
  // Only market_listings is keyed today; every other model passes straight through.
  const { rows: groupedRecords, groups: propertyGroups, collapsed: collapsedCount } = useMemo(
    () => groupRecordsByProperty(orderedFilteredRecords),
    [orderedFilteredRecords],
  );

  // Publish the currently-visible, sorted record IDs so the record form can
  // offer prev/next navigation in the same order the user was browsing.
  useEffect(() => {
    if (!model) return;
    setRecordNavContext(model.id, groupedRecords.map((r) => r.id));
  }, [model, groupedRecords, setRecordNavContext]);

  // Reset to first page whenever the filter pipeline changes its output size
  // (new search, different view, ad-hoc filter edits, records added/deleted). The first run is skipped, so a page
  // Back brought back is kept.
  const pageInputs = useRef({ length: groupedRecords.length, view: activeViewId, primed: false });
  useEffect(() => {
    const previous = pageInputs.current;
    pageInputs.current = { length: groupedRecords.length, view: activeViewId, primed: true };
    if (!previous.primed) return;
    if (previous.length !== groupedRecords.length || previous.view !== activeViewId) setCurrentPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupedRecords.length, activeViewId]);

  const pageCount = Math.max(1, Math.ceil(groupedRecords.length / pageSize));
  const page = Math.min(Math.max(1, currentPage), pageCount);
  const pagedRecords = useMemo(() => {
    const start = (page - 1) * pageSize;
    return groupedRecords.slice(start, start + pageSize);
  }, [groupedRecords, page, pageSize]);

  // Display-only keys (clients' notes, call transcripts) are not part of the
  // login read (lib/recordHydration.ts). A search over them, a sort or filter
  // on them reads them for the whole model first; until they are in, the list
  // says so instead of quietly missing the rows they would match.
  const displayKeys = bootSlimKeys(model?.name);
  const displayFieldIds = useMemo(
    () => (model && displayKeys.length > 0
      ? model.schema.sections.flatMap((sec) => sec.fields).filter((f) => displayKeys.includes(f.name)).map((f) => f.id)
      : []),
    [model, displayKeys],
  );
  const scopedSearchName = scopedSearchField?.field.name ?? null;
  const displayKeysNeeded = displayKeys.length > 0 && (
    (search.trim() !== '' && (scopedSearchName === null || displayKeys.includes(scopedSearchName)))
    || (sortFieldName !== null && displayKeys.includes(sortFieldName))
    || displayFieldIds.some((id) => id in adhocFilters || JSON.stringify(activeView?.conditions ?? []).includes(id))
  );
  const displayKeysLoading = useModelDisplayKeysPending(model, displayKeysNeeded);
  // An export carries every row's value: read them first, then export the
  // store's rows as they are then.
  const exportRecords = async (pick: (rows: AppRecord[]) => AppRecord[]) => {
    if (!model) return;
    if (displayKeys.length > 0 && !(await whenModelDisplayKeysRead(model.id))) {
      addToast(words.exportFailed, 'error');
      return;
    }
    const st = useAppStore.getState();
    const x = await loadExcel();
    x.exportToExcel(model, pick(st.records[model.id] ?? []), language, st.records, models);
  };

  // The five states (S1–S4). A list has no no-access state of its own: the route guard decides who opens it.
  const listLoading = (recordsPending || viewScope.pending || (isSummary && !!summaryState?.loading)) && modelRecords.length === 0;
  const scopeFailed = viewScope.failed && modelRecords.length === 0;
  const listFailed = scopeFailed || (isSummary && !!summaryState?.error && modelRecords.length === 0 && !summaryState?.loading);
  // Records were loaded but the scope hides every one: say so, never «no records yet».
  // DG-RV-1: the server already leaves out rows outside the person's scope, so the browser rarely holds hidden rows; a
  // person whose view of this model is their own or their team's gets the "assigned to you" wording for an empty list.
  const grant = model ? modelGrantFor(accessMe, model.name) : undefined;
  const viewScopeKind = grant?.view ? scopeFor(accessMe, grant.kind, grant.view) : 'none';
  const hiddenByScope = modelRecords.length === 0 && (allModelRecords.length > 0 || viewScopeKind === 'own' || viewScopeKind === 'team');
  const status: ScreenStatus = !model ? 'failed'
    : listLoading ? 'loading'
      : listFailed ? 'failed'
        : modelRecords.length === 0 ? 'empty'
          : 'ready';

  // F5: the scroll is saved as the person moves and restored when they come back from a record.
  useBackWithState({ fallbackHref: '/', navigate, ready: status === 'ready' });

  // C2: back from a record puts focus on that record's open button — only when focus is still on the page itself,
  // so it never takes focus from a box the person already tapped into (lesson 1).
  useEffect(() => {
    if (status !== 'ready' || !model || lastOpened?.model !== model.name) return;
    const id = lastOpened.id;
    const frame = window.requestAnimationFrame(() => {
      // Used once (cleared here, not before: a re-run of this effect must still find it).
      lastOpened = null;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const target = document.querySelector<HTMLElement>(`[data-record-open="${CSS.escape(id)}"]`);
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [status, model]);

  const openRecord = (rec: AppRecord) => {
    if (!model) return;
    lastOpened = { model: model.name, id: rec.id };
    // C1: a history entry of its own, remembering where the list was; the form's Back returns here with the filters.
    const from = location.pathname + location.search;
    openKeepingPlace(`/model/${model.name}/${rec.id}`, (href) => navigate(href, { state: { recordsFrom: from } }));
  };
  const openNew = () => {
    if (!model) return;
    const from = location.pathname + location.search;
    openKeepingPlace(`/model/${model.name}/new`, (href) => navigate(href, { state: { recordsFrom: from } }));
  };

  const dir = standardDirection(lang);
  const screenClass = `records-screen${narrow ? ' records-screen--phone' : ''}`;

  if (!model && !initialized) {
    return (
      <div className={screenClass} dir={dir}>
        <PageTop title={isAr ? 'السجلات' : 'Records'} phone={narrow} />
        <ScreenState status="loading" loading={{ variant: 'list', label: words.loading }} failed={{ message: words.notFound, onRetry: () => { window.location.reload(); } }}>
          {null}
        </ScreenState>
      </div>
    );
  }
  if (!model) {
    return (
      <div className={screenClass} dir={dir}>
        <PageTop title={isAr ? 'السجلات' : 'Records'} phone={narrow} />
        <ScreenState status="failed" loading={{ variant: 'list', label: words.loading }} failed={{ message: words.notFound, onRetry: () => { window.location.reload(); } }}>
          {null}
        </ScreenState>
      </div>
    );
  }

  const modelLabel = isAr ? model.label_ar : model.label_en;

  const nameOf = (record: AppRecord) => recordPageTitle(model, record, isAr, { models, records });
  // DHI-BW-3: the first record in the browser that links to this one, to name what holds a delete.
  const linkedOf = (record: AppRecord) => firstLinkedRecordName(model, record.id, models, records, isAr);
  const deleteContext = { models, records, isAr };
  const canRetire = retireOffered(model);
  // DHI-BW-4: before the delete question, the linked-record check (the browser's records, then the server).
  const requestDelete = async (record: AppRecord) => {
    if (salesRouted(model, record) || checkingDeleteId) return;
    setCheckingDeleteId(record.id);
    try {
      const check = await findLinkedRecord(model, record.id, models, records, isAr);
      if (check.kind === 'none') setDeletingRecord(record);
      else setHeldDelete({ record, check });
    } finally {
      setCheckingDeleteId(null);
    }
  };
  // DG-BW-3, DG-RV-3, DG-RV-4: the server deletes first and the question stays open, busy («جارٍ الحذف…»), until it
  // answers. Only a confirmed delete leaves the list; a refusal or no answer changes nothing and is said in the
  // question itself, naming the record, where the person is (the row stays in its place).
  const handleDelete = async () => {
    if (!deletingRecord) return;
    const record = deletingRecord;
    setDeleting(true);
    try {
      const outcome = await deleteRecordConfirmed(model, record, deleteContext);
      if (outcome.kind !== 'deleted') throw new UserFacingError(deleteFailureText(outcome, nameOf(record), isAr, linkedOf(record), canRetire));
      addToast(DELETE_TEXT[lang].deleted(nameOf(record)), 'success');
    } finally {
      setDeleting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    // Select-all toggles the currently VISIBLE (paginated) records — matches
    // Gmail / Sheets. Selection persists across pages, so users can paginate
    // and select more. For all-in-view, use selectAllInView().
    const allVisibleIds = pagedRecords.map((r) => r.id);
    const allSelected = allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of allVisibleIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const selectAllInView = () => {
    setSelectedIds(new Set(filteredRecords.map((r) => r.id)));
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const chosen = modelRecords.filter((r) => selectedIds.has(r.id));
    setDeleting(true);
    try {
      const outcomes = await deleteSelectionConfirmed(model, chosen, deleteContext);
      // What was deleted leaves the selection; what was not stays selected, and the question says which and why
      // (DHI-BW-4: held because others link to them, counted).
      setSelectedIds(new Set(outcomes.filter((x) => x.outcome.kind !== 'deleted').map((x) => x.record.id)));
      const problem = bulkDeleteResultText(outcomes, nameOf, isAr, canRetire, linkedOf);
      if (problem) throw new UserFacingError(problem);
      addToast(chosen.length === 1 ? DELETE_TEXT[lang].deleted(nameOf(chosen[0]!)) : t('toast.deleted'), 'success');
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkExport = () => {
    if (selectedIds.size === 0) return;
    void exportRecords((rows) => rows.filter((r) => selectedIds.has(r.id)));
  };

  const clearSearchAndFilters = () => {
    setSearch('');
    updateAdhocFilters({});
  };

  // ---- Pieces ---------------------------------------------------------------------------------------------------
  // DF-BW-2: the create button names the job («زيارة جديدة», «إضافة إلى …»), as the new record's page does.
  const newLabel = recordModalTitle(model, null, isAr, { models, records });
  const createButton = perms.has('create')
    ? <Button icon={<Plus />} fullWidth={narrow} onClick={openNew}>{newLabel}</Button>
    : null;

  const toolButtons = (perms.has('export') || perms.has('import')) && (
    <div className="records-tools" id="records-more-tools">
      {perms.has('export') && (
        <Button
          tone="quiet"
          icon={<Download />}
          onClick={() => { const visible = new Set(modelRecords.map((r) => r.id)); void exportRecords((rows) => rows.filter((r) => visible.has(r.id))); }}
        >
          {words.export}
        </Button>
      )}
      {perms.has('import') && (
        <Button
          tone="quiet"
          icon={<FileDown />}
          onClick={() => {
            void loadExcel().then((x) => x.exportTemplate(model, language, models)).catch((e) => {
              console.error('[exportTemplate]', e);
              addToast(words.templateFailed, 'error');
            });
          }}
        >
          {words.template}
        </Button>
      )}
      {perms.has('import') && (
        <Button tone="quiet" icon={<Upload />} onClick={() => setShowImport(true)}>
          {words.import}
        </Button>
      )}
    </div>
  );
  // On a phone, Export / Template / Import wait under one «المزيد».
  const tools = toolButtons && (narrow ? (
    <div className="flex flex-col gap-2">
      <div>
        <Button tone="quiet" icon={<Ellipsis />} aria-expanded={moreOpen} aria-controls="records-more-tools" onClick={() => setMoreOpen((open) => !open)}>
          {isAr ? 'المزيد' : 'More'}
        </Button>
      </div>
      {moreOpen && toolButtons}
    </div>
  ) : toolButtons);

  const viewModeToggle = (
    <div className="flex flex-col gap-2">
      <span className="records-note">{words.viewMode}</span>
      <ChoiceButtons
        label={words.viewMode}
        options={(['table', 'cards', 'maps'] as const).map((mode) => ({ value: mode, label: words.modes[mode] }))}
        value={viewMode}
        onChange={(mode) => toggleView(mode as 'table' | 'cards' | 'maps')}
      />
    </div>
  );

  const authorName = (view: ModelView) => {
    const u = users.find((x) => x.id === view.user_id);
    return u ? (isAr ? u.name_ar : u.name_en) : '';
  };
  const viewOptions: SearchOption[] = [
    { value: DEFAULT_VIEW, label: t('views.default_view') },
    ...modelViews.map((v) => ({
      value: v.id,
      label: (isAr ? v.label_ar : v.label_en) || t('views.unnamed_view'),
      description: v.user_id === currentUserId ? `${words.mine}${v.is_default ? ` · ${t('views.default_view')}` : ''}` : words.sharedBy(authorName(v)),
    })),
  ];
  const activeIsMine = !!activeView && activeView.user_id === currentUserId;
  const viewControls = (
    <div className="records-tools" style={{ alignItems: 'flex-end' }}>
      <div style={{ minWidth: 0, flex: narrow ? '1 1 100%' : '0 1 280px' }}>
        <SearchPicker
          label={words.view}
          options={viewOptions}
          value={activeViewId ?? DEFAULT_VIEW}
          onChange={(next) => selectView(next === DEFAULT_VIEW ? null : next)}
          recentKey={`records-view-${model.id}`}
        />
      </div>
      <Button tone="quiet" icon={<Plus />} onClick={() => openEditor(null)}>{words.newView}</Button>
      {activeIsMine && activeView && (
        <>
          <IconButton label={words.editView} icon={<Pencil />} onClick={() => openEditor(activeView)} />
          <IconButton
            label={activeView.is_default ? words.clearDefault : words.setDefault}
            icon={<Star />}
            aria-pressed={activeView.is_default}
            onClick={() => {
              if (!currentUserId) return;
              setDefaultView(model.id, currentUserId, activeView.is_default ? null : activeView.id);
              addToast(t('toast.saved'), 'success');
            }}
          />
          <IconButton label={words.deleteView} icon={<Trash2 />} onClick={() => setDeletingView(activeView)} />
        </>
      )}
    </div>
  );

  const scopeOptions: SearchOption[] = [
    { value: ALL_FIELDS, label: words.allFields },
    ...expandedSearchFields.map((ef) => ({
      value: ef.id,
      label: ((isAr ? ef.field.label_ar : ef.field.label_en) || ef.field.name) + (ef.kind === 'mirrored' ? words.mirror : ''),
    })),
  ];
  const searching = search.trim() !== '';
  const searchControls = (
    <div className="flex flex-col gap-2">
      <div className="records-search">
        <SearchPicker
          label={words.scope}
          options={scopeOptions}
          value={searchField}
          onChange={(next) => setSearchField(next)}
          recentKey={`records-scope-${model.id}`}
          searchPlaceholder={words.scopeSearch}
        />
        <TextField
          label={searchLabel}
          type="search"
          value={search}
          onChange={(next) => setSearch(next)}
          autoComplete="off"
          suffix={searching ? <IconButton label={words.clearSearch} icon={<X />} onClick={() => setSearch('')} /> : undefined}
        />
      </div>
      <p className="records-note" role="status" aria-live="polite">
        {words.results} <Num>{groupedRecords.length}</Num>
        {displayKeysLoading ? ` · ${words.loadingFields}` : searching ? ` · ${words.searchNote}` : ''}
      </p>
    </div>
  );

  const selectionBar = viewMode !== 'maps' && selectedIds.size > 0 && (() => {
    const pageIds = pagedRecords.map((r) => r.id);
    const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    const hasMoreBeyondPage = filteredRecords.length > pagedRecords.length;
    const allInViewSelected = filteredRecords.length > 0 && selectedIds.size >= filteredRecords.length
      && filteredRecords.every((r) => selectedIds.has(r.id));
    const showSelectAllInView = allOnPageSelected && hasMoreBeyondPage && !allInViewSelected;
    return (
      <div className="records-selection" role="region" aria-label={isAr ? 'السجلات المحددة' : 'Selected records'}>
        <div className="records-tools">
          <span className="records-selection__count">
            {allInViewSelected
              ? t('records.all_in_view_selected', { count: filteredRecords.length })
              : t('records.selected_count', { count: selectedIds.size })}
          </span>
          {showSelectAllInView && (
            <Button tone="quiet" onClick={selectAllInView}>
              {t('records.select_all_in_view', { count: filteredRecords.length })}
            </Button>
          )}
          <Button tone="quiet" onClick={clearSelection}>{t('records.clear_selection')}</Button>
        </div>
        <div className="records-tools">
          {perms.has('export') && (
            <Button tone="quiet" icon={<Download />} onClick={handleBulkExport}>{t('records.bulk_export')}</Button>
          )}
          {perms.has('edit') && (
            <Button tone="secondary" icon={<Pencil />} onClick={() => setBulkEditOpen(true)}>{t('records.bulk_edit')}</Button>
          )}
          {perms.has('delete') && (
            <Button
              tone="secondary"
              icon={<Trash2 />}
              disabledReason={model && [...selectedIds].some((id) => { const r = modelRecords.find((x) => x.id === id); return !!r && salesRouted(model, r); }) ? DELETE_TEXT[lang].bulkRouted : undefined}
              onClick={() => setBulkDeleteOpen(true)}
            >
              {t('records.bulk_delete')}
            </Button>
          )}
        </div>
      </div>
    );
  })();

  const pager = viewMode !== 'maps' && groupedRecords.length > 0 && (
    <div className="records-tools" style={{ justifyContent: 'space-between' }}>
      <div className="flex flex-col gap-2">
        <span className="records-note">{words.pageSize}</span>
        <ChoiceButtons
          label={words.pageSize}
          options={PAGE_SIZE_OPTIONS.map((n) => ({ value: String(n), label: String(n) }))}
          value={String(pageSize)}
          onChange={(next) => updatePageSize(Number(next))}
        />
      </div>
      {groupedRecords.length > pageSize && (
        <nav className="records-tools" aria-label={words.page(page, pageCount)}>
          <span className="records-note">
            <Num>{words.showing((page - 1) * pageSize + 1, Math.min(page * pageSize, groupedRecords.length), groupedRecords.length)}</Num>
          </span>
          <IconButton label={words.previous} icon={dir === 'rtl' ? <ChevronRight /> : <ChevronLeft />} disabled={page <= 1} onClick={() => setCurrentPage(page - 1)} />
          <span className="records-note"><Num>{words.page(page, pageCount)}</Num></span>
          <IconButton label={words.next} icon={dir === 'rtl' ? <ChevronLeft /> : <ChevronRight />} disabled={page >= pageCount} onClick={() => setCurrentPage(page + 1)} />
        </nav>
      )}
    </div>
  );

  const rowBadge = propertyGroups.size === 0
    ? undefined
    : (rec: AppRecord) => {
        const g = propertyGroups.get(rec.id);
        if (!g) return null;
        return (
          <button
            type="button"
            onClick={() => setOpenGroup(g)}
            title={words.groupTitle(g.members.length)}
            aria-label={words.groupTitle(g.members.length)}
            className="records-group-badge"
            // Tier 3 has no deed behind it — a probable match, drawn on sand ("check me").
            data-probable={g.tier === 3 || undefined}
          >
            <Users aria-hidden="true" />
            {/* The COUNT OF LISTINGS, not of agents: the number that explains why this row stands for several. */}
            <Num>{g.members.length}</Num>
          </button>
        );
      };

  const noMatch = filteredRecords.length === 0 && modelRecords.length > 0;

  // ---- Maps: full-bleed map with floating filter and view toggle --------------------------------------------------
  if (viewMode === 'maps' && status === 'ready') {
    return (
      // Full-bleed map: negative margins escape AppLayout's `<main>` padding (`px-4 md:px-8 py-6`); explicit height
      // fills the viewport minus the sticky header (~64px). MapsView fills this container via height:100%.
      <div className="-mx-4 md:-mx-8 -mt-6 -mb-6 relative bg-cream-light" style={{ height: 'calc(100vh - 64px)' }} dir={dir}>
        <MapsView
          model={model}
          // Grouped: one pin per property, not one per broker ad.
          records={groupedRecords}
          onCardClick={openRecord}
        />
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-2xl pointer-events-none">
          <div className="pointer-events-auto shadow-lg rounded-xl">
            <AdvancedFilterPanel
              model={model}
              state={adhocFilters}
              onChange={updateAdhocFilters}
              collapseKey={`wassell_adhoc_collapsed_v2_${model.id}`}
              defaultCollapsed
              solid
            />
          </div>
        </div>
        <div className="absolute top-20 right-4 z-20 records-panel" style={{ marginBlockStart: 0, padding: 8 }}>
          {viewModeToggle}
        </div>
        {modals()}
      </div>
    );
  }

  return (
    <div className={screenClass} dir={dir} data-model={model.name}>
      <PageTop
        title={modelLabel}
        count={status === 'ready' ? modelRecords.length : undefined}
        phone={narrow}
        action={status === 'ready' ? createButton : null}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: isSummary ? words.loadingListings : words.loading }}
        // D2-UI-2: rows outside the person's scope get their own words, and keep «سجل جديد» when they may create.
        empty={{
          message: hiddenByScope ? words.noneInView : t('records.no_records'),
          action: perms.has('create') ? { label: newLabel, onClick: openNew, icon: <Plus /> } : undefined,
        }}
        failed={scopeFailed
          ? { message: words.failedScope, onRetry: viewScope.retry }
          : { message: words.failedListings, onRetry: async () => { await loadSummaryRecords(model.id, { force: true }); } }}
      >
        <div className="flex flex-col gap-4">
          {tools}
          {/* Advanced (faceted) filters. Maps mode renders its own floating filter panel. */}
          <AdvancedFilterPanel
            model={model}
            state={adhocFilters}
            onChange={updateAdhocFilters}
            collapseKey={`wassell_adhoc_collapsed_v2_${model.id}`}
          />
          {viewControls}
          {searchControls}
          {viewModeToggle}
          {selectionBar}
          {/* Grouping is never silent: if rows were collapsed, say how many and why. */}
          {collapsedCount > 0 && (
            <p className="records-note records-tools">
              <Users size={14} aria-hidden="true" />
              <span>{words.grouped(groupedRecords.length, collapsedCount)}</span>
            </p>
          )}
          {noMatch ? (
            <div className="records-panel" role="status" style={{ marginBlockStart: 0 }}>
              <p className="records-note">{words.noMatch(search.trim())}</p>
              <div><Button tone="secondary" onClick={clearSearchAndFilters}>{words.clearAll}</Button></div>
            </div>
          ) : viewMode === 'cards' ? (
            <CardView
              model={model}
              records={pagedRecords}
              onCardClick={openRecord}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              onToggleSelectAll={toggleSelectAll}
            />
          ) : (
            <TableView
              model={model}
              records={pagedRecords}
              onRowClick={openRecord}
              onDelete={(rec) => {
                // The table holds «حذف» for a routed follow-up or a linked record with its reason (DG-RV-2b,
                // DHI-BW-4); requestDelete checks again before asking.
                if (salesRouted(model, rec) || linkIndex.has(rec.id)) return;
                void requestDelete(rec);
              }}
              linkedOf={(rec) => linkedNameFromIndex(linkIndex, rec.id, models, records, isAr)}
              retireOffered={canRetire}
              checkingDeleteId={checkingDeleteId}
              view={activeView}
              sortField={sortFieldName}
              sortDir={sortDir}
              onToggleSort={toggleColumnSort}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              onToggleSelectAll={toggleSelectAll}
              rowBadge={rowBadge}
            />
          )}
          {pager}
        </div>
      </ScreenState>
      {narrow && createButton && status === 'ready' && (
        <>
          {/* Keeps the last row clear of the fixed bar (lesson 7). */}
          <div aria-hidden="true" className="records-phone-spacer" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{createButton}</div>
          </div>
        </>
      )}
      {modals()}
    </div>
  );

  function modals() {
    if (!model) return null;
    return (
      <>
        {/* Member listings behind one grouped property. */}
        {openGroup && (
          <PropertyGroupModal
            group={openGroup}
            onOpenListing={(rec) => {
              setOpenGroup(null);
              openRecord(rec);
            }}
            onClose={() => setOpenGroup(null)}
          />
        )}

        <ViewEditor
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          model={model}
          view={editingView}
          onSaved={(v) => selectView(v.id)}
        />

        {/* Deleting a record cannot be undone. It is asked only after the linked-record check found none (DHI-BW-4); a
          * record found linked meanwhile is held when confirmed, and the question says so, naming it. */}
        <ConfirmAction
          open={!!deletingRecord}
          onClose={() => setDeletingRecord(null)}
          title={words.deleteTitle}
          consequence={DELETE_TEXT[lang].consequence}
          actionLabel={deleting ? DELETE_TEXT[lang].deleting : words.deleteAction}
          onConfirm={handleDelete}
        />

        <LinkedDeleteHold
          held={heldDelete}
          model={model}
          name={heldDelete ? nameOf(heldDelete.record) : ''}
          onClose={() => setHeldDelete(null)}
        />

        <ConfirmAction
          open={bulkDeleteOpen}
          onClose={() => setBulkDeleteOpen(false)}
          title={words.bulkDeleteTitle(selectedIds.size)}
          consequence={DELETE_TEXT[lang].bulkConsequence(selectedIds.size)}
          actionLabel={deleting ? DELETE_TEXT[lang].deleting : words.bulkDeleteAction(selectedIds.size)}
          onConfirm={handleBulkDelete}
        />

        <ConfirmAction
          open={!!deletingView}
          onClose={() => setDeletingView(null)}
          title={t('views.delete_view')}
          consequence={words.viewDeleteConsequence}
          actionLabel={words.deleteView}
          onConfirm={() => {
            if (!deletingView) return;
            deleteView(deletingView.id);
            if (activeViewId === deletingView.id) selectView(null);
            addToast(t('toast.deleted'), 'success');
            setDeletingView(null);
          }}
        />

        {showImport && (
          <Suspense fallback={null}>
            <ImportModal
              open={showImport}
              onClose={() => setShowImport(false)}
              model={model}
            />
          </Suspense>
        )}

        <BulkEditModal
          open={bulkEditOpen}
          onClose={() => setBulkEditOpen(false)}
          model={model}
          selectedRecords={modelRecords.filter((r) => selectedIds.has(r.id))}
          onApplied={(count, reported, notUpdatedIds) => {
            // The modal already said what happened when some records were not saved or wait to sync.
            if (count > 0 && !reported) addToast(t('records.bulk_edit_updated', { count }), 'success');
            // The records that were not updated stay selected, so they can be edited again.
            setSelectedIds(new Set(notUpdatedIds));
          }}
        />
      </>
    );
  }
}
