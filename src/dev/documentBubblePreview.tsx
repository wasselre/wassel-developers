import React from 'react';
import { createRoot } from 'react-dom/client';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import MessageThread from '@/pages/Chats/components/MessageThread';
import type { AppRecord, ChatMessage } from '@/types';
import '@/index.css';

/**
 * Document bubbles download on tap, not when the conversation opens.
 * One synthetic conversation; the dev server has no /api, so every media
 * request is answered here with synthetic bytes after a delay, and listed with
 * every save the page makes. Saves are stopped before the browser writes a
 * file. Open /document-bubble-preview.html on the session's dev server.
 */
if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');

const chatWid = '966500000001@c.us';
const line = 'alkhoyool_sales';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

// ─── Synthetic gateway ──────────────────────────────────────────────

const pdf = () => new Blob(['%PDF-1.4\n% synthetic preview file\n'], { type: 'application/pdf' });
const image = () => new Blob([
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#c8a27a"/><text x="160" y="108" font-size="20" text-anchor="middle" fill="#fff">صورة · نموذج</text></svg>',
], { type: 'image/svg+xml' });
function silence(): Blob {
  const rate = 8000;
  const bytes = new Uint8Array(44 + rate).fill(128);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + rate, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, 'data'); view.setUint32(40, rate, true);
  return new Blob([bytes], { type: 'audio/wav' });
}
// Missing from this table = the gateway answers 404 (WhatsApp no longer has it).
const files: Record<string, { delay: number; body: () => Blob }> = {
  [`wf_${line}/3EB0B1.pdf`]: { delay: 1500, body: pdf },
  [`wf_${line}/3EB0B2.pdf`]: { delay: 1500, body: pdf },
  [`wf_${line}/3EB0B3.jpeg`]: { delay: 600, body: image },
  [`wf_${line}/3EB0B4.oga`]: { delay: 400, body: silence },
};

const started = performance.now();
const log: string[] = [];
const requests = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
function note(entry: string) {
  log.push(`+${Math.round(performance.now() - started)} ms  ${entry}`);
  version += 1;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
(window as unknown as { previewMediaRequests: Map<string, number> }).previewMediaRequests = requests;

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const match = /\/api\/haberchat\/files\/([^?]+)/.exec(url);
  if (!match) return realFetch(input, init);
  const fileId = decodeURIComponent(match[1]!);
  requests.set(fileId, (requests.get(fileId) ?? 0) + 1);
  note(`GET ${fileId} · X-Chat-Wid ${new Headers(init?.headers).get('X-Chat-Wid') ?? 'none'}`);
  const file = files[fileId];
  await new Promise((resolve) => setTimeout(resolve, file?.delay ?? 800));
  if (!file) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  const body = file.body();
  return new Response(body, { status: 200, headers: { 'Content-Type': body.type } });
};

// The chip saves through an <a download>; record the save and stop the browser
// from writing the synthetic file to disk.
document.addEventListener('click', (event) => {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[download]') : null;
  if (!link) return;
  event.preventDefault();
  note(`save "${link.download}"`);
}, true);

// ─── Synthetic conversation ─────────────────────────────────────────

const records: Record<string, AppRecord[]> = Object.fromEntries(SEED_MODELS.map((m) => [m.id, []]));
const chatsModel = SEED_MODELS.find((m) => m.name === 'chats')!;
records[chatsModel.id]!.push({
  id: id(301), model_id: chatsModel.id, created_at: stamp(-90), updated_at: stamp(-2), version: 1,
  data: { wid: chatWid, name: 'عبدالله · نموذج', phone: '+966500000001', kind: 'user', status: 'active', device_id: line },
});
const base = { chat_wid: chatWid, device_id: line, from_phone: null, to_phone: null, media_caption: null, reference: null, quoted: null };
const text = (n: number, flow: 'in' | 'out', body: string): ChatMessage => ({
  ...base, id: `synthetic-${n}`, flow, kind: 'text', body, ack: flow === 'out' ? 'read' : null, date: stamp(-30 + n),
  media_file_id: null, media_mime: null, media_size: null,
});
const media = (n: number, flow: 'in' | 'out', kind: string, file: string, mime: string, size: number, body: string | null = null): ChatMessage => ({
  ...base, id: `synthetic-${n}`, flow, kind, body, ack: flow === 'out' ? 'read' : null, date: stamp(-30 + n),
  media_file_id: `wf_${line}/${file}`, media_mime: mime, media_size: size,
});
const messages: ChatMessage[] = [
  text(1, 'in', 'السلام عليكم، ممكن بروشور المشروع؟'),
  { ...media(2, 'out', 'document', '3EB0B1.pdf', 'application/pdf', 5_205_732), media_filename: 'مساكن لافندر · الملف التعريفي.pdf' },
  { ...media(3, 'out', 'document', '3EB0B2.pdf', 'application/pdf', 409_563, 'الأسعار المعتمدة لهذا الشهر'), media_filename: 'قائمة الأسعار · نموذج.pdf' },
  media(4, 'in', 'image', '3EB0B3.jpeg', 'image/jpeg', 118_000),
  { ...media(5, 'in', 'audio', '3EB0B4.oga', 'audio/ogg', 9_000), transcript: 'تمام وصلني، شكراً', transcript_lang: 'ar', transcript_status: 'done' },
  // Stored before names were kept (no name, no size), and gone from WhatsApp.
  { ...media(6, 'out', 'document', '3EB0B5.pdf', 'application/pdf', 0), media_size: null },
];

useAppStore.setState({
  initialized: true, language: 'ar', models: SEED_MODELS, records,
  chatMessages: { [chatWid]: messages },
  loadMessagesForChat: async () => ({ hasMore: false }),
  subscribeToChat: () => {}, unsubscribeFromChat: () => {},
  loadMessageProjects: async () => {}, loadLinkEngagement: async () => {},
  retryChatMessage: async () => {},
});

function Preview() {
  const ar = useAppStore((s) => s.language === 'ar');
  const [opened, setOpened] = React.useState(1);
  React.useSyncExternalStore(subscribe, () => version);
  React.useEffect(() => { document.documentElement.dir = ar ? 'rtl' : 'ltr'; }, [ar]);
  return (
    <div className="min-h-screen bg-cream">
      <header className="flex flex-wrap gap-3 items-center p-3 bg-white border-b border-sand text-xs">
        <img src="/assets/alkhoyool-logo-full.png" alt="Alkhoyool" className="h-10 object-contain" />
        <span>LOCAL PREVIEW · SYNTHETIC DATA · NO LIVE ACTIONS</span>
        <button className="ms-auto text-copper underline" onClick={() => setOpened((n) => n + 1)}>
          {ar ? 'أعد فتح المحادثة' : 'Reopen the conversation'}
        </button>
        <button className="text-copper underline" onClick={() => useAppStore.setState({ language: ar ? 'en' : 'ar' })}>العربية / English</button>
      </header>
      <main className="grid md:grid-cols-2 gap-4 p-4">
        <section className="h-[640px] flex flex-col rounded-2xl border border-sand/40 bg-white overflow-hidden">
          {opened > 0 && <MessageThread key={opened} chatWid={chatWid} />}
        </section>
        <section className="rounded-2xl border border-sand/40 bg-white p-3 text-xs" dir="ltr">
          <div className="font-semibold mb-2">Media requests and saves (conversation opened {opened}×)</div>
          <ol className="space-y-1 font-mono" data-testid="preview-log">
            {log.map((entry, i) => <li key={i}>{entry}</li>)}
          </ol>
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
