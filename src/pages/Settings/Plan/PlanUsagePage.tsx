import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { useCanAccessPage } from '@/hooks/usePermission';
import { PAGE_GRANTS } from '@/lib/access/pages';
import { planApi, type PlanApi } from './planApi';
import PlanBackLink from './PlanBackLink';
import { LoadingSkeleton, pageTitleClass, PlanEmpty, primaryLinkClass, usePlanLanguage } from './planShared';
import OverviewTab from './OverviewTab';
import SubscriptionsTab from './SubscriptionsTab';
import UsageTab from './UsageTab';
import StorageTab from './StorageTab';
import StatementsTab from './StatementsTab';
import SettingsTab from './SettingsTab';
import { PaymentReturn } from './TopUpDialog';

const optionalEditions = import.meta.glob('./WhatsInYourPlan.tsx') as Record<string, () => Promise<{ default: ComponentType }>>;
const editionsLoader = optionalEditions['./WhatsInYourPlan.tsx'];
const WhatsInYourPlan = editionsLoader ? lazy(editionsLoader) : null;
const editionsPage = 'settings_plan_contents';

type TabId = 'overview' | 'subscriptions' | 'usage' | 'storage' | 'statements' | 'settings' | 'contents';
type PlanTab = { id: TabId; label: string };

function useDesktopTabs(): boolean {
  const [desktop, setDesktop] = useState(() => typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? true : window.matchMedia('(min-width: 640px)').matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 640px)');
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return desktop;
}

export default function PlanUsagePage({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const desktopTabs = useDesktopTabs();
  const [params, setParams] = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const overview = useCanAccessPage('settings_plan_usage');
  const subscriptions = useCanAccessPage('settings_plan_subscriptions');
  const usage = useCanAccessPage('settings_plan_usage');
  const storage = useCanAccessPage('settings_plan_storage');
  const statements = useCanAccessPage('settings_plan_statements');
  const settings = useCanAccessPage('settings_plan_settings');
  const editions = useCanAccessPage(editionsPage);
  const allowed: Record<Exclude<TabId, 'contents'>, boolean> = { overview, subscriptions, usage, storage, statements, settings };
  const tabs: PlanTab[] = [
    ...(allowed.overview ? [{ id: 'overview' as const, label: t('Overview', 'نظرة عامة') }] : []),
    ...(allowed.subscriptions ? [{ id: 'subscriptions' as const, label: t('Subscriptions', 'الاشتراكات') }] : []),
    ...(allowed.usage ? [{ id: 'usage' as const, label: t('Usage', 'الاستخدام') }] : []),
    ...(allowed.storage ? [{ id: 'storage' as const, label: t('Storage', 'التخزين') }] : []),
    ...(allowed.statements ? [{ id: 'statements' as const, label: t('Statements', 'كشوف الحساب') }] : []),
    ...(WhatsInYourPlan && PAGE_GRANTS[editionsPage] && editions ? [{ id: 'contents' as const, label: t("What's in your plan", 'ما تشمله باقتك') }] : []),
    ...(allowed.settings ? [{ id: 'settings' as const, label: t('Settings', 'الإعدادات') }] : []),
  ];
  const requested = params.get('tab');
  const active = tabs.find((tab) => tab.id === requested)?.id ?? tabs[0]?.id ?? null;
  const activeTab = tabs.find((tab) => tab.id === active);
  const preferred: TabId[] = ['overview', 'statements', 'storage'];
  const mobileTabs = [...preferred.map((id) => tabs.find((tab) => tab.id === id)).filter((tab): tab is PlanTab => Boolean(tab)), ...tabs.filter((tab) => !preferred.includes(tab.id))].slice(0, 3);
  if (activeTab && !mobileTabs.some((tab) => tab.id === activeTab.id)) mobileTabs.splice(-1, 1, activeTab);
  const moreTabs = tabs.filter((tab) => !mobileTabs.some((mobile) => mobile.id === tab.id));
  const paymentParam = params.get('payment');
  const [paymentId, setPaymentId] = useState<string | null>(paymentParam);
  useEffect(() => { if (paymentParam) setPaymentId(paymentParam); }, [paymentParam]);
  const onPaid = useCallback(() => setRefreshKey((value) => value + 1), []);
  const clearPayment = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete('payment');
    setParams(next, { replace: true });
  }, [params, setParams]);
  const select = (id: TabId) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    setParams(next);
    setMoreOpen(false);
  };
  const tabButton = (tab: PlanTab, layout: 'mobile' | 'desktop') => <button key={`${layout}-${tab.id}`} id={`plan-${layout}-tab-${tab.id}`} type="button" role="tab" aria-selected={active === tab.id} aria-controls="plan-active-panel"
    onClick={() => select(tab.id)} className={layout === 'desktop'
      ? `min-h-11 border-b-2 px-3 py-2 text-base font-bold ${active === tab.id ? 'border-brand-copper text-brand-earth' : 'border-transparent text-brand-earth'}`
      : `min-h-11 min-w-0 rounded-xl px-2 py-2 text-base font-bold leading-6 wrap-break-word ${active === tab.id ? 'bg-brand-shade text-brand-cream' : 'bg-white text-brand-earth'}`}>{tab.label}</button>;

  return <div className="max-w-6xl p-4 pb-24 font-tajawal text-brand-shade sm:px-8 sm:py-6" dir={isAr ? 'rtl' : 'ltr'}>
    <PlanBackLink to="/settings">{t('Settings', 'الإعدادات')}</PlanBackLink>
    <header className="mb-6">
      <h1 className={pageTitleClass}>{t('Plan and usage', 'الباقة والاستخدام')}</h1>
      <p className="mt-2 text-lg leading-8 text-brand-earth">{t('Your balance, subscriptions, service use and monthly statements in one place.', 'رصيدك واشتراكاتك واستخدام الخدمات وكشوف الحساب الشهرية في مكان واحد.')}</p>
    </header>
    {paymentId && <PaymentReturn api={api} paymentId={paymentId} onClear={clearPayment} onPaid={onPaid} />}
    {!tabs.length ? <PlanEmpty action={<Link to="/settings" className={primaryLinkClass}>{t('Back to Settings', 'العودة إلى الإعدادات')}</Link>}>{t('You do not have access to any Plan and usage sections. Ask an admin to grant you access.', 'لا تملك صلاحية فتح أي قسم من الباقة والاستخدام. اطلب من مشرف منحك الوصول.')}</PlanEmpty> : <>
      <div role="tablist" aria-label={t('Plan and usage sections', 'أقسام الباقة والاستخدام')} className="mb-6 hidden flex-wrap border-b border-brand-earth/20 sm:flex">
        {tabs.map((tab) => tabButton(tab, 'desktop'))}
      </div>
      <div className="mb-6 flex gap-2 sm:hidden">
        <div role="tablist" aria-label={t('Plan and usage sections', 'أقسام الباقة والاستخدام')} className="grid min-w-0 flex-1 grid-cols-3 gap-1 rounded-xl border border-brand-earth/20 bg-white p-1">
          {mobileTabs.map((tab) => tabButton(tab, 'mobile'))}
        </div>
        {moreTabs.length > 0 && <button type="button" aria-label={t('More plan sections', 'المزيد من أقسام الباقة')} onClick={() => setMoreOpen(true)}
          className="flex min-h-11 w-16 shrink-0 flex-col items-center justify-center rounded-xl border border-brand-earth/20 bg-white px-1 py-2 text-sm font-bold text-brand-earth">
          <ChevronDown size={20} aria-hidden="true" className="text-brand-copper" />{t('More', 'المزيد')}
        </button>}
      </div>
      <div role="tabpanel" id="plan-active-panel" aria-labelledby={active ? `plan-${desktopTabs ? 'desktop' : 'mobile'}-tab-${active}` : undefined}>
        {active === 'overview' && <OverviewTab api={api} refreshKey={refreshKey} />}
        {active === 'subscriptions' && <SubscriptionsTab api={api} />}
        {active === 'usage' && <UsageTab api={api} />}
        {active === 'storage' && <StorageTab api={api} />}
        {active === 'statements' && <StatementsTab api={api} />}
        {active === 'settings' && <SettingsTab api={api} />}
        {active === 'contents' && WhatsInYourPlan && <Suspense fallback={<LoadingSkeleton label={t('Loading your plan…', 'جارٍ تحميل باقتك…')} />}><WhatsInYourPlan /></Suspense>}
      </div>
    </>}
    <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title={t('More plan sections', 'المزيد من أقسام الباقة')}>
      <div className="grid gap-2">{moreTabs.map((tab) => <button key={tab.id} type="button" onClick={() => select(tab.id)}
        className="min-h-11 rounded-xl border border-brand-earth/20 bg-white px-4 py-2 text-start text-base font-bold text-brand-earth">{tab.label}</button>)}</div>
    </Modal>
  </div>;
}
