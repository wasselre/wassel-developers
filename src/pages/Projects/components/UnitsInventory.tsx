import { useLocation, useNavigate } from 'react-router-dom';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import CommercialPanel, { type CommercialEditorRequest } from '@/pages/ProjectsInventory/CommercialPanel';
import { useListState } from '@/components/ui/standard/useListState';
import { InventorySelect } from '@/pages/ProjectsInventory/InventoryControls';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, ListPlus, Loader2, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { InventoryLegacyButton as Button } from '@/pages/ProjectsInventory/InventoryControls';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { StatusChip } from '@/components/ui/standard/Chips';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { TextField } from '@/components/ui/standard/Field';
import { number } from '@/components/ui/standard/format';
import DualRangeSlider from '@/components/ui/DualRangeSlider';
import { normalizeForSearch } from '@/lib/recordSearch';
import { modelByName, fieldByCandidates, resolveProjectView, type OptionView, type ProjectView } from '@/lib/projects/projectView';
import { resolveUnitView, unitsForProject, sortUnits, unitOccupiesLevel, unitLevelCounts, type UnitView, type UnitSortKey } from '@/lib/projects/unitView';
import { soldSentence } from '@/lib/projects/soldUnits';
import { saveUnitToClient } from '@/lib/matching/saveUnitOption';
import { useModelsPending } from '@/lib/bootReadiness';
import type { ClientOptionStatus } from '@/lib/matching/clientOptions';
import { getEntityFieldText, useRecordTranslationVersion } from '@/lib/recordTranslation/store';
import { buildUnitsTablePdf, unitsPdfFilename } from '@/lib/projects/unitsPdf';
import { downloadPdf, type ChatPdfContext } from '@/lib/projects/sendPdfToChat';
import SendUnitsPdfModal from '@/pages/Chats/components/SendUnitsPdfModal';
import UnitDrawer from './UnitDrawer';
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { useHas } from '@/lib/access/useAccess';
import UnitCompareModal from './UnitCompareModal';
import UnitFilterPrefsPrompt from './UnitFilterPrefsPrompt';
import { useApplyViewScope } from '@/hooks/usePermission';
import { saveConflictText, saveRefusalReason } from '@/lib/parties/errors';
import { buildInventoryTablePdf } from '@/lib/inventory/inventoryPdf';
import { isOpenForSale, linkedId, STATUS_OPTIONS } from '@/lib/inventory/commercial';

interface UnitsInventoryProps {
  projectId?: string;
  initialStatus?: string;
  initialUnitId?: string;
  projectName?: string | null;
  isAr: boolean;
  /**
   * Pre-resolved project view (from the caller that already has it — e.g. the
   * chat browser's drilled project). When omitted it's resolved locally from
   * `projectId` so the PDF actions still work on the project detail page.
   */
  project?: ProjectView | null;
  /**
   * When set (the in-chat browser), each PDF action offers "Send to client"
   * into this conversation. When null (project pages), only Download is shown.
   */
  chatPdf?: ChatPdfContext | null;
  /**
   * When set (a client is in context — the Finder, the in-chat browser, the
   * Client Options tab), each unit row + the unit drawer gain a "Save to client
   * options" action. Saving a unit ALSO saves its parent project (see
   * saveUnitToClient). Absent (plain project pages) → no save action is shown.
   */
  clientId?: string | null;
  /**
   * Pick mode (the appointment / visit forms, via the Projects & Units browser):
   * the row checkboxes become the unit choice. Seeded from `initialSelectedIds`
   * and reported on every change. Absent → selection is only for Compare.
   */
  initialSelectedIds?: string[];
  /** A follow-up and an appointment: a sold unit still shows, but can't be chosen (Saad, 13 Dec 2026). */
  soldLocked?: boolean;
  /** A choice made outside the list, on the unit's card. A new nonce asks again. */
  tick?: { id: string; chosen: boolean; nonce: number } | null;
  onSelectionChange?: (ids: string[]) => void;
  /** A host may open the shared unit drawer with its own client-option context. */
  onOpenUnit?: (unit: UnitView) => void;
  /** A follow-up (Sales review, point 16): the units that suit the client. They come first in the list, in the chosen
   *  order, each with a tag. null: the client gave nothing to match a unit on. Absent: a plain list. */
  suitableIds?: string[] | null;
  /** Inside the Projects & units window (one project, beside a task or a chat): few filters first, the price beside the
   *  unit number, and no column that says nothing. */
  windowed?: boolean;
  /** Pick mode on a phone: the choose button joins the list's own selection bar, so one bar shows one count. */
  selectionChoose?: { label: string; onClick: () => void };
}

type UnitRow = { id: string; unit: UnitView };

/** Drop the punctuation reps omit when typing a code by hand (B-18 -> b18). */
const stripSeparators = (s: string) => s.replace(/[\s\-_/.]/g, '');
/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES). */
const CLIENT_OPTIONS_MODELS = ['client_property_options'];



export default function UnitsInventory(props: UnitsInventoryProps) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  return <UnitsForScope key={`${actor}:${props.projectId ?? props.project?.id ?? 'all'}:${props.clientId ?? 'none'}`} {...props} />;
}
function UnitsForScope({ projectId, projectName, isAr, project, chatPdf, clientId, initialSelectedIds, tick, soldLocked = false, onSelectionChange, initialStatus = '', initialUnitId, onOpenUnit, suitableIds, windowed = false, selectionChoose }: UnitsInventoryProps) {
  const listRoot = useRef<HTMLDivElement>(null), route = useLocation(), navigate = useNavigate();
  const editorParams = new URLSearchParams(route.search), editorScope = `${projectId ?? project?.id ?? 'all'}:${clientId ?? 'none'}`;
  const editorHere = editorParams.get('inventory-editor-owner') === editorScope;
  const editorUnitId = editorHere ? editorParams.get('inventory-editor-unit') : null;
  const editorKind = editorParams.get('inventory-editor-kind'), editorDraft = editorParams.get('inventory-editor-draft');
  const previousEditor = useRef<string | null>(editorUnitId);

  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const addToast = useAppStore((s) => s.addToast);

  const unitsModel = modelByName(models, 'units');
  const scopedUnits = useApplyViewScope(unitsModel, unitsModel ? records[unitsModel.id] ?? [] : []);
  const projectViews = useMemo(() => {
    const pm = modelByName(models, 'all_projects');
    return new Map((pm ? records[pm.id] ?? [] : []).map(r => [r.id, resolveProjectView({ models, records }, r, { isAr, translate: getEntityFieldText })]));
  }, [models, records, isAr]);
  const typeField = fieldByCandidates(unitsModel, ['unit_type']);
  const floorField = fieldByCandidates(unitsModel, ['floor']);
  const levelsField = fieldByCandidates(unitsModel, ['unit_levels']);
  const floorOptions = [...new Map([
    ...(floorField?.options ?? []), ...(levelsField?.options ?? []),
  ].map(option => [option.value, option])).values()];

  const translationVersion = useRecordTranslationVersion();
  const allUnits: UnitView[] = useMemo(
    () => scopedUnits.filter(r => !projectId || linkedId(r.data.project_id) === projectId).map((r) => resolveUnitView({ models, records }, r, { isAr, translate: getEntityFieldText })),
    // translationVersion: re-resolve unit model/notes/developer once translations hydrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [models, records, scopedUnits, projectId, isAr, translationVersion],
  );

  const listState = useListState(`inventory-units-${projectId ?? project?.id ?? 'all'}-${clientId ?? 'none'}`, {
    pageSize: 25, filters: initialStatus ? [initialStatus] : [], extras: ['type', 'floor', 'bedMin', 'bedMax', 'priceMin', 'priceMax', 'areaMin', 'areaMax', 'order'],
  });
  const search = listState.search, setSearch = listState.setSearch, status = listState.filters[0] ?? '';
  const setStatus = (value: string) => listState.setFilters(value ? [value] : []);
  const type = listState.extras.type ?? '', setType = (value: string) => listState.setExtra('type', value);
  const floor = listState.extras.floor ?? '', setFloor = (value: string) => listState.setExtra('floor', value);
  const bedMin = Number.isFinite(Number(listState.extras.bedMin)) && Number(listState.extras.bedMin) >= 0 ? listState.extras.bedMin ?? '' : '', setBedMin = (value: string) => listState.setExtra('bedMin', value);
  const bedMax = Number.isFinite(Number(listState.extras.bedMax)) && Number(listState.extras.bedMax) >= 0 ? listState.extras.bedMax ?? '' : '', setBedMax = (value: string) => listState.setExtra('bedMax', value);
  const priceMin = Number.isFinite(Number(listState.extras.priceMin)) && Number(listState.extras.priceMin) >= 0 ? listState.extras.priceMin ?? '' : '', setPriceMin = (value: string) => listState.setExtra('priceMin', value);
  const priceMax = Number.isFinite(Number(listState.extras.priceMax)) && Number(listState.extras.priceMax) >= 0 ? listState.extras.priceMax ?? '' : '', setPriceMax = (value: string) => listState.setExtra('priceMax', value);
  const areaMin = Number.isFinite(Number(listState.extras.areaMin)) && Number(listState.extras.areaMin) >= 0 ? listState.extras.areaMin ?? '' : '', setAreaMin = (value: string) => listState.setExtra('areaMin', value);
  const areaMax = Number.isFinite(Number(listState.extras.areaMax)) && Number(listState.extras.areaMax) >= 0 ? listState.extras.areaMax ?? '' : '', setAreaMax = (value: string) => listState.setExtra('areaMax', value);
  const sortKey = (['cheapest', 'largest', 'best_per_m2', 'newest'].includes(listState.extras.order ?? '') ? listState.extras.order : 'cheapest') as UnitSortKey;
  const setSortKey = (value: UnitSortKey) => { listState.setExtra('order', value); listState.setSort(undefined); };
  const tableSort = listState.sort && ['price', 'area'].includes(listState.sort.key) ? listState.sort : undefined;
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelectedIds ?? []));
  const ticked = useRef(tick?.nonce ?? 0);
  useEffect(() => {
    if (!tick || tick.nonce === ticked.current) return;
    ticked.current = tick.nonce;
    setSelected((before) => { const next = new Set(before); if (tick.chosen) next.add(tick.id); else next.delete(tick.id); return next; });
  }, [tick]);
  // Ticked here, then sold by someone else before it was confirmed: it leaves the choice, and a line says which. What the
  // record already held stays as it was; a person takes that out themselves.
  const [soldNotice, setSoldNotice] = useState('');
  useEffect(() => {
    if (!soldLocked) return;
    const kept = new Set(initialSelectedIds ?? []), gone = allUnits.filter((unit) => selected.has(unit.id) && unit.status?.value === 'sold' && !kept.has(unit.id));
    if (!gone.length) return;
    setSelected((before) => new Set([...before].filter((id) => !gone.some((unit) => unit.id === id))));
    setSoldNotice(soldSentence(gone.map((unit) => unit.title), isAr, true));
  }, [soldLocked, allUnits, selected, initialSelectedIds, isAr]);
  useEffect(() => {
    onSelectionChange?.([...selected]);
    // Report the SELECTION only; a new callback identity each render must not re-fire it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  // Hold the OPEN UNIT'S ID, not its resolved view: editing the unit's status
  // from the drawer rewrites the record, and a captured UnitView object would
  // keep showing the pre-edit status. Re-deriving from `allUnits` (unfiltered,
  // so a status change that no longer matches the active filter doesn't yank
  // the drawer shut) keeps the drawer live.
  const [drawerUnitId, setDrawerUnitId] = useState<string | null>(initialUnitId ?? null);
  useEffect(() => {
    const previous = previousEditor.current; previousEditor.current = editorUnitId;
    if (previous && !editorUnitId && allUnits.some((unit) => unit.id === previous)) setDrawerUnitId(previous);
  }, [editorUnitId, allUnits]);

  // Editing a unit from its drawer (P0 audit: the workspace had no way to edit one); projects.edit opens it.
  const canEditUnits = useHas('inventory', 'projects.edit');
  const [editUnitId, setEditUnitId] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  // "Save to client options" (only when a client is in context). Which unit is
  // mid-save, and this client's already-saved unit options → status, so a saved
  // unit shows "In options" instead of the Save button.
  const [savingUnitId, setSavingUnitId] = useState<string | null>(null);
  // The client's options land a moment after the first paint
  // (lazyModels.PAINT_DEFERRED_MODEL_NAMES): Save shows as busy until then.
  const optionsPending = useModelsPending(CLIENT_OPTIONS_MODELS);
  const savedUnitStatus = useMemo(() => {
    const map = new Map<string, ClientOptionStatus>();
    if (!clientId) return map;
    const m = models.find((mm) => mm.name === 'client_property_options');
    if (!m) return map;
    for (const r of records[m.id] ?? []) {
      if (r.data.client_id !== clientId || r.data.source_type !== 'unit') continue;
      map.set(String(r.data.source_id), r.data.status as ClientOptionStatus);
    }
    return map;
  }, [clientId, models, records]);

  const handleSaveUnit = async (u: UnitView) => {
    if (!clientId || savingUnitId) return;
    setSavingUnitId(u.id);
    try {
      const { unit, project } = await saveUnitToClient(clientId, u.raw);
      const unitIn = unit.outcome === 'created' || unit.outcome === 'queued' || unit.outcome === 'updated';
      if (unitIn && project?.conflict) {
        // The unit is in, its project is not: say so, and why, instead of announcing both.
        addToast(
          isAr
            ? `أُضيفت الوحدة إلى خيارات العميل، ولم يُضف مشروعها: ${saveRefusalReason(project.conflict, true)}`
            : `The unit was added to the client’s options, but its project was not: ${saveRefusalReason(project.conflict, false)}`,
          'error',
        );
      } else if (unitIn) {
        addToast(
          isAr ? 'أُضيفت الوحدة ومشروعها إلى خيارات العميل' : 'Unit (and its project) added to the client’s options',
          'success',
        );
      } else if (unit.outcome === 'eliminated_exists') {
        addToast(
          isAr
            ? 'هذه الوحدة مستبعدة سابقاً لهذا العميل — أعِد تفعيلها من قائمة الخيارات.'
            : 'This unit was eliminated for this client — reactivate it from the options list.',
          'error',
        );
      } else {
        // conflict / error — this toast tells the rep what THEIR action did (fail-loudly rule):
        // a refusal says why; only a version conflict is another user's edit.
        addToast(
          unit.conflict
            ? saveConflictText(unit.conflict, isAr)
            : isAr ? 'تعذّر إضافة الوحدة لخيارات العميل' : 'Could not add the unit to the client’s options',
          'error',
        );
      }
    } finally {
      setSavingUnitId(null);
    }
  };

  // Free-text search over a unit's IDENTITY text — our unit code, the
  // developer's own code, the unit number, its model name, and the type /
  // floor / status labels. `normalizeForSearch` folds Arabic orthography and
  // unifies Arabic-Indic digits with ASCII (the same folding the SQL search
  // index uses), so ٤٩٥٥٤ finds U-49554 and "شقه" finds "شقة". Every typed
  // token must match, so "دور 2" narrows instead of widening.
  //
  // Each token is also tried against a SEPARATOR-STRIPPED copy of the text, so
  // a code read aloud off a sheet and typed without its punctuation ("b18",
  // "U49554") still finds B-18 / U-49554. Reps type codes both ways.
  const searchTokens = useMemo(
    () => normalizeForSearch(search).split(/\s+/).filter(Boolean),
    [search],
  );
  const searchHaystack = useCallback(
    (u: UnitView) => {
      const hay = normalizeForSearch(
        [
          u.code,
          u.developerCode,
          u.unitNumber,
          u.title,
          u.model,
          u.building,
          u.block,
          u.type ? (isAr ? u.type.label_ar : u.type.label_en) : null,
          u.floor ? (isAr ? u.floor.label_ar : u.floor.label_en) : null,
          u.status ? (isAr ? u.status.label_ar : u.status.label_en) : null,
        ]
          .filter(Boolean)
          .join(' '),
      );
      return { hay, compact: stripSeparators(hay) };
    },
    [isAr],
  );

  const suitable = useMemo(() => new Set(suitableIds ?? []), [suitableIds]);
  const filtered = useMemo(() => {
    const pMin = priceMin ? Number(priceMin) : null;
    const pMax = priceMax ? Number(priceMax) : null;
    const aMin = areaMin ? Number(areaMin) : null;
    const aMax = areaMax ? Number(areaMax) : null;
    const bMin = bedMin ? Number(bedMin) : null;
    const bMax = bedMax ? Number(bedMax) : null;
    const out = allUnits.filter((u) => {
      if (searchTokens.length > 0) {
        const { hay, compact } = searchHaystack(u);
        if (!searchTokens.every((t) => hay.includes(t) || compact.includes(stripSeparators(t)))) return false;
      }
      if (status === 'open' ? !isOpenForSale(u.raw) : status && u.status?.value !== status) return false;
      if (type && u.type?.value !== type) return false;
      if (floor && !unitOccupiesLevel(u, floor)) return false;
      if (bMin !== null && (u.bedrooms ?? Infinity) < bMin) return false;
      if (bMax !== null && (u.bedrooms ?? 0) > bMax) return false;
      if (pMin !== null && (u.totalPrice ?? Infinity) < pMin) return false;
      if (pMax !== null && (u.totalPrice ?? 0) > pMax) return false;
      if (aMin !== null && (u.area ?? Infinity) < aMin) return false;
      if (aMax !== null && (u.area ?? 0) > aMax) return false;
      return true;
    });
    const sorted = sortUnits(out, sortKey);
    return suitable.size ? [...sorted.filter((u) => suitable.has(u.id)), ...sorted.filter((u) => !suitable.has(u.id))] : sorted;
  }, [suitable, allUnits, searchTokens, searchHaystack, status, type, floor, bedMin, bedMax, priceMin, priceMax, areaMin, areaMax, sortKey]);

  // How many of THIS project's units sit under each status / type / floor
  // option. Drives both the count shown beside each choice and the decision to
  // omit options no unit here uses — a floor list of twenty on a project with
  // three is noise, and picking an absent option could only ever return zero.
  // Nothing is hidden from the table by this; it only trims the menus.
  const optionCounts = useMemo(() => {
    const tally = (pick: (u: UnitView) => OptionView | null) => {
      const m = new Map<string, number>();
      for (const u of allUnits) {
        const v = pick(u)?.value;
        if (v) m.set(v, (m.get(v) ?? 0) + 1);
      }
      return m;
    };
    return {
      status: tally((u) => u.status),
      type: tally((u) => u.type),
      floor: unitLevelCounts(allUnits),
    };
  }, [allUnits]);

  const activeFilterCount =
    (search.trim() ? 1 : 0) + (status ? 1 : 0) + (type ? 1 : 0) + (floor ? 1 : 0) +
    (bedMin || bedMax ? 1 : 0) + (priceMin || priceMax ? 1 : 0) + (areaMin || areaMax ? 1 : 0);

  // Sending the units link while filters are on: the dialog asks "all or only
  // the filtered ones". The customer page shows AVAILABLE units only, so both
  // counts (and the ids sent) are the available ones.
  const sendFilter = useMemo(() => {
    const isAvailable = (u: UnitView) => u.status?.value === 'available';
    const all = allUnits.filter(isAvailable);
    const some = filtered.filter(isAvailable);
    if (activeFilterCount === 0 || some.length === all.length) return null;
    return { unitIds: some.map((u) => u.id), filteredCount: some.length, allCount: all.length };
  }, [allUnits, filtered, activeFilterCount]);

  const clearFilters = () => {
    setSearch(''); setStatus(''); setType(''); setFloor('');
    setBedMin(''); setBedMax(''); setPriceMin(''); setPriceMax(''); setAreaMin(''); setAreaMax('');
  };

  // Bounds for the bedrooms / price / area range sliders — the project's own min↔max.
  const bedBounds = useMemo(() => {
    const v = allUnits.map((u) => u.bedrooms).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
  }, [allUnits]);
  const priceBounds = useMemo(() => {
    const v = allUnits.map((u) => u.totalPrice).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
  }, [allUnits]);
  const areaBounds = useMemo(() => {
    const v = allUnits.map((u) => u.area).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
  }, [allUnits]);

  const selectedUnits = useMemo(() => filtered.filter((u) => selected.has(u.id)), [filtered, selected]);
  const drawerUnit = useMemo(
    () => (drawerUnitId ? allUnits.find((u) => u.id === drawerUnitId) ?? null : null),
    [allUnits, drawerUnitId],
  );

  // Project view for the PDF header — the caller's if provided, else resolved
  // from the project record so Download works on the project detail page too.
  const projectView = useMemo<ProjectView | null>(() => {
    if (project) return project;
    const pm = modelByName(models, 'all_projects');
    const rec = pm ? (records[pm.id] ?? []).find((r) => r.id === projectId) : undefined;
    return rec ? resolveProjectView({ models, records }, rec, { isAr, translate: getEntityFieldText }) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, models, records, projectId, isAr, translationVersion]);

  // Re-resolve the project + the filtered units in a REQUESTED language, so the
  // WhatsApp PDF can be sent in English even while the app UI is Arabic (and
  // vice-versa). Names come from the translation variant (else the source),
  // geo names localize with an Arabic fallback, and option labels are picked in
  // the requested language — the same resolvers the on-screen views use. When
  // the requested language equals the UI language we reuse the already-resolved
  // views. The Send/Download PDF path is the only caller; nothing else re-runs.
  const projectViewByLang = useCallback(
    (wantAr: boolean): ProjectView | null => {
      if (wantAr === isAr) return projectView;
      const pm = modelByName(models, 'all_projects');
      const rec = pm ? (records[pm.id] ?? []).find((r) => r.id === (project?.id ?? projectId)) : undefined;
      return rec ? resolveProjectView({ models, records }, rec, { isAr: wantAr, translate: getEntityFieldText }) : projectView;
    },
    [isAr, projectView, models, records, project, projectId],
  );

  const unitsByLang = useCallback(
    (wantAr: boolean): UnitView[] => {
      if (wantAr === isAr) return filtered;
      const byId = new Map(
        (projectId ? unitsForProject({ models, records }, projectId) : scopedUnits).map((r) => [
          r.id,
          resolveUnitView({ models, records }, r, { isAr: wantAr, translate: getEntityFieldText }),
        ]),
      );
      return filtered.map((u) => byId.get(u.id)).filter((u): u is UnitView => !!u);
    },
    [isAr, filtered, models, records, projectId],
  );

  const [moreFilters, setMoreFilters] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const downloadTable = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const blob = await buildInventoryTablePdf(filtered, projectViews, isAr);
      downloadPdf(blob, 'app-inventory.pdf');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setDownloading(false);
    }
  };

  if (!unitsModel) return <p className="text-sm text-charcoal/50">{isAr ? 'نموذج الوحدات غير موجود.' : 'Units model not found.'}</p>;

  // `.form-input` is `width:100%` (correct inside a form grid), so in this
  // wrapping toolbar every select used to claim a whole line — four stacked
  // full-width bars for four one-word choices. `w-auto!` shrinks each to its
  // own content so they sit side by side as compact pills. An engaged filter
  // wears the copper border, so "what is narrowing this list" is visible
  // without opening each menu.
  const selectCls = (on: boolean) =>
    `form-input w-auto! py-1! px-2! text-xs ${on ? 'border-copper! bg-copper/5 font-bold text-copper' : ''}`;

  const closeCommercialEditor = () => {
    const query = new URLSearchParams(listState.query);
    for (const key of ['inventory-editor-owner', 'inventory-editor-unit', 'inventory-editor-kind', 'inventory-editor-draft']) query.delete(key);
    navigate({ pathname: route.pathname, search: query.toString(), hash: route.hash }, { replace: true, state: route.state });
    setDrawerUnitId(editorUnitId && allUnits.some((unit) => unit.id === editorUnitId) ? editorUnitId : null);
  };
  const openCommercialEditor = (request: CommercialEditorRequest) => {
    if (!drawerUnit) return;
    const query = new URLSearchParams(listState.query);
    query.set('inventory-editor-owner', editorScope); query.set('inventory-editor-unit', drawerUnit.id);
    query.set('inventory-editor-kind', request.kind); query.set('inventory-editor-draft', request.draftId);
    setDrawerUnitId(null);
    navigate({ pathname: route.pathname, search: query.toString(), hash: route.hash }, { state: route.state });
  };
  if (editorUnitId) {
    const unit = allUnits.find((row) => row.id === editorUnitId);
    return unit && (editorKind === 'offer' || editorKind === 'reservation') && editorDraft
      ? <CommercialPanel unit={unit.raw} isAr={isAr} editor={{ kind: editorKind, draftId: editorDraft }} onCloseEditor={closeCommercialEditor} />
      : <TaskPage title={isAr ? 'مسودة الحجز' : 'Reservation draft'} onClose={closeCommercialEditor}><p role="alert">{isAr ? 'هذه الوحدة أو المسودة غير متاحة في هذا العرض.' : 'This unit or draft is unavailable in this view.'}</p></TaskPage>;
  }
  // The window shows one project (its name is the title): what decides comes first, and a fact no unit has is left out.
  // A building the number's own line already says needs no column (P13.S2.1).
  const buildingColumn = allUnits.some((unit) => unit.building && !unit.titleHasBuilding);
  const arrange = (columns: Array<DataColumn<UnitRow>>) => !windowed ? columns.filter(({ key }) => key !== 'building' || buildingColumn)
    : ['unit', 'price', 'status', 'area', 'type', 'floor'].flatMap((key) => columns.filter((column) => column.key === key))
      .filter(({ key }) => (key !== 'floor' || allUnits.some((unit) => unit.floor)));
  const typeFilter = (
        <InventorySelect className={selectCls(!!type)} value={type} onChange={(e) => setType(e.target.value)} title={isAr ? 'النوع' : 'Type'}>
          <option value="">{isAr ? 'كل الأنواع' : 'All types'}</option>
          {(typeField?.options ?? [])
            .filter((o) => optionCounts.type.has(o.value) || o.value === type)
            .map((o) => <option key={o.id} value={o.value}>{isAr ? o.label_ar : o.label_en} ({optionCounts.type.get(o.value) ?? 0})</option>)}
        </InventorySelect>
  );
  const floorFilter = (
        <InventorySelect className={selectCls(!!floor)} value={floor} onChange={(e) => setFloor(e.target.value)} title={isAr ? 'الطابق' : 'Floor'}>
          <option value="">{isAr ? 'كل الطوابق' : 'All floors'}</option>
          {floorOptions
            .filter((o) => optionCounts.floor.has(o.value) || o.value === floor)
            .map((o) => <option key={o.id} value={o.value}>{isAr ? o.label_ar : o.label_en} ({optionCounts.floor.get(o.value) ?? 0})</option>)}
        </InventorySelect>
  );
  // Price / area range sliders — drag either handle; the two ends are the min and the max, bounded by this project's own
  // unit range.
  const rangeSliders = <>
      {((bedBounds && bedBounds.max > bedBounds.min) || (priceBounds && priceBounds.max > priceBounds.min) || (areaBounds && areaBounds.max > areaBounds.min)) && (
        <div className={windowed ? 'grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4' : 'grid auto-cols-[minmax(180px,1fr)] grid-flow-col gap-4 overflow-x-auto rounded-lg border border-sand/40 bg-cream/20 px-3 py-2.5'}>
          {bedBounds && bedBounds.max > bedBounds.min && (
            <DualRangeSlider
              className="min-w-0 [&>div:first-of-type]:flex-col [&>div:first-of-type]:items-start [&>div:first-of-type]:gap-0.5"
              isAr={isAr}
              label={isAr ? 'غرف النوم' : 'Bedrooms'}
              min={bedBounds.min}
              max={bedBounds.max}
              step={1}
              low={bedMin ? Number(bedMin) : bedBounds.min}
              high={bedMax ? Number(bedMax) : bedBounds.max}
              format={(n) => String(Math.round(n))}
              onChange={(lo, hi) => {
                setBedMin(lo <= bedBounds.min ? '' : String(Math.round(lo)));
                setBedMax(hi >= bedBounds.max ? '' : String(Math.round(hi)));
              }}
            />
          )}
          {priceBounds && priceBounds.max > priceBounds.min && (
            <DualRangeSlider
              className="riyal-label min-w-0 [&>div:first-of-type]:flex-col [&>div:first-of-type]:items-start [&>div:first-of-type]:gap-0.5"
              isAr={isAr}
              label={isAr ? 'السعر (ر.س)' : 'Price (SAR)'}
              min={priceBounds.min}
              max={priceBounds.max}
              step={1000}
              low={priceMin ? Number(priceMin) : priceBounds.min}
              high={priceMax ? Number(priceMax) : priceBounds.max}
              format={(n) => Math.round(n).toLocaleString('en-US')}
              onChange={(lo, hi) => {
                setPriceMin(lo <= priceBounds.min ? '' : String(Math.round(lo)));
                setPriceMax(hi >= priceBounds.max ? '' : String(Math.round(hi)));
              }}
            />
          )}
          {areaBounds && areaBounds.max > areaBounds.min && (
            <DualRangeSlider
              className="min-w-0 [&>div:first-of-type]:flex-col [&>div:first-of-type]:items-start [&>div:first-of-type]:gap-0.5"
              isAr={isAr}
              label={isAr ? 'المساحة (م²)' : 'Area (m²)'}
              min={areaBounds.min}
              max={areaBounds.max}
              step={1}
              low={areaMin ? Number(areaMin) : areaBounds.min}
              high={areaMax ? Number(areaMax) : areaBounds.max}
              format={(n) => Math.round(n).toLocaleString('en-US')}
              onChange={(lo, hi) => {
                setAreaMin(lo <= areaBounds.min ? '' : String(Math.round(lo)));
                setAreaMax(hi >= areaBounds.max ? '' : String(Math.round(hi)));
              }}
            />
          )}
        </div>
      )}
  </>;
  const foldedCount = (type ? 1 : 0) + (floor ? 1 : 0) + (bedMin || bedMax ? 1 : 0) + (priceMin || priceMax ? 1 : 0) + (areaMin || areaMax ? 1 : 0);
  const hasMoreFilters = foldedCount > 0 || optionCounts.type.size > 1 || optionCounts.floor.size > 1
    || [bedBounds, priceBounds, areaBounds].some((bounds) => bounds && bounds.max > bounds.min);
  return (
    <div ref={listRoot} className="space-y-3">
      {windowed ? <>
        {/* A window beside the task: what narrows the list most is one row, the rest is folded (P13.S5.6). */}
        <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-1"><TextField label={isAr ? 'بحث الوحدات' : 'Search units'} type="search" value={search} onChange={setSearch} /></div>
          <SearchPicker label={isAr ? 'الحالة' : 'Status'} noRecent value={status} onChange={setStatus} options={[
            { value: '', label: isAr ? 'كل الحالات' : 'All statuses' }, { value: 'open', label: isAr ? 'متاحة للبيع' : 'Open for sale' },
            ...STATUS_OPTIONS.filter((o) => optionCounts.status.has(o.value) || o.value === status).map((o) => ({ value: o.value, label: `${isAr ? o.label_ar : o.label_en} (${optionCounts.status.get(o.value) ?? 0})` }))]} />
          <SearchPicker label={isAr ? 'الترتيب' : 'Sort'} noRecent value={tableSort ? 'table' : sortKey} onChange={(value) => { if (value !== 'table') setSortKey(value as UnitSortKey); }} options={[
            ...(tableSort ? [{ value: 'table', label: `${tableSort.key === 'price' ? isAr ? 'السعر' : 'Price' : isAr ? 'المساحة' : 'Area'} · ${tableSort.direction === 'ascending' ? isAr ? 'تصاعدي' : 'Ascending' : isAr ? 'تنازلي' : 'Descending'}` }] : []),
            { value: 'cheapest', label: isAr ? 'الأرخص' : 'Cheapest' }, { value: 'largest', label: isAr ? 'الأكبر مساحة' : 'Largest' },
            { value: 'best_per_m2', label: isAr ? 'أفضل سعر متر' : 'Best price/m²' }, { value: 'newest', label: isAr ? 'الأحدث' : 'Newest' }]} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasMoreFilters && <Button variant="secondary" aria-expanded={moreFilters} onClick={() => setMoreFilters((open) => !open)}>
            {isAr ? 'المزيد من التصفية' : 'More filters'}{foldedCount > 0 && <> (<bdi>{foldedCount}</bdi>)</>}
          </Button>}
          {activeFilterCount > 0 && (
          <Button
            type="button"
            onClick={clearFilters} variant="ghost"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-terracotta hover:bg-terracotta/10"
          >
            <X size={13} /> {isAr ? `مسح (${activeFilterCount})` : `Clear (${activeFilterCount})`}
          </Button>
        )}
          {filtered.length > 0 && (!chatPdf || projectView) && (
          <div className="ms-auto">
            {chatPdf ? (
              <Button variant="secondary" className="text-xs py-1!" onClick={() => setPdfOpen(true)}>
                <FileText size={13} className="inline -mt-0.5 me-1" />
                {isAr ? `إرسال رابط الوحدات (${filtered.length})` : `Send units link (${filtered.length})`}
              </Button>
            ) : (
              <Button variant="secondary" className="text-xs py-1!" disabled={downloading} onClick={() => void downloadTable()}>
                {downloading ? <Loader2 size={13} className="inline -mt-0.5 me-1 animate-spin" /> : <Download size={13} className="inline -mt-0.5 me-1" />}
                {isAr ? `تنزيل PDF (${filtered.length})` : `Download PDF (${filtered.length})`}
              </Button>
            )}
          </div>
        )}
        </div>
        {moreFilters && <div className="space-y-3 rounded-lg border border-sand/40 bg-white p-3">
          {(optionCounts.type.size > 1 || type || optionCounts.floor.size > 1 || floor) && <div className="flex flex-wrap gap-3">
            {(optionCounts.type.size > 1 || type) && typeFilter}
            {(optionCounts.floor.size > 1 || floor) && floorFilter}
          </div>}
          {rangeSliders}
        </div>}
        {suitableIds !== undefined && allUnits.length > 0 && <p className="text-xs text-charcoal/70" role="status">{suitableIds === null
        ? isAr ? 'أضف تفضيلات العميل ليظهر ما يناسبه أولاً.' : 'Add the client’s preferences to see what suits them first.'
        : suitable.size ? isAr ? <>تناسب العميل: <bdi>{suitable.size}</bdi> · تظهر أولاً</> : <>Suits the client: <bdi>{suitable.size}</bdi> · shown first</>
          : isAr ? 'لا توجد وحدة متاحة تطابق كل تفضيلات العميل.' : 'No available unit meets all the client’s preferences.'}</p>}
      </> : <>
      {/* Toolbar — search + the filter pills on one wrapping row. */}
      <div className="flex flex-wrap items-center gap-2">
        <TextField label={isAr ? 'بحث الوحدات' : 'Search units'} type="search" value={search} onChange={setSearch} />
        <InventorySelect className={selectCls(!!status)} value={status} onChange={(e) => setStatus(e.target.value)} title={isAr ? 'الحالة' : 'Status'}>
          <option value="">{isAr ? 'كل الحالات' : 'All statuses'}</option>
          <option value="open">{isAr ? 'متاحة للبيع' : 'Open for sale'}</option>
          {STATUS_OPTIONS
            .filter((o) => optionCounts.status.has(o.value) || o.value === status)
            .map((o) => <option key={o.value} value={o.value}>{isAr ? o.label_ar : o.label_en} ({optionCounts.status.get(o.value) ?? 0})</option>)}
        </InventorySelect>
        {typeFilter}
        {floorFilter}
        <InventorySelect className={selectCls(false)} value={tableSort ? "table" : sortKey} onChange={(e) => { if (e.target.value !== "table") setSortKey(e.target.value as UnitSortKey); }} title={isAr ? 'الترتيب' : 'Sort'}>
          {tableSort && <option value="table">{`${tableSort.key === 'price' ? isAr ? 'السعر' : 'Price' : isAr ? 'المساحة' : 'Area'} · ${tableSort.direction === 'ascending' ? isAr ? 'تصاعدي' : 'Ascending' : isAr ? 'تنازلي' : 'Descending'}`}</option>}
          <option value="cheapest">{isAr ? 'الأرخص' : 'Cheapest'}</option>
          <option value="largest">{isAr ? 'الأكبر مساحة' : 'Largest'}</option>
          <option value="best_per_m2">{isAr ? 'أفضل سعر متر' : 'Best price/m²'}</option>
          <option value="newest">{isAr ? 'الأحدث' : 'Newest'}</option>
        </InventorySelect>

        {activeFilterCount > 0 && (
          <Button
            type="button"
            onClick={clearFilters} variant="ghost"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-terracotta hover:bg-terracotta/10"
          >
            <X size={13} /> {isAr ? `مسح (${activeFilterCount})` : `Clear (${activeFilterCount})`}
          </Button>
        )}

        {/* Units table PDF — send to the client (in a chat) or download. The PDF
            reflects the CURRENT filter (`filtered`). */}
        {filtered.length > 0 && (!chatPdf || projectView) && (
          <div className="ms-auto">
            {chatPdf ? (
              <Button variant="secondary" className="text-xs py-1!" onClick={() => setPdfOpen(true)}>
                <FileText size={13} className="inline -mt-0.5 me-1" />
                {isAr ? `إرسال رابط الوحدات (${filtered.length})` : `Send units link (${filtered.length})`}
              </Button>
            ) : (
              <Button variant="secondary" className="text-xs py-1!" disabled={downloading} onClick={() => void downloadTable()}>
                {downloading ? <Loader2 size={13} className="inline -mt-0.5 me-1 animate-spin" /> : <Download size={13} className="inline -mt-0.5 me-1" />}
                {isAr ? `تنزيل PDF (${filtered.length})` : `Download PDF (${filtered.length})`}
              </Button>
            )}
          </div>
        )}
      </div>

      {rangeSliders}
      </>}

      {/* A client is in context: offer to carry a bedrooms / price / size /
          unit-type filter into the client's preferences (never without a yes). */}
      {clientId && (
        <UnitFilterPrefsPrompt
          isAr={isAr}
          clientId={clientId}
          filters={{
            type: (() => {
              const o = type ? (typeField?.options ?? []).find((x) => x.value === type) : undefined;
              return o ? { value: o.value, label_ar: o.label_ar, label_en: o.label_en, color: o.color ?? null } : null;
            })(),
            bedMin, bedMax, priceMin, priceMax, areaMin, areaMax,
          }}
        />
      )}

      {soldNotice && <p className="inventory-sold-notice" role="status">{soldNotice}</p>}
      {/* Selection action bar */}
      {/* Table */}
      {filtered.length === 0 ? (
        <div className="card p-10 text-center text-charcoal/40">
          <p>{isAr ? 'لا توجد وحدات مطابقة.' : 'No matching units.'}</p>
          {activeFilterCount > 0 && allUnits.length > 0 && (
            <Button type="button" variant="ghost" onClick={clearFilters} className="mt-2 text-xs font-bold text-copper standard-link">
              {isAr ? `مسح الفلاتر وعرض ${allUnits.length} وحدة` : `Clear filters — show all ${allUnits.length} units`}
            </Button>
          )}
        </div>
      ) : (
        <DataList rows={filtered.map((unit) => ({ id: unit.id, unit }))} total={filtered.length} limit={listState.limit} autoMore={suitableIds === undefined} onLimitChange={listState.setLimit} sort={tableSort ?? { key: "external-order", direction: "ascending" }} onSortChange={listState.setSort}
          selectDisabledReason={soldLocked ? ({ unit }) => (unit.status?.value === 'sold' ? isAr ? 'مباعة' : 'Sold' : undefined) : undefined}
          selectedKeys={[...selected]} onSelectionChange={(keys) => setSelected(new Set(keys))}
          resetKey={JSON.stringify([search, status, type, floor, bedMin, bedMax, priceMin, priceMax, areaMin, areaMax, sortKey])}
          selectionActions={[...(selectionChoose ? [{ key: 'choose', label: selectionChoose.label, onClick: selectionChoose.onClick }] : []), { key: 'compare', tone: selectionChoose ? 'quiet' : 'secondary', label: isAr ? 'مقارنة' : 'Compare', disabledReason: (rows) => rows.length < 2 ? isAr ? 'اختر وحدتين على الأقل للمقارنة.' : 'Select at least two units to compare.' : undefined, onClick: (rows) => { if (rows.length >= 2) setCompareOpen(true); } }]}
          onOpen={({ unit }) => onOpenUnit ? onOpenUnit(unit) : setDrawerUnitId(unit.id)} columns={arrange([
            { key: 'unit', label: isAr ? 'رقم الوحدة' : 'Unit number', kind: 'text', primary: true, phone: 'title', value: ({ unit }) => unit.title,
              // The number alone under its heading with the building under it, the whole name on a phone's card (unitCard.css).
              // The tag stands beside it, so it is seen without scrolling the table sideways. The window has no building column:
              // it would not fit a tablet.
              render: ({ unit }) => (
                <span className="inventory-unit-name"><span><bdi className="inventory-unit-name__number">{unit.listNumber.number}</bdi><bdi className="inventory-unit-name__title">{unit.title}</bdi>
                  {suitable.has(unit.id) && <StatusChip tone="success">{isAr ? 'تناسب العميل' : 'Suits the client'}</StatusChip>}</span>
                  {unit.listNumber.line && <small className="inventory-unit-name__number"><bdi>{unit.listNumber.line}</bdi></small>}{unit.developerLine && <small className="inventory-unit-name__title"><bdi>{unit.developerLine}</bdi></small>}</span>
              ) },
            { key: 'project', label: isAr ? 'المشروع' : 'Project', kind: 'text', phone: 'fact', value: ({ unit }) => projectViews.get(unit.projectId ?? '')?.name ?? '—' },
            { key: 'building', label: isAr ? 'المبنى' : 'Building', kind: 'text', value: ({ unit }) => unit.building ?? '—' },
            { key: 'type', label: isAr ? 'النوع' : 'Type', kind: 'text', phone: 'fact', value: ({ unit }) => unit.type ? isAr ? unit.type.label_ar : unit.type.label_en : '—' },
            { key: 'area', label: isAr ? 'المساحة' : 'Area', kind: 'number', phone: 'fact', value: ({ unit }) => unit.area, render: ({ unit }) => unit.area === null ? '—' : `${number(unit.area)} ${isAr ? 'م²' : 'm²'}` },
            { key: 'floor', label: isAr ? 'الطابق' : 'Floor', kind: 'text', value: ({ unit }) => unit.floor ? isAr ? unit.floor.label_ar : unit.floor.label_en : '—' },
            { key: 'price', label: isAr ? 'سعر القائمة' : 'List price', kind: 'money', phone: 'number', value: ({ unit }) => unit.totalPrice },
            { key: 'status', label: clientId ? isAr ? 'الحالة وخيارات العميل' : 'Status and client options' : isAr ? 'الحالة' : 'Status', kind: 'status', phone: 'chip', value: ({ unit }) => ({ label: unit.status ? isAr ? unit.status.label_ar : unit.status.label_en : '—' }),
              render: ({ unit }) => <span className="inventory-control-actions">{unit.status && <StatusChip tone={unit.status.value === 'sold' ? 'quiet' : 'sand'}>{isAr ? unit.status.label_ar : unit.status.label_en}</StatusChip>}{clientId && savedUnitStatus.get(unit.id) && <StatusChip tone={savedUnitStatus.get(unit.id) === 'eliminated' ? 'quiet' : 'success'}>{savedUnitStatus.get(unit.id) === 'eliminated' ? isAr ? 'مستبعدة' : 'Eliminated' : isAr ? 'ضمن الخيارات' : 'In options'}</StatusChip>}</span> },
          ])} rowActions={({ unit }) => !clientId || (!optionsPending && savedUnitStatus.get(unit.id)) ? [] : [{ key: 'save', label: isAr ? 'حفظ الوحدة ضمن خيارات العميل' : 'Save unit to client options', text: isAr ? 'حفظ' : 'Save', icon: <ListPlus size={20} />, busy: savingUnitId === unit.id || optionsPending,
            disabledReason: optionsPending ? isAr ? 'جارٍ تحميل خيارات العميل.' : 'Loading client options.' : undefined, onClick: () => { void handleSaveUnit(unit); } }]} />
      )}
      {/* The list's own total says it; here the line shows only while a filter narrows the units. */}
      {(!windowed || filtered.length < allUnits.length) && <div className="text-xs text-charcoal/40">{isAr ? `${filtered.length} من ${allUnits.length} وحدة` : `${filtered.length} of ${allUnits.length} units`}</div>}

      <UnitDrawer
        onCommercialEdit={openCommercialEditor}
        unit={drawerUnit}
        projectName={drawerUnit ? projectViews.get(drawerUnit.projectId ?? '')?.name : projectName}
        isAr={isAr}
        project={drawerUnit ? projectViews.get(drawerUnit.projectId ?? '') ?? projectView : projectView}
        chatPdf={chatPdf}
        onSaveToClient={clientId && drawerUnit ? () => void handleSaveUnit(drawerUnit) : undefined}
        saveOptionState={
          !clientId || !drawerUnit
            ? undefined
            : savingUnitId === drawerUnit.id || optionsPending
              ? 'saving'
              : savedUnitStatus.get(drawerUnit.id) === 'eliminated'
                ? 'eliminated'
                : savedUnitStatus.get(drawerUnit.id)
                  ? 'saved'
                  : 'idle'
        }
        onEdit={canEditUnits && drawerUnit && unitsModel?.id ? () => { setEditUnitId(drawerUnit.id); setDrawerUnitId(null); } : undefined}
        onClose={() => {
          const id = drawerUnitId; setDrawerUnitId(null);
          requestAnimationFrame(() => requestAnimationFrame(() => {
            const opener = [...(listRoot.current?.querySelectorAll<HTMLElement>('[data-row-key]') ?? [])].find((node) => node.dataset.rowKey === id);
            opener?.focus({ preventScroll: true });
          }));
        }}
      />
      {editUnitId && unitsModel?.id && (
        <RecordFormModal modelId={unitsModel?.id} recordId={editUnitId} onClose={() => { setDrawerUnitId(editUnitId); setEditUnitId(null); }} />
      )}
      <UnitCompareModal open={compareOpen} onClose={() => {
        setCompareOpen(false); requestAnimationFrame(() => requestAnimationFrame(() => listRoot.current?.querySelector<HTMLElement>('[data-selection-action="compare"]')?.focus({ preventScroll: true })));
      }} units={selectedUnits} projectName={projectName} isAr={isAr} />

      {/* Send/Download the units table PDF (chat context). Mounted only while
          open so its cached-blob state resets per open. */}
      {pdfOpen && chatPdf && projectView && (
        <SendUnitsPdfModal
          open
          onClose={() => setPdfOpen(false)}
          chatWid={chatPdf.chatWid}
          clientName={chatPdf.clientName}
          clientPhone={chatPdf.clientPhone}
          titleFor={(a) => (a ? `وحدات ${projectViewByLang(true)?.name ?? ''}`.trim() : `${projectViewByLang(false)?.name ?? 'Project'} units`)}
          subtitleFor={(a) => (a ? `${filtered.length} وحدة` : `${filtered.length} units`)}
          filenameFor={() => unitsPdfFilename(projectView)}
          captionFor={(a) => (a ? `قائمة وحدات ${projectViewByLang(true)?.name ?? ''}`.trim() : `${projectViewByLang(false)?.name ?? 'Project'} — units list`)}
          buildFor={(a) => buildUnitsTablePdf({ project: projectViewByLang(a) ?? projectView, units: unitsByLang(a), isAr: a })}
          trackedLink={projectId ? { projectId } : null}
          unitFilter={sendFilter}
        />
      )}
    </div>
  );
}
