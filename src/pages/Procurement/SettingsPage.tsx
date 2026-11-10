/**
 * Procurement → «الإعدادات»: the Legal exemption limit (empty: every order goes to Legal, ruling
 * 12), whether a single-source award needs a reason, numbering, the usual VAT rate, and the switch
 * that turns Procurement off or on. Every change is kept in the history below.
 */
import { useContext, useEffect, useState } from 'react';
import { procSar as sar } from '@/lib/procurement/labels';
import { ProcApiContext } from '@/lib/procurement/api';
import { HISTORY_ACTION, personName, word, changeArrow, SETTING_WORDS } from '@/lib/procurement/labels';
import { Heading, Loading, Note, Refusal, Section, When, asciiNumber, useAct, useIsAr, useProcLoad, useT } from './parts';

/** A setting's old or new value in words: never raw JSON (R17-U-11). */
function settingValue(v: unknown, isAr: boolean): string {
  if (v === null || v === undefined || v === '') return isAr ? 'فارغ' : 'empty';
  if (typeof v === 'boolean') return v ? (isAr ? 'نعم' : 'yes') : (isAr ? 'لا' : 'no');
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${String(x)}`).join('، ');
  return String(v);
}

export default function SettingsPage() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const { data, error, loading, reload } = useProcLoad((a) => a.settings(), []);
  const [f, setF] = useState({ legal_exemption_limit: '', single_source_reason_required: true, default_vat_rate: '15', order_prefix: 'PO', request_prefix: 'PR', package_prefix: 'RFQ', receipt_prefix: 'GRN' });
  const [switchReason, setSwitchReason] = useState('');
  const [saved, setSaved] = useState(false);
  const { busy, error: actError, act } = useAct();
  useEffect(() => {
    if (data) setF({ legal_exemption_limit: data.legal_exemption_limit ?? '', single_source_reason_required: data.single_source_reason_required, default_vat_rate: data.default_vat_rate,
      order_prefix: data.order_prefix, request_prefix: data.request_prefix, package_prefix: data.package_prefix, receipt_prefix: data.receipt_prefix });
  }, [data]);
  return <section className="space-y-4" aria-label={t('الإعدادات', 'Settings')}>
    <Heading title={t('إعدادات المشتريات', 'Procurement settings')} onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && <>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); void act(async () => {
        await api.saveSettings({ ...f, legal_exemption_limit: asciiNumber(f.legal_exemption_limit), default_vat_rate: asciiNumber(f.default_vat_rate) });
        setSaved(true);
      }, reload); }}>
        <Section title={t('الإعفاء من المراجعة القانونية', 'Exemption from legal review')}>
          <Note>{data.standard_terms
            ? t(`شروط الشراء القياسية المعتمدة حالياً: النسخة ${data.standard_terms.version}.`, `Approved standard purchase terms now: version ${data.standard_terms.version}.`)
            : t('لا توجد لدى الشؤون القانونية شروط شراء قياسية معتمدة بعد، فلا يُعفى أي أمر.', 'Legal has no approved standard purchase terms yet, so no order is exempt.')}</Note>
          <label className="grid max-w-xs gap-1 text-xs">{t('حد الإعفاء شامل الضريبة (ريال)', 'Exemption limit, total with VAT (SAR)')}
            <input className="form-input text-xs" inputMode="decimal" dir="ltr" value={f.legal_exemption_limit} placeholder={t('فارغ', 'empty')} onChange={(e) => setF({ ...f, legal_exemption_limit: e.target.value })} /></label>
          <p className="text-xs text-charcoal/70">{f.legal_exemption_limit.trim()
            ? t(`الأمر على الشروط القياسية الحالية وإجماليه حتى ${sar(asciiNumber(f.legal_exemption_limit), true)} يُعفى تلقائياً؛ غيره يذهب للشؤون القانونية.`, `An order on the current standard terms with a total up to ${sar(asciiNumber(f.legal_exemption_limit), false)} is exempt automatically; any other goes to Legal.`)
            : t('الحد فارغ: كل أمر يذهب للشؤون القانونية.', 'The limit is empty: every order goes to Legal.')}</p>
        </Section>
        <Section title={t('العروض والأرقام', 'Quotes and numbering')}>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.single_source_reason_required} onChange={(e) => setF({ ...f, single_source_reason_required: e.target.checked })} />
            {t('الترسية على عرض وحيد تحتاج سبباً', 'An award on a single quote needs a reason')}</label>
          <div className="grid gap-2 sm:grid-cols-5">
            <label className="grid gap-1 text-xs">{t('الضريبة المعتادة %', 'Usual VAT %')}<input className="form-input text-xs" inputMode="decimal" dir="ltr" value={f.default_vat_rate} onChange={(e) => setF({ ...f, default_vat_rate: e.target.value })} /></label>
            {(['order_prefix', 'request_prefix', 'package_prefix', 'receipt_prefix'] as const).map((k) => <label key={k} className="grid gap-1 text-xs">
              {{ order_prefix: t('بادئة أوامر الشراء', 'Order prefix'), request_prefix: t('بادئة الطلبات', 'Request prefix'), package_prefix: t('بادئة الحزم', 'Package prefix'), receipt_prefix: t('بادئة الاستلام', 'Receipt prefix') }[k]}
              <input className="form-input text-xs" dir="ltr" maxLength={6} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.toUpperCase() })} /></label>)}
          </div>
          <p className="text-xs text-charcoal/70">{t('مثال:', 'Example:')} <span dir="ltr">{f.order_prefix}-2026-0001</span></p>
        </Section>
        <div className="flex flex-wrap items-center gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ الإعدادات', 'Save the settings')}</button>{saved && <span className="text-xs">{t('حُفظت.', 'Saved.')}</span>}</div>
      </form>
      <Section title={t('تشغيل المشتريات', 'Procurement on or off')}>
        <p className="text-xs">{data.enabled ? t('المشتريات تعمل.', 'Procurement is on.') : t('المشتريات متوقفة.', 'Procurement is off.')}
          {data.switch && <> · {personName(data.switch.changed_by, isAr)} · <When value={data.switch.changed_at} />{data.switch.reason ? ` · ${data.switch.reason}` : ''}</>}</p>
        <Note>{t('أثناء الإيقاف لا تُقبل تغييرات في المشتريات، وتُسجّل إدارة الأملاك والمالية ما يتم خارج التطبيق مع تاريخه.', 'While off, Procurement takes no changes, and Property management and Finance record what happens outside the app, with its date.')}</Note>
        {data.enabled ? <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-[220px] flex-1 gap-1 text-xs">{t('سبب الإيقاف', 'Why it is switched off')}<input className="form-input text-xs" value={switchReason} maxLength={500} onChange={(e) => setSwitchReason(e.target.value)} /></label>
          <button type="button" className="app-secondary" disabled={busy || !switchReason.trim()} onClick={() => void act(() => api.saveSettings({ enabled: false, switch_reason: switchReason }), reload)}>{t('إيقاف المشتريات', 'Switch Procurement off')}</button>
        </div> : <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.saveSettings({ enabled: true }), reload)}>{t('تشغيل المشتريات', 'Switch Procurement on')}</button>}
      </Section>
      <Refusal text={actError} />
      <Section title={t('سجل الإعدادات', 'Settings history')}>
        {data.history.length === 0 && <p className="text-xs text-charcoal/60">{t('لا تغييرات بعد.', 'No changes yet.')}</p>}
        <ul className="space-y-1 text-xs">{data.history.map((h, i) => <li key={i}><When value={h.at} /> · {personName(h.by, isAr)} · {word(HISTORY_ACTION, h.action, isAr)}
          {Object.entries(h.details ?? {}).map(([k, v]) => <span key={k} className="ms-1">· {word(SETTING_WORDS, k, isAr)}: <bdi>{settingValue((v as { from?: unknown })?.from, isAr)}</bdi> {changeArrow(isAr)} <bdi>{settingValue((v as { to?: unknown })?.to, isAr)}</bdi></span>)}{h.reason ? ` · ${h.reason}` : ''}</li>)}</ul>
      </Section>
    </>}
  </section>;
}
