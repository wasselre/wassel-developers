/**
 * «واتساب» — the WhatsApp admin hub (architecture cleanup D30, 2026-09-29; regrouped 17 Nov 2026):
 * the company lines (with who is told when one drops), templates and tags, broadcasts, flows and the
 * assistant, as five tabs of one page. Who can SEE which chats is an access question,
 * so it lives in Team & Access → Access levels.
 */
import { lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import SettingsTabsShell, { type SettingsTab, type SettingsTabAliases } from './components/SettingsTabsShell';
import WhatsAppAiPage from './WhatsAppAiPage';
import WhatsAppSetupPanel from './components/WhatsAppSetupPanel';
import WhatsAppAddLinePanel from './components/WhatsAppAddLinePanel';
import WhatsAppLineAlertsPanel from './components/WhatsAppLineAlertsPanel';
import WhatsAppLinesTab, { LinesViewSwitch, linesPagesShown } from './components/WhatsAppLinesTab';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import OfficialLinesPanel from '@/pages/WhatsAppCloud/OfficialLinesPanel';
import TemplatesPanel from '@/pages/WhatsAppCloud/TemplatesPanel';
import TagsPanel from '@/pages/WhatsAppCloud/TagsPanel';
import OfficialSignupButton from '@/pages/WhatsAppCloud/OfficialSignupButton';
import OfficialReadinessCard from '@/pages/WhatsAppCloud/OfficialReadinessCard';
import { useAppStore } from '@/stores/appStore';

const FlowsPage = lazy(() => import('@/pages/WhatsAppCloud/flows/FlowsPage'));
const BroadcastsPage = lazy(() => import('@/pages/WhatsAppCloud/BroadcastsPage'));

/**
 * Nine tabs became five (owner, 17 Nov 2026: fewer, simpler settings): the four about the lines are sections of
 * «الخطوط», templates and tags are sections of «القوالب والوسوم». Links made before keep working.
 */
export const WHATSAPP_TAB_ALIASES: SettingsTabAliases = {
  numbers: { tab: 'lines', section: 'numbers' },
  'add-line': { tab: 'lines', section: 'add-line' },
  official: { tab: 'lines', section: 'official' },
  alerts: { tab: 'lines', section: 'alerts' },
  templates: { tab: 'messages', section: 'templates' },
  tags: { tab: 'messages', section: 'tags' },
};

/** What this person may open on the page; each flag is its own permission key (see WhatsAppSettingsPage). */
export interface WhatsAppAccess {
  connect: boolean; assignLines: boolean; alerts: boolean; assistant: boolean; orderLines: boolean; cancelLines: boolean;
  viewUsage: boolean; official: boolean; templates: boolean; tags: boolean; flows: boolean; broadcasts: boolean;
  /** Whether /api/whatsapp/line-order is served. */
  lineOrderService: boolean;
}

/** `add-line` orders a Wassel line; `add-official` connects an official one. */
export type WhatsAppPanel = 'numbers' | 'add-line' | 'add-official' | 'official-readiness' | 'official' | 'alerts' | 'templates' | 'tags' | 'broadcasts' | 'flows' | 'ai';

/** The page's tabs and sections; the preview passes stand-in panels to the same list. */
export function whatsappTabs(can: WhatsAppAccess, panel: (id: WhatsAppPanel, addLineShown?: boolean) => ReactNode): SettingsTab[] {
  const wasselOrder = can.lineOrderService && (can.orderLines || can.cancelLines || can.viewUsage);
  // «الخطوط» is two pages behind one switch (Saad, 12 Dec 2026): the Wassel line and the official line. Each part keeps
  // the permission its section had; ordering a Wassel line and connecting an official one were the two halves of «إضافة خط».
  const wassel = {
    lines: { id: 'numbers', allowed: can.connect || can.assignLines, render: () => panel('numbers') },
    order: { id: 'add-line', allowed: wasselOrder, render: () => panel('add-line') },
    alerts: { id: 'alerts', allowed: can.alerts, render: () => panel('alerts') },
  };
  const official = {
    lines: { id: 'official', allowed: can.connect || can.official, render: () => panel('official', can.official) },
    add: { id: 'add-official', allowed: can.official, render: () => panel('add-official') },
    // The sign-up readiness card is off this page (Saad, 12 Dec 2026: keep it simple); its check stays for Wassel's own use.
    readiness: { id: 'official-readiness', allowed: false, render: () => panel('official-readiness') },
  };
  const linesAllowed = [...Object.values(wassel), ...Object.values(official)].some((p) => p.allowed);
  const linesViews = linesPagesShown(wassel, official);
  const tabs: SettingsTab[] = [
    { id: 'lines', page: 'settings_whatsapp', allowed: linesAllowed, ar: 'الخطوط', en: 'Lines',
      // The two pages' switch sits in the page header row, as on Property Management → Today (P13.S1.6).
      views: <LinesViewSwitch shown={linesViews} />,
      render: () => <WhatsAppLinesTab wassel={wassel} official={official} switchInHeader /> },
    { id: 'messages', page: 'settings_whatsapp', ar: 'القوالب والوسوم', en: 'Templates and tags', sections: [
      { id: 'templates', page: 'settings_whatsapp', allowed: can.templates, ar: 'قوالب الرسائل', en: 'Templates', render: () => panel('templates') },
      { id: 'tags', page: 'settings_whatsapp', allowed: can.tags, ar: 'الوسوم', en: 'Tags', render: () => panel('tags') },
    ] },
    { id: 'broadcasts', page: 'settings_whatsapp', allowed: can.broadcasts, ar: 'الرسائل الجماعية', en: 'Broadcasts', render: () => panel('broadcasts') },
    { id: 'flows', page: 'settings_whatsapp', allowed: can.flows, ar: 'المسارات الآلية', en: 'Flows', render: () => panel('flows') },
    { id: 'ai', page: 'settings_whatsapp', allowed: can.assistant, ar: 'مساعد واتساب', en: 'WhatsApp assistant', render: () => panel('ai') },
  ];
  return tabs;
}

export const WHATSAPP_TITLE = {
  ar: 'واتساب', en: 'WhatsApp',
  descAr: 'خطوط الشركة وقوالبها ورسائلها الجماعية ومساراتها ومساعدها. من يرى المحادثات يُضبط في «الفريق والصلاحيات».',
  descEn: 'The company lines, templates, broadcasts, flows and assistant. Who sees conversations is set in Team & access.',
};

/** The official sign-up readiness, in the page language. */
function OfficialReadiness() {
  const ar = useAppStore((s) => s.language === 'ar');
  return <OfficialReadinessCard ar={ar} />;
}

function realPanel(id: WhatsAppPanel, addLineShown = false): ReactNode {
  switch (id) {
    case 'numbers': return <WhatsAppSetupPanel />;
    case 'add-line': return <WhatsAppAddLinePanel kind="wassel" />;
    case 'add-official': return <WhatsAppAddLinePanel kind="official" officialSignup={<OfficialSignupButton />} />;
    // One way to start an official line: the card beside it holds the Facebook sign-up when this person may connect one.
    case 'official': return <OfficialLinesPanel signup={!addLineShown} readiness={false} />;
    case 'official-readiness': return <OfficialReadiness />;
    case 'alerts': return <WhatsAppLineAlertsPanel />;
    case 'templates': return <TemplatesPanel />;
    case 'tags': return <TagsPanel />;
    case 'broadcasts': return <Suspense fallback={null}><BroadcastsPage /></Suspense>;
    case 'flows': return <Suspense fallback={null}><FlowsPage /></Suspense>;
    case 'ai': return <WhatsAppAiPage />;
  }
}

export default function WhatsAppSettingsPage() {
  // Every hook runs on every render (no short-circuit between them).
  const flowsView = useHas('sales', 'automations.view');
  const flowsManage = useHas('sales', 'automations.manage');
  const broadcastsView = useHas('sales', 'broadcasts.view');
  const broadcastsSend = useHas('sales', 'broadcasts.send');
  // Connections, line orders, line alerts and the assistant each have their own key.
  const can: WhatsAppAccess = {
    connect: useHas('technical', 'connections.manage'),
    assignLines: useHas('sales', 'lines.assign'),
    alerts: useHas('technical', 'connections.alerts.manage'),
    assistant: useHas('sales', 'assistant.view'),
    orderLines: useHas('technical', 'whatsapp.lines.order'),
    cancelLines: useHas('technical', 'whatsapp.lines.cancel'),
    viewUsage: useHas('technical', 'whatsapp.usage.view'),
    official: useHas('technical', 'whatsapp.official.connect'),
    // Official lines on Meta's platform: their templates and the conversation tags (docs/whatsapp/official-platform.md).
    templates: useHas('sales', 'templates.manage'),
    tags: useHas('sales', 'tags.manage'),
    // Flows and broadcasts moved here from the Sales workspace (Sales V1 S0.3, owner 2026-11-15). Each keeps its own
    // view and manage keys.
    flows: flowsView || flowsManage,
    broadcasts: broadcastsView || broadcastsSend,
    lineOrderService: serviceOn('/api/whatsapp/line-order'),
  };
  return (
    <SettingsTabsShell titleAr={WHATSAPP_TITLE.ar} titleEn={WHATSAPP_TITLE.en} descAr={WHATSAPP_TITLE.descAr} descEn={WHATSAPP_TITLE.descEn}
      aliases={WHATSAPP_TAB_ALIASES} tabs={whatsappTabs(can, realPanel)} />
  );
}
