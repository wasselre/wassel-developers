/**
 * Legal → «الإعدادات»: how many days ahead duties show on Today, the usual answer time, and the
 * workspace switch. Switched off, nothing changes in Legal and what other workspaces send it is
 * settled by dated evidence on the sending side (docs/shared-groundwork.md).
 */
import { useContext, useEffect, useState } from 'react';
import { LegalApiContext, type LegalSettings } from '@/lib/legal/api';
import { personName, riyadhDateTime } from '@/lib/legal/labels';
import { Heading, Loading, Notice, Refusal, Section, useAct, useIsAr, useLegalLoad, useT } from './parts';

export default function SettingsPage() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const { data, error, loading, reload, setData } = useLegalLoad((a) => a.settings(), []);
  const [f, setF] = useState({ obligation_notice_days: '14', request_due_days: '5' });
  const [reason, setReason] = useState('');
  const { busy, error: actError, act } = useAct();
  useEffect(() => {
    if (data) setF({ obligation_notice_days: String(data.settings.obligation_notice_days), request_due_days: String(data.settings.request_due_days) });
  }, [data]);
  const done = (x: unknown) => { setData(x as LegalSettings); setReason(''); };
  return <section className="space-y-4" aria-label={t('الإعدادات', 'Settings')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('الإعدادات', 'Settings')} onReload={() => void reload()} loading={loading} />
    <Refusal text={error || actError} />
    {!data && !error && <Loading />}
    {data && <>
      <Section title={t('التذكير والمواعيد', 'Reminders and timing')}>
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
          void act(() => api.saveSettings({ obligation_notice_days: Number(f.obligation_notice_days), request_due_days: Number(f.request_due_days) }, null, null), done); }}>
          <label className="grid gap-1 text-xs">{t('تظهر الالتزامات في «اليوم» قبل موعدها بـ (يوم)', 'Duties show on Today this many days before they are due')}
            <input type="number" min={0} max={90} className="form-input text-xs" value={f.obligation_notice_days} onChange={(e) => setF({ ...f, obligation_notice_days: e.target.value })} required /></label>
          <label className="grid gap-1 text-xs">{t('مدة الرد المعتادة على الطلبات بالأيام: تحدد موعد الطلب الجديد إن لم يحدده صاحبه (0 لا يحدد)', 'Usual answer time for requests, in days: the due date of a new request that has none (0 sets none)')}
            <input type="number" min={0} max={60} className="form-input text-xs" value={f.request_due_days} onChange={(e) => setF({ ...f, request_due_days: e.target.value })} required /></label>
          <div className="sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button></div>
        </form>
      </Section>
      <Section title={t('تشغيل مساحة العمل', 'The workspace switch')}>
        <p className="text-sm">{data.enabled ? t('الشؤون القانونية تعمل.', 'Legal is on.') : t('الشؤون القانونية متوقفة.', 'Legal is switched off.')}</p>
        {data.switch && <p className="text-[11px] text-charcoal/60">{personName(data.switch.changed_by, isAr)} · {riyadhDateTime(data.switch.changed_at, isAr)}{data.switch.reason ? ` — ${data.switch.reason}` : ''}</p>}
        <Notice tone="warn">{t('عند الإيقاف لا يتغير شيء في الشؤون القانونية، ويُسجّل زميل لدى الجهة المرسِلة ما تم خارج التطبيق مع تاريخه.',
          'Switched off, nothing changes in Legal, and a colleague on the sending side records what happened outside the app, with its date.')}</Notice>
        {data.enabled && <label className="grid gap-1 text-xs">{t('سبب الإيقاف (ثلاثة أحرف على الأقل)', 'Why it is switched off (at least three characters)')}<input className="form-input text-xs" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>}
        <button type="button" className="app-secondary w-fit" disabled={busy || (data.enabled && reason.trim().length < 3)}
          onClick={() => void act(() => api.saveSettings({}, !data.enabled, data.enabled ? reason : null), done)}>
          {data.enabled ? t('إيقاف الشؤون القانونية', 'Switch Legal off') : t('تشغيل الشؤون القانونية', 'Switch Legal on')}</button>
      </Section>
    </>}
  </section>;
}
