/**
 * The WhatsApp panels and who may open each: the company lines (with who is told when one drops), templates and tags,
 * broadcasts, flows and the assistant. They were the five tabs of Settings → WhatsApp (architecture cleanup D30,
 * regrouped 17 Nov 2026); since 15 Dec 2026 (owner) they are sections of the WhatsApp workspace
 * (src/pages/WhatsApp/WhatsAppWorkspace.tsx), and /settings/whatsapp opens the matching section there. The tab list
 * below stays for the panel previews (src/dev/*Preview.tsx) and their rendered checks.
 */
import { lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import type { SettingsTab, SettingsTabAliases } from './components/SettingsTabsShell';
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
import { useModules } from '@/lib/modules/useModules';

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
  viewUsage: boolean; official: boolean; /** Edits the business profile customers see on an official number. */ profile?: boolean; templates: boolean; tags: boolean; flows: boolean; broadcasts: boolean;
  /** Whether /api/whatsapp/line-order is served. */
  lineOrderService: boolean;
  /** Whether the company has the staff-number product (module whatsapp_line); absent means yes. */
  lineModule?: boolean;
  /** Whether the company has official numbers (module whatsapp_official); absent means yes. */
  officialModule?: boolean;
}

/** `add-line` orders a Wassel line; `add-official` connects an official one. */
export type WhatsAppPanel = 'numbers' | 'add-line' | 'add-official' | 'official-readiness' | 'official' | 'alerts' | 'templates' | 'tags' | 'broadcasts' | 'flows' | 'ai';

/** The two pages of «الخطوط» and their parts, each with its own permission and its product's module. */
export function whatsappLinesParts(can: WhatsAppAccess, panel: (id: WhatsAppPanel, addLineShown?: boolean) => ReactNode) {
  const line = can.lineModule !== false, officialOn = can.officialModule !== false;
  const wasselOrder = line && can.lineOrderService && (can.orderLines || can.cancelLines || can.viewUsage);
  // «الخطوط» is two pages behind one switch (Saad, 12 Dec 2026): the Wassel line and the official line. Each part keeps
  // the permission its section had; ordering a Wassel line and connecting an official one were the two halves of «إضافة خط».
  const wassel = {
    lines: { id: 'numbers', allowed: line && (can.connect || can.assignLines), render: () => panel('numbers') },
    order: { id: 'add-line', allowed: wasselOrder, render: () => panel('add-line') },
    alerts: { id: 'alerts', allowed: line && can.alerts, render: () => panel('alerts') },
  };
  const official = {
    lines: { id: 'official', allowed: officialOn && (can.connect || can.official || can.profile === true), render: () => panel('official', can.official) },
    add: { id: 'add-official', allowed: officialOn && can.official, render: () => panel('add-official') },
    // The sign-up readiness card is off this page (Saad, 12 Dec 2026: keep it simple); its check stays for Wassel's own use.
    readiness: { id: 'official-readiness', allowed: false, render: () => panel('official-readiness') },
  };
  return { wassel, official };
}

/** The old page's tabs and sections; the previews pass stand-in panels to the same list. */
export function whatsappTabs(can: WhatsAppAccess, panel: (id: WhatsAppPanel, addLineShown?: boolean) => ReactNode): SettingsTab[] {
  const { wassel, official } = whatsappLinesParts(can, panel);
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

export function realPanel(id: WhatsAppPanel, addLineShown = false): ReactNode {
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

/**
 * What this person may open, each flag its own WhatsApp workspace key (migration 20261218400000); connecting and
 * pairing lines stays Technical `connections.manage`. The products' modules decide which parts exist at all.
 */
export function useWhatsAppAccess(): WhatsAppAccess {
  // Every hook runs on every render (no short-circuit between them).
  const flowsView = useHas('whatsapp', 'whatsapp.automations.view');
  const flowsManage = useHas('whatsapp', 'whatsapp.automations.manage');
  const broadcastsView = useHas('whatsapp', 'whatsapp.broadcasts.view');
  const broadcastsSend = useHas('whatsapp', 'whatsapp.broadcasts.send');
  const { on } = useModules();
  return {
    connect: useHas('technical', 'connections.manage'),
    assignLines: useHas('whatsapp', 'whatsapp.lines.assign'),
    profile: useHas('whatsapp', 'whatsapp.lines.profile'),
    alerts: useHas('whatsapp', 'whatsapp.alerts.recipients'),
    assistant: useHas('whatsapp', 'whatsapp.assistant.view'),
    orderLines: useHas('whatsapp', 'whatsapp.lines.order'),
    cancelLines: useHas('whatsapp', 'whatsapp.lines.cancel'),
    viewUsage: useHas('whatsapp', 'whatsapp.usage.view'),
    official: useHas('whatsapp', 'whatsapp.official.connect'),
    // Official lines on Meta's platform: their templates and the conversation tags (docs/whatsapp/official-platform.md).
    templates: useHas('whatsapp', 'whatsapp.templates.manage'),
    tags: useHas('whatsapp', 'whatsapp.tags.manage'),
    flows: flowsView || flowsManage,
    broadcasts: broadcastsView || broadcastsSend,
    lineOrderService: serviceOn('/api/whatsapp/line-order'),
    lineModule: on('whatsapp_line'),
    officialModule: on('whatsapp_official'),
  };
}
