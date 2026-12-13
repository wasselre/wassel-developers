import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { spendingProtectionApi, type SpendingProtectionApi, type SpendingProtectionView } from '@/lib/adRoutes/client';
import { formatFull } from '@/components/ui/standard/dates';
import { PlatformMark } from '@/components/ui/standard/PlatformMark';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import './campaignsList.css';

/** Financial records remain actionable after a client unlinks or erases its social identity. */
export function SpendingProtection({ platform, api: provided }: { platform: 'google_ads' | 'linkedin'; api?: SpendingProtectionApi }) {
  const s = useStudio();
  const allowed = useHas('marketing', platform === 'google_ads' ? 'ads.wassel_billing_setup' : 'ads.linkedin_billing_admin');
  const api = useMemo(() => provided ?? spendingProtectionApi(platform), [provided, platform]);
  const [data, setData] = useState<SpendingProtectionView | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!allowed) return;
    try { setData(await api.view()); setError(false); } catch { setError(true); }
  }, [allowed, api]);
  useEffect(() => { void load(); }, [load]);
  if (!allowed || (data && !data.accounts.length)) return null;
  async function act(action: 'stop' | 'check', id: string) {
    setBusy(id);
    try { setData(await api.action(action, id)); setError(false); setPending(null); }
    catch { setError(true); throw new Error(s.text('تعذر تأكيد حالة الدفع. تحقق مرة أخرى.', 'Billing status could not be confirmed. Check again.')); }
    finally { setBusy(''); }
  }
  return <section className="pa-local cl-block">
    <div className="cl-head"><PlatformMark platform={platform} /><h3>{s.text('حماية الإنفاق', 'Spending protection')} · {platform === 'google_ads' ? 'Google Ads' : 'LinkedIn'}</h3></div>
    <p className="app-muted">{s.text('تشمل الحسابات التي تدفع وصل تكلفتها، حتى بعد فصل الربط. طلب الإيقاف يمنع التشغيل الجديد؛ يبقى التزام الدفع حتى تؤكد المنصة إزالة وصل.', 'Includes accounts paid by Wassel, even after disconnection. Requesting a stop blocks new activation. Billing liability remains until the platform confirms Wassel has been removed.')}</p>
    <ErrorNotice error={error ? s.text('تعذر تحديث الحماية. أعد المحاولة.', 'Protection could not be updated. Retry.') : null} />
    {error && <button className="app-btn" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>}
    {!data && !error && <p role="status">{s.text('جارٍ قراءة الحماية…', 'Loading protection…')}</p>}
    <ul className="app-list">{data?.accounts.map(row => <li key={row.id}>
      <strong>{s.text('حساب الإعلانات', 'Ad account')} <bdi dir="ltr">{row.id}</bdi></strong>{' · '}
      {row.removed ? s.text('أكدت المنصة إزالة الدفع', 'Platform confirmed billing removal') : row.stopped ? s.text('طلب الإيقاف مسجّل؛ إزالة الدفع قيد المتابعة', 'Stop requested; billing removal needs follow-up') : row.healthy ? s.text('الحماية تعمل', 'Protection is healthy') : s.text('الحماية تحتاج متابعة؛ التشغيل الجديد ممنوع', 'Protection needs attention; new activation is blocked')}
      {row.last_success_at && <p className="app-muted">{s.text('آخر فحص ناجح', 'Last successful check')}: {formatFull(new Date(row.last_success_at), new Date(), s.ar ? 'ar' : 'en')}</p>}
      {!row.removed && <div className="app-actions">
        <button className="app-btn" disabled={!!busy} onClick={() => void act('check', row.id).catch(() => {})}>{busy === row.id ? s.text('جارٍ التحقق…', 'Checking…') : s.text('تحقق من المنصة', 'Check with platform')}</button>
        {!row.stopped && <button className="app-btn" disabled={!!busy} onClick={() => setPending(row.id)}>{s.text('طلب إيقاف دفع وصل', 'Request a stop to Wassel billing')}</button>}
      </div>}
    </li>)}</ul>
    {pending && <ConfirmAction open title={s.text('طلب إيقاف الدفع', 'Request billing stop')} actionLabel={s.text('طلب الإيقاف', 'Request stop')}
      onClose={() => { if (!busy) setPending(null); }} onConfirm={() => act('stop', pending)}
      consequence={s.text('يمنع التشغيل الجديد وتُطلب إيقافات الحملات. لا يثبت الطلب إزالة وصل من جهة الدفع؛ تابع حتى تؤكد المنصة الإزالة وتتم تسوية الإنفاق.', 'Blocks new activation and requests campaign pauses. The request does not establish that Wassel has been removed as payer. Follow up until the platform confirms removal and spending is settled.')} />}
  </section>;
}
