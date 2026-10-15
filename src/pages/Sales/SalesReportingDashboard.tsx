import { type ReactNode, useState } from 'react';
import { BarChart3, ChevronDown, LayoutDashboard, MessageCircle, Phone } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import SalesDashboard from './dashboard/SalesDashboard';
import WhatsAppReports from './whatsappReports/WhatsAppReports';
import SalesReports from './salesReports/SalesReports';
import DashboardsSection from './dashboards/DashboardsSection';
import './whatsappReports/reporting.css';

export default function SalesReportingDashboard() {
  const isAr=useAppStore(s=>s.language)==='ar';
  // Compose the existing Calls component in this owned wrapper; its data,
  // permissions, charts and controls continue to belong to the Calls session.
  return <ReportingSections isAr={isAr} calls={<div className="sales-report-embedded-calls"><SalesDashboard/></div>} whatsapp={<WhatsAppReports/>} sales={<SalesReports/>} dashboards={<DashboardsSection/>}/>;
}

type SectionKey='dashboards'|'calls'|'whatsapp'|'sales';

/** One section opens at a time. Keep visited panels mounted so date/chart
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
