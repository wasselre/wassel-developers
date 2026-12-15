/**
 * DEV-only synthetic data for Marketing Engagement inside the workspace preview (marketing-workspace-preview.html).
 * No requests: every call answers from memory. `?eng=empty` shows a company with no connected accounts,
 * `?eng=fail` makes every read fail, `?eng=quiet` shows an inbox with accounts and nothing in it.
 */
import type { ReactNode } from 'react';
import { marketingClientsApi, useMarketingClientsStore, type MarketingClientsMe } from '@/lib/marketingClients';
import { engagementApi, type Analysis, type EngagementApi, type EngagementMe, type InboxQuery, type ThreadDetail, type ThreadItem, type ThreadSummary } from '@/lib/marketingEngagement/api';
import { EngagementApiProvider } from '@/pages/Marketing/engagement/shared';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';

if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const mode = new URLSearchParams(window.location.search).get('eng') ?? '';
const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const DEFAULT_CLIENT = 'a1000000-0000-4000-8000-000000000001';
const person = (n: number, ar: string, en: string) => ({ id: id(900 + n), name_ar: ar, name_en: en });
const SARA = person(1, 'سارة القحطاني', 'Sara Alqahtani');
const FAHAD = person(2, 'فهد العتيبي', 'Fahad Alotaibi');

const me: EngagementMe = {
  inbox_scope: 'all', company_client_id: DEFAULT_CLIENT, sales_names: true,
  can: { inbox: true, reply: true, moderate: true, assign: true, close: true, to_sales: true, analysis: true, analysis_run: true, settings: true },
  settings: { analysis_enabled: true, analysis_on_arrival: false },
  topics: ['price', 'payment', 'location', 'design', 'quality', 'delivery', 'availability', 'service', 'trust', 'other'],
  accounts: mode === 'empty' ? [] : [
    { id: id(1), platform: 'meta', account_kind: 'page', name: 'صفحة الشركة', health: 'ok', client_id: DEFAULT_CLIENT },
    { id: id(2), platform: 'meta', account_kind: 'ig_account', name: '@company', health: 'ok', client_id: DEFAULT_CLIENT },
  ],
};

const item = (n: number, direction: 'in' | 'out', body: string, minutes: number, extra: Partial<ThreadItem> = {}): ThreadItem => ({
  id: id(n), direction, body, author_name: null, sent_at: ago(minutes), parent_external_id: null, external_id: `x${n}`,
  send_state: direction === 'in' ? 'received' : 'sent', send_error: null, sent_by: direction === 'out' ? SARA : null,
  hidden: false, hide_state: null, hide_error: null, sentiment: null, topics: null, buying_signal: null, is_question: null, read_by: null, ...extra,
});

const threads: ThreadDetail[] = mode === 'quiet' || mode === 'empty' ? [] : [
  {
    id: id(101), platform: 'instagram', kind: 'comment', status: 'open', client_id: DEFAULT_CLIENT, account: { id: id(2), name: '@company', health: 'ok' },
    person_name: 'ريم الدوسري', person_handle: '@reem.d', post_url: 'https://www.instagram.com/p/synthetic', post_excerpt: 'جولة في الشقة النموذجية بمشروع الواحة',
    content: null, campaign: null, project: { id: id(301), name: 'الواحة' }, assigned: null, last_item_at: ago(40), last_in_at: ago(40), last_out_at: null,
    needs_reply: true, sentiment: 'positive', topics: ['price', 'payment'], buying_signal: true, sales_client_id: null, sent_to_sales_at: null,
    last: { direction: 'in', body: 'كم سعر الشقة بثلاث غرف؟ وهل فيه دفعات؟ جوالي 0551234567', sent_at: ago(40), send_state: 'received', hidden: false },
    phone_hint: '0551234567', sales_client: null, sent_to_sales_by: null, done_by: null, done_at: null,
    items: [item(1, 'in', 'كم سعر الشقة بثلاث غرف؟ وهل فيه دفعات؟ جوالي 0551234567', 40,
      { sentiment: 'positive', topics: ['price', 'payment'], buying_signal: true, is_question: true, read_by: 'ai' })],
  },
  {
    id: id(102), platform: 'facebook', kind: 'comment', status: 'open', client_id: DEFAULT_CLIENT, account: { id: id(1), name: 'صفحة الشركة', health: 'ok' },
    person_name: 'Khalid Alharbi', person_handle: null, post_url: 'https://www.facebook.com/synthetic', post_excerpt: 'موعد تسليم المرحلة الأولى',
    content: null, campaign: null, project: { id: id(302), name: 'النخيل' }, assigned: FAHAD, last_item_at: ago(60 * 30), last_in_at: ago(60 * 30), last_out_at: null,
    needs_reply: true, sentiment: 'negative', topics: ['delivery'], buying_signal: false, sales_client_id: null, sent_to_sales_at: null,
    last: { direction: 'in', body: 'التسليم تأخر ثلاثة أشهر ولا أحد يرد على الاتصالات', sent_at: ago(60 * 30), send_state: 'received', hidden: false },
    phone_hint: null, sales_client: null, sent_to_sales_by: null, done_by: null, done_at: null,
    items: [item(2, 'in', 'التسليم تأخر ثلاثة أشهر ولا أحد يرد على الاتصالات', 60 * 30, { sentiment: 'negative', topics: ['delivery', 'service'], read_by: 'person' })],
  },
  {
    id: id(103), platform: 'instagram', kind: 'message', status: 'open', client_id: DEFAULT_CLIENT, account: { id: id(2), name: '@company', health: 'ok' },
    person_name: 'نوف', person_handle: '@nouf_88', post_url: null, post_excerpt: null, content: null, campaign: null, project: null,
    assigned: SARA, last_item_at: ago(5), last_in_at: ago(20), last_out_at: ago(5), needs_reply: false, sentiment: null, topics: null, buying_signal: false,
    sales_client_id: null, sent_to_sales_at: null,
    last: { direction: 'out', body: 'أهلًا نوف، نرسل لك المخطط الآن.', sent_at: ago(5), send_state: 'sent', hidden: false },
    phone_hint: null, sales_client: null, sent_to_sales_by: null, done_by: null, done_at: null,
    items: [item(3, 'in', 'السلام عليكم، ممكن مخطط الفيلا؟', 20), item(4, 'out', 'أهلًا نوف، نرسل لك المخطط الآن.', 5)],
  },
  {
    id: id(104), platform: 'x', kind: 'comment', status: 'done', client_id: DEFAULT_CLIENT, account: { id: id(1), name: 'صفحة الشركة', health: 'ok' },
    person_name: 'عبدالله', person_handle: '@abdullah', post_url: 'https://x.com/synthetic', post_excerpt: 'افتتاح المعرض', content: null, campaign: null,
    project: { id: id(301), name: 'الواحة' }, assigned: SARA, last_item_at: ago(60 * 50), last_in_at: ago(60 * 52), last_out_at: ago(60 * 50), needs_reply: false,
    sentiment: 'positive', topics: ['design'], buying_signal: false, sales_client_id: id(700), sent_to_sales_at: ago(60 * 49),
    last: { direction: 'out', body: 'شكرًا لك، يسعدنا حضورك.', sent_at: ago(60 * 50), send_state: 'sent', hidden: false },
    phone_hint: null, sales_client: { id: id(700), name: 'عبدالله' }, sent_to_sales_by: SARA, done_by: SARA, done_at: ago(60 * 49),
    items: [item(5, 'in', 'التصميم جميل جدًا، مبروك الافتتاح', 60 * 52, { sentiment: 'positive', topics: ['design'], read_by: 'ai' }),
      item(6, 'out', 'شكرًا لك، يسعدنا حضورك.', 60 * 50)],
  },
];

const fail = <T,>(): Promise<T> => Promise.reject(new Error('preview_failed'));
const wait = <T,>(value: T, ms = 120): Promise<T> => (mode === 'fail' ? fail<T>() : new Promise((resolve) => setTimeout(() => resolve(value), ms)));
const summary = ({ items: _items, phone_hint: _p, sales_client: _s, sent_to_sales_by: _b, done_by: _d, done_at: _a, ...t }: ThreadDetail): ThreadSummary => t;

function inbox(q: InboxQuery) {
  const match = (t: ThreadDetail) => (!q.platform || t.platform === q.platform) && (!q.kind || t.kind === q.kind)
    && (!q.sentiment || (q.sentiment === 'unread' ? !t.sentiment : t.sentiment === q.sentiment)) && (!q.topic || (t.topics ?? []).includes(q.topic))
    && (!q.buying || t.buying_signal) && (!q.assigned || (q.assigned === 'none' ? !t.assigned : q.assigned === 'me' ? t.assigned?.id === SARA.id : t.assigned?.id === q.assigned))
    && (!q.q || `${t.person_name} ${t.last?.body}`.includes(q.q)) && (!q.project_id || t.project?.id === q.project_id);
  const pool = threads.filter(match);
  const inBox = (box: string) => pool.filter((t) => box === 'all' || (box === 'needs_reply' ? t.needs_reply : t.status === box));
  return { counts: { needs_reply: inBox('needs_reply').length, open: inBox('open').length, done: inBox('done').length, all: pool.length },
    threads: inBox(q.box).sort((a, b) => b.last_item_at.localeCompare(a.last_item_at)).map(summary), next: null };
}

const analysis = (): Analysis => ({
  from: '', to: '', total: threads.length ? 6 : 0, read: 5, unread: 1, sentiment: { positive: 3, neutral: 0, negative: 2 }, questions: 2, buying: 1, buying_threads: 1,
  sent_to_sales: 1, replied: 2, conversations: threads.length,
  platforms: [{ platform: 'instagram', total: 3, read: 2, positive: 2, neutral: 0, negative: 0 }, { platform: 'facebook', total: 2, read: 2, positive: 0, neutral: 0, negative: 2 },
    { platform: 'x', total: 1, read: 1, positive: 1, neutral: 0, negative: 0 }],
  topics: [{ topic: 'delivery', total: 2, positive: 0, neutral: 0, negative: 2 }, { topic: 'price', total: 1, positive: 1, neutral: 0, negative: 0 },
    { topic: 'design', total: 1, positive: 1, neutral: 0, negative: 0 }],
  days: [4, 3, 2, 1, 0].map((d) => ({ day: new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10), total: d % 2 + 1, positive: d % 2, neutral: 0, negative: d === 1 ? 1 : 0, unread: d === 0 ? 1 : 0 })),
  projects: [{ project_id: id(301), name: 'الواحة', total: 3, positive: 3, negative: 0 }, { project_id: id(302), name: 'النخيل', total: 2, positive: 0, negative: 2 }],
  negatives: [{ thread_id: id(102), item_id: id(2), platform: 'facebook', person_name: 'Khalid Alharbi', body: 'التسليم تأخر ثلاثة أشهر ولا أحد يرد على الاتصالات', sent_at: ago(60 * 30), topics: ['delivery'] }],
  questions_list: [{ thread_id: id(101), item_id: id(1), platform: 'instagram', person_name: 'ريم الدوسري', body: 'كم سعر الشقة بثلاث غرف؟ وهل فيه دفعات؟', sent_at: ago(40), topics: ['price'] }],
  digest: {
    id: id(800), from: '', to: '', item_count: 6, created_at: ago(90), created_by: SARA,
    summary_ar: 'أغلب ما كُتب هذا الشهر إيجابي عن تصميم مشروع الواحة وأسعاره، مع سؤالين عن الدفعات. الشكوى المتكررة تأخر تسليم المرحلة الأولى في النخيل وبطء الرد على الاتصالات، وتحتاج ردًا واضحًا بموعد جديد.',
    summary_en: 'Most of what was written this month is positive about Oasis\'s design and prices, with two questions about instalments. The repeated complaint is the late handover of Palm\'s first phase and slow answers to calls; it needs a clear reply with a new date.',
    points: [{ topic: 'delivery', sentiment: 'negative', ar: 'تأخر تسليم المرحلة الأولى في النخيل.', en: 'Palm\'s first phase is handed over late.' },
      { topic: 'payment', sentiment: 'positive', ar: 'اهتمام بخطط الدفع على دفعات.', en: 'Interest in instalment plans.' }],
  },
});

const previewApi: EngagementApi = {
  ...engagementApi,
  me: () => wait(me),
  inbox: (q) => wait(inbox(q)),
  thread: (tid) => { const t = threads.find((x) => x.id === tid); return t ? wait(t) : Promise.reject(Object.assign(new Error('mkt_eng_missing: no'), {})); },
  people: () => wait([{ user_id: SARA.id, name_ar: SARA.name_ar, name_en: SARA.name_en }, { user_id: FAHAD.id, name_ar: FAHAD.name_ar, name_en: FAHAD.name_en }]),
  analysis: () => wait(analysis()),
  assign: (tid, user) => { const t = threads.find((x) => x.id === tid)!; t.assigned = [SARA, FAHAD].find((p) => p.id === user) ?? null; return wait(summary(t)); },
  setStatus: (tid, status) => { const t = threads.find((x) => x.id === tid)!; t.status = status; t.needs_reply = status === 'open' && t.last?.direction === 'in'; return wait(summary(t)); },
  label: (iid, sentiment, topics, buying, question) => { for (const t of threads) for (const i of t.items) if (i.id === iid) Object.assign(i, { sentiment, topics, buying_signal: buying, is_question: question, read_by: 'person' }); return wait(null); },
  toSales: (p) => { const t = threads.find((x) => x.id === p.thread_id)!; Object.assign(t, { sales_client_id: id(701), sent_to_sales_at: new Date().toISOString(), sent_to_sales_by: SARA, sales_client: { id: id(701), name: p.name ?? t.person_name } }); return wait({ client_id: id(701), existing: false, caller: FAHAD }, 300); },
  saveSettings: (p) => { Object.assign(me.settings, p); return wait({ ...me.settings }); },
  reply: (tid, text) => { const t = threads.find((x) => x.id === tid)!; t.items.push(item(t.items.length + 200, 'out', text, 0)); t.needs_reply = false; return wait({ state: 'sent' as const, error: null }, 400); },
  hide: (iid, hide) => { for (const t of threads) for (const i of t.items) if (i.id === iid) i.hidden = hide; return wait({ state: 'sent' as const, error: null }); },
  analyse: () => wait({ read: 1, remaining: 0 }, 600),
  summarise: () => wait({ saved: null }, 800),
};

const clientsMe: MarketingClientsMe = {
  default_client_id: DEFAULT_CLIENT, has_agency_clients: false, agency_clients_open: false, scope: 'all',
  can: { manage: false, staff: false, publishing: false, approvals: false, client_answer: false },
  clients: [{ id: DEFAULT_CLIENT, is_default: true, name_ar: 'الشركة', name_en: 'The company', status: 'active', sales_source: 'wassel', note: null, created_at: ago(9000),
    writing_profile_id: null, design_profile_id: null, brochure_profile_id: null, identities: [] }],
};
// Only when the preview has not given the clients its own answer.
if (!(marketingClientsApi as { previewed?: boolean }).previewed) {
  Object.assign(marketingClientsApi, { me: () => Promise.resolve(clientsMe), previewed: true });
  useMarketingClientsStore.getState().reset();
}

export const EngagementPreview = ({ children }: { children: ReactNode }) => <UndoProvider><EngagementApiProvider value={previewApi}>{children}</EngagementApiProvider></UndoProvider>;
