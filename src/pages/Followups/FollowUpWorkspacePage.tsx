import { useCallback, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { SlidersHorizontal, ArrowLeft, FileText } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanEditRecord, useCanViewRecord } from '@/hooks/usePermission';
import { useRecordDraft } from '@/hooks/useRecordDraft';
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { getFollowUpTypeConfig } from '@/lib/salesProcess';
import { completeFollowUp } from './lib/completeFollowup';
import { cancelSuggestionsForFollowup } from '@/lib/callSuggestions/client';
import type { AppRecord } from '@/types';
import { resolveFollowupContext } from './lib/followupContext';
import { useQualificationDraft } from './hooks/useQualificationDraft';
import MissionHeader from './components/MissionHeader';
import PrimaryAction from './components/PrimaryAction';
import ScriptModal from './components/ScriptModal';
import MissionStepper from './components/MissionStepper';
import { missionStages, type MissionStage } from './lib/missionStages';
import PreferenceSummary from './components/PreferenceSummary';
import BookingProjectPreferences, { type BookingProjectSelection } from './components/BookingProjectPreferences';
import BookingQuickActions from './components/BookingQuickActions';
import * as qualificationSession from '@/lib/salesProcess/qualificationSession';
import ClientContextCard from './components/ClientContextCard';
import QuickVisitModal from './components/QuickVisitModal';
import QuickAppointmentModal from './components/QuickAppointmentModal';
import ClientDetailModal from './components/ClientDetailModal';
import OutcomePanel from './components/OutcomePanel';
import ClientPrefsFab from './components/ClientPrefsFab';
import { usePreferencesAutosave } from './hooks/usePreferencesAutosave';
import { salesRpc } from '@/lib/alkhoyoolSales/client';
import { supabase } from '@/lib/supabase';
import MainProjectInterest from '@/pages/Sales/components/MainProjectInterest';
import '@/pages/Sales/sales.css';
import ReservationTool from '@/components/ReservationTool';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import QualityReviewForm from '@/pages/Sales/components/QualityReviewForm';
import SuggestedMessageCard from './components/SuggestedMessageCard';
import SendProjectPanel from './components/SendProjectPanel';
import { useManyChatConversation } from './hooks/useManyChatConversation';
import CallResultPanel from './components/CallResultPanel';
import TaskCallsCard, { taskCallIds } from './components/TaskCallsCard';
import { CALL_RESULT_TYPE, needsClassification } from '@/lib/callResult';

/**
 * The guided Follow-up Workspace — replaces the generic form for `followups`.
 * The rep sees the mission + only-relevant context, acts (call/WhatsApp), records
 * an outcome, and saves. The save writes the follow-up (call_result +
 * actual_datetime + followup_status='completed' + snapshots); the checked Alkhoyool database engine then moves the client and creates the next task. The generic
 * form remains reachable via "Advanced Fields" (?generic=1).
 */
export default function FollowUpWorkspacePage() {
  const { recordId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = useReturnTarget('followups');
  const { models, records, language, saveRecord, addToast, currentUserId } = useAppStore();
  const isAr = language === 'ar';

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
  const isBookingCall = ctx.typeKey === 'appointment_booking_call' || (isCallResult && !classifying);
  const salesConfig = useLiveSalesProcess();
  const typeConfig = getFollowUpTypeConfig(ctx.typeKey, salesConfig);
  const clientsModel = models.find((m) => m.name === 'clients');
  const clientRec = clientsModel && ctx.clientId
    ? (records[clientsModel.id] ?? []).find((r) => r.id === ctx.clientId) ?? null
    : null;

  // The client's conversation in ManyChat: the outreach WhatsApp button opens
  // it there, since the team replies from ManyChat, not from the app.
  const manychat = useManyChatConversation(ctx.clientId);
  // "Send WhatsApp" in the outcome step opens the same conversation; after
  // sending there the rep marks the task as waiting for the reply.
  const openInManyChat = () => {
    if (manychat.status === 'ready') window.open(manychat.url, '_blank', 'noopener,noreferrer');
    else addToast(manychat.status === 'loading'
      ? (isAr ? 'جارٍ تحميل رابط المحادثة…' : 'Loading the conversation link…')
      : (isAr ? 'لا توجد محادثة لهذا العميل في ManyChat.' : 'This client has no ManyChat conversation.'), 'error');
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



  // Which stage of the guided mission the rep is on. The page is keyed by recordId
  // (App.tsx), so this resets when the rep opens a different follow-up.
  // A page can send the rep to a given step (the follow-up finder: Back → Qualify,
  // Done → Outcome) via navigation state; anything else starts at Context.
  const [stage, setStage] = useState<MissionStage>(() => {
    const want = (location.state as { stage?: string } | null)?.stage;
    return want === 'qualify' || want === 'confirm' || want === 'call' || want === 'whatsapp' ? want : 'context';
  });
  const [showScript, setShowScript] = useState(false);
  const [showVisit, setShowVisit] = useState(false);
  const [showClient360, setShowClient360] = useState(false);
  // Client preferences stay behind one button; the suggested options follow it.
  const [prefsOpenFor, setPrefsOpenFor] = useState<string | null>(null);

  if (!model) return <div className="p-6 text-[#8E4E3A]">{isAr ? 'النموذج غير موجود' : 'Model not found'}</div>;
  if (!record) return <div className="p-6 text-[#8E4E3A]">{isAr ? 'المتابعة غير موجودة' : 'Follow-up not found'}</div>;
  if (!canView) return <div className="p-6 text-[#8E4E3A]">{isAr ? 'لا تملك صلاحية عرض هذا السجل' : 'You do not have permission to view this record'}</div>;

  const readOnly = !canEdit || ['completed', 'cancelled', 'skipped'].includes(String(record.data.followup_status));
  // The calls this task is about (a registered call, a missed call, a client who called): shown first.
  const callIds = taskCallIds(record.data as Record<string, unknown>);
  const callsCard = callIds.length > 0 ? <TaskCallsCard taskId={record.id} callIds={callIds} isAr={isAr} /> : null;

  const goAdvanced = () => {
    const sp = new URLSearchParams(location.search);
    sp.set('generic', '1');
    navigate({ pathname: location.pathname, search: sp.toString() });
  };

  // Guided-mission stages for this follow-up type + Next/Back navigation.
  const stages = missionStages(ctx.typeKey, typeConfig?.primary_channel);
  // A requested step this follow-up type doesn't have (e.g. Qualify on a
  // confirmation call) falls back to the first step.
  if (!stages.includes(stage)) setStage(stages[0] ?? 'context');
  const stageIdx = Math.max(0, stages.indexOf(stage));
  const goNextStage = () => { if (stageIdx < stages.length - 1) setStage(stages[stageIdx + 1]!); };
  const goPrevStage = () => { if (stageIdx > 0) setStage(stages[stageIdx - 1]!); };

  const handleComplete = async (outcomeKey: string) => {
    if (saving) return;
    setSaving(true);
    if (!(await prefSave.flush())) { setSaving(false); return; }
    // The stamping, validation, save and reverse evidence link all live in
    // completeFollowUp() — shared with the chat modals and the AI call-result
    // confirmation popup, so every surface writes `call_result` identically and
    // the outcome workflows can't see three slightly different shapes.
    const pcModel = models.find((m) => m.name === 'phone_calls');
    const result = await completeFollowUp({
      record,
      model,
      draft,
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
    setSaving(false);

    if (!result.ok) {
      if (result.reason === 'conflict') {
        conflictedRef.current = true; // adopt the re-fetched version next render so a retry succeeds
        addToast(isAr ? 'تم تعديل هذا السجل من مستخدم آخر — حدّث الصفحة قبل الحفظ.' : 'This record was just edited by someone else — reload before saving.', 'error');
      } else {
        addToast(isAr ? result.message_ar : result.message_en, 'error');
      }
      return;
    }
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
    // its view/filters preserved, or the client page); else the work queue.
    navigate(backTarget);
  };

  // Explicit human attestation, checked by the same engine as actual send events.
  const handleWhatsAppSent = async (chatId: string | null = null) => {
    if (ctx.typeKey !== 'whatsapp_follow_up' || readOnly || saving) return;
    setSaving(true);
    try {
      await salesRpc('alk_sales_mark_waiting', { p_task: record.id, p_chat: chatId });
      const { data: fresh, error } = await supabase!.from('records').select('*').eq('id', record.id).single();
      if (error) throw new Error(error.message);
      patchDraft(fresh.data as Record<string, unknown>);
      useAppStore.setState(st => ({ records: { ...st.records, [record.model_id]: (st.records[record.model_id] ?? []).map(r => r.id === record.id ? fresh as AppRecord : r) } }));
      addToast(isAr ? 'بانتظار رد العميل.' : 'Waiting for the customer.', 'success');
    } catch (e) { addToast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  // "Waiting for reply" without opening the composer — for when the rep already
  // messaged from the chat. Parks the task in the same waiting state (arms the
  // 24h escalation), keeping any existing chat link as evidence.
  const handleMarkWaiting = () => handleWhatsAppSent(null);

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
      navigate(backTarget);
    }
  };

  if (classifying) {
    return (
      <div className="mx-auto max-w-[900px] space-y-5 p-4 sm:p-6">
        <button type="button" onClick={() => navigate(backTarget)} className="inline-flex items-center gap-1 text-sm font-semibold text-terracotta hover:underline">
          <ArrowLeft size={15} className={isAr ? 'rotate-180' : ''} /> {isAr ? 'رجوع' : 'Back'}
        </button>
        {callsCard}
        <MissionHeader typeConfig={typeConfig} typeKeyRaw={ctx.typeKey} client={ctx.client} draft={draft} attemptNumber={ctx.attemptNumber}
          onRecordVisit={() => setShowVisit(true)} onBookAppointment={() => setShowApptModal(true)} readOnly showActions={false} />
        {ctx.clientId && <ClientContextCard clientId={ctx.clientId} client={ctx.client} currentFollowupId={record.id} phones={ctx.phones} />}
        <CallResultPanel record={record} readOnly={!canEdit} onSaved={(saved) => {
          if (saved.status === 'open') {
            // The task now has its client: continue on the fresh row (draft and version).
            const fresh = (useAppStore.getState().records[record.model_id] ?? []).find((r) => r.id === record.id);
            if (fresh) { setDraft({ ...fresh.data }); versionRef.current = { id: fresh.id, version: fresh.version ?? null }; }
            addToast(saved.client_created
              ? (isAr ? 'تم إنشاء ملف العميل — سجّل نتيجة المكالمة والإجراء التالي.' : 'Client profile created — record the call result and the next action.')
              : (isAr ? 'سجّل نتيجة المكالمة والإجراء التالي.' : 'Record the call result and the next action.'), 'success');
            return;
          }
          addToast(saved.status === 'rescheduled'
            ? (isAr ? 'ستظهر المكالمة مجدداً في وقت المحاولة.' : 'The call comes back at the retry time.')
            : (isAr ? 'تم تسجيل نتيجة المكالمة.' : 'Call result recorded.'), 'success');
          navigate(backTarget);
        }} />
      </div>
    );
  }

  return (
    <div className={`mx-auto ${isBookingCall ? 'max-w-[1100px] pb-28 sm:pb-28' : 'max-w-[1500px]'} p-4 sm:p-6`}>
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
      <div className="min-w-0 flex-1 space-y-5">
      <button type="button" onClick={() => navigate(backTarget)} className="inline-flex items-center gap-1 text-sm font-semibold text-terracotta hover:underline">
        <ArrowLeft size={15} className={isAr ? 'rotate-180' : ''} /> {isAr ? 'رجوع' : 'Back'}
      </button>
      {callsCard}

      <MissionHeader
        typeConfig={typeConfig}
        typeKeyRaw={ctx.typeKey}
        client={ctx.client}
        draft={draft}
        attemptNumber={ctx.attemptNumber}
        onRecordVisit={() => setShowVisit(true)}
        onBookAppointment={() => setShowApptModal(true)}
        readOnly={readOnly}
        showActions={!isBookingCall}
      />

      {!isBookingCall && clientRec && <div className="alk-sales"><MainProjectInterest client={clientRec} canEdit={canEdit && !readOnly}/><details className="alk-panel"><summary>{isAr ? 'معلومات المشاريع والوحدات' : 'Project and unit information'}</summary><p className="alk-muted">{isAr ? 'متاح أثناء المكالمة؛ اختيار وحدة ليس شرطاً لتسجيل النتيجة.' : 'Available during the interaction. Selecting inventory is optional.'}</p><div className="alk-project-checks">{models.filter(m => ['our_projects','units'].includes(m.name)).map(m => <button type="button" className="alk-secondary" key={m.id} onClick={() => window.open(`/model/${m.name}`, '_blank', 'noopener,noreferrer')}>{isAr ? m.label_ar : m.label_en}</button>)}</div></details></div>}
      {!isBookingCall && <MissionStepper stages={stages} current={stage} onJump={setStage} isAr={isAr} />}

      {/* Booking calls show context, outreach, preferences and result together.
          Other follow-up types retain their guided stages. */}
      <div className="space-y-5">
        {isBookingCall || stage === 'context' ? (
          <>

            <ClientContextCard
              clientId={ctx.clientId}
              client={ctx.client}
              currentFollowupId={record.id}
              phones={ctx.phones}
            />
          </>
        ) : null}

        {isBookingCall || stage === 'call' || stage === 'whatsapp' ? (
          <>
            {record.data.initial_contact_satisfied === true && <p className="alk-notice">{isAr ? 'تم الرد على المكالمة الواردة. راجع التسجيل وسجّل النتيجة؛ لا يلزم اتصال أول آخر.' : 'The inbound call was answered. Review the evidence and record its outcome; another initial call is unnecessary.'}</p>}
            <PrimaryAction
              nativeCall={isBookingCall}
              channel={typeConfig?.primary_channel ?? 'call'}
              phones={ctx.phones}
              clientId={ctx.clientId}
              appointmentId={(draft.appointment_id as string) ?? null}
              manychat={manychat}
              onViewClient={() => setShowClient360(true)}
              taskId={record.id}
            />
            {!isBookingCall && (isAr ? typeConfig?.script?.ar : typeConfig?.script?.en)?.length ? (
              <button
                type="button"
                onClick={() => setShowScript(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-sand px-4 py-2.5 text-sm font-semibold text-copper transition hover:bg-cream"
              >
                <FileText size={16} /> {isAr ? 'سكربت المكالمة' : 'Call script'}
              </button>
            ) : null}
          </>
        ) : null}

        {isBookingCall || stage === 'qualify' ? (
          <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
            <div className="min-w-0 flex-1">
              {prefsOpenFor !== record.id ? (
                <button
                  type="button"
                  onClick={() => setPrefsOpenFor(record.id)}
                  className="inline-flex items-center gap-2 rounded-xl border border-copper/30 bg-copper/5 px-4 py-3 text-sm font-semibold text-copper transition hover:bg-copper/10"
                >
                  <SlidersHorizontal size={16} /> {isAr ? 'إضافة تفضيلات العميل' : 'Add client preferences'}
                </button>
              ) : <>
              <button type="button" onClick={() => setPrefsOpenFor(null)} className="mb-2 text-xs font-semibold text-copper hover:underline">
                {isAr ? 'إخفاء تفضيلات العميل' : 'Hide client preferences'}
              </button>
              <PreferenceSummary
                simpleRiyadh={isBookingCall}
                readOnly={readOnly}
                clientId={ctx.clientId}
                onEditFull={() => setShowClientModal(true)}
                draft={prefDraft}
                onFieldChange={setPrefField}
                meta={qual.meta}
                onApplyRepText={(text) => { if (canEdit && record?.data.followup_status !== 'completed') qual.applyRepText(text); }}
                saveState={prefSave.saveState}
              />
              </>}
            </div>
          </div>
        ) : null}

        {isBookingCall && clientRec && <BookingProjectPreferences key={record.id} client={clientRec} draft={prefDraft} followupId={record.id} readOnly={readOnly} dismissOverlays={showApptModal || showVisit} showSuggestions={prefsOpenFor === record.id} onSelectionChange={onBookingSelectionChange}/>}

        {(isBookingCall || stage === 'confirm' || stage === 'whatsapp') && <SuggestedMessageCard draft={draft} client={ctx.client} isAr={isAr} />}
        {ctx.clientId && record && <SendProjectPanel taskId={record.id} clientId={ctx.clientId} isAr={isAr} readOnly={readOnly}
          projectId={typeof record.data.call_list_project_id === 'string' ? record.data.call_list_project_id : null} />}

        {ctx.typeKey === 'quality_review' && (
          <section className="card p-5" aria-label={isAr ? 'مراجعة الجودة' : 'Quality review'}>
            <h2 className="mb-2 text-base font-bold text-chocolate">{isAr ? 'مراجعة الجودة' : 'Quality review'}</h2>
            <p className="mb-3 text-sm text-charcoal/70">{isAr ? 'قيّم المكالمة أو المحادثة وفق المعايير الخمسة واكتب التصحيحات. حفظ المراجعة يُكمل هذه المهمة ويُبلغ الموظف.' : 'Score the call or conversation on the five points and write the corrections. Saving the review completes this task and tells the employee.'}</p>
            <button type="button" className="rounded-xl bg-copper px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40" disabled={draft.followup_status === 'completed'} onClick={() => setShowQualityReview(true)}>{draft.followup_status === 'completed' ? (isAr ? 'تمت المراجعة' : 'Reviewed') : (isAr ? 'فتح نموذج المراجعة' : 'Open the review form')}</button>
          </section>
        )}

        {isBookingCall || stage === 'confirm' ? (
          <OutcomePanel
            uniformButtons={isBookingCall}
            followupModel={model}
            typeKey={ctx.typeKey}
            draft={draft}
            patchDraft={patchDraft}
            readOnly={readOnly}
            clientId={ctx.clientId}
            phones={ctx.phones}
            onBookAppointment={() => setShowApptModal(true)}
            onSendWhatsApp={openInManyChat}
            onMarkWaiting={handleMarkWaiting}
            onComplete={handleComplete}
            saving={saving}
            taskId={record.id}
            onRequestReservation={ctx.clientId ? () => setShowReservation(true) : undefined}
          />
        ) : null}
      </div>

      {/* ── stage navigation ──────────────────────────────────────────────── */}
      {!isBookingCall && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand/60 pt-4">
        <button
          type="button"
          onClick={goPrevStage}
          disabled={stageIdx === 0}
          className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold text-charcoal/70 hover:bg-cream disabled:opacity-40"
        >
          <ArrowLeft size={15} className={isAr ? 'rotate-180' : ''} /> {isAr ? 'السابق' : 'Back'}
        </button>
        <div className="flex items-center gap-2">
          {stage !== 'confirm' ? (
            <button
              type="button"
              onClick={() => setStage('confirm')}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-copper hover:bg-cream"
            >
              {isAr ? 'سجّل النتيجة' : 'Record outcome'}
            </button>
          ) : null}
          {stageIdx < stages.length - 1 ? (
            <button
              type="button"
              onClick={goNextStage}
              className="inline-flex items-center gap-1 rounded-lg bg-copper px-4 py-2 text-sm font-bold text-white transition hover:bg-terracotta"
            >
              {isAr ? 'التالي' : 'Next'} <ArrowLeft size={15} className={isAr ? '' : 'rotate-180'} />
            </button>
          ) : null}
        </div>
      </div>}

      <div className="border-t border-sand/60 pt-4">
        <button type="button" onClick={goAdvanced} className="inline-flex items-center gap-1 text-sm font-semibold text-copper hover:underline">
          <SlidersHorizontal size={15} /> {isAr ? 'الحقول المتقدمة' : 'Advanced Fields'}
        </button>
      </div>
      </div>
      </div>

      {/* Staged tasks keep their preferences shortcut. Booking calls edit inline. */}
      {isBookingCall && !readOnly && <BookingQuickActions
        isAr={isAr}
        onBookAppointment={() => { setShowVisit(false); setShowApptModal(true); }}
        onRecordVisit={() => { setShowApptModal(false); setShowVisit(true); }}
      />}
      {!isBookingCall && <ClientPrefsFab
        readOnly={readOnly}
        isAr={isAr}
        clientId={ctx.clientId}
        draft={prefDraft}
        meta={qual.meta}
        onFieldChange={setPrefField}
        onApplyRepText={(text) => { if (canEdit && record?.data.followup_status !== 'completed') qual.applyRepText(text); }}
        saveState={prefSave.saveState}
        onEditFull={() => setShowClientModal(true)}
      />}

      {showApptModal && (
        <QuickAppointmentModal
          requireProject={isBookingCall}
          initialProjectId={isBookingCall && bookingSelection.followupId === record.id ? bookingSelection.projectId : null}
          initialUnitIds={isBookingCall && bookingSelection.followupId === record.id ? bookingSelection.unitIds : undefined}
          clientId={ctx.clientId}
          phone={ctx.phones[0] ?? null}
          salesRep={draft.sales_rep}
          followupId={record.id}
          onClose={() => setShowApptModal(false)}
          onSaved={(apptId) => {
            patchDraft({ appointment_id: apptId });
            setShowApptModal(false);
            addToast(isAr ? 'تم إنشاء الموعد' : 'Appointment created', 'success');
          }}
        />
      )}


      {showQualityReview && (
        <QualityReviewForm taskId={record.id} isAr={isAr} onClose={() => setShowQualityReview(false)} />
      )}

      {showReservation && ctx.clientId && (
        <ReservationTool clientId={ctx.clientId} followupId={record.id} onClose={() => void afterReservationTool()} />
      )}

      {showScript && <ScriptModal typeConfig={typeConfig} onClose={() => setShowScript(false)} />}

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
