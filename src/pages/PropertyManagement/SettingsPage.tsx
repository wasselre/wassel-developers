/**
 * Property management → «الإعدادات»: the switches (rent and owner money, each portal),
 * notice days, and the inspection checklists (app_pm_settings, template_save). Rent goes
 * on only with a written note of who approved the posting rules.
 */
import { useContext, useEffect, useState } from 'react';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { Heading, Loading, Refusal, Section, text, useAct, useIsAr, usePmLoad, useT } from './parts';

export default function SettingsPage() {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data, error, loading, reload } = usePmLoad((a) => a.settings(), []);
  const templates = usePmLoad((a) => a.templates(), []);
  const [s, setS] = useState<Row>({});
  useEffect(() => { if (data) setS(data); }, [data]);
  const { busy, error: actError, act } = useAct();
  const portals = (s.portals ?? {}) as Record<string, boolean>;
  const canChange = Boolean(data?.can_change);
  return <section className="space-y-4" aria-label={t('الإعدادات', 'Settings')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('الإعدادات', 'Settings')} onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && <form className="space-y-3" onSubmit={(e) => { e.preventDefault();
      void act(() => api.saveSettings({ rent_enabled: s.rent_enabled, rent_rules_note: s.rent_rules_note ?? '', portals, lease_notice_days: Number(s.lease_notice_days), agreement_notice_days: Number(s.agreement_notice_days) }), reload); }}>
      <Section title={t('الإيجارات وأموال الملاك', 'Rent and owner money')}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canChange} checked={Boolean(s.rent_enabled)} onChange={(e) => setS({ ...s, rent_enabled: e.target.checked })} />
          {t('تشغيل التحصيل والدفاتر', 'Switch on rent and the books')}</label>
        <label className="grid gap-1 text-xs">{t('من اعتمد قواعد القيد ومتى (إلزامي قبل التشغيل)', 'Who approved the posting rules, and when (required before switching on)')}
          <textarea className="form-input text-xs" rows={2} disabled={!canChange} value={text(s.rent_rules_note)} onChange={(e) => setS({ ...s, rent_rules_note: e.target.value })} /></label>
      </Section>
      <Section title={t('البوابات', 'Portals')}>
        <p className="text-xs text-charcoal/60">{t('تبقى مغلقة حتى تُراجع صلاحيات الملفات: لا تُعرض الملفات في البوابات بعد.', 'Keep them off until file access is reviewed: portals show no files yet.')}</p>
        {(['owner', 'tenant', 'contractor'] as const).map((a) => <label key={a} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canChange} checked={Boolean(portals[a])}
          onChange={(e) => setS({ ...s, portals: { ...portals, [a]: e.target.checked } })} />{{ owner: t('بوابة الملاك', 'Owner portal'), tenant: t('بوابة المستأجرين', 'Tenant portal'), contractor: t('بوابة المقاولين', 'Contractor portal') }[a]}</label>)}
      </Section>
      <Section title={t('التنبيهات', 'Notices')}>
        <label className="grid gap-1 text-xs">{t('أيام التنبيه قبل نهاية العقد', 'Days of notice before a lease ends')}<input className="form-input w-32 text-xs" inputMode="numeric" disabled={!canChange} value={text(s.lease_notice_days)} onChange={(e) => setS({ ...s, lease_notice_days: e.target.value })} /></label>
        <label className="grid gap-1 text-xs">{t('أيام التنبيه قبل نهاية الاتفاقية', 'Days of notice before an agreement ends')}<input className="form-input w-32 text-xs" inputMode="numeric" disabled={!canChange} value={text(s.agreement_notice_days)} onChange={(e) => setS({ ...s, agreement_notice_days: e.target.value })} /></label>
      </Section>
      {canChange && <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ الإعدادات', 'Save the settings')}</button>}
      <Refusal text={actError} />
    </form>}
    <Section title={t('قوائم الفحص', 'Inspection checklists')}>
      {templates.data?.map((tp) => <Checklist key={String(tp.id)} template={tp} canChange={canChange} onSaved={templates.reload} isAr={isAr} />)}
    </Section>
  </section>;
}

function Checklist({ template, canChange, onSaved, isAr }: { template: Row; canChange: boolean; onSaved: () => Promise<void>; isAr: boolean }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [items, setItems] = useState<Row[]>((template.items as Row[]) ?? []);
  const [editing, setEditing] = useState(false);
  const { busy, error, act } = useAct();
  return <div className="space-y-1 rounded-lg border border-[#e3ccb855] p-2 text-xs">
    <div className="flex items-center gap-2"><strong>{text(isAr ? template.name_ar : template.name_en)}</strong> v{String(template.version_no)}
      {canChange && <button type="button" className="underline" onClick={() => setEditing(!editing)}>{editing ? t('إغلاق', 'Close') : t('تعديل (نسخة جديدة)', 'Edit (new version)')}</button>}</div>
    {!editing && <p className="text-charcoal/60">{items.map((i) => text(isAr ? i.label_ar : i.label_en)).join(isAr ? '، ' : ', ')}</p>}
    {editing && <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); void act(() => api.inspectionAction('template_save', { kind: template.kind, name_ar: template.name_ar, name_en: template.name_en, items }), async () => { setEditing(false); await onSaved(); }); }}>
      {items.map((it, i) => <div key={i} className="flex flex-wrap items-center gap-1">
        <input className="form-input w-28 text-xs" value={text(it.key)} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
        <input className="form-input text-xs" value={text(it.label_ar)} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, label_ar: e.target.value } : x)))} />
        <input className="form-input text-xs" value={text(it.label_en)} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, label_en: e.target.value } : x)))} />
        <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(it.photo_required)} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, photo_required: e.target.checked } : x)))} />{t('صورة', 'Photo')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(it.reading)} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, reading: e.target.checked } : x)))} />{t('قراءة', 'Reading')}</label>
        <button type="button" className="underline" onClick={() => setItems(items.filter((_, j) => j !== i))}>{t('حذف', 'Remove')}</button>
      </div>)}
      <button type="button" className="underline" onClick={() => setItems([...items, { key: `item_${items.length + 1}`, label_ar: '', label_en: '', photo_required: false, reading: false }])}>{t('بند', 'Item')}</button>
      <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ نسخة جديدة', 'Save a new version')}</button><Refusal text={error} />
    </form>}
  </div>;
}
