/**
 * «واتساب» — the WhatsApp admin hub (architecture cleanup D30, 2026-09-29):
 * the company lines, who is told when one drops, and the AI agent's reply
 * policy, as tabs of one page. Who can SEE which chats is an access question,
 * so it lives in Team & Access → Access levels.
 */
import { lazy, Suspense } from 'react';
import { MessageCircle, Phone, Bot, BellRing, BadgeCheck, FileText, Tags, CirclePlus, Workflow, Megaphone } from 'lucide-react';
import SettingsTabsShell from './components/SettingsTabsShell';
import WhatsAppAiPage from './WhatsAppAiPage';
import WhatsAppSetupPanel from './components/WhatsAppSetupPanel';
import WhatsAppAddLinePanel from './components/WhatsAppAddLinePanel';
import WhatsAppLineAlertsPanel from './components/WhatsAppLineAlertsPanel';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import OfficialLinesPanel from '@/pages/WhatsAppCloud/OfficialLinesPanel';
import TemplatesPanel from '@/pages/WhatsAppCloud/TemplatesPanel';
import TagsPanel from '@/pages/WhatsAppCloud/TagsPanel';
import OfficialSignupButton from '@/pages/WhatsAppCloud/OfficialSignupButton';

const FlowsPage = lazy(() => import('@/pages/WhatsAppCloud/flows/FlowsPage'));
const BroadcastsPage = lazy(() => import('@/pages/WhatsAppCloud/BroadcastsPage'));

export default function WhatsAppSettingsPage() {
  // Connections, line orders, line alerts and the assistant each have their own key.
  const canConnect = useHas('technical', 'connections.manage');
  const canAssignLines = useHas('sales', 'lines.assign');
  const canAlerts = useHas('technical', 'connections.alerts.manage');
  const canAssistant = useHas('sales', 'assistant.view');
  const canOrderLines = useHas('technical', 'whatsapp.lines.order');
  const canCancelLines = useHas('technical', 'whatsapp.lines.cancel');
  const canViewUsage = useHas('technical', 'whatsapp.usage.view');
  const canOfficial = useHas('technical', 'whatsapp.official.connect');
  // Official lines on Meta's platform: their templates and the conversation tags (docs/whatsapp/official-platform.md).
  const canTemplates = useHas('sales', 'templates.manage');
  const canTags = useHas('sales', 'tags.manage');
  // Flows and broadcasts moved here from the Sales workspace (Sales V1 S0.3, owner 2026-11-15): the workspace keeps the
  // inbox, and managing WhatsApp lives in one place. Each keeps its own view and manage keys.
  const canFlowsView = useHas('sales', 'automations.view');
  const canFlowsManage = useHas('sales', 'automations.manage');
  const canBroadcastsView = useHas('sales', 'broadcasts.view');
  const canBroadcastsSend = useHas('sales', 'broadcasts.send');
  const canFlows = canFlowsView || canFlowsManage;
  const canBroadcasts = canBroadcastsView || canBroadcastsSend;
  return (
    <SettingsTabsShell
      titleAr="واتساب"
      titleEn="WhatsApp"
      descAr="خطوط الشركة وقوالبها ووسومها ورسائلها الجماعية ومساراتها. صلاحيات المحادثات تُضبط في «الفريق والصلاحيات»."
      descEn="The company lines, templates, tags, broadcasts and flows. Conversation access is set in Team & Access."
      icon={MessageCircle}
      color="#6B4226"
      tabs={[
        { id: 'numbers', page: 'settings_whatsapp', allowed: canConnect || canAssignLines, ar: 'الاتصال والأرقام', en: 'Connection & numbers', icon: Phone, render: () => <WhatsAppSetupPanel /> },
        { id: 'add-line', page: 'settings_whatsapp_add_line', allowed: canOfficial || (serviceOn('/api/whatsapp/line-order') && (canOrderLines || canCancelLines || canViewUsage)), ar: 'إضافة خط', en: 'Add a line', icon: CirclePlus, render: () => <WhatsAppAddLinePanel officialSignup={<OfficialSignupButton />} /> },
        { id: 'official', page: 'settings_whatsapp', allowed: canConnect || canOfficial, ar: 'الخطوط الرسمية', en: 'Official lines', icon: BadgeCheck, render: () => <OfficialLinesPanel /> },
        { id: 'templates', page: 'settings_whatsapp', allowed: canTemplates, ar: 'قوالب الرسائل', en: 'Templates', icon: FileText, render: () => <TemplatesPanel /> },
        { id: 'tags', page: 'settings_whatsapp', allowed: canTags, ar: 'الوسوم', en: 'Tags', icon: Tags, render: () => <TagsPanel /> },
        { id: 'broadcasts', page: 'settings_whatsapp', allowed: canBroadcasts, ar: 'الرسائل الجماعية', en: 'Broadcasts', icon: Megaphone, render: () => <Suspense fallback={null}><BroadcastsPage /></Suspense> },
        { id: 'flows', page: 'settings_whatsapp', allowed: canFlows, ar: 'المسارات الآلية', en: 'Flows', icon: Workflow, render: () => <Suspense fallback={null}><FlowsPage /></Suspense> },
        { id: 'alerts', page: 'settings_whatsapp', allowed: canAlerts, ar: 'تنبيهات الخطوط', en: 'Line alerts', icon: BellRing, render: () => <WhatsAppLineAlertsPanel /> },
        { id: 'ai', page: 'settings_whatsapp', allowed: canAssistant, ar: 'مساعد واتساب', en: 'WhatsApp assistant', icon: Bot, render: () => <WhatsAppAiPage /> },
      ]}
    />
  );
}
