import { useInventoryDraft } from './InventoryDraft';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Overlay } from "@/components/ui/standard/Overlay";
import { UserFacingError } from "@/components/ui/standard/UserFacingError";
import { InventoryForm, InventorySelect, InventoryDateField, InventoryButton } from './InventoryControls';
import { TextField, useStandardForm } from '@/components/ui/standard/Field';
import { companyProfileNow } from "@/lib/companyProfile/client";
import { fillCompanyInDocument } from "@/lib/companyProfile/format";
import { useEffect, useRef, useState } from "react";
import { FailureBanner, RevealedFailureBanner } from "@/components/ui/standard/FailureBanner";
import { money, Num } from "@/components/ui/standard/format";
import { useNavigate } from "react-router-dom";
import type { AppRecord } from "@/types";
import { useAppStore } from "@/stores/appStore";
import {
  canEditRecord,
  getFieldPermission,
  hasPermission,
} from "@/lib/permissions";
import { modelByName, fieldByCandidates } from "@/lib/projects/projectView";
import { useUnitTitle } from "@/lib/projects/useUnitTitle";
import {
  activeOffer,
  commercialStatus,
  linkedId,
  isOpenForSale,
} from "@/lib/inventory/commercial";
import {
  inventoryAction,
  refreshInventory,
  useInventoryState,
} from "@/lib/inventory/client";
import {
  openInventoryPdf,
  preserveInventoryPdf,
} from "@/lib/inventory/documents";
import {
  listTemplatesForModel,
  type DocumentTemplateBinding,
} from "@/lib/documents/templateRegistry";
import { RECORD_DOC_STARTERS } from "@/lib/documents/recordDocTemplates";
import { useApplyViewScope } from "@/hooks/usePermission";
import RecordFilesPanel from "@/pages/Records/components/RecordFilesPanel";
import ReservationTool from "@/components/ReservationTool";
import ReservationGates from "./ReservationGates";
import { useHas } from "@/lib/access/useAccess";
import { dealError } from "@/lib/deals/errors";
import { CancelReservation } from "@/pages/Sales/Deals/CancelReservation";

export interface CommercialEditorRequest { kind: 'offer' | 'reservation'; draftId: string }
interface CommercialProps { unit: AppRecord; isAr: boolean; editor?: CommercialEditorRequest; onRequestEditor?: (request: CommercialEditorRequest) => void; onCloseEditor?: () => void }
export default function CommercialPanel(props: CommercialProps) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ""}`);
  return <CommercialForScope key={`${actor}:${props.unit.id}:${props.editor?.kind ?? "panel"}:${props.editor?.draftId ?? "none"}`} {...props} />;
}
function CommercialForScope({ unit, isAr, editor, onRequestEditor, onCloseEditor }: CommercialProps) {
  const store = useAppStore();
  const inventory = useInventoryState();
  const unitTitleOf = useUnitTitle(isAr);
  const navigate = useNavigate();
  const [form, setForm] = useState<"offer" | "reservation" | null>(null);
  const [draftId, setDraftId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false), [draftAcknowledged, setDraftAcknowledged] = useState(false);
  const initializedEditor = useRef('');
  const mounted = useRef(true), runLock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [attempt, setAttempt] = useState(0);
  const sectionRef = useRef<HTMLElement>(null), draftValidation = useStandardForm(), askValidation = useStandardForm();
  const lastCommand = useRef<{ action: string; id?: string; payload: Record<string, unknown> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The reservation being cancelled: its window also decides on the money paid (docs/sales/deal-money.md).
  const [cancelling, setCancelling] = useState<string | null>(null), [cancelled, setCancelled] = useState<{ id: string; text: string } | null>(null);
  // Actions that need their reason or evidence first (docs/sales/lead-to-keys.md):
  // approving a discount (a reason) and recording the sale (the deed or sale contract number).
  const [ask, setAsk] = useState<{ action: string; id: string; field: "reason" | "deed_number" } | null>(null);
  const [askValue, setAskValue] = useState("");
  const [templates, setTemplates] = useState<DocumentTemplateBinding[]>([]);
  const [templateError, setTemplateError] = useState(false), [templateAttempt, setTemplateAttempt] = useState(0), [managementReason, setManagementReason] = useState("");
  const templateRequest = useRef(0), templateScope = useRef("");
  const [initialValues, setInitialValues] = useState<Record<string, string>>({}), [editVersion, setEditVersion] = useState("");
  const [reservationTool, setReservationTool] = useState(false);
  const om = modelByName(store.models, "offer_prices");
  const rm = modelByName(store.models, "reservations");
  const um = modelByName(store.models, "units");
  const cm = modelByName(store.models, "clients");
  const scopedOffers = useApplyViewScope(
    om,
    om ? (store.records[om.id] ?? []) : [],
  );
  const scopedReservations = useApplyViewScope(
    rm,
    rm ? (store.records[rm.id] ?? []) : [],
  );
  const clients = useApplyViewScope(cm, cm ? (store.records[cm.id] ?? []) : []);
  const offers = scopedOffers.filter(
    (r) => linkedId(r.data.unit_id) === unit.id,
  );
  const reservations = scopedReservations.filter(
    (r) => linkedId(r.data.unit_id) === unit.id,
  );
  const status = commercialStatus(unit);
  const txt = (ar: string, en: string) => (isAr ? ar : en);
  const amountText = (value: unknown) => value == null || value === '' || !Number.isFinite(Number(value)) ? '—' : money(Number(value), isAr ? 'ar' : 'en');
  const dateText = (value: unknown) => { if (!value) return '—'; const date = new Date(String(value)); return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(date); };
  const failureText = (reason: unknown) => {
    const raw = reason instanceof Error ? reason.message : String(reason), translated = dealError(reason, true);
    if (/42501|permission|forbidden|denied|\b403\b/i.test(raw)) return txt('ليست لديك صلاحية إكمال هذا الإجراء.', 'You do not have permission to complete this action.');
    return translated !== raw ? dealError(reason, isAr) : txt('لم يكتمل الإجراء. ما أدخلته ما زال هنا؛ حاول مرة أخرى.', 'The action did not finish. Your entries are still here; try again.');
  };
  const can = (m: typeof om, action: "create" | "edit") =>
    !!store.currentUserId &&
    !!m &&
    hasPermission(
      store.currentUserId,
      store.users,
      store.profiles,
      m.id,
      action,
      store.previewProfileId,
    );
  const sf = fieldByCandidates(um, ["unit_status"]);
  const canUnit =
    !!store.currentUserId &&
    !!um &&
    !!sf &&
    canEditRecord(
      store.currentUserId,
      store.users,
      store.profiles,
      store.roles,
      um,
      unit,
      store.previewProfileId,
    ) &&
    getFieldPermission(
      store.currentUserId,
      store.users,
      store.profiles,
      um.id,
      sf,
      store.previewProfileId,
    ) === "editable";
  const open = isOpenForSale(unit);
  // Level Zero phase 4: confirming, discounts and refunds need reservations.confirm.
  const draftAuthority = () => {
    const state = useAppStore.getState(), model = form === 'offer' ? om : rm;
    if (!state.authUid || !state.currentUserId || !model || !hasPermission(state.currentUserId, state.users, state.profiles, model.id, 'edit', state.previewProfileId)) return false;
    if (!draftId) return true;
    const record = (state.records[model.id] ?? []).find((row) => row.id === draftId && linkedId(row.data.unit_id) === unit.id);
    return !!record && canEditRecord(state.currentUserId, state.users, state.profiles, state.roles, model, record, state.previewProfileId);
  };
  const canEditDraft = draftAuthority();
  const editableDraftKeys = ['client_id', 'sales_rep', 'offer_amount', 'agreed_price', 'reservation_amount', 'payment_status', 'offer_id', 'offer_date', 'reservation_date', 'valid_until', 'expires_at', 'terms', 'notes', 'template_id'];
  const editableDraft = (value: unknown): Record<string, string> => Object.fromEntries(editableDraftKeys.filter((key) => value && typeof value === 'object' && typeof (value as Record<string, unknown>)[key] === 'string').map((key) => [key, (value as Record<string, string>)[key]!]));
  const [values, setValues, clearValuesDraft, flushValuesDraft] = useInventoryDraft(`inventory-commercial:${unit.id}:${form ?? 'none'}:${draftId ?? 'new'}`, initialValues, {
    ready: !!form, canEdit: canEditDraft, version: editVersion, clean: (value) => ({ ...initialValues, ...editableDraft(value) }), serialize: editableDraft,
    authorize: draftAuthority,
  });

  templateScope.current = `${form}:${om?.id}:${rm?.id}`;
  const holdsConfirm = useHas("sales", "reservations.confirm");
  const visibleTransactions = new Set(
    [...offers, ...reservations].map((r) => r.id),
  );
  const docs = inventory.documents.filter(
    (d) => d.unit_id === unit.id && visibleTransactions.has(d.transaction_id),
  );
  const clientName = (id: unknown) =>
    clients.find((r) => r.id === linkedId(id))?.data.client_name ?? "—";
  const localInputDate = (value: unknown) => {
    const date = new Date(String(value));
    return Number.isNaN(date.getTime())
      ? ""
      : new Date(date.getTime() - date.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16);
  };
  const label = (value: unknown) => {
    const labels: Record<string, [string, string]> = {
      available: ["متاحة", "Available"],
      under_offer: ["تحت العرض", "Under Offer"],
      requested_reservation: ["طلب حجز", "Requested reservation"],
      reserved: ["حجز مؤكد", "Confirmed reservation"],
      sold: ["مباعة", "Sold"],
      blocked: ["موقوفة", "Blocked"],
      draft: ["مسودة", "Draft"],
      sent: ["مرسل", "Sent"],
      pending_approval: ["بانتظار الاعتماد", "Pending approval"],
      accepted: ["مقبول", "Accepted"],
      signed: ["موقّع", "Signed"],
      rejected: ["مرفوض", "Rejected"],
      expired: ["منتهي", "Expired"],
      confirmed: ["مؤكد", "Confirmed"],
      cancelled: ["ملغى", "Cancelled"],
      pending: ["قيد الانتظار", "Pending"],
      paid: ["مدفوع", "Paid"],
      cheque_received: ["استلام شيك", "Cheque received"],
      draft_offer: ["حفظ مسودة عرض", "Save offer draft"],
      draft_reservation: ["حفظ مسودة حجز", "Save reservation draft"],
      generate_reservation_document: ["إنشاء مستند طلب الحجز", "Generate reservation document"],
      issue_offer: ["إصدار العرض", "Issue offer"],
      approve_offer: ["اعتماد العرض", "Approve offer"],
      accept_offer: ["قبول العرض", "Accept offer"],
      reject_offer: ["رفض العرض", "Reject offer"],
      confirm_reservation: ["تأكيد الحجز", "Confirm reservation"],
      cancel_reservation: ["إلغاء الحجز", "Cancel reservation"],
      mark_reservation_sent: ["إرسال نموذج الحجز", "Reservation form sent"],
      attach_reservation_file: ["إرفاق مستند الحجز", "Reservation document attached"],
      set_payment_method: ["تحديد طريقة الدفع", "Payment method set"],
      request_refund: ["طلب استرداد", "Refund requested"],
      approve_refund: ["اعتماد الاسترداد", "Refund approved"],
      mark_refund_paid: ["دفع الاسترداد", "Refund paid"],
      cash: ["نقداً", "Cash"],
      financing: ["تمويل", "Financing"],
      sell: ["تسجيل البيع", "Record sale"],
      block: ["إيقاف الوحدة", "Block unit"],
      unblock: ["إتاحة الوحدة", "Unblock unit"],
    };
    const l = labels[String(value)];
    return l ? txt(...l) : String(value ?? "—");
  };
  useEffect(() => {
    if (!inventory.ready && !inventory.loading) void refreshInventory();
  }, [unit.id]);
  const loadTemplates = async () => {
    const model = form === 'offer' ? om : rm, scope = templateScope.current, ticket = ++templateRequest.current;
    if (!form || !model) return true;
    try { const next = await listTemplatesForModel(model.id); if (!mounted.current || scope !== templateScope.current || ticket !== templateRequest.current) return false; setTemplates(next); setTemplateError(false); return true; }
    catch { if (mounted.current && scope === templateScope.current && ticket === templateRequest.current) { setTemplateError(true); setTemplateAttempt((n) => n + 1); } return false; }
  };
  useEffect(() => { setTemplates([]); setTemplateError(false); void loadTemplates(); return () => { templateRequest.current++; }; }, [form, om?.id, rm?.id]);
  const begin = (kind: 'offer' | 'reservation', draft?: AppRecord) => {
    if (!editor && draft && onRequestEditor) { onRequestEditor({ kind, draftId: draft.id }); return; }
    setDraftAcknowledged(false);
    setDraftId(draft?.id); setError(null); setForm(kind);
    const tomorrow = localInputDate(new Date(Date.now() + 7 * 86400000).toISOString());
    const base: Record<string, string> = draft ? Object.fromEntries(Object.entries(draft.data).map(([key, value]) => [key, value == null ? '' : String(value)])) : {
      client_id: '', sales_rep: store.currentUserId ?? '', offer_amount: String(unit.data.total_price ?? ''), agreed_price: String(unit.data.total_price ?? ''), reservation_amount: '0', payment_status: 'pending', valid_until: tomorrow, expires_at: tomorrow, terms: '', notes: '', offer_id: '', template_id: '', offer_date: localInputDate(new Date().toISOString()).slice(0, 10), reservation_date: localInputDate(new Date().toISOString()).slice(0, 10),
    };
    if (draft) Object.assign(base, { expected_version: String(draft.version), template_id: String(draft.data.document_template_id ?? ''), valid_until: localInputDate(draft.data.valid_until), expires_at: localInputDate(draft.data.expires_at), offer_date: String(draft.data.offer_date ?? '').slice(0, 10), reservation_date: String(draft.data.reservation_date ?? '').slice(0, 10) });
    setInitialValues(base); setEditVersion(draft ? `${draft.id}:${draft.version}:${draft.updated_at}` : `${unit.id}:${unit.version}`);
  };
  const editorRecord = editor ? (editor.kind === 'offer' ? offers : reservations).find((row) => row.id === editor.draftId) : null;
  const editorModel = editor?.kind === 'offer' ? om : rm;
  const canStartEditor = !!editorRecord && !!editorModel && can(editorModel, 'edit') && !!store.currentUserId && canEditRecord(store.currentUserId, store.users, store.profiles, store.roles, editorModel, editorRecord, store.previewProfileId);
  useEffect(() => {
    if (!editor || !editorRecord || !canStartEditor || !inventory.ready) return;
    const key = `${editor.kind}:${editor.draftId}`;
    if (initializedEditor.current === key) return;
    initializedEditor.current = key; begin(editor.kind, editorRecord);
  }, [editor?.kind, editor?.draftId, editorRecord?.id, canStartEditor, inventory.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeDraft = () => {
    if (busy) return;
    if (!draftAcknowledged) flushValuesDraft();
    setForm(null); setError(null); lastCommand.current = null;
    if (onCloseEditor) onCloseEditor();
    else requestAnimationFrame(() => [...(sectionRef.current?.querySelectorAll<HTMLElement>('[data-inventory-draft]') ?? [])].find((node) => node.dataset.inventoryDraft === draftId)?.focus({ preventScroll: true }));
  };
  const run = async (
    action: string,
    id?: string,
    payload: Record<string, unknown> = {},
  ) => {
    if (runLock.current || !mounted.current || !useInventoryState.getState().ready || ((action === "draft_offer" || action === "draft_reservation") && (draftAcknowledged || !draftAuthority()))) return false;
    const localDraftAtStart = values;
    if (action === "draft_offer" || action === "draft_reservation") flushValuesDraft();
    lastCommand.current = { action, id, payload };
    runLock.current = true; setBusy(true);
    let acknowledged = false;
    try {
      const kind = ["issue_offer", "approve_offer"].includes(action)
        ? "offer_prices"
        : action === "confirm_reservation"
          ? "reservations"
          : null;
      const starter = kind ? RECORD_DOC_STARTERS.find((s) => s.modelName === kind)?.build(isAr) : undefined;
      const templateJson = starter ? fillCompanyInDocument(starter, await companyProfileNow(), isAr ? "ar" : "en") : undefined;
      if (!mounted.current) return false;
      const transactionId = await inventoryAction(action, unit.id, id, {
        ...payload,
        language: isAr ? "ar" : "en",
        template_id: form ? values.template_id || undefined : undefined,
        template_json: templateJson,
      });
      acknowledged = true; lastCommand.current = null;
      if (mounted.current) setError(null);
      if (!mounted.current) return true;
      if (action === "draft_offer" || action === "draft_reservation") { clearValuesDraft(localDraftAtStart); setDraftAcknowledged(true); }
      if (!editor) setForm(null);
      // Transactions survive a PDF failure; the frozen document remains visible for retry.
      for (const doc of useInventoryState
        .getState()
        .documents.filter(
          (d) => d.transaction_id === transactionId && !d.file_id,
        ))
        await preserveInventoryPdf(doc);
      setForm(null);
      if (editor && (action === "draft_offer" || action === "draft_reservation")) onCloseEditor?.();
      return true;
    } catch (e) {
      if (mounted.current) { setError(acknowledged ? txt("تم حفظ الإجراء، لكن ملف PDF لم يكتمل. أعد حفظ الملف من المستندات أدناه.", "The action was saved, but the PDF did not finish. Retry the file under Issued documents below.") : failureText(e)); setAttempt((n) => n + 1); }
      return acknowledged;
    } finally {
      runLock.current = false; if (mounted.current) setBusy(false);
    }
  };
  const draftPayload = (entries?: FormData): Record<string, string> => {
    const payload = { ...values, ...(entries ? Object.fromEntries(entries) : {}) } as Record<string, string>;
    for (const key of ['valid_until', 'expires_at']) if (payload[key]) payload[key] = new Date(payload[key]).toISOString();
    return payload;
  };
  const retryLast = async () => {
    const command = lastCommand.current;
    if (!command || runLock.current) throw new UserFacingError(txt('الإجراء غير متاح الآن.', 'This action is not available now.'));
    const isDraft = command.action === "draft_offer" || command.action === "draft_reservation";
    const source = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-inventory-action]') ?? [])].find((node) => node.dataset.inventoryAction === command.action && (node.dataset.inventoryTransaction ?? '') === (command.id ?? ''));
    if (isDraft ? !form || !canEditDraft : !source || source.disabled || source.closest('fieldset:disabled')) throw new UserFacingError(txt('الإجراء لم يعد متاحاً. راجع الصلاحيات والحالة الحالية.', 'This action is no longer available. Check the current permissions and status.'));
    let payload = command.payload;
    if (command.action === 'draft_offer' || command.action === 'draft_reservation') {
      if (!draftValidation.check()) throw new UserFacingError(txt('راجع الحقول المطلوبة أولاً.', 'Check the required fields first.'));
      payload = draftPayload();
    } else if (command.action === 'block' || command.action === 'unblock') payload = { notes: managementReason };
    else if (ask && ask.id === command.id && ask.action === command.action) payload = { [ask.field]: askValue.trim(), ...(ask.field === 'reason' ? { notes: askValue.trim() } : {}) };
    if (!await run(command.action, command.id, payload)) throw new UserFacingError(txt('لم تنجح إعادة المحاولة. بياناتك ما زالت هنا.', 'The retry failed. Your entries are still here.'));
    if (ask && ask.id === command.id && ask.action === command.action) setAsk(null);
  };
  const input = (name: string, label: string, type = "text") => type === 'date' || type === 'datetime-local'
    ? <InventoryDateField label={label} name={name} value={values[name] ?? ''} withTime={type === 'datetime-local'} required disabled={busy || !canEditDraft || draftAcknowledged}
        onChange={(value) => setValues((v) => ({ ...v, [name]: value }))} />
    : type === 'number' ? <DecimalMoneyField label={label} name={name} required disabled={busy || !canEditDraft || draftAcknowledged} value={values[name] ?? ''} onChange={(value) => setValues((v) => ({ ...v, [name]: value }))} validate={(value) => value && Number(value) < 0 ? txt('أدخل مبلغاً من 0 فأكثر.', 'Enter an amount of 0 or more.') : undefined} />
    : <TextField label={label} name={name} required={!["notes", "terms"].includes(name)} disabled={busy || !canEditDraft || draftAcknowledged} value={values[name] ?? ''} onChange={(value) => setValues((v) => ({ ...v, [name]: value }))} />;

  const askBtn = (label: string, action: string, id: string, field: "reason" | "deed_number") => (
    <InventoryButton data-inventory-action={action} data-inventory-transaction={id}
      type="button"
      disabled={busy || !inventory.ready}
      onClick={() => { setAsk({ action, id, field }); setAskValue(""); }}
      className="rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40"
    >
      {label}
    </InventoryButton>
  );
  const submitAsk = async () => {
    if (!ask || !askValidation.check()) return;
    const source = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-inventory-action]') ?? [])].find((node) => node.dataset.inventoryAction === ask.action && node.dataset.inventoryTransaction === ask.id);
    if (!source || source.disabled) { setError(txt('الإجراء لم يعد متاحاً. راجع الصلاحيات والحالة الحالية.', 'This action is no longer available. Check the current permissions and status.')); setAttempt((n) => n + 1); return; }
    if (await run(ask.action, ask.id, { [ask.field]: askValue.trim(), ...(ask.field === 'reason' ? { notes: askValue.trim() } : {}) })) setAsk(null);
  };
  const askForm = (id: string) => ask && ask.id === id && <Overlay open title={label(ask.action)} closeBlocked={busy}
    onClose={() => { if (!busy) { setAsk(null); setError(null); lastCommand.current = null; } }}
    primary={{ label: label(ask.action), tone: 'danger', busy, onClick: submitAsk }}
    secondary={{ label: txt('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!busy) { setAsk(null); setError(null); lastCommand.current = null; } } }}>
    <InventoryForm form={askValidation} onSubmit={() => { void submitAsk(); }}>
      <TextField label={ask.field === 'deed_number' ? txt('رقم الصك أو عقد البيع (يُسجَّل الإفراغ والبيع معاً)', 'Deed or sale contract number (records the transfer and the sale together)')
        : txt('سبب اعتماد الخصم', 'Why the discount is approved')}
        dir={ask.field === 'deed_number' ? 'ltr' : undefined} value={askValue} onChange={setAskValue} maxLength={ask.field === 'deed_number' ? 60 : 500} required disabled={busy} />
      {error && <FailureBanner message={error} attempt={attempt} onRetry={lastCommand.current ? retryLast : undefined} onClose={() => setError(null)} />}
    </InventoryForm>
  </Overlay>;
  const btn = (
    label: string,
    action: string,
    id?: string,
    payload?: Record<string, unknown>,
  ) => (
    <InventoryButton
      type="button"
      disabled={busy || !inventory.ready}
      data-inventory-action={action}
      data-inventory-transaction={id}
      onClick={() => void run(action, id, payload)}
      className="rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40"
    >
      {label}
    </InventoryButton>
  );
  if (editor && (!editorRecord || !canStartEditor || !form)) return <TaskPage title={editor.kind === 'offer' ? txt('مسودة عرض سعر', 'Price offer draft') : txt('مسودة حجز', 'Reservation draft')} onClose={onCloseEditor ?? closeDraft}>
    {!inventory.ready || !store.initialized ? <LoadingShapes variant="cards" /> : <FailureBanner placement="in-place" message={txt('هذه المسودة غير متاحة بصلاحياتك الحالية. ارجع إلى تفاصيل الوحدة.', 'This draft is unavailable with your current permissions. Return to the unit details.')} attempt={0} />}
  </TaskPage>;
  if (form) return <TaskPage open title={form === 'offer' ? txt('مسودة عرض سعر', 'Price offer draft') : txt('مسودة حجز', 'Reservation draft')}
          onClose={closeDraft} closeBlocked={busy}
          primary={{ label: txt('حفظ المسودة', 'Save Draft'), busy, disabledReason: draftAcknowledged ? txt('حُفظت المسودة. أغلق المحرر لعرض المستندات الصادرة.', 'The draft was saved. Close the editor to view issued documents.') : canEditDraft && inventory.ready ? undefined : txt('تحتاج صلاحية تعديل المسودة ومخزوناً متاحاً.', 'Editing this draft requires permission and available inventory.'),
            onClick: async () => { if (canEditDraft && inventory.ready && draftValidation.check()) await run(form === 'offer' ? 'draft_offer' : 'draft_reservation', draftId, draftPayload()); } }}
          secondary={{ label: txt('إغلاق', 'Close'), onClick: closeDraft }}>
        <InventoryForm form={draftValidation}
          className="inventory-commercial grid gap-4 md:grid-cols-2"
          onSubmit={(entries) => {
            const payload = draftPayload(entries);
            void run(
              form === "offer" ? "draft_offer" : "draft_reservation",
              draftId,
              payload,
            );
          }}
        >
          {error && <div className="col-span-full"><RevealedFailureBanner message={error} attempt={attempt} onRetry={lastCommand.current ? retryLast : undefined} onClose={() => setError(null)} /></div>}
          {templateError && <FailureBanner placement="in-place" message={txt('تعذّرت قراءة قوالب المستندات.', 'Document templates could not be read.')} attempt={templateAttempt} onRetry={async () => { if (!await loadTemplates()) throw new Error('template_read_refused'); }} />}
          <InventorySelect disabled={busy || !canEditDraft || draftAcknowledged}
              name="client_id"
              required
              aria-label={txt("العميل", "Client")}
              className="form-input w-full mt-1"
              value={values.client_id}
              onChange={(e) =>
                setValues((v) => ({ ...v, client_id: e.target.value }))
              }
            >
              <option value="">{txt("اختر العميل", "Choose client")}</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {String(c.data.client_name ?? c.data.name ?? c.id)}
                </option>
              ))}
            </InventorySelect>
          {input(
            form === "offer" ? "offer_amount" : "agreed_price",
            form === "offer"
              ? txt("السعر المعروض (ر.س)", "Offered price (SAR)")
              : txt("سعر البيع المتفق عليه (ر.س)", "Agreed sale price (SAR)"),
            "number",
          )}
          <p className="text-xs text-charcoal/50">
            {txt("سعر القائمة", "List price")}:{" "}
            <Num>{amountText(unit.data.total_price)}</Num> ·{" "}
            {txt("حد الخصم دون اعتماد", "Discount approval threshold")}:{" "}
            {inventory.discountLimit}%
          </p>
          {form === "reservation" &&
            Number(values.agreed_price) > 0 &&
            Number(values.agreed_price) < Number(unit.data.total_price) && (
              <p className="text-xs text-amber-800">
                {txt(
                  "سعر أقل من سعر القائمة: اكتب سببه في الملاحظات، ويُحفظ مع من اعتمده ومتى.",
                  "A price below the list price: write its reason in Notes; it is kept with who approved it and when.",
                )}
              </p>
            )}
          {form === "reservation" && (
            <>
              {input(
                "reservation_amount",
                txt("مبلغ الحجز (ر.س)", "Reservation amount (SAR)"),
                "number",
              )}
              <InventorySelect disabled={busy || !canEditDraft || draftAcknowledged}
                  name="payment_status"
                  aria-label={txt("حالة الدفع", "Payment status")}
                  className="form-input w-full"
                  value={values.payment_status}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, payment_status: e.target.value }))
                  }
                >
                  {[
                    ["pending", txt("قيد الانتظار", "Pending")],
                    ["paid", txt("مدفوع", "Paid")],
                    ["cheque_received", txt("استلام شيك", "Cheque received")],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </InventorySelect>
              <InventorySelect disabled={busy || !canEditDraft || draftAcknowledged}
                  name="offer_id"
                  aria-label={txt("العرض المرتبط", "Linked offer")}
                  className="form-input w-full"
                  value={values.offer_id}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, offer_id: e.target.value }))
                  }
                >
                  <option value="">—</option>
                  {offers
                    .filter(
                      (o) =>
                        activeOffer(o) &&
                        linkedId(o.data.client_id) === values.client_id,
                    )
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {amountText(o.data.offer_amount)}
                      </option>
                    ))}
                </InventorySelect>
            </>
          )}
          {input(
            form === "offer" ? "offer_date" : "reservation_date",
            form === "offer"
              ? txt("تاريخ العرض", "Offer date")
              : txt("تاريخ بدء الحجز", "Reservation start date"),
            "date",
          )}
          {input(
            form === "offer" ? "valid_until" : "expires_at",
            txt("صالح حتى", "Valid until"),
            "datetime-local",
          )}
          <InventorySelect disabled={busy || !canEditDraft || draftAcknowledged}
              name="sales_rep"
              required
              aria-label={txt("ممثل المبيعات", "Sales representative")}
              className="form-input w-full"
              value={values.sales_rep}
              onChange={(e) =>
                setValues((v) => ({ ...v, sales_rep: e.target.value }))
              }
            >
              {store.users
                .filter((u) => u.is_active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {isAr ? u.name_ar : u.name_en}
                  </option>
                ))}
            </InventorySelect>
          {input("terms", txt("الشروط", "Terms"))}
          {input("notes", txt("ملاحظات", "Notes"))}
          {templates.length > 0 && (
            <InventorySelect disabled={busy || !canEditDraft || draftAcknowledged}
                name="template_id"
                aria-label={txt("قالب المستند", "Document template")}
                className="form-input w-full"
                value={values.template_id}
                onChange={(e) =>
                  setValues((v) => ({ ...v, template_id: e.target.value }))
                }
              >
                <option value="">
                  {txt("القالب الافتراضي", "Default template")}
                </option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {isAr ? t.label_ar : t.label_en}
                  </option>
                ))}
              </InventorySelect>
          )}
        </InventoryForm></TaskPage>;
  return (
    <section ref={sectionRef}
      className="inventory-commercial space-y-4 border-t border-sand pt-4"
      aria-label={txt("الإجراءات التجارية", "Commercial actions")}
    >
      <h3 className="font-bold text-copper">
        {txt("الحجوزات", "Reservations")}
      </h3>
      {!!unit.data.unit_stage && <p className="text-xs text-charcoal/75">
        {txt("مرحلة الوحدة: ", "Unit stage: ")}
        {unit.data.unit_stage === "حجز" ? txt("حجز مؤكد", "Confirmed reservation") : unit.data.unit_stage === "طلب حجز" ? txt("طلب حجز", "Requested reservation") : String(unit.data.unit_stage)}
      </p>}
      {!inventory.ready && (
        <p className="text-xs text-amber-800">
          {txt(
            "الإجراءات غير متاحة حتى تجهيز قاعدة بيانات المخزون.",
            "Commercial actions are unavailable until the inventory backend is ready.",
          )}
        </p>
      )}
      {error && !form && !ask && (
        <FailureBanner message={error} attempt={attempt} onRetry={lastCommand.current ? retryLast : undefined} onClose={() => setError(null)} />
      )}
      <div className="flex flex-wrap gap-2">
        {open && can(rm, "create") && (
          <InventoryButton
            disabled={!inventory.ready || busy}
            onClick={() => setReservationTool(true)}
            className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
          >
            {txt("إنشاء حجز", "Create Reservation")}
          </InventoryButton>
        )}
      </div>

      <div className="space-y-2">
        {offers.map((o) => (
          <article
            key={o.id}
            className="border border-sand rounded-lg p-3 space-y-2 text-xs"
          >
            <div className="flex justify-between">
              <strong>
                {txt("عرض سعر", "Price Offer")} · <Num>{amountText(o.data.offer_amount)}</Num>
              </strong>
              <span>{label(o.data.offer_status)}</span>
            </div>
            <div>
              {String(clientName(o.data.client_id))} ·{" "}
              {dateText(o.data.valid_until)}
            </div>
            {can(om, "edit") && (
              <div className="flex flex-wrap gap-1">
                {o.data.offer_status === "draft" && (
                  <>
                    <InventoryButton
                      data-inventory-draft={o.id} onClick={() => begin("offer", o)}
                      className="text-copper"
                    >
                      {txt("تعديل المسودة", "Edit draft")}
                    </InventoryButton>
                    {btn(
                      txt("إصدار العرض", "Issue Offer"),
                      "issue_offer",
                      o.id,
                    )}
                  </>
                )}
                {o.data.offer_status === "pending_approval" &&
                  holdsConfirm &&
                  askBtn(
                    txt("اعتماد وإصدار", "Approve & Issue"),
                    "approve_offer",
                    o.id,
                    "reason",
                  )}
                {o.data.offer_status === "sent" &&
                  btn(
                    txt("تسجيل القبول", "Record acceptance"),
                    "accept_offer",
                    o.id,
                  )}
                {["draft", "sent", "accepted", "pending_approval"].includes(
                  String(o.data.offer_status),
                ) &&
                  btn(txt("رفض العرض", "Reject Offer"), "reject_offer", o.id)}
              </div>
            )}
            {askForm(o.id)}
            <InventoryButton
              className="text-copper"
              onClick={() =>
                navigate(`/model/clients/${linkedId(o.data.client_id)}`)
              }
            >
              {txt("فتح العميل والمتابعة", "Open client & follow-ups")}
            </InventoryButton>
          </article>
        ))}
      </div>
      <div className="space-y-2">
        {reservations.map((r) => (
          <article
            key={r.id}
            className="border border-sand rounded-lg p-3 space-y-2 text-xs"
          >
            <div className="flex justify-between">
              <strong>
                {txt("حجز", "Reservation")} ·{" "}
                <Num>{amountText(r.data.agreed_price)}</Num>
              </strong>
              <span>{label(r.data.reservation_status)}</span>
            </div>
            <InventoryButton
              type="button"
              className="text-copper standard-link"
              onClick={() => navigate(`/sales-workspace/deals?deal=${r.id}`)}
            >
              {txt("فتح الصفقة", "Open the deal")}
            </InventoryButton>
            <div>
              {String(clientName(r.data.client_id))} · {txt("انتهاء", "Expiry")}
              : {dateText(r.data.expires_at)}
            </div>
            <div>
              {txt("المبلغ وحالة الدفع", "Amount & payment")}:{" "}
              <Num>{amountText(r.data.reservation_amount)}</Num> ·{" "}
              {label(r.data.payment_status)}
            </div>
            {can(rm, "edit") && (
              <div className="flex flex-wrap gap-1">
                {r.data.reservation_status === "draft" && (
                  <>
                    {!docs.some(d => d.transaction_id === r.id) && (
                    <InventoryButton
                      className="text-copper"
                      data-inventory-draft={r.id} onClick={() => begin("reservation", r)}
                    >
                      {txt("تعديل المسودة", "Edit draft")}
                    </InventoryButton>
                    )}
                  </>
                )}
                {["draft", "confirmed"].includes(
                  String(r.data.reservation_status),
                ) &&
                  canUnit &&
                  <InventoryButton type="button" aria-haspopup="dialog" disabled={busy || !inventory.ready} onClick={() => setCancelling(r.id)}
                    data-inventory-action="cancel_reservation" data-inventory-transaction={r.id}>
                    {txt("إلغاء الحجز", "Cancel Reservation")}
                  </InventoryButton>}
                {r.data.reservation_status === "confirmed" &&
                  canUnit &&
                  askBtn(txt("تسجيل البيع", "Mark as Sold"), "sell", r.id, "deed_number")}
              </div>
            )}
            {askForm(r.id)}
            {cancelled?.id === r.id && <p role="status" className="inventory-metadata">{cancelled.text}</p>}
            {cancelling === r.id && <CancelReservation id={r.id} onClose={() => setCancelling(null)}
              context={[clientName(r.data.client_id), unitTitleOf(unit.id)].filter(Boolean).join(' · ')}
              onCancel={async (payload, after) => {
                if (!canUnit || !can(rm, 'edit')) throw new UserFacingError(txt('الإجراء لم يعد متاحاً. راجع الصلاحيات والحالة الحالية.', 'This action is no longer available. Check the current permissions and status.'));
                await inventoryAction('cancel_reservation', unit.id, r.id, payload);
                if (mounted.current) { setCancelling(null); setCancelled({ id: r.id, text: [txt('أُلغي الحجز وعادت الوحدة متاحة للبيع.', 'The reservation was cancelled and the unit is back on sale.'), after].filter(Boolean).join(' ') }); }
              }} />}
            <ReservationGates
              reservation={r}
              isAr={isAr}
              canAct={can(rm, "edit") && canUnit && inventory.ready}
              canConfirm={holdsConfirm}
              busy={busy}
              run={async (action, id, payload) => { if (!await run(action, id, payload)) throw new UserFacingError(txt('لم يكتمل الإجراء. راجع الصلاحيات والحالة الحالية.', 'The action did not finish. Check the current permissions and status.')); }}
            />
            <RecordFilesPanel modelId={r.model_id} recordId={r.id} />
          </article>
        ))}
      </div>
      {canUnit && status !== "sold" && status !== "reserved" && (
        <InventoryForm
          onSubmit={(data) => {
            void run(status === "blocked" ? "unblock" : "block", undefined, {
              notes: data.get("reason"),
            });
          }}
          className="flex gap-2"
        >
          <TextField required name="reason" label={txt('سبب الإدارة', 'Management reason')} value={managementReason} onChange={setManagementReason} disabled={busy || !inventory.ready} />
          <InventoryButton data-inventory-action={status === "blocked" ? "unblock" : "block"}
            disabled={busy || !inventory.ready}
            className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
          >
            {status === "blocked"
              ? txt("إتاحة الوحدة", "Unblock Unit")
              : txt("إيقاف الوحدة", "Block Unit")}
          </InventoryButton>
        </InventoryForm>
      )}
      <h4 className="text-sm font-bold">
        {txt("المستندات الصادرة", "Issued documents")}
      </h4>
      {docs.map((doc) => (
        <div key={doc.id} className="text-xs flex justify-between gap-2">
          <span>
            {doc.kind === "offer"
              ? txt("عرض سعر", "Price Offer")
              : txt("حجز", "Reservation")}{" "}
            · {doc.language.toUpperCase()}
          </span>
          <InventoryButton
            className="text-copper"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              void (
                doc.file_id
                  ? openInventoryPdf(doc.file_id)
                  : preserveInventoryPdf(doc)
              )
                .catch((e) => setError(String(e)))
                .finally(() => setBusy(false));
            }}
          >
            {doc.file_id
              ? txt("فتح PDF المحفوظ", "Open saved PDF")
              : txt("توليد وحفظ PDF", "Generate & preserve PDF")}
          </InventoryButton>
        </div>
      ))}
      <RecordFilesPanel modelId={unit.model_id} recordId={unit.id} />
      <h4 className="text-sm font-bold">
        {txt("سجل الإجراءات", "Transaction history")}
      </h4>
      <ol className="space-y-2 text-xs">
        {inventory.events
          .filter(
            (e) =>
              e.unit_id === unit.id &&
              (!e.transaction_id || visibleTransactions.has(e.transaction_id)),
          )
          .map((e) => (
            <li key={e.id} className="border-s-2 border-sand ps-2">
              <div>
                {label(e.action)} · {label(e.before_status)} →{" "}
                {label(e.after_status)}
              </div>
              <div className="text-charcoal/50">
                {dateText(e.created_at)}{" "}
                ·{" "}
                {isAr
                  ? store.users.find((u) => u.id === e.actor_id)?.name_ar
                  : store.users.find((u) => u.id === e.actor_id)?.name_en}
              </div>
              {e.details.notes && <div>{e.details.notes}</div>}
            </li>
          ))}
      </ol>
      {reservationTool && <ReservationTool unitId={unit.id} onClose={() => setReservationTool(false)} />}
    </section>
  );
}
