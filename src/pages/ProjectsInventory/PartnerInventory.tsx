import { useInventoryDraft } from './InventoryDraft';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { useEffect, useRef, useState } from 'react';
import { readPartnerInventory, savePartnerObservation, type PartnerAvailability, type PartnerObservation } from '@/lib/inventory/partnerCatalog';
import { useAppStore } from '@/stores/appStore';
import { InventoryDateField, InventoryForm, InventorySelect } from './InventoryControls';
import { Button } from '@/components/ui/standard/Button';
import { TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { Overlay } from '@/components/ui/standard/Overlay';
import { DataList } from '@/components/ui/standard/DataList';
import { money } from '@/components/ui/standard/format';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
const PAGE_SIZE = 25;
const availabilityLabels: Record<PartnerAvailability, [string, string]> = {
  available: ['متاحة بحسب الشريك', 'Reported available'], reserved: ['محجوزة بحسب الشريك', 'Reported reserved'],
  sold: ['مباعة بحسب الشريك', 'Reported sold'], unknown: ['غير معروفة', 'Unknown'],
};
const liveApi = { read: readPartnerInventory, save: savePartnerObservation };
export type PartnerInventoryApi = typeof liveApi;
interface Props { isAr: boolean; canManage: boolean; api?: PartnerInventoryApi }
interface Draft { supplier: string; supplier_key: string; project: string; unit: string; source: string; observed: string; availability: string; price: string }
const emptyDraft = (): Draft => ({ supplier: '', supplier_key: '', project: '', unit: '', source: '', observed: '', availability: 'unknown', price: '' });
export default function PartnerInventory(props: Props) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  return <PartnerForActor key={actor} {...props} />;
}
function PartnerForActor({ isAr, canManage, api = liveApi }: Props) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const [rows, setRows] = useState<PartnerObservation[]>([]), [page, setPage] = useState(0), [loading, setLoading] = useState(true), [readFailed, setReadFailed] = useState(false), [readAttempt, setReadAttempt] = useState(0);
  const [editing, setEditing] = useState(false), [quote, setQuote] = useState<string | null>(null), [saving, setSaving] = useState(false), [saveError, setSaveError] = useState<'conflict' | 'failed' | null>(null), [saveAttempt, setSaveAttempt] = useState(0), [saved, setSaved] = useState(false);
  const surface = useRef<HTMLElement>(null);
  const mounted = useRef(true), request = useRef(0), lock = useRef(false), pageNow = useRef(page), loadedPage = useRef<number | null>(null), permission = useRef(canManage), form = useStandardForm(); pageNow.current = page; permission.current = canManage;
  const [draft, setDraft, clearDraft, flushDraft] = useInventoryDraft('inventory-partner-observation', emptyDraft(), {
    ready: canManage, canEdit: canManage, version: 'partner-observation-v1',
    clean: (value) => { const clean = emptyDraft(); if (value && typeof value === 'object') for (const key of Object.keys(clean) as Array<keyof Draft>) { const next = (value as Record<string, unknown>)[key]; if (typeof next === 'string') clean[key] = next; } return clean; },
    authorize: () => { const me = useAccessStore.getState().me; return me?.user_id === useAppStore.getState().currentUserId && scopeFor(me, 'inventory', 'partner_inventory.manage') !== 'none'; },
  });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++; }; }, []);
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(false), 2000); return () => clearTimeout(timer); }, [saved]);
  const reload = async () => {
    const ticket = ++request.current, target = page, current = () => mounted.current && request.current === ticket && pageNow.current === target;
    setLoading(true); if (loadedPage.current !== target) setRows([]);
    try { const next = await api.read(target * PAGE_SIZE, PAGE_SIZE); if (!current()) return false; setRows(next); loadedPage.current = target; setReadFailed(false); return true; }
    catch (reason) { if (current()) { if (/42501|401|403|permission|denied/i.test(`${(reason as { code?: unknown; status?: unknown; message?: unknown })?.code ?? ''} ${(reason as { status?: unknown })?.status ?? ''} ${(reason as { message?: unknown })?.message ?? ''}`)) { setRows([]); loadedPage.current = null; } setReadFailed(true); setReadAttempt((n) => n + 1); } return false; }
    finally { if (current()) setLoading(false); }
  };
  useEffect(() => { setReadFailed(false); void reload(); return () => { request.current++; }; }, [page, api]);
  const finishEditor = () => { setEditing(false); requestAnimationFrame(() => surface.current?.querySelector<HTMLElement>('[data-partner-record-action]')?.focus({ preventScroll: true })); };
  const closeEditor = () => { if (!saving) { flushDraft(); finishEditor(); } };
  const submit = async () => {
    if (!mounted.current || lock.current || !permission.current || !form.check()) return false;
    flushDraft(); lock.current = true; setSaving(true); setQuote(null); setSaved(false);
    try {
      const value = (key: keyof Draft) => draft[key].trim();
      const input: PartnerObservation = { supplier: value('supplier'), supplier_key: value('supplier_key'), project_code: value('project'), unit_code: value('unit'), source_note: value('source'), observed_at: new Date(value('observed') + '+03:00').toISOString(), availability: value('availability') as PartnerAvailability, price_sar: value('price') ? Number(value('price')) : null };
      await api.save(input);
      if (!mounted.current) return true;
      // The write is acknowledged. A refused subsequent read never retries the observation.
      setSaveError(null); setSaved(true); clearDraft(draft, emptyDraft()); finishEditor();
      if (page !== 0) setPage(0); else await reload();
      return true;
    } catch (reason) { if (mounted.current) { setSaveError(reason && typeof reason === 'object' && 'code' in reason && reason.code === 'WS409' ? 'conflict' : 'failed'); setSaveAttempt((n) => n + 1); } return false; }
    finally { lock.current = false; if (mounted.current) setSaving(false); }
  };
  const date = new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn' : 'en-GB-u-nu-latn', { calendar: 'gregory', dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
  const observed = (value: string) => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : date.format(d); };
  const amount = (value: number) => money(value, isAr ? 'ar' : 'en');
  const prepareQuote = (row: PartnerObservation) => { if (row.price_sar === null || row.availability !== 'available') return; setQuote([`${row.supplier} · ${row.project_code} / ${row.unit_code}`, `${t('السعر المبلّغ', 'Reported price')} ${amount(row.price_sar)}`, `${t('وقت الرصد', 'Observed')} ${observed(row.observed_at)}`, t('السعر والتوفر رهن تأكيد الشريك.', 'Price and availability are subject to supplier confirmation.')].join('\n')); };
  const field = (key: keyof Draft, label: string, maxLength: number) => <TextField name={key} label={label} value={draft[key]} onChange={(value) => setDraft((old) => ({ ...old, [key]: value }))} required maxLength={maxLength} disabled={saving || !canManage} />;
  if (canManage && editing) return <TaskPage open title={t('تسجيل بيانات وحدة', 'Record unit observation')} closeBlocked={saving} onClose={closeEditor}
      primary={{ label: t('حفظ', 'Save observation'), busy: saving, onClick: async () => { await submit(); } }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: closeEditor }}>
      <InventoryForm form={form} onSubmit={() => { void submit(); }} className="inventory-commercial grid gap-4 md:grid-cols-2">
        {saveError && <RevealedFailureBanner message={saveError === 'conflict' ? t('رمز الشريك أو بيانات الرصد تتعارض مع المخزون. راجع الاسم والرمز ووقت الرصد.', 'The supplier code or observation conflicts with the catalog. Check the supplier name, code, and observation time.') : t('تعذّر الحفظ. تحقّق من البيانات ووقت الرصد وحاول مجدداً.', 'Could not save. Check the details and observation time, then try again.')} attempt={saveAttempt} onClose={() => setSaveError(null)} onRetry={async () => { if (!await submit()) throw new UserFacingError(t('لم تُحفظ البيانات. راجع الحقول المطلوبة والصلاحيات.', 'The observation was not saved. Check the required fields and permissions.')); }} />}
        {field('supplier', t('اسم الشريك', 'Supplier name'), 120)}
        <TextField name="supplier_key" label={t('رمز الشريك الثابت', 'Stable supplier code')} required maxLength={80} dir="ltr" disabled={saving} value={draft.supplier_key} onChange={(value) => setDraft((old) => ({ ...old, supplier_key: value }))}
          hint={t('أعد استخدام الاسم والرمز نفسيهما عند التحديث. استخدم أحرفاً لاتينية أو أرقاماً للرمز.', 'Reuse the same name and code for every update. Use letters or digits for the code.')}
          validate={(value) => value && !/^[A-Za-z0-9][A-Za-z0-9._\-]*$/.test(value) ? t('استخدم رمزاً من أحرف لاتينية أو أرقام، ويمكن إضافة النقطة والشرطة والشرطة السفلية.', 'Use a code with letters or digits; dots, dashes and underscores are allowed.') : undefined} />
        {field('project', t('رمز المشروع', 'Project code'), 120)}{field('unit', t('رمز الوحدة', 'Unit code'), 80)}{field('source', t('المصدر أو المرجع', 'Source or reference'), 300)}
        <InventoryDateField label={t('وقت الرصد بتوقيت الرياض', 'Observed at, Riyadh time')} name="observed" required withTime disabled={saving} value={draft.observed} onChange={(value) => setDraft((old) => ({ ...old, observed: value }))} />
        <InventorySelect label={t('التوفر المُبلّغ', 'Reported availability')} name="availability" value={draft.availability} disabled={saving} onChange={(event) => setDraft((old) => ({ ...old, availability: event.target.value }))}>
          {Object.entries(availabilityLabels).map(([key, labels]) => <option key={key} value={key}>{t(...labels)}</option>)}
        </InventorySelect>
        <DecimalMoneyField label={t('السعر بالريال، اختياري', 'Price in SAR, optional')} name="price" min="0.01" max="999999999999.99" step="0.01" disabled={saving} value={draft.price} onChange={(value) => setDraft((old) => ({ ...old, price: value }))}
          validate={(value) => value && (!Number.isFinite(Number(value)) || Number(value) < .01 || Number(value) > 999999999999.99 || Math.abs(Number(value) * 100 - Math.round(Number(value) * 100)) > .000001) ? t('أدخل سعراً من 0.01 إلى 999,999,999,999.99 بمنزلتين عشريتين كحد أقصى.', 'Enter a price from 0.01 to 999,999,999,999.99, with at most two decimal places.') : undefined} />
        
      </InventoryForm>
    </TaskPage>;
  return <section ref={surface} className="inventory-commercial space-y-5">
    <div className="inventory-control-actions"><div><h2>{t('مخزون الشركاء', 'Partner inventory')}</h2><p>{t('بيانات واردة من الشركاء. تحقّق من السعر والتوفر مع الشريك قبل تقديمهما للعميل.', 'Stock reported by partners. Confirm price and availability with the supplier before quoting a client.')}</p></div>
      <Button tone="secondary" busy={loading} onClick={() => { setQuote(null); void reload(); }}>{t('تحديث', 'Refresh')}</Button>
      {canManage && !editing && <Button data-partner-record-action result={saved ? "saved" : undefined} onClick={() => { setSaveError(null); setEditing(true); }}>{t('تسجيل بيانات وحدة', 'Record unit observation')}</Button>}
    </div>
    {quote && <Overlay open title={t('مسودة عرض للمراجعة', 'Quote draft for review')} onClose={() => setQuote(null)} secondary={{ label: t('إغلاق المسودة', 'Close draft'), onClick: () => setQuote(null) }}>
      <TextField label={t('مسودة عرض للمراجعة', 'Quote draft for review')} readOnly textarea value={quote} onChange={() => {}} rows={6} />
    </Overlay>}
    {readFailed && <FailureBanner placement="in-place" message={t('تعذّر تحميل مخزون الشركاء.', 'Could not load partner inventory.')} attempt={readAttempt} onRetry={async () => { if (!await reload()) throw new Error('partner_read_refused'); }} />}
    {loading && !rows.length && <LoadingShapes variant="cards" />}
    {!loading && !readFailed && !rows.length && <p>{t('لا توجد بيانات مسجلة في هذه الصفحة.', 'No observations on this page.')}</p>}
    {rows.length > 0 && <DataList rows={rows.slice(0, PAGE_SIZE).map((row) => ({ id: JSON.stringify([row.supplier_key, row.project_code, row.unit_code]), ...row }))} pageSize={PAGE_SIZE} columns={[
      { key: 'supplier', label: t('الشريك', 'Supplier'), kind: 'text', primary: true, phone: 'title', value: (row) => row.supplier, render: (row) => <>{row.supplier}<small className="inventory-metadata"> · {row.supplier_key}</small></> },
      { key: 'price', label: t('السعر', 'Price'), kind: 'text', phone: 'number', value: (row) => row.price_sar === null ? t('السعر غير معروف', 'Price unknown') : amount(row.price_sar) },
      { key: 'project', label: t('المشروع والوحدة', 'Project and unit'), kind: 'text', phone: 'fact', value: (row) => `${row.project_code} / ${row.unit_code}` },
      { key: 'source', label: t('المصدر', 'Source'), kind: 'text', phone: 'fact', value: (row) => row.source_note },
      { key: 'observed', label: t('وقت الرصد', 'Observed'), kind: 'text', phone: 'fact', value: (row) => observed(row.observed_at) },
      { key: 'availability', label: t('التوفر المُبلّغ', 'Reported availability'), kind: 'status', phone: 'chip', value: (row) => ({ label: t(...availabilityLabels[row.availability]), tone: 'sand' }) },
    ]} rowActions={(row) => row.availability === 'available' && row.price_sar !== null ? [{ key: 'quote', label: t('مسودة عرض', 'Draft quote'), onClick: () => prepareQuote(row) }] : []} />}
    {(page > 0 || rows.length > PAGE_SIZE) && <div className="inventory-control-actions"><Button tone="secondary" disabled={page === 0 || loading} onClick={() => { setQuote(null); setPage(page - 1); }}>{t('السابق', 'Previous')}</Button><Button tone="secondary" disabled={rows.length <= PAGE_SIZE || loading} onClick={() => { setQuote(null); setPage(page + 1); }}>{t('التالي', 'Next')}</Button></div>}
  </section>;
}
