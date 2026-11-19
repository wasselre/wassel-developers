/**
 * Settings → Workspaces → Sales → Reservation form (docs/reservation-signing.md).
 * The reservation document agents send: its text, bank details, fee and
 * duration (default and per project), and the company signatory, signature and
 * stamp applied when an agent confirms the payment. Admins and holders of
 * workspace.settings.manage edit it; every save is a new version and issued
 * reservations keep the version they were issued with.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ImageUp, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import SignaturePad from '@/components/SignaturePad';
import { buildPhotoReservationTemplate } from '@/lib/reservations/template';
import { reservationDocumentHtml } from '@/lib/reservations/pdf';
import { getReservationForm, saveReservationForm, sendTestCode, type ReservationFormSettings, type ReservationFormVersion } from '@/lib/reservations/signing';
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { documentFontFaces } from '@/lib/companyProfile/format';
import { Button, Field, Panel, inputClass, useIsAr, type SectionProps } from './ui';

const MAX_IMAGE = 500 * 1024;
const readImage = (file: File) => new Promise<string>((resolve, reject) => {
  if (!['image/png', 'image/jpeg'].includes(file.type)) return reject(new Error('PNG or JPEG only'));
  if (file.size > MAX_IMAGE) return reject(new Error('Under 500 KB'));
  const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file);
});

export interface ReservationFormApi { get: () => Promise<ReservationFormVersion>; save: (form: ReservationFormSettings, base: number) => Promise<ReservationFormVersion> }
const realApi: ReservationFormApi = { get: getReservationForm, save: saveReservationForm };

export default function ReservationFormSection({ api = realApi }: SectionProps & { api?: ReservationFormApi }) {
  const isAr = useIsAr();
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [row, setRow] = useState<ReservationFormVersion | null>(null);
  const [form, setForm] = useState<ReservationFormSettings | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState<string | null>(null);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const companyProfile = useCompanyProfile();
  const projects = useMemo(() => {
    const pm = models.find((m) => m.name === 'all_projects');
    return (pm ? records[pm.id] ?? [] : []).map((p) => ({ id: p.id, name: String(p.data.project_name ?? p.id) })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [models, records]);

  const load = async () => {
    setError('');
    try { const r = await api.get(); setRow(r); setForm(structuredClone(r.form)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void load(); }, []);

  if (!row || !form) return <div className="text-sm text-(--standard-earth)">{error ? <><p role="alert" className="text-(--standard-danger) mb-2">{error}</p>
    <Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('إعادة المحاولة', 'Retry')}</Button></> : t('جارٍ التحميل…', 'Loading…')}</div>;

  const canEdit = row.can_edit;
  const dirty = JSON.stringify(form) !== JSON.stringify(row.form);
  const set = (patch: Partial<ReservationFormSettings>) => { setForm({ ...form, ...patch }); setNotice(''); };
  const setTerm = (i: number, text: string) => set({ terms: form.terms.map((x, j) => (j === i ? text : x)) });
  const moveTerm = (i: number, by: number) => { const terms = [...form.terms]; const [x] = terms.splice(i, 1); terms.splice(i + by, 0, x!); set({ terms }); };
  const setProject = (id: string, key: 'fee' | 'days', value: string) => {
    const projectsNext = { ...form.projects };
    const current = { ...(projectsNext[id] ?? {}) };
    if (value === '') delete current[key]; else current[key] = Number(value);
    if (current.fee == null && current.days == null) delete projectsNext[id]; else projectsNext[id] = current;
    set({ projects: projectsNext });
  };
  const upload = async (key: 'signature_image' | 'stamp_image', file: File | undefined) => {
    if (!file) return;
    try { set({ [key]: await readImage(file) } as Partial<ReservationFormSettings>); }
    catch { setError(t('الصورة يجب أن تكون PNG أو JPEG وأصغر من 500 كيلوبايت.', 'The image must be PNG or JPEG and under 500 KB.')); }
  };
  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try { const r = await api.save(form, row.version); setRow(r); setForm(structuredClone(r.form)); setNotice(t(`تم الحفظ — الإصدار ${r.version}.`, `Saved — version ${r.version}.`)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const sample = {
    reservation_number: '2026-10-19-SAMPLE', client_name: t('اسم العميل', 'Client name'), client_id_number: '1000000000', client_phone: '0500000000', client_email: 'client@example.com',
    unit_type: 'دور', unit_number: '11', unit_model: 'A', unit_area: 250, plan_number: '0000', parcel_number: '00', agreed_price: 1000000,
    reservation_amount: form.fee, reservation_days: form.days, expires_at: new Date(Date.now() + form.days * 86400000).toISOString(),
    sales_rep_ar: t('موظف المبيعات', 'Sales agent'), bank_name: form.bank.name, bank_account_name: form.bank.account_name, bank_iban: form.bank.iban,
    form: { title: form.title, terms: form.terms },
  };
  const company = form.signature_image ? { signer_name: form.signatory.name, signer_title: form.signatory.title, image: form.signature_image, stamp_image: form.stamp_image, signed_at: new Date().toISOString() } : null;
  const preview = `<!doctype html><html><head><meta charset="utf-8"><style>${documentFontFaces()}body{margin:0;background:#ece9e3;zoom:.62}</style></head><body>${reservationDocumentHtml(buildPhotoReservationTemplate({ title: form.title, terms: form.terms }), sample, companyProfile, false, { company })}</body></html>`;
  const ready = !!form.signature_image && !!form.signatory.name.trim();

  return <div>
    {error && <p role="alert" className="text-sm bg-(--standard-danger-surface) border border-(--standard-danger) text-(--standard-danger) rounded-xl px-4 py-3 mb-4">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-(--standard-success) mb-4">{notice}</p>}
    <p className="text-lg text-(--standard-earth) mb-4">{t(`الإصدار ${row.version}`, `Version ${row.version}`)}{row.created_by ? ` · ${row.created_by}` : ''} · {new Date(row.created_at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB')}
      {!canEdit && ` · ${t('للاطلاع فقط — التعديل للمدير ومدير المبيعات', 'Read only — admins and sales managers edit it')}`}</p>
    <div className="grid xl:grid-cols-[minmax(0,1fr)_420px] gap-5 items-start">
      <div>
        <Panel title={t('التوقيع والختم', 'Signature and stamp')}
          hint={t('يُطبّقان تلقائياً على النموذج عند تأكيد استلام الدفعة. لا يمكن تأكيد أي حجز قبل إضافة التوقيع واسم المفوّض.', 'Applied automatically when a payment is confirmed. No reservation can be confirmed until the signature and signatory name are set.')}>
          {!ready && <p className="text-sm text-(--standard-earth) bg-(--standard-cream) border border-(--standard-sand) rounded-lg px-3 py-2 mb-3">{t('لم يكتمل التوقيع بعد — التأكيد متوقف حتى يُضاف.', 'Signature not set yet — confirmations are blocked until it is.')}</p>}
          <div className="grid md:grid-cols-2 gap-3 mb-4">
            <Field label={t('اسم المفوّض بالتوقيع', 'Signatory name')}><input className={inputClass} value={form.signatory.name} maxLength={120} disabled={!canEdit} onChange={(e) => set({ signatory: { ...form.signatory, name: e.target.value } })} /></Field>
            <Field label={t('المسمى', 'Title')}><input className={inputClass} value={form.signatory.title} maxLength={120} disabled={!canEdit} onChange={(e) => set({ signatory: { ...form.signatory, title: e.target.value } })} /></Field>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <p className="text-base font-bold text-(--standard-earth) mb-1.5">{t('التوقيع', 'Signature')}</p>
              {form.signature_image && !drawing
                ? <div className="rounded-xl border border-sand bg-white p-3 flex items-center justify-center h-28"><img src={form.signature_image} alt={t('التوقيع', 'Signature')} className="max-h-24" /></div>
                : drawing ? <><SignaturePad isAr={isAr} height={140} onChange={setDrawn} />
                    <div className="flex gap-2 mt-2"><Button disabled={!drawn} onClick={() => { set({ signature_image: drawn }); setDrawing(false); }}>{t('استخدام هذا التوقيع', 'Use this signature')}</Button>
                      <Button tone="secondary" onClick={() => setDrawing(false)}>{t('إلغاء', 'Cancel')}</Button></div></>
                : <p className="text-sm text-(--standard-earth) h-28 flex items-center justify-center rounded-xl border border-dashed border-sand">{t('لا يوجد توقيع', 'No signature')}</p>}
              {canEdit && !drawing && <div className="flex flex-wrap gap-2 mt-2">
                <Button tone="secondary" onClick={() => { setDrawn(null); setDrawing(true); }}>{t('ارسم التوقيع', 'Draw signature')}</Button>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-base font-bold bg-white border border-sand cursor-pointer"><ImageUp size={15} />{t('رفع صورة', 'Upload image')}
                  <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => void upload('signature_image', e.target.files?.[0])} /></label>
                {form.signature_image && <Button tone="danger" onClick={() => set({ signature_image: null })}><Trash2 size={15} />{t('إزالة', 'Remove')}</Button>}
              </div>}
            </div>
            <div>
              <p className="text-base font-bold text-(--standard-earth) mb-1.5">{t('الختم (اختياري، PNG بخلفية شفافة)', 'Stamp (optional, transparent PNG)')}</p>
              {form.stamp_image
                ? <div className="rounded-xl border border-sand bg-white p-3 flex items-center justify-center h-28"><img src={form.stamp_image} alt={t('الختم', 'Stamp')} className="max-h-24" /></div>
                : <p className="text-sm text-(--standard-earth) h-28 flex items-center justify-center rounded-xl border border-dashed border-sand">{t('لا يوجد ختم', 'No stamp')}</p>}
              {canEdit && <div className="flex flex-wrap gap-2 mt-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-base font-bold bg-white border border-sand cursor-pointer"><ImageUp size={15} />{t('رفع الختم', 'Upload stamp')}
                  <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => void upload('stamp_image', e.target.files?.[0])} /></label>
                {form.stamp_image && <Button tone="danger" onClick={() => set({ stamp_image: null })}><Trash2 size={15} />{t('إزالة', 'Remove')}</Button>}
              </div>}
            </div>
          </div>
        </Panel>

        {canEdit && <TestCode isAr={isAr} />}

        <Panel title={t('الرسوم والمدة', 'Fee and duration')} hint={t('لا يمكن لموظف المبيعات تغييرها عند إنشاء الحجز. اترك قيمة المشروع فارغة لاستخدام القيمة الافتراضية.', 'Agents cannot change these when they create a reservation. Leave a project empty to use the default.')}>
          <div className="grid sm:grid-cols-2 gap-3 mb-4">
            <Field label={t('رسوم الحجز الافتراضية شاملة الضريبة (ر.س)', 'Default reservation fee incl. VAT (SAR)')}><input type="number" min={0} step="0.01" className={inputClass} value={form.fee} disabled={!canEdit} onChange={(e) => set({ fee: Number(e.target.value) })} /></Field>
            <Field label={t('مدة الحجز الافتراضية (أيام)', 'Default duration (days)')}><input type="number" min={1} max={90} step={1} className={inputClass} value={form.days} disabled={!canEdit} onChange={(e) => set({ days: Number(e.target.value) })} /></Field>
          </div>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-sm text-(--standard-earth) text-start"><th className="text-start py-1.5">{t('المشروع', 'Project')}</th><th className="text-start">{t('الرسوم', 'Fee')}</th><th className="text-start">{t('المدة', 'Days')}</th></tr></thead>
            <tbody>{projects.map((p) => <tr key={p.id} className="border-t border-sand/40">
              <td className="py-1.5 pe-2">{p.name}</td>
              <td className="pe-2"><input type="number" min={0} step="0.01" aria-label={`${p.name} ${t('الرسوم', 'fee')}`} className={`${inputClass} w-32`} placeholder={String(form.fee)} disabled={!canEdit} value={form.projects[p.id]?.fee ?? ''} onChange={(e) => setProject(p.id, 'fee', e.target.value)} /></td>
              <td><input type="number" min={1} max={90} step={1} aria-label={`${p.name} ${t('المدة', 'days')}`} className={`${inputClass} w-24`} placeholder={String(form.days)} disabled={!canEdit} value={form.projects[p.id]?.days ?? ''} onChange={(e) => setProject(p.id, 'days', e.target.value)} /></td>
            </tr>)}</tbody>
          </table></div>
        </Panel>

        <Panel title={t('الحساب البنكي', 'Bank account')} hint={t('يظهر في البند الذي يذكر طريقة دفع الرسوم.', 'Printed in the term about paying the fee.')}>
          <div className="grid md:grid-cols-3 gap-3">
            <Field label={t('البنك', 'Bank')}><input className={inputClass} value={form.bank.name} maxLength={120} disabled={!canEdit} onChange={(e) => set({ bank: { ...form.bank, name: e.target.value } })} /></Field>
            <Field label={t('اسم الحساب', 'Account name')}><input className={inputClass} value={form.bank.account_name} maxLength={250} disabled={!canEdit} onChange={(e) => set({ bank: { ...form.bank, account_name: e.target.value } })} /></Field>
            <Field label={t('الآيبان', 'IBAN')}><input className={inputClass} dir="ltr" value={form.bank.iban} maxLength={24} disabled={!canEdit} onChange={(e) => set({ bank: { ...form.bank, iban: e.target.value.replace(/\s/g, '').toUpperCase() } })} /></Field>
          </div>
        </Panel>

        <Panel title={t('نص النموذج', 'Form text')} hint={t('يمكن استخدام {{company}} و{{company_legal_name}} و{{bank_name}} و{{bank_account_name}} و{{bank_iban}} داخل البنود.', 'Terms may use {{company}}, {{company_legal_name}}, {{bank_name}}, {{bank_account_name}} and {{bank_iban}}.')}
          actions={canEdit ? <Button tone="secondary" onClick={() => set({ terms: [...form.terms, ''] })} disabled={form.terms.length >= 40}><Plus size={15} />{t('بند جديد', 'Add term')}</Button> : undefined}>
          <Field label={t('العنوان', 'Title')}><input className={`${inputClass} mb-3`} value={form.title} maxLength={120} disabled={!canEdit} onChange={(e) => set({ title: e.target.value })} /></Field>
          <ol className="grid gap-2">{form.terms.map((term, i) => <li key={i} className="flex gap-2 items-start">
            <span className="mt-2 w-6 shrink-0 text-center text-sm font-bold text-(--standard-earth)">{i + 1}</span>
            <textarea className={`${inputClass} min-h-20 font-normal`} dir="rtl" value={term} maxLength={3000} disabled={!canEdit} aria-label={t(`البند ${i + 1}`, `Term ${i + 1}`)} onChange={(e) => setTerm(i, e.target.value)} />
            {canEdit && <div className="flex flex-col gap-1 shrink-0">
              <button type="button" aria-label={t('أعلى', 'Up')} disabled={i === 0} onClick={() => moveTerm(i, -1)} className="p-1 rounded border border-sand disabled:opacity-30"><ArrowUp size={13} /></button>
              <button type="button" aria-label={t('أسفل', 'Down')} disabled={i === form.terms.length - 1} onClick={() => moveTerm(i, 1)} className="p-1 rounded border border-sand disabled:opacity-30"><ArrowDown size={13} /></button>
              <button type="button" aria-label={t('حذف', 'Delete')} disabled={form.terms.length <= 1} onClick={() => set({ terms: form.terms.filter((_, j) => j !== i) })} className="p-1 rounded border border-(--standard-danger) text-(--standard-danger) disabled:opacity-30"><Trash2 size={13} /></button>
            </div>}
          </li>)}</ol>
        </Panel>
        {canEdit && <div className="sticky bottom-3 flex gap-2 justify-end">
          <Button tone="secondary" disabled={!dirty || busy} onClick={() => { setForm(structuredClone(row.form)); setNotice(''); }}>{t('تراجع', 'Discard')}</Button>
          <Button disabled={!dirty || busy} onClick={() => void save()}><Save size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ إصدار جديد', 'Save new version')}</Button>
        </div>}
      </div>
      <div className="xl:sticky xl:top-3">
        <p className="text-base font-bold text-(--standard-earth) mb-1.5">{t('معاينة بالتوقيع', 'Preview with the signature')}</p>
        <iframe title={t('معاينة نموذج الحجز', 'Reservation form preview')} sandbox="allow-same-origin" srcDoc={preview} className="w-full rounded-xl border border-sand bg-white" style={{ height: 720 }} />
      </div>
    </div>
  </div>;
}

/** Sends one code message, as customers receive it, to check the WhatsApp setup. */
function TestCode({ isAr }: { isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async () => {
    setBusy(true); setMsg(null);
    try { const r = await sendTestCode(phone); setMsg({ ok: true, text: r.channel === 'sms' ? t('أُرسل رمز تجريبي برسالة نصية.', 'Test code sent by SMS.') : t('أُرسل رمز تجريبي عبر واتساب.', 'Test code sent by WhatsApp.') }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  return <Panel title={t('اختبار رسالة الرمز', 'Test the code message')} hint={t('يرسل رمزاً كما يصل للعميل إلى رقم تختاره، للتأكد من إعداد واتساب.', 'Sends a code, as customers receive it, to a number you choose, to check the WhatsApp setup.')}>
    <div className="flex flex-wrap items-end gap-2">
      <Field label={t('رقم الجوال', 'Mobile number')}><input className={`${inputClass} w-48`} dir="ltr" inputMode="tel" placeholder="05XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      <Button disabled={busy || !/^05\d{8}$/.test(phone.replace(/\D/g, ''))} onClick={() => void send()}>{busy ? t('جارٍ الإرسال…', 'Sending…') : t('إرسال رمز تجريبي', 'Send a test code')}</Button>
    </div>
    {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${msg.ok ? 'text-(--standard-success)' : 'text-(--standard-danger)'}`}>{msg.text}</p>}
  </Panel>;
}
