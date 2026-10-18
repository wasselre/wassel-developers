/**
 * The WhatsApp follow-up popup from My Work (owner, 2026-10-18).
 *
 * One number per conversation, kept separate:
 *  - the client replied on the unified number (ManyChat) → answer there: the
 *    «الرقم الموحد» tab shows that conversation and opens it in ManyChat;
 *  - anything we start (a check-in after a call, an introduction, a sequence
 *    message, a second attempt, a missed call) → «رقمك» tab: the rep's sales
 *    line, with the message box (a new conversation when there is none yet).
 * The tab to answer on is chosen and marked; the other stays readable. The
 * context column (FollowupContextPanel) shows why, the step before and the
 * client's timeline before anything is written. «سجّل النتيجة» records the
 * result on either number; a message sent on either also marks the task sent
 * (migration 20261018140000).
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { X, ClipboardCheck, MessageCircle, Smartphone } from 'lucide-react';
import type { AppRecord } from '@/types';
import { useAppStore } from '@/stores/appStore';
import FollowupContextPanel from './FollowupContextPanel';
import { ClientManyChatThread } from '@/pages/Clients/components/ClientManyChatModal';
import { recordToPickedClient, resolveClientSlugs } from '@/pages/Chats/components/ClientPicker';
import { answerLine, followupReason, type AnswerLine } from '@/lib/salesProcess/followupReason';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';

const ChatDetail = lazy(() => import('@/pages/Chats/components/ChatDetail'));
const StartChatModal = lazy(() => import('@/pages/Chats/components/StartChatModal'));
const CompleteWhatsAppFollowupModal = lazy(() => import('@/pages/Chats/components/CompleteWhatsAppFollowupModal'));

type Line = AnswerLine;
const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');


export default function TaskChatModal({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const salesProcess = useLiveSalesProcess();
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
  const salesChat = useMemo(() => (chatsModel ? (records[chatsModel.id] ?? []) : [])
    .filter((r) => idOf(r.data.client_link) === clientId && r.data.kind !== 'group')
    .sort((a, b) => String(b.data.last_message_at ?? '').localeCompare(String(a.data.last_message_at ?? '')))[0] ?? null,
  [chatsModel, records, clientId]);
  const [startedChat, setStartedChat] = useState<string | null>(null);
  const chatId = startedChat ?? salesChat?.id ?? null;
  const answer = answerLine(d, (salesChat?.data ?? null) as Record<string, unknown> | null);
  const [line, setLine] = useState<Line>(answer);
  const [composing, setComposing] = useState(false);
  const [recording, setRecording] = useState(false);
  // The result is recorded (here or in the chat): the task is done, close.
  const done = ['completed', 'cancelled', 'skipped'].includes(String(d.followup_status ?? 'open'));
  useEffect(() => { if (done && !recording) onClose(); }, [done, recording, onClose]);

  if (!task || !followupModel) return null;
  const reason = followupReason(d, salesProcess.sequences, me);
  const hint = answer === 'official'
    ? (isAr ? 'العميل ردّ على الرقم الموحد — ردّ عليه هناك (تبويب «الرقم الموحد»).' : 'The client replied on the unified number — answer there (the «Unified number» tab).')
    : (isAr ? 'نحن من يبدأ هذه الرسالة — أرسلها من رقمك (تبويب «رقمك»).' : 'We start this message — send it from your number (the «Your number» tab).');
  const picked = client && clientsModel ? recordToPickedClient(client, resolveClientSlugs(clientsModel), isAr) : null;

  const tab = (key: Line, label: string, Icon: typeof MessageCircle) => (
    <button type="button" role="tab" aria-selected={line === key} onClick={() => setLine(key)}
      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${line === key ? 'bg-white text-copper shadow-xs' : 'text-charcoal/60 hover:text-charcoal'}`}>
      <Icon size={15} />{label}
      {answer === key && <span className="rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold text-white">{isAr ? 'ردّ هنا' : 'Answer here'}</span>}
    </button>
  );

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
            <FollowupContextPanel task={task} clientId={clientId} clientName={clientName} isAr={isAr} lineHint={hint} />
          </aside>
          <section className="flex min-h-0 flex-col bg-white">
            <div role="tablist" aria-label={isAr ? 'الرقم' : 'Number'} className="m-2 flex shrink-0 gap-1 rounded-xl bg-cream/70 p-1">
              {tab('sales', isAr ? 'رقمك (المبيعات)' : 'Your number (sales)', Smartphone)}
              {tab('official', isAr ? 'الرقم الموحد (ManyChat)' : 'Unified number (ManyChat)', MessageCircle)}
            </div>
            <div className="min-h-0 flex-1">
              {line === 'official' ? (
                <ClientManyChatThread clientId={clientId} clientName={clientName} isAr={isAr} />
              ) : chatId ? (
                <Suspense fallback={null}><ChatDetail recordId={chatId} /></Suspense>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <MessageCircle size={34} className="text-charcoal/30" />
                  <p className="text-sm text-charcoal/60">{isAr ? 'لا توجد محادثة مع هذا العميل على رقمك بعد.' : 'No conversation with this client on your number yet.'}</p>
                  <button type="button" onClick={() => setComposing(true)} className="inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
                    <MessageCircle size={16} />{isAr ? 'اكتب أول رسالة من رقمك' : 'Write the first message from your number'}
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
            onSent={(id) => { setComposing(false); setStartedChat(id); setLine('sales'); }} />
        )}
        {recording && (
          <CompleteWhatsAppFollowupModal followup={task} followupModel={followupModel} chatRecordId={line === 'sales' ? chatId : null}
            clientId={clientId || null} clientStage={(cd.client_stage as string) ?? null} clientStatus={(cd.client_status as string) ?? null} phone={phone}
            resolveChatOnComplete={false} onResolveChat={() => undefined} onOpenChat={() => setRecording(false)}
            onClose={() => { setRecording(false); }} />
        )}
      </Suspense>
    </div>
  );
}
