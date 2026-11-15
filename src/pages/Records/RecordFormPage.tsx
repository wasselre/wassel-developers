import ManualClientPage from '@/pages/Sales/ManualClientPage';
import { MARKET_LISTINGS_ARCHIVED } from '@/lib/featureFlags';
import { customButtonOn, serviceOn } from '@/lib/services';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';
import { useAppStore } from '@/stores/appStore';
import * as lucideIcons from 'lucide-react';
import { Archive, Trash2, ChevronLeft, ChevronRight, Sparkles, SquarePen, type LucideIcon } from 'lucide-react';
import { resolveSectionMirror } from '@/lib/sectionMirrorResolver';
import { resolveSectionMirrorFieldMulti } from '@/lib/sectionMirrorExpand';
import { isFieldVisible } from '@/lib/fieldVisibility';
import { activityLogger } from '@/lib/activityLogger';
import { supabase } from '@/lib/supabase';
import { setFormUnsaved } from '@/lib/staleBuild';
import { shouldAdoptResync } from '@/lib/conflictBreaker';
import { rebaseFormSave, sameValue } from '@/lib/records/rebaseFormSave';
import { bootSlimKeys } from '@/lib/bootRecords';
import { useDisplayKeysPending } from '@/lib/recordHydration';
import { isSummaryModel } from '@/lib/lazyModels';
import type { AppRecord, CustomButton } from '@/types';
import { componentCountError } from '@/lib/projects/unitComponentCounts';

/**
 * Resolve a lucide-react icon by name. Names are kebab-case in the Builder
 * input ('wand-2', 'file-down') because that's how Lucide documents them;
 * the ESM exports are PascalCase ('Wand2', 'FileDown'), so we normalize.
 * Falls back to Sparkles when the name doesn't resolve.
 */
function resolveLucideIcon(name?: string): LucideIcon {
  const pascal = (name ?? 'sparkles')
    .trim()
    .replace(/(^|-)(\w)/g, (_, _dash, c: string) => c.toUpperCase());
  const Icon = (lucideIcons as unknown as Record<string, LucideIcon>)[pascal];
  return Icon ?? Sparkles;
}
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FilterChip } from '@/components/ui/standard/Chips';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { canReturn } from '@/components/ui/standard/useBackWithState';
import { FailureInView } from './components/FailureInView';
import './records.css';
import BackToSettings from '@/pages/Settings/components/BackToSettings';
import SectionBlock from './components/SectionBlock';
import RecordFormModal from './components/RecordFormModal';
import LinkedDocumentsPanel from './components/LinkedDocumentsPanel';
import RecordDocumentsPanel from './components/RecordDocumentsPanel';
import RecordFilesPanel from './components/RecordFilesPanel';
import { recordFilesEnabled } from '@/lib/files/flags';
import ListingMessagePanel from './components/ListingMessagePanel';
import ContactAdvertiserPanel from './components/ContactAdvertiserPanel';
import TranslateListingPanel from './components/TranslateListingPanel';
import ClientAcquisitionPanel from './components/ClientAcquisitionPanel';
import RelatedRecordsPanel from './components/RelatedRecordsPanel';
import type { RecordTab } from './components/RecordTabBar';
import ClientDetailsTabPane from './components/ClientDetailsTabPane';
import UnitsTabPane from './components/UnitsTabPane';
import MarketingTabPane from './components/MarketingTabPane';
import PaymentPlansTabPane from './components/PaymentPlansTabPane';
import { useAutoLink } from './hooks/useAutoLink';
import { useAutoFill } from './hooks/useAutoFill';
import { useFieldDefaults } from './hooks/useFieldDefaults';
import { createMissingLinkedRecords, linkedCreatedClause, linkedCreateFailureText, pendingOnSaveLookupNames, type CreatedLinkedRecord } from './utils/createMissingLinkedRecords';
import { findDuplicateRecord, type DuplicateMatch } from './utils/findDuplicateRecord';
import DuplicateWarningModal from './components/DuplicateWarningModal';
import { buildCreatePrefill, buildPrefill, findLatestMatch } from './utils/recordButtonActions';
import { applyFollowupAutoStamp } from './utils/followupAutoStamp';
import { useCanEditRecord, useCanViewRecord, useFieldPermissionResolver, usePermission } from '@/hooks/usePermission';
import { isButtonVisible } from '@/lib/permissions';
import { readReturnAddress } from '@/lib/navigation/returnOrigin';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { recordPageTitle } from './recordTitles';
import { DELETE_TEXT, deleteFailureText, deleteRecordConfirmed, findLinkedRecord, knownLinkCheck, linkedRecordIndex, retireOffered, retireStateOf, salesRouted } from './salesRouted';
import type { HeldDelete } from './components/LinkedDeleteHold';
import { LinkedDeleteHold } from './components/LinkedDeleteHold';
import { cancelledOnRetire, RETIRE_TEXT, retireFailureText } from '@/pages/Clients/lib/retire';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { UnsavedLinkGuard } from './unsavedLinkGuard';
import { useModelsPending } from '@/lib/bootReadiness';
import { ShellPageRegistration, useShellCarriesNavigation } from '@/components/layout/shellTrail';
import { saveConflictText } from '@/lib/parties/errors';

/**
 * Drives the "new client created" popup shown after a save that auto-created a
 * linked record (e.g. a client made from a phone-first appointment with no
 * matching client). `onContinue` runs the navigation the save would otherwise
 * have done — deferred so the popup shows before we leave the page.
 */
interface NewLinkedNotice {
  records: CreatedLinkedRecord[];
  onContinue: () => void;
}

export { recordPageTitle } from './recordTitles';

export default function RecordFormPage() {
  const { modelName, recordId } = useParams();
  if (modelName === 'clients' && (!recordId || recordId === 'new')) return <ManualClientPage/>;
  return <GenericRecordFormPage/>;
}

function GenericRecordFormPage() {
  const { modelName, recordId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // DB-UI-2, D1-BW-1: the page drops its own back and breadcrumb only where the top bar frames this path.
  const shellNavigation = useShellCarriesNavigation(location.pathname);
  const returnTarget = useReturnTarget(modelName);
  const { t } = useTranslation();
  const {
    models,
    records,
    language,
    saveRecord,
    addToast,
    currentUserId,
    users,
    profiles,
    previewProfileId,
    recordNavContext,
  } = useAppStore();
  const isAr = language === 'ar';
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  // C3: why the last save did not go through, shown in a banner brought into view; `attempt` re-announces it.
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));
  // Where to go once the Save button has shown «تم الحفظ» (P5.1); null while nothing was saved.
  const [savedExit, setSavedExit] = useState<(() => void) | null>(null);
  const [saving, setSaving] = useState(false);

  const model = models.find((m) => m.name === modelName);
  const canCreate = usePermission(model?.id ?? '', 'create');
  const canDelete = usePermission(model?.id ?? '', 'delete');
  const isNew = !recordId || recordId === 'new';
  // DFF-RV-1: true until this model's rows are in the store (the main wave, or the second for units).
  const modelPending = useModelsPending(modelName ? [modelName] : []);
  // Summary models (e.g. market_listings) keep ALL rows in the in-memory
  // store but SLIM — the heavy per-record fields (description, image_urls,
  // video_urls, …) are NOT loaded in bulk. So on open we ALWAYS fetch the
  // full row by id from `unified_records` (RLS-gated) and MERGE the full
  // data OVER the slim store record, so those fields render. The slim row
  // (cover/title/price) shows immediately while the detail resolves.
  // Non-summary models keep the pure in-memory lookup unchanged.
  const isSummary = isSummaryModel(model);
  const inMemoryRecord = model && !isNew
    ? (records[model.id] ?? []).find((r) => r.id === recordId)
    : null;
  const [summaryDetail, setSummaryDetail] = useState<AppRecord | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryNotFound, setSummaryNotFound] = useState(false);
  useEffect(() => {
    // Reset the detail-fetch state whenever the target record changes.
    setSummaryDetail(null);
    setSummaryNotFound(false);
    // Only fetch for summary models, an existing record, with Supabase.
    if (!isSummary || isNew || !model || !recordId || !supabase) {
      setSummaryLoading(false);
      return;
    }
    let cancelled = false;
    setSummaryLoading(true);
    void (async () => {
      const { data, error } = await supabase
        .from('unified_records')
        .select('id,model_id,data,created_by_user_id,created_at,updated_at')
        .eq('id', recordId)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        addToast(
          isAr ? `تعذّر تحميل تفاصيل السجل: ${error.message}` : `Failed to load record details: ${error.message}`,
          'error',
        );
        setSummaryLoading(false);
        return;
      }
      if (data) {
        setSummaryDetail(data as AppRecord);
      } else {
        setSummaryNotFound(true);
      }
      setSummaryLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSummary, isNew, model?.id, recordId]);
  // Resolve the record the form renders. Non-summary: pure in-memory.
  // Summary: the in-memory slim row immediately, with the full detail
  // merged OVER it once fetched (full fields override slim). On a deep
  // link / refresh before the background slim load lands, the in-memory
  // row may be absent — then the fetched full row stands alone.
  // Project rollups are STORED in record.data (DB trigger), so the raw
  // record already carries them — no read-time rollup.
  const existingRecord = useMemo<AppRecord | null>(() => {
    if (!isSummary) return inMemoryRecord ?? null;
    const base = inMemoryRecord ?? summaryDetail;
    if (!base) return null;
    if (!summaryDetail) return base; // detail not in yet — show slim now
    return {
      ...base,
      ...summaryDetail,
      data: { ...(base.data ?? {}), ...(summaryDetail.data ?? {}) },
    };
  }, [isSummary, inMemoryRecord, summaryDetail]);
  // For existing records, view/edit eligibility threads through view_scope and
  // edit_scope (canViewRecord/canEditRecord compose both with the model-level
  // perms). For new records, we still gate on the create permission only —
  // there's no record to scope yet.
  const canViewExisting = useCanViewRecord(model, existingRecord);
  const canEditExisting = useCanEditRecord(model, existingRecord);
  const readOnly = isNew ? !canCreate : !canEditExisting;
  // Per-field hidden/readonly/editable resolver. Computed fields are forced
  // to readonly inside the helper, so the form never offers an editable
  // formula even if the matrix says so.
  const resolveFieldPermission = useFieldPermissionResolver(model?.id ?? '');

  const [formData, setFormData] = useState<Record<string, unknown>>(
    existingRecord?.data ?? {},
  );
  // Pending edits to linked records inside mirrored sections.
  // Keyed by target record id → field-name → new value.
  const [mirrorEdits, setMirrorEdits] = useState<Record<string, Record<string, unknown>>>({});
  // Audit fix H5: snapshot the version we LOADED with so saveRecord can
  // pass it as p_expected_version. The live store value is mutated by
  // realtime echoes — if a concurrent writer bumps the version while
  // this form is open, sourcing from the live store would silently
  // accept the write and overwrite the other user's changes.
  //
  // Implementation note: a useState initializer + useEffect pattern
  // doesn't work reliably here. The initializer captures `existingRecord`
  // at first render; if records are still loading at first paint, it
  // captures null. The useEffect then sets the snapshot to the live
  // version — but if the live version was ALREADY bumped by a realtime
  // echo before the effect ran, we'd capture the bumped value. Using a
  // useRef captured during render fixes both: we set the ref the first
  // time we observe a non-null existingRecord for this nav key, and
  // ignore every subsequent change. Reset on navigation.
  const versionSnapshotRef = useRef<{ navKey: string; version: number | null } | null>(null);
  // Per-target version snapshots for mirrored-section fan-out (audit C1).
  // Captured the first time the user touches a mirror field for that
  // target — same reasoning as the main versionSnapshotRef.
  const targetVersionSnapshotsRef = useRef<Record<string, number | null>>({});
  // T1 (req 5): armed when a save hits a recoverable version_mismatch, so the
  // effect below adopts the reloaded version exactly once. Reset on navigation.
  const resyncPendingRef = useRef(false);
  // The data the form was seeded with. A save sends only the fields the user
  // changed from it, rebased onto the server's current copy (rebaseFormSave).
  const baselineRef = useRef<Record<string, unknown>>({});
  const navKey = `${modelName ?? ''}/${recordId ?? 'new'}`;
  if (existingRecord && versionSnapshotRef.current?.navKey !== navKey) {
    versionSnapshotRef.current = {
      navKey,
      version: existingRecord.version ?? null,
    };
  }
  const versionSnapshot = versionSnapshotRef.current?.version ?? null;
  // T1 (req 5): after THIS form's save hit a recoverable version_mismatch, the
  // store's reload-on-conflict re-fetches the live row and advances
  // existingRecord.version. Adopt that advanced version into the (otherwise
  // frozen) snapshot ONCE so the user's explicit re-save sends the CURRENT
  // version and succeeds — instead of re-sending the stale mount snapshot and
  // wedging. Guarded by resyncPendingRef so an UNRELATED realtime version bump
  // (a concurrent edit the user hasn't tried to save over yet) still surfaces as
  // a conflict rather than being silently adopted.
  useEffect(() => {
    const live = existingRecord?.version ?? null;
    const snap = versionSnapshotRef.current?.version ?? null;
    if (shouldAdoptResync(resyncPendingRef.current, live, snap)) {
      versionSnapshotRef.current = { navKey, version: live };
      resyncPendingRef.current = false;
    }
  }, [existingRecord, navKey]);
  // Audit fix M2: snapshot the model's `updated_at` at form-mount so
  // we can detect "the schema changed while this form was open" on
  // Save. If an admin renamed/added/removed a field via the Builder
  // mid-edit, the form's slugs are stale; saving would either lose
  // the user's work to the now-removed slug or silently write to
  // the new one with the wrong shape. Refusing the save and prompting
  // a reload is the only safe default.
  const [modelUpdatedAtSnapshot, setModelUpdatedAtSnapshot] = useState<string | null>(
    model?.updated_at ?? null,
  );
  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // DHI-BW-4: «حذف» first asks whether another record links to this one; a link found (or a failed lookup) opens the
  // held explanation, not the delete question. A client known to be linked is offered «تقاعد العميل» beside «حذف».
  const [checkingDelete, setCheckingDelete] = useState(false);
  const [heldDelete, setHeldDelete] = useState<HeldDelete | null>(null);
  const [confirmRetire, setConfirmRetire] = useState(false);
  // BW4-RV-2: what the browser holds about records linking to this one, worked out when the records change, not on
  // every keystroke.
  const pageLinkIndex = useMemo(
    () => (model && existingRecord && canDelete ? linkedRecordIndex(model, models, records) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the record's id, not each edit of it
    [model, existingRecord?.id, models, records, canDelete],
  );
  // Open "new client created" popup, set by a caller after a save that
  // auto-created a linked record. Null when no popup is showing.
  const [newLinkedNotice, setNewLinkedNotice] = useState<NewLinkedNotice | null>(null);
  // handleSave stashes the records it just created here (it keeps its boolean
  // contract); the Save callers read it synchronously after the await to decide
  // whether to show the popup or navigate straight away. Reset at each save.
  const justCreatedLinkedRef = useRef<CreatedLinkedRecord[]>([]);
  // Tracks whether the form has unsaved user edits. Used to guard prev/next
  // navigation and the back button with a Save / Discard / Cancel prompt.
  const [isDirty, setIsDirty] = useState(false);
  // Register this form's dirty state into the global unsaved-changes registry so
  // the forced stale-build reload (conflict-storm layer 2) protects real work via
  // the native beforeunload prompt. Keyed per form instance; cleared on unmount.
  const unsavedKeyRef = useRef<string>(`record-form:${Math.random().toString(36).slice(2)}`);
  useEffect(() => {
    setFormUnsaved(unsavedKeyRef.current, isDirty);
  }, [isDirty]);
  useEffect(() => {
    const key = unsavedKeyRef.current;
    return () => setFormUnsaved(key, false);
  }, []);
  // When the user attempts to leave a dirty form, we stash the navigation
  // action here and open the unsaved-changes modal. Null when no exit is
  // pending. Wrapped in `{ run }` so React's setState doesn't invoke the
  // function (setState treats top-level functions as updaters).
  const [pendingExit, setPendingExit] = useState<{ run: () => void } | null>(null);
  // True while the All Projects "Research project" button is firing the
  // Claude Code routine via /api/research-project.
  const [isResearching, setIsResearching] = useState(false);
  // ID of the currently-running custom button (if any). Used to render a
  // spinner on the active button and disable other buttons while it runs.
  const [runningButtonId, setRunningButtonId] = useState<string | null>(null);
  // Open record-form modal triggered by a `create_record` /
  // `find_or_create_record` custom button. Null when no modal is open.
  const [recordModal, setRecordModal] = useState<{
    modelId: string;
    recordId: string | null;
    prefill?: Record<string, unknown>;
  } | null>(null);
  // When a `find_or_create_record` button finds an existing match we no longer
  // force-open it for edit — we ask whether to open the existing record or
  // create a NEW one (e.g. "Register a visit" when the client already has a
  // prior visit but the rep wants to log another). Null when no prompt is open.
  const [findCreatePrompt, setFindCreatePrompt] = useState<{
    modelId: string;
    foundId: string;
    prefill: Record<string, unknown>;
  } | null>(null);
  // Set when a NEW record's duplicate-check value collides with an existing
  // record (model.schema.duplicate_check_field_id). handleSave opens this
  // warn-and-choose modal instead of writing the duplicate. Null when closed.
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null);

  // Smart auto-link + auto-fill primitives. The hooks no-op when no field
  // on this model declares the relevant config, so they're cheap to mount
  // unconditionally for every record form.
  useAutoLink({ model, formData, setFormData });
  useAutoFill({ model, formData, setFormData });
  // Seed dynamic defaults (current user / now) into NEW records on mount.
  useFieldDefaults({ model, isNew, formData, setFormData });

  // Prev/next navigation uses the filtered+sorted list published by
  // RecordListPage. If no nav context is available (e.g. deep-linked into a
  // record), fall back to the full model's insertion order.
  const orderedIds = useMemo(() => {
    if (recordNavContext && model && recordNavContext.modelId === model.id) {
      return recordNavContext.orderedIds;
    }
    return model ? (records[model.id] ?? []).map((r) => r.id) : [];
  }, [recordNavContext, model, records]);
  const currentIndex = recordId ? orderedIds.indexOf(recordId) : -1;
  const prevId = currentIndex > 0 ? orderedIds[currentIndex - 1] ?? null : null;
  const nextId =
    currentIndex >= 0 && currentIndex < orderedIds.length - 1
      ? orderedIds[currentIndex + 1] ?? null
      : null;

  // Reset form when navigating between records. Also re-initialize when the
  // record first becomes available after store hydration — on hard reloads
  // `initialize()` runs after the first render, so the useState initializer
  // captured an empty record and formData would otherwise stay empty.
  useEffect(() => {
    setFormData(existingRecord?.data ?? {});
    baselineRef.current = existingRecord?.data ?? {};
    setMirrorEdits({});
    setShowDelete(false);
    setIsDirty(false);
    setPendingExit(null);
    // Audit fix H5/C1: clear the per-target snapshots on navigation.
    // The main versionSnapshotRef is keyed on navKey and re-captures
    // automatically during render when navKey changes — no reset here.
    targetVersionSnapshotsRef.current = {};
    resyncPendingRef.current = false; // T1 (req 5): drop any pending re-sync on nav
    setModelUpdatedAtSnapshot(model?.updated_at ?? null);
  }, [recordId, modelName, existingRecord?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Summary models: the heavy detail arrives AFTER the initial slim seed
  // (the re-seed effect above keys on existingRecord.id, which doesn't
  // change when detail merges in). When the detail lands, fold its fields
  // into formData WITHOUT disturbing the dirty flag or other form state.
  // If the user hasn't edited yet (not dirty), seed the full data so every
  // heavy field shows. If they HAVE started editing, only fill heavy keys
  // not already present so we never clobber an in-progress edit.
  useEffect(() => {
    if (!isSummary || !summaryDetail?.data) return;
    setFormData((prev) => {
      if (!isDirty) return { ...prev, ...summaryDetail.data };
      const next = { ...prev };
      for (const [k, v] of Object.entries(summaryDetail.data)) {
        if (!(k in next)) next[k] = v;
      }
      return next;
    });
    // The detail is server data, not an edit: it belongs to the baseline.
    baselineRef.current = { ...baselineRef.current, ...summaryDetail.data };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSummary, summaryDetail]);

  // Display-only keys (clients' notes, call transcripts) are not part of the
  // login read (lib/recordHydration.ts): read them when the record opens and,
  // once in, fold them into the form and its baseline — as the summary detail
  // above — without touching a field the user already changed. Until then
  // their fields show as loading (DynamicField), never as empty.
  const displayPending = useDisplayKeysPending(model, isNew ? null : recordId);
  const displayKeys = bootSlimKeys(model?.name);
  const displayKeysIn = !isNew && !!existingRecord && displayKeys.length > 0 && !displayPending;
  useEffect(() => {
    if (!displayKeysIn || !existingRecord) return;
    const server = existingRecord.data;
    const seeded = baselineRef.current;
    const baseline = { ...seeded };
    setFormData((prev) => {
      const next = { ...prev };
      for (const k of displayKeys) {
        if (!sameValue(prev[k], seeded[k])) continue;
        if (k in server) next[k] = server[k];
        else delete next[k];
      }
      return next;
    });
    for (const k of displayKeys) {
      if (k in server) baseline[k] = server[k];
      else delete baseline[k];
    }
    baselineRef.current = baseline;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayKeysIn, existingRecord?.id, existingRecord?.version]);

  // Activity log — fire one "record opened" event per record-mount. The
  // RecordFormPageRoute wrapper in App.tsx remounts on recordId change, so
  // this useEffect runs once per record visit. We only fire for existing
  // records (skip the "new record" form) and only after the record + model
  // have hydrated.
  useEffect(() => {
    if (isNew || !model || !existingRecord) return;
    activityLogger.recordOpened(existingRecord.id, model.id, model, existingRecord);
  }, [model?.id, existingRecord?.id, isNew]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleSections = useMemo(() => {
    if (!model) return [];
    const sorted = [...model.schema.sections].sort((a, b) => a.order - b.order);
    const selectorFieldId = model.schema.section_selector_field_id;
    if (!selectorFieldId) return sorted;
    const selectorField = model.schema.sections
      .flatMap((s) => s.fields)
      .find((f) => f.id === selectorFieldId);
    const selectorValue = selectorField
      ? (formData[selectorField.name] as string[] | undefined) ?? []
      : [];
    // Base sections + mirrored sections always render; others only if picked via selector.
    return sorted.filter((s) => s.is_base || s.is_mirrored || selectorValue.includes(s.id));
  }, [model, formData]);

  // ─── Client Details tab ──────────────────────────────────────────
  // Show a "Client Details" tab when this record either IS a client (so the
  // tab adds the cross-model related-records list to the 360°) or has at
  // least one populated `lookup` field pointing at the clients model.
  // Multi-client-lookup case: surface every populated candidate so the user
  // can switch between them via the `?client=<id>` query param. Default to
  // the first.
  const clientsModelId = useMemo(
    () => models.find((m) => m.name === 'clients')?.id ?? null,
    [models],
  );

  const clientCandidateIds = useMemo<string[]>(() => {
    if (!model) return [];
    if (model.name === 'clients' && existingRecord) return [existingRecord.id];
    if (!clientsModelId) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const sec of model.schema.sections) {
      for (const f of sec.fields) {
        if (f.type !== 'lookup' || f.lookup_model_id !== clientsModelId) continue;
        const v = formData[f.name];
        if (Array.isArray(v)) {
          for (const id of v) {
            if (typeof id === 'string' && id && !seen.has(id)) { seen.add(id); out.push(id); }
          }
        } else if (typeof v === 'string' && v && !seen.has(v)) {
          seen.add(v);
          out.push(v);
        }
      }
    }
    return out;
  }, [model, formData, clientsModelId, existingRecord]);

  // ─── Units tab ───────────────────────────────────────────────────
  // Same logic as the Client Details tab, but for the All Projects model:
  // show a "Units" tab when this record either IS an All Projects record (so
  // the tab lists that project's units) or has at least one populated `lookup`
  // field pointing at the All Projects model. Multi-project case: surface every
  // populated candidate so the user can switch between them via the
  // `?project=<id>` query param. Default to the first.
  const allProjectsModelId = useMemo(
    () => models.find((m) => m.name === 'all_projects')?.id ?? null,
    [models],
  );

  const projectCandidateIds = useMemo<string[]>(() => {
    if (!model) return [];
    if (model.name === 'all_projects' && existingRecord) return [existingRecord.id];
    if (!allProjectsModelId) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const sec of model.schema.sections) {
      for (const f of sec.fields) {
        if (f.type !== 'lookup' || f.lookup_model_id !== allProjectsModelId) continue;
        const v = formData[f.name];
        if (Array.isArray(v)) {
          for (const id of v) {
            if (typeof id === 'string' && id && !seen.has(id)) { seen.add(id); out.push(id); }
          }
        } else if (typeof v === 'string' && v && !seen.has(v)) {
          seen.add(v);
          out.push(v);
        }
      }
    }
    return out;
  }, [model, formData, allProjectsModelId, existingRecord]);

  // ─── Payment Plans tab ───────────────────────────────────────────
  // Shown on a project (all_projects) — the payment-plan overview rolled up
  // from its units — and on a unit — that unit's own priced plans. Gated on
  // real data so the tab doesn't appear on records without plans.
  const hasPaymentPlans = useMemo<boolean>(() => {
    if (!model || !existingRecord) return false;
    const d = existingRecord.data as Record<string, unknown>;
    if (model.name === 'units') return Array.isArray(d.payment_plans) && d.payment_plans.length > 0;
    if (model.name === 'all_projects')
      return Array.isArray(d.payment_plan_schedule) && d.payment_plan_schedule.length > 0;
    return false;
  }, [model, existingRecord]);

  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab =
    tabParam === 'client' && clientCandidateIds.length > 0
      ? 'client'
      : tabParam === 'units' && projectCandidateIds.length > 0
        ? 'units'
        : tabParam === 'marketing' && projectCandidateIds.length > 0 && serviceOn('/api/marketing')
          ? 'marketing'
          : tabParam === 'payments' && hasPaymentPlans
            ? 'payments'
            : 'form';
  const activeClientId = (() => {
    const param = searchParams.get('client');
    if (param && clientCandidateIds.includes(param)) return param;
    return clientCandidateIds[0] ?? null;
  })();
  const activeProjectId = (() => {
    const param = searchParams.get('project');
    if (param && projectCandidateIds.includes(param)) return param;
    return projectCandidateIds[0] ?? null;
  })();

  const tabs = useMemo<RecordTab[]>(() => {
    if (clientCandidateIds.length === 0 && projectCandidateIds.length === 0 && !hasPaymentPlans)
      return [];
    const out: RecordTab[] = [{ id: 'form', label_ar: 'النموذج', label_en: 'Form' }];
    if (clientCandidateIds.length > 0) {
      out.push({
        id: 'client',
        label_ar: 'تفاصيل العميل',
        label_en: 'Client Details',
      });
    }
    if (projectCandidateIds.length > 0) {
      out.push({
        id: 'units',
        label_ar: 'الوحدات',
        label_en: 'Units',
      });
      if (serviceOn('/api/marketing')) {
        out.push({
          id: 'marketing',
          label_ar: 'التسويق',
          label_en: 'Marketing',
        });
      }
    }
    if (hasPaymentPlans) {
      out.push({
        id: 'payments',
        label_ar: 'خطط السداد',
        label_en: 'Payment Plans',
      });
    }
    return out;
  }, [clientCandidateIds, projectCandidateIds, hasPaymentPlans]);

  const handleTabChange = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    // Tabs are mutually exclusive; clear all tab params, then set the picked one.
    sp.delete('tab');
    sp.delete('client');
    sp.delete('project');
    if (next === 'client') {
      sp.set('tab', 'client');
      if (activeClientId) sp.set('client', activeClientId);
    } else if (next === 'units') {
      sp.set('tab', 'units');
      if (activeProjectId) sp.set('project', activeProjectId);
    } else if (next === 'marketing') {
      sp.set('tab', 'marketing');
      if (activeProjectId) sp.set('project', activeProjectId);
    } else if (next === 'payments') {
      sp.set('tab', 'payments');
    }
    setSearchParams(sp, { replace: true });
  };

  // C2: the record's title takes focus when it opens, so a screen reader starts there. Only when focus is on the page
  // itself (the opening button has gone), never taking it from a box the person already tapped into (lesson 1).
  const formShown = !!model && (isNew || !!existingRecord);
  useEffect(() => {
    if (!formShown) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const heading = document.querySelector<HTMLElement>('[data-record-form] .standard-page-top h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }, [formShown, navKey]);

  const handleClientSwitch = (id: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', 'client');
    sp.set('client', id);
    sp.delete('project');
    setSearchParams(sp, { replace: true });
  };

  const handleProjectSwitch = (id: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', 'units');
    sp.set('project', id);
    sp.delete('client');
    setSearchParams(sp, { replace: true });
  };

  const notFoundText = isAr ? 'هذا السجل غير موجود، أو ليس لك أن تراه.' : 'This record does not exist, or it is not yours to see.';
  const missingScreen = (loading: boolean) => (
    <div className={`records-screen${narrow ? ' records-screen--phone' : ''}`} dir={standardDirection(lang)}>
      <PageTop title={isAr ? 'السجل' : 'Record'} phone={narrow} />
      <ScreenState
        status={loading ? 'loading' : 'empty'}
        loading={{ variant: 'record', label: isAr ? 'جارٍ فتح السجل' : 'Opening the record' }}
        empty={{ message: notFoundText, action: { label: isAr ? 'رجوع' : 'Back', onClick: () => navigate(returnTarget) } }}
        failed={{ message: notFoundText, onRetry: () => { window.location.reload(); } }}
      >
        {null}
      </ScreenState>
    </div>
  );

  if (!model) return missingScreen(false);

  // Summary models: when neither the slim store row NOR the fetched full
  // detail is available, show a spinner while the detail fetch is in
  // flight, and a 404 when the row doesn't exist (or RLS hides it). When
  // the slim row IS present we render the form straightaway (cover / title
  // / price); the heavy fields fill in when the detail resolves. Non-
  // summary models never enter these branches.
  if (!isNew && isSummary && !existingRecord) {
    if (summaryNotFound) return missingScreen(false);
    if (summaryLoading) return missingScreen(true);
  }

  // View-scope gate. A record that fails the profile's view_scope is invisible
  // — render the same 404 state as a missing record so the URL never confirms
  // existence. Skip the check while existingRecord is still resolving (e.g.
  // first paint before initialize() drains pending writes) to avoid flicker.
  if (!isNew && existingRecord && !canViewExisting) return missingScreen(false);
  // DF-RV-3: a record that is not in the store once its model has landed (another person's, or gone) is not found; it
  // never shows the new-record title above a blank form. While the app or this model still loads (units come in the
  // second boot wave, DFF-RV-1) it waits.
  if (!isNew && !isSummary && !existingRecord) return missingScreen(modelPending);

  const handleFieldChange = (fieldName: string, value: unknown) => {
    setFormData((prev) => {
      const next = { ...prev, [fieldName]: value };
      applyFollowupAutoStamp(model.name, fieldName, value, next);
      return next;
    });
    setIsDirty(true);
  };

  const handleMirrorFieldChange = (targetRecordId: string, fieldName: string, value: unknown) => {
    setMirrorEdits((prev) => ({
      ...prev,
      [targetRecordId]: { ...(prev[targetRecordId] ?? {}), [fieldName]: value },
    }));
    // Audit fix C1: capture the target's version on first touch only,
    // so realtime echoes between now and Save don't silently advance it
    // past the value we'd want to send as p_expected_version. Stored on
    // a ref so it isn't reset by re-renders or realtime updates.
    if (!(targetRecordId in targetVersionSnapshotsRef.current)) {
      let snapshot: number | null = null;
      for (const list of Object.values(records)) {
        const found = list.find((r) => r.id === targetRecordId);
        if (found) {
          snapshot = found.version ?? null;
          break;
        }
      }
      targetVersionSnapshotsRef.current = {
        ...targetVersionSnapshotsRef.current,
        [targetRecordId]: snapshot,
      };
    }
    setIsDirty(true);
  };

  // Unsaved-changes gate. When the form has pending edits, prompt the user
  // with Save / Discard / Cancel before running `action`. Otherwise run it
  // immediately. Centralized so every exit path (back button, prev, next)
  // goes through the same guard.
  const tryExit = (action: () => void) => {
    if (isDirty) {
      setPendingExit({ run: action });
    } else {
      action();
    }
  };

  const goToRecord = (targetId: string) => {
    tryExit(() => navigate(`/model/${model!.name}/${targetId}`));
  };

  // Fires the Claude Code "Research Project" routine for an All Projects
  // record. Sends the live form values for project name + location URL (so
  // the user can edit + click without saving first). The OAuth token never
  // reaches the browser — /api/research-project forwards with the bearer
  // header from server-side env vars.
  //
  // Field resolution: the All Projects model's schema is user-customizable
  // in the Builder (slugs change, fields get added/removed). We read the
  // location URL via the canonical per-model pointer used by the Maps view —
  // `model.maps_config.location_url_field_id` — and fall back to the seed
  // default `location` slug only when no Maps location field is configured.
  const handleResearchProject = async () => {
    if (!model || !existingRecord) return;
    const allFields = model.schema.sections.flatMap((s) => s.fields);
    const locationFieldId = model.maps_config?.location_url_field_id ?? null;
    const locationField = locationFieldId
      ? allFields.find((f) => f.id === locationFieldId) ?? null
      : null;
    const locationValue = locationField
      ? formData[locationField.name]
      : formData.location;
    const projectName = String(formData.project_name ?? '').trim();
    const location = String(locationValue ?? '').trim();
    if (!projectName) {
      addToast(
        isAr ? 'اسم المشروع مطلوب لبدء البحث' : 'Project name is required to start research',
        'error',
      );
      return;
    }
    if (!location) {
      addToast(
        isAr
          ? 'رابط الموقع مطلوب لبدء البحث — اضبط حقل رابط الموقع في إعدادات الخريطة بالنموذج'
          : 'Location URL is required — set the location URL field in the Maps Builder',
        'error',
      );
      return;
    }

    setIsResearching(true);
    try {
      const session = supabase ? (await supabase.auth.getSession()).data.session : null;
      const authHeader: Record<string, string> = session?.access_token
        ? { Authorization: `Bearer ${session.access_token}` }
        : {};
      const res = await fetch('/api/research-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader },
        body: JSON.stringify({
          project_name: projectName,
          location,
          record_id: existingRecord.id,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ error: res.statusText }));
        const message = errBody?.error ?? `Request failed (${res.status})`;
        addToast(
          isAr ? `فشل بدء البحث: ${message}` : `Research failed: ${message}`,
          'error',
        );
        return;
      }
      const okBody = (await res.json().catch(() => null)) as
        | { rows_added?: number; project_name?: string; sources?: string[] }
        | null;
      const rowCount = okBody?.rows_added ?? 0;
      addToast(
        isAr
          ? `تم بحث "${projectName}" — أضيفت ${rowCount} صف لجدول دراسة 2 كيلو`
          : `Researched "${projectName}" — added ${rowCount} rows to the 2 km study`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(
        isAr ? `فشل بدء البحث: ${msg}` : `Research failed: ${msg}`,
        'error',
      );
    } finally {
      setIsResearching(false);
    }
  };

  /**
   * Fire one of the model's user-configured custom buttons. Dispatches on
   * the action type:
   *
   *   - `trigger_workflow` → POST /api/run-button-workflow (Paseet flow).
   *   - `generate_design`  → POST /api/marketing/generate (two-phase
   *     Higgsfield orchestration on marketing_operations records).
   *   - `analyze_reel`      → POST /api/analyze-reel (clean + analyze one
   *     competitor reel transcript on the Competitor Library).
   *   - `ai_call`           → POST /api/retell/create-call (AI voice agent
   *     calls the customer phone on this record via the Hatif SIP trunk).
   *
   * After either succeeds we re-read the record via `unified_records` so
   * the form reflects whatever the server wrote without a full reload.
   */
  const handleCustomButtonClick = async (button: CustomButton): Promise<void> => {
    if (!model || !existingRecord) return;
    setRunningButtonId(button.id);
    try {
      const session = supabase ? (await supabase.auth.getSession()).data.session : null;
      const authHeader: Record<string, string> = session?.access_token
        ? { Authorization: `Bearer ${session.access_token}` }
        : {};

      if (button.action.type === 'trigger_workflow') {
        if (!button.action.workflow_id) {
          addToast(
            isAr ? 'هذا الزر لم يربط بأي سير عمل بعد' : 'This button is not connected to any workflow yet',
            'error',
          );
          return;
        }
        const res = await fetch('/api/run-button-workflow', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader },
          body: JSON.stringify({
            record_id: existingRecord.id,
            button_id: button.id,
          }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({ error: res.statusText }));
          addToast(
            isAr
              ? `فشل تنفيذ الزر: ${errBody?.error ?? `(${res.status})`}`
              : `Button failed: ${errBody?.error ?? `(${res.status})`}`,
            'error',
          );
          return;
        }
        const okBody = (await res.json().catch(() => null)) as
          | { ran?: number; mappings_applied?: number; skipped?: number }
          | null;
        const updated = okBody?.mappings_applied ?? 0;
        addToast(
          isAr
            ? updated > 0
              ? `تم — تم تحديث ${updated} حقل من رد بسيط`
              : 'تم تنفيذ الزر بدون تغييرات على السجل'
            : updated > 0
              ? `Done — ${updated} field${updated === 1 ? '' : 's'} updated from Paseet`
              : 'Button ran with no record changes',
          'success',
        );
      } else if (button.action.type === 'create_record') {
        // Open RecordFormModal with a blank new record, prefilled per the
        // action's mapping. No server call — the workflow engine isn't
        // involved here. The modal's own save flow goes through the
        // store's saveRecord (record_save RPC).
        const prefill = buildCreatePrefill(button.action, formData);
        setRecordModal({
          modelId: button.action.target_model_id,
          recordId: null,
          prefill,
        });
        return;
      } else if (button.action.type === 'find_or_create_record') {
        // Look up the latest matching record. If found, open it for edit.
        // If not (or the trigger record lacks the search criteria), open
        // a blank create with prefill. Errors during the search are
        // surfaced and we abort — better than silently falling through
        // to "create new" which could create a duplicate.
        let searchFailed = false;
        const found = await findLatestMatch(
          button.action,
          formData,
          (msg) => {
            searchFailed = true;
            addToast(
              isAr ? `تعذر البحث عن السجل: ${msg}` : `Search failed: ${msg}`,
              'error',
            );
          },
        );
        if (searchFailed) return;
        if (found) {
          // Don't force-edit the match — let the user choose "open existing" or
          // "create new". The new record stays prefilled from the trigger record,
          // exactly like the not-found path below.
          setFindCreatePrompt({
            modelId: button.action.target_model_id,
            foundId: found.id,
            prefill: buildPrefill(button.action.prefill, formData),
          });
        } else {
          setRecordModal({
            modelId: button.action.target_model_id,
            recordId: null,
            prefill: buildPrefill(button.action.prefill, formData),
          });
        }
        return;
      } else if (button.action.type === 'generate_design') {
        // Pre-flight validation. The orchestrator re-checks server-side,
        // but failing fast here avoids a round-trip and surfaces clearer
        // error messages. Required: project, template, raw_photo.
        const missing: string[] = [];
        if (!formData.project) missing.push(isAr ? 'المشروع' : 'project');
        const tplsRaw = formData.templates;
        const tplsArr = Array.isArray(tplsRaw) ? (tplsRaw as unknown[]).filter((x) => typeof x === 'string') : [];
        if (tplsArr.length === 0) missing.push(isAr ? 'القوالب (اختر واحداً على الأقل)' : 'templates (pick at least one)');
        if (!formData.raw_photo) missing.push(isAr ? 'الصورة الخام' : 'raw photo');
        if (missing.length > 0) {
          addToast(
            isAr
              ? `أكمل الحقول التالية أولاً: ${missing.join('، ')}`
              : `Fill in first: ${missing.join(', ')}`,
            'error',
          );
          return;
        }
        const res = await fetch('/api/marketing/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader },
          body: JSON.stringify({
            record_id: existingRecord.id,
            model_id: model.id,
          }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({ error: res.statusText }));
          addToast(
            isAr
              ? `فشل توليد التصميم: ${errBody?.error ?? `(${res.status})`}`
              : `Design generation failed: ${errBody?.error ?? `(${res.status})`}`,
            'error',
          );
          return;
        }
        addToast(
          isAr
            ? 'بدأ توليد التصميم — ستظهر النتائج تلقائياً'
            : 'Design generation started — results will appear automatically',
          'success',
        );
      } else if (button.action.type === 'analyze_reel') {
        // Clean + analyze one competitor reel. Pre-flight: needs a raw
        // transcript in `content`. The endpoint runs synchronously (one
        // ~10–30s Anthropic call) and writes the cleaned transcript +
        // analysis fields before responding, so the shared re-read below
        // picks them up.
        const contentVal = formData.content;
        if (typeof contentVal !== 'string' || contentVal.trim().length < 20) {
          addToast(
            isAr ? 'لا يوجد نص لتحليله في هذا السجل' : 'This record has no transcript to analyze',
            'error',
          );
          return;
        }
        const res = await fetch('/api/analyze-reel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader },
          body: JSON.stringify({
            record_id: existingRecord.id,
            model_id: model.id,
          }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({ error: res.statusText }));
          addToast(
            isAr
              ? `فشل التنظيف والتحليل: ${errBody?.error ?? `(${res.status})`}`
              : `Clean & analyze failed: ${errBody?.error ?? `(${res.status})`}`,
            'error',
          );
          return;
        }
        addToast(
          isAr ? 'تم تنظيف النص وتحليله' : 'Transcript cleaned and analyzed',
          'success',
        );
      } else if (button.action.type === 'ai_call') {
        // AI voice agent (Retell over the Hatif SIP trunk) calls the customer
        // on this record. The server resolves the phone from the record and
        // stamps metadata.client_record_id, so when the call completes the
        // webhook writes a phone_calls record already linked back here. No
        // re-read needed — the call result arrives minutes later via its own
        // pipeline, not on this record.
        const res = await fetch('/api/retell/create-call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader },
          body: JSON.stringify({
            record_id: existingRecord.id,
            model_id: model.id,
            ...(button.action.phone_field ? { phone_field: button.action.phone_field } : {}),
          }),
        });
        const resBody = (await res.json().catch(() => null)) as
          | { error?: string; to_number?: string }
          | null;
        if (!res.ok) {
          addToast(
            isAr
              ? `فشل بدء المكالمة: ${resBody?.error ?? `(${res.status})`}`
              : `AI call failed to start: ${resBody?.error ?? `(${res.status})`}`,
            'error',
          );
          return;
        }
        addToast(
          isAr
            ? `المساعد الذكي يتصل الآن بـ ${resBody?.to_number ?? ''} — ستظهر المكالمة في سجل المكالمات بعد انتهائها`
            : `AI agent is calling ${resBody?.to_number ?? ''} — the call will appear in Call History once it ends`,
          'success',
        );
        return;
      } else {
        addToast(
          isAr ? 'إجراء الزر غير مدعوم' : 'Unsupported button action',
          'error',
        );
        return;
      }

      // Refresh the record's data from Supabase so the form picks up
      // anything the workflow wrote — without a full page reload.
      // Reads go through `unified_records`, the UNION of the JSONB
      // `records` table and each frozen model's `<name>_v` view, so
      // the right data is fetched whether the model has been frozen or
      // not.
      if (supabase) {
        const { data: fresh } = await supabase
          .from('unified_records')
          .select('data')
          .eq('id', existingRecord.id)
          .single();
        if (fresh && fresh.data) {
          setFormData(fresh.data as Record<string, unknown>);
          baselineRef.current = fresh.data as Record<string, unknown>;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(isAr ? `فشل تنفيذ الزر: ${msg}` : `Button failed: ${msg}`, 'error');
    } finally {
      setRunningButtonId(null);
    }
  };

  // Saves the record. Returns true on success so callers can decide what to
  // do next (the toolbar Save button navigates to the list; the unsaved-
  // changes modal's "Save & Exit" runs the deferred prev/next/back target).
  // Returns false on any validation or conflict failure — handleSave has
  // already toasted the user in that case.
  /** RV-2: what the save came to — 'saved' (the server took it), 'queued' (kept on this device) or false. */
  const handleSave = async (): Promise<'saved' | 'queued' | false> => {
    // Reset the per-save "records I just created" stash (read by the Save
    // callers after the await to drive the new-client popup).
    justCreatedLinkedRef.current = [];
    setFailure(null);
    // Audit fix M2: refuse to save if the schema changed under us.
    // The form's slugs / required-field map / lookup config are bound
    // to the model state at mount. If an admin edited the model mid-form
    // we'd silently write to a stale slug or to a field that no longer
    // exists. Tell the user to reload before proceeding.
    if (modelUpdatedAtSnapshot && model.updated_at && model.updated_at !== modelUpdatedAtSnapshot) {
      fail(
        isAr
          ? 'تم تعديل بنية النموذج أثناء فتح هذه الصفحة. حدّث الصفحة قبل الحفظ لتجنّب فقدان البيانات.'
          : 'The model schema changed while this form was open. Reload before saving to avoid losing data.');
      return false;
    }
    // Summary models: refuse to save an EXISTING record until the heavy
    // detail has merged into formData. The in-memory store row is SLIM; if
    // we saved with only the slim fields the full data->>'data' write would
    // drop description / image_urls / video_urls / etc. Block until detail
    // resolves (it fetches on open and lands within ~one round-trip).
    if (!isNew && isSummary && (summaryLoading || !summaryDetail)) {
      fail(
        isAr
          ? 'لا تزال تفاصيل السجل قيد التحميل — انتظر لحظة قبل الحفظ لتجنّب فقدان الحقول.'
          : 'Record details are still loading — wait a moment before saving to avoid losing fields.');
      return false;
    }
    // 1. Validate required fields on this record (skip derived mirror fields).
    const allFields = model.schema.sections
      .filter((s) => !s.is_mirrored)
      .flatMap((s) => s.fields);
    if (model.name === 'units') {
      const error = componentCountError(formData.unit_component_counts,
        allFields.find(field => field.name === 'unit_components')?.options?.map(option => option.value) ?? [], isAr);
      if (error) { fail(error); return false; }
    }
    // A required lookup that a save-time deferred create will fill (phone →
    // client_id) counts as satisfied — otherwise a phone-first appointment for
    // a brand-new client would be blocked by the required client_id before
    // createMissingLinkedRecords ever runs. When there's no creatable source
    // value the lookup is NOT in this set, so the required check still applies.
    const deferredLookupNames = pendingOnSaveLookupNames(model, formData);
    const missing = allFields.filter((f) => {
      if (!f.required) return false;
      if (f.type === 'mirror') return false;
      if (deferredLookupNames.has(f.name)) return false;
      // An unconditionally hidden field isn't rendered, so it can't block save.
      if (f.hidden) return false;
      // A field hidden by its `visible_when` rule can't be filled, so it must
      // not block the save (mirrors the form, which doesn't render it).
      if (!isFieldVisible(f, formData, model)) return false;
      const val = formData[f.name];
      if (f.type === 'lookup' && f.is_multi) {
        return !Array.isArray(val) || val.length === 0;
      }
      if (f.type === 'multi_link') {
        return !Array.isArray(val) || (val as unknown[]).every((x) => typeof x !== 'string' || x.trim() === '');
      }
      return val === undefined || val === null || val === '';
    });

    if (missing.length > 0) {
      const label = isAr ? missing[0]!.label_ar : missing[0]!.label_en;
      fail(`${isAr ? 'الحقل مطلوب: ' : 'Required field: '}${label}`);
      return false;
    }

    // 2. Validate required fields inside mirrored sections (using overlaid effective values).
    for (const section of model.schema.sections) {
      if (!section.is_mirrored) continue;
      const res = resolveSectionMirror(section, formData, model, records, models);
      if (res.status !== 'ok' || !res.sourceSection || !res.targetRecord) continue;
      const targetId = res.targetRecord.id;
      const overlay = mirrorEdits[targetId] ?? {};
      const effective = { ...res.targetRecord.data, ...overlay };
      const missingMirror = res.sourceSection.fields.filter((f) => {
        if (!f.required) return false;
        if (f.type === 'mirror') return false;
        const val = effective[f.name];
        if (f.type === 'lookup' && f.is_multi) {
          return !Array.isArray(val) || val.length === 0;
        }
        if (f.type === 'multi_link') {
          return !Array.isArray(val) || (val as unknown[]).every((x) => typeof x !== 'string' || x.trim() === '');
        }
        return val === undefined || val === null || val === '';
      });
      if (missingMirror.length > 0) {
        const label = isAr ? missingMirror[0]!.label_ar : missingMirror[0]!.label_en;
        fail(`${isAr ? 'الحقل مطلوب في السجل المرتبط: ' : 'Required field on linked record: '}${label}`);
        return false;
      }
    }

    // 2b. Validate required fields inside multi-target section_mirror overlays.
    // Fires on research comparison edits — each target record's required fields
    // are validated against the effective (record.data + pendingOverlay) state.
    for (const section of model.schema.sections) {
      for (const fld of section.fields) {
        if (fld.type !== 'section_mirror') continue;
        const multi = resolveSectionMirrorFieldMulti(fld, formData, model, records, models);
        if (multi.status !== 'ok') continue;
        for (const t of multi.targets) {
          if (!t.targetRecord) continue;
          const overlay = mirrorEdits[t.id] ?? {};
          if (Object.keys(overlay).length === 0) continue; // nothing edited for this target
          const effective = { ...t.targetRecord.data, ...overlay };
          const missingOverlay = multi.includedFields.filter((f) => {
            if (!f.required) return false;
            if (f.type === 'mirror') return false;
            if (!multi.syncFieldNames.has(f.name)) return false; // only validate what will actually sync back
            if (!(f.name in overlay)) return false; // only validate edits the user made
            const val = effective[f.name];
            if (f.type === 'lookup' && f.is_multi) {
              return !Array.isArray(val) || val.length === 0;
            }
            return val === undefined || val === null || val === '';
          });
          if (missingOverlay.length > 0) {
            const label = isAr ? missingOverlay[0]!.label_ar : missingOverlay[0]!.label_en;
            fail(`${isAr ? 'الحقل مطلوب في السجل المرتبط: ' : 'Required field on linked record: '}${label}`);
            return false;
          }
        }
      }
    }

    // 2c. Duplicate-check (create only). If this model declares a
    //     duplicate_check_field_id and we're creating a NEW record whose value
    //     for that field already matches an existing record, stop and let the
    //     user decide — fix the value, or open the existing record. Runs BEFORE
    //     any side-effecting save (mirror fan-out / linked-record creation) so
    //     an aborted save leaves nothing half-written. This enforces on the
    //     form what the Import wizard already enforces on import; the other
    //     create paths (createMissingLinkedRecords, useAutoLink) already link
    //     to an existing match instead of duplicating.
    if (isNew) {
      const dup = findDuplicateRecord(model, formData, records[model.id] ?? []);
      if (dup) {
        setDuplicateMatch(dup);
        return false;
      }
    }

    // 3. Fan-out: save each edited target record first.
    //
    // Audit fix C1 — atomicity & concurrency:
    // - We AWAIT each fan-out save (was fire-and-forget).
    // - We pass the per-target snapshot version (captured the first
    //   time the user touched a mirror field for that target).
    // - On `conflict`, abort the whole save: showing the user a "saved"
    //   toast while a linked record is half-applied is a worse outcome
    //   than asking them to reload.
    for (const [targetId, overlay] of Object.entries(mirrorEdits)) {
      if (!overlay || Object.keys(overlay).length === 0) continue;
      // Find which model this target lives under by scanning records.
      let hostModelId: string | null = null;
      let target = null as (typeof records)[string][number] | null;
      for (const [modelId, list] of Object.entries(records)) {
        const found = list.find((r) => r.id === targetId);
        if (found) {
          hostModelId = modelId;
          target = found;
          break;
        }
      }
      if (!hostModelId || !target) {
        fail(isAr ? 'تعذّر حفظ السجل المرتبط: تم حذفه.' : 'Could not save linked record: it was deleted.');
        return false;
      }
      const updatedTarget = {
        ...target,
        data: { ...target.data, ...overlay },
        updated_at: new Date().toISOString(),
      };
      const targetExpectedVersion =
        targetId in targetVersionSnapshotsRef.current
          ? targetVersionSnapshotsRef.current[targetId] ?? null
          : null;
      const targetResult = await saveRecord(updatedTarget, {
        expectedVersion: targetExpectedVersion,
      });
      if (targetResult.status === 'conflict') {
        fail(saveConflictText(targetResult, isAr, true));
        return false;
      }
      // `queued` is OK: the local state still reflects the user's
      // intent and the retry queue will replay on the next reload.
    }

    // 3b. Save-time linked-record creation. For visits this turns a typed
    //     phone + name with no matching client into a brand-new client, linked
    //     via client_id — but only now, at commit, so a half-typed phone never
    //     spawns a stray client (createMissingLinkedRecords + the phone field's
    //     auto_link_create_timing:'on_save'). Runs after validation so we never
    //     create for an invalid form, and before the parent save so the link is
    //     attached in a single write.
    const dataToSave: Record<string, unknown> = { ...formData };
    const { patch: linkedPatch, created: createdLinked, failed: linkedFailure } = await createMissingLinkedRecords({
      model,
      formData: dataToSave,
      records,
      saveRecord,
    });
    if (linkedFailure) {
      // The linked record was not created (refused, or saving is stopped): this record is not
      // saved pointing at it, and the form keeps what was typed. A linked record created before
      // it in this Save exists, so the form keeps its link (the next Save uses it, no second
      // create) and the message names it.
      if (Object.keys(linkedPatch).length > 0) setFormData((prev) => ({ ...prev, ...linkedPatch }));
      fail(linkedCreateFailureText(linkedFailure, createdLinked, isAr));
      return false;
    }
    if (Object.keys(linkedPatch).length > 0) {
      Object.assign(dataToSave, linkedPatch);
      setFormData((prev) => ({ ...prev, ...linkedPatch }));
    }

    // 4. Save this record. An existing record is rebased first: read its
    //    current copy and version, and apply only the fields this form changed
    //    (rebaseFormSave). The server writes to open records — call taps, the
    //    Maqsam call link — and sending the stale copy at the opening version
    //    failed as "edited by another user". A field the server also changed
    //    is a real concurrent edit and still stops the save. If the read fails
    //    the save falls back to the form-mount version snapshot (audit H5).
    let saveData = dataToSave;
    let expectedVersion = versionSnapshot;
    if (existingRecord && supabase) {
      const { data: current } = await supabase.from('unified_records').select('data, version').eq('id', existingRecord.id).maybeSingle();
      if (current?.data && typeof current.version === 'number') {
        const rebased = rebaseFormSave(baselineRef.current, dataToSave, current.data as Record<string, unknown>);
        if (!rebased.ok) {
          const labels = rebased.fields.map((name) => {
            const field = allFields.find((f) => f.name === name);
            return field ? (isAr ? field.label_ar : field.label_en) : name;
          }).join('، ');
          fail(
            (isAr
              ? `عدّل مستخدم آخر نفس الحقول (${labels}) أثناء فتح السجل — حدّث الصفحة لمشاهدة التغييرات قبل الحفظ.`
              : `Another user changed the same fields (${labels}) while this record was open — reload to see their changes before saving.`)
              // A linked record this Save created exists and stays linked in the form.
              + linkedCreatedClause(createdLinked, isAr));
          return false;
        }
        saveData = rebased.data;
        expectedVersion = current.version;
      }
    }
    const record = {
      id: existingRecord?.id ?? uuid(),
      model_id: model.id,
      data: saveData,
      created_at: existingRecord?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const result = await saveRecord(record, { expectedVersion });
    if (result.status === 'conflict') {
      // req 5: only a recoverable version_mismatch arms the one-shot re-sync;
      // storm_blocked/wedged/hard_stop are terminal (the tab is reloading) and
      // must NOT re-arm a retry.
      if (result.kind === 'version_mismatch') resyncPendingRef.current = true;
      // A save the database refused (a permission, a rule, the file guard) says why, in the
      // person's language; only a version conflict speaks of another user's edit. A linked record
      // this Save created (a new client from the typed phone) exists, stays linked in the form for
      // the next Save, and is named, since its "created" popup comes only after a saved record.
      fail(saveConflictText(result, isAr) + linkedCreatedClause(createdLinked, isAr));
      return false;
    }
    setIsDirty(false);
    baselineRef.current = saveData;
    if (existingRecord && expectedVersion !== versionSnapshot) {
      // Saved over a newer server copy: show it, and bring the store up to the
      // server's version for other writers.
      setFormData(saveData);
      void useAppStore.getState().refreshRecordById(existingRecord.id);
    }
    // Hand any linked records created during this save (e.g. a new client
    // auto-created from a typed phone+name) to the Save callers via a ref, so
    // they can show the "new client created" popup and defer the post-save
    // navigation until the user dismisses it.
    justCreatedLinkedRef.current = createdLinked;
    // A saved record shows «تم الحفظ» on the Save button (P5.1); a queued one is not visible anywhere yet, so it is
    // said (P5.5).
    if (result.status === 'queued') {
      addToast(
        isAr
          ? 'تم الحفظ محلياً — سيُزامن مع الخادم عند توفر الاتصال.'
          : 'Saved locally — will sync to the server when the connection is back.',
        'info',
      );
    }
    return result.status === 'queued' ? 'queued' : 'saved';
  };

  // Save & Exit: runs handleSave, and if it succeeds, runs the deferred
  // navigation the user originally attempted (back to list, prev record,
  // or next record). If save fails (validation, conflict, etc.) handleSave
  // toasts the user and we leave the modal open so they can fix it.
  const handleSaveAndExit = async () => {
    const exit = pendingExit;
    const ok = await handleSave();
    // C3: a refused save closes the prompt, so the reason (brought into view on the page) can be read and fixed.
    setPendingExit(null);
    if (!ok) return;
    // RV-2: «تم الحفظ» only for a save the server took; a queued one was already said honestly by handleSave.
    if (ok === 'saved') addToast(t('toast.saved'), 'success');
    const runExit = () => (exit ? exit.run() : leave({ replace: true }));
    const created = justCreatedLinkedRef.current;
    if (created.length > 0) {
      setNewLinkedNotice({ records: created, onContinue: runExit });
    } else {
      runExit();
    }
  };

  const handleDiscardAndExit = () => {
    const exit = pendingExit;
    setIsDirty(false);
    setPendingExit(null);
    exit?.run();
  };

  // "New client created" popup — Continue runs the deferred post-save
  // navigation; View Client opens the freshly-created client instead.
  const dismissNewLinkedNotice = () => {
    const cont = newLinkedNotice?.onContinue;
    setNewLinkedNotice(null);
    cont?.();
  };
  const viewNewLinked = () => {
    const notice = newLinkedNotice;
    setNewLinkedNotice(null);
    const rec = notice?.records[0];
    const tm = rec ? models.find((m) => m.id === rec.modelId) : null;
    if (rec && tm) {
      navigate(`/model/${tm.name}/${rec.id}`);
    } else {
      notice?.onContinue?.();
    }
  };

  // DHI-BW-4: the record the browser holds that links to this one, if any: «حذف» is held with its name.
  const knownLinks = existingRecord ? pageLinkIndex?.get(existingRecord.id) : undefined;
  const knownLinked = knownLinks ? knownLinkCheck(knownLinks, models, records, isAr) : null;
  // BW4-UI-1: retire is advised only where it is open: a client this person may change and not retired yet.
  const retireState = retireStateOf(model, existingRecord, canEditExisting);
  const followupsModelIdForRetire = models.find((m) => m.name === 'followups')?.id;
  const openFollowupsOnRetire = existingRecord && followupsModelIdForRetire
    ? (records[followupsModelIdForRetire] ?? []).filter((r) => cancelledOnRetire(r.data ?? {}, existingRecord.id)).length
    : 0;
  // The linked-record check (the browser's records, then the server) comes before the delete question.
  const requestDelete = async () => {
    if (!existingRecord || checkingDelete || salesRouted(model, existingRecord) || knownLinked) return;
    setCheckingDelete(true);
    try {
      const check = await findLinkedRecord(model, existingRecord.id, models, records, isAr, pageLinkIndex ?? undefined);
      if (check.kind === 'none') setShowDelete(true);
      else setHeldDelete({ record: existingRecord, check });
    } finally {
      setCheckingDelete(false);
    }
  };
  /** Retire instead of delete (clients): the store's retireClient, as the client page's «تقاعد»; the page stays. */
  const retireInstead = async () => {
    if (!existingRecord) return;
    const result = await useAppStore.getState().retireClient(existingRecord.id);
    if (result?.status !== 'saved') throw new UserFacingError(retireFailureText(result, lang));
    addToast(RETIRE_TEXT[lang].retiredDone(recordPageTitle(model, existingRecord, isAr, { models, records })), 'success');
  };

  // DG-BW-3, DG-RV-3, DG-RV-4: the server deletes first; the question stays open and busy until it answers. Only a
  // confirmed delete leaves the page; a refusal or no answer changes nothing and is said in the question, naming the
  // record, and the page stays.
  const handleDelete = async () => {
    if (existingRecord) {
      setDeleting(true);
      try {
        const outcome = await deleteRecordConfirmed(model, existingRecord, { models, records, isAr, index: pageLinkIndex ?? undefined });
        if (outcome.kind !== 'deleted') {
          const linked = knownLinked?.first ?? null;
          throw new UserFacingError(deleteFailureText(outcome, recordPageTitle(model, existingRecord, isAr, { models, records }), isAr, linked, { state: retireState, modelName: model.name }));
        }
      } finally {
        setDeleting(false);
      }
      addToast(DELETE_TEXT[lang].deleted(recordPageTitle(model, existingRecord, isAr, { models, records })), 'success');
    }
    setShowDelete(false);
    // BW-4: back to the list with its search (history.back() when the list opened this record), else the record's
    // page is replaced — never a second list entry.
    leave({ replace: true });
  };

  // `site_settings` is a settings-only singleton reached from the Settings
  // hub (Website Settings card). It has no meaningful list view — navigating
  // to /model/site_settings just redirects back here — so its exits return
  // to the Settings hub instead, and we show the shared "← Settings" link.
  const isSettingsOnly = model.name === 'site_settings';
  // The back button and the post-save / delete exits return to the page the
  // user came from — e.g. the project page whose Units tab opened this unit, or
  // the workspace section that listed it — else the model's workspace home
  // (lib/navigation/returnOrigin). The site_settings singleton returns to the
  // Settings hub unless its opener passed an explicit return address.
  const exitTarget = isSettingsOnly
    ? readReturnAddress(location.search, location.state) ?? '/settings'
    : returnTarget;

  // "Edit at source" header buttons — when this model embeds another record's
  // sections as mirrors via a single-select lookup (e.g. Our Projects mirrors
  // the linked All Projects record read-only), offer to open the source
  // record's own form. The page trail remembers this page's exact URL (incl.
  // the ?tab= params), so the source form's back button AND its post-save exit
  // return HERE. Covers both mirror
  // mechanisms — section-level (section.is_mirrored) and field-level
  // (type 'section_mirror') — with one button per distinct sibling lookup.
  // Hidden on /new: returning to a draft URL after the round-trip would land
  // on an empty form.
  const mirrorEditTargets = (() => {
    if (isNew) return [];
    const allFields = model.schema.sections.flatMap((s) => s.fields);
    const viaLookupIds = [
      ...model.schema.sections
        .filter((s) => s.is_mirrored && s.mirror_via_lookup_field_id)
        .map((s) => s.mirror_via_lookup_field_id as string),
      ...allFields
        .filter((f) => f.type === 'section_mirror' && f.section_mirror_via_lookup_field_id)
        .map((f) => f.section_mirror_via_lookup_field_id as string),
    ];
    const targets: { key: string; label: string; path: string }[] = [];
    for (const lookupId of [...new Set(viaLookupIds)]) {
      const lookup = allFields.find((f) => f.id === lookupId);
      if (!lookup || lookup.type !== 'lookup' || lookup.is_multi || !lookup.lookup_model_id) continue;
      const targetModel = models.find((m) => m.id === lookup.lookup_model_id);
      if (!targetModel) continue;
      const selected = formData[lookup.name];
      if (typeof selected !== 'string' || !selected.trim()) continue;
      targets.push({
        key: lookup.id,
        label: t('records.edit_linked_record', {
          name: (isAr ? lookup.label_ar : lookup.label_en) || lookup.name,
        }),
        path: `/model/${targetModel.name}/${selected}`,
      });
    }
    return targets;
  })();

  // Lesson 2: back goes exactly where its label says. history.back() only when the page before is that target
  // (the list that opened this record, with its filters and scroll); otherwise the target opens directly. C1: after
  // a save or a delete the form's own entry is replaced, so Back never returns to it.
  const cameFrom = (location.state as { recordsFrom?: unknown } | null)?.recordsFrom;
  const leave = (options: { replace?: boolean } = {}) => {
    if (typeof cameFrom === 'string' && cameFrom === exitTarget && canReturn()) {
      window.history.back();
      return;
    }
    navigate(exitTarget, { replace: options.replace });
  };
  const listPath = `/model/${model.name}`;
  const exitPath = exitTarget.split('?')[0];
  const modelLabel = isAr ? model.label_ar : model.label_en;
  const backLabel = isSettingsOnly
    ? (isAr ? 'الإعدادات' : 'Settings')
    : exitPath === listPath ? modelLabel : (isAr ? 'رجوع' : 'Back');
  const Back = backIcon(standardDirection(lang));
  const title = recordPageTitle(model, isNew ? null : existingRecord, isAr, { models, records });

  const saveButton = !readOnly ? (
    <Button
      fullWidth={narrow}
      busy={saving}
      result={savedExit ? 'saved' : undefined}
      onResultEnd={() => {
        const exit = savedExit;
        setSavedExit(null);
        exit?.();
      }}
      onClick={async () => {
        if (saving || savedExit) return;
        setSaving(true);
        let ok: 'saved' | 'queued' | false = false;
        try {
          ok = await handleSave();
        } finally {
          setSaving(false);
        }
        if (!ok) return;
        const created = justCreatedLinkedRef.current;
        if (created.length > 0) {
          // Auto-created a client — show the popup, then leave on dismiss.
          setNewLinkedNotice({ records: created, onContinue: () => leave({ replace: true }) });
        } else if (ok === 'saved') {
          setSavedExit(() => () => leave({ replace: true }));
        } else {
          // Queued: handleSave said it is kept on this device; the button does not claim «تم الحفظ».
          leave({ replace: true });
        }
      }}
    >
      {t('common.save')}
    </Button>
  ) : null;

  const customButtons = existingRecord ? (model.schema.custom_buttons ?? [])
    .filter((b: CustomButton) => b.enabled !== false && b.locations.includes('record_form') && customButtonOn(b.action.type))
    .filter((b: CustomButton) => isButtonVisible(currentUserId, users, profiles, b.id, previewProfileId)) : [];

  const actions = (
    <div className="records-tools">
      {!isNew && (
        <>
          <IconButton
            label={t('records.previous_record')}
            icon={lang === 'ar' ? <ChevronRight /> : <ChevronLeft />}
            disabled={!prevId}
            onClick={() => prevId && goToRecord(prevId)}
          />
          <IconButton
            label={t('records.next_record')}
            icon={lang === 'ar' ? <ChevronLeft /> : <ChevronRight />}
            disabled={!nextId}
            onClick={() => nextId && goToRecord(nextId)}
          />
        </>
      )}
      {/* Open the record a mirrored section reads from (e.g. Our Projects → "Edit Project"). Goes through tryExit so
       *  unsaved local edits get the Save / Discard / Cancel prompt before leaving. */}
      {mirrorEditTargets.map((target) => (
        <Button key={target.key} tone="secondary" icon={<SquarePen />} onClick={() => tryExit(() => navigate(target.path))}>
          {target.label}
        </Button>
      ))}
      {model.name === 'all_projects' && existingRecord && serviceOn('/api/research-project') && (
        <Button tone="secondary" icon={<Sparkles />} busy={isResearching} onClick={() => void handleResearchProject()}>
          {isResearching ? t('records.research_project_running') : t('records.research_project')}
        </Button>
      )}
      {/* User-configured custom buttons attached to this model: opted into the record_form location, not disabled,
       *  and not hidden by the active profile's hidden_button_ids deny-list. Hidden on /new (no record to act on). */}
      {customButtons.map((btn: CustomButton) => {
        const ButtonIcon = resolveLucideIcon(btn.icon);
        const running = runningButtonId === btn.id;
        const label = (isAr ? btn.label_ar : btn.label_en) || btn.id;
        return (
          <Button
            key={btn.id}
            tone="secondary"
            busy={running}
            disabled={runningButtonId !== null && !running}
            // The Builder's colour marks the icon; the words keep the standard's readable colour.
            icon={<ButtonIcon style={btn.color ? { color: btn.color } : undefined} />}
            onClick={() => void handleCustomButtonClick(btn)}
          >
            {label}
          </Button>
        );
      })}
      {!isNew && canDelete && existingRecord && knownLinked && retireState === 'offer' && (
        // DHI-BW-4: a client other records link to is retired instead, as the client page's «تقاعد» does it.
        <Button tone="secondary" icon={<Archive aria-hidden="true" />} data-retire-instead onClick={() => setConfirmRetire(true)}>
          {RETIRE_TEXT[lang].retireAction}
        </Button>
      )}
      {!isNew && canDelete && (
        // DG-RV-2a: a follow-up sales routing assigned cannot be deleted (the allocation record holds it): held here
        // with the reason, as on the list. DHI-BW-4: so is a record another record links to, naming it.
        <Button
          tone="secondary"
          icon={<Trash2 />}
          busy={checkingDelete}
          disabledReason={existingRecord && salesRouted(model, existingRecord) ? DELETE_TEXT[lang].routed
            : knownLinked ? DELETE_TEXT[lang].linkedHeld(knownLinked.first, retireState, model.name, knownLinked.links) : undefined}
          data-record-delete
          onClick={() => { void requestDelete(); }}
        >
          {t('common.delete')}
        </Button>
      )}
    </div>
  );

  const clientSwitcher = activeTab === 'client' && clientCandidateIds.length > 1 && (
    <div className="records-switcher" role="group" aria-label={isAr ? 'العميل' : 'Client'}>
      <span className="records-note">{isAr ? 'عميل:' : 'Client:'}</span>
      {clientCandidateIds.map((cid) => {
        const r = (records[clientsModelId ?? ''] ?? []).find((rr) => rr.id === cid);
        const label = (r?.data as Record<string, unknown> | undefined)?.client_name;
        const displayLabel = (typeof label === 'string' && label.trim()) || cid.slice(0, 8);
        return (
          <FilterChip key={cid} pressed={activeClientId === cid} onChange={() => handleClientSwitch(cid)}>
            {displayLabel}
          </FilterChip>
        );
      })}
    </div>
  );

  const projectSwitcher = activeTab === 'units' && projectCandidateIds.length > 1 && (
    <div className="records-switcher" role="group" aria-label={isAr ? 'المشروع' : 'Project'}>
      <span className="records-note">{isAr ? 'المشروع:' : 'Project:'}</span>
      {projectCandidateIds.map((pid) => {
        const r = (records[allProjectsModelId ?? ''] ?? []).find((rr) => rr.id === pid);
        const label = (r?.data as Record<string, unknown> | undefined)?.project_name;
        const displayLabel = (typeof label === 'string' && label.trim()) || pid.slice(0, 8);
        return (
          <FilterChip key={pid} pressed={activeProjectId === pid} onChange={() => handleProjectSwitch(pid)}>
            {displayLabel}
          </FilterChip>
        );
      })}
    </div>
  );

  const formBody = (
    <div className="records-form-sections">
      {visibleSections.map((section) => (
        <SectionBlock
          key={section.id}
          section={section}
          formData={formData}
          onChange={handleFieldChange}
          currentModel={model}
          mirrorEdits={mirrorEdits}
          onMirrorFieldChange={handleMirrorFieldChange}
          formReadOnly={readOnly}
          getFieldPermission={resolveFieldPermission}
          recordId={existingRecord?.id}
        />
      ))}
    </div>
  );

  const tabContent = (id: string) => (
    id === 'client' && activeClientId ? <>{clientSwitcher}<ClientDetailsTabPane clientId={activeClientId} /></>
      : id === 'units' && activeProjectId ? <>{projectSwitcher}<UnitsTabPane projectId={activeProjectId} /></>
        : id === 'marketing' && activeProjectId ? <MarketingTabPane projectId={activeProjectId} />
          : id === 'payments' && existingRecord ? <PaymentPlansTabPane record={existingRecord} model={model} />
            : formBody
  );

  return (
    <div className={`records-screen${narrow ? ' records-screen--phone' : ''}`} dir={standardDirection(lang)} data-record-form={model.name}>
      {/* The settings record's one back: the bar's «رجوع إلى الإعدادات» where it frames this page, else this link. */}
      {isSettingsOnly && !shellNavigation && <BackToSettings />}
      {/* DB-UI-2: the app's top bar carries back and the breadcrumb (the model's list › this record), through this
          form's unsaved-changes guard; shown alone (a design preview), the page keeps its own. */}
      <ShellPageRegistration page={{
        path: location.pathname,
        name: title,
        back: { href: exitTarget, name: backLabel === modelLabel || isSettingsOnly ? backLabel : undefined, go: () => tryExit(() => leave()) },
        leave: tryExit,
        recordForm: true,
      }} />
      {/* DF-BW-3: any other in-app link (the side menu) asks first while the form is changed. */}
      <UnsavedLinkGuard active={isDirty} ask={tryExit} />
      {!shellNavigation && (
        <div>
          <Button tone="quiet" icon={<Back />} onClick={() => tryExit(() => leave())}>{backLabel}</Button>
        </div>
      )}
      <PageTop
        title={title}
        phone={narrow}
        breadcrumb={shellNavigation ? undefined : [
          { label: backLabel, href: exitTarget, onClick: () => tryExit(() => leave()) },
          { label: title },
        ]}
        action={!narrow ? saveButton : undefined}
      />
      {actions}

      {failure && (
        <FailureInView failure={failure} onClose={() => setFailure(null)} />
      )}

      {/* Tabs — whenever this record references (or IS) a client or an All Projects record, or has payment plans. */}
      {tabs.length > 1 ? (
        <Tabs
          label={isAr ? 'أقسام السجل' : 'Record sections'}
          items={tabs.map((tab) => ({ key: tab.id, label: isAr ? tab.label_ar : tab.label_en, content: tabContent(tab.id) }))}
          selectedKey={activeTab}
          onChange={handleTabChange}
        />
      ) : formBody}

      {/* Files on this record: the unified RecordFilesPanel (file_links projection) when its flag is on, else the
        * Phase 1 "Linked documents" list. */}
      {existingRecord?.id && (
        recordFilesEnabled()
          ? <RecordFilesPanel modelId={model.id} recordId={existingRecord.id} />
          : <LinkedDocumentsPanel modelId={model.id} recordId={existingRecord.id} />
      )}

      {/* Generate branded PDFs from bound document templates (reservations, offers, …). Nothing without templates. */}
      {existingRecord?.id && (
        <RecordDocumentsPanel modelId={model.id} recordId={existingRecord.id} />
      )}

      {/* Marketing acquisition/source timeline. Renders nothing on every other model. */}
      {existingRecord?.id && (
        <ClientAcquisitionPanel modelId={model.id} recordId={existingRecord.id} />
      )}

      {/* On-demand English translation of a market listing's Arabic title/description. onTranslated pushes the
        * result into formData so the read-only English fields update and a later save can't null them. */}
      {existingRecord?.id && (
        <TranslateListingPanel
          modelId={model.id}
          recordId={existingRecord.id}
          onTranslated={(patch) => setFormData((prev) => ({ ...prev, ...patch }))}
        />
      )}

      {/* A reusable WhatsApp message (AI text + text-removed photos) for a market listing. */}
      {existingRecord?.id && (
        <ListingMessagePanel modelId={model.id} recordId={existingRecord.id} />
      )}

      {/* Fetch the advertiser's phone from the official REGA registry and open an in-app WhatsApp chat. */}
      {existingRecord?.id && (
        <ContactAdvertiserPanel modelId={model.id} recordId={existingRecord.id} />
      )}

      {/* On an advertiser record, list every market listing linked to it (reverse lookup on `advertiser`). */}
      {model.name === 'advertisers' && existingRecord?.id && !MARKET_LISTINGS_ARCHIVED && (
        <div className="mt-6">
          <RelatedRecordsPanel
            recordId={existingRecord.id}
            targetModelName="advertisers"
            titleAr="الإعلانات المرتبطة"
            titleEn="Linked listings"
          />
        </div>
      )}

      {narrow && saveButton && (
        <>
          {/* Keeps the last field clear of the fixed save bar (lesson 7). */}
          <div aria-hidden="true" className="records-phone-spacer" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{saveButton}</div>
          </div>
        </>
      )}

      {/* Record-form modal triggered by create_record / find_or_create_record buttons */}
      {recordModal && (
        <RecordFormModal
          modelId={recordModal.modelId}
          recordId={recordModal.recordId}
          prefill={recordModal.prefill}
          onClose={() => setRecordModal(null)}
        />
      )}

      {/* Duplicate-check warning — a NEW record's duplicate_check_field value (e.g. phone) already exists. */}
      {duplicateMatch && (
        <DuplicateWarningModal
          model={model}
          match={duplicateMatch}
          onEdit={() => setDuplicateMatch(null)}
          onOpenExisting={() => {
            const target = duplicateMatch.record.id;
            setDuplicateMatch(null);
            // The new draft is intentionally abandoned for the existing record,
            // so clear the dirty flag to skip the unsaved-changes guard.
            setIsDirty(false);
            navigate(`/model/${model.name}/${target}`, { replace: isNew });
          }}
        />
      )}

      {/* find_or_create match → open the existing record, or create a new one (still prefilled from this record). */}
      <Overlay
        open={findCreatePrompt !== null}
        onClose={() => setFindCreatePrompt(null)}
        title={t('records.find_or_create_title')}
        primary={{
          label: t('records.find_or_create_make_new'),
          onClick: () => {
            if (!findCreatePrompt) return;
            setRecordModal({ modelId: findCreatePrompt.modelId, recordId: null, prefill: findCreatePrompt.prefill });
            setFindCreatePrompt(null);
          },
        }}
        secondary={{
          label: t('records.find_or_create_open_existing'),
          onClick: () => {
            if (!findCreatePrompt) return;
            setRecordModal({ modelId: findCreatePrompt.modelId, recordId: findCreatePrompt.foundId });
            setFindCreatePrompt(null);
          },
        }}
      >
        <p className="records-note">
          {t('records.find_or_create_body', {
            model: (() => {
              const tm = models.find((m) => m.id === findCreatePrompt?.modelId);
              return tm ? (isAr ? tm.label_ar : tm.label_en) : '';
            })(),
          })}
        </p>
      </Overlay>

      {/* Deleting cannot be undone. It is asked only after the linked-record check found none (DHI-BW-4); a record
        * found linked meanwhile is held when confirmed, and the question says so, naming it. */}
      <ConfirmAction
        open={showDelete}
        onClose={() => setShowDelete(false)}
        title={t('records.delete_record')}
        consequence={DELETE_TEXT[lang].consequence}
        actionLabel={deleting ? DELETE_TEXT[isAr ? 'ar' : 'en'].deleting : (isAr ? 'حذف السجل نهائياً' : 'Delete the record for good')}
        onConfirm={handleDelete}
      />

      {existingRecord && (
        <LinkedDeleteHold
          held={heldDelete}
          model={model}
          name={recordPageTitle(model, existingRecord, isAr, { models, records })}
          onClose={() => setHeldDelete(null)}
        />
      )}
      {existingRecord && retireOffered(model) && (
        <ConfirmAction
          open={confirmRetire}
          onClose={() => setConfirmRetire(false)}
          title={RETIRE_TEXT[lang].retireTitle}
          consequence={RETIRE_TEXT[lang].retireConsequence(openFollowupsOnRetire)}
          actionLabel={RETIRE_TEXT[lang].retireAction}
          onConfirm={retireInstead}
        />
      )}

      {/* Unsaved-changes guard — leaving a dirty form by back, a breadcrumb or prev/next. Save & Exit saves then
        * completes the navigation; Discard & Exit navigates without saving; closing stays. */}
      <Overlay
        open={pendingExit !== null}
        onClose={() => setPendingExit(null)}
        title={t('records.unsaved_changes_title')}
        primary={{ label: t('records.save_and_exit'), onClick: handleSaveAndExit }}
        secondary={{ label: t('records.discard_and_exit'), onClick: handleDiscardAndExit }}
      >
        <p className="records-note">{t('records.unsaved_changes_message')}</p>
      </Overlay>

      {/* New-client notice — shown after a save that auto-created a client from a typed phone with no matching
        * client. Continue runs the deferred navigation; View Client opens the client. */}
      <Overlay
        open={newLinkedNotice !== null}
        onClose={dismissNewLinkedNotice}
        title={isAr ? 'تم إنشاء عميل جديد' : 'New client created'}
        primary={{ label: isAr ? 'متابعة' : 'Continue', onClick: dismissNewLinkedNotice }}
        secondary={newLinkedNotice?.records.length === 1 ? { label: isAr ? 'عرض العميل' : 'View Client', onClick: viewNewLinked } : undefined}
      >
        <p className="records-note">
          {isAr
            ? 'لم يكن هناك عميل بهذا الرقم، فتم إنشاء عميل جديد تلقائيًا وربطه بهذا السجل.'
            : 'No client matched this number, so a new client was created automatically and linked to this record.'}
        </p>
        <div className="mt-3 flex flex-col gap-1">
          {newLinkedNotice?.records.map((c) => (
            <div key={c.id} dir="auto" className="records-readonly">{c.label}</div>
          ))}
        </div>
      </Overlay>
    </div>
  );
}
