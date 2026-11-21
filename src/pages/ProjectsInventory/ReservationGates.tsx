import { InventorySelect, InventoryButton, InventoryForm } from './InventoryControls';
/**
 * A reservation's progress card (docs/reservation-signing.md): every step from
 * the request to the signed copy, with who did it and when, and the actions
 * for each step — the customer link (SMS, copy, WhatsApp) or the manual route
 * (download the PDF, attach the paper-signed form and the receipt). The agent
 * who made the request confirms the payment; confirming applies the company
 * signature from Sales settings and stores the final signed PDF. Every gate is
 * enforced in the database (app_inventory_action, app_reservation_staff).
 * Cancelled or expired reservations with payment evidence keep the refund path.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Banknote, CheckCircle2, CircleDashed, Copy, Download, FileCheck2, Link2Off, MessageCircle, MessageSquare, Paperclip, Send, ShieldCheck } from 'lucide-react';
import type { JSONContent } from '@tiptap/core';
import type { AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { listRecordFiles } from '@/lib/files/recordFiles';
import { signDownloadUrl, signViewUrl, uploadFile } from '@/lib/files/client';
import ReservationFilePreview, { type ViewableFile } from './ReservationFilePreview';
import { linkedId } from '@/lib/inventory/commercial';
import { openInventoryPdf } from '@/lib/inventory/documents';
import { refreshInventory } from '@/lib/inventory/client';
import { buildSignedReservationPdf, type ReservationSignatures } from '@/lib/reservations/pdf';
import { companyProfileNow } from '@/lib/companyProfile/client';
import { copyMessage, linkMessage, reservationLinkUrl, reservationStaff, sendReservationSms, SmsDisabledError, whatsappShareUrl, type StaffSigningState } from '@/lib/reservations/signing';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Overlay } from '@/components/ui/standard/Overlay';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { money } from '@/components/ui/standard/format';
import { dealError } from '@/lib/deals/errors';

export interface ReservationFile { id: string; name: string; mime?: string }
export interface ReservationGateActions {
  run: (action: string, reservationId: string, payload?: Record<string, unknown>) => Promise<void>;
  listFiles: (reservation: AppRecord) => Promise<ReservationFile[]>;
  /** Signing calls; local QA injects synthetic ones. */
  staff?: <T>(action: string, transactionId: string, payload?: Record<string, unknown>) => Promise<T>;
  sms?: (transactionId: string, kind: 'link' | 'copy') => Promise<{ phone_masked: string; channel?: 'whatsapp_api' | 'sms' }>;
  saveSignedCopy?: (reservation: AppRecord, pdf: Blob) => Promise<string>;
  /** A viewable URL for a reservation file (the receipt preview). */
  viewFile?: (fileId: string) => Promise<ViewableFile>;
}
/** Disposable local QA injects actions here; production uses the panel's own. */
export const ReservationGateActionsContext = createContext<ReservationGateActions | null>(null);

const defaultListFiles = async (r: AppRecord): Promise<ReservationFile[]> =>
  (await listRecordFiles(r.model_id, r.id)).map((e) => ({ id: e.file.id, name: e.file.title || e.file.original_name, mime: e.file.mime_type }));
const defaultViewFile = (id: string): Promise<ViewableFile> => signViewUrl(id);
const defaultSaveCopy = async (r: AppRecord, pdf: Blob, number: string): Promise<string> =>
  (await uploadFile(new File([pdf], `نموذج-حجز-موقع-${number}.pdf`, { type: 'application/pdf' }), { modelId: r.model_id, recordId: r.id })).id;

/** What still blocks confirmation (the same order the database reports). */
export function confirmationGaps(d: Record<string, unknown>, canConfirm: boolean, signatureReady = true): Array<{ key: string; en: string; ar: string }> {
  const gaps: Array<{ key: string; en: string; ar: string }> = [];
  if (!d.sent_at) gaps.push({ key: 'sent', en: 'Send the form to the client', ar: 'أرسل النموذج للعميل' });
  if (!d.signed_document_file_id && !d.client_signed_at) gaps.push({ key: 'signed', en: 'The client has not signed yet', ar: 'لم يوقّع العميل بعد' });
  if (!d.payment_evidence_file_id) gaps.push({ key: 'payment', en: 'The payment receipt is missing', ar: 'إيصال الدفع غير مرفق' });
  if (!signatureReady) gaps.push({ key: 'company', en: 'Add the company signature in Sales settings → Reservation form', ar: 'أضف توقيع الشركة في إعدادات المبيعات ← نموذج الحجز' });
  if (!canConfirm) gaps.push({ key: 'permission', en: 'Only the requesting agent or someone with “Confirm reservations” can confirm', ar: 'التأكيد لموظف المبيعات صاحب الطلب أو لمن لديه صلاحية «تأكيد الحجوزات»' });
  return gaps;
}

const CHANNEL: Record<string, [string, string]> = {
  link: ['رابط', 'link'], sms: ['رسالة نصية', 'SMS'], whatsapp: ['واتساب الموظف', 'the agent’s WhatsApp'], whatsapp_api: ['واتساب الرسمي', 'official WhatsApp'], email: ['بريد', 'email'], in_person: ['حضورياً', 'in person'], other: ['يدوياً', 'manually'],
};

type GateProps = {
  reservation: AppRecord; isAr: boolean; canAct: boolean; canConfirm: boolean; busy: boolean;
  run: (action: string, reservationId: string, payload?: Record<string, unknown>) => Promise<void>;
};
export default function ReservationGates(props: GateProps) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  return <ScopedReservationGates key={`${actor}:${props.reservation.id}`} {...props} />;
}
function ScopedReservationGates({ reservation, isAr, canAct: canActProp, canConfirm: canConfirmProp, busy: busyProp, run }: {
  reservation: AppRecord; isAr: boolean; canAct: boolean; canConfirm: boolean; busy: boolean;
  run: (action: string, reservationId: string, payload?: Record<string, unknown>) => Promise<void>;
}) {
  const injected = useContext(ReservationGateActionsContext);
  const act = injected?.run ?? run;
  const staff = injected?.staff ?? reservationStaff;
  const sms = injected?.sms ?? sendReservationSms;
  const viewFile = injected?.viewFile ?? defaultViewFile;
  const me = useAppStore((s) => s.currentUserId);
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [state, setState] = useState<StaffSigningState | null>(null);
  const d = (state?.data ?? reservation.data) as Record<string, unknown>;
  const status = String(d.reservation_status ?? '');
  // The agent who requested the reservation for their own client acts on it and confirms the payment.
  const own = !!me && linkedId(d.sales_rep) === me;
  const [readDenied, setReadDenied] = useState(false);
  const canAct = (canActProp || own) && !readDenied, canConfirm = (canConfirmProp || own) && !readDenied;
  const [files, setFiles] = useState<ReservationFile[]>([]);
  const [pick, setPick] = useState<{ signed_document: string; payment_evidence: string }>({ signed_document: '', payment_evidence: '' });
  const [method, setMethod] = useState(String(d.payment_method ?? ''));
  const [refund, setRefund] = useState(String(d.reservation_amount ?? ''));
  const [working, setWorking] = useState(false), [expanded, setExpanded] = useState(false), [receipt, setReceipt] = useState<string | null>(null), [workingCommand, setWorkingCommand] = useState<string | null>(null);
  const confirmed = useRef(false), signedCopy = useRef<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string; command?: string } | null>(null);
  const [attemptNumber, setAttemptNumber] = useState(0), [readError, setReadError] = useState(false);
  const mounted = useRef(true), lock = useRef(false), readTicket = useRef(0), filesTicket = useRef(0);
  const actor = useAppStore((state) => state.authUid), withdrawFormHandle = useStandardForm();
  const commands = useRef(new Map<string, { allowed: boolean; work: () => Promise<string | void> }>());
  commands.current = new Map();
  const current = () => mounted.current && useAppStore.getState().authUid === actor && useAppStore.getState().currentUserId === me;
  const assertCurrent = () => { if (!current()) throw new UserFacingError(t('انتهت هذه الجلسة.', 'This session has changed.')); };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; readTicket.current++; filesTicket.current++; }; }, []);
  const [shownLink, setShownLink] = useState<string | null>(null);
  // Withdrawing the customer link needs a reason, kept with who and when (Nuzul audit D02).
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  const busy = busyProp || working;
  const active = ['draft', 'confirmed', 'sold'].includes(status);

  const reload = useCallback(async () => {
    const ticket = ++readTicket.current;
    const fileRequest = ++filesTicket.current;
    const results = await Promise.allSettled([
      active ? staff<StaffSigningState>('state', reservation.id) : Promise.resolve(null),
      (injected?.listFiles ?? defaultListFiles)(reservation),
    ]);
    if (!current() || ticket !== readTicket.current || fileRequest !== filesTicket.current) return;
    const [signing, attached] = results;
    if (signing.status === 'fulfilled') setState(signing.value);
    if (attached.status === 'fulfilled') setFiles(attached.value);
    const failed = results.some((result) => result.status === 'rejected');
    setReadError(failed);
    if (!failed) setReadDenied(false);
    if (failed) {
      setAttemptNumber((number) => number + 1);
      // A permission refusal clears stale private content; a network error keeps the last good read.
      const denied = results.some((result) => result.status === 'rejected' && /42501|forbidden|permission|denied|\b40[13]\b/i.test(String(result.reason?.message ?? result.reason)));
      if (denied) { setReadDenied(true); setState(null); setFiles([]); setShownLink(null); }
      throw new UserFacingError(t('تعذر تحديث تفاصيل الحجز. حاول مرة أخرى.', 'Reservation details could not be refreshed. Try again.'));
    }
  }, [reservation.id, reservation.version, active, staff, injected]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void reload().catch(() => undefined); }, [reload]);

  const when = (v: unknown) => (v ? new Date(String(v)).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const fileName = (id: unknown) => files.find((f) => f.id === id)?.name ?? t('ملف مرفق', 'Attached file');
  const disabled = busy || !canAct;
  const attempt = async (key: string) => {
    const command = commands.current.get(key === 'confirm' && confirmed.current && commands.current.has('copy:create') ? 'copy:create' : key);
    if (lock.current || busyProp || receipt === key || readDenied || !current() || !command?.allowed) return false;
    lock.current = true; setWorkingCommand(key); setWorking(true);
    try {
      const text = await command.work();
      if (!current()) return false;
      if (['mark:sent', 'payment:method', 'confirm', 'company:sign', 'copy:create', 'copy:mark', 'refund:request', 'refund:approve', 'refund:paid'].includes(key) || key.startsWith('attach:')) setReceipt(key);
      setNote(text ? { ok: true, text } : null);
      // Acknowledged writes are never retried because this subsequent read failed.
      await reload().catch(() => undefined);
      return true;
    } catch (e) {
      if (!current()) return false;
      const message = e instanceof Error ? e.message : String(e);
      const phone = String((state?.document?.snapshot as Record<string, unknown> | undefined)?.client_phone ?? '');
      const translated = dealError(e, true);
      setNote({ ok: false, command: key, text: e instanceof SmsDisabledError ? t('الإرسال التلقائي غير مفعّل بعد — انسخ الرابط أو أرسله من واتسابك.', 'Automatic sending is not switched on yet — copy the link or send it from your WhatsApp.')
        : /not a Saudi mobile number/.test(message)
          ? t(`رقم جوال العميل في نموذج الحجز${phone ? ` (⁦${phone}⁩)` : ''} ليس جوالاً سعودياً صحيحاً، فلا يمكن إرسال الرابط أو رمز التحقق. صحّح رقم العميل ثم ألغِ الحجز وأنشئه من جديد، أو حمّل PDF وأرسله بنفسك.`,
              `The client phone on the reservation form${phone ? ` (${phone})` : ''} is not a valid Saudi mobile, so the link and code cannot be sent. Correct the client's phone, then cancel and create the reservation again, or download the PDF and send it yourself.`)
          : e instanceof UserFacingError ? e.message : translated !== message ? dealError(e, isAr) : t('لم يكتمل الإجراء. بياناتك ما زالت هنا؛ حاول مرة أخرى.', 'The action did not finish. Your entries are still here; try again.') });
      setAttemptNumber((number) => number + 1);
      return false;
    } finally { lock.current = false; if (current()) setWorking(false); }
  };
  // Register current values and eligibility on every render; Retry never captures an old amount, file or permission.
  useEffect(() => { if (!receipt) return; const timer = setTimeout(() => setReceipt(null), 2000); return () => clearTimeout(timer); }, [receipt]);
  const command = (key: string, allowed: boolean, work: () => Promise<string | void>) => {
    commands.current.set(key, { allowed, work });
    return () => { void attempt(key); };
  };
  const openFile = async (id: unknown) => { const file = await signDownloadUrl(String(id)); assertCurrent(); window.open(file.url, '_blank', 'noopener'); };
  const freshLink = async (channel: 'link' | 'whatsapp') => staff<{ token: string; phone: string }>('create_link', reservation.id, { channel });
  const sendSms = async (kind: 'link' | 'copy') => { const r = await sms(reservation.id, kind); const via = r.channel === 'sms' ? t('برسالة نصية', 'by SMS') : t('عبر واتساب الرسمي', 'by official WhatsApp'); return t(`أُرسل ${via} إلى \u2066${r.phone_masked}\u2069.`, `Sent ${via} to ${r.phone_masked}.`); };
  const copyLink = async () => {
    const { token } = await freshLink('link'); assertCurrent();
    const url = reservationLinkUrl(token);
    // Some browsers refuse the clipboard after a server round-trip; then the link is shown to copy by hand.
    try { await navigator.clipboard.writeText(url); setShownLink(null); }
    catch { setShownLink(url); return t('انسخ الرابط من المربع. كل رابط جديد يُلغي الرابط السابق.', 'Copy the link from the box. Each new link replaces the previous one.'); }
    return t('نُسخ الرابط. كل رابط جديد يُلغي الرابط السابق.', 'Link copied. Each new link replaces the previous one.');
  };
  const whatsapp = async (kind: 'link' | 'copy') => {
    const tab = window.open('', '_blank');
    const { token, phone } = await freshLink('whatsapp'); assertCurrent();
    const url = reservationLinkUrl(token);
    const company = await companyProfileNow(); assertCurrent();
    const target = whatsappShareUrl(phone, kind === 'copy' ? copyMessage(url, company) : linkMessage(url, company));
    if (tab) tab.location.href = target; else window.location.href = target;
    if (kind === 'copy') await staff('mark_copy_sent', reservation.id, { channel: 'whatsapp' });
  };
  const documentPdf = async () => {
    const fileId = state?.document?.file_id;
    if (!fileId) throw new Error(t('لم تُحفظ نسخة PDF من النموذج بعد.', 'The form PDF has not been saved yet.'));
    await openInventoryPdf(String(fileId));
  };

  /** The final copy: document + both signatures + signing record (+ a paper-signed scan). */
  const makeSignedCopy = async () => {
    const s = await staff<StaffSigningState>('state', reservation.id); assertCurrent();
    if (s.signed_copy) return;
    if (signedCopy.current) { await staff('attach_signed_copy', reservation.id, { file_id: signedCopy.current }); assertCurrent(); signedCopy.current = null; await refreshInventory().catch(() => undefined); return; }
    const doc = s.document;
    if (!doc) throw new Error(t('لا يوجد مستند لهذا الحجز.', 'This reservation has no document.'));
    const find = (party: 'client' | 'company') => s.signatures.find((x) => x.party === party) ?? null;
    const paper = d.signed_document_file_id ? files.find((f) => f.id === d.signed_document_file_id) : undefined;
    const scans = paper && paper.mime?.startsWith('image/') ? [(await signDownloadUrl(paper.id)).url] : [];
    assertCurrent();
    const signatures: ReservationSignatures = { client: find('client'), company: find('company'), paperSigned: !!s.data?.signed_document_file_id };
    const pdf = await buildSignedReservationPdf(doc.template_json as JSONContent, { ...doc.snapshot, signed_document_file_id: s.data?.signed_document_file_id }, signatures, s, scans);
    assertCurrent();
    const fileId = injected?.saveSignedCopy ? await injected.saveSignedCopy(reservation, pdf) : await defaultSaveCopy(reservation, pdf, String(doc.snapshot.reservation_number ?? reservation.id));
    signedCopy.current = fileId; assertCurrent();
    await staff('attach_signed_copy', reservation.id, { file_id: fileId }); assertCurrent(); signedCopy.current = null;
    await refreshInventory().catch(() => undefined);
  };
  const confirm = async () => {
    if (!confirmed.current) { await act('confirm_reservation', reservation.id); confirmed.current = true; }
    assertCurrent();
    // Confirmation is acknowledged once. A failed subsequent read or copy resumes without reconfirming payment.
    try {
      const latest = await staff<StaffSigningState>('state', reservation.id); assertCurrent();
      setState(latest);
      if (latest.data?.reservation_status !== 'confirmed') return;
      await makeSignedCopy();
    } catch {
      throw new UserFacingError(t('تم تأكيد الحجز، لكن النسخة الموقعة لم تكتمل. أعد المحاولة لإكمال النسخة فقط.', 'The reservation was confirmed, but the signed copy did not finish. Retry completes the copy only.'));
    }
    return t('تم تأكيد استلام الدفعة وتوقيع النموذج وحفظ النسخة الموقعة.', 'Payment confirmed, the form signed and the signed copy saved.');
  };
  const panel = (content: ReactNode, withdrawal?: ReactNode, withdraw?: () => void) => <>
    <InventoryButton type="button" onClick={() => setExpanded(true)}>{t('مراحل الحجز', 'Reservation progress')}</InventoryButton>
    <Overlay replace open={expanded} title={withdrawing ? t('سحب رابط العميل', 'Withdraw the client link') : t('مراحل الحجز', 'Reservation progress')} closeBlocked={busy}
      onClose={() => { if (!busy) { if (withdrawing) setWithdrawing(false); else setExpanded(false); } }}
      primary={withdrawing && withdraw ? { label: t('سحب الرابط', 'Withdraw the link'), tone: 'danger', busy, disabledReason: !withdrawReason.trim() ? t('اكتب سبب سحب الرابط.', 'Write why the link is withdrawn.') : undefined, onClick: withdraw } : undefined}
      secondary={{ label: withdrawing ? t('تراجع', 'Back') : t('إغلاق', 'Close'), initialFocus: withdrawing, onClick: () => { if (!busy) { if (withdrawing) setWithdrawing(false); else setExpanded(false); } } }}>
      <div className="inventory-commercial">{withdrawing ? withdrawal : content}</div>
    </Overlay>
  </>;

  const step = (done: boolean, title: string, body?: ReactNode, time?: unknown) => (
    <li className="flex items-start gap-2">
      {done ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#10B981]" /> : <CircleDashed size={15} className="mt-0.5 shrink-0 text-charcoal/40" />}
      <div className="min-w-0 flex-1"><div className="font-semibold">{title}{!!time && <span className="ms-1 font-normal text-charcoal/55">· {when(time)}</span>}</div>{body}</div>
    </li>
  );
  const small = 'inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40';
  const attach = (kind: 'signed_document' | 'payment_evidence') => !canAct ? undefined : (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      <InventorySelect aria-label={kind === 'signed_document' ? t('النموذج الموقّع ورقياً', 'Paper-signed form') : t('إيصال الدفع', 'Payment receipt')}
        className="form-input min-w-0 flex-1 text-xs" disabled={disabled || files.length === 0} value={pick[kind]} onChange={(e) => setPick((p) => ({ ...p, [kind]: e.target.value }))}>
        <option value="">{files.length ? t('أو أرفق ملفاً من ملفات الحجز', 'Or attach one of the reservation’s files') : t('للإرفاق يدوياً: ارفع الملف في «الملفات» أدناه', 'To attach manually: upload under “Files” below')}</option>
        {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </InventorySelect>
      <InventoryButton type="button" disabled={disabled || !pick[kind]} result={receipt === `attach:${kind}` ? 'saved' : undefined} busy={working && workingCommand === `attach:${kind}`} onClick={command(`attach:${kind}`, canAct && !!pick[kind], () => act('attach_reservation_file', reservation.id, { kind, file_id: pick[kind] }))} className={small}><Paperclip size={12} />{t('إرفاق', 'Attach')}</InventoryButton>
    </div>
  );
  const notice = <>
    {note?.ok && <p role="status" className="inventory-metadata">{note.text}</p>}
    {note && !note.ok && <FailureBanner message={note.text} attempt={attemptNumber} onClose={() => setNote(null)} onRetry={note.command ? async () => { if (!await attempt(note.command!)) throw new UserFacingError(t('لم تنجح إعادة المحاولة. راجع الصلاحيات والحالة الحالية.', 'The retry did not finish. Check the current permissions and status.')); } : undefined} />}
    {readError && <FailureBanner message={t('تعذر تحديث تفاصيل الحجز. حاول مرة أخرى.', 'Reservation details could not be refreshed. Try again.')} attempt={attemptNumber} onRetry={reload} onClose={() => setReadError(false)} />}
    {shownLink && <TextField readOnly dir="ltr" value={shownLink} onChange={() => {}} label={t('رابط العميل', 'Client link')} onFocus={(e) => e.currentTarget.select()} />}
  </>;

  if (status === 'draft') {
    const gaps = confirmationGaps(d, canConfirm, state?.company_signature_ready ?? true);
    const clientSig = state?.signatures.find((s) => s.party === 'client');
    const link = state?.link;
    // Another reservation won this unit: nothing more can be sent, signed or confirmed (Nuzul audit I02).
    const taken = state?.unit_taken ?? null;
    const sendButtons = <div className="mt-1 flex flex-wrap items-center gap-1">
      {canAct && <InventoryButton type="button" disabled={disabled || !!taken} onClick={command('sms:link', canAct && !taken, () => sendSms('link'))} className={small}><MessageSquare size={12} />{t('إرسال الرابط للعميل', 'Send the link')}</InventoryButton>}
      {canAct && <InventoryButton type="button" disabled={disabled || !!taken} onClick={command('whatsapp:link', canAct && !taken, () => whatsapp('link'))} className={small}><MessageCircle size={12} />{t('من واتسابي', 'From my WhatsApp')}</InventoryButton>}
      {canAct && <InventoryButton type="button" disabled={disabled || !!taken} onClick={command('copy:link', canAct && !taken, copyLink)} className={small}><Copy size={12} />{t('نسخ الرابط', 'Copy link')}</InventoryButton>}
      {canAct && link && !withdrawing && <InventoryButton type="button" disabled={disabled} onClick={() => setWithdrawing(true)} className={small}><Link2Off size={12} />{t('سحب الرابط', 'Withdraw the link')}</InventoryButton>}
      <InventoryButton type="button" disabled={busy || !state?.document?.file_id} onClick={command('document:pdf', !!state?.document?.file_id, documentPdf)} className={small}><Download size={12} />PDF</InventoryButton>
      {!d.sent_at && canAct && <InventoryButton type="button" disabled={disabled} result={receipt === 'mark:sent' ? 'saved' : undefined} busy={working && workingCommand === 'mark:sent'} onClick={command('mark:sent', canAct && !d.sent_at, () => act('mark_reservation_sent', reservation.id, { channel: 'other' }))} className={small}><Send size={12} />{t('أرسلته يدوياً', 'I sent it myself')}</InventoryButton>}
    </div>;
    const withdraw = command('withdraw', canAct && !!link && !!withdrawReason.trim(), async () => {
      if (!withdrawFormHandle.check()) return;
      await staff('revoke_link', reservation.id, { reason: withdrawReason.trim() }); assertCurrent();
      setWithdrawing(false); setWithdrawReason(''); return t('سُحب الرابط ولم يعد يعمل.', 'The link was withdrawn and no longer works.');
    });
    const withdrawForm = <InventoryForm form={withdrawFormHandle} onSubmit={withdraw}>
      <p>{t('لن يعمل الرابط الحالي بعد سحبه.', 'The current link will stop working once withdrawn.')}</p>
      <TextField label={t('سبب سحب الرابط', 'Why the link is withdrawn')} value={withdrawReason} onChange={setWithdrawReason} maxLength={500} required disabled={busy || !canAct} />
      {note && !note.ok && notice}
    </InventoryForm>;
    return panel(
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-gates">
        {taken && <p role="alert" className="flex items-start gap-1 rounded bg-red-50 p-2 text-red-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {t(`حُجزت هذه الوحدة لعميل آخر (الحجز ${taken.number})، فلا يمكن إرسال هذا الطلب أو تأكيده.`, `This unit is held by another reservation (${taken.number}), so this request cannot be sent or confirmed.`)}</p>}
        <p className="font-semibold text-chocolate">{t('مراحل الحجز', 'Reservation progress')}{state?.held && <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-normal text-amber-800">{t('محجوز مؤقتاً بانتظار التأكيد — لا ينتهي تلقائياً', 'Held for confirmation — does not expire')}</span>}</p>
        <ol className="space-y-2">
          {step(true, t('طلب الحجز', 'Reservation requested'), <span className="text-charcoal/60">{t('الوحدة «طلب حجز» ومتاحة للبيع حتى التأكيد.', 'The unit shows “Requested reservation” and stays open for sale until confirmed.')}</span>, d.reservation_date)}
          {step(!!d.sent_at, t('إرسال النموذج للعميل', 'Form sent to the client'), <>
            {!!d.sent_at && <span className="text-charcoal/60">{t('عبر ', 'by ')}{(CHANNEL[String(d.sent_channel)] ?? CHANNEL.other!)[isAr ? 0 : 1]}{link && <>{t(' · رابط نشط للجوال ', ' · active link for ')}<bdi dir="ltr">{link.phone_masked}</bdi></>}</span>}
            {sendButtons}</>, d.sent_at)}
          {step(!!d.opened_at, link?.verified_at ? t('فتح العميل النموذج وتحقق من جواله', 'Client opened it and verified the phone') : t('فتح العميل النموذج', 'Client opened it'), link?.last_code_at && !d.opened_at ? <span className="text-charcoal/60">{t('أُرسل رمز التحقق ', 'Code sent ')}{when(link.last_code_at)}</span> : undefined, d.opened_at)}
          {step(!!(d.client_signed_at || d.signed_document_file_id), t('توقيع العميل', 'Client signed'), clientSig
            ? <div className="mt-1 flex items-center gap-2 text-charcoal/60"><img src={clientSig.image} alt="" className="h-8 rounded bg-white px-1" />{clientSig.signer_name} · {t('عبر الرابط', 'on the link')}</div>
            : d.signed_document_file_id ? <ReservationFilePreview fileId={String(d.signed_document_file_id)} name={fileName(d.signed_document_file_id)} isAr={isAr}
                viewLabel={t('عرض النموذج الموقّع', 'View the signed form')} note={t('موقّع ورقياً', 'Signed on paper')} view={viewFile} />
            : attach('signed_document'), d.client_signed_at ?? d.signed_document_at)}
          {step(!!d.payment_evidence_file_id, t('إيصال الدفع', 'Payment receipt'), d.payment_evidence_file_id
            ? <ReservationFilePreview fileId={String(d.payment_evidence_file_id)} name={fileName(d.payment_evidence_file_id)} isAr={isAr}
                viewLabel={t('عرض الإيصال', 'View the receipt')} note={d.payment_evidence_via === 'link' ? t('رفعه العميل من الرابط', 'Uploaded by the client on the link') : t('أرفقه الموظف', 'Attached by staff')} view={viewFile} />
            : attach('payment_evidence'), d.payment_evidence_at)}
          {step(!!d.payment_method, t('طريقة الدفع', 'Payment method'), !canAct ? undefined : (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <InventorySelect aria-label={t('طريقة الدفع', 'Payment method')} className="form-input text-xs" disabled={disabled} value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">{t('— غير محددة —', '— not set —')}</option>
                <option value="cash">{t('نقداً (بدون تمويل)', 'Cash (no financing)')}</option>
                <option value="financing">{t('تمويل بنكي', 'Bank financing')}</option>
              </InventorySelect>
              <InventoryButton type="button" disabled={disabled || !method || method === d.payment_method} result={receipt === 'payment:method' ? 'saved' : undefined} busy={working && workingCommand === 'payment:method'} onClick={command('payment:method', canAct && !!method && method !== d.payment_method, () => act('set_payment_method', reservation.id, { payment_method: method }))} className={small}>{t('حفظ', 'Save')}</InventoryButton>
            </div>
          ))}
        </ol>
        {canAct && <div className="flex flex-wrap items-center gap-2 border-t border-sand/50 pt-2">
          <InventoryButton type="button" disabled={busy || gaps.length > 0 || !!taken} result={receipt === 'confirm' ? 'saved' : undefined} busy={working && workingCommand === 'confirm'} onClick={command('confirm', canAct && gaps.length === 0 && !taken, confirm)}
            className="inline-flex items-center gap-1 rounded-lg bg-copper px-3 py-1.5 font-semibold text-white disabled:opacity-40" data-testid="confirm-reservation">
            <ShieldCheck size={13} />{working ? t('جارٍ التأكيد والتوقيع…', 'Confirming and signing…') : t('تأكيد استلام الدفعة', 'Confirm payment received')}
          </InventoryButton>
          {gaps.length > 0 && <ul className="text-[11px] text-charcoal/60" aria-label={t('ما ينقص للتأكيد', 'What is missing')}>{gaps.map((g) => <li key={g.key}>• {isAr ? g.ar : g.en}</li>)}</ul>}
          {gaps.length === 0 && <span className="text-[11px] text-charcoal/60">{t('يؤكد الحجز، ويضيف توقيع الشركة وختمها، ويحفظ النسخة الموقعة.', 'Confirms the reservation, adds the company signature and stamp, and saves the signed copy.')}</span>}
        </div>}
        {!withdrawing && notice}
      </div>, withdrawForm, withdraw
    );
  }

  if (status === 'confirmed' || status === 'sold') {
    const company = state?.signatures.find((s) => s.party === 'company');
    const copy = state?.signed_copy;
    return panel(
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-signed">
        <p className="font-semibold text-chocolate">{t('مراحل الحجز', 'Reservation progress')}</p>
        <ol className="space-y-2">
          {step(true, t('تم تأكيد استلام الدفعة — الوحدة محجوزة', 'Payment confirmed — the unit is reserved'), undefined, d.payment_confirmed_at ?? d.confirmed_at)}
          {step(!!company, t('توقيع الشركة وختمها', 'Company signature and stamp'), company
            ? <div className="mt-1 flex items-center gap-2 text-charcoal/60"><img src={company.image} alt="" className="h-8 rounded bg-white px-1" />{company.signer_name}</div>
            : canAct && <InventoryButton type="button" disabled={disabled} result={receipt === 'company:sign' ? 'saved' : undefined} busy={working && workingCommand === 'company:sign'} onClick={command('company:sign', canAct, async () => { await staff('company_sign', reservation.id); })} className={small}><FileCheck2 size={12} />{t('إضافة توقيع الشركة', 'Add the company signature')}</InventoryButton>, d.company_signed_at)}
          {step(!!copy, t('النسخة الموقعة', 'Signed copy'), copy
            ? <InventoryButton type="button" className={small} onClick={command('copy:open', true, () => openFile(copy.file_id))}><Download size={12} />{t('فتح النسخة الموقعة', 'Open the signed copy')}</InventoryButton>
            : canAct && <InventoryButton type="button" disabled={disabled || !company} result={receipt === 'copy:create' ? 'saved' : undefined} busy={working && workingCommand === 'copy:create'} onClick={command('copy:create', canAct && !!company, async () => { await makeSignedCopy(); return t('حُفظت النسخة الموقعة.', 'Signed copy saved.'); })} className={small}><FileCheck2 size={12} />{t('إنشاء النسخة الموقعة', 'Create the signed copy')}</InventoryButton>, copy?.created_at)}
          {step(!!d.signed_copy_sent_at, t('إرسال النسخة الموقعة للعميل', 'Signed copy sent to the client'), copy ? <div className="mt-1 flex flex-wrap items-center gap-1">
            {!!d.signed_copy_sent_at && <span className="text-charcoal/60 me-1">{t('عبر ', 'by ')}{(CHANNEL[String(d.signed_copy_sent_channel)] ?? CHANNEL.other!)[isAr ? 0 : 1]}</span>}
            {canAct && <InventoryButton type="button" disabled={disabled} onClick={command('sms:copy', canAct, () => sendSms('copy'))} className={small}><MessageSquare size={12} />{t('إرسال للعميل', 'Send to the client')}</InventoryButton>}
            {canAct && <InventoryButton type="button" disabled={disabled} onClick={command('whatsapp:copy', canAct, () => whatsapp('copy'))} className={small}><MessageCircle size={12} />{t('من واتسابي', 'From my WhatsApp')}</InventoryButton>}
            {!d.signed_copy_sent_at && canAct && <InventoryButton type="button" disabled={disabled} result={receipt === 'copy:mark' ? 'saved' : undefined} busy={working && workingCommand === 'copy:mark'} onClick={command('copy:mark', canAct && !d.signed_copy_sent_at, async () => { await staff('mark_copy_sent', reservation.id, { channel: 'other' }); })} className={small}><Send size={12} />{t('أرسلتها يدوياً', 'I sent it myself')}</InventoryButton>}
          </div> : undefined, d.signed_copy_sent_at)}
        </ol>
        {notice}
      </div>
    );
  }

  if ((status === 'cancelled' || status === 'expired') && d.payment_evidence_file_id) {
    const rs = String(d.refund_status ?? '');
    return panel(
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-refund">
        <p className="flex items-center gap-1 font-semibold text-chocolate"><Banknote size={14} />{t('استرداد المبلغ', 'Refund')}</p>
        {!rs && canAct && (
          <div className="flex flex-wrap items-center gap-1">
            <DecimalMoneyField label={t('مبلغ الاسترداد', 'Refund amount')} disabled={disabled} value={refund} onChange={setRefund} validate={(value) => Number(value) > 0 ? undefined : t('أدخل مبلغاً أكبر من 0.', 'Enter an amount greater than 0.')} />
            <InventoryButton type="button" disabled={disabled} disabledReason={Number(refund) > 0 && Number.isFinite(Number(refund)) && Math.abs(Number(refund) * 100 - Math.round(Number(refund) * 100)) < .000001 ? undefined : t('أدخل مبلغاً أكبر من 0، بمنزلتين عشريتين كحد أقصى.', 'Enter an amount greater than 0 with at most two decimal places.')} result={receipt === 'refund:request' ? 'saved' : undefined} busy={working && workingCommand === 'refund:request'} onClick={command('refund:request', canAct && Number(refund) > 0 && Number.isFinite(Number(refund)) && Math.abs(Number(refund) * 100 - Math.round(Number(refund) * 100)) < .000001, () => act('request_refund', reservation.id, { refund_amount: Number(refund) }))}
              className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('طلب استرداد', 'Request refund')}</InventoryButton>
          </div>
        )}
        {rs && <p>{t('الحالة: ', 'Status: ')}<strong>{({ requested: t('مطلوب', 'requested'), approved: t('معتمد', 'approved'), paid: t('مدفوع', 'paid') } as Record<string, string>)[rs] ?? rs}</strong> · {d.refund_amount == null ? '—' : money(Number(d.refund_amount), isAr ? 'ar' : 'en')}</p>}
        {rs === 'requested' && canConfirmProp && <InventoryButton type="button" disabled={busy} result={receipt === 'refund:approve' ? 'saved' : undefined} busy={working && workingCommand === 'refund:approve'} onClick={command('refund:approve', canConfirmProp && !readDenied, () => act('approve_refund', reservation.id))} className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('اعتماد الاسترداد', 'Approve refund')}</InventoryButton>}
        {rs === 'approved' && canConfirmProp && <InventoryButton type="button" disabled={busy} result={receipt === 'refund:paid' ? 'saved' : undefined} busy={working && workingCommand === 'refund:paid'} onClick={command('refund:paid', canConfirmProp && !readDenied, () => act('mark_refund_paid', reservation.id))} className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('تسجيل الدفع', 'Mark as paid')}</InventoryButton>}
        {notice}
        {(rs === 'requested' || rs === 'approved') && !canConfirmProp && <p className="text-[11px] text-charcoal/60">{t('الاعتماد والدفع لمن لديه صلاحية «تأكيد الحجوزات».', 'Approval and payment need “Confirm reservations”.')}</p>}
      </div>
    );
  }
  return null;
}
