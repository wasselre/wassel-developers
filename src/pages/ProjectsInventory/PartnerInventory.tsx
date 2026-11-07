import { useEffect, useState, type FormEvent } from 'react';
import {
  readPartnerInventory,
  savePartnerObservation,
  type PartnerAvailability,
  type PartnerObservation,
} from '@/lib/inventory/partnerCatalog';

const PAGE_SIZE = 25;
const availabilityLabels: Record<PartnerAvailability, [string, string]> = {
  available: ['متاحة بحسب الشريك', 'Reported available'],
  reserved: ['محجوزة بحسب الشريك', 'Reported reserved'],
  sold: ['مباعة بحسب الشريك', 'Reported sold'],
  unknown: ['غير معروفة', 'Unknown'],
};

export default function PartnerInventory({ isAr, canManage }: { isAr: boolean; canManage: boolean }) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const [rows, setRows] = useState<Awaited<ReturnType<typeof readPartnerInventory>>>([]);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [quote, setQuote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<'saved' | 'conflict' | 'failed' | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setReadFailed(false);
    void readPartnerInventory(page * PAGE_SIZE, PAGE_SIZE).then(
      (next) => { if (active) { setRows(next); setLoading(false); } },
      (error: unknown) => {
        console.error('[partner inventory] read failed', error);
        if (active) { setReadFailed(true); setLoading(false); }
      },
    );
    return () => { active = false; };
  }, [page, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canManage) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    setSaving(true);
    setQuote(null);
    setResult(null);
    try {
      const input: PartnerObservation = {
        supplier: value('supplier'),
        supplier_key: value('supplier_key'),
        project_code: value('project'),
        unit_code: value('unit'),
        source_note: value('source'),
        observed_at: new Date(value('observed') + '+03:00').toISOString(),
        availability: value('availability') as PartnerAvailability,
        price_sar: value('price') ? Number(value('price')) : null,
      };
      await savePartnerObservation(input);
      setEditing(false);
      setResult('saved');
      setPage(0);
      setRevision((current) => current + 1);
    } catch (error) {
      console.error('[partner inventory] save failed', error);
      setResult(error && typeof error === 'object' && 'code' in error && error.code === 'WS409' ? 'conflict' : 'failed');
    } finally {
      setSaving(false);
    }
  }

  const date = new Intl.DateTimeFormat(isAr ? 'ar-SA' : 'en-GB', {
    calendar: 'gregory', dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
  });
  const amount = new Intl.NumberFormat(isAr ? 'ar-SA' : 'en-SA', { style: 'currency', currency: 'SAR' });
  const inputClass = 'w-full rounded-md border border-sand bg-white px-3 py-2 text-charcoal';
  const buttonClass = 'rounded-lg border border-sand px-3 py-2 text-sm font-semibold text-charcoal hover:bg-sand/40 disabled:opacity-50';

  function prepareQuote(row: PartnerObservation) {
    if (row.price_sar === null || row.availability !== 'available') return;
    setQuote([
      `${row.supplier} · ${row.project_code} / ${row.unit_code}`,
      `${t('السعر المبلّغ', 'Reported price')} ${amount.format(row.price_sar)}`,
      `${t('وقت الرصد', 'Observed')} ${date.format(new Date(row.observed_at))}`,
      t('السعر والتوفر رهن تأكيد الشريك.', 'Price and availability are subject to supplier confirmation.'),
    ].join('\n'));
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{t('مخزون الشركاء', 'Partner inventory')}</h2>
          <p className="mt-1 max-w-prose text-sm text-charcoal/80">
            {t('بيانات واردة من الشركاء. تحقّق من السعر والتوفر مع الشريك قبل تقديمهما للعميل.', 'Stock reported by partners. Confirm price and availability with the supplier before quoting a client.')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass} disabled={loading} onClick={() => { setQuote(null); setRevision((current) => current + 1); }}>{t('تحديث', 'Refresh')}</button>
        {canManage && !editing && (
          <button className={buttonClass} onClick={() => { setResult(null); setEditing(true); }}>
            {t('تسجيل بيانات وحدة', 'Record unit observation')}
          </button>
        )}
        </div>
      </div>
      {canManage && editing && (
        <form onSubmit={(event) => void submit(event)} className="grid gap-3 rounded-xl border border-sand bg-white p-4 sm:grid-cols-2">
          <label className="text-sm">{t('اسم الشريك', 'Supplier name')}<input className={inputClass} name="supplier" required maxLength={120} /></label>
          <label className="text-sm">{t('رمز الشريك الثابت', 'Stable supplier code')}<input className={inputClass} name="supplier_key" required maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" dir="ltr" />
            <span className="block text-charcoal/80">{t('أعد استخدام الاسم والرمز نفسيهما عند التحديث. استخدم أحرفاً لاتينية أو أرقاماً للرمز.', 'Reuse the same name and code for every update. Use letters or digits for the code.')}</span>
          </label>
          <label className="text-sm">{t('رمز المشروع', 'Project code')}<input className={inputClass} name="project" required maxLength={120} /></label>
          <label className="text-sm">{t('رمز الوحدة', 'Unit code')}<input className={inputClass} name="unit" required maxLength={80} /></label>
          <label className="text-sm">{t('المصدر أو المرجع', 'Source or reference')}<input className={inputClass} name="source" required maxLength={300} /></label>
          <label className="text-sm">{t('وقت الرصد بتوقيت الرياض', 'Observed at, Riyadh time')}<input className={inputClass} name="observed" type="datetime-local" required /></label>
          <label className="text-sm">{t('التوفر المُبلّغ', 'Reported availability')}
            <select name="availability" className={inputClass} defaultValue="unknown">
              {Object.entries(availabilityLabels).map(([key, [ar, en]]) => <option key={key} value={key}>{t(ar, en)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('السعر بالريال، اختياري', 'Price in SAR, optional')}<input className={inputClass} name="price" type="number" min="0.01" max="999999999999.99" step="0.01" /></label>
          <div className="flex flex-wrap items-end gap-2">
            <button className={buttonClass} disabled={saving} type="submit">{saving ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save observation')}</button>
            <button className={buttonClass} disabled={saving} type="button" onClick={() => { setEditing(false); setResult(null); }}>{t('إلغاء', 'Cancel')}</button>
          </div>
        </form>
      )}
      {quote && (
        <div className="space-y-2 rounded-xl border border-sand bg-white p-4">
          <label className="block text-sm font-semibold">{t('مسودة عرض للمراجعة', 'Quote draft for review')}
            <textarea readOnly value={quote} rows={4} className={inputClass} />
          </label>
          <button className={buttonClass} onClick={() => setQuote(null)}>{t('إغلاق المسودة', 'Close draft')}</button>
        </div>
      )}
      {result === 'saved' && <p role="status">{t('تم حفظ البيانات.', 'Observation saved.')}</p>}
      {result === 'conflict' && <p role="alert">{t('رمز الشريك أو بيانات الرصد تتعارض مع المخزون. راجع الاسم والرمز ووقت الرصد.', 'The supplier code or observation conflicts with the catalog. Check the supplier name, code, and observation time.')}</p>}
      {result === 'failed' && <p role="alert">{t('تعذّر الحفظ. تحقّق من البيانات ووقت الرصد وحاول مجدداً.', 'Could not save. Check the details and observation time, then try again.')}</p>}
      {loading && <p role="status">{t('جارٍ تحميل مخزون الشركاء…', 'Loading partner inventory…')}</p>}
      {!loading && readFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          {t('تعذّر تحميل مخزون الشركاء.', 'Could not load partner inventory.')}
          <button className={buttonClass} onClick={() => setRevision((current) => current + 1)}>{t('إعادة المحاولة', 'Retry')}</button>
        </div>
      )}
      {!loading && !readFailed && (
        <>
          {!rows.length && <p>{t('لا توجد بيانات مسجلة في هذه الصفحة.', 'No observations on this page.')}</p>}
          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-sand">
              <table className="w-full border-collapse text-start text-sm">
                <thead className="bg-sand/40 text-charcoal">
                  <tr>
                    {[t('الشريك', 'Supplier'), t('المشروع والوحدة', 'Project and unit'), t('التوفر والسعر', 'Availability and price'), t('المصدر ووقت الرصد', 'Source and observation time')].map((heading) => (
                      <th scope="col" className="px-4 py-3 text-start" key={heading}>{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, PAGE_SIZE).map((row) => (
                    <tr className="border-t border-sand bg-white" key={JSON.stringify([row.supplier_key, row.project_code, row.unit_code])}>
                      <td className="px-4 py-3"><span className="font-semibold">{row.supplier}</span><div><bdi>{row.supplier_key}</bdi></div></td>
                      <td className="px-4 py-3"><bdi>{row.project_code} / {row.unit_code}</bdi></td>
                      <td className="px-4 py-3">
                        {t(...availabilityLabels[row.availability])}
                        <div>{row.price_sar === null ? t('السعر غير معروف', 'Price unknown') : amount.format(row.price_sar)}</div>
                        {row.availability === 'available' && row.price_sar !== null && (
                          <button className="mt-1 text-copper underline underline-offset-2" onClick={() => prepareQuote(row)}>{t('مسودة عرض', 'Draft quote')}</button>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {row.source_note}<div>{date.format(new Date(row.observed_at))}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(page > 0 || rows.length > PAGE_SIZE) && (
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} disabled={page === 0} onClick={() => { setQuote(null); setPage(page - 1); }}>{t('السابق', 'Previous')}</button>
              <button className={buttonClass} disabled={rows.length <= PAGE_SIZE} onClick={() => { setQuote(null); setPage(page + 1); }}>{t('التالي', 'Next')}</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
