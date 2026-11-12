import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import type { ActivitySection } from '../../lib/profileNavigation';
import type { ClientView, ClientViewCtx } from '../../lib/clientView';
import TimelineTab from './TimelineTab';
import AiTimelineTab from './AiTimelineTab';
import WhatsAppHistoryPanel from '@/pages/Records/components/WhatsAppHistoryPanel';
import CallHistoryPanel from '@/pages/Records/components/CallHistoryPanel';
import ClientAcquisitionPanel from '@/pages/Records/components/ClientAcquisitionPanel';
import { serviceOn } from '@/lib/services';
import './clientTabs.css';

/** The client's activity, one channel at a time: up to four choices, so they are buttons, all visible (P4.1). */
export default function ActivityTab({ view, ctx, modelId, phones, isAr, initialSection }: {
  view: ClientView; ctx: ClientViewCtx; modelId: string; phones: string[]; isAr: boolean; initialSection?: string;
}) {
  const channels: { key: ActivitySection; ar: string; en: string }[] = [
    { key: 'timeline', ar: 'آخر الأنشطة', en: 'Recent activity' },
    { key: 'whatsapp', ar: 'واتساب', en: 'WhatsApp' },
    { key: 'calls', ar: 'المكالمات', en: 'Calls' },
    ...(serviceOn('/api/chat-ai-activity') ? [{ key: 'ai' as const, ar: 'سجل المساعد', en: 'Assistant history' }] : []),
  ];
  const [section, setSection] = useState<ActivitySection>(() => channels.some(c => c.key === initialSection) ? initialSection as ActivitySection : 'timeline');
  const [sourceOpen, setSourceOpen] = useState(false);
  return (
    <div className="client-tab" data-client-tab="activity">
      <ChoiceButtons
        label={isAr ? 'نوع النشاط' : 'Activity channel'}
        options={channels.map((c) => ({ value: c.key, label: isAr ? c.ar : c.en }))}
        value={section}
        onChange={(value) => setSection(value as ActivitySection)}
      />
      {section === 'timeline' && (
        <>
          <TimelineTab view={view} ctx={ctx} isAr={isAr} />
          <details className="client-tab__card client-tab__disclosure" onToggle={e => setSourceOpen(e.currentTarget.open)}>
            <summary><ChevronDown className="client-tab__chevron" aria-hidden="true" />{isAr ? 'مصدر العميل' : 'Lead source'}</summary>
            {sourceOpen && <div data-foreign-part className="client-tab__foreign"><ClientAcquisitionPanel modelId={modelId} recordId={view.id} variant="cockpit" /></div>}
          </details>
        </>
      )}
      {section === 'whatsapp' && <div data-foreign-part className="client-tab__foreign"><WhatsAppHistoryPanel clientId={view.id} chrome="card" /></div>}
      {section === 'calls' && <div data-foreign-part className="client-tab__foreign"><CallHistoryPanel phones={phones} chrome="card" /></div>}
      {section === 'ai' && <AiTimelineTab clientId={view.id} isAr={isAr} />}
    </div>
  );
}
