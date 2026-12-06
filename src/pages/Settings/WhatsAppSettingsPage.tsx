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
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import OfficialLinesPanel from '@/pages/WhatsAppCloud/OfficialLinesPanel';
import TemplatesPanel from '@/pages/WhatsAppCloud/TemplatesPanel';
import TagsPanel from '@/pages/WhatsAppCloud/TagsPanel';
import OfficialConnect from '@/pages/WhatsAppCloud/OfficialConnect';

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

export type WhatsAppPanel = 'numbers' | 'add-line' | 'official' | 'alerts' | 'templates' | 'tags' | 'broadcasts' | 'flows' | 'ai';

/** The page's tabs and sections; the preview passes stand-in panels to the same list. */
export function whatsappTabs(can: WhatsAppAccess, panel: (id: WhatsAppPanel, addLineShown?: boolean) => ReactNode): SettingsTab[] {
  const addLine = can.official || (can.lineOrderService && (can.orderLines || can.cancelLines || can.viewUsage));
  const tabs: SettingsTab[] = [
    { id: 'lines', page: 'settings_whatsapp', ar: 'الخطوط', en: 'Lines', sections: [
      { id: 'numbers', page: 'settings_whatsapp', allowed: can.connect || can.assignLines, ar: 'خطوطك', en: 'Your lines', render: () => panel('numbers', addLine) },
      { id: 'add-line', page: 'settings_whatsapp_add_line', allowed: addLine, ar: 'ربط خط', en: 'Connect a line', render: () => panel('add-line') },
      { id: 'official', page: 'settings_whatsapp', allowed: can.connect || can.official, ar: 'الخطوط الرسمية', en: 'Official lines', render: () => panel('official', addLine) },
      { id: 'alerts', page: 'settings_whatsapp', allowed: can.alerts, ar: 'تنبيهات الخطوط', en: 'Line alerts', render: () => panel('alerts') },
    ] },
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
  descAr: 'أرقام واتساب لشركتك، وقوالب الرسائل، والرسائل الجماعية، والردود الآلية.',
  descEn: "Your company's WhatsApp numbers, message templates, broadcasts and automatic replies.",
};

function realPanel(id: WhatsAppPanel, addLineShown = false): ReactNode {
  switch (id) {
    // «ربط خط» is where a new line is connected; the lines list points to it when this person may open it.
    case 'numbers': return <WhatsAppSetupPanel connectSection={addLineShown ? 'add-line' : null} />;
    case 'add-line': return <WhatsAppAddLinePanel officialSignup={<OfficialConnect />} />;
    // One way to start an official line: «إضافة خط» holds the Facebook sign-up when it is shown.
    case 'official': return <OfficialLinesPanel signup={!addLineShown} />;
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
