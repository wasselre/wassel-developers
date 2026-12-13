/**
 * The WhatsApp follow-up popup from My Work (owner, 2026-10-18).
 *
 * The client's sales-line conversation, with the message box (a new
 * conversation when there is none yet). The context column
 * (FollowupContextPanel) shows why, the step before and the client's timeline
 * before anything is written. «سجّل النتيجة» records the result; a message
 * sent also marks the task sent (migration 20261018140000).
 */
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { X, ClipboardCheck, MessageCircle } from 'lucide-react';
import type { AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import FollowupContextPanel from './FollowupContextPanel';
import { latestClientChat } from '@/pages/Clients/lib/useClientWhatsApp';
import { recordToPickedClient, resolveClientSlugs } from '@/pages/Chats/components/ClientPicker';
import { followupReason } from '@/lib/salesProcess/followupReason';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';

const ChatAtLine = lazy(() => import('@/pages/Chats/components/ChatAtLine'));
const StartChatModal = lazy(() => import('@/pages/Chats/components/StartChatModal'));
const CompleteWhatsAppFollowupModal = lazy(() => import('@/pages/Chats/components/CompleteWhatsAppFollowupModal'));

const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');


export default function TaskChatModal({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const salesProcess = useLiveSalesProcess();
  const company = useCompanyProfile();
  const me = useAppStore((s) => s.users.find((u) => u.id === s.currentUserId)?.name_ar ?? null);
  const model = (name: string) => models.find((m) => m.name === name);
  const followupModel = model('followups');
  const clientsModel = model('clients');
  const task = followupModel ? (records[followupModel.id] ?? []).find((r) => r.id === taskId) ?? null : null;
  const d = (task?.data ?? {}) as Record<string, unknown>;
  const clientId = idOf(d.client_id);
  const client: AppRecord | null = clientsModel ? (records[clientsModel.id] ?? []).find((r) => r.id === clientId) ?? null : null;
  const cd = (client?.data ?? {}) as Record<string, unknown>;
  const clientName = (typeof cd.client_name === 'string' && cd.client_name) || (typeof d.client_name === 'string' && d.client_name) || null;
  const phone = (typeof cd.phone_number === 'string' && cd.phone_number) || (typeof d.client_phone === 'string' && d.client_phone) || null;

  // The client's latest sales-line conversation (not a group).
  const chatsModel = model('chats');
  const salesChat = useMemo(() => latestClientChat(chatsModel ? (records[chatsModel.id] ?? []) : [], clientId), [chatsModel, records, clientId]);
  const [startedChat, setStartedChat] = useState<{ id: string; line: string } | null>(null);
  const chatId = startedChat?.id ?? salesChat?.id ?? null;
  const [composing, setComposing] = useState(false);
  const [recording, setRecording] = useState(false);
  // The result is recorded (here or in the chat): the task is done, close.
  const done = ['completed', 'cancelled', 'skipped'].includes(String(d.followup_status ?? 'open'));
  useEffect(() => { if (done && !recording) onClose(); }, [done, recording, onClose]);

  if (!task || !followupModel) return null;
  const reason = followupReason(d, salesProcess.sequences, me, company);
  const picked = client && clientsModel ? recordToPickedClient(client, resolveClientSlugs(clientsModel), isAr) : null;

  return (
    <div role="dialog" aria-modal="true" aria-label={isAr ? 'متابعة واتساب' : 'WhatsApp follow-up'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/40 p-2 sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex h-[94dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-cream shadow-xl" dir={isAr ? 'rtl' : 'ltr'}>
        <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-sand/40 bg-white px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-chocolate">{clientName ?? (isAr ? 'عميل' : 'Client')} <span dir="ltr" className="text-sm font-normal text-terracotta">{phone}</span></h2>
            <p className="truncate text-xs text-charcoal/60">{reason ? (isAr ? reason.ar : reason.en) : (isAr ? 'متابعة واتساب' : 'WhatsApp follow-up')}</p>
          </div>
          <button type="button" onClick={() => setRecording(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-3 py-2 text-sm font-bold text-white hover:bg-terracotta">
            <ClipboardCheck size={15} />{isAr ? 'سجّل النتيجة' : 'Record the result'}
          </button>
          <button type="button" onClick={onClose} aria-label={isAr ? 'إغلاق' : 'Close'} className="rounded-lg p-1.5 text-charcoal/50 hover:bg-cream hover:text-charcoal"><X size={18} /></button>
        </header>

        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:grid-rows-1">
          {/* Context first: on a phone it sits above the conversation, scrollable */}
          <aside className="max-h-[38dvh] overflow-y-auto border-b border-sand/40 p-3 md:max-h-none md:border-b-0 md:border-e">
            <FollowupContextPanel task={task} clientId={clientId} clientName={clientName} isAr={isAr} />
          </aside>
          <section className="flex min-h-0 flex-col bg-white">
            <div className="min-h-0 flex-1">
              {chatId ? (
                <Suspense fallback={null}><ChatAtLine recordId={chatId} line={startedChat?.line} /></Suspense>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <MessageCircle size={34} className="text-charcoal/30" />
                  <p className="text-sm text-charcoal/60">{isAr ? 'لا توجد محادثة مع هذا العميل بعد.' : 'No conversation with this client yet.'}</p>
                  <button type="button" onClick={() => setComposing(true)} className="inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
                    <MessageCircle size={16} />{isAr ? 'اكتب أول رسالة' : 'Write the first message'}
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      <Suspense fallback={null}>
        {composing && (
          <StartChatModal onClose={() => setComposing(false)} initialClient={picked} initialPhone={phone ?? undefined} note={reason}
            onSent={(id, line) => { setComposing(false); setStartedChat({ id, line }); }} />
        )}
        {recording && (
          <CompleteWhatsAppFollowupModal followup={task} followupModel={followupModel} chatRecordId={chatId}
            clientId={clientId || null} clientStage={(cd.client_stage as string) ?? null} clientStatus={(cd.client_status as string) ?? null} phone={phone}
            resolveChatOnComplete={false} onResolveChat={() => undefined} onOpenChat={() => setRecording(false)}
            onClose={() => { setRecording(false); }} />
        )}
      </Suspense>
    </div>
  );
}
