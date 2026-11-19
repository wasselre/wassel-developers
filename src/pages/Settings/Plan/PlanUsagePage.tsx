import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { PAGE_GRANTS } from '@/lib/access/pages';
import { planApi, type PlanApi } from './planApi';
import PlanBackLink from './PlanBackLink';
import { LoadingSkeleton, PlanEmpty, primaryLinkClass, usePlanLanguage } from './planShared';
import OverviewTab from './OverviewTab';
import SubscriptionsTab from './SubscriptionsTab';
import UsageTab from './UsageTab';
import StorageTab from './StorageTab';
import StatementsTab from './StatementsTab';
import SettingsTab from './SettingsTab';
import { PaymentReturn } from './TopUpDialog';
import { Tabs } from '@/components/ui/standard/Tabs';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';

const optionalEditions = import.meta.glob('./WhatsInYourPlan.tsx') as Record<string, () => Promise<{ default: ComponentType }>>;
const editionsLoader = optionalEditions['./WhatsInYourPlan.tsx'];
const WhatsInYourPlan = editionsLoader ? lazy(editionsLoader) : null;
const editionsPage = 'settings_plan_contents';

type TabId = 'overview' | 'subscriptions' | 'usage' | 'storage' | 'statements' | 'settings' | 'contents';
type PlanTab = { id: TabId; label: string };

export default function PlanUsagePage({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const narrow = useNarrowScreen();
  const [params, setParams] = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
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
  const preferred: TabId[] = ['overview', 'statements', 'storage'];
  const shownTabs = narrow ? [...preferred.map((id) => tabs.find((tab) => tab.id === id)).filter((tab): tab is PlanTab => Boolean(tab)), ...tabs.filter((tab) => !preferred.includes(tab.id))] : tabs;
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
  };

  return <div className="max-w-6xl p-4 pb-24 font-tajawal text-brand-shade sm:px-8 sm:py-6" dir={isAr ? 'rtl' : 'ltr'}>
    <PlanBackLink to="/settings">{t('Settings', 'الإعدادات')}</PlanBackLink>
    <PageTop phone={narrow} title={t('Plan and usage', 'الباقة والاستخدام')}
      subtitle={t('Your balance, subscriptions, service use and monthly statements in one place.', 'رصيدك واشتراكاتك واستخدام الخدمات وكشوف الحساب الشهرية في مكان واحد.')} />
    {paymentId && <PaymentReturn api={api} paymentId={paymentId} onClear={clearPayment} onPaid={onPaid} />}
    {!tabs.length ? <PlanEmpty action={<Link to="/settings" className={primaryLinkClass}>{t('Back to Settings', 'العودة إلى الإعدادات')}</Link>}>{t('You do not have access to any Plan and usage sections. Ask an admin to grant you access.', 'لا تملك صلاحية فتح أي قسم من الباقة والاستخدام. اطلب من مشرف منحك الوصول.')}</PlanEmpty>
      : <Tabs label={t('Plan and usage sections', 'أقسام الباقة والاستخدام')} selectedKey={active ?? ''} onChange={(id) => select(id as TabId)}
        items={shownTabs.map((tab) => ({ key: tab.id, label: tab.label, content:
          tab.id === 'overview' ? <OverviewTab api={api} refreshKey={refreshKey} /> :
          tab.id === 'subscriptions' ? <SubscriptionsTab api={api} /> :
          tab.id === 'usage' ? <UsageTab api={api} /> :
          tab.id === 'storage' ? <StorageTab api={api} /> :
          tab.id === 'statements' ? <StatementsTab api={api} /> :
          tab.id === 'settings' ? <SettingsTab api={api} /> :
          tab.id === 'contents' && WhatsInYourPlan ? <Suspense fallback={<LoadingSkeleton label={t('Loading your plan…', 'جارٍ تحميل باقتك…')} />}><WhatsInYourPlan /></Suspense> : null,
        }))} />}
  </div>;
}
