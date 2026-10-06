/**
 * «واتساب» — the WhatsApp admin hub (architecture cleanup D30, 2026-09-29):
 * the connected numbers and the AI agent's reply policy, as two tabs of one
 * page. Who can SEE which chats is an access question, so it lives in
 * Team & Access → Access levels.
 */
import { MessageCircle, Phone, Bot } from 'lucide-react';
import SettingsTabsShell from './components/SettingsTabsShell';
import WhatsAppNumbersPage from './WhatsAppNumbersPage';
import WhatsAppSetupPanel from './components/WhatsAppSetupPanel';
import { whatsappStructure } from '@/lib/whatsappSetup/config';

export default function WhatsAppSettingsPage() {
  return (
    <SettingsTabsShell
      titleAr="واتساب"
      titleEn="WhatsApp"
      descAr="تجهيز خطوط الشركة وربطها لاحقاً. صلاحيات المحادثات تُضبط في «الفريق والصلاحيات»."
      descEn="Prepare company lines and pair them later. Conversation access is set in Team & Access."
      icon={MessageCircle}
      color="#5b3d83"
      tabs={[
        { id: 'numbers', ar: 'الاتصال والأرقام', en: 'Connection & numbers', icon: Phone, render: () => <><WhatsAppSetupPanel />{whatsappStructure.pairingEnabled && <WhatsAppNumbersPage />}</> },
        { id: 'ai', ar: 'المساعد الذكي — لاحقاً', en: 'AI agent — later', icon: Bot, render: () => <p className="card p-5">المساعد الآلي غير مفعّل. Automated WhatsApp replies are not enabled.</p> },
      ]}
    />
  );
}
