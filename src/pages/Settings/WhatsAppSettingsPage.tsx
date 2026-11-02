/**
 * «واتساب» — the WhatsApp admin hub (architecture cleanup D30, 2026-09-29):
 * the company lines, who is told when one drops, and the AI agent's reply
 * policy, as tabs of one page. Who can SEE which chats is an access question,
 * so it lives in Team & Access → Access levels.
 */
import { MessageCircle, Phone, Bot, BellRing, BadgeCheck, FileText, Tags } from 'lucide-react';
import SettingsTabsShell from './components/SettingsTabsShell';
import WhatsAppAiPage from './WhatsAppAiPage';
import WhatsAppSetupPanel from './components/WhatsAppSetupPanel';
import WhatsAppLineAlertsPanel from './components/WhatsAppLineAlertsPanel';
import { useHas } from '@/lib/access/useAccess';
import OfficialLinesPanel from '@/pages/WhatsAppCloud/OfficialLinesPanel';
import TemplatesPanel from '@/pages/WhatsAppCloud/TemplatesPanel';
import TagsPanel from '@/pages/WhatsAppCloud/TagsPanel';

export default function WhatsAppSettingsPage() {
  // Holders of the connections permission manage the lines; assistant.view opens the assistant.
  const canConnect = useHas('technical', 'connections.manage');
  const canAssignLines = useHas('sales', 'lines.assign');
  const canAlerts = useHas('technical', 'connections.alerts.manage');
  const canAssistant = useHas('sales', 'assistant.view');
  // Official lines on Meta's platform: their templates and the conversation tags (docs/whatsapp/official-platform.md).
  const canTemplates = useHas('sales', 'templates.manage');
  const canTags = useHas('sales', 'tags.manage');
  return (
    <SettingsTabsShell
      titleAr="واتساب"
      titleEn="WhatsApp"
      descAr="تجهيز خطوط الشركة وربطها لاحقاً. صلاحيات المحادثات تُضبط في «الفريق والصلاحيات»."
      descEn="Prepare company lines and pair them later. Conversation access is set in Team & Access."
      icon={MessageCircle}
      color="#5b3d83"
      tabs={[
        { id: 'numbers', page: 'settings_whatsapp', allowed: canConnect || canAssignLines, ar: 'الاتصال والأرقام', en: 'Connection & numbers', icon: Phone, render: () => <WhatsAppSetupPanel /> },
        { id: 'official', page: 'settings_whatsapp', allowed: canConnect, ar: 'الخطوط الرسمية', en: 'Official lines', icon: BadgeCheck, render: () => <OfficialLinesPanel /> },
        { id: 'templates', page: 'settings_whatsapp', allowed: canTemplates, ar: 'قوالب الرسائل', en: 'Templates', icon: FileText, render: () => <TemplatesPanel /> },
        { id: 'tags', page: 'settings_whatsapp', allowed: canTags, ar: 'الوسوم', en: 'Tags', icon: Tags, render: () => <TagsPanel /> },
        { id: 'alerts', page: 'settings_whatsapp', allowed: canAlerts, ar: 'تنبيهات الخطوط', en: 'Line alerts', icon: BellRing, render: () => <WhatsAppLineAlertsPanel /> },
        { id: 'ai', page: 'settings_whatsapp', allowed: canAssistant, ar: 'مساعد واتساب', en: 'WhatsApp assistant', icon: Bot, render: () => <WhatsAppAiPage /> },
      ]}
    />
  );
}
