import { MARKET_LISTINGS_ARCHIVED } from '@/lib/featureFlags';
import { buildGeoNameMap } from '@/lib/geo/geoNameMap';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, AlertTriangle, Bookmark, XCircle, SlidersHorizontal, Search, Save, ChevronDown, ChevronUp, RefreshCw, CheckSquare, Maximize2, Columns2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { number as formatNumber } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { FuNotice } from '../standard';
import '../followups.css';
import type { AppModel, AppRecord, ModelField } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { useModelsPending } from '@/lib/bootReadiness';
import DynamicField from '@/pages/Records/components/DynamicField';
import { buildAssistantContext } from '@/lib/followups/assistantContext';
import { draftToMatchRequirements, type MatchRequirementsInput } from '@/lib/matching/requirements';
import {
  fetchProjectFinder, totalFinderMatches, FINDER_GROUP_KEYS, FinderRequestError,
  type FinderResponse, type FinderMatch,
} from '@/lib/matching/projectFinder';
import {
  saveClientOption, eliminateOption, reactivateOption, bulkSaveOptions, updateOptionStatus,
  finderSourceToOptionType, findClientOption, CLIENT_OPTION_STATUS_META,
  type ClientOptionStatus, type SaveOptionInput, type OptionSaveConflict,
} from '@/lib/matching/clientOptions';
import { saveConflictText } from '@/lib/parties/errors';
import {
  refineGroups, totalInGroups, buildFinderTabs, DISPLAY_TAB_KEYS, DISPLAY_TAB_LABELS,
  REFINE_DEFAULT, FETCH_FLOOR,
  type SortKey, type Refine, type DisplayTabKey,
} from '@/lib/matching/finderRefine';
import { summarizeConstraintDrops } from '@/lib/matching/constraints';
import { setFinderHandoff } from '@/lib/matching/finderHandoff';
import { preferencesDirty, saveClientPreferences } from '@/lib/clients/preferences';
import { saveFinderStash, loadFinderStash, clearFinderStash, type FinderStash } from '@/lib/matching/finderStash';
import { setFormUnsaved } from '@/lib/staleBuild';
import { startFreezeDetector, markActivity } from '@/lib/perf/freezeDetector';
import { chatPdfFromClient } from '@/lib/projects/sendPdfToChat';
import FinderCard from './FinderCard';
import { followupPreviewApis } from '../lib/previewApis';
import FinderRefinementBar, { type FinderViewMode } from './FinderRefinementBar';
import FinderMapView from './FinderMapView';
import { collectClientAreaItems } from '@/lib/geo/clientArea';
import ProjectWhatsAppFlow from './ProjectWhatsAppFlow';
import ListingWhatsAppFlow from '@/components/matching/ListingWhatsAppFlow';
import LeaveWithoutSavingModal from '@/components/matching/LeaveWithoutSavingModal';

/** List / map results-view toggle (P4.1 choice buttons). Lives in the ALWAYS-VISIBLE strip at the TOP of the
 *  results (operator, 2026-10-05: "they should be at the top"), never hidden by the collapse. */
function ViewToggle({ viewMode, onViewMode, isAr }: { viewMode: FinderViewMode; onViewMode: (m: FinderViewMode) => void; isAr: boolean }) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  return (
    <ChoiceButtons
      label={L('طريقة عرض النتائج', 'How to show the results')}
      options={[{ value: 'list', label: L('قائمة', 'List') }, { value: 'map', label: L('خريطة', 'Map') }]}
      value={viewMode}
      onChange={(value) => onViewMode(value as FinderViewMode)}
    />
  );
}

/**
 * The "Suggested Projects" finder rendered as a FULL PAGE (was a cramped modal).
 * Reached at /model/followups/:id/projects — stays connected to the follow-up via
 * its id (audit log + saves into THAT client's options) and matches against the
 * preference draft handed off from the workspace (unsaved edits included).
 *
 * In addition to the client-side refinement toolbar (slider / sort / hard
 * filters), the rep can EDIT the client's preferences here (location, unit type,
 * budget, area, bedrooms, amenities) and press "Search" to RE-RUN the server-side
 * deterministic match — a genuinely more-detailed search. The edits also carry
 * back to the workspace (hand-off).
 *
 * SAVING the preferences and SEARCHING are two separate actions (2026-08-18).
 * "Save preferences only" persists them onto the client record and stays put —
 * the WhatsApp Client-Options popup embeds this view, so a rep noting down what
 * a client just said must not have to run a whole projects + market search to
 * record it. "Search" keeps saving first (the server geo-gate compiles from the
 * SAVED client, so an unsaved district rule wouldn't affect the results) and
 * then runs the match. Both go through the shared `saveClientPreferences`.
 *
 * A prominent "Done" button (onDone) returns the rep to the follow-up record.
 */

/**
 * A snapshot of the finder's in-memory working session — the edited preferences,
 * the results they produced, and the view state around them. A host that mounts
 * this component in two interchangeable shells (the WhatsApp Client-Options
 * modal: a docked side panel AND a full-screen modal are two DIFFERENT instances)
 * passes a shared `sessionRef`; the finder restores from it on mount and mirrors
 * into it on every change, so Split↔Full-screen no longer bins the rep's typed
 * preferences and search results (user report 2026-09-05). `clientId` guards the
 * restore so switching the viewed client never rehydrates the wrong session.
 */
export interface FinderSession {
  clientId: string | null;
  editDraft: Record<string, unknown>;
  searchedDraft: Record<string, unknown>;
  lastDraft: Record<string, unknown>;
  resp: FinderResponse | null;
  loading: boolean;
  hasSearched: boolean;
  showEdit: boolean;
  showPrefs: boolean;
  showControls: boolean;
  viewMode: FinderViewMode;
  activeTab: DisplayTabKey;
  scoreThreshold: number;
  sortKey: SortKey;
  refine: Refine;
  showRefine: boolean;
  visibleCount: number;
  selected: string[];
  savedAny: boolean;
}

interface Props {
  isAr: boolean;
  clientsModel: AppModel | null;
  clientRec: AppRecord | null;
  prefDraft: Record<string, unknown>;
  followupDraft: Record<string, unknown>;
  followupId: string | null;
  projectName?: string | null;
  clientName?: string | null;
  /** Start with the preferences-chips area collapsed — popup hosts (e.g. the
   *  WhatsApp Client-Options modal) set this so the results get the height.
   *  The rep can always expand/collapse it with the toggle. */
  defaultPrefsCollapsed?: boolean;
  /** Open with the EDIT-PREFERENCES panel and DON'T auto-run the first search
   *  (user request 2026-07-19: "inside the chat I should be able to edit the
   *  preferences BEFORE the search starts"). The rep reviews/adjusts, then
   *  presses Search. Hosts that want the old fire-immediately behavior (the
   *  follow-up workspace, the standalone page) simply omit this. */
  editPrefsFirst?: boolean;
  onDone: () => void;
  /** Open a result's SOURCE (project / market listing) as an in-place overlay
   *  the host can back out of, instead of the default new-tab `window.open`.
   *  In-chat hosts pass this so "Details" returns to THIS finder, not the
   *  All Projects list. Absent = the old new-tab behaviour (standalone page /
   *  follow-up workspace). */
  onOpenSource?: (sourceType: 'project' | 'market_listing', sourceId: string) => void;
  /** When set, a header button lets the rep switch the HOST surface between the
   *  docked split panel and the full-screen modal — so the Split/Full-screen
   *  choice is available here too, not only on the options list before entering
   *  the finder (user request 2026-08-31). Passed only by the in-chat Client
   *  Options host on a wide screen; the standalone page / workspace omit it. */
  onToggleLayout?: () => void;
  /** Whether the host is CURRENTLY docked — picks the button's icon/label
   *  (docked → "Full screen", modal → "Split"). */
  layoutDocked?: boolean;
  /** Shared holder for the finder's working session. When present, the finder
   *  restores its edited preferences + results + view state from it on mount and
   *  keeps it current on every change — so a host that swaps this component
   *  between two shells (docked panel ↔ full-screen modal) doesn't lose the
   *  rep's unsaved preferences across the switch. Omit for hosts with a single
   *  stable mount (the standalone page, the follow-up workspace). */
  sessionRef?: { current: FinderSession | null };
  /** The client's preferences were edited OUTSIDE this finder (the floating
   *  preferences pop-up, or a units-window filter applied to the client) — a new
   *  `key` per change. `autoSearch` re-runs the search with them at once (the
   *  pop-up just closed); otherwise a «search again» bar is offered, so results
   *  never reload under an open units window. */
  livePrefs?: { draft: Record<string, unknown>; key: number; autoSearch: boolean } | null;
  /** The follow-up's own finder page (operator, 2026-10-05): OUR projects only in
   *  one list (no tabs, no refine toolbar), no «Edit preferences» (the floating
   *  preferences circle does that), no «Select all» / «Save options» — ticking a
   *  card's box marks it PRESENTED and saves it at once, then a result menu
   *  (main focus / interested / not interested) appears on the card. */
  followupMode?: boolean;
  /** «Back» — returns to the follow-up's Qualify step (followupMode). */
  onBack?: () => void;
}

/** The fields whose change makes the current results stale. */
/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES). */
const CLIENT_OPTIONS_MODELS = ['client_property_options'];

const LIVE_PREF_KEYS = ['location', 'location_items', 'preferred_unit_type', 'preferred_bedrooms', 'budget', 'purchase_objective', 'preferred_readiness', 'preferred_area', 'preferred_amenities', 'preference_constraints'];
const livePrefsKey = (d: Record<string, unknown>) => JSON.stringify(LIVE_PREF_KEYS.map((k) => d[k] ?? null));

const MISSING_LABELS: Record<string, { ar: string; en: string }> = {
  budget: { ar: 'الميزانية', en: 'Budget' },
  location: { ar: 'الحي / المدينة', en: 'District / City' },
  unit_type: { ar: 'نوع العقار', en: 'Unit type' },
  bedrooms: { ar: 'عدد الغرف', en: 'Bedrooms' },
};

// Client preference fields the rep can edit here to refine the search, in order.
// Only those present on the live clients model are rendered.
const EDIT_SLUGS = ['location', 'preferred_districts', 'preferred_unit_type', 'preferred_max_unit_age', 'budget', 'preferred_area', 'preferred_bedrooms', 'preferred_amenities'] as const;

const PAGE = 24;

export default function SuggestedProjectsView({
  isAr, clientsModel, clientRec, prefDraft, followupDraft, followupId, projectName, clientName,
  defaultPrefsCollapsed, editPrefsFirst, onDone, onOpenSource, onToggleLayout, layoutDocked, sessionRef, livePrefs,
  followupMode = false, onBack,
}: Props) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  // Results are said in a message pinned at the top of the results, where the person works (wave 2 rule 6), not a
  // toast: same calls as before, the tone decides how it looks.
  // A card's own action is said inside that card (in view where the person tapped); the rest at the top.
  const [notice, setNotice] = useState<{ text: string; tone: 'plain' | 'success' | 'danger'; id: number; projectId: string | null } | null>(null);
  const noticeId = useRef(0);
  const noticeFor = useRef<string | null>(null);
  const addToast = (text: string, tone: string = 'info') => {
    noticeId.current += 1;
    setNotice({ text, tone: tone === 'error' ? 'danger' : tone === 'success' ? 'success' : 'plain', id: noticeId.current, projectId: noticeFor.current });
    noticeFor.current = null;
  };
  useEffect(() => {
    if (!notice || notice.tone === 'danger') return;
    const timer = window.setTimeout(() => setNotice((current) => (current?.id === notice.id ? null : current)), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const saveRecord = useAppStore((s) => s.saveRecord);

  // A persisted session left by a previous mount in the SAME shell-switch (e.g.
  // Split↔Full-screen) — restored only when it belongs to the client on screen,
  // so switching clients never rehydrates the wrong session. Captured once at
  // mount; every state below seeds from it when present.
  const restored =
    sessionRef?.current && sessionRef.current.clientId === (clientRec?.id ?? null)
      ? sessionRef.current
      : null;

  // A client is attached → each card's units popup can SEND the units-table +
  // single-unit PDFs to the client (derived conversation), not just download.
  const chatPdf = useMemo(() => chatPdfFromClient(clientRec), [clientRec]);

  const [resp, setResp] = useState<FinderResponse | null>(restored?.resp ?? null);
  // Starts true because the search normally fires on mount — but NOT when the
  // host defers it (editPrefsFirst), or the spinner would hang forever in place
  // of the start screen (caught in the live smoke-test 2026-07-19). A restored
  // session keeps its own loading flag (a search in flight at the swap resumes).
  const [loading, setLoading] = useState(restored ? restored.loading : !editPrefsFirst);
  const [error, setError] = useState<{ message: string; timeout: boolean } | null>(null);
  const [activeTab, setActiveTab] = useState<DisplayTabKey>(restored?.activeTab ?? 'exact_district_matches');
  const [viewMode, setViewMode] = useState<FinderViewMode>(restored?.viewMode ?? 'list');
  // "Show on map" from a card: switch to the map and open/center that pin. The
  // nonce lets the same project be re-focused (e.g. clicked twice).
  const [mapFocus, setMapFocus] = useState<{ id: string; nonce: number } | null>(null);
  const mapFocusNonce = useRef(0);
  const [visibleCount, setVisibleCount] = useState(restored?.visibleCount ?? PAGE);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(restored?.selected ?? []));
  const [saveStates, setSaveStates] = useState<Record<string, 'idle' | 'saving' | 'saved'>>({});
  const [bulkSaving, setBulkSaving] = useState(false);
  const [eliminateTarget, setEliminateTarget] = useState<FinderMatch | null>(null);
  const [eliminateNotes, setEliminateNotes] = useState('');
  const [eliminating, setEliminating] = useState(false);
  // "Send to client" from a card — the WhatsApp flow modal for this match.
  const [sendTarget, setSendTarget] = useState<FinderMatch | null>(null);
  // Whether at least ONE option was saved for the client during THIS visit —
  // leaving (Done / Esc / unload) without it triggers a confirmation.
  const [savedAny, setSavedAny] = useState(restored?.savedAny ?? false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // Results-refinement (shared with the standalone Project Finder page).
  const [scoreThreshold, setScoreThreshold] = useState<number>(restored?.scoreThreshold ?? FETCH_FLOOR);
  const [sortKey, setSortKey] = useState<SortKey>(restored?.sortKey ?? 'score');
  const [showRefine, setShowRefine] = useState(restored?.showRefine ?? false);
  const [refine, setRefine] = useState<Refine>(restored?.refine ?? REFINE_DEFAULT);

  // Editable preference draft + the draft the CURRENT results were searched with.
  const [editDraft, setEditDraft] = useState<Record<string, unknown>>(() => ({ ...(restored?.editDraft ?? prefDraft) }));
  const [searchedDraft, setSearchedDraft] = useState<Record<string, unknown>>(() => ({ ...(restored?.searchedDraft ?? prefDraft) }));
  const [showEdit, setShowEdit] = useState(restored ? restored.showEdit : !!editPrefsFirst);
  // False until a search has actually been run — drives the "review your
  // preferences, then search" start screen when editPrefsFirst defers it.
  const [hasSearched, setHasSearched] = useState(restored ? restored.hasSearched : !editPrefsFirst);
  const [savingPrefs, setSavingPrefs] = useState(false);
  // Version this surface loaded the client with (optimistic concurrency). Pinned
  // in a ref and bumped after each successful save so a second save in the same
  // session can't self-conflict; re-pinned when the viewed client changes.
  const prefVersionRef = useRef<{ id: string; version: number | null } | null>(null);
  if (clientRec && prefVersionRef.current?.id !== clientRec.id) {
    prefVersionRef.current = { id: clientRec.id, version: clientRec.version ?? null };
  }
  // The preferences-chips area (QA: collapsible so popup results get the height).
  const [showPrefs, setShowPrefs] = useState(restored ? restored.showPrefs : !defaultPrefsCollapsed);
  // The refinement toolbar + group tabs — collapsible so the results/map get the
  // full height when the rep just wants to browse.
  const [showControls, setShowControls] = useState(restored ? restored.showControls : true);

  // Cross-reference the client's already-saved options so each card shows its status.
  // The client's saved options land a moment after the first paint
  // (lazyModels.PAINT_DEFERRED_MODEL_NAMES): until then every card's option
  // actions show as busy instead of offering "add" for an option that exists.
  const optionsPending = useModelsPending(CLIENT_OPTIONS_MODELS);
  const clientOptionsModelId = useMemo(
    () => models.find((m) => m.name === 'client_property_options')?.id ?? null,
    [models],
  );
  const existingByKey = useMemo(() => {
    const map: Record<string, ClientOptionStatus> = {};
    if (!clientOptionsModelId || !clientRec?.id) return map;
    for (const r of records[clientOptionsModelId] ?? []) {
      if (r.data.client_id !== clientRec.id) continue;
      map[`${r.data.source_type}:${r.data.source_id}`] = r.data.status as ClientOptionStatus;
    }
    return map;
  }, [records, clientOptionsModelId, clientRec]);
  const existingStatusFor = (item: FinderMatch): ClientOptionStatus | null =>
    existingByKey[`${finderSourceToOptionType(item.source)}:${item.project_id}`] ?? null;

  // ISSUE #8 — id → LOCALIZED name (was a single Arabic string, which leaked
  // into English assistant prefaces). The MATCHER still wants Arabic: it fuzzy-
  // matches against Arabic project text, so resolveLookupName returns `.ar`.
  const geoNames = useMemo(() => buildGeoNameMap(models, records), [models, records]);
  const resolveLookupName = useMemo(
    () => (id: string, _target: 'districts' | 'cities'): string | null => geoNames[id]?.ar ?? null,
    [geoNames],
  );

  // Preference chips reflect the LAST SEARCHED draft (so they match the results).
  const ctx = useMemo(
    () => buildAssistantContext({ clientsModel, prefDraft: searchedDraft, savedClientData: clientRec?.data ?? null, followupDraft, projectName, geoNames, isAr }),
    [clientsModel, searchedDraft, clientRec, followupDraft, projectName, geoNames, isAr],
  );

  // The editable preference fields present on the live clients model.
  const editFields = useMemo<ModelField[]>(() => {
    if (!clientsModel) return [];
    const bySlug = new Map<string, ModelField>();
    for (const sec of clientsModel.schema.sections) for (const f of sec.fields) bySlug.set(f.name, f);
    return EDIT_SLUGS.map((slug) => bySlug.get(slug)).filter((f): f is ModelField => !!f);
  }, [clientsModel]);

  // Build the server-side requirements from a preference draft. Bedrooms (range →
  // AT-LEAST minimum) and the per-field strictness bands (`preference_constraints`)
  // are both mapped inside draftToMatchRequirements now, so the finder and the live
  // inventory meter share one builder — nothing extra to wire here.
  // The client's selected area AS SEARCHED — highlighted under the map pins so the
  // rep sees which results fall inside it (draft rules win over the saved record,
  // exactly as the search itself compiled them). Declared AFTER resolveLookupName.
  const searchedAreaItems = useMemo(
    () => collectClientAreaItems({
      draft: searchedDraft,
      savedClientData: (clientRec?.data as Record<string, unknown> | undefined) ?? null,
      resolveDistrictName: (id) => resolveLookupName(id, 'districts'),
    }),
    [searchedDraft, clientRec?.data, resolveLookupName],
  );

  function buildReqs(d: Record<string, unknown>): MatchRequirementsInput {
    return draftToMatchRequirements({ clientsModel, prefDraft: d, savedClientData: clientRec?.data ?? null, resolveLookupName });
  }

  // The requirements the current results were searched with — fed to each card so
  // it can rank the project's units against the same criteria (suggested units).
  const searchedRequirements = useMemo(
    () => buildReqs(searchedDraft),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchedDraft, clientRec?.data, resolveLookupName, clientsModel],
  );

  const refinedGroups = useMemo(
    () => refineGroups(resp?.groups, scoreThreshold, refine, sortKey),
    [resp, scoreThreshold, refine, sortKey],
  );

  const controllerRef = useRef<AbortController | null>(null);
  // The draft of the LAST ATTEMPTED search — retry after a timeout re-sends it
  // verbatim (searchedDraft only updates on success, so it can't serve here).
  const lastDraftRef = useRef<Record<string, unknown>>(restored?.lastDraft ?? prefDraft);
  // The page's autosave may have saved the client since we loaded it — adopt a
  // newer version so this surface's own Save doesn't self-conflict.
  useEffect(() => {
    const v = clientRec?.version ?? null;
    if (clientRec && v !== null && prefVersionRef.current?.id === clientRec.id && (prefVersionRef.current.version ?? -1) < v) {
      prefVersionRef.current = { id: clientRec.id, version: v };
    }
  }, [clientRec, clientRec?.version]);

  // Preferences edited outside the finder (pop-up / units filter).
  const [pendingLive, setPendingLive] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!livePrefs) return;
    if (livePrefsKey(livePrefs.draft) === livePrefsKey(searchedDraft)) { setPendingLive(null); return; }
    setEditDraft({ ...livePrefs.draft });
    if (livePrefs.autoSearch) { setPendingLive(null); runSearch({ ...livePrefs.draft }); }
    else setPendingLive({ ...livePrefs.draft });
    // runSearch / searchedDraft are read at the moment of the change on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePrefs?.key]);

  // Re-run the deterministic match for a preference draft and reset the view.
  function runSearch(d: Record<string, unknown>) {
    markActivity('finder: search request');
    lastDraftRef.current = d;
    // Abort any in-flight search: a rep who edits mid-search gets the NEW one
    // (the aborted request's .catch ignores AbortError).
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setHasSearched(true);
    setLoading(true);
    setError(null);
    setScoreThreshold(FETCH_FLOOR);
    setRefine(REFINE_DEFAULT);
    (followupPreviewApis.finder ?? fetchProjectFinder)(
      {
        requirements: buildReqs(d),
        clientId: clientRec?.id ?? null,
        followupId,
        perGroup: 0,
        minScore: FETCH_FLOOR,
        // Market listings ride the archived module (2026-09-14) — the follow-up
        // search runs on our catalog only while the flag is on.
        sources: MARKET_LISTINGS_ARCHIVED ? ['our_projects', 'all_projects'] : ['our_projects', 'all_projects', 'market_listings'],
        locale: isAr ? 'ar' : 'en',
        // Compile the geo gate from the DRAFT rules the rep is looking at (so an
        // unsaved "south of the road" filters immediately), not the saved record.
        locationItems: Array.isArray(d.location_items) ? (d.location_items as unknown[]) : undefined,
      },
      controller.signal,
    )
      .then((r) => {
        if (controller.signal.aborted) return;
        markActivity('finder: rendering results');
        setResp(r);
        setSearchedDraft({ ...d });
        setActiveTab('exact_district_matches'); // auto-switch effect hops if empty
        const all = FINDER_GROUP_KEYS.flatMap((k) => r.groups[k] ?? []);
        setSelected(new Set(all.filter((i) => i.score === 100).map((i) => i.project_id)));
        // Carry the searched draft back to the workspace (so returning shows the edits).
        if (followupId) setFinderHandoff({ followupId, prefDraft: { ...d }, followupDraft, projectName: projectName ?? null });
      })
      .catch((e) => {
        if (e?.name === 'AbortError') return;
        setError({
          message: e instanceof Error ? e.message : String(e),
          timeout: e instanceof FinderRequestError && e.timeout,
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }

  // Initial fetch on mount — SKIPPED when the host wants the rep to review the
  // preferences first (editPrefsFirst); the panel is open and the results area
  // shows the start screen until Search is pressed.
  useEffect(() => {
    startFreezeDetector();
    if (restored) {
      // Re-mounted from a persisted session (a Split↔Full-screen swap). The
      // edited preferences, results and view state were already restored above;
      // only resume a search that was actually in flight when the shell swapped.
      if (restored.loading) {
        markActivity('finder: resume search after layout switch');
        runSearch(restored.lastDraft);
      }
    } else if (!editPrefsFirst) {
      markActivity('finder: initial load');
      runSearch(prefDraft);
    }
    return () => controllerRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror the working session into the shared holder on every change, so a host
  // that swaps this component between shells (docked panel ↔ full-screen modal)
  // can restore it on the next mount. No-op when no `sessionRef` is passed.
  useEffect(() => {
    if (!sessionRef) return;
    sessionRef.current = {
      clientId: clientRec?.id ?? null,
      editDraft, searchedDraft, lastDraft: lastDraftRef.current,
      resp, loading, hasSearched, showEdit, showPrefs, showControls,
      viewMode, activeTab, scoreThreshold, sortKey, refine, showRefine,
      visibleCount, selected: Array.from(selected), savedAny,
    };
  });

  // ── Refresh safety net for the UNSAVED selection ─────────────────────────
  // A finder session is in-memory only, so a forced stale-build reload (or an
  // accidental F5) used to bin the whole selection — 95 ticked cards gone
  // (live report 2026-07-19). Two layers:
  //   1. register the selection as unsaved WORK so the update banner turns into
  //      the amber "save before the reload" warning and beforeunload prompts;
  //   2. stash the ready-to-save payloads so even a hard reload can restore
  //      them with one click on the next open.
  const selectedPayloads = useMemo(() => {
    if (selected.size === 0) return [];
    const all = FINDER_GROUP_KEYS.flatMap((k) => resp?.groups[k] ?? []);
    return all.filter((i) => selected.has(i.project_id)).map(matchToInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, resp]);

  useEffect(() => {
    const key = `finder:${clientRec?.id ?? 'none'}`;
    setFormUnsaved(key, selectedPayloads.length > 0);
    return () => setFormUnsaved(key, false);
  }, [selectedPayloads.length, clientRec?.id]);

  useEffect(() => {
    if (!clientRec?.id) return;
    // Debounced: ticking through cards shouldn't hit appLocalStorage per click.
    const t = setTimeout(() => saveFinderStash(clientRec.id, selectedPayloads), 400);
    return () => clearTimeout(t);
  }, [selectedPayloads, clientRec?.id]);

  // A stash left by a previous session (reload/crash) — offered for restore.
  const [stash, setStash] = useState<FinderStash | null>(() =>
    clientRec?.id ? loadFinderStash(clientRec.id) : null);
  const [restoring, setRestoring] = useState(false);

  async function restoreStash() {
    if (!stash || !clientRec?.id || restoring) return;
    setRestoring(true);
    const summary = await bulkSaveOptions(clientRec.id, stash.items, 'project_finder');
    setRestoring(false);
    const saved = summary.created + summary.updated;
    if (saved > 0) setSavedAny(true);
    clearFinderStash(clientRec.id);
    setStash(null);
    const parts: string[] = [];
    if (saved > 0) parts.push(L(`حُفظ ${saved}`, `${saved} saved`));
    if (summary.skippedEliminated > 0) parts.push(L(`${summary.skippedEliminated} مستبعد (تجاهل)`, `${summary.skippedEliminated} eliminated (skipped)`));
    if (summary.failed > 0) parts.push(L(`${summary.failed} فشل`, `${summary.failed} failed`));
    addToast(parts.join(' · ') || L('لا تغييرات', 'No changes'), summary.failed > 0 ? 'error' : 'success');
  }

  function discardStash() {
    if (clientRec?.id) clearFinderStash(clientRec.id);
    setStash(null);
  }

  // Leaving without saving a single option for the client needs a confirmation
  // (only once results were actually shown — an empty/failed search isn't a choice).
  // followupMode: options are saved the moment they're ticked as presented — a
  // project already presented (this visit or before) means the rep did choose.
  const anyPresented = followupMode && Object.values(resp?.groups ?? {}).flat().filter((i) => i.source === 'our_projects').some((i) => {
    const st = existingStatusFor(i);
    return !!st && ['presented', 'main_focus', 'interested', 'not_interested', 'reserved', 'closed'].includes(st);
  });
  const mustConfirmLeave = !!clientRec && !savedAny && !anyPresented && totalFinderMatches(resp) > 0;
  function requestDone() {
    if (mustConfirmLeave) setConfirmLeave(true);
    else onDone();
  }

  // Esc returns to the follow-up (via the no-options-saved guard).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmLeave) { setConfirmLeave(false); return; }
      requestDone();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onDone, confirmLeave, mustConfirmLeave]);

  // Tab close / reload with unsaved options → the browser's native leave prompt.
  useEffect(() => {
    if (!mustConfirmLeave) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [mustConfirmLeave]);

  function onOpenDetails(item: FinderMatch) {
    // In-chat host: open the source as an overlay it can back out of (returns to
    // THIS finder). Standalone / follow-up workspace: the old new-tab.
    if (onOpenSource) {
      onOpenSource(item.source === 'market_listings' ? 'market_listing' : 'project', item.project_id);
      return;
    }
    const model = item.source === 'market_listings' ? 'market_listings' : 'all_projects';
    window.open(`/model/${model}/${item.project_id}`, '_blank', 'noopener');
  }
  const noClient = () =>
    addToast(L('لا يوجد عميل مرتبط بهذه المتابعة.', 'No client linked to this follow-up.'), 'error');

  // Send THIS card's project/listing to the connected client — the prepared
  // message if one exists, else the creation flow (all inside stacked popups).
  function onSendToClient(item: FinderMatch) {
    if (!clientRec?.id) return noClient();
    setSendTarget(item);
  }

  function matchToInput(item: FinderMatch): Omit<SaveOptionInput, 'clientId'> {
    return {
      sourceType: finderSourceToOptionType(item.source),
      sourceId: item.project_id,
      sourceName: item.project_name,
      matchScore: item.score,
      matchRunId: resp?.metadata.generated_at ?? null,
      facts: item.facts,
      status: 'suitable',
    };
  }

  // followupMode: the box = «presented». Ticking saves the option as presented;
  // unticking takes it back to a plain saved option (suitable) — never deleted.
  function togglePresented(item: FinderMatch) {
    const st = existingStatusFor(item);
    const presented = !!st && ['presented', 'main_focus', 'interested', 'not_interested', 'reserved', 'closed'].includes(st);
    void onSetStatus(item, presented ? 'suitable' : 'presented');
  }

  function toggleSelect(item: FinderMatch) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(item.project_id)) next.delete(item.project_id);
      else next.add(item.project_id);
      return next;
    });
  }

  // A save that did not go through says why; only a version conflict is another user's edit.
  const optionFailText = (conflict: OptionSaveConflict | undefined, ar: string, en: string) =>
    conflict ? saveConflictText(conflict, isAr) : L(ar, en);

  async function onSaveOption(item: FinderMatch) {
    noticeFor.current = item.project_id;
    if (!clientRec?.id) return noClient();
    setSaveStates((s) => ({ ...s, [item.project_id]: 'saving' }));
    const res = await saveClientOption({ clientId: clientRec.id, ...matchToInput(item), addedFrom: 'project_finder' });
    if (res.ok) {
      setSaveStates((s) => ({ ...s, [item.project_id]: 'saved' }));
      setSavedAny(true);
      if (res.outcome === 'eliminated_exists') {
        addToast(L('هذا الخيار مستبعد مسبقاً — أعد تفعيله يدوياً.', 'This option is already eliminated — reactivate it manually.'), 'info');
      } else {
        addToast(res.outcome === 'updated'
          ? L('تم تحديث الخيار المحفوظ.', 'Saved option refreshed.')
          : L('تمت إضافة الخيار لقائمة خيارات العميل.', 'Saved to client options.'), 'success');
      }
    } else {
      setSaveStates((s) => ({ ...s, [item.project_id]: 'idle' }));
      addToast(optionFailText(res.conflict, 'تعذّر حفظ الخيار.', 'Could not save the option.'), 'error');
    }
  }

  async function onBulkSave() {
    if (!clientRec?.id) return noClient();
    if (selected.size === 0) return;
    const all = FINDER_GROUP_KEYS.flatMap((k) => refinedGroups[k]);
    const chosen = all.filter((i) => selected.has(i.project_id));
    setBulkSaving(true);
    const summary = await bulkSaveOptions(clientRec.id, chosen.map(matchToInput), 'project_finder');
    setBulkSaving(false);
    const saved = summary.created + summary.updated;
    if (saved > 0) setSavedAny(true);
    // The work is persisted — drop the refresh safety net so it can't resurface
    // as a stale "unsaved selection" on the next open.
    if (summary.failed === 0) {
      setSelected(new Set());
      if (clientRec.id) clearFinderStash(clientRec.id);
    }
    const parts: string[] = [];
    if (saved > 0) parts.push(L(`حُفظ ${saved}`, `${saved} saved`));
    if (summary.skippedEliminated > 0) parts.push(L(`${summary.skippedEliminated} مستبعد (تجاهل)`, `${summary.skippedEliminated} eliminated (skipped)`));
    if (summary.failed > 0) parts.push(L(`${summary.failed} فشل`, `${summary.failed} failed`));
    addToast(parts.join(' · ') || L('لا تغييرات', 'No changes'), summary.failed > 0 ? 'error' : 'success');
  }

  async function confirmEliminate() {
    if (!eliminateTarget || !clientRec?.id) { setEliminateTarget(null); return; }
    setEliminating(true);
    noticeFor.current = eliminateTarget.project_id;
    const ensured = await saveClientOption({ clientId: clientRec.id, ...matchToInput(eliminateTarget), addedFrom: 'project_finder' });
    let ok = ensured.ok;
    let conflict = ensured.conflict;
    if (ensured.optionId) {
      const res = await eliminateOption(ensured.optionId, eliminateNotes.trim());
      ok = res.ok;
      conflict = res.conflict;
    }
    setEliminating(false);
    if (ok) {
      setSavedAny(true);
      addToast(L('تم استبعاد الخيار.', 'Option eliminated.'), 'success');
      setEliminateTarget(null);
      setEliminateNotes('');
    } else {
      addToast(optionFailText(conflict, 'تعذّر استبعاد الخيار.', 'Could not eliminate the option.'), 'error');
    }
  }

  async function onReactivate(item: FinderMatch) {
    noticeFor.current = item.project_id;
    if (!clientRec?.id) return noClient();
    const existing = findClientOption(clientRec.id, finderSourceToOptionType(item.source), item.project_id);
    if (!existing) return;
    const res = await reactivateOption(existing.id);
    if (res.ok) setSavedAny(true);
    addToast(res.ok ? L('تمت إعادة تفعيل الخيار.', 'Option reactivated.') : optionFailText(res.conflict, 'تعذّرت إعادة التفعيل.', 'Could not reactivate.'), res.ok ? 'success' : 'error');
  }

  // Inline status pick from a card. 'eliminated' routes through the reason modal
  // (so a note is captured); every other status ensures the option exists (creating
  // it if new) then applies the status — updateOptionStatus routes 'main_focus'
  // through setMainOption (single active main) and reactivates an eliminated option.
  async function onSetStatus(item: FinderMatch, status: ClientOptionStatus) {
    noticeFor.current = item.project_id;
    if (!clientRec?.id) return noClient();
    if (status === 'eliminated') { setEliminateNotes(''); setEliminateTarget(item); return; }
    setSaveStates((s) => ({ ...s, [item.project_id]: 'saving' }));
    const ensured = await saveClientOption({ clientId: clientRec.id, ...matchToInput(item), addedFrom: 'follow_up', status });
    let ok = ensured.ok;
    let conflict = ensured.conflict;
    if (ensured.optionId) {
      const res = await updateOptionStatus(ensured.optionId, status);
      ok = res.ok;
      conflict = res.conflict;
    }
    setSaveStates((s) => ({ ...s, [item.project_id]: 'idle' }));
    if (ok) setSavedAny(true);
    const label = isAr ? CLIENT_OPTION_STATUS_META[status].ar : CLIENT_OPTION_STATUS_META[status].en;
    addToast(
      ok ? L(`سُجّل: ${label}`, `Saved: ${label}`) : optionFailText(conflict, 'تعذّر ضبط الحالة.', 'Could not set status.'),
      ok ? 'success' : 'error',
    );
  }

  // Persist the edited preferences (incl. location_items + the strictness bands)
  // to the client record, version-safe, through the ONE shared helper every
  // preference surface uses. Runs NO search.
  //
  // It is also REQUIRED before a re-search when location_items changed: the
  // server geo-gate compiles from the SAVED client (wassell_compile_client_geo by
  // id), so an unsaved district/element rule wouldn't affect the results — which
  // is why Search still saves first (see onSearchWithPrefs).
  //
  // `silent` suppresses the success toast for the save-then-search path (the
  // results landing is the feedback there); failures ALWAYS toast.
  async function persistPrefs(silent = false): Promise<boolean> {
    if (!clientRec) return true;
    markActivity('finder: saving preferences to client');
    setSavingPrefs(true);
    const res = await saveClientPreferences({
      client: clientRec,
      draft: editDraft,
      slugs: EDIT_SLUGS,
      saveRecord,
      expectedVersion: prefVersionRef.current?.version ?? null,
      isAr,
    });
    setSavingPrefs(false);
    if (res.ok && prefVersionRef.current) {
      prefVersionRef.current = { id: clientRec.id, version: res.nextVersion };
    }
    if (!res.ok || !silent) addToast(res.message, res.tone);
    return res.ok;
  }

  // Explicit SAVE action — persists the preferences and stays put (no search).
  async function onSavePrefsOnly() {
    if (!clientRec || savingPrefs || !clientPrefsDirty) return;
    await persistPrefs();
  }

  // The edited prefs differ from what's SAVED on the client (so a save is needed).
  const clientPrefsDirty = useMemo(
    () => preferencesDirty(clientRec?.data, editDraft, EDIT_SLUGS),
    [editDraft, clientRec],
  );

  // Unsaved PREFERENCE edits are unsaved work too — a forced stale-build reload
  // must warn instead of binning what the rep just typed.
  useEffect(() => {
    const key = `finder-prefs:${clientRec?.id ?? 'none'}`;
    setFormUnsaved(key, clientPrefsDirty);
    return () => setFormUnsaved(key, false);
  }, [clientPrefsDirty, clientRec?.id]);

  // Save the edited prefs to the client (if changed) THEN re-run the match — so
  // district/element rules in location_items actually narrow the results.
  // Collapse the panel so the incoming results are visible immediately.
  async function onSearchWithPrefs() {
    if (clientRec && clientPrefsDirty) {
      const ok = await persistPrefs(true);
      if (!ok) return;
    }
    setShowEdit(false);
    runSearch(editDraft);
  }

  const editDirty = useMemo(
    () => EDIT_SLUGS.some((slug) => JSON.stringify(editDraft[slug] ?? null) !== JSON.stringify(searchedDraft[slug] ?? null))
      || JSON.stringify(editDraft.location_items ?? null) !== JSON.stringify(searchedDraft.location_items ?? null),
    [editDraft, searchedDraft],
  );

  const fetchedTotal = totalFinderMatches(resp);
  const refinedTotal = totalInGroups(refinedGroups);
  const missing = resp?.metadata.missing_required_preferences ?? [];
  const needsPreferences = resp?.metadata.needs_preferences === true;
  const market = resp?.metadata.market;
  const suggestLabel = (code: string) => (MISSING_LABELS[code] ? (isAr ? MISSING_LABELS[code].ar : MISSING_LABELS[code].en) : code);
  // Amber notices above the results — folded away with the refine controls when
  // there ARE results (kept always-on at zero results, where they explain the
  // emptiness). The collapsed strip keeps a small count so nothing is hidden silently.
  const constraintDropSummary = summarizeConstraintDrops(resp?.metadata.constraint_drops, isAr);
  const hasMarketNotice = !MARKET_LISTINGS_ARCHIVED && (market?.status === 'too_many' || market?.status === 'needs_district' || market?.status === 'unavailable');
  const topNoticeCount = (constraintDropSummary ? 1 : 0) + (hasMarketNotice ? 1 : 0);
  const showTopNotices = showControls || fetchedTotal === 0;
  const selectedVisible = FINDER_GROUP_KEYS.reduce(
    (n, k) => n + refinedGroups[k].filter((i) => selected.has(i.project_id)).length, 0,
  );

  // Select ALL currently-FILTERED results (score slider + refine filters, across
  // every tab) — or clear them if they already all are. Filtered-out items are
  // never touched; bulk-save persists only the filtered∩selected set anyway, so
  // tightening the slider after "select all" saves only what remains visible.
  const allFilteredSelected = refinedTotal > 0 && selectedVisible === refinedTotal;
  function toggleSelectAllFiltered() {
    const ids = FINDER_GROUP_KEYS.flatMap((k) => refinedGroups[k].map((i) => i.project_id));
    setSelected((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) for (const id of ids) next.delete(id);
      else for (const id of ids) next.add(id);
      return next;
    });
  }

  // Collapse to 3 display tabs + lift our-projects into a pinned top list.
  const tabView = useMemo(() => buildFinderTabs(refinedGroups), [refinedGroups]);
  const ourProjects = tabView.ourProjects;
  const tierItems = tabView.tabs[activeTab] ?? [];
  const activeCount = ourProjects.length + tierItems.length;
  const shownTier = tierItems.slice(0, visibleCount);

  // Card → map. Ensure the pin is in the plotted set (our-projects show on every
  // tab; a tier match only shows on its own tab, so hop to it), switch to the map
  // view, and hand the map a focus request to open + center that pin.
  function onShowOnMap(item: FinderMatch) {
    const inOurs = ourProjects.some((o) => o.project_id === item.project_id);
    if (!inOurs) {
      const tab = DISPLAY_TAB_KEYS.find((k) => (tabView.tabs[k] ?? []).some((t) => t.project_id === item.project_id));
      if (tab && tab !== activeTab) setActiveTab(tab);
    }
    setViewMode('map');
    mapFocusNonce.current += 1;
    setMapFocus({ id: item.project_id, nonce: mapFocusNonce.current });
  }

  useEffect(() => { setVisibleCount(PAGE); scrollRef.current?.scrollTo({ top: 0 }); }, [activeTab, tabView]);
  useEffect(() => {
    if (!resp) return;
    const tabHas = (k: DisplayTabKey) => ourProjects.length > 0 || tabView.tabs[k].length > 0;
    if (!tabHas(activeTab)) {
      const first = DISPLAY_TAB_KEYS.find(tabHas);
      if (first && first !== activeTab) setActiveTab(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabView]);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) setVisibleCount((c) => Math.min(c + PAGE, tierItems.length)); },
      { root, rootMargin: '800px' },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [tierItems.length, activeTab, visibleCount]);

  const headerSubtitle = [clientName, projectName].filter(Boolean).join(' · ');
  const lang = isAr ? 'ar' : 'en';
  const direction = standardDirection(lang);
  const Back = backIcon(direction);
  const editLabel = L('تعديل التفضيلات', 'Edit preferences');
  const cardProps = (item: FinderMatch, extra: Partial<Parameters<typeof FinderCard>[0]> = {}) => ({
    item,
    quick: true,
    isAr,
    onOpenDetails,
    selected: selected.has(item.project_id),
    onToggleSelect: followupMode ? togglePresented : toggleSelect,
    presentedMode: followupMode,
    onSaveOption,
    onEliminate: (it: FinderMatch) => { setEliminateNotes(''); setEliminateTarget(it); },
    onReactivate,
    onSetStatus,
    onSendToClient,
    saveState: optionsPending ? 'saving' as const : saveStates[item.project_id] ?? 'idle',
    existingStatus: existingStatusFor(item),
    chatPdf,
    clientId: clientRec?.id ?? null,
    requirements: searchedRequirements,
    notice: notice?.projectId === item.project_id ? notice : null,
    ...extra,
  });
  // P1.2: one main button per state — «تم» in the follow-up's finder, «حفظ الخيارات» elsewhere.
  const saveOptionsReason = optionsPending ? L('جارٍ تحميل خيارات العميل…', 'Loading the client’s options…')
    : selectedVisible === 0 ? L('حدّد خياراً واحداً على الأقل.', 'Select at least one option.') : undefined;

  return (
    <div className="fu-finder" dir={direction}>
      {/* Header: the page title, who it is for, and the actions. Wraps on a phone. */}
      <div className="fu-finder__bar">
        <div className="fu-finder__inner">
          <div className="fu-finder__head">
            <div className="fu-finder__title">
              <h1 tabIndex={-1} data-finder-title>{L('الباحث عن المشاريع', 'Project Finder')}</h1>
              <p>
                {headerSubtitle
                  ? L(`لـ ${headerSubtitle} — ترتيب موثّق بالإحداثيات`, `For ${headerSubtitle} — coordinate-verified ranking`)
                  : L('ترتيب دقيق موثّق بالإحداثيات — مبني على تفضيلات هذه المتابعة.', 'Coordinate-verified ranking — based on this follow-up’s preferences.')}
              </p>
            </div>
            <div className="fu-finder__actions">
              {onBack && (
                <Button tone="secondary" icon={<Back />} title={L('العودة إلى المتابعة', 'Back to the follow-up')} onClick={onBack}>{L('رجوع', 'Back')}</Button>
              )}
              {editFields.length > 0 && !followupMode && (
                <Button tone="secondary" icon={<SlidersHorizontal aria-hidden="true" />} aria-expanded={showEdit} onClick={() => setShowEdit((v) => !v)}>{editLabel}</Button>
              )}
              {clientRec && !followupMode && (
                <>
                  <Button tone="secondary" icon={<CheckSquare aria-hidden="true" />} aria-pressed={allFilteredSelected}
                    disabledReason={refinedTotal === 0 ? L('لا نتائج لتحديدها.', 'There are no results to select.') : undefined}
                    title={allFilteredSelected ? L('إلغاء تحديد جميع النتائج المصفّاة', 'Clear all filtered results') : L('تحديد جميع النتائج المصفّاة الحالية', 'Select all currently-filtered results')}
                    onClick={toggleSelectAllFiltered}>
                    {allFilteredSelected ? L('إلغاء التحديد', 'Clear selection') : L('تحديد الكل', 'Select all')} (<Num>{refinedTotal}</Num>)
                  </Button>
                  <Button icon={<Bookmark aria-hidden="true" />} busy={bulkSaving} disabledReason={bulkSaving ? undefined : saveOptionsReason}
                    title={L('حفظ المحدّد كخيارات للعميل', 'Save selected to client options')} onClick={() => void onBulkSave()}>
                    {L('حفظ الخيارات', 'Save options')} (<Num>{selectedVisible}</Num>)
                  </Button>
                </>
              )}
              {/* Split ↔ Full-screen — available here too, not only on the options list. */}
              {onToggleLayout && (
                <Button tone="secondary" icon={layoutDocked ? <Maximize2 aria-hidden="true" /> : <Columns2 aria-hidden="true" />}
                  title={layoutDocked ? L('عرض بملء الشاشة', 'Show full screen') : L('تقسيم الشاشة بجانب المحادثة', 'Split beside the chat')} onClick={onToggleLayout}>
                  {layoutDocked ? L('ملء الشاشة', 'Full screen') : L('تقسيم', 'Split')}
                </Button>
              )}
              <Button tone={followupMode ? 'main' : 'secondary'} icon={<Check aria-hidden="true" />}
                title={followupMode ? L('الانتقال إلى خطوة النتيجة', 'Go to the Outcome step') : undefined} onClick={requestDone}>
                {L('تم', 'Done')}
              </Button>
            </div>
          </div>

          {/* Recovered selection from a previous session (forced update / refresh / crash). One click saves it. */}
          {stash && stash.items.length > 0 && clientRec && (
            <div className="fu-notice-row fu-notice-row--sand" role="status">
              <p>{isAr ? <><Num>{stash.items.length}</Num> خيار كنت قد حدّدتها ولم تُحفظ قبل إعادة تحميل الصفحة.</> : <><Num>{stash.items.length}</Num> option(s) you had selected were not saved before the page reloaded.</>}</p>
              <div className="fu-row">
                <Button tone="secondary" icon={<Bookmark aria-hidden="true" />} busy={restoring} onClick={() => void restoreStash()}>{L('حفظها الآن', 'Save them now')}</Button>
                <Button tone="quiet" icon={<XCircle aria-hidden="true" />} disabled={restoring} onClick={discardStash}>{L('تجاهل', 'Discard')}</Button>
              </div>
            </div>
          )}

          {/* Editable preferences panel — refine the SERVER-SIDE search (other hosts; height capped). */}
          {showEdit && !followupMode && editFields.length > 0 && (
            <div className="fu-finder__edit fu-stack">
              <div className="fu-row fu-row--between">
                <h2 className="fu-card__title">
                  <span className="fu-icon" aria-hidden="true"><SlidersHorizontal /></span>
                  {hasSearched ? L('تعديل تفضيلات العميل وإعادة البحث', 'Edit client preferences & search again') : L('راجع التفضيلات ثم ابدأ البحث', 'Review the preferences, then search')}
                </h2>
                <Button tone="quiet" icon={<ChevronUp aria-hidden="true" />} title={L('إخفاء التفضيلات وإظهار النتائج', 'Collapse preferences and show the results')} onClick={() => setShowEdit(false)}>
                  {L('طيّ التفضيلات', 'Collapse')}
                </Button>
              </div>
              <div className="fu-fields">
                {editFields.map((field) => (
                  <div key={field.id} className={field.name === 'location' ? 'fu-fields__wide' : undefined}>
                    <div className="fu-field-label"><span>{isAr ? field.label_ar : field.label_en}</span></div>
                    <div data-shared-field>
                    <DynamicField
                      field={field}
                      value={editDraft[field.name]}
                      onChange={(v) => setEditDraft((d) => ({ ...d, [field.name]: v }))}
                      recordData={editDraft}
                      compact
                      modelId={clientsModel?.id}
                      recordId={clientRec?.id ?? undefined}
                      onPatch={(patch) => setEditDraft((d) => ({ ...d, ...patch }))}
                    /></div>
                  </div>
                ))}
              </div>
              <div className="fu-row">
                {/* Enabled DURING a search on purpose: pressing search supersedes the running request. */}
                <Button tone="secondary" icon={<Search aria-hidden="true" />} busy={savingPrefs} onClick={() => void onSearchWithPrefs()}>
                  {!hasSearched ? L('ابدأ البحث', 'Start search') : loading ? L('إعادة البحث بالتفضيلات الجديدة', 'Restart with new preferences') : L('بحث بالتفضيلات الجديدة', 'Search with new preferences')}
                </Button>
                {/* SAVE — persists the preferences onto the client and STAYS PUT (no search). */}
                {clientRec && (
                  <Button tone="secondary" icon={<Save aria-hidden="true" />} busy={savingPrefs}
                    disabledReason={!clientPrefsDirty && !savingPrefs ? L('لا توجد تغييرات لحفظها', 'No changes to save') : undefined}
                    title={L('حفظ التفضيلات على بطاقة العميل بدون بحث', 'Save preferences to the client without searching')}
                    onClick={() => void onSavePrefsOnly()}>
                    {L('حفظ التفضيلات فقط', 'Save preferences only')}
                  </Button>
                )}
              </div>
              <p className="fu-hint">
                {clientPrefsDirty
                  ? L('«حفظ» يحفظ بدون بحث · «بحث» يحفظ ثم يبحث.', '“Save” saves without searching · “Search” saves then searches.')
                  : L('التفضيلات محفوظة على بطاقة العميل.', 'Preferences are saved on the client.')}
              </p>
              {clientPrefsDirty && <p className="fu-warning"><AlertTriangle aria-hidden="true" />{L('تعديلات غير محفوظة على تفضيلات العميل.', 'Unsaved changes to this client’s preferences.')}</p>}
              {editDirty && !clientPrefsDirty && <p className="fu-warning"><AlertTriangle aria-hidden="true" />{L('لديك تعديلات غير مطبّقة على النتائج — اضغط «بحث».', 'Edits not applied to the results — press “Search”.')}</p>}
            </div>
          )}

          {/* Preferences the results were searched with + what to ask the client. Collapsible. */}
          <div className="fu-stack">
            <div>
              <Button tone="quiet" aria-expanded={showPrefs} onClick={() => setShowPrefs((v) => !v)}
                title={showPrefs ? L('إخفاء التفضيلات', 'Hide preferences') : L('عرض التفضيلات', 'Show preferences')}>
                {L('التفضيلات', 'Preferences')} (<Num>{ctx.used.length}</Num>)
                {!showPrefs && missing.length > 0 && <> · {L('ناقص', 'Missing')} <Num>{missing.length}</Num></>}
                {' '}<ChevronDown aria-hidden="true" className={`fu-small-icon${showPrefs ? ' fu-rotate' : ''}`} />
              </Button>
            </div>
            {!showPrefs && ctx.used.length > 0 && <p className="fu-hint fu-clamp">{ctx.used.map((p) => p.value).join(' · ')}</p>}
            {showPrefs && (
              <>
                <div className="fu-chips" data-searched-prefs>
                  {ctx.used.length === 0 && <span className="fu-text">{L('لا توجد تفضيلات محددة', 'None set')}</span>}
                  {ctx.used.map((p) => (
                    <StatusChip key={p.slug} tone="quiet">{isAr ? p.label_ar : p.label_en}: {p.value}</StatusChip>
                  ))}
                </div>
                {missing.length > 0 && (
                  <div className="fu-chips">
                    <span className="fu-text fu-strong">{L('اسأل العميل عن:', 'Ask the client about:')}</span>
                    {missing.map((m) => <StatusChip key={m} tone="sand">{suggestLabel(m)}</StatusChip>)}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Required-field exclusions — name the field(s) doing the cutting. */}
          {constraintDropSummary && showTopNotices && (
            <FuNotice tone="sand"><AlertTriangle aria-hidden="true" /><span>{L('حقول إلزامية استبعدت خيارات — ', 'Required fields excluded options — ')}<span className="fu-strong">{constraintDropSummary}</span>{L('. حوّل الحقل إلى «مفضّل» أو وسّع نطاقه لعرضها.', '. Switch the field to "Preferred" or widen its band to see them.')}</span></FuNotice>
          )}

          {/* Market-source honesty notices */}
          {hasMarketNotice && showTopNotices && (
            <FuNotice tone="sand">
              <AlertTriangle aria-hidden="true" />
              {market?.status === 'too_many' && (
                <span>
                  {market.count != null
                    ? L(`إعلانات السوق غير معروضة: يوجد ${formatNumber(market.count, 0)} إعلان في هذا الحي.`, `Market listings hidden: ${formatNumber(market.count, 0)} ads in this district.`)
                    : L('إعلانات السوق غير معروضة: عددها كبير جداً في هذا الحي.', 'Market listings hidden: too many ads in this district.')}
                  {' '}{L('أضف', 'Add')} {(market.suggest ?? []).map(suggestLabel).join(isAr ? '، ' : ', ')} {L('لعرضها (لا يتم حذف أي إعلان).', 'to show them (nothing is dropped).')}
                </span>
              )}
              {market?.status === 'needs_district' && <span>{L('حدّد الحي لعرض إعلانات السوق.', 'Set a district to include market listings.')}</span>}
              {market?.status === 'unavailable' && <span>{L('تعذّر تحميل إعلانات السوق — أعد المحاولة.', 'Couldn’t load market listings — please retry.')}</span>}
            </FuNotice>
          )}

          {pendingLive && (
            <div className="fu-notice-row fu-notice-row--sand" role="status">
              <p>{L('تحدّثت تفضيلات العميل — النتائج المعروضة مبنية على التفضيلات السابقة.', "The client's preferences changed — these results use the previous ones.")}</p>
              <Button tone="secondary" icon={<Search aria-hidden="true" />} onClick={() => { const d = pendingLive; setPendingLive(null); runSearch(d); }}>
                {L('ابحث بالتفضيلات الجديدة', 'Search with the new preferences')}
              </Button>
            </div>
          )}

          {/* Refinement toolbar + group tabs (other hosts) and the list/map choice. */}
          {!loading && !error && !needsPreferences && fetchedTotal > 0 && (
            <div className="fu-stack">
              <div className="fu-finder__strip">
                <p className="fu-text fu-strong">
                  {followupMode
                    ? (isAr ? <><Num>{ourProjects.length}</Num> من مشاريعنا</> : <><Num>{ourProjects.length}</Num> of our projects</>)
                    : showControls
                      ? L('أدوات التصفية والتبويبات', 'Refine & tabs')
                      : <>{L('التطابق ≥', 'Match ≥')} <Num>{`${scoreThreshold}%`}</Num> · {isAr ? DISPLAY_TAB_LABELS[activeTab].ar : DISPLAY_TAB_LABELS[activeTab].en} (<Num>{ourProjects.length + tabView.tabs[activeTab].length}</Num>)</>}
                  {!showControls && topNoticeCount > 0 && <> · {L('تنبيهات مخفية', 'Hidden notices')} <Num>{topNoticeCount}</Num></>}
                </p>
                <div className="fu-row">
                  <ViewToggle viewMode={viewMode} onViewMode={setViewMode} isAr={isAr} />
                  {!followupMode && (
                    <Button tone="quiet" icon={showControls ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />} aria-expanded={showControls}
                      title={showControls ? L('طيّ أدوات التصفية', 'Collapse controls') : L('توسيع أدوات التصفية', 'Expand controls')} onClick={() => setShowControls((v) => !v)}>
                      {showControls ? L('طيّ', 'Collapse') : L('توسيع', 'Expand')}
                    </Button>
                  )}
                </div>
              </div>
              {showControls && !followupMode && (<>
                <FinderRefinementBar
                  isAr={isAr}
                  floor={FETCH_FLOOR}
                  scoreThreshold={scoreThreshold}
                  onScore={setScoreThreshold}
                  sortKey={sortKey}
                  onSort={setSortKey}
                  refine={refine}
                  onRefine={setRefine}
                  showRefine={showRefine}
                  onToggleRefine={() => setShowRefine((v) => !v)}
                  refinedTotal={refinedTotal}
                  fetchedTotal={fetchedTotal}
                />
                <ChoiceButtons
                  label={L('مجموعة النتائج', 'Result group')}
                  options={DISPLAY_TAB_KEYS.map((k) => ({ value: k, label: `${isAr ? DISPLAY_TAB_LABELS[k].ar : DISPLAY_TAB_LABELS[k].en} (${ourProjects.length + tabView.tabs[k].length})` }))}
                  value={activeTab}
                  onChange={(value) => setActiveTab(value as DisplayTabKey)}
                />
              </>)}
            </div>
          )}
        </div>
      </div>

      {/* Results */}
      <div ref={scrollRef} className="fu-finder__results">
        <div className="fu-finder__results-inner">
          {notice && !notice.projectId && (
            <div className="fu-finder__notice" key={notice.id}>
              <FuNotice tone={notice.tone} role={notice.tone === 'danger' ? 'alert' : 'status'}>{notice.text}</FuNotice>
            </div>
          )}
          {/* Start screen — editPrefsFirst hosts land here: nothing has been searched yet. */}
          {!hasSearched && !loading && (
            <div className="fu-stack" data-finder-state="start">
              <EmptyState icon={icons.projects} message={L('راجع تفضيلات العميل قبل البحث: عدّل الموقع أو الميزانية أو النوع ثم اضغط «ابدأ البحث».', 'Review the client’s preferences before searching: adjust location, budget or type, then press “Start search”.')} />
              <div className="fu-row fu-row--center">
                <Button tone="secondary" icon={<Search aria-hidden="true" />} busy={savingPrefs} onClick={() => void onSearchWithPrefs()}>{L('ابدأ البحث', 'Start search')}</Button>
                {!showEdit && !followupMode && editFields.length > 0 && (
                  <Button tone="secondary" icon={<SlidersHorizontal aria-hidden="true" />} onClick={() => setShowEdit(true)}>{editLabel}</Button>
                )}
              </div>
            </div>
          )}
          {loading && <LoadingShapes variant="cards" label={L('جارٍ ترشيح المشاريع…', 'Finding the best-fit projects…')} />}
          {!loading && error && error.timeout && (
            <div className="fu-stack" data-finder-state="timeout">
              <EmptyState icon={icons.time} message={L('البحث استغرق وقتاً أطول من المسموح فتوقّف قبل اكتماله.', 'The search took longer than allowed and was stopped before finishing.')} />
              <p className="fu-text fu-center">
                {L('يحدث هذا عادةً عندما يكون نطاق الموقع واسعاً جداً — مثل قاعدة اتجاه على طريق طويل («جنوب طريق الملك سلمان») تغطي معظم المدينة. ضيّق الموقع: اختر أحياء محددة، أو اجعل قاعدة الاتجاه استثناءً على الأحياء المختارة بدل شمولها للمدينة كلها، ثم أعد المحاولة.',
                  'This usually happens when the location scope is too wide — e.g. a direction rule on a long road ("south of King Salman Rd") covering most of the city. Narrow the location: pick specific districts, or make the direction rule an exclude on top of the chosen districts instead of city-wide, then try again.')}
              </p>
              <div className="fu-row fu-row--center">
                {editFields.length > 0 && !followupMode && (
                  <Button tone="secondary" icon={<SlidersHorizontal aria-hidden="true" />} onClick={() => setShowEdit(true)}>{L('تضييق التفضيلات', 'Narrow preferences')}</Button>
                )}
                <Button tone="secondary" icon={<RefreshCw aria-hidden="true" />} onClick={() => runSearch(lastDraftRef.current)}>{L('إعادة المحاولة', 'Try again')}</Button>
              </div>
            </div>
          )}
          {!loading && error && !error.timeout && (
            <FailureBanner
              placement="in-place"
              message={L(`لم تكتمل عملية البحث: ${error.message} لم يتغير شيء من خيارات العميل.`, `The search did not finish: ${error.message} Nothing in the client's options changed.`)}
              attempt={1}
              onRetry={() => { runSearch(lastDraftRef.current); }}
            />
          )}
          {!loading && !error && needsPreferences && (
            <div className="fu-stack" data-finder-state="needs-preferences">
              <EmptyState icon={icons.empty} message={L('لم تُحدَّد أي تفضيلات لهذا العميل. حدِّد الحي أو الميزانية أو نوع العقار (أو اسأل العميل) للحصول على ترشيح دقيق.', 'No preferences are set for this client. Set a district, budget, or unit type (or ask the client) for a precise match.')} />
              {editFields.length > 0 && !followupMode && (
                <div className="fu-row fu-row--center"><Button tone="secondary" icon={<SlidersHorizontal aria-hidden="true" />} onClick={() => setShowEdit(true)}>{editLabel}</Button></div>
              )}
            </div>
          )}
          {hasSearched && !loading && !error && !needsPreferences && fetchedTotal === 0 && (
            <EmptyState icon={icons.empty} message={L('لا توجد مشاريع مطابقة بالتفضيلات الحالية. جرّب توسيع الميزانية أو الموقع، أو اسأل العميل عن تفاصيل أكثر.', 'No matching projects for the current preferences. Try widening the budget or location, or gather more details from the client.')} />
          )}
          {followupMode && hasSearched && !loading && !error && !needsPreferences && fetchedTotal > 0 && ourProjects.length === 0 && (
            <EmptyState icon={icons.empty} message={L('لا يوجد من مشاريعنا ما يناسب هذه التفضيلات. عدّلها من زر التفضيلات أسفل الصفحة.', 'None of our projects match these preferences. Adjust them with the preferences button at the bottom.')} />
          )}
          {!followupMode && !loading && !error && !needsPreferences && fetchedTotal > 0 && refinedTotal === 0 && (
            <EmptyState icon={icons.empty} message={L('لا نتائج بهذه التصفية. اخفض نسبة التطابق أو وسّع التصفية الدقيقة.', 'Nothing matches this refinement. Lower the score or relax the refine filters.')} />
          )}
          {!followupMode && !loading && !error && refinedTotal > 0 && activeCount === 0 && (
            <p className="fu-text fu-center">{L('لا نتائج في هذه المجموعة — جرّب تبويباً آخر.', 'Nothing in this group — try another tab.')}</p>
          )}

          {/* MAP view — plots the active tab's pinned our-projects + other matches (own layout, spec section 8). */}
          {viewMode === 'map' && !loading && !error && (followupMode ? ourProjects.length > 0 : activeCount > 0) && (
            <FinderMapView
              matches={followupMode ? ourProjects : [...ourProjects, ...tierItems]}
              isAr={isAr}
              focus={mapFocus}
              areaItems={searchedAreaItems}
              onOpenDetails={onOpenDetails}
              renderSelectedCard={(item) => <FinderCard {...cardProps(item)} />}
            />
          )}

          {/* Pinned OUR PROJECTS — best-first, shown at the top of every tab. */}
          {viewMode === 'list' && !loading && !error && ourProjects.length > 0 && (
            <section className="fu-stack" aria-labelledby="finder-ours-title">
              <h2 id="finder-ours-title" className="fu-finder__section-title">{L('مشاريعنا', 'Our Projects')} <Num>{ourProjects.length}</Num></h2>
              <div className="fu-finder__grid">
                {ourProjects.map((item) => <FinderCard key={`our-${item.project_id}`} {...cardProps(item, { onShowOnMap })} />)}
              </div>
            </section>
          )}

          {/* This tab's other matches (all_projects + market_listings). */}
          {!followupMode && viewMode === 'list' && !loading && !error && shownTier.length > 0 && (
            <section className="fu-stack" aria-labelledby="finder-other-title">
              {ourProjects.length > 0 && <h2 id="finder-other-title" className="fu-finder__section-title">{L('خيارات أخرى', 'Other options')}</h2>}
              <div className="fu-finder__grid">
                {shownTier.map((item) => <FinderCard key={item.project_id} {...cardProps(item, { onToggleSelect: toggleSelect, presentedMode: false, onShowOnMap })} />)}
              </div>
            </section>
          )}
          {!followupMode && viewMode === 'list' && !loading && !error && tierItems.length > 0 && (
            <>
              {visibleCount < tierItems.length && <div ref={sentinelRef} className="fu-sentinel" aria-hidden />}
              <p className="fu-finder__count">
                {isAr ? <>عرض <Num>{ourProjects.length + shownTier.length}</Num> من <Num>{activeCount}</Num></> : <>Showing <Num>{ourProjects.length + shownTier.length}</Num> of <Num>{activeCount}</Num></>}
              </p>
            </>
          )}

          {/* The selection summary (other hosts; the Save-options action lives in the header). */}
          {!followupMode && !loading && !error && fetchedTotal > 0 && clientRec && (
            <p className="fu-text fu-center">
              {isAr ? <><Num>{selectedVisible}</Num> محدّد</> : <><Num>{selectedVisible}</Num> selected</>}
              {!savedAny && <> · {L('لم يُحفظ أي خيار لهذا العميل بعد.', 'No option saved for this client yet.')}</>}
            </p>
          )}
        </div>
      </div>

      {/* "Send to client" WhatsApp flow — the stored message opens the client's chat composer directly; a missing
          message runs the creation flow first. */}
      {sendTarget && clientRec && (
        sendTarget.source === 'market_listings' ? (
          <ListingWhatsAppFlow
            isAr={isAr}
            listingId={sendTarget.project_id}
            listingName={sendTarget.project_name}
            clientRec={clientRec}
            onClose={() => setSendTarget(null)}
          />
        ) : (
          <ProjectWhatsAppFlow
            isAr={isAr}
            projectId={sendTarget.project_id}
            projectName={sendTarget.project_name}
            clientRec={clientRec}
            onClose={() => setSendTarget(null)}
          />
        )
      )}

      {/* Leaving without saving any option for the client → confirm first. */}
      {confirmLeave && (
        <LeaveWithoutSavingModal
          isAr={isAr}
          clientName={clientName}
          onStay={() => setConfirmLeave(false)}
          onLeave={() => { setConfirmLeave(false); onDone(); }}
        />
      )}

      {/* Eliminate with a reason. Reactivating brings it back, so it is not a red, final action (P1.3). */}
      <Overlay
        open={!!eliminateTarget}
        onClose={() => { if (!eliminating) setEliminateTarget(null); }}
        title={L('استبعاد الخيار', 'Eliminate option')}
        primary={{ label: L('استبعاد', 'Eliminate'), busy: eliminating, onClick: () => confirmEliminate() }}
        secondary={{ label: L('إلغاء', 'Cancel'), onClick: () => { if (!eliminating) setEliminateTarget(null); } }}
        closeBlocked={eliminating}
      >
        <div className="fu-stack">
          <p className="fu-text fu-strong">{eliminateTarget?.project_name}</p>
          <TextField
            label={L('سبب الاستبعاد', 'Elimination reason')}
            textarea
            rows={3}
            value={eliminateNotes}
            onChange={setEliminateNotes}
            hint={L('مثال: خارج الميزانية، الموقع بعيد…', 'e.g. over budget, location too far…')}
          />
        </div>
      </Overlay>
    </div>
  );
}
