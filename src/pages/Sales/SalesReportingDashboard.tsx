import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { BarChart3, ChevronDown, LayoutDashboard, MessageCircle, Phone } from 'lucide-react';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import SalesDashboard from './dashboard/SalesDashboard';
import WhatsAppReports from './whatsappReports/WhatsAppReports';
import SalesReports from './salesReports/SalesReports';
import DashboardTabs, { type Slots } from './dashboards/DashboardsSection';
import { OrganicSummary, PaidAdsSummary, RecentBroadcasts, WaitingSummary } from './dashboards/ReportBlocks';
import { AdsDaily, AdsOverview, AdsPerAd } from './dashboards/AdsBlocks';
import { KeyMarketing, KeySales, KeyService } from './dashboards/KeyBlocks';
import { HomeView } from '@/pages/Home/HomeOverview';
import './whatsappReports/reporting.css';

/**
 * The home page's dashboards (they moved from Sales → «لوحة المؤشرات» on 2026-10-20): tabs (لوحاتي، المبيعات، البث، التسويق،
 * خدمة العملاء). The app's existing reports are slots; a report the person may
 * not see is not given, so it does not appear. The Calls component keeps its
 * own data, permissions and controls.
 */
export default function SalesReportingDashboard() {
  const canMarketing = useCanAccessPage('marketing_management');
  const me = useAccessStore(s => s.me);
  const loadAccess = useAccessStore(s => s.load);
  useEffect(() => { void loadAccess(); }, [loadAccess]);
  const canBroadcasts = !!me?.workspaces.some(w => w.kind === 'sales' && w.can_configure);
  const slots = useMemo<Slots>(() => ({
    sales_results: () => <SalesReports/>,
    calls: () => <div className="sales-report-embedded-calls"><SalesDashboard/></div>,
    whatsapp: () => <WhatsAppReports/>,
    today: () => <HomeView bare/>,
    key_service: (period) => <KeyService period={period}/>,
    key_sales: (period) => <KeySales period={period}/>,
    key_marketing: (period) => <KeyMarketing period={period}/>,
    waiting: () => <WaitingSummary/>,
    ads_overview: (period, o) => <AdsOverview period={period} campaign={o?.campaign ?? null}/>,
    ads_per_ad: (period, o) => <AdsPerAd period={period} campaign={o?.campaign ?? null}/>,
    ads_daily: (period, o) => <AdsDaily period={period} campaign={o?.campaign ?? null}/>,
    ...(canBroadcasts ? { recent_broadcasts: () => <RecentBroadcasts/> } : {}),
    ...(canMarketing ? { paid_ads: (period) => <PaidAdsSummary period={period}/>, organic: () => <OrganicSummary/> } : {}),
  }), [canBroadcasts, canMarketing]);
  return <DashboardTabs slots={slots}/>;
}

type SectionKey='dashboards'|'calls'|'whatsapp'|'sales';

/** The earlier accordion (still used by the report previews). One section opens at a time. Keep visited panels mounted so date/chart
 * preferences survive toggling. Unvisited panels make no data requests. */
export function ReportingSections({isAr,calls,whatsapp,sales,dashboards}:{isAr:boolean;calls:ReactNode;whatsapp:ReactNode;sales?:ReactNode;dashboards?:ReactNode}) {
  const [open,setOpen]=useState<SectionKey|null>(null);
  const [visited,setVisited]=useState<Set<string>>(()=>new Set());
  const toggle=(key:SectionKey)=>{setVisited(v=>new Set([...v,key]));setOpen(v=>v===key?null:key);};
  const keys:SectionKey[]=[...(dashboards?['dashboards' as const]:[]),'calls','whatsapp',...(sales?['sales' as const]:[])];
  const meta:Record<SectionKey,{icon:typeof Phone;label:string;body:ReactNode}>={
    dashboards:{icon:LayoutDashboard,label:isAr?'لوحاتي':'My dashboards',body:dashboards},
    calls:{icon:Phone,label:isAr?'المكالمات':'Calls',body:calls},
    whatsapp:{icon:MessageCircle,label:isAr?'واتساب':'WhatsApp',body:whatsapp},
    sales:{icon:BarChart3,label:isAr?'المبيعات':'Sales',body:sales},
  };
  return <div className="space-y-4 py-6"><header className="mb-6"><h2 className="text-2xl font-bold text-chocolate">{isAr?'لوحة المبيعات وخدمة العملاء':'Sales & Customer Service Dashboard'}</h2></header>
    {keys.map(key=>{const {icon:Icon,label,body}=meta[key];return <section key={key} className="border border-sand/50 rounded-2xl bg-cream/30 overflow-hidden" aria-label={label}>
      <h3><button id={`report-${key}-toggle`} aria-expanded={open===key} aria-controls={`report-${key}-panel`} onClick={()=>toggle(key)} className="w-full flex gap-3 items-center text-start px-4 sm:px-6 py-5 hover:bg-sand/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-copper"><span className="rounded-xl bg-copper/10 text-copper p-3"><Icon size={22}/></span><span className="text-xl font-bold text-chocolate flex-1">{label}</span><ChevronDown size={21} className={`text-copper transition-transform ${open===key?'rotate-180':''}`}/></button></h3>
      <div id={`report-${key}-panel`} role="region" aria-labelledby={`report-${key}-toggle`} hidden={open!==key} className="p-3 sm:p-6 pt-0 sm:pt-0">{visited.has(key)&&body}</div>
    </section>;})}
  </div>;
}
