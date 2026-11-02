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
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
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

export default function ReservationGates({ reservation, isAr, canAct: canActProp, canConfirm: canConfirmProp, busy: busyProp, run }: {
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
  const canAct = canActProp || own, canConfirm = canConfirmProp || own;
  const [files, setFiles] = useState<ReservationFile[]>([]);
  const [pick, setPick] = useState<{ signed_document: string; payment_evidence: string }>({ signed_document: '', payment_evidence: '' });
  const [method, setMethod] = useState(String(d.payment_method ?? ''));
  const [refund, setRefund] = useState(String(d.reservation_amount ?? ''));
  const [working, setWorking] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [shownLink, setShownLink] = useState<string | null>(null);
  // Withdrawing the customer link needs a reason, kept with who and when (Nuzul audit D02).
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  const busy = busyProp || working;
  const active = ['draft', 'confirmed', 'sold'].includes(status);

  const reload = useCallback(async () => {
    if (!active) return;
    try { setState(await staff<StaffSigningState>('state', reservation.id)); } catch { setState(null); }
  }, [reservation.id, active, staff]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void reload(); }, [reload, reservation.version]);
  useEffect(() => {
    let alive = true;
    void (injected?.listFiles ?? defaultListFiles)(reservation).then((f) => { if (alive) setFiles(f); }).catch(() => { if (alive) setFiles([]); });
    return () => { alive = false; };
  }, [reservation.id, reservation.version, state?.data, injected]); // eslint-disable-line react-hooks/exhaustive-deps

  const when = (v: unknown) => (v ? new Date(String(v)).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const fileName = (id: unknown) => files.find((f) => f.id === id)?.name ?? t('ملف مرفق', 'Attached file');
  const disabled = busy || !canAct;
  const attempt = async (work: () => Promise<string | void>) => {
    setWorking(true); setNote(null);
    try { const text = await work(); if (text) setNote({ ok: true, text }); await reload(); }
    catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const phone = String((state?.document?.snapshot as Record<string, unknown> | undefined)?.client_phone ?? '');
      setNote({ ok: false, text: e instanceof SmsDisabledError ? t('الإرسال التلقائي غير مفعّل بعد — انسخ الرابط أو أرسله من واتسابك.', 'Automatic sending is not switched on yet — copy the link or send it from your WhatsApp.')
        : /not a Saudi mobile number/.test(message)
          ? t(`رقم جوال العميل في نموذج الحجز${phone ? ` (⁦${phone}⁩)` : ''} ليس جوالاً سعودياً صحيحاً، فلا يمكن إرسال الرابط أو رمز التحقق. صحّح رقم العميل ثم ألغِ الحجز وأنشئه من جديد، أو حمّل PDF وأرسله بنفسك.`,
              `The client phone on the reservation form${phone ? ` (${phone})` : ''} is not a valid Saudi mobile, so the link and code cannot be sent. Correct the client's phone, then cancel and create the reservation again, or download the PDF and send it yourself.`)
          : dealError(e, isAr) });
    } finally { setWorking(false); }
  };
  const openFile = (id: unknown) => void attempt(async () => { window.open((await signDownloadUrl(String(id))).url, '_blank', 'noopener'); });
  const freshLink = async (channel: 'link' | 'whatsapp') => staff<{ token: string; phone: string }>('create_link', reservation.id, { channel });
  const sendSms = (kind: 'link' | 'copy') => attempt(async () => { const r = await sms(reservation.id, kind); const via = r.channel === 'sms' ? t('برسالة نصية', 'by SMS') : t('عبر واتساب الرسمي', 'by official WhatsApp'); return t(`أُرسل ${via} إلى \u2066${r.phone_masked}\u2069.`, `Sent ${via} to ${r.phone_masked}.`); });
  const copyLink = () => attempt(async () => {
    const { token } = await freshLink('link');
    const url = reservationLinkUrl(token);
    // Some browsers refuse the clipboard after a server round-trip; then the link is shown to copy by hand.
    try { await navigator.clipboard.writeText(url); setShownLink(null); }
    catch { setShownLink(url); return t('انسخ الرابط من المربع. كل رابط جديد يُلغي الرابط السابق.', 'Copy the link from the box. Each new link replaces the previous one.'); }
    return t('نُسخ الرابط. كل رابط جديد يُلغي الرابط السابق.', 'Link copied. Each new link replaces the previous one.');
  });
  const whatsapp = (kind: 'link' | 'copy') => attempt(async () => {
    const tab = window.open('', '_blank');
    const { token, phone } = await freshLink('whatsapp');
    const url = reservationLinkUrl(token);
    const company = await companyProfileNow();
    const target = whatsappShareUrl(phone, kind === 'copy' ? copyMessage(url, company) : linkMessage(url, company));
    if (tab) tab.location.href = target; else window.location.href = target;
    if (kind === 'copy') await staff('mark_copy_sent', reservation.id, { channel: 'whatsapp' });
  });
  const documentPdf = () => attempt(async () => {
    const fileId = state?.document?.file_id;
    if (!fileId) throw new Error(t('لم تُحفظ نسخة PDF من النموذج بعد.', 'The form PDF has not been saved yet.'));
    await openInventoryPdf(String(fileId));
  });

  /** The final copy: document + both signatures + signing record (+ a paper-signed scan). */
  const makeSignedCopy = async () => {
    const s = await staff<StaffSigningState>('state', reservation.id);
    const doc = s.document;
    if (!doc) throw new Error(t('لا يوجد مستند لهذا الحجز.', 'This reservation has no document.'));
    const find = (party: 'client' | 'company') => s.signatures.find((x) => x.party === party) ?? null;
    const paper = d.signed_document_file_id ? files.find((f) => f.id === d.signed_document_file_id) : undefined;
    const scans = paper && paper.mime?.startsWith('image/') ? [(await signDownloadUrl(paper.id)).url] : [];
    const signatures: ReservationSignatures = { client: find('client'), company: find('company'), paperSigned: !!s.data?.signed_document_file_id };
    const pdf = await buildSignedReservationPdf(doc.template_json as JSONContent, { ...doc.snapshot, signed_document_file_id: s.data?.signed_document_file_id }, signatures, s, scans);
    const fileId = injected?.saveSignedCopy ? await injected.saveSignedCopy(reservation, pdf) : await defaultSaveCopy(reservation, pdf, String(doc.snapshot.reservation_number ?? reservation.id));
    await staff('attach_signed_copy', reservation.id, { file_id: fileId });
    await refreshInventory().catch(() => undefined);
  };
  const confirm = () => attempt(async () => {
    await act('confirm_reservation', reservation.id);
    // The panel reports a refused confirmation itself; only a confirmed reservation gets its signed copy.
    if ((await staff<StaffSigningState>('state', reservation.id)).data?.reservation_status !== 'confirmed') return;
    try { await makeSignedCopy(); }
    catch (e) { throw new Error(t('تم تأكيد الحجز وتوقيع الشركة، لكن حفظ النسخة الموقعة لم يكتمل: ', 'Confirmed and signed, but saving the signed copy did not finish: ') + (e instanceof Error ? e.message : String(e))); }
    return t('تم تأكيد استلام الدفعة وتوقيع النموذج وحفظ النسخة الموقعة.', 'Payment confirmed, the form signed and the signed copy saved.');
  });

  const step = (done: boolean, title: string, body?: ReactNode, time?: unknown) => (
    <li className="flex items-start gap-2">
      {done ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#10B981]" /> : <CircleDashed size={15} className="mt-0.5 shrink-0 text-charcoal/40" />}
      <div className="min-w-0 flex-1"><div className="font-semibold">{title}{!!time && <span className="ms-1 font-normal text-charcoal/55">· {when(time)}</span>}</div>{body}</div>
    </li>
  );
  const small = 'inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40';
  const attach = (kind: 'signed_document' | 'payment_evidence') => !canAct ? undefined : (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      <select aria-label={kind === 'signed_document' ? t('النموذج الموقّع ورقياً', 'Paper-signed form') : t('إيصال الدفع', 'Payment receipt')}
        className="form-input min-w-0 flex-1 text-xs" disabled={disabled || files.length === 0} value={pick[kind]} onChange={(e) => setPick((p) => ({ ...p, [kind]: e.target.value }))}>
        <option value="">{files.length ? t('أو أرفق ملفاً من ملفات الحجز', 'Or attach one of the reservation’s files') : t('للإرفاق يدوياً: ارفع الملف في «الملفات» أدناه', 'To attach manually: upload under “Files” below')}</option>
        {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <button type="button" disabled={disabled || !pick[kind]} onClick={() => void attempt(() => act('attach_reservation_file', reservation.id, { kind, file_id: pick[kind] }))} className={small}><Paperclip size={12} />{t('إرفاق', 'Attach')}</button>
    </div>
  );
  const notice = <>
    {note && <p role={note.ok ? 'status' : 'alert'} className={`text-[11px] ${note.ok ? 'text-copper' : 'text-red-600'}`}>{note.text}</p>}
    {shownLink && <input readOnly dir="ltr" value={shownLink} aria-label={t('رابط العميل', 'Client link')} onFocus={(e) => e.currentTarget.select()} className="form-input w-full text-[11px]" />}
  </>;

  if (status === 'draft') {
    const gaps = confirmationGaps(d, canConfirm, state?.company_signature_ready ?? true);
    const clientSig = state?.signatures.find((s) => s.party === 'client');
    const link = state?.link;
    // Another reservation won this unit: nothing more can be sent, signed or confirmed (Nuzul audit I02).
    const taken = state?.unit_taken ?? null;
    const sendButtons = <div className="mt-1 flex flex-wrap items-center gap-1">
      {canAct && <button type="button" disabled={disabled || !!taken} onClick={() => void sendSms('link')} className={small}><MessageSquare size={12} />{t('إرسال الرابط للعميل', 'Send the link')}</button>}
      {canAct && <button type="button" disabled={disabled || !!taken} onClick={() => void whatsapp('link')} className={small}><MessageCircle size={12} />{t('من واتسابي', 'From my WhatsApp')}</button>}
      {canAct && <button type="button" disabled={disabled || !!taken} onClick={() => void copyLink()} className={small}><Copy size={12} />{t('نسخ الرابط', 'Copy link')}</button>}
      {canAct && link && !withdrawing && <button type="button" disabled={disabled} onClick={() => setWithdrawing(true)} className={small}><Link2Off size={12} />{t('سحب الرابط', 'Withdraw the link')}</button>}
      <button type="button" disabled={busy || !state?.document?.file_id} onClick={() => void documentPdf()} className={small}><Download size={12} />PDF</button>
      {!d.sent_at && canAct && <button type="button" disabled={disabled} onClick={() => void attempt(() => act('mark_reservation_sent', reservation.id, { channel: 'other' }))} className={small}><Send size={12} />{t('أرسلته يدوياً', 'I sent it myself')}</button>}
    </div>;
    const withdrawForm = withdrawing && <form className="mt-1 flex flex-wrap items-end gap-1" onSubmit={(e) => {
      e.preventDefault();
      void attempt(async () => { await staff('revoke_link', reservation.id, { reason: withdrawReason.trim() }); setWithdrawing(false); setWithdrawReason(''); return t('سُحب الرابط ولم يعد يعمل.', 'The link was withdrawn and no longer works.'); });
    }}>
      <label className="grid flex-1 gap-1 text-[11px]">{t('سبب سحب الرابط', 'Why the link is withdrawn')}
        <input className="form-input w-full text-xs" value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)} maxLength={500} required autoFocus /></label>
      <button type="submit" disabled={disabled || !withdrawReason.trim()} className={small}>{t('سحب', 'Withdraw')}</button>
      <button type="button" className={small} onClick={() => setWithdrawing(false)}>{t('تراجع', 'Back')}</button>
    </form>;
    return (
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-gates">
        {taken && <p role="alert" className="flex items-start gap-1 rounded bg-red-50 p-2 text-red-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {t(`حُجزت هذه الوحدة لعميل آخر (الحجز ${taken.number})، فلا يمكن إرسال هذا الطلب أو تأكيده.`, `This unit is held by another reservation (${taken.number}), so this request cannot be sent or confirmed.`)}</p>}
        <p className="font-semibold text-chocolate">{t('مراحل الحجز', 'Reservation progress')}{state?.held && <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-normal text-amber-800">{t('محجوز مؤقتاً بانتظار التأكيد — لا ينتهي تلقائياً', 'Held for confirmation — does not expire')}</span>}</p>
        <ol className="space-y-2">
          {step(true, t('طلب الحجز', 'Reservation requested'), <span className="text-charcoal/60">{t('الوحدة «طلب حجز» ومتاحة للبيع حتى التأكيد.', 'The unit shows “Requested reservation” and stays open for sale until confirmed.')}</span>, d.reservation_date)}
          {step(!!d.sent_at, t('إرسال النموذج للعميل', 'Form sent to the client'), <>
            {!!d.sent_at && <span className="text-charcoal/60">{t('عبر ', 'by ')}{(CHANNEL[String(d.sent_channel)] ?? CHANNEL.other!)[isAr ? 0 : 1]}{link && <>{t(' · رابط نشط للجوال ', ' · active link for ')}<bdi dir="ltr">{link.phone_masked}</bdi></>}</span>}
            {sendButtons}{withdrawForm}</>, d.sent_at)}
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
              <select aria-label={t('طريقة الدفع', 'Payment method')} className="form-input text-xs" disabled={disabled} value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">{t('— غير محددة —', '— not set —')}</option>
                <option value="cash">{t('نقداً (بدون تمويل)', 'Cash (no financing)')}</option>
                <option value="financing">{t('تمويل بنكي', 'Bank financing')}</option>
              </select>
              <button type="button" disabled={disabled || !method || method === d.payment_method} onClick={() => void attempt(() => act('set_payment_method', reservation.id, { payment_method: method }))} className={small}>{t('حفظ', 'Save')}</button>
            </div>
          ))}
        </ol>
        {canAct && <div className="flex flex-wrap items-center gap-2 border-t border-sand/50 pt-2">
          <button type="button" disabled={busy || gaps.length > 0 || !!taken} onClick={() => void confirm()}
            className="inline-flex items-center gap-1 rounded-lg bg-copper px-3 py-1.5 font-semibold text-white disabled:opacity-40" data-testid="confirm-reservation">
            <ShieldCheck size={13} />{working ? t('جارٍ التأكيد والتوقيع…', 'Confirming and signing…') : t('تأكيد استلام الدفعة', 'Confirm payment received')}
          </button>
          {gaps.length > 0 && <ul className="text-[11px] text-charcoal/60" aria-label={t('ما ينقص للتأكيد', 'What is missing')}>{gaps.map((g) => <li key={g.key}>• {isAr ? g.ar : g.en}</li>)}</ul>}
          {gaps.length === 0 && <span className="text-[11px] text-charcoal/60">{t('يؤكد الحجز، ويضيف توقيع الشركة وختمها، ويحفظ النسخة الموقعة.', 'Confirms the reservation, adds the company signature and stamp, and saves the signed copy.')}</span>}
        </div>}
        {notice}
      </div>
    );
  }

  if (status === 'confirmed' || status === 'sold') {
    const company = state?.signatures.find((s) => s.party === 'company');
    const copy = state?.signed_copy;
    return (
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-signed">
        <p className="font-semibold text-chocolate">{t('مراحل الحجز', 'Reservation progress')}</p>
        <ol className="space-y-2">
          {step(true, t('تم تأكيد استلام الدفعة — الوحدة محجوزة', 'Payment confirmed — the unit is reserved'), undefined, d.payment_confirmed_at ?? d.confirmed_at)}
          {step(!!company, t('توقيع الشركة وختمها', 'Company signature and stamp'), company
            ? <div className="mt-1 flex items-center gap-2 text-charcoal/60"><img src={company.image} alt="" className="h-8 rounded bg-white px-1" />{company.signer_name}</div>
            : canAct && <button type="button" disabled={disabled} onClick={() => void attempt(async () => { await staff('company_sign', reservation.id); })} className={small}><FileCheck2 size={12} />{t('إضافة توقيع الشركة', 'Add the company signature')}</button>, d.company_signed_at)}
          {step(!!copy, t('النسخة الموقعة', 'Signed copy'), copy
            ? <button type="button" className={small} onClick={() => openFile(copy.file_id)}><Download size={12} />{t('فتح النسخة الموقعة', 'Open the signed copy')}</button>
            : canAct && <button type="button" disabled={disabled || !company} onClick={() => void attempt(async () => { await makeSignedCopy(); return t('حُفظت النسخة الموقعة.', 'Signed copy saved.'); })} className={small}><FileCheck2 size={12} />{t('إنشاء النسخة الموقعة', 'Create the signed copy')}</button>, copy?.created_at)}
          {step(!!d.signed_copy_sent_at, t('إرسال النسخة الموقعة للعميل', 'Signed copy sent to the client'), copy ? <div className="mt-1 flex flex-wrap items-center gap-1">
            {!!d.signed_copy_sent_at && <span className="text-charcoal/60 me-1">{t('عبر ', 'by ')}{(CHANNEL[String(d.signed_copy_sent_channel)] ?? CHANNEL.other!)[isAr ? 0 : 1]}</span>}
            {canAct && <button type="button" disabled={disabled} onClick={() => void sendSms('copy')} className={small}><MessageSquare size={12} />{t('إرسال للعميل', 'Send to the client')}</button>}
            {canAct && <button type="button" disabled={disabled} onClick={() => void whatsapp('copy')} className={small}><MessageCircle size={12} />{t('من واتسابي', 'From my WhatsApp')}</button>}
            {!d.signed_copy_sent_at && canAct && <button type="button" disabled={disabled} onClick={() => void attempt(async () => { await staff('mark_copy_sent', reservation.id, { channel: 'other' }); })} className={small}><Send size={12} />{t('أرسلتها يدوياً', 'I sent it myself')}</button>}
          </div> : undefined, d.signed_copy_sent_at)}
        </ol>
        {notice}
      </div>
    );
  }

  if ((status === 'cancelled' || status === 'expired') && d.payment_evidence_file_id) {
    const rs = String(d.refund_status ?? '');
    return (
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-refund">
        <p className="flex items-center gap-1 font-semibold text-chocolate"><Banknote size={14} />{t('استرداد المبلغ', 'Refund')}</p>
        {!rs && canAct && (
          <div className="flex flex-wrap items-center gap-1">
            <input type="number" min={0} step="0.01" aria-label={t('مبلغ الاسترداد', 'Refund amount')} className="form-input w-32 text-xs" disabled={disabled} value={refund} onChange={(e) => setRefund(e.target.value)} />
            <button type="button" disabled={disabled || !(Number(refund) > 0)} onClick={() => void act('request_refund', reservation.id, { refund_amount: Number(refund) })}
              className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('طلب استرداد', 'Request refund')}</button>
          </div>
        )}
        {rs && <p>{t('الحالة: ', 'Status: ')}<strong>{({ requested: t('مطلوب', 'requested'), approved: t('معتمد', 'approved'), paid: t('مدفوع', 'paid') } as Record<string, string>)[rs] ?? rs}</strong> · {String(d.refund_amount ?? '')} SAR</p>}
        {rs === 'requested' && canConfirmProp && <button type="button" disabled={busy} onClick={() => void act('approve_refund', reservation.id)} className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('اعتماد الاسترداد', 'Approve refund')}</button>}
        {rs === 'approved' && canConfirmProp && <button type="button" disabled={busy} onClick={() => void act('mark_refund_paid', reservation.id)} className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('تسجيل الدفع', 'Mark as paid')}</button>}
        {(rs === 'requested' || rs === 'approved') && !canConfirmProp && <p className="text-[11px] text-charcoal/60">{t('الاعتماد والدفع لمن لديه صلاحية «تأكيد الحجوزات».', 'Approval and payment need “Confirm reservations”.')}</p>}
      </div>
    );
  }
  return null;
}
