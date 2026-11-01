import { useEffect, useState } from 'react';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { useStudio, Status } from './StudioWorkspace';

export function StudioMetaConnection() {
  const s = useStudio();
  const [connection, setConnection] = useState<MetaConnectionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function refresh() {
    setBusy(true); setError(false); setConnection(null);
    try { setConnection(await loadMetaConnection()); } catch { setError(true); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(); }, []);
  const reasons: Record<string, [string, string]> = {
    not_configured: ['بيانات الربط لم تضف إلى هذا الإصدار بعد.', 'Connection credentials have not been added to this deployment.'],
    binding_mismatch: ['بيانات الربط لا تطابق الحسابات المعتمدة.', 'Connection settings do not match the approved accounts.'],
    verification_failed: ['تعذر التحقق من الصلاحيات لدى Meta. أعد المحاولة أو راجع إعدادات الحساب.', 'Meta access could not be verified. Retry or review account permissions.'],
    instagram_missing: ['حساب إنستغرام يحتاج ربطاً بحساب الإعلانات.', 'The Instagram identity needs to be connected to the ad account.'],
    account_unavailable: ['حساب الإعلانات غير متاح للتشغيل لدى Meta.', 'The ad account is not available for use at Meta.'],
  };
  const reason = connection?.reason ? reasons[connection.reason] : null;
  return <section className="app-card" aria-label="Meta Ads connection">
    <div className="app-card-top"><strong>Meta Ads</strong><Status tone={connection?.connected ? 'success' : 'attention'}>
      {busy ? s.text('جارٍ التحقق', 'Checking') : connection?.connected ? s.text('الربط متحقق', 'Connection verified') : s.text('الربط غير متحقق', 'Connection unverified')}
    </Status></div>
    {connection?.connected && <p>{connection.adAccount.name} · @{connection.instagram.handle}</p>}
    {connection && <p className="app-sidebar-note">{s.text('حساب الإعلانات', 'Ad account')}: <bdi>{connection.adAccount.id}</bdi></p>}
    {reason && <p role="status">{s.text(...reason)}</p>}
    {error && <p role="alert">{s.text('تعذر فحص الربط. تأكد من تسجيل الدخول بصلاحية إدارة التسويق ثم أعد المحاولة.', 'Connection check unavailable. Sign in as a marketing administrator and retry.')}</p>}
    <div className="app-notice">{connection?.spending?s.text('يمكن تشغيل الإعلانات وتغيير الميزانيات من شاشة الإعلانات المدفوعة لمن يملك الصلاحية. فحص الربط لا ينشئ حملة.', 'Ads can be turned on and budgets changed from the Paid ads screen by people who hold those permissions. This connection check does not create a campaign.'):s.text('يمكن إنشاء حملة متوقفة من صفحة الحملة. تشغيل الإعلانات والإنفاق غير مفعّلين. فحص الربط لا ينشئ حملة.', 'Create a paused campaign from its campaign page. Ad activation and spending remain disabled. This connection check does not create a campaign.')}</div>
    {connection?.checkedAt && <p className="app-sidebar-note">{s.text('آخر تحقق', 'Last checked')}: {new Date(connection.checkedAt).toLocaleString(s.ar ? 'ar-SA' : 'en-US')}</p>}
    <button className="app-btn" disabled={busy} onClick={() => void refresh()}>{s.text('فحص ربط Meta', 'Check Meta connection')}</button>
  </section>;
}
