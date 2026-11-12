import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Link2, RefreshCw } from 'lucide-react';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { useHas } from '@/lib/access/useAccess';
import { socialConnectPlatformEnabled } from '@/lib/isolation/socialConnect';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { serviceOn } from '@/lib/services';
import { connectionStatus, type Connection } from '@/lib/socialConnections';
import { useAppStore } from '@/stores/appStore';
import { disconnectConnection, listConnections, startConnection } from './client';
import { ACCOUNT_KIND_LABELS, CONNECTION_CARDS, cardAccounts, cardStatus, type ConnectionCardDefinition } from './model';

const REDIRECT_MESSAGES: Record<string, [string, string]> = {
  access_denied: ['لم يكتمل الربط لأن الوصول رُفض. يمكنك المحاولة مرة أخرى.', 'The connection was not completed because access was declined. You can try again.'],
  invalid_state: ['انتهت صلاحية طلب الربط. ابدأ طلباً جديداً.', 'The connection request expired. Start a new request.'],
  replayed_nonce: ['طلب الربط استُخدم من قبل. ابدأ طلباً جديداً.', 'The connection request was already used. Start a new request.'],
  token_exchange_failed: ['تعذر تأكيد الربط مع المنصة. أعد المحاولة.', 'The platform could not confirm the connection. Try again.'],
  spec_gap: ['هذا الربط غير متاح بعد في العقد المعتمد للمنصة.', 'This connection is not available in the reviewed platform contract yet.'],
  connection_store_failed: ['تعذر حفظ الحسابات المكتشفة. أعد الربط وتحقق من الصلاحيات.', 'The discovered accounts could not be saved. Reconnect and review permissions.'],
};

function statusLabel(status: ReturnType<typeof connectionStatus>, ar: boolean): string {
  if (status === 'connected') return ar ? 'متصل' : 'Connected';
  if (status === 'needs_reconnect') return ar ? 'يحتاج إعادة ربط' : 'Needs reconnect';
  return ar ? 'غير متصل' : 'Not connected';
}

function ConnectionCard({
  card,
  rows,
  ar,
  canManage,
  busy,
  onConnect,
  onDisconnect,
}: {
  card: ConnectionCardDefinition;
  rows: Connection[];
  ar: boolean;
  canManage: boolean;
  busy: string | null;
  onConnect: (card: ConnectionCardDefinition) => void;
  onDisconnect: (connection: Connection) => void;
}) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const accounts = cardAccounts(card, rows);
  const enabled = socialConnectPlatformEnabled(card.key);
  const status = cardStatus(card, rows);
  const controls = canManage && serviceOn('/api/connect/start') && enabled;
  const label = enabled ? statusLabel(status, ar) : text('بانتظار موافقة المنصة', 'Waiting for platform approval');
  return <article className="rounded-2xl border border-sand/30 bg-white p-5" aria-labelledby={`connection-${card.key}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id={`connection-${card.key}`} className="text-xl font-bold text-chocolate">{text(card.labelAr, card.labelEn)}</h2>
        <p className="mt-1 text-sm text-charcoal">{text(`${accounts.length} حسابات`, `${accounts.length} accounts`)}</p>
      </div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${enabled && status === 'connected' ? 'bg-[#E2ECDF] text-[#2F5634]' : enabled && status === 'needs_reconnect' ? 'bg-[#F6DED8] text-[#8E2F22]' : 'bg-sand text-charcoal'}`}>{label}</span>
    </div>
    {accounts.length ? <ul className="mt-5 space-y-3" aria-label={text('الحسابات المرتبطة', 'Connected accounts')}>
      {accounts.map(account => <li key={account.id} className="rounded-xl bg-cream p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold text-charcoal"><bdi>{account.display_name}</bdi></p>
            <p className="mt-1 text-sm text-charcoal">{text(ACCOUNT_KIND_LABELS[account.account_kind][0], ACCOUNT_KIND_LABELS[account.account_kind][1])}</p>
          </div>
          <span className="text-sm font-bold text-charcoal">{statusLabel(connectionStatus([account]), ar)}</span>
        </div>
        {account.mode === 'client_owned' && <p className="mt-2 text-sm font-bold text-chocolate">{text('حساب الشركة الخاص', 'Company-owned account')}</p>}
        {account.health_detail && <p className="mt-2 text-sm leading-6 text-charcoal"><bdi>{account.health_detail}</bdi></p>}
        {controls && <Button type="button" variant="ghost" className="mt-2 min-h-11 px-3" disabled={Boolean(busy)} onClick={() => onDisconnect(account)}>
          {text('فصل الحساب', 'Disconnect')}
        </Button>}
      </li>)}
    </ul> : <p className="mt-5 rounded-xl bg-cream p-4 text-base text-charcoal">{enabled
      ? text('لا توجد حسابات مرتبطة بعد.', 'No accounts connected yet.')
      : text('يظهر الربط هنا بعد موافقة المنصة وتفعيلها.', 'Connection becomes available after platform approval and activation.')}</p>}
    {controls && status !== 'connected' && <Button type="button" className="mt-5 min-h-11" disabled={Boolean(busy)} onClick={() => onConnect(card)}>
      <Link2 size={18} aria-hidden="true" />
      {busy === `connect:${card.key}` ? text('جارٍ تجهيز الربط…', 'Preparing connection…') : status === 'needs_reconnect' ? text('إعادة الربط', 'Reconnect') : text('ربط الحساب', 'Connect')}
    </Button>}
  </article>;
}

export default function ConnectionsPage() {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const canManage = useHas('marketing', 'marketing.connections_manage');
  const canCheckLegacy = useHas('marketing', 'campaigns.view');
  const [rows, setRows] = useState<Connection[] | null>(null);
  const [legacy, setLegacy] = useState<MetaConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [legacyError, setLegacyError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [disconnecting, setDisconnecting] = useState<Connection | null>(null);
  const [searchParams] = useSearchParams();

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    setLegacyError(false);
    try {
      const [connections, fallback] = await Promise.all([
        listConnections(),
        canCheckLegacy && serviceOn('/api/meta') ? loadMetaConnection().catch(() => { setLegacyError(true); return null; }) : Promise.resolve(null),
      ]);
      setRows(connections);
      setLegacy(fallback);
    } catch {
      setRows(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [canCheckLegacy]);

  useEffect(() => { void load(); }, [load]);

  async function connect(card: ConnectionCardDefinition) {
    setBusy(`connect:${card.key}`);
    setActionError('');
    setNotice('');
    try {
      window.location.assign(await startConnection(card.key));
    } catch {
      setActionError(text('تعذر بدء الربط. لم يتغير أي حساب؛ أعد المحاولة.', 'The connection could not start. No account changed; try again.'));
      setBusy(null);
    }
  }

  async function confirmDisconnect() {
    if (!disconnecting) return;
    setBusy(`disconnect:${disconnecting.id}`);
    setActionError('');
    setNotice('');
    try {
      await disconnectConnection(disconnecting.id);
      setDisconnecting(null);
      setNotice(text('فُصل الحساب وحُذف رمز الوصول من مساحة الشركة.', 'The account was disconnected and its access token deleted from the company workspace.'));
      await load();
    } catch {
      setActionError(text('تعذر تأكيد فصل الحساب. أعد المحاولة قبل افتراض أنه فُصل.', 'Disconnect could not be confirmed. Try again before assuming the account was disconnected.'));
    } finally {
      setBusy(null);
    }
  }

  const connected = searchParams.get('connected');
  const redirectError = searchParams.get('error');
  const metaAccounts = rows ? cardAccounts(CONNECTION_CARDS[0]!, rows) : [];
  const legacyUsed = Boolean(legacy?.connected && !metaAccounts.some(account => account.account_kind === 'ad_account'));

  return <main className="mx-auto max-w-7xl space-y-6 bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-sm text-chocolate"><Link to="/m/campaigns">{text('التسويق', 'Marketing')}</Link> / {text('الحسابات المتصلة', 'Connections')}</p>
        <h1 className="mt-2 text-2xl md:text-3xl font-extrabold text-charcoal">{text('حسابات التواصل والإعلانات', 'Social and advertising accounts')}</h1>
        <p className="mt-2 max-w-3xl text-base leading-7 text-chocolate">{text('اربط حسابات شركتك وتحقق من حالتها. لا يظهر رمز الوصول هنا، ولا يبدأ الربط نشراً أو إنفاقاً.', 'Connect your company accounts and review their status. Access tokens never appear here, and connecting does not publish or spend.')}</p>
      </div>
      <Button type="button" variant="secondary" className="min-h-11" disabled={loading || Boolean(busy)} onClick={() => void load()}>
        <RefreshCw size={18} aria-hidden="true" />{text('تحديث الحالة', 'Refresh status')}
      </Button>
    </div>
    {connected && <p className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">{text('اكتمل الربط ورُصدت الحسابات المتاحة. راجع حالة كل حساب أدناه.', 'Connection completed and available accounts were discovered. Review each account below.')}</p>}
    {redirectError && <p className="rounded-xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">{text(...(REDIRECT_MESSAGES[redirectError] ?? ['لم يكتمل الربط. ابدأ طلباً جديداً وراجع صلاحيات المنصة.', 'The connection was not completed. Start a new request and review platform permissions.']))}</p>}
    {notice && <p className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634]" role="status">{notice}</p>}
    {actionError && <p className="rounded-xl bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert">{actionError}</p>}
    {legacyUsed && <section className="rounded-2xl border border-sand/30 bg-white p-4" aria-label={text('حساب الشركة الخاص', 'Company-owned account')}>
      <h2 className="font-bold text-chocolate">{text('حساب الشركة الخاص', 'Company-owned account')}</h2>
      <p className="mt-2 text-base text-charcoal">{text('يستخدم هذا الإصدار حساب Meta المرتبط بإعدادات الشركة للإعلانات. يبقى هذا الوضع مدعوماً إلى جانب الحسابات المسجلة.', 'This deployment uses the company-configured Meta account for advertising. This fallback remains supported alongside registered accounts.')}</p>
    </section>}
    {legacyError && <p className="text-sm text-chocolate" role="status">{text('تعذر فحص وضع حساب الشركة الخاص؛ حالة الحسابات المسجلة ظاهرة أدناه.', 'The company-owned account fallback could not be checked; registered account status is shown below.')}</p>}
    {loading && <section className="rounded-2xl border border-sand/30 bg-white p-6 text-base text-charcoal" role="status">{text('جارٍ تحميل الحسابات المتصلة…', 'Loading connected accounts…')}</section>}
    {error && !loading && <section className="rounded-2xl bg-[#F6DED8] p-5 text-[#8E2F22]" role="alert">
      <p>{text('تعذر تحميل الحسابات. لم تتغير بياناتك؛ أعد المحاولة.', 'Accounts could not be loaded. Your data is unchanged; try again.')}</p>
      <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={() => void load()}>{text('إعادة المحاولة', 'Try again')}</Button>
    </section>}
    {rows && !loading && <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
      {CONNECTION_CARDS.map(card => <ConnectionCard key={card.key} card={card} rows={rows} ar={ar} canManage={canManage} busy={busy} onConnect={card => void connect(card)} onDisconnect={setDisconnecting} />)}
    </div>}
    <ConfirmModal
      open={Boolean(disconnecting)}
      title={text('فصل هذا الحساب؟', 'Disconnect this account?')}
      message={text('سيُحذف رمز الوصول من مساحة الشركة ويتوقف استخدام الحساب في النشر والإعلانات. لن يُحذف الحساب لدى المنصة.', 'The access token will be deleted from the company workspace and this account will stop being used for publishing and ads. The platform account itself will not be deleted.')}
      confirmLabel={text('فصل الحساب', 'Disconnect account')}
      cancelLabel={text('إبقاء الحساب', 'Keep account')}
      busy={Boolean(busy)}
      onClose={() => setDisconnecting(null)}
      onConfirm={() => void confirmDisconnect()}
    />
  </main>;
}
