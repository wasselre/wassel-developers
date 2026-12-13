import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Button } from '@/components/ui/standard/Button';
import { openChatPopup } from '@/lib/chatPopup';
import { installOpenReplyPreviewSend } from '@/lib/levelZero/openReply';
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import { installResponsePreviewRpc } from '@/lib/levelZero/responses';
import GlobalChatComposer from '@/pages/Chats/components/GlobalChatComposer';
import { useAppStore } from '@/stores/appStore';
import type { ChatMessage } from '@/types';
import { PreviewMenuFrame } from '../../PreviewMenuFrame';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The answer window preview is development-only.');

/*
 * The window of somebody who was only given a customer's reply (OpenReplyWindow), opened the way My Work opens it, on
 * sample data.
 *   ?state=open|answered|given|over|official|stopped|readonly|failed   given and over: the reply ends when Send is pressed
 *   ?lang=en   English      ?menu=open   beside the app's side menu
 * Nothing reaches a network: the database's answers and the sending are the functions below.
 */
const params = new URLSearchParams(window.location.search);
const state = params.get('state') ?? 'open';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const CHAT = '00000000-0000-4000-8000-000000000501';
const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="150"><rect width="240" height="150" fill="#E8D9C0"/><path d="M40 120V60l40-25 40 25v60z" fill="#6B4226"/></svg>')}`;

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.pathname.startsWith('/api/haberchat/files/')) return new Response(await (await real(picture)).blob(), { status: 200 });
  if (url.protocol !== 'data:' && (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/'))) throw new Error('The design preview makes no network requests.');
  return real(input, init);
};

const ar = language === 'ar';
const message = (n: number, flow: 'in' | 'out', ago: number, body: string | null, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `sample-${String(n).padStart(3, '0')}`, chat_wid: 'sample@c.us', device_id: 'app_sales', flow, kind: 'text', body, from_phone: null, to_phone: null,
  ack: flow === 'out' ? 'read' : null, date: minutes(ago), media_file_id: null, media_mime: null, media_size: null, media_caption: null, reference: null, quoted: null, ...extra,
} as ChatMessage);
const day = 24 * 60;
const old = Array.from({ length: 12 }, (_, i) => message(i + 1, i % 2 ? 'out' : 'in', 40 * day - i * 5, ar ? `رسالة قديمة ${i + 1}` : `Older message ${i + 1}`));
let thread = [
  message(20, 'in', 3 * day, ar ? 'السلام عليكم، هل ما زالت الشقق بثلاث غرف متاحة؟' : 'Hello, are the three-bedroom flats still available?'),
  message(21, 'out', 3 * day - 6, ar ? 'وعليكم السلام، نعم، في الدور الثاني والرابع.' : 'Hello, yes, on the second and the fourth floor.'),
  message(22, 'in', state === 'official' ? 26 * 60 : 22, null, { kind: 'image', media_file_id: 'sample-picture', media_mime: 'image/jpeg', media_caption: ar ? 'أقصد هذا النموذج' : 'I mean this model' }),
  message(23, 'in', state === 'official' ? 26 * 60 - 1 : 20, ar ? 'كم الدفعة الأولى لها؟' : 'What is the first payment for it?'),
];
if (state === 'answered') thread.push(message(24, 'out', 12, ar ? 'الدفعة الأولى 10% من السعر.' : 'The first payment is 10% of the price.'));
let gone = false;
let until = state === 'answered' ? minutes(12 - 30) : null;

// ?linked=1: the one who writes is linked to a colleague's client, so no client and no employee is on the chat itself.
const linked = params.has('linked');
if (linked) installSalesPreviewRpc((name) => {
  if (name === 'app_linked_person') return [{ person_id: 'a', name: 'منى · تجريبي', relationship: 'wife', client_id: 'a', client_name: null, owner_name_ar: 'نورة السالم', owner_name_en: 'Nora Alsalem', can_open: false, has_profile: false }];
  throw new Error(`The design preview has no ${name}.`);
});
installResponsePreviewRpc(async (name, args) => {
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (name === 'app_open_reply_access') {
    return gone ? { access: 'none' } : {
      access: 'open_reply', reply_id: 'sample-reply', line: 'app_sales', wid: 'sample@c.us', phone: `+966${'500000'}123`, can_send: state !== 'readonly', official: state === 'official',
      until, owner_name_ar: linked ? null : 'نورة السالم', owner_name_en: linked ? null : 'Nora Alsalem', line_name_ar: 'خط المبيعات', line_name_en: 'Sales line',
    };
  }
  if (name === 'app_open_reply_messages') {
    if (gone) return { access: 'none' };
    return {
      access: 'open_reply', messages: args.p_before ? old : thread, has_more: !args.p_before, until, stopped_at: state === 'stopped' ? minutes(2 * day) : null,
      last_in_at: thread.filter((m) => m.flow === 'in').slice(-1)[0]?.date ?? null,
    };
  }
  throw new Error(`The design preview has no ${name}.`);
});
const sent: Array<{ body: string; reference: string }> = [];
(window as unknown as { __sent: typeof sent }).__sent = sent;
installOpenReplyPreviewSend(async (_reply, body, reference) => {
  await new Promise((resolve) => setTimeout(resolve, 250));
  sent.push({ body, reference });
  if (state === 'failed' && sent.length === 1) throw new TypeError('Failed to fetch');
  if (state === 'given' || state === 'over') {
    gone = true;
    if (state === 'over') until = minutes(0);
    throw new Error('this conversation is not in your scope');
  }
  thread = [...thread, message(100 + sent.length, 'out', 0, body, { ack: 'sent' })];
  until = minutes(-30);
});
if (state === 'over') until = new Date(Date.now() + 1200).toISOString();

useAppStore.setState({ initialized: true, models: [], records: {}, users: [], currentUserId: 'sample-person', language } as never);

function Preview() {
  const lang = useStandardLanguage();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  React.useEffect(() => { openChatPopup(CHAT); }, []);
  return (
    <BrowserRouter>
      <PreviewMenuFrame className="open-reply-preview">
        <h1>{ar ? 'عملي' : 'My Work'}</h1>
        <p>{ar ? 'معاينة محلية ببيانات تجريبية، بلا اتصال بالشبكة.' : 'Local preview with sample data, no network.'}</p>
        <Button onClick={() => openChatPopup(CHAT)}>{ar ? 'فتح المحادثة' : 'Open conversation'}</Button>
      </PreviewMenuFrame>
      <GlobalChatComposer />
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
