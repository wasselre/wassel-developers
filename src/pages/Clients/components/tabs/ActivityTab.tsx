import { useState } from 'react';
import type { ActivitySection } from '../../lib/profileNavigation';
import type { ClientView, ClientViewCtx } from '../../lib/clientView';
import TimelineTab from './TimelineTab';
import AiTimelineTab from './AiTimelineTab';
import WhatsAppHistoryPanel from '@/pages/Records/components/WhatsAppHistoryPanel';
import CallHistoryPanel from '@/pages/Records/components/CallHistoryPanel';
import ClientAcquisitionPanel from '@/pages/Records/components/ClientAcquisitionPanel';
import { serviceOn } from '@/lib/services';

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
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2" role="group" aria-label={isAr ? 'نوع النشاط' : 'Activity channel'}>
      {channels.map(c => <button key={c.key} type="button" aria-pressed={section === c.key} onClick={() => setSection(c.key)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${section === c.key ? 'bg-chocolate text-white' : 'bg-white text-charcoal/60 hover:bg-cream'}`}>{isAr ? c.ar : c.en}</button>)}
    </div>
    {section === 'timeline' && <><TimelineTab view={view} ctx={ctx} isAr={isAr} /><details className="card p-4" onToggle={e => setSourceOpen(e.currentTarget.open)}><summary className="cursor-pointer text-sm font-semibold text-chocolate">{isAr ? 'مصدر العميل' : 'Lead source'}</summary>{sourceOpen && <div className="mt-3"><ClientAcquisitionPanel modelId={modelId} recordId={view.id} variant="cockpit" /></div>}</details></>}
    {section === 'whatsapp' && <WhatsAppHistoryPanel clientId={view.id} chrome="card" />}
    {section === 'calls' && <CallHistoryPanel phones={phones} chrome="card" />}
    {section === 'ai' && <AiTimelineTab clientId={view.id} isAr={isAr} />}
  </div>;
}
