/**
 * DEV-only synthetic answers for the Plans section and Home's approvals and agent log (marketing-workspace-preview.html):
 * an annual plan, a launch with its stages, a season with its shares, this month's plan gathering the others, and an agent
 * draft for next month; one request waiting, one decided; three agent entries. No requests leave the page.
 */
import {
  setPlansPreviewRpc, type AgentEntry, type ApprovalRequest, type PlanChange, type PlanFile, type PlanItem, type PlanKind, type PlanStage, type PlanSummary, type PlanWarning,
} from '@/lib/marketingPlans';

if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CLIENT = 'a1000000-0000-4000-8000-000000000001';
const P1 = uuid(1), P2 = uuid(2), P3 = uuid(3);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date();
const y = today.getUTCFullYear(), m = today.getUTCMonth();
const on = (month: number, day: number) => iso(new Date(Date.UTC(y, m + month, day)));
const end = (month: number) => iso(new Date(Date.UTC(y, m + month + 1, 0)));
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

const ANNUAL = uuid(500), LAUNCH = uuid(501), SEASON = uuid(502), MONTH = uuid(503), NEXT = uuid(504);
const base = (id: string, kind: PlanKind, name: string | null, starts_on: string, ends_on: string, extra: Partial<PlanSummary> = {}): PlanSummary => ({
  id, kind, name, status: 'draft', starts_on, ends_on, month: kind === 'monthly' ? starts_on : null, parent_id: null, project_id: null, project_ids: [], project_name: null,
  goal: {}, budget: null, idea: null, cadence: {}, themes: [], version: 1, approved_version: null, drafted_by_agent: false, mkt_client_id: CLIENT, mkt_identity_id: null,
  created_at: at(20), updated_at: at(2), approved_at: null, archived_at: null, committed: 0, allocated: null, spent: null, counts: { posts: 0, campaigns: 0, items: 0 }, request: null, ...extra,
});

const plans: Record<string, PlanSummary> = {
  [ANNUAL]: base(ANNUAL, 'annual', `خطة ${y + 1}`, `${y + 1}-01-01`, `${y + 1}-12-31`, { status: 'approved', version: 2, approved_version: 2, approved_at: at(10), budget: 1_200_000, allocated: 650_000,
    project_ids: [P1, P2, P3], goal: { text: 'رفع الحجوزات الموقّعة 30% على مشاريع الشركة الثلاثة' } }),
  [LAUNCH]: base(LAUNCH, 'launch', 'إطلاق مشروع الواحة', on(1, 10), on(4, 30), { status: 'approved', version: 3, approved_version: 3, approved_at: at(5), budget: 400_000, committed: 310_000, spent: 42_500,
    parent_id: ANNUAL, project_id: P1, project_name: 'مشروع الواحة', idea: 'الواحة: سكن هادئ قريب من كل شيء. نبدأ بقائمة اهتمام ثم نفتح البيع بأسعار الإطلاق.',
    goal: { text: '120 حجزًا موقّعًا في الأشهر الأربعة الأولى' }, counts: { posts: 14, campaigns: 2, items: 6 } }),
  [SEASON]: base(SEASON, 'seasonal', 'عروض رمضان', on(2, 8), on(3, 20), { status: 'pending', version: 1, budget: 250_000, committed: 180_000, parent_id: ANNUAL, project_ids: [P2, P3],
    idea: 'دفعة أولى مخفّضة طوال رمضان على الوحدات الجاهزة، مع زيارات مسائية للموقع.', counts: { posts: 6, campaigns: 1, items: 3 },
    request: { id: uuid(700), status: 'waiting', requested_at: at(1) } }),
  [MONTH]: base(MONTH, 'monthly', null, on(0, 1), end(0), { status: 'approved', version: 1, approved_version: 1, approved_at: at(12), budget: 35_000, committed: 18_000,
    cadence: { instagram: 4, tiktok: 3, snapchat: 2 }, themes: [{ theme: 'أسئلة المشترين', how_often: 'أسبوعيًا', about: 'إجابات قصيرة عن الدفعات والتسليم' }, { theme: 'من الموقع', how_often: 'مرتين في الشهر' }],
    counts: { posts: 9, campaigns: 0, items: 1 } }),
  [NEXT]: base(NEXT, 'monthly', null, on(1, 1), end(1), { drafted_by_agent: true, cadence: { instagram: 4, tiktok: 3 }, themes: [{ theme: 'العدّ التنازلي للإطلاق', how_often: 'أسبوعيًا' }] }),
};

const stages: PlanStage[] = [
  { id: uuid(510), plan_id: LAUNCH, ord: 1, name: 'التشويق', starts_on: on(1, 10), ends_on: on(1, 31), purpose: 'جمع قائمة اهتمام', budget: 60_000 },
  { id: uuid(511), plan_id: LAUNCH, ord: 2, name: 'الافتتاح', starts_on: on(2, 1), ends_on: on(2, 14), purpose: 'فتح البيع بأسعار الإطلاق', budget: 140_000 },
  { id: uuid(512), plan_id: LAUNCH, ord: 3, name: 'البيع المستمر', starts_on: on(2, 15), ends_on: on(4, 15), purpose: 'الفئات الأعلى طلبًا', budget: 170_000 },
  { id: uuid(513), plan_id: LAUNCH, ord: 4, name: 'الدفعة الأخيرة', starts_on: on(4, 16), ends_on: on(4, 30), purpose: null, budget: 30_000 },
];
const item = (n: number, plan: string, title: string, extra: Partial<PlanItem> = {}): PlanItem => ({
  id: uuid(n), plan_id: plan, stage_id: null, kind: 'post', title, starts_on: null, ends_on: null, channels: [], budget: null, spent: null, status: 'planned',
  project_id: null, content_id: null, campaign_id: null, note: null, linked_title: null, linked_status: null, ...extra,
});
const items: PlanItem[] = [
  item(520, LAUNCH, 'جولة مصورة في الوحدة النموذجية', { kind: 'shoot', stage_id: uuid(510), starts_on: on(1, 12), budget: 18_000, status: 'doing' }),
  item(521, LAUNCH, 'حملة قائمة الاهتمام', { kind: 'campaign', stage_id: uuid(510), starts_on: on(1, 15), ends_on: on(1, 31), budget: 55_000, campaign_id: uuid(30), linked_title: 'حملة قائمة الاهتمام' }),
  item(522, LAUNCH, 'يوم المعاينة في الموقع', { kind: 'event', stage_id: uuid(511), starts_on: on(2, 3), budget: 35_000 }),
  item(523, SEASON, 'زيارات مسائية', { kind: 'event', starts_on: on(2, 10), ends_on: on(3, 18), budget: 20_000 }),
  item(524, MONTH, 'تصوير الواجهات بعد التشطيب', { kind: 'shoot', starts_on: on(0, 18), budget: 8_000 }),
];
// Each plan's changes get their own ids (the plan's last digits), as the database gives them.
const changes = (plan: string): PlanChange[] => {
  const n = parseInt(plan.slice(-3), 10) * 10;
  return [
  { id: uuid(6000 + n), plan_id: plan, version: plans[plan]!.version, kind: plans[plan]!.status === 'approved' ? 'approved' : 'edited', summary: plans[plan]!.status === 'approved' ? 'approved' : 'dates,budget',
    reason: plans[plan]!.status === 'approved' ? null : 'تأخر تسليم المخططات أسبوعين', by_agent: false, by_name: 'ريم', by_name_en: 'Reem', at: at(2), has_snapshot: true },
  { id: uuid(6001 + n), plan_id: plan, version: 1, kind: plans[plan]!.drafted_by_agent ? 'suggested' : 'created', summary: plans[plan]!.drafted_by_agent ? 'agent_draft' : 'created', reason: null,
    by_agent: plans[plan]!.drafted_by_agent, by_name: plans[plan]!.drafted_by_agent ? null : 'ريم', by_name_en: plans[plan]!.drafted_by_agent ? null : 'Reem', at: at(20), has_snapshot: false },
  ];
};
const warnings: PlanWarning[] = [
  { kind: 'launch_overlap', plan_id: LAUNCH, other_id: SEASON, client_id: CLIENT, plan_name: 'إطلاق مشروع الواحة', other_name: 'عروض رمضان', other_from: on(2, 8), other_to: on(3, 20), date: on(2, 8), suggested: on(1, 3) },
  { kind: 'over_plan', plan_id: SEASON, client_id: CLIENT, plan_name: 'عروض رمضان', budget: 250_000, used: 265_000 },
];

const file = (id: string): PlanFile => {
  const p = plans[id]!;
  const own = items.filter((i) => i.plan_id === id);
  const monthly = p.kind === 'monthly';
  return {
    ...p,
    stages: stages.filter((s) => s.plan_id === id),
    shares: p.kind === 'seasonal' ? [{ id: uuid(530), plan_id: id, project_id: P2, project_name: 'مشروع النخيل', role: 'دفعة أولى مخفّضة على الوحدات الجاهزة', budget: 150_000 },
      { id: uuid(531), plan_id: id, project_id: P3, project_name: 'برج الريم', role: 'زيارات مسائية', budget: 100_000 }]
      : p.kind === 'annual' ? [{ id: uuid(532), plan_id: id, project_id: P1, project_name: 'مشروع الواحة', role: 'الإطلاق', budget: 500_000 },
        { id: uuid(533), plan_id: id, project_id: null, project_name: null, role: 'المحتوى باسم الشركة', budget: 120_000 }] : [],
    items: own,
    posts: monthly ? [] : [{ id: uuid(24), title: 'كاروسيل المزايا', at: `${on(1, 14)}T09:00:00Z`, project_id: P1, platforms: ['instagram'] }],
    campaigns: p.kind === 'launch' ? [{ id: uuid(30), name: 'حملة قائمة الاهتمام', starts_on: on(1, 15), ends_on: on(1, 31), budget: 55_000, status: 'draft', project_id: P1, spent: 12_500 }] : [],
    children: p.kind === 'annual' ? [plans[LAUNCH]!, plans[SEASON]!] : [],
    parent: p.parent_id ? { id: p.parent_id, name: plans[p.parent_id]!.name, budget: plans[p.parent_id]!.budget } : null,
    changes: changes(id),
    warnings: warnings.filter((w) => w.plan_id === id),
    gathered: !monthly ? null : {
      items: items.filter((i) => i.starts_on && i.starts_on.slice(0, 7) === p.starts_on.slice(0, 7)).map((i) => ({ ...i, plan_kind: plans[i.plan_id]!.kind, plan_name: plans[i.plan_id]!.name, plan_month: plans[i.plan_id]!.month })),
      posts: [
        { id: uuid(24), title: 'كاروسيل المزايا', at: `${on(0, 17)}T09:00:00Z`, project_id: P1, platforms: ['instagram'], plan_id: id, plan_kind: 'monthly', plan_name: null, plan_month: p.month },
        { id: uuid(21), title: 'ستوري الافتتاح', at: `${on(0, 21)}T15:00:00Z`, project_id: P1, platforms: ['snapchat'], plan_id: id, plan_kind: 'monthly', plan_name: null, plan_month: p.month },
        { id: uuid(25), title: 'منشور الدفعة الأولى', at: `${on(0, 24)}T12:00:00Z`, project_id: P2, platforms: ['instagram'], plan_id: null },
        { id: uuid(20), title: 'منشور الأسعار الجديدة', at: `${on(0, 9)}T10:00:00Z`, project_id: P1, platforms: ['tiktok'], plan_id: id, plan_kind: 'monthly', plan_name: null, plan_month: p.month },
      ],
      campaigns: [],
      spent: 6_200,
      published: { instagram: 7, tiktok: 4, snapchat: 9 },
    },
    batches: monthly && id === MONTH ? [{ id: uuid(540), name: planNameOf(p), starts_on: p.starts_on, ends_on: p.ends_on, created_at: at(12) }] : [],
    can: { manage: true, budget: true, suggest: true, approve: true },
  };
};
function planNameOf(p: PlanSummary) { return p.name ?? `خطة ${p.starts_on.slice(0, 7)}`; }

const request: ApprovalRequest = {
  id: uuid(700), subject: 'plan', subject_id: SEASON, title: 'عروض رمضان', summary: 'خطة الموسم كما اتفقنا، مع زيارات مسائية لبرج الريم.',
  scope: ['الفترة والميزانية: 250,000 ر.س', 'حصة مشروع النخيل وحصة برج الريم', '3 أعمال وحملة واحدة'], excludes: ['تصاميم الإعلانات: تُعتمد كل واحدة في مسار المحتوى'],
  reason: 'يبدأ رمضان بعد شهرين ونحتاج حجز الإعلانات مبكرًا', amount: 250_000, project_id: null, project_name: null, link: null, status: 'waiting', by_agent: false,
  requested_by: uuid(5), requested_by_name: 'ريم', requested_by_name_en: 'Reem', requested_at: at(1), decided_by: null, decided_by_name: null, decided_by_name_en: null, decided_at: null,
  decision_note: null, mkt_client_id: CLIENT, state: { path: true, steps: [{ who: 'role', name: 'مدير التسويق', name_en: 'Marketing manager', decision: 'approved', decided_by_name: 'سارة', decided_at: at(1) },
    { who: 'client', name: 'العميل', name_en: 'The client', decision: null }], next_step: 2, round: 1, can_decide: true },
  plan: { kind: 'seasonal', name: 'عروض رمضان', month: null, version: 1, budget: 250_000, starts_on: on(2, 8), ends_on: on(3, 20) },
};
const decided: ApprovalRequest = { ...request, id: uuid(701), subject: 'spend', subject_id: uuid(30), title: 'رفع ميزانية حملة قائمة الاهتمام', amount: 15_000, status: 'approved', plan: null,
  decided_by_name: 'سارة', decided_by_name_en: 'Sara', decided_at: at(3), decision_note: 'موافق لأسبوع واحد', state: { path: false, steps: [], can_decide: false } };

const log: AgentEntry[] = [
  { id: uuid(800), area: 'plans', outcome: 'proposed', summary_ar: 'اقترح خطة الشهر القادم', summary_en: 'Drafted next month’s plan', reason_ar: 'متوسط آخر 3 أشهر 4 منشورات أسبوعيًا على إنستغرام، والإطلاق يبدأ في الشهر نفسه.',
    reason_en: 'The last 3 months averaged 4 Instagram posts a week, and the launch starts that month.', subject: 'plan', subject_id: NEXT, project_id: null, project_name: null, request_id: null, request_status: null, link: `/m/plans/${NEXT}`, at: at(0.3), mkt_client_id: CLIENT },
  { id: uuid(801), area: 'plans', outcome: 'held', summary_ar: 'أوقف نقل خطة الإطلاق', summary_en: 'Held moving the launch plan', reason_ar: 'الإطلاق يتداخل مع عروض رمضان؛ نقله قرار لصاحب الخطة.',
    reason_en: 'The launch overlaps the Ramadan offers; moving it is the plan owner’s call.', subject: 'plan', subject_id: LAUNCH, project_id: P1, project_name: 'مشروع الواحة', request_id: null, request_status: null, link: `/m/plans/${LAUNCH}`, at: at(0.6), mkt_client_id: CLIENT },
  { id: uuid(802), area: 'campaigns', outcome: 'proposed', summary_ar: 'طلب رفع ميزانية حملة قائمة الاهتمام', summary_en: 'Asked to raise the interest-list campaign’s budget', reason_ar: 'تكلفة العميل المهتم أقل من الهدف بـ 22%.',
    reason_en: 'The cost per interested lead is 22% under target.', subject: 'spend', subject_id: uuid(30), project_id: P1, project_name: 'مشروع الواحة', request_id: uuid(701), request_status: 'approved', link: `/m/campaigns/${uuid(30)}`, at: at(3), mkt_client_id: CLIENT },
];

// Work sent back to the person viewing, with a note: one returned post, its name long and unbroken so a phone row must wrap it.
let returned = [{ id: uuid(900), title_ar: 'منشور افتتاح مشروع الواحة AlWahaGardenVillasOpeningReelFinalCutVertical2027', title_en: 'Al Waha opening post AlWahaGardenVillasOpeningReelFinalCutVertical2027',
  note: 'السعر في التصميم قديم؛ حدّثه إلى 1.2 مليون ثم أرسله.', url: '/m/content/' + uuid(901), at: at(0.2) }];

const wait = <T,>(v: T) => new Promise<T>((resolve) => setTimeout(() => resolve(structuredClone(v)), 120));
setPlansPreviewRpc(async (fn, args = {}) => {
  const p = (args.p ?? {}) as Record<string, unknown>;
  switch (fn) {
    case 'app_mkt_plans_list': return wait({ from: args.p_from, to: args.p_to, plans: Object.values(plans), warnings, changes: Object.keys(plans).flatMap((id) => changes(id).slice(0, 1).map((c) => ({ ...c, plan_kind: plans[id]!.kind, plan_name: plans[id]!.name, month: plans[id]!.month }))),
      can: { manage: true, budget: true, suggest: true, approve: true } });
    case 'app_mkt_plan_file': return wait(file(String(args.p_id)));
    case 'app_mkt_plan_version': return wait({ version: 2, kind: 'approved', at: at(10), snapshot: { ...file(LAUNCH), budget: 360_000, starts_on: on(1, 20) } });
    case 'app_mkt_approvals_inbox': return wait({ waiting: plans[SEASON]!.status === 'pending' ? [request] : [], decided: [decided], me: uuid(4) });
    case 'app_mkt_returned_mine': return wait(returned);
    case 'app_mkt_returned_done': returned = returned.filter((r) => r.id !== args.p_id); return wait({ ok: true });
    case 'app_mkt_agent_log_list': {
      const mine = args.p_project ? log.filter((e) => e.project_id === args.p_project) : log;
      return wait({ entries: args.p_before ? [] : mine, since_yesterday: mine.length });
    }
    case 'app_mkt_plan_client_projects': {
      // Slow on purpose, so a screen that waits for it is seen waiting: the company's own client owns every project, the
      // agency client only the second.
      const given = (args.p_projects ?? []) as string[];
      await new Promise((resolve) => setTimeout(resolve, 900));
      return wait(args.p_client === 'c-self' ? given : given.filter((id) => id === P2));
    }
    case 'app_mkt_plan_move': {
      const plan = plans[String(args.p_id)]!; const shift = (Date.parse(String(args.p_starts_on)) - Date.parse(plan.starts_on)) / 86_400_000;
      plan.starts_on = String(args.p_starts_on); plan.ends_on = iso(new Date(Date.parse(plan.ends_on) + shift * 86_400_000)); return wait(file(plan.id));
    }
    case 'app_mkt_approval_request_decide': plans[SEASON]!.status = args.p_decision === 'approved' ? 'approved' : 'changes'; return wait(request);
    case 'app_mkt_plan_send': plans[String(args.p_id)]!.status = 'pending'; return wait(request);
    case 'app_mkt_plan_save': {
      if (p.id && plans[String(p.id)]) { Object.assign(plans[String(p.id)]!, p); return wait(file(String(p.id))); }
      const id = uuid(550 + Object.keys(plans).length);
      plans[id] = base(id, (p.kind as PlanKind) ?? 'seasonal', (p.name as string) ?? null, String(p.starts_on ?? p.month ?? on(1, 1)), String(p.ends_on ?? end(1)));
      return wait(file(id));
    }
    default: return wait({ ok: true });
  }
});
