import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { serviceOn } from '@/lib/services';
import { connectionStatus, type Connection } from '@/lib/socialConnections';
import { useCanAccessPage } from '@/hooks/usePermission';
import { listConnections } from './connections/client';
import { ACCOUNT_KIND_LABELS, splitRevoked } from './connections/model';
import { useStudio, Status } from './StudioWorkspace';

export function StudioMetaConnection() {
  const s = useStudio();
  const canOpenConnections = useCanAccessPage('marketing_connections');
  const [accounts, setAccounts] = useState<Connection[] | null>(null);
  const [connection, setConnection] = useState<MetaConnectionStatus | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [legacyError, setLegacyError] = useState(false);

  async function refresh() {
    setBusy(true);
    setError(false);
    setLegacyError(false);
    try {
      const [rows, legacy] = await Promise.all([
        listConnections(),
        serviceOn('/api/meta') ? loadMetaConnection().catch(() => { setLegacyError(true); return null; }) : Promise.resolve(null),
      ]);
      setAccounts(splitRevoked(rows).live.filter(row => ['meta', 'facebook', 'instagram'].includes(row.platform)));
      setConnection(legacy);
    } catch {
      setAccounts(null);
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void refresh(); }, []);

  const status = connectionStatus(accounts ?? []);
  const statusText = status === 'connected' ? s.text('متصل', 'Connected') : status === 'needs_reconnect' ? s.text('يحتاج إعادة ربط', 'Needs reconnect') : s.text('غير متصل', 'Not connected');
  const legacyUsed = Boolean(connection?.connected && accounts && !accounts.some(account => account.account_kind === 'ad_account'));
  const reasons: Record<string, [string, string]> = {
    not_configured: ['بيانات الربط لم تضف إلى هذا الإصدار بعد.', 'Connection credentials have not been added to this deployment.'],
    binding_mismatch: ['بيانات الربط لا تطابق الحسابات المعتمدة.', 'Connection settings do not match the approved accounts.'],
    verification_failed: ['تعذر التحقق من الصلاحيات لدى Meta. أعد المحاولة أو راجع إعدادات الحساب.', 'Meta access could not be verified. Retry or review account permissions.'],
    instagram_missing: ['حساب إنستغرام يحتاج ربطاً بحساب الإعلانات.', 'The Instagram identity needs to be connected to the ad account.'],
    account_unavailable: ['حساب الإعلانات غير متاح للتشغيل لدى Meta.', 'The ad account is not available for use at Meta.'],
    managed_unavailable: ['الحساب المسجل يحتاج إعادة ربط قبل استخدامه للإعلانات.', 'The managed account needs reconnecting before it can be used for ads.'],
    choice_required: ['اختر حساب الإعلانات وصفحة فيسبوك وحساب إنستغرام لحملاتك من صفحة الحسابات المتصلة.', 'Choose the ad account, Facebook Page and Instagram account for your campaigns on the connections page.'],
  };
  const reason = connection?.reason ? reasons[connection.reason] : null;
  return <section className="app-card" aria-label={s.text('حالة حسابات Meta', 'Meta account status')}>
    <div className="app-card-top"><strong>Meta</strong><Status tone={busy || error ? 'neutral' : status === 'connected' || legacyUsed ? 'success' : 'attention'}>
      {busy ? s.text('جارٍ التحقق', 'Checking') : error ? s.text('تعذر التحقق', 'Could not check') : statusText}
    </Status></div>
    <p>{s.text('حالة صفحات فيسبوك وحسابات إنستغرام والحسابات الإعلانية المسجلة لدى الشركة.', 'Status of the company’s registered Facebook Pages, Instagram accounts, and ad accounts.')}</p>
    {busy && <p role="status">{s.text('جارٍ تحميل الحسابات المسجلة…', 'Loading registered accounts…')}</p>}
    {error && <p role="alert">{s.text('تعذر تحميل حالة الحسابات المسجلة. أعد المحاولة.', 'Registered account status could not be loaded. Try again.')}</p>}
    {accounts && !busy && !accounts.length && <p className="app-sidebar-note">{canOpenConnections
      ? s.text('لا توجد حسابات Meta مسجلة بعد. افتح شاشة الحسابات المتصلة لبدء الربط.', 'No Meta accounts are registered yet. Open Connections to start linking an account.')
      : s.text('لا توجد حسابات Meta مسجلة بعد. يربطها من يملك صلاحية إدارة الحسابات المتصلة.', 'No Meta accounts are registered yet. Someone with permission to manage connected accounts can link one.')}</p>}
    {accounts && accounts.length > 0 && <ul className="app-stack" aria-label={s.text('حسابات Meta المسجلة', 'Registered Meta accounts')}>
      {accounts.map(account => <li key={account.id}>
        <strong><bdi>{account.display_name}</bdi></strong>
        <span> · {s.text(ACCOUNT_KIND_LABELS[account.account_kind][0], ACCOUNT_KIND_LABELS[account.account_kind][1])} · {account.health === 'connected' ? s.text('متصل', 'Connected') : account.health === 'needs_reconnect' ? s.text('يحتاج إعادة ربط', 'Needs reconnect') : s.text('غير متصل', 'Not connected')}</span>
        {account.health_detail && <p className="app-sidebar-note"><bdi>{account.health_detail}</bdi></p>}
      </li>)}
    </ul>}
    {legacyUsed && <div className="app-notice"><strong>{s.text('حساب الشركة الخاص', 'Company-owned account')}</strong><p>{s.text('يستخدم هذا الإصدار حساب Meta المرتبط بإعدادات الشركة للإعلانات إلى جانب الحسابات المسجلة.', 'This deployment uses the company-configured Meta account for advertising alongside registered accounts.')}</p></div>}
    {legacyError && <p className="app-sidebar-note" role="status">{s.text('تعذر فحص وضع حساب الشركة الخاص.', 'The company-owned account fallback could not be checked.')}</p>}
    {reason && <p role="status">{s.text(...reason)}</p>}
    <div className="app-notice">{connection?.spending ? s.text('يمكن تشغيل الإعلانات وتغيير الميزانيات من شاشة الإعلانات المدفوعة لمن يملك الصلاحية. فحص الربط لا ينشئ حملة.', 'Ads can be turned on and budgets changed from the Paid ads screen by people who hold those permissions. This connection check does not create a campaign.') : s.text('يمكن إنشاء حملة متوقفة من صفحة الحملة. تشغيل الإعلانات والإنفاق غير مفعّلين. فحص الربط لا ينشئ حملة.', 'Create a paused campaign from its campaign page. Ad activation and spending remain disabled. This connection check does not create a campaign.')}</div>
    {connection?.checkedAt && <p className="app-sidebar-note">{s.text('آخر تحقق', 'Last checked')}: {new Date(connection.checkedAt).toLocaleString(s.ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-US')}</p>}
    <div className="flex flex-wrap gap-3">
      {canOpenConnections && <Link className="app-btn" to={s.href('/m/connections')}>{s.text('إدارة الحسابات المتصلة', 'Manage connected accounts')}</Link>}
      <button className="app-btn" disabled={busy} onClick={() => void refresh()}>{s.text('تحديث حالة الحسابات', 'Refresh account status')}</button>
    </div>
  </section>;
}
