// Synthetic Wassel HQ records, kept in memory, so every HQ screen can be used and reviewed without a control project.
import type {
  HqAuditRow, HqCatalogueItem, HqClientRow, HqMe, HqSource, HqSwitch, HqTicketDetail, HqTicketRow, HqWebsiteRequest,
  HqWebsiteRequests, Period, RpcResult, TicketPriority, TicketStatus, WebsiteRequestStatus,
} from './hq';
import { riyadhToday } from './hq';
import { defaultFields, type Job, type Application } from './jobs';
import type { DevFake } from './devFake';
import type { HqPermission, HqUser } from './users';

type Item = Omit<HqCatalogueItem, 'prices' | 'upcoming'>;

const CATALOGUE: Item[] = [
  { item: 'sales', kind: 'workspace', workspace: null, nameEn: 'Sales', nameAr: 'المبيعات', sale: 'base' },
  { item: 'marketing', kind: 'workspace', workspace: null, nameEn: 'Marketing', nameAr: 'التسويق', sale: 'base' },
  { item: 'inventory', kind: 'workspace', workspace: null, nameEn: 'Projects & Inventory', nameAr: 'المشاريع والمخزون', sale: 'base' },
  { item: 'website', kind: 'workspace', workspace: null, nameEn: 'Website', nameAr: 'الموقع الإلكتروني', sale: 'addon' },
  { item: 'property', kind: 'workspace', workspace: null, nameEn: 'Property management', nameAr: 'إدارة الأملاك', sale: 'pilot' },
  { item: 'ai_agent', kind: 'ai_feature', workspace: 'sales', nameEn: 'WhatsApp AI agent', nameAr: 'مساعد واتساب الذكي', sale: 'base' },
  { item: 'ai_summary', kind: 'ai_feature', workspace: 'sales', nameEn: 'AI client summary', nameAr: 'ملخص العميل بالذكاء الاصطناعي', sale: 'base' },
  { item: 'ai_file', kind: 'ai_feature', workspace: 'inventory', nameEn: 'AI file reading', nameAr: 'قراءة الملفات بالذكاء الاصطناعي', sale: 'base' },
  { item: 'ai_writer', kind: 'ai_feature', workspace: 'marketing', nameEn: 'AI writer', nameAr: 'الكاتب الذكي', sale: 'base' },
  { item: 'ai_designer', kind: 'ai_feature', workspace: 'marketing', nameEn: 'AI designer', nameAr: 'المصمم الذكي', sale: 'base' },
  { item: 'whatsapp_line', kind: 'product', workspace: null, nameEn: 'WhatsApp line', nameAr: 'خط واتساب', sale: 'addon', walletService: 'whatsapp_line_unofficial', switchable: true },
  { item: 'whatsapp_official', kind: 'product', workspace: null, nameEn: 'Official WhatsApp line', nameAr: 'خط واتساب الرسمي', sale: 'addon', walletService: 'whatsapp_line_official', switchable: true },
  { item: 'storage_pack_50', kind: 'product', workspace: null, nameEn: 'Storage pack 50 GB', nameAr: 'باقة تخزين 50 جيجابايت', sale: 'addon', walletService: 'storage_pack_50', switchable: false },
  { item: 'pitr', kind: 'product', workspace: null, nameEn: 'Point-in-time recovery', nameAr: 'الاستعادة إلى وقت سابق', sale: 'addon', walletService: 'pitr', switchable: false },
];
const switchable = (item: Item) => item.switchable !== false;

const CLIENTS: HqClientRow[] = [
  {
    slug: 'sample-developer-a', nameEn: 'Sample Developer A', nameAr: 'شركة نموذجية أ', status: 'active', ring: 'test',
    edition: 'developers', origin: 'https://sample-a.example.test', healthOk: true, healthAt: '2026-11-13T07:00:00Z',
    openTickets: 2, urgentTickets: 1, switchesOn: 6, switchesPending: 1,
    wallet: { at: '2026-11-13T06:00:00Z', mode: 'wallet', state: 'active', availableSar: 4250, owedSar: 0 },
  },
  {
    slug: 'sample-developer-b', nameEn: 'Sample Developer B', nameAr: 'شركة نموذجية ب', status: 'active', ring: 'rest',
    edition: 'developers', origin: 'https://sample-b.example.test', healthOk: true, healthAt: '2026-11-13T07:00:00Z',
    openTickets: 0, urgentTickets: 0, switchesOn: 4, switchesPending: 0,
    wallet: { at: '2026-11-13T06:00:00Z', mode: 'wallet', state: 'grace', availableSar: 0, owedSar: 310.5 },
  },
  {
    slug: 'sample-developer-c', nameEn: 'Sample Developer C', nameAr: 'شركة نموذجية ج', status: 'suspended', ring: 'rest',
    edition: 'developers', origin: 'https://sample-c.example.test', healthOk: null, healthAt: null,
    openTickets: 1, urgentTickets: 0, switchesOn: 3, switchesPending: 0, wallet: null,
  },
];

const OPERATOR = '00000000-0000-4000-8000-000000000999';

/** The sample permission catalogue the Users page offers (labels as the control database seeds them). */
const PERMISSIONS: HqPermission[] = [
  { key: 'fleet.release', labelEn: 'Release to the fleet', labelAr: 'إطلاق التحديثات للأسطول' },
  { key: 'fleet.view', labelEn: 'See the fleet', labelAr: 'عرض أسطول الشركات' },
  { key: 'hq.applications.manage', labelEn: 'Handle job applications', labelAr: 'معالجة طلبات التوظيف' },
  { key: 'hq.applications.view', labelEn: 'See job applications', labelAr: 'عرض طلبات التوظيف' },
  { key: 'hq.audit.view', labelEn: 'See the change log', labelAr: 'عرض سجل التغييرات' },
  { key: 'hq.clients.view', labelEn: 'See clients', labelAr: 'عرض العملاء' },
  { key: 'hq.products.view', labelEn: 'See products, goals, plans and discussions', labelAr: 'عرض المنتجات والأهداف والخطط والنقاشات' },
  { key: 'hq.products.discuss', labelEn: 'Write in discussions and save decisions', labelAr: 'الكتابة في النقاشات وحفظ القرارات' },
  { key: 'hq.products.plan', labelEn: 'Create goals and write plans', labelAr: 'إنشاء الأهداف وكتابة الخطط' },
  { key: 'hq.products.build', labelEn: 'Move goals through building and send them for checking', labelAr: 'العمل على الأهداف وإرسالها للفحص' },
  { key: 'hq.products.check', labelEn: 'Check goals before they go live', labelAr: 'فحص الأهداف قبل وصولها للعملاء' },
  { key: 'hq.products.dashboard', labelEn: 'See the development dashboard', labelAr: 'عرض لوحة التطوير' },
  { key: 'hq.products.manage', labelEn: 'Add products, choose who leads them, and delete goals', labelAr: 'إضافة المنتجات واختيار المسؤولين عنها وحذف الأهداف' },
  { key: 'hq.dev.use', labelEn: 'Use the development space', labelAr: 'استخدام مساحة التطوير' },
  { key: 'hq.jobs.manage', labelEn: 'Edit job posts', labelAr: 'تعديل إعلانات الوظائف' },
  { key: 'hq.jobs.view', labelEn: 'See job posts', labelAr: 'عرض إعلانات الوظائف' },
  { key: 'hq.prices.manage', labelEn: 'Set prices', labelAr: 'تحديد الأسعار' },
  { key: 'hq.prices.view', labelEn: 'See prices', labelAr: 'عرض الأسعار' },
  { key: 'hq.requests.manage', labelEn: 'Handle website requests', labelAr: 'معالجة طلبات الموقع' },
  { key: 'hq.requests.view', labelEn: 'See website requests', labelAr: 'عرض طلبات الموقع' },
  { key: 'hq.switches.manage', labelEn: 'Switch what a client has', labelAr: 'تشغيل ما لدى العميل وإيقافه' },
  { key: 'hq.tickets.manage', labelEn: 'Answer tickets', labelAr: 'الرد على التذاكر' },
  { key: 'hq.tickets.view', labelEn: 'See tickets', labelAr: 'عرض التذاكر' },
  { key: 'hq.goals.manage', labelEn: 'Manage development goals (create, end goal, dates, order, confirm done, decide new asks)', labelAr: 'إدارة أهداف التطوير (الإنشاء، الهدف النهائي، التواريخ، الترتيب، تأكيد الإنجاز، قرار الطلبات الجديدة)' },
  { key: 'hq.users.manage', labelEn: 'Manage HQ users and what they may open', labelAr: 'إدارة مستخدمي المقر وما يفتحه كل منهم' },
  { key: 'hq.wallet.view', labelEn: 'See client wallets', labelAr: 'عرض محافظ العملاء' },
  { key: 'hq.sales.view', labelEn: 'See sales companies', labelAr: 'عرض شركات المبيعات' },
  { key: 'hq.sales.manage', labelEn: 'Work on sales companies', labelAr: 'متابعة شركات المبيعات' },
  { key: 'hq.sales.brokers.view', labelEn: 'See brokers and their commission', labelAr: 'عرض الوسطاء وعمولاتهم' },
  { key: 'hq.sales.brokers.manage', labelEn: 'Manage brokers and their commission', labelAr: 'إدارة الوسطاء وعمولاتهم' },
  { key: 'hq.sales.visits', labelEn: 'Plan your company visits', labelAr: 'تخطيط زياراتك للشركات' },
  { key: 'hq.sales.visits.all', labelEn: 'See everyone\'s visit plans', labelAr: 'عرض خطط زيارات الجميع' },
  { key: 'hq.sales.visits.plan_all', labelEn: 'Plan other people\'s visits', labelAr: 'تخطيط زيارات الآخرين' },
  { key: 'hq.sales.followups', labelEn: 'See sales follow-ups', labelAr: 'عرض متابعات المبيعات' },
];

const WEBSITE_REQUESTS: HqWebsiteRequest[] = [
  {
    id: '00000000-0000-4000-8000-000000000b01', number: 106, receivedAt: '2026-11-17T08:20:00Z', lang: 'ar',
    name: 'سارة النموذج', company: 'شركة الاختبار النموذجية', role: 'مديرة المبيعات', email: 'sara.example@example.com',
    phone: '05 0000 0101', projects: '3-5', contactVia: ['whatsapp', 'email'], departments: ['sales', 'marketing', 'projects'],
    message: 'نريد فهم ربط المبيعات بالمشاريع.\nهل تشمل التهيئة تدريب الفريق؟', status: 'new', note: null,
    handledBy: null, handledAt: null, updatedAt: '2026-11-17T08:20:00Z', handledByEmail: null,
  },
  {
    id: '00000000-0000-4000-8000-000000000b02', number: 105, receivedAt: '2026-11-17T06:45:00Z', lang: 'en',
    name: 'Noura Example', company: 'Example Fields Co.', role: null, email: 'noura.example@example.com',
    phone: null, projects: 'planning', contactVia: ['email'], departments: ['finance', 'procurement'],
    message: null, status: 'new', note: null,
    handledBy: null, handledAt: null, updatedAt: '2026-11-17T06:45:00Z', handledByEmail: null,
  },
  {
    id: '00000000-0000-4000-8000-000000000b03', number: 104, receivedAt: '2026-11-16T12:10:00Z', lang: 'en',
    name: 'Omar Sample', company: 'Fictional Developments Ltd.', role: 'Operations Director', email: 'omar.sample@example.com',
    phone: '+966 50 000 0103', projects: '6-10', contactVia: ['call'], departments: ['property', 'legal'],
    message: 'We would like a walkthrough for our operations team.', status: 'contacted',
    note: 'Called the sample number; waiting for the proposed days.', handledBy: OPERATOR, handledAt: '2026-11-16T13:00:00Z',
    updatedAt: '2026-11-16T13:00:00Z', handledByEmail: 'owner@example.test',
  },
  {
    id: '00000000-0000-4000-8000-000000000b04', number: 103, receivedAt: '2026-11-15T09:30:00Z', lang: 'ar',
    name: 'ريم الافتراضية', company: 'مشاريع المثال الافتراضية', role: 'مديرة المشاريع', email: 'reem.example@example.com',
    phone: '05 0000 0104', projects: '1-2', contactVia: ['whatsapp', 'call'], departments: ['projects', 'hr'],
    message: 'نرغب في عرض لإدارة المشاريع والوحدات.', status: 'meeting_set',
    note: 'اجتماع تجريبي في 19 نوفمبر.', handledBy: OPERATOR, handledAt: '2026-11-15T10:00:00Z',
    updatedAt: '2026-11-15T10:00:00Z', handledByEmail: 'owner@example.test',
  },
  {
    id: '00000000-0000-4000-8000-000000000b05', number: 102, receivedAt: '2026-11-14T07:15:00Z', lang: 'en',
    name: 'Lina Demo', company: 'Demo Property Group', role: null, email: 'lina.demo@example.com',
    phone: null, projects: '10+', contactVia: [], departments: ['portals', 'brokers'],
    message: null, status: 'closed', note: 'Sample meeting completed.',
    handledBy: OPERATOR, handledAt: '2026-11-14T11:00:00Z', updatedAt: '2026-11-14T11:00:00Z', handledByEmail: 'owner@example.test',
  },
  {
    id: '00000000-0000-4000-8000-000000000b06', number: 101, receivedAt: '2026-11-13T04:00:00Z', lang: 'ar',
    name: 'إعلان تجريبي', company: 'شركة إعلانات افتراضية', role: null, email: 'spam.sample@example.com',
    phone: null, projects: '1-2', contactVia: [], departments: [],
    message: 'رسالة تسويقية تجريبية غير مطلوبة.', status: 'spam', note: null,
    handledBy: OPERATOR, handledAt: '2026-11-13T04:05:00Z', updatedAt: '2026-11-13T04:05:00Z', handledByEmail: 'owner@example.test',
  },
];

export function createFakeHqSource(options: { keys?: string[]; failWith?: { code: string; message: string } } = {}): HqSource {
  const keys = options.keys ?? ['hq.products.view', 'hq.products.discuss', 'hq.products.plan', 'hq.products.build', 'hq.products.check', 'hq.products.dashboard', 'hq.products.manage', 'hq.clients.view', 'hq.switches.manage', 'hq.prices.view', 'hq.prices.manage', 'hq.wallet.view', 'hq.tickets.view', 'hq.tickets.manage', 'hq.requests.view', 'hq.requests.manage', 'hq.audit.view', 'hq.jobs.view', 'hq.jobs.manage', 'hq.applications.view', 'hq.applications.manage', 'hq.dev.use', 'hq.goals.manage', 'hq.users.manage', 'fleet.view', 'hq.sales.view', 'hq.sales.manage', 'hq.sales.brokers.view', 'hq.sales.brokers.manage', 'hq.sales.visits', 'hq.sales.visits.all', 'hq.sales.visits.plan_all', 'hq.sales.followups'];
  const prices: { item: string; period: Period; amountSar: number | null; from: string }[] = [];
  const users: HqUser[] = [
    { id: OPERATOR, email: 'owner@example.test', active: true, addedAt: '2026-11-13T05:00:00Z', lastSignInAt: new Date().toISOString(), keys: [...keys].sort() },
    { id: '00000000-0000-4000-8000-000000000998', email: 'support@example.test', name: 'Sample Support', phone: '+966551234567', active: true, addedAt: '2026-11-20T09:00:00Z', lastSignInAt: '2026-11-25T08:15:00Z', keys: ['hq.clients.view', 'hq.tickets.manage', 'hq.tickets.view'] },
    { id: '00000000-0000-4000-8000-000000000997', email: 'former@example.test', active: false, addedAt: '2026-11-14T09:00:00Z', lastSignInAt: null, keys: ['hq.dev.use'] },
  ];
  const names = (list: string[]) => list.map((key) => {
    const p = PERMISSIONS.find((entry) => entry.key === key);
    return { key, en: p?.labelEn ?? null, ar: p?.labelAr ?? null };
  });
  // The hq-users Edge Function in sample mode: the same refusals, kept in memory.
  const me: { email: string; name: string | null; phone: string | null } = { email: 'owner@example.test', name: null, phone: null };
  const usersFunction = (body: Record<string, unknown>) => {
    const fail = (error: string) => ({ data: null, error: { context: { json: async () => ({ error }) } } });
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 10 || new TextEncoder().encode(password).length > 72) return fail('weak_password');
    if (body.op === 'create') {
      if (!keys.includes('hq.users.manage')) return fail('permission_required');
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('invalid_email');
      const chosen = Array.isArray(body.keys) ? [...new Set(body.keys as string[])] : [];
      if (chosen.some((k) => !PERMISSIONS.some((p) => p.key === k))) return fail('invalid_keys');
      const existing = users.find((u) => u.email === email);
      if (existing?.active) return fail('email_taken');
      const user: HqUser = existing ?? { id: crypto.randomUUID(), email, active: true, addedAt: new Date().toISOString(), lastSignInAt: null, keys: [] };
      user.active = true;
      user.keys = chosen.sort();
      if (!existing) users.push(user);
      log('hq_user_add', null, { user: user.id, email, keys: names(user.keys) });
      return { data: { result: structuredClone(user) }, error: null };
    }
    if (body.op === 'password') {
      const target = body.userId === undefined ? OPERATOR : body.userId;
      if (target !== OPERATOR && !keys.includes('hq.users.manage')) return fail('permission_required');
      const person = users.find((u) => u.id === target);
      if (target === OPERATOR ? !person?.active : !person) return fail(target === OPERATOR ? 'permission_required' : 'user_not_found');
      log('hq_user_password', null, { user: target, email: users.find((u) => u.id === target)!.email, own: target === OPERATOR });
      return { data: { result: { ok: true } }, error: null };
    }
    if (body.op === 'email') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('invalid_email');
      // Sample mode: the current password is «sample-password».
      if (password !== 'sample-password') return fail('wrong_password');
      if (users.some((u) => u.email === email && u.id !== OPERATOR)) return fail('email_taken');
      log('hq_user_email', null, { from: me.email, to: email, own: true });
      me.email = email;
      const self = users.find((u) => u.id === OPERATOR);
      if (self) self.email = email;
      return { data: { result: { email } }, error: null };
    }
    return fail('unknown_operation');
  };
  const requests = WEBSITE_REQUESTS.map((request) => ({ ...request, contactVia: [...request.contactVia], departments: [...request.departments] }));
  const requestStatuses: WebsiteRequestStatus[] = ['new', 'contacted', 'meeting_set', 'closed', 'spam'];
  const switches = new Map<string, { enabled: boolean; reason: string; updatedAt: string; pushedAt: string | null }>([
    ['sample-developer-a/sales', { enabled: true, reason: 'وُقّع العقد', updatedAt: '2026-11-10T09:00:00Z', pushedAt: '2026-11-10T09:05:00Z' }],
    ['sample-developer-a/marketing', { enabled: true, reason: 'طلب العميل التسويق', updatedAt: '2026-11-11T09:00:00Z', pushedAt: '2026-11-11T09:05:00Z' }],
    ['sample-developer-a/ai_summary', { enabled: true, reason: 'تجربة لمدة شهر', updatedAt: '2026-11-13T05:00:00Z', pushedAt: null }],
  ]);
  const tickets: (HqTicketDetail['ticket'] & { updated_at: string })[] = [
    {
      id: '00000000-0000-4000-8000-0000000000a1', number: 1, slug: 'sample-developer-a', title: 'لوحة المبيعات لا تظهر العملاء الجدد',
      priority: 'urgent', status: 'open', channel: 'whatsapp', requester_name: 'مستخدم تجريبي', requester_contact: '+12025550101',
      opened_at: '2026-11-13T06:30:00Z', first_answer_at: null, closed_at: null, clientNameAr: 'شركة نموذجية أ',
      clientNameEn: 'Sample Developer A', updated_at: '2026-11-13T06:30:00Z',
    },
    {
      id: '00000000-0000-4000-8000-0000000000a2', number: 2, slug: 'sample-developer-a', title: 'استفسار عن إضافة خط واتساب',
      priority: 'normal', status: 'waiting_client', channel: 'email', requester_name: 'مستخدمة تجريبية', requester_contact: 'demo@example.test',
      opened_at: '2026-11-12T10:00:00Z', first_answer_at: '2026-11-12T11:00:00Z', closed_at: null, clientNameAr: 'شركة نموذجية أ',
      clientNameEn: 'Sample Developer A', updated_at: '2026-11-12T11:00:00Z',
    },
    {
      id: '00000000-0000-4000-8000-0000000000a3', number: 3, slug: 'sample-developer-c', title: 'طلب إعادة تفعيل الحساب',
      priority: 'high', status: 'waiting_wassel', channel: 'phone', requester_name: null, requester_contact: null,
      opened_at: '2026-11-11T08:00:00Z', first_answer_at: '2026-11-11T09:00:00Z', closed_at: null, clientNameAr: 'شركة نموذجية ج',
      clientNameEn: 'Sample Developer C', updated_at: '2026-11-11T09:30:00Z',
    },
  ];
  const messages: HqTicketDetail['messages'][number][] & { ticketId?: string }[] = [];
  const messageTicket = new Map<number, string>();
  let nextMessage = 1;
  const addMessage = (ticketId: string, body: string, fromClient: boolean, internal: boolean, at = new Date().toISOString()) => {
    const id = nextMessage++;
    messages.push({ id, at, author: fromClient ? 'client' : OPERATOR, authorEmail: fromClient ? null : 'owner@example.test', fromClient, internal, body });
    messageTicket.set(id, ticketId);
  };
  addMessage(tickets[0]!.id, 'العملاء الذين أُضيفوا اليوم لا يظهرون في اللوحة.', true, false, '2026-11-13T06:30:00Z');
  addMessage(tickets[1]!.id, 'كيف نضيف خط واتساب ثانياً؟', true, false, '2026-11-12T10:00:00Z');
  addMessage(tickets[1]!.id, 'من الإعدادات ثم واتساب ثم إضافة خط. يمكننا مساعدتك في مكالمة.', false, false, '2026-11-12T11:00:00Z');
  addMessage(tickets[2]!.id, 'نرغب في إعادة تفعيل الحساب بعد السداد.', true, false, '2026-11-11T08:00:00Z');
  const audit: HqAuditRow[] = [
    { id: 1, at: '2026-11-13T05:00:00Z', actor: OPERATOR, actorEmail: 'owner@example.test', action: 'hq_switch_set', slug: 'sample-developer-a', clientNameAr: 'شركة نموذجية أ', clientNameEn: 'Sample Developer A', detail: { item: 'ai_summary', nameAr: 'ملخص العميل بالذكاء الاصطناعي', nameEn: 'AI client summary', before: null, after: true, reason: 'تجربة لمدة شهر' } },
  ];

  const refuse = (code: string): RpcResult => ({ data: null, error: { code: 'P0001', message: code } });
  const denied = (key: string): RpcResult => ({ data: null, error: { code: '42501', message: 'permission_required', details: key } });
  const log = (action: string, slug: string | null, detail: Record<string, unknown>) => {
    const client = CLIENTS.find((entry) => entry.slug === slug);
    const item = CATALOGUE.find((entry) => entry.item === detail.item);
    audit.unshift({ id: audit.length + 1, at: new Date().toISOString(), actor: OPERATOR, actorEmail: 'owner@example.test', action, slug,
      clientNameAr: client?.nameAr ?? null, clientNameEn: client?.nameEn ?? null,
      detail: item ? { ...detail, nameAr: item.nameAr, nameEn: item.nameEn } : detail });
  };
  const companyOn = (slug: string, item: Item) => slug === 'sample-developer-a' && item.item === 'marketing' ? false : item.sale !== 'pilot';
  const priceNow = (item: string, period: Period) => {
    const today = riyadhToday();
    return prices.filter((p) => p.item === item && p.period === period && p.from <= today)
      .sort((a, b) => b.from.localeCompare(a.from))[0]?.amountSar ?? null;
  };
  const ticketRow = (t: typeof tickets[number]): HqTicketRow => ({
    id: t.id, number: t.number, slug: t.slug, clientNameAr: t.clientNameAr, clientNameEn: t.clientNameEn, title: t.title,
    priority: t.priority, status: t.status, channel: t.channel, openedAt: t.opened_at, updatedAt: t.updated_at,
    firstAnswerAt: t.first_answer_at, closedAt: t.closed_at,
  });
  const order: Record<TicketPriority, number> = { urgent: 1, high: 2, normal: 3, low: 4 };

  const jobs: Job[] = [{ id: '00000000-0000-4000-8000-000000000801', slug: 'sample-role', title_ar: 'وظيفة نموذجية — مبيعات تقنية', title_en: 'Sample role — Technology sales', body_ar: 'وصف وظيفة نموذجية للاختبار فقط. لا تمثل هذه البيانات وظيفة منشورة.', body_en: 'Sample role for offline testing only. This is not a published opportunity.', fields: defaultFields, status: 'draft', version: 1 }];
  const applications: Application[] = [{ id: '00000000-0000-4000-8000-000000000802', number: 1, name: 'متقدم نموذجي', email: 'candidate@example.invalid', phone: '+966500000001', lang: 'ar', received_at: '2026-11-17T00:00:00Z', answers: { experience: 'خبرة مبيعات نموذجية للاختبار', relationships: 'علاقات عقارية افتراضية للاختبار فقط', technical: 'عروض أنظمة رقمية نموذجية', profile: '' }, files: [{field_id:'cv',name:'sample-cv.pdf',path:'sample/cv.pdf',size:28}], job_snapshot: structuredClone(jobs[0]!), status:'new',note:'',version:1 }];
  const handlers: Record<string, (args: Record<string, any>) => RpcResult> = {
    hq_jobs_list: () => keys.includes('hq.jobs.view') ? { data: jobs.map(j => structuredClone(j)), error: null } : denied('hq.jobs.view'),
    hq_job_save: ({ p_job, p_version }) => {
      if (!keys.includes('hq.jobs.manage')) return denied('hq.jobs.manage');
      const next = structuredClone(p_job) as Job;
      const index = jobs.findIndex(j => j.id === next.id);
      if (index >= 0 && jobs[index]!.version !== p_version) return refuse('version_conflict');
      next.id ??= crypto.randomUUID(); next.version = (Number(p_version) || 0) + 1;
      if (next.status === 'published') next.published_at ??= new Date().toISOString();
      if (index >= 0) jobs[index] = next; else jobs.push(next);
      return { data: next, error: null };
    },
    hq_job_applications: ({p_job_id}) => keys.includes('hq.applications.view') ? { data: p_job_id===jobs[0]!.id?applications.map(a=>structuredClone(a)):[], error: null } : denied('hq.applications.view'),
    hq_application_update: ({p_id,p_status,p_note,p_version}) => {
      if(!keys.includes('hq.applications.manage')) return denied('hq.applications.manage');
      const a=applications.find(a=>a.id===p_id);if(!a||a.version!==p_version)return refuse('version_conflict');
      a.status=String(p_status);a.note=String(p_note);a.version++;return {data:structuredClone(a),error:null};
    },
    hq_me: () => ({ data: { operator: true, switchedOff: false, email: me.email, name: me.name, phone: me.phone, aal: 'aal1', secondFactorRequired: false, keys } satisfies HqMe, error: null }),
    hq_my_account_save: ({ p_name, p_phone }) => {
      const name = String(p_name ?? '').trim().replace(/\s+/g, ' ') || null;
      if (name && (name.length < 2 || name.length > 80)) return refuse('invalid_name');
      const digits = String(p_phone ?? '').replace(/[\s\-().]/g, '');
      let phone: string | null = null;
      if (/^05\d{8}$/.test(digits)) phone = `+966${digits.slice(1)}`;
      else if (/^5\d{8}$/.test(digits)) phone = `+966${digits}`;
      else if (/^00[1-9]\d{7,14}$/.test(digits)) phone = `+${digits.slice(2)}`;
      else if (/^\+[1-9]\d{7,14}$/.test(digits)) phone = digits;
      else if (/^[1-9]\d{10,14}$/.test(digits)) phone = `+${digits}`;
      else if (digits) return refuse('invalid_phone');
      me.name = name; me.phone = phone;
      const own = users.find((u) => u.id === OPERATOR);
      if (own) { own.name = name; own.phone = phone; }
      return { data: { name, phone }, error: null };
    },
    hq_permissions: () => keys.includes('hq.users.manage') ? { data: PERMISSIONS.map((p) => ({ ...p })), error: null } : denied('hq.users.manage'),
    hq_users: () => keys.includes('hq.users.manage')
      ? { data: [...users].sort((a, b) => Number(b.active) - Number(a.active) || a.email.localeCompare(b.email)).map((u) => structuredClone(u)), error: null }
      : denied('hq.users.manage'),
    hq_user_access: ({ p_user, p_keys, p_active }) => {
      if (!keys.includes('hq.users.manage')) return denied('hq.users.manage');
      const user = users.find((u) => u.id === p_user);
      if (!user) return refuse('user_not_found');
      const next = [...new Set((p_keys ?? []) as string[])];
      if (next.some((k) => !PERMISSIONS.some((p) => p.key === k))) return refuse('invalid_keys');
      if (user.id === OPERATOR && (!p_active || !next.includes('hq.users.manage'))) return refuse('cannot_lock_yourself_out');
      const before = user.keys;
      const wasActive = user.active;
      user.active = Boolean(p_active);
      user.keys = next.sort();
      if (wasActive !== user.active) log(user.active ? 'hq_user_switched_on' : 'hq_user_switched_off', null, { user: user.id, email: user.email });
      const added = user.keys.filter((k) => !before.includes(k));
      const removed = before.filter((k) => !user.keys.includes(k));
      if (added.length || removed.length) log('hq_user_access', null, { user: user.id, email: user.email, added: names(added), removed: names(removed) });
      return { data: structuredClone(user), error: null };
    },
    hq_clients: () => {
      if (!keys.includes('hq.clients.view')) return denied('hq.clients.view');
      return { data: CLIENTS.map((client) => ({
        ...client,
        wallet: keys.includes('hq.wallet.view') ? client.wallet : null,
        openTickets: tickets.filter((t) => t.slug === client.slug && t.status !== 'closed').length,
        urgentTickets: tickets.filter((t) => t.slug === client.slug && t.status !== 'closed' && t.priority === 'urgent').length,
        switchesPending: [...switches.entries()].filter(([key, s]) => key.startsWith(`${client.slug}/`) && !s.pushedAt).length,
        switchesDiffer: CATALOGUE.filter(switchable).filter((item) => {
          const s = switches.get(`${client.slug}/${item.item}`);
          return s?.pushedAt && s.enabled !== companyOn(client.slug, item);
        }).length,
      })), error: null };
    },
    hq_client: ({ p_slug }) => {
      if (!keys.includes('hq.clients.view')) return denied('hq.clients.view');
      const client = CLIENTS.find((entry) => entry.slug === p_slug);
      if (!client) return refuse('client_not_found');
      const switchRows: HqSwitch[] = CATALOGUE.filter(switchable).map(({ walletService: _wallet, switchable: _switchable, ...item }) => {
        const s = switches.get(`${p_slug}/${item.item}`);
        return { ...item, enabled: s?.enabled ?? null, reason: s?.reason ?? null, updatedAt: s?.updatedAt ?? null,
          pushedAt: s?.pushedAt ?? null, pending: Boolean(s && !s.pushedAt), companyOn: companyOn(String(p_slug), item) };
      });
      return { data: {
        client: { slug: client.slug, nameEn: client.nameEn, nameAr: client.nameAr, status: client.status, ring: client.ring,
          edition: client.edition, origin: client.origin, createdAt: '2026-11-01T09:00:00Z' },
        switches: switchRows,
        modulesAt: '2026-11-13T06:00:00Z',
        walletAllowed: keys.includes('hq.wallet.view'),
        wallet: keys.includes('hq.wallet.view') && client.wallet ? { at: client.wallet.at, summary: {
          mode: client.wallet.mode ?? undefined, state: client.wallet.state ?? undefined, available_sar: client.wallet.availableSar ?? 0,
          owed_sar: client.wallet.owedSar ?? 0, balance_sar: (client.wallet.availableSar ?? 0) + 200, held_sar: 0, floor_sar: 200,
          included_sar: 0, recent_topups: [{ method: 'transfer', net_sar: 5000, gross_sar: 5750, status: 'paid', paid_at: '2026-11-05T10:00:00Z' }],
        } } : null,
        tickets: keys.includes('hq.tickets.view') ? tickets.filter((t) => t.slug === p_slug).map(ticketRow) : null,
      }, error: null };
    },
    hq_switch_set: ({ p_slug, p_item, p_enabled, p_reason }) => {
      if (!keys.includes('hq.switches.manage')) return denied('hq.switches.manage');
      if (String(p_reason ?? '').trim().length < 3) return refuse('reason_required');
      const target = CATALOGUE.find((entry) => entry.item === p_item);
      if (!target) return refuse('item_not_found');
      if (!switchable(target)) return refuse('item_not_switchable');
      const key = `${p_slug}/${p_item}`;
      const before = switches.get(key)?.enabled ?? null;
      switches.set(key, { enabled: Boolean(p_enabled), reason: String(p_reason).trim(), updatedAt: new Date().toISOString(), pushedAt: null });
      log('hq_switch_set', p_slug, { item: p_item, before, after: p_enabled, reason: p_reason });
      return { data: { ok: true }, error: null };
    },
    hq_catalogue: () => {
      if (!keys.includes('hq.prices.view')) return denied('hq.prices.view');
      const today = riyadhToday();
      return { data: CATALOGUE.map((item) => ({
        ...item,
        prices: { year: priceNow(item.item, 'year'), month: priceNow(item.item, 'month'), once: priceNow(item.item, 'once') },
        upcoming: prices.filter((p) => p.item === item.item && p.from > today).map((p) => ({ period: p.period, amountSar: p.amountSar, from: p.from })),
      })) satisfies HqCatalogueItem[], error: null };
    },
    hq_price_set: ({ p_item, p_period, p_amount_sar, p_from }) => {
      if (!keys.includes('hq.prices.manage')) return denied('hq.prices.manage');
      if (p_from < riyadhToday()) return refuse('from_in_past');
      if (p_amount_sar !== null && (p_amount_sar < 0 || Math.round(p_amount_sar * 100) !== p_amount_sar * 100)) return refuse('invalid_amount');
      const target = CATALOGUE.find((entry) => entry.item === p_item);
      if (!target) return refuse('item_not_found');
      if (target.walletService) {
        if (p_period !== 'month') return refuse('wallet_price_monthly_only');
        if (!/-01$/.test(String(p_from)) || p_from <= riyadhToday()) return refuse('wallet_price_starts_on_first');
        if (p_amount_sar === null) return refuse('wallet_price_required');
      }
      const before = priceNow(p_item, p_period as Period);
      const existing = prices.findIndex((p) => p.item === p_item && p.period === p_period && p.from === p_from);
      const row = { item: p_item, period: p_period as Period, amountSar: p_amount_sar, from: p_from };
      if (existing >= 0) prices[existing] = row; else prices.push(row);
      log('hq_price_set', null, { item: p_item, period: p_period, before, after: p_amount_sar, from: p_from });
      return { data: { ok: true }, error: null };
    },
    hq_tickets: ({ p_status }) => {
      if (!keys.includes('hq.tickets.view')) return denied('hq.tickets.view');
      const rows = tickets.filter((t) => (p_status === null || p_status === 'active') ? t.status !== 'closed' : t.status === p_status);
      return { data: rows.sort((a, b) => order[a.priority] - order[b.priority] || a.opened_at.localeCompare(b.opened_at)).map(ticketRow), error: null };
    },
    hq_ticket: ({ p_id }) => {
      if (!keys.includes('hq.tickets.view')) return denied('hq.tickets.view');
      const ticket = tickets.find((t) => t.id === p_id);
      if (!ticket) return refuse('ticket_not_found');
      return { data: { ticket, messages: messages.filter((m) => messageTicket.get(m.id) === p_id) } satisfies HqTicketDetail, error: null };
    },
    hq_ticket_open: ({ p_slug, p_title, p_priority, p_channel, p_requester_name, p_requester_contact, p_body }) => {
      if (!keys.includes('hq.tickets.manage')) return denied('hq.tickets.manage');
      const client = CLIENTS.find((entry) => entry.slug === p_slug);
      if (!client) return refuse('client_not_found');
      const now = new Date().toISOString();
      const id = `00000000-0000-4000-8000-${String(tickets.length + 1).padStart(12, '0')}`;
      tickets.push({ id, number: tickets.length + 1, slug: p_slug, title: p_title, priority: p_priority, status: 'open', channel: p_channel,
        requester_name: p_requester_name, requester_contact: p_requester_contact, opened_at: now, first_answer_at: null, closed_at: null,
        clientNameAr: client.nameAr, clientNameEn: client.nameEn, updated_at: now });
      addMessage(id, p_body, p_channel !== 'wassel', false);
      log('hq_ticket_open', p_slug, { ticket: id, priority: p_priority });
      return { data: id, error: null };
    },
    hq_ticket_reply: ({ p_id, p_body, p_internal, p_from_client }) => {
      if (!keys.includes('hq.tickets.manage')) return denied('hq.tickets.manage');
      const ticket = tickets.find((t) => t.id === p_id);
      if (!ticket) return refuse('ticket_not_found');
      if (ticket.status === 'closed') return refuse('ticket_closed');
      addMessage(p_id, p_body, Boolean(p_from_client), Boolean(p_internal));
      ticket.updated_at = new Date().toISOString();
      if (!p_internal && !p_from_client && !ticket.first_answer_at) ticket.first_answer_at = ticket.updated_at;
      if (!p_internal) ticket.status = p_from_client ? 'waiting_wassel' : 'waiting_client';
      return { data: null, error: null };
    },
    hq_ticket_update: ({ p_id, p_status, p_priority }) => {
      if (!keys.includes('hq.tickets.manage')) return denied('hq.tickets.manage');
      const ticket = tickets.find((t) => t.id === p_id);
      if (!ticket) return refuse('ticket_not_found');
      const before = { status: ticket.status, priority: ticket.priority };
      if (p_status) ticket.status = p_status as TicketStatus;
      if (p_priority) ticket.priority = p_priority as TicketPriority;
      ticket.closed_at = ticket.status === 'closed' ? (ticket.closed_at ?? new Date().toISOString()) : null;
      ticket.updated_at = new Date().toISOString();
      log('hq_ticket_update', ticket.slug, { ticket: p_id, before, after: { status: ticket.status, priority: ticket.priority } });
      return { data: null, error: null };
    },
    hq_website_requests: ({ p_status = null }) => {
      if (!keys.includes('hq.requests.view')) return denied('hq.requests.view');
      if (p_status !== null && !['all', ...requestStatuses].includes(p_status)) return refuse('invalid_status');
      const counts = Object.fromEntries(requestStatuses.map((status) => [status, requests.filter((request) => request.status === status).length])) as HqWebsiteRequests['counts'];
      const items = requests.filter((request) => p_status === null ? request.status !== 'spam' : p_status === 'all' || request.status === p_status)
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.number - a.number).slice(0, 500);
      return { data: { counts, items } satisfies HqWebsiteRequests, error: null };
    },
    hq_website_request_update: ({ p_id, p_status, p_note }) => {
      if (!keys.includes('hq.requests.manage')) return denied('hq.requests.manage');
      if (p_status !== null && !requestStatuses.includes(p_status)) return refuse('invalid_status');
      if (p_note !== null && String(p_note).trim().length > 2000) return refuse('invalid_note');
      const request = requests.find((item) => item.id === p_id);
      if (!request) return refuse('request_not_found');
      const before = request.status;
      if (p_status !== null) request.status = p_status as WebsiteRequestStatus;
      if (p_note !== null) request.note = String(p_note).trim() || null;
      request.handledBy = OPERATOR;
      request.handledByEmail = 'owner@example.test';
      request.handledAt = new Date().toISOString();
      request.updatedAt = request.handledAt;
      log('website_request_updated', null, { number: request.number, before, after: request.status });
      return { data: { ok: true, id: request.id, number: request.number, status: request.status }, error: null };
    },
    hq_website_request_delete: ({ p_id, p_reason }) => {
      if (!keys.includes('hq.requests.manage')) return denied('hq.requests.manage');
      if (!['data_deletion', 'spam', 'test', 'duplicate'].includes(p_reason)) return refuse('invalid_reason');
      const index = requests.findIndex((item) => item.id === p_id);
      if (index < 0) return refuse('request_not_found');
      const [request] = requests.splice(index, 1);
      log('website_request_deleted', null, { number: request!.number, reason: p_reason });
      return { data: { ok: true, id: p_id, number: request!.number, deleted: true }, error: null };
    },
    hq_audit_log: () => keys.includes('hq.audit.view') ? { data: audit, error: null } : denied('hq.audit.view'),
  };

  // The development space runs the real control chain on an in-page PGlite, loaded only when first used.
  let devFake: Promise<DevFake> | null = null;
  const devSpace = () => (devFake ??= import('./devFake').then(({ createDevFake }) => createDevFake(keys)));
  const applicationFiles = { download: async (path: string) => keys.includes('hq.applications.view') && path==='sample/cv.pdf' ? {data:new Blob(['%PDF-1.7\nSynthetic CV fixture'],{type:'application/pdf'}),error:null} : {data:null,error:new Error('permission_required')} };
  // The development space's bucket and the sales area's (company files and voice notes), on the same in-page chain.
  const filesIn = (bucket: 'hq-dev' | 'hq-sales') => ({
    upload: async (path: string, file: Blob) => (await devSpace()).storageFor(bucket).upload(path, file),
    remove: async (paths: string[]) => (await devSpace()).storageFor(bucket).remove(paths),
    download: async (path: string) => (await devSpace()).storageFor(bucket).download(path),
    createSignedUrls: async (paths: string[], seconds: number) => (await devSpace()).storageFor(bucket).createSignedUrls(paths, seconds),
  });
  const devFiles = filesIn('hq-dev');
  const salesFiles = filesIn('hq-sales');

  return {
    storage: { from: (bucket: string) => (bucket === 'hq-dev' ? devFiles : bucket === 'hq-sales' ? salesFiles : applicationFiles) },
    functions: { invoke: async (name: string, invokeOptions: { body: Record<string, unknown> }) => name === 'hq-users'
      ? usersFunction(invokeOptions.body)
      : (await devSpace()).functions.invoke(name, invokeOptions) },
    async rpc(name, args = {}) {
      if (options.failWith) return { data: null, error: options.failWith };
      // The development space and sales run the real control chain on the in-page PGlite (devFake.ts).
      if (name === 'hq_products' || name.startsWith('hq_dev') || name.startsWith('hq_sales_')) return (await devSpace()).rpc(name, args);
      const handler = handlers[name];
      return handler ? handler(args) : { data: null, error: { code: 'P0001', message: 'unknown_request' } };
    },
  };
}
