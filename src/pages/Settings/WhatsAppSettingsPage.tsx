/**
 * «واتساب» — the WhatsApp admin hub (architecture cleanup D30, 2026-09-29):
 * the company lines and the AI agent's reply policy, as two tabs of one
 * page. Who can SEE which chats is an access question, so it lives in
 * Team & Access → Access levels.
 */
import { MessageCircle, Phone, Bot } from 'lucide-react';
import SettingsTabsShell from './components/SettingsTabsShell';
import WhatsAppAiPage from './WhatsAppAiPage';
import WhatsAppSetupPanel from './components/WhatsAppSetupPanel';
import { useIsAdmin } from '@/hooks/usePermission';

export default function WhatsAppSettingsPage() {
  // Holders of the connections permission manage the lines; the assistant is the administrators'.
  const isAdmin = useIsAdmin();
  return (
    <SettingsTabsShell
      titleAr="واتساب"
      titleEn="WhatsApp"
      descAr="تجهيز خطوط الشركة وربطها لاحقاً. صلاحيات المحادثات تُضبط في «الفريق والصلاحيات»."
      descEn="Prepare company lines and pair them later. Conversation access is set in Team & Access."
      icon={MessageCircle}
      color="#5b3d83"
      tabs={[
        { id: 'numbers', ar: 'الاتصال والأرقام', en: 'Connection & numbers', icon: Phone, render: () => <WhatsAppSetupPanel /> },
        ...(isAdmin ? [{ id: 'ai', ar: 'مساعد المشاريع', en: 'Project assistant', icon: Bot, render: () => <WhatsAppAiPage /> }] : []),
      ]}
    />
  );
}
