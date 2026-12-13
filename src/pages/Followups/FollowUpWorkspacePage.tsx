import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { ClipboardCheck, SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanEditRecord, useCanViewRecord } from '@/hooks/usePermission';
import { useRecordDraft } from '@/hooks/useRecordDraft';
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { getFollowUpTypeConfig } from '@/lib/salesProcess';
import { completeFollowUp } from './lib/completeFollowup';
import { cancelSuggestionsForFollowup } from '@/lib/callSuggestions/client';
import type { AppRecord } from '@/types';
import { saveConflictText } from '@/lib/parties/errors';
import { resolveFollowupContext } from './lib/followupContext';
import { useQualificationDraft } from './hooks/useQualificationDraft';
import MissionHeader, { missionClientName } from './components/MissionHeader';
import { useShellCarriesNavigation, useShellPage } from '@/components/layout/shellTrail';
import PrimaryAction from './components/PrimaryAction';
import PreferenceSummary from './components/PreferenceSummary';
import BookingProjectPreferences, { type BookingProjectSelection } from './components/BookingProjectPreferences';
import BookingQuickActions from './components/BookingQuickActions';
import * as qualificationSession from '@/lib/salesProcess/qualificationSession';
import ClientContextCard from './components/ClientContextCard';
import QuickVisitModal from './components/QuickVisitModal';
import QuickAppointmentModal from './components/QuickAppointmentModal';
import AppointmentStepCard, { appointmentStepMode } from './components/AppointmentStepCard';
import ClientDetailModal from './components/ClientDetailModal';
import OutcomePanel from './components/OutcomePanel';
import { ClientReturnNotice } from './components/ClientReturnNotice';
import { CorrectOutcomeButton } from '@/pages/Clients/components/outcome/CorrectOutcomeButton';
import { usePreferencesAutosave } from './hooks/usePreferencesAutosave';
import { salesRpc } from '@/lib/appSales/client';
import { supabase } from '@/lib/supabase';
import '@/pages/Sales/sales.css';
import ReservationTool from '@/components/ReservationTool';
import ClientReservationsPanel from '@/components/ClientReservationsPanel';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import QualityReviewForm from '@/pages/Sales/components/QualityReviewForm';
import SuggestedMessageCard from './components/SuggestedMessageCard';
import SendProjectPanel from './components/SendProjectPanel';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
import CallResultPanel from './components/CallResultPanel';
import TaskCallsCard, { taskCallIds } from './components/TaskCallsCard';
import { CALL_RESULT_TYPE, needsClassification } from '@/lib/callResult';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { FuCard, FuNotice, fuRefusal, fuWhen } from './standard';
import { followupPreviewApis } from './lib/previewApis';
import './followups.css';

/**
 * The guided Follow-up Workspace — replaces the generic form for `followups`. On the design standard (SPEC L2,
 * one page): who the task is about first, the calls and the client's context, outreach, preferences, then the result
 * with the one main button «إكمال وحفظ». Results of an action are said in a message on the page (never a toast over a
 * phone's bottom bar), a failed completion in a banner brought into view (C3), and the page title takes focus when
 * the task opens (C2).
 *
 * The rep sees the mission + only-relevant context, acts (call/WhatsApp), records
 * an outcome, and saves. The save writes the follow-up (call_result +
 * actual_datetime + followup_status='completed' + snapshots); the checked database engine then moves the client and creates the next task. The generic
 * form remains reachable via "Advanced Fields" (?generic=1).
 */
export default function FollowUpWorkspacePage() {
  const { recordId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = useReturnTarget('followups');
  const { models, records, saveRecord, addToast, currentUserId, openChatComposer, initialized } = useAppStore();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const direction = standardDirection(lang);
  const Back = backIcon(direction);
  const narrow = useNarrowScreen();

  const model = models.find((m) => m.name === 'followups');
  const record = useMemo(
    () => (model ? (records[model.id] ?? []).find((r) => r.id === recordId) ?? null : null),
    [model, records, recordId],
  );

  const canView = useCanViewRecord(model, record ?? undefined);
  const canEdit = useCanEditRecord(model, record ?? undefined);

  // Editable draft of the follow-up's data. useRecordDraft re-seeds it when the
  // record first arrives — on a hard reload / direct URL load the records
  // slow-tail resolves AFTER first paint, so a once-only seed would leave the
  // workspace stuck in a degraded no-client state until a re-navigation.
  const { draft, setDraft, patchDraft } = useRecordDraft(record);
  const [saving, setSaving] = useState(false);
  const [showApptModal, setShowApptModal] = useState(false);
  const [bookingSelection, setBookingSelection] = useState<BookingProjectSelection & { followupId: string | undefined }>({ projectId: null, unitIds: [], followupId: undefined });
  const onBookingSelectionChange = useCallback((selection: BookingProjectSelection) => {
    setBookingSelection({ ...selection, followupId: recordId });
  }, [recordId]);
  const [showClientModal, setShowClientModal] = useState(false);
  // What an action did, said on the page where the person works (wave 2 rule 6), and a failed completion (C3).
  const [notice, setNoticeState] = useState<{ text: string; tone: 'plain' | 'success' | 'danger'; id: number } | null>(null);
  const noticeCount = useRef(0);
  const setNotice = (next: { text: string; tone: 'plain' | 'success' | 'danger' } | null) => {
    noticeCount.current += 1;
    setNoticeState(next ? { ...next, id: noticeCount.current } : null);
  };
  // The failure says which action failed, so «إعادة المحاولة» repeats that action (completion or moving to waiting).
  const [failure, setFailure] = useState<{ message: string; attempt: number; action: 'complete' | 'waiting' } | null>(null);
  const fail = (message: string, action: 'complete' | 'waiting' = 'complete') => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1, action }));
  const pageRef = useRef<HTMLDivElement>(null);
  // "Requested reservation" after a visit opens the reservation tool on this task.
  const [showReservation, setShowReservation] = useState(false);
  // A quality_review task is completed by the review form (Level Zero phase 5).
  const [showQualityReview, setShowQualityReview] = useState(false);

  // Form-mount version snapshot for optimistic concurrency (mirrors RecordFormPage).
  const versionRef = useRef<{ id: string; version: number | null } | null>(null);
  // Set when a save returned `conflict`. appStore's reload-on-conflict then
  // re-fetches the live row; we adopt its fresh version below so a retry in this
  // same mount sends the CURRENT version instead of re-conflicting forever.
  const conflictedRef = useRef(false);
  // The task moved to waiting on the server but could not be read back: read it before the next save.
  const staleRef = useRef(false);
  // The delayed read-back after an unread move; cleared when the page closes or another task opens.
  const rereadTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (rereadTimer.current) window.clearTimeout(rereadTimer.current);
    rereadTimer.current = null;
    staleRef.current = false;
  }, [recordId]);
  if (record && versionRef.current?.id !== record.id) {
    versionRef.current = { id: record.id, version: record.version ?? null };
    conflictedRef.current = false;
  } else if (
    record && conflictedRef.current &&
    (record.version ?? null) !== (versionRef.current?.version ?? null)
  ) {
    // Post-conflict: the re-fetch landed a newer version — adopt it so the retry
    // succeeds. Gated by conflictedRef so ordinary realtime version bumps don't
    // silently defeat optimistic concurrency (a real concurrent edit still
    // surfaces a conflict on the first save).
    versionRef.current = { id: record.id, version: record.version ?? null };
    conflictedRef.current = false;
  }

  const ctx = useMemo(() => resolveFollowupContext(draft, models, records), [draft, models, records]);
  // An incoming call (docs/call-result.md): first who called; an interested
  // buyer then continues exactly like a first booking call.
  const isCallResult = ctx.typeKey === CALL_RESULT_TYPE;
  const classifying = isCallResult && !!record && needsClassification(record.data as Record<string, unknown>);
  // Every task uses the booking call's one-page layout; only booking calls
  // require a project when an appointment or visit is recorded.
  const isBookingCall = ctx.typeKey === 'appointment_booking_call' || (isCallResult && !classifying);
  // A call after an appointment (missed, confirmation, after the visit): its appointment card,
  // and «حجز موعد» moves that appointment instead of creating a second one (owner, 2026-10-19).
  const stepMode = appointmentStepMode(ctx.typeKey);
  const [pickOutcome, setPickOutcome] = useState<{ value: string; n: number } | null>(null);
  const salesConfig = useLiveSalesProcess();
  const typeConfig = getFollowUpTypeConfig(ctx.typeKey, salesConfig);
  const clientsModel = models.find((m) => m.name === 'clients');
  const clientRec = clientsModel && ctx.clientId
    ? (records[clientsModel.id] ?? []).find((r) => r.id === ctx.clientId) ?? null
    : null;

  // The outreach WhatsApp button and "Send WhatsApp" in the outcome step open
  // the client's conversation; after sending the rep marks the task as waiting.
  const { openWhatsApp } = useClientWhatsApp();
  const openConversation = () => {
    if (ctx.clientId) openWhatsApp(ctx.clientId, ctx.phones[0] ?? null);
    else openChatComposer({ phone: ctx.phones[0] });
  };

  // Best-effort our_projects id to prefill the visit's Project lookup. The
  // Qualification working draft — the lifted client-preference buffer PLUS per-field
  // provenance (saved / ai_filled / ai_changed / rep_edited) and the AI exceptions
  // queue. Owned by the hook (seeds from the saved client, restores across the
  // Suggested-Projects round-trip). `prefDraft` is the value source of truth shared
  // with PreferenceSummary (editor), the InventoryMeter, and the Sales Assistant.
  // AI auto-apply lands here in Phase 4; today only the rep edits it.
  const qual = useQualificationDraft({ clientId: ctx.clientId, followupId: record?.id ?? null });
  const prefDraft = qual.draft;
  const setPrefField: typeof qual.setPrefField = (...args) => { if (canEdit && record?.data.followup_status !== 'completed') qual.setPrefField(...args); };
  // ONE saver for the page: the inline panel (Qualify step) and the floating
  // preferences pop-up (every step) edit this same draft.
  const prefSave = usePreferencesAutosave(ctx.clientId, prefDraft, canEdit && !!clientRec);



  // DB-UI-2: the app's top bar carries back and the breadcrumb (Sales › My Work › the client), so the page draws
  // neither; the client's name is the breadcrumb's last crumb. Shown alone (a design preview), the page keeps its back.
  const shellNavigation = useShellCarriesNavigation(location.pathname);
  useShellPage(model && record && canView ? { path: location.pathname, name: missionClientName(ctx.client, draft, isAr).name } : null);

  const [showVisit, setShowVisit] = useState(false);
  const [showClient360, setShowClient360] = useState(false);
  // Client preferences stay behind one button; the suggested options follow it.
  const [prefsOpenFor, setPrefsOpenFor] = useState<string | null>(null);

  // C2: the task's title takes focus when it opens — only while nothing else has focus, so a person who already
  // tapped into a box keeps their typing (wave 2 lesson 1).
  const ready = !!model && !!record && canView;
  useEffect(() => {
    if (!ready) return;
    const frame = window.requestAnimationFrame(() => {
      const title = pageRef.current?.querySelector<HTMLElement>('h1');
      if (!title || (document.activeElement && document.activeElement !== document.body)) return;
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [ready, recordId]);
  // A message from an earlier action goes after a while; a failure stays until it is fixed or closed (P5.3).
  useEffect(() => {
    if (!notice || notice.tone === 'danger') return;
    const timer = window.setTimeout(() => setNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!model || !record || !canView) {
    const status: ScreenStatus = !model ? (initialized ? 'failed' : 'loading') : !record ? (initialized ? 'empty' : 'loading') : 'no-access';
    return (
      <div ref={pageRef} className="fu-page" dir={direction} data-status={status}>
        {!shellNavigation && (
          <div className="fu-page__top-row">
            <Button tone="quiet" icon={<Back />} onClick={() => navigate(backTarget)}>{isAr ? 'رجوع' : 'Back'}</Button>
          </div>
        )}
        <PageTop title={isAr ? 'المتابعة' : 'Follow-up'} phone={narrow} />
        <ScreenState
          status={status}
          loading={{ variant: 'record-body', label: isAr ? 'جارٍ تحميل المتابعة' : 'Loading the follow-up' }}
          empty={{ message: isAr ? 'المتابعة غير موجودة. ربما أُغلقت أو أن الرابط غير صحيح.' : 'Follow-up not found. It may have been closed, or the link is wrong.', action: { label: isAr ? 'رجوع' : 'Back', icon: <Back />, onClick: () => navigate(backTarget) } }}
          failed={{ message: isAr ? 'تعذّر فتح المتابعة: النموذج غير موجود. لم يتغير شيء. أعد المحاولة أو اطلب المساعدة من مدير مساحة العمل.' : 'Model not found. Nothing changed. Try again, or ask your workspace manager.', onRetry: () => { window.location.reload(); } }}
          noAccess={{ message: isAr ? 'لا تملك صلاحية عرض هذا السجل' : 'You do not have permission to view this record' }}
        >
          {null}
        </ScreenState>
      </div>
    );
  }

  const readOnly = !canEdit || ['completed', 'cancelled', 'skipped'].includes(String(record.data.followup_status));
  // The calls this task is about (a registered call, a missed call, a client who called): shown first.
  const callIds = taskCallIds(record.data as Record<string, unknown>);
  const callsCard = callIds.length > 0 ? <TaskCallsCard taskId={record.id} callIds={callIds} isAr={isAr} /> : null;

  const goAdvanced = () => {
    const sp = new URLSearchParams(location.search);
    sp.set('generic', '1');
    navigate({ pathname: location.pathname, search: sp.toString() });
  };

  /** Read the task back from the server (the preview supplies its own reader); null when it cannot be read. */
  const readTask = async (): Promise<AppRecord | null> => {
    try {
      if (followupPreviewApis.readRecord) return await followupPreviewApis.readRecord(record.id);
      const { data: fresh, error } = await supabase!.from('records').select('*').eq('id', record.id).single();
      if (error) return null;
      return fresh as AppRecord;
    } catch {
      return null;
    }
  };
  /** Adopt the server's copy: its data in the working copy, its version for the next save (RV-FU-3). */
  const adoptTask = (fresh: AppRecord) => {
    patchDraft(fresh.data as Record<string, unknown>);
    versionRef.current = { id: fresh.id, version: fresh.version ?? null };
    staleRef.current = false;
    useAppStore.setState(st => ({ records: { ...st.records, [record.model_id]: (st.records[record.model_id] ?? []).map(r => r.id === record.id ? fresh : r) } }));
  };

  type Outcome = { ok: true } | { ok: false; message: string };
  const failWith = (message: string, action: 'complete' | 'waiting'): Outcome => { fail(message, action); return { ok: false, message }; };

  const handleComplete = async (outcomeKey: string): Promise<Outcome> => {
    if (saving) return { ok: true };
    setSaving(true);
    try {
      if (!(await prefSave.flush())) {
        return failWith(isAr ? 'لم تُكمَل المتابعة: لم تُحفظ تفضيلات العميل. راجع رسالة التفضيلات ثم أعد المحاولة؛ اختيارك هنا ما زال كما هو.' : 'The follow-up was not completed: the client preferences were not saved. Check the preferences message, then try again; your choices here are kept.', 'complete');
      }
      // The task changed on the server (moved to waiting) but was not read back: read it first, so the save never
      // sends a made-up sent_at or an old version (RV-FU-3).
      let workingDraft = draft;
      if (staleRef.current) {
        const fresh = await readTask();
        if (!fresh) {
          return failWith(isAr ? 'لم تُكمَل المتابعة: تعذّرت قراءة المهمة بعد نقلها إلى الانتظار. أعد تحميل الصفحة ثم أكمل؛ لم يُحفظ شيء.' : 'The follow-up was not completed: the task could not be read after it moved to waiting. Reload the page, then complete it; nothing was saved.', 'complete');
        }
        adoptTask(fresh);
        workingDraft = { ...draft, ...(fresh.data as Record<string, unknown>), call_result: draft.call_result, actual_datetime: draft.actual_datetime };
      }
      // The stamping, validation, save and reverse evidence link all live in
      // completeFollowUp() — shared with the chat modals and the AI call-result
      // confirmation popup, so every surface writes `call_result` identically and
      // the outcome workflows can't see three slightly different shapes.
      const pcModel = models.find((m) => m.name === 'phone_calls');
      const result = await completeFollowUp({
        record,
        model,
        draft: workingDraft,
        outcomeKey,
        typeKey: ctx.typeKey,
        currentUserId,
        clientStage: (ctx.client?.client_stage as string) ?? null,
        clientStatus: (ctx.client?.client_status as string) ?? null,
        clientData: ctx.client ?? null,
        expectedVersion: versionRef.current?.version ?? null,
        saveRecord,
        phoneCallsRecords: pcModel ? records[pcModel.id] ?? [] : [],
      });

      if (!result.ok) {
        if (result.reason === 'conflict') {
          // Only another user's edit re-fetches the row: adopt that version next render so a
          // retry succeeds. A refusal changed nothing, so there is no newer version to adopt.
          if (result.conflict.kind === 'version_mismatch') conflictedRef.current = true;
          return failWith(saveConflictText(result.conflict, isAr), 'complete');
        }
        return failWith(isAr ? result.message_ar : result.message_en, 'complete');
      }
      setFailure(null);
      addToast(
        result.queued
          ? (isAr ? 'تم الحفظ محلياً — سيُزامن لاحقاً.' : 'Saved locally — will sync later.')
          : (isAr ? 'تم إكمال المتابعة' : 'Follow-up completed'),
        result.queued ? 'info' : 'success',
      );

      // A pending AI suggestion for this task is now moot — the rep completed it
      // by hand. Retire it so the popup doesn't ask them to confirm an outcome
      // they already recorded themselves.
      void cancelSuggestionsForFollowup(record.id);

      // Clear the qualification session so the next follow-up can't inherit this
      // task's working draft / provenance / exceptions.
      qualificationSession.resetSession(record.id);

      // Return the rep to where they came from (e.g. the Sales Tasks queue, with
      // its view/filters preserved, or the client page); else the work queue. The
      // completed task replaces its own entry (C1), so system back does not reopen it.
      navigate(backTarget, { replace: true });
      return { ok: true };
    } finally {
      setSaving(false);
    }
  };

  // Explicit human attestation, checked by the same engine as actual send events.
  // app_sales_mark_waiting answers with the task it moved: this task (confirmed), another of the client's open
  // WhatsApp tasks (the oldest), or nothing when this wait was already recorded (RV-FU-3).
  const handleWhatsAppSent = async (chatId: string | null = null): Promise<Outcome> => {
    if (ctx.typeKey !== 'whatsapp_follow_up' || readOnly || saving) return { ok: true };
    setSaving(true);
    try {
      let moved: unknown;
      try {
        moved = await salesRpc<unknown>('app_sales_mark_waiting', { p_task: record.id, p_chat: chatId });
      } catch (e) {
        // BW-1 / RV-FU-1: said in the result card, brought into view, in plain words, with a retry.
        return failWith(fuRefusal(e, { ar: 'لم تُنقل المهمة إلى الانتظار', en: 'The task was not moved to waiting' }, lang), 'waiting');
      }
      setFailure(null);
      const movedId = typeof moved === 'string' && moved ? moved : null;
      if (!movedId) {
        setNotice({ text: isAr ? 'لم يتغير شيء: سُجّل انتظار رد العميل لهذه المحاولة من قبل.' : 'Nothing changed: waiting for this attempt was already recorded.', tone: 'plain' });
        return { ok: true };
      }
      if (movedId !== record.id) {
        const other = (useAppStore.getState().records[record.model_id] ?? []).find((r) => r.id === movedId);
        const due = other ? fuWhen(other.data.scheduled_datetime, lang) : '';
        setNotice({
          text: isAr
            ? `نُقلت إلى الانتظار مهمة واتساب أخرى لهذا العميل (الأقدم المفتوحة${due ? `، المستحقة ${due}` : ''})، لا هذه المهمة.`
            : `Another of this client's WhatsApp tasks moved to waiting (the oldest open one${due ? `, due ${due}` : ''}), not this one.`,
          tone: 'plain',
        });
        return { ok: true };
      }
      // Confirmed: read the task back (once more if the first read fails) and adopt the server's copy.
      const fresh = (await readTask()) ?? (await readTask());
      if (fresh) {
        adoptTask(fresh);
        setNotice({ text: isAr ? 'نقلنا المهمة إلى الانتظار: بانتظار رد العميل.' : 'Moved to waiting: waiting for the customer’s reply.', tone: 'success' });
        return { ok: true };
      }
      // Saved on the server but not read back: nothing server-owned is made up here. The page reads the task
      // again shortly, and before any completion.
      staleRef.current = true;
      setNotice({ text: isAr ? 'حُفظ انتظار رد العميل. ستُحدَّث الصفحة بحالة المهمة بعد قليل.' : 'Waiting for the customer’s reply is saved. The page will refresh the task shortly.', tone: 'plain' });
      // Only a refetch, never a reload or a navigation; the timer goes with the page or the task (see the effect).
      if (rereadTimer.current) window.clearTimeout(rereadTimer.current);
      const taskId = record.id;
      rereadTimer.current = window.setTimeout(() => {
        rereadTimer.current = null;
        void readTask().then((later) => { if (later && later.id === taskId && staleRef.current) adoptTask(later); });
      }, 3000);
      return { ok: true };
    } finally {
      setSaving(false);
    }
  };

  // "Waiting for reply" without opening the composer — for when the rep already
  // messaged from the chat. Parks the task in the same waiting state (arms the
  // 24h escalation), keeping any existing chat link as evidence.
  const handleMarkWaiting = () => { void handleWhatsAppSent(null); };

  // The reservation tool closed: the draft reservation (if one was created)
  // completed this task in the database. Reload it and go back when done.
  const afterReservationTool = async () => {
    setShowReservation(false);
    if (!supabase) return;
    const { data: fresh } = await supabase.from('records').select('*').eq('id', record.id).single();
    if (!fresh) return;
    useAppStore.setState(st => ({ records: { ...st.records, [record.model_id]: (st.records[record.model_id] ?? []).map(r => r.id === record.id ? fresh as AppRecord : r) } }));
    if ((fresh.data as Record<string, unknown>).followup_status === 'completed') {
      addToast(isAr ? 'تم تسجيل طلب الحجز وإكمال المتابعة' : 'Reservation requested; the follow-up is completed', 'success');
      navigate(backTarget, { replace: true });
    }
  };

  const backButton = <Button tone="quiet" icon={<Back />} onClick={() => navigate(backTarget)}>{isAr ? 'رجوع' : 'Back'}</Button>;

  if (classifying) {
    return (
      <div ref={pageRef} className="fu-page" dir={direction} data-mode="classify">
        {!shellNavigation && <div className="fu-page__top-row">{backButton}</div>}
        <MissionHeader typeConfig={typeConfig} typeKeyRaw={ctx.typeKey} client={ctx.client} draft={draft} attemptNumber={ctx.attemptNumber}
          onRecordVisit={() => setShowVisit(true)} onBookAppointment={() => setShowApptModal(true)} readOnly showActions={false}
          onViewClient={ctx.clientId ? () => setShowClient360(true) : undefined} />
        {callsCard}
        {ctx.clientId && <ClientContextCard clientId={ctx.clientId} client={ctx.client} currentFollowupId={record.id} phones={ctx.phones} />}
        <CallResultPanel record={record} readOnly={!canEdit} onSaved={(saved) => {
          if (saved.status === 'open') {
            // The task now has its client: continue on the fresh row (draft and version).
            const fresh = (useAppStore.getState().records[record.model_id] ?? []).find((r) => r.id === record.id);
            if (fresh) { setDraft({ ...fresh.data }); versionRef.current = { id: fresh.id, version: fresh.version ?? null }; }
            setNotice({ text: saved.client_created
              ? (isAr ? 'تم إنشاء ملف العميل — سجّل نتيجة المكالمة والإجراء التالي.' : 'Client profile created — record the call result and the next action.')
              : (isAr ? 'سجّل نتيجة المكالمة والإجراء التالي.' : 'Record the call result and the next action.'), tone: 'success' });
            return;
          }
          addToast(saved.status === 'rescheduled'
            ? (isAr ? 'ستظهر المكالمة مجدداً في وقت المحاولة.' : 'The call comes back at the retry time.')
            : (isAr ? 'تم تسجيل نتيجة المكالمة.' : 'Call result recorded.'), 'success');
          navigate(backTarget, { replace: true });
        }} />
        {/* A missed or incoming call: send a project's message while registering it, even before the number is a client. */}
        <SendProjectPanel taskId={record.id} clientId={ctx.clientId ?? null} isAr={isAr}
          readOnly={!canEdit || ['completed', 'cancelled', 'skipped'].includes(String(record.data.followup_status))} />
      </div>
    );
  }

  /** A corner action closes the page's old dialogs first, as dismissOverlays does for the project card (UI-FU-1). */
  const closePageDialogs = () => { setShowClientModal(false); setShowQualityReview(false); setShowClient360(false); };
  const canMoveAppointment = (stepMode === 'recovery' || stepMode === 'confirmation') && typeof draft.appointment_id === 'string' && !!draft.appointment_id;
  // «موعد جديد» / «تغيير الموعد»: select the result that moves the task's appointment and
  // bring its time field into view.
  const pickReschedule = () => {
    if (readOnly) return;
    patchDraft({ call_result: 'rescheduled', ...(draft.actual_datetime ? {} : { actual_datetime: new Date().toISOString() }) });
    setPickOutcome((p) => ({ value: 'rescheduled', n: (p?.n ?? 0) + 1 }));
    requestAnimationFrame(() => document.querySelector('[aria-label="نتيجة المكالمة"], [aria-label="Call result"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };

  return (
    <div ref={pageRef} className="fu-page" dir={direction} data-mode="task">
      {!shellNavigation && <div className="fu-page__top-row">{backButton}</div>}

      {/* L2.1: who the task is about, the task and its goal, where the client stands, when it is due. */}
      <MissionHeader
        typeConfig={typeConfig}
        typeKeyRaw={ctx.typeKey}
        client={ctx.client}
        draft={draft}
        attemptNumber={ctx.attemptNumber}
        onRecordVisit={() => setShowVisit(true)}
        onBookAppointment={() => setShowApptModal(true)}
        readOnly={readOnly}
        showActions={false}
        onViewClient={ctx.clientId ? () => setShowClient360(true) : undefined}
      />
      {/* DB-UI-7: appointments and visits are a labelled button in the page, under the title, never a floating «+»
          over the page's own buttons. */}
      {!readOnly && <BookingQuickActions
        isAr={isAr}
        onBookAppointment={() => { closePageDialogs(); if (canMoveAppointment) { pickReschedule(); return; } setShowVisit(false); setShowApptModal(true); }}
        onRecordVisit={() => { closePageDialogs(); setShowApptModal(false); setShowVisit(true); }}
      />}
      {callsCard}

      {/* Every task is one page: context, outreach, preferences and result together, in the booking call's order. */}
      <ClientContextCard
        clientId={ctx.clientId}
        client={ctx.client}
        currentFollowupId={record.id}
        phones={ctx.phones}
      />

      <ClientReturnNotice data={record.data} />
      {record.data.initial_contact_satisfied === true && <FuNotice tone="sand">{isAr ? 'تم الرد على المكالمة الواردة. راجع التسجيل وسجّل النتيجة؛ لا يلزم اتصال أول آخر.' : 'The inbound call was answered. Review the evidence and record its outcome; another initial call is unnecessary.'}</FuNotice>}
      <PrimaryAction
        phones={ctx.phones}
        clientId={ctx.clientId}
        onWhatsApp={openConversation}
        taskId={record.id}
      />

      {prefsOpenFor !== record.id ? (
        <div>
          <Button tone="secondary" icon={<SlidersHorizontal aria-hidden="true" />} aria-expanded={false} onClick={() => setPrefsOpenFor(record.id)}>
            {isAr ? 'تفضيلات العميل' : 'Client preferences'}
          </Button>
        </div>
      ) : (
        <div className="fu-stack">
          <div>
            <Button tone="quiet" aria-expanded onClick={() => setPrefsOpenFor(null)}>
              {isAr ? 'إخفاء تفضيلات العميل' : 'Hide client preferences'}
            </Button>
          </div>
          <PreferenceSummary
            simpleRiyadh
            readOnly={readOnly}
            clientId={ctx.clientId}
            onEditFull={() => setShowClientModal(true)}
            draft={prefDraft}
            onFieldChange={setPrefField}
            meta={qual.meta}
            onApplyRepText={(text) => { if (canEdit && record?.data.followup_status !== 'completed') qual.applyRepText(text); }}
            saveState={prefSave.saveState}
          />
        </div>
      )}

      {clientRec && <BookingProjectPreferences key={record.id} client={clientRec} draft={prefDraft} followupId={record.id} readOnly={readOnly} dismissOverlays={showApptModal || showVisit} showSuggestions={prefsOpenFor === record.id} onSelectionChange={onBookingSelectionChange}/>}

      <SuggestedMessageCard draft={draft} client={ctx.client} isAr={isAr} />
      {ctx.clientId && record && <SendProjectPanel taskId={record.id} clientId={ctx.clientId} isAr={isAr} readOnly={readOnly}
        projectId={typeof record.data.call_list_project_id === 'string' ? record.data.call_list_project_id : null} />}
      {ctx.clientId && <ClientReservationsPanel clientId={ctx.clientId} isAr={isAr} />}

      {ctx.typeKey === 'quality_review' && (
        <FuCard title={isAr ? 'مراجعة الجودة' : 'Quality review'} icon={<ClipboardCheck />} label={isAr ? 'مراجعة الجودة' : 'Quality review'}>
          <p className="fu-text">{isAr ? 'قيّم المكالمة أو المحادثة وفق المعايير الخمسة واكتب التصحيحات. حفظ المراجعة يُكمل هذه المهمة ويُبلغ الموظف.' : 'Score the call or conversation on the five points and write the corrections. Saving the review completes this task and tells the employee.'}</p>
          <div>
            <Button tone="secondary" aria-haspopup="dialog"
              disabledReason={draft.followup_status === 'completed' ? (isAr ? 'تمت مراجعة هذه المهمة.' : 'This task has been reviewed.') : undefined}
              onClick={() => setShowQualityReview(true)}>
              {draft.followup_status === 'completed' ? (isAr ? 'تمت المراجعة' : 'Reviewed') : (isAr ? 'فتح نموذج المراجعة' : 'Open the review form')}
            </Button>
          </div>
        </FuCard>
      )}

      {stepMode && !readOnly && draft.followup_status !== 'completed' && (
        <AppointmentStepCard mode={stepMode} appointmentId={typeof draft.appointment_id === 'string' ? draft.appointment_id : null} isAr={isAr}
          onReschedule={pickReschedule} onRecordVisit={() => { setShowApptModal(false); setShowVisit(true); }}
          onBookAnother={() => { setShowVisit(false); setShowApptModal(true); }} />
      )}

      <OutcomePanel
        key={pickOutcome?.n ?? 0}
        suggestedOutcome={pickOutcome?.value ?? null}
        uniformButtons
        followupModel={model}
        typeKey={ctx.typeKey}
        draft={draft}
        patchDraft={patchDraft}
        readOnly={readOnly}
        clientId={ctx.clientId}
        phones={ctx.phones}
        onBookAppointment={() => setShowApptModal(true)}
        onSendWhatsApp={openConversation}
        onMarkWaiting={handleMarkWaiting}
        onComplete={handleComplete}
        saving={saving}
        taskId={record.id}
        onRequestReservation={ctx.clientId ? () => setShowReservation(true) : undefined}
        failure={failure}
        onRetryFailure={async () => {
          // BW-1: a retry that fails again rejects, so the banner stays and says so.
          const outcome = typeof draft.call_result === 'string' ? draft.call_result : null;
          const result = failure?.action === 'waiting' ? await handleWhatsAppSent(null)
            : outcome ? await handleComplete(outcome) : { ok: true as const };
          if (!result.ok) throw new Error(result.message);
        }}
        onCloseFailure={() => setFailure(null)}
        notice={notice}
      />

      <div className="fu-row">
        <Button tone="quiet" icon={<SlidersHorizontal aria-hidden="true" />} onClick={goAdvanced}>
          {isAr ? 'الحقول المتقدمة' : 'Advanced Fields'}
        </Button>
        <CorrectOutcomeButton followup={record} />
      </div>


      {showApptModal && (
        <QuickAppointmentModal
          requireProject={isBookingCall}
          initialProjectId={bookingSelection.followupId === record.id ? bookingSelection.projectId : null}
          initialUnitIds={bookingSelection.followupId === record.id ? bookingSelection.unitIds : undefined}
          clientId={ctx.clientId}
          phone={ctx.phones[0] ?? null}
          salesRep={draft.sales_rep}
          followupId={record.id}
          onClose={() => setShowApptModal(false)}
          onSaved={(apptId) => {
            patchDraft({ appointment_id: apptId });
            setShowApptModal(false);
            setNotice({ text: isAr ? 'تم إنشاء الموعد وربطه بهذه المتابعة.' : 'Appointment created and linked to this follow-up.', tone: 'success' });
          }}
        />
      )}

      {showQualityReview && (
        <QualityReviewForm taskId={record.id} isAr={isAr} onClose={() => setShowQualityReview(false)} />
      )}

      {showReservation && ctx.clientId && (
        <ReservationTool clientId={ctx.clientId} followupId={record.id} onClose={() => void afterReservationTool()} />
      )}

      {showClient360 && ctx.clientId && (
        <ClientDetailModal clientId={ctx.clientId} onClose={() => setShowClient360(false)} />
      )}

      {showVisit && (
        <QuickVisitModal
          requireProject={isBookingCall}
          clientId={ctx.clientId}
          clientName={(ctx.client?.client_name as string | undefined) ?? null}
          phone={ctx.phones[0] ?? null}
          salesRep={draft.sales_rep}
          followupId={record.id}
          onClose={() => setShowVisit(false)}
        />
      )}

      {/* View Client / Edit Full Preferences → client form in a modal, with an
          "Open full page" button to hand off to the full record page. */}
      {showClientModal && clientsModel && ctx.clientId && (
        <RecordFormModal
          modelId={clientsModel.id}
          recordId={ctx.clientId}
          openInPageHref={`/model/clients/${ctx.clientId}`}
          onClose={() => setShowClientModal(false)}
          onSaved={() => {
            // The full editor just persisted the client — re-seed the lifted
            // preference draft from the fresh record so the panel reflects it.
            qual.resetSeed();
            setShowClientModal(false);
          }}
        />
      )}
    </div>
  );
}
