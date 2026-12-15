/**
 * Development-only sample data for Marketing «السوق» (docs/marketing/market.md), answered in memory by replacing the
 * marketApi calls (and the Marketing clients read, when asked). Nothing reaches Supabase or any network. The names are
 * invented; no real company is described.
 */
import { marketingClientsApi, useMarketingClientsStore, type MarketingClient, type MarketingClientsMe } from '@/lib/marketingClients';
import {
  marketApi, type Competitor, type CompetitorFile, type CompetitorProject, type IndicatorRow, type MarketCan, type MarketSource,
  type Observation, type Opportunity, type OpportunityList,
} from '@/lib/marketWatch';

if (!import.meta.env.DEV) throw new Error('The Market fixture is development-only.');

export interface MarketFixtureOptions {
  /** 'view': sees everything, changes nothing. */
  access?: 'all' | 'view';
  /** Every read fails, or never ends. */
  state?: 'failed' | 'loading' | null;
  /** No competitors, opportunities or figures: the empty states. */
  empty?: boolean;
  /** Every save is refused. */
  saveFails?: boolean;
  /** Replace the Marketing clients read too (a preview with no clients of its own); 'single': the company alone, no picker. */
  clients?: boolean | 'single';
}

const daysAgo = (n: number) => { const d = new Date(Date.now() - n * 86_400_000); return d.toISOString().slice(0, 10); };
const at = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const SELF = 'c-self';
const OTHER = 'c-amwaj';

const SOURCES: MarketSource[] = [
  { key: 'competitor_website', name_ar: 'موقع المنافس وحساباته العامة', name_en: 'The competitor’s website and public accounts', access: 'manual', covers: ['price', 'message', 'offer', 'launch', 'ad'], url: null,
    how_ar: 'تزور الموقع أو المنشور العام بنفسك، وتسجّل ما رأيته مع رابط الصفحة.', how_en: 'Visit the site or public post yourself and record what you saw with the page link.', in_use: true, sort: 10 },
  { key: 'meta_ad_library', name_ar: 'مكتبة إعلانات ميتا', name_en: 'Meta Ad Library', access: 'manual', covers: ['ad', 'message', 'offer', 'price'], url: 'https://www.facebook.com/ads/library/',
    how_ar: 'تفتح صفحة المنافس في المكتبة، وتسجّل الإعلان النشط مع رابطه.', how_en: 'Open the competitor’s page in the library and record the active ad with its link.', in_use: true, sort: 20 },
  { key: 'field_visit', name_ar: 'زيارة أو معرض', name_en: 'A visit or an exhibition', access: 'manual', covers: ['price', 'offer', 'message', 'launch', 'ad'], url: null,
    how_ar: 'ما رآه أحد الفريق بنفسه في مكتب مبيعات أو معرض أو لوحة إعلانية.', how_en: 'What someone on the team saw in person at a sales office, an exhibition or a billboard.', in_use: true, sort: 60 },
  { key: 'rega_indicators', name_ar: 'منصة المؤشرات العقارية', name_en: 'Real Estate Indicators platform (REGA)', access: 'manual', covers: ['indicator'], url: 'https://rei.rega.gov.sa/',
    how_ar: 'متوسط سعر المتر وعدد الصفقات والإيجارات في الحي.', how_en: 'Average price per metre, deal counts and rents in a district.', in_use: true, sort: 90 },
  { key: 'moj_open_data', name_ar: 'البيانات المفتوحة لوزارة العدل', name_en: 'Ministry of Justice open data', access: 'open_data', covers: ['indicator'], url: 'https://moj.gov.sa/English/opendata/Pages/OpenDataPolicy.aspx',
    how_ar: 'إحصاءات الصكوك والصفقات، تُستورد دون أي تعديل.', how_en: 'Deed and deal statistics, imported with no change at all.', in_use: true, sort: 110 },
  { key: 'paseetah', name_ar: 'بسيطة', name_en: 'Paseetah', access: 'manual', covers: ['indicator'], url: null,
    how_ar: 'لا تُستعمل: شروطها تقصر بياناتها على الاستعمال الشخصي الداخلي.', how_en: 'Not used: its terms limit its data to personal internal use.', in_use: false, sort: 230 },
];

const competitor = (id: string, name_ar: string, name_en: string | null, extra: Partial<Competitor> = {}): Competitor => ({
  id, client_id: SELF, name_ar, name_en, kind: 'developer', website: 'https://example.test', accounts: [{ platform: 'instagram', url: 'https://instagram.com/example.test' }],
  cities: ['الرياض'], licence: null, note: null, archived_at: null, created_at: at(40), projects: 0, observations_30: 0, last_seen_on: null,
  price_from: null, ads_30: 0, open_opportunities: 0, competes_with: [], ...extra,
});

export function installMarketFixture(options: MarketFixtureOptions = {}) {
  const view = options.access === 'view';
  const can: MarketCan = {
    competitors_view: true, competitors_manage: !view, observations_add: !view, opportunities_view: true, opportunities_add: !view,
    opportunities_decide: !view, settings: !view, indicators_view: true, indicators_add: !view, make_content: !view, make_campaign: !view, change_plan: !view,
  };
  let competitors: Competitor[] = options.empty ? [] : [
    competitor('k1', 'السهم للتطوير العقاري', 'Alsahm Development', { projects: 2, observations_30: 4, last_seen_on: daysAgo(2), price_from: 780000, ads_30: 2, open_opportunities: 2, competes_with: ['p1'] }),
    competitor('k2', 'الواحة العمرانية', null, { kind: 'marketer', cities: ['الرياض', 'الخبر'], projects: 1, observations_30: 1, last_seen_on: daysAgo(12), price_from: 1150000, ads_30: 1, open_opportunities: 1, competes_with: ['p2'] }),
    competitor('k3', 'مسكن الأفق', 'Ufuq Homes', { projects: 0, last_seen_on: daysAgo(64) }),
    competitor('k4', 'أمواج الشرقية', null, { client_id: OTHER, cities: ['الدمام'] }),
  ];
  const archived: Competitor[] = options.empty ? [] : [competitor('k9', 'رواسي القديمة', null, { archived_at: at(20) })];

  const projects: CompetitorProject[] = [
    { id: 'kp1', name: 'السهم ريزيدنس', city: 'الرياض', district: 'النرجس', unit_types: ['شقق', 'تاون هاوس'], stage: 'off_plan', licence: 'W-2026-0412', url: 'https://example.test/residence',
      note: null, archived_at: null, our_projects: [{ id: 'p1', name: 'المثال هايتس' }],
      latest_price: { price_from: 780000, price_to: 1350000, price_per_metre: 6400, observed_on: daysAgo(2) },
      district_price_per_metre: { value: 6900, period_end: daysAgo(80), source_key: 'rega_indicators' },
      prices: [{ observed_on: daysAgo(70), price_from: 850000 }, { observed_on: daysAgo(35), price_from: 820000 }, { observed_on: daysAgo(2), price_from: 780000 }] },
    { id: 'kp2', name: 'السهم فيلاز', city: 'الرياض', district: 'الملقا', unit_types: ['فلل'], stage: 'building', licence: null, url: null, note: 'تسليم متوقع نهاية 2027',
      archived_at: null, our_projects: [], latest_price: null, district_price_per_metre: null, prices: [] },
  ];
  const observations: Observation[] = [
    { id: 'o1', kind: 'price', observed_on: daysAgo(2), channel: 'website', project_id: 'kp1', project_name: 'السهم ريزيدنس', price_from: 780000, price_to: 1350000, price_per_metre: 6400,
      unit_type: 'شقة 3 غرف', message: null, offer: null, ad_licence: null, ad_last_seen: null, source_key: 'competitor_website', source_url: 'https://example.test/residence/prices',
      note: null, recorded_by_name_ar: 'سارة القحطاني', recorded_by_name_en: 'Sara Alqahtani', created_at: at(2), mine: true },
    { id: 'o2', kind: 'ad', observed_on: daysAgo(5), channel: 'meta', project_id: 'kp1', project_name: 'السهم ريزيدنس', price_from: null, price_to: null, price_per_metre: null, unit_type: null,
      message: 'شقتك في شمال الرياض بدفعة أولى 5% فقط. احجز الآن قبل نفاد الوحدات.', offer: 'دفعة أولى 5%', ad_licence: '7200012345', ad_last_seen: daysAgo(1),
      source_key: 'meta_ad_library', source_url: 'https://www.facebook.com/ads/library/?id=000', note: null, recorded_by_name_ar: 'فهد العتيبي', recorded_by_name_en: 'Fahad Alotaibi', created_at: at(5), mine: false },
    { id: 'o3', kind: 'offer', observed_on: daysAgo(9), channel: 'exhibition', project_id: null, project_name: null, price_from: null, price_to: null, price_per_metre: null, unit_type: null,
      message: null, offer: 'إعفاء من ضريبة التصرفات العقارية لأول 20 وحدة', ad_licence: null, ad_last_seen: null, source_key: 'field_visit', source_url: null,
      note: 'في معرض سيتي سكيب', recorded_by_name_ar: 'سارة القحطاني', recorded_by_name_en: 'Sara Alqahtani', created_at: at(9), mine: true },
  ];

  const opportunity = (o: Partial<Opportunity> & Pick<Opportunity, 'id' | 'kind' | 'action'>): Opportunity => ({
    client_id: SELF, facts: {}, title: null, created_at: at(1), why: null, project_id: 'p1', project_name: 'المثال هايتس', competitor_id: 'k1', competitor_name: 'السهم للتطوير العقاري',
    proposal: {}, status: 'open', origin: 'agent', decided_at: null, decided_by_name_ar: null, decided_by_name_en: null, decision_note: null, result_subject: null, result_id: null, ...o,
  });
  let opportunities: Opportunity[] = options.empty ? [] : [
    opportunity({ id: 'op1', kind: 'competitor_cheaper', action: 'content',
      facts: { competitor: 'السهم للتطوير العقاري', competitor_project: 'السهم ريزيدنس', our_project: 'المثال هايتس', their_from: 780000, our_from: 910000, gap_pct: 14.3 },
      proposal: { purpose: 'organic', focus: 'ما يحصل عليه المشتري في المثال هايتس مقابل سعره: الموقع والمساحات والتشطيب وما يشمله السعر.',
        writer_note: 'رصدنا مشروعًا منافسًا قريبًا يبدأ بسعر أقل. لا نذكر المنافس بالاسم ولا نعد بخصم لم يُعتمد.' } }),
    opportunity({ id: 'op2', kind: 'price_change', action: 'plan', created_at: at(2),
      facts: { competitor: 'السهم للتطوير العقاري', competitor_project: 'السهم ريزيدنس', old_from: 820000, new_from: 780000, change_pct: -4.9 },
      proposal: { change: 'غيّرت شركة السهم للتطوير العقاري سعر مشروع Alsahm Residence من 820,000 ر.س إلى 780,000 ر.س (-4.9%). راجع رسائل الخطة وميزانيتها للمشاريع التي تنافسه، ولا تُغيَّر أسعارنا إلا بقرار من الإدارة.' } }),
    opportunity({ id: 'op3', kind: 'competitor_launch', action: 'campaign', created_at: at(4), competitor_id: 'k2', competitor_name: 'الواحة العمرانية',
      facts: { competitor: 'الواحة العمرانية', competitor_project: 'الواحة جاردنز', district: 'الياسمين' },
      proposal: { name: 'حضور أمام إطلاق الواحة جاردنز', objective: 'leads', audience: 'المهتمون بحي الياسمين', note: 'حملة قصيرة تذكّر المهتمين بمشروعنا في الفترة نفسها، بلا مقارنة بالاسم.' } }),
  ];
  let dismissedList: Opportunity[] = [];
  const done: Opportunity[] = options.empty ? [] : [
    opportunity({ id: 'op8', kind: 'manual', action: 'content', origin: 'person', title: 'معرض المنافس الأسبوع القادم', status: 'done', decided_at: at(3),
      decided_by_name_ar: 'سارة القحطاني', decided_by_name_en: 'Sara Alqahtani', result_subject: 'writing_card', result_id: 'card-1' }),
  ];

  const places = options.empty ? [] : [
    { city: 'الرياض', district: 'النرجس', latest: {
      sale_price_per_metre: { value: 6900, period_start: daysAgo(170), period_end: daysAgo(80), property_type: 'شقة سكنية', source_key: 'rega_indicators' },
      deals_count: { value: 412, period_start: daysAgo(170), period_end: daysAgo(80), property_type: null, source_key: 'moj_open_data' } } },
    { city: 'الرياض', district: 'الملقا', latest: {
      sale_price_per_metre: { value: 8150, period_start: daysAgo(170), period_end: daysAgo(80), property_type: null, source_key: 'rega_indicators' },
      rent_average: { value: 72000, period_start: daysAgo(170), period_end: daysAgo(80), property_type: 'شقة سكنية', source_key: 'rega_indicators' } } },
    { city: 'الدمام', district: null, latest: { price_index: { value: 104.6, period_start: daysAgo(260), period_end: daysAgo(170), property_type: null, source_key: 'moj_open_data' } } },
  ];
  const rows: IndicatorRow[] = [
    { id: 'i1', city: 'الرياض', district: 'النرجس', property_type: 'شقة سكنية', measure: 'sale_price_per_metre', value: 6900, period_start: daysAgo(170), period_end: daysAgo(80),
      source_key: 'rega_indicators', source_url: 'https://rei.rega.gov.sa/', batch_id: 'b1', created_at: at(10), mine: true },
    { id: 'i2', city: 'الرياض', district: 'النرجس', property_type: null, measure: 'deals_count', value: 412, period_start: daysAgo(170), period_end: daysAgo(80),
      source_key: 'moj_open_data', source_url: null, batch_id: 'b2', created_at: at(10), mine: true },
  ];

  const wait = <T,>(value: () => T) => new Promise<T>((resolve, reject) => {
    if (options.state === 'loading') return;
    setTimeout(() => (options.state === 'failed' ? reject(new Error('preview_failed')) : resolve(value())), 120);
  });
  const save = <T,>(value: () => T) => new Promise<T>((resolve, reject) => setTimeout(() => (options.saveFails
    ? reject(new Error('market_source_link: Add the link to where you saw it')) : resolve(value())), 250));
  const scope = (clientId: string | null) => (c: { client_id: string }) => !clientId || c.client_id === clientId;
  const our = [{ id: 'p1', name: 'المثال هايتس', city: 'الرياض', district: 'النرجس', client_id: SELF }, { id: 'p2', name: 'حدائق المثال', city: 'الرياض', district: 'الملقا', client_id: SELF },
    { id: 'p3', name: 'مساكن المثال الجديدة', city: 'جدة', district: 'الشاطئ', client_id: SELF }];

  Object.assign(marketApi, {
    competitors: (clientId: string | null, isArchived = false) => wait(() => {
      const list = (isArchived ? archived : competitors).filter(scope(clientId));
      const live = competitors.filter(scope(clientId));
      return { can, competitors: list, figures: { competitors: live.length, observations_30: live.reduce((n, c) => n + c.observations_30, 0),
        ads_30: live.reduce((n, c) => n + c.ads_30, 0), open_opportunities: opportunities.filter(scope(clientId)).length, archived: archived.filter(scope(clientId)).length },
        our_project_options: our };
    }),
    competitorFile: (id: string) => wait(() => {
      const c = [...competitors, ...archived].find((x) => x.id === id);
      if (!c) throw new Error('market_competitor_missing: No such competitor');
      const mine = id === 'k1';
      return { ...c, can, project_list: mine ? projects : [], observation_list: mine ? observations : [], our_project_options: our,
        opportunities: opportunities.filter((o) => o.competitor_id === id) } as CompetitorFile;
    }),
    saveCompetitor: (p: Record<string, unknown>) => save(() => {
      const made = competitor(`k${competitors.length + 10}`, String(p.name_ar || p.name_en), (p.name_en as string) || null);
      competitors = [made, ...competitors];
      return made;
    }),
    archiveCompetitor: (id: string) => save(() => competitors.find((c) => c.id === id)!),
    saveProject: () => save(() => projects[0]!),
    addObservation: () => save(() => ({ id: 'new' })),
    removeObservation: () => save(() => ({})),
    scan: () => wait(() => ({ looked: 1, found: 0 })),
    opportunities: (clientId: string | null, status: string) => wait((): OpportunityList => {
      const open = opportunities.filter(scope(clientId));
      const list = status === 'open' ? open : status === 'done' ? done : dismissedList;
      return { can, opportunities: list,
        counts: { open: open.length, content: open.filter((o) => o.action === 'content').length, campaign: open.filter((o) => o.action === 'campaign').length,
          plan: open.filter((o) => o.action === 'plan').length, done: done.length, dismissed: dismissedList.length },
        settings: clientId ? { client_id: clientId, agent_on: true, price_gap_pct: 10, price_change_pct: 5, quiet_days: 30, recent_days: 30, scanned_at: at(0) } : null,
        our_project_options: our, competitor_options: competitors.map((c) => ({ id: c.id, name: c.name_ar ?? '', client_id: c.client_id })),
        plan_options: [{ id: 'plan1', name: 'خطة يناير', starts_on: daysAgo(-17), ends_on: daysAgo(-47), client_id: SELF }] };
    }),
    addOpportunity: () => save(() => opportunities[0]!),
    dismissOpportunity: (id: string, dismissed: boolean) => save(() => {
      // A dismissed opportunity waits in its own list, from which it can be opened again.
      if (dismissed) {
        const o = opportunities.find((x) => x.id === id)!;
        opportunities = opportunities.filter((x) => x.id !== id);
        dismissedList = [{ ...o, status: 'dismissed', decided_at: at(0), decided_by_name_ar: 'سارة', decided_by_name_en: 'Sara' } as Opportunity, ...dismissedList];
        return dismissedList[0]!;
      }
      const o = dismissedList.find((x) => x.id === id)!;
      dismissedList = dismissedList.filter((x) => x.id !== id);
      opportunities = [{ ...o, status: 'open', decided_at: null } as Opportunity, ...opportunities];
      return opportunities[0]!;
    }),
    approveOpportunity: (id: string) => save(() => {
      const o = opportunities.find((x) => x.id === id)!;
      opportunities = opportunities.filter((x) => x.id !== id);
      return { ...o, status: 'done', result_subject: o.action === 'content' ? 'writing_card' : o.action === 'campaign' ? 'campaign' : 'plan' } as Opportunity;
    }),
    saveSettings: () => save(() => ({})),
    sources: () => wait(() => SOURCES),
    indicators: (city: string | null) => wait(() => ({ can, places, rows: city ? rows : [] })),
    addIndicators: (r: unknown[]) => save(() => ({ batch_id: 'b9', added: r.length })),
    removeIndicators: () => save(() => ({ changed: 1 })),
  });

  if (options.clients) {
    const client = (id: string, name_ar: string, is_default: boolean): MarketingClient => ({
      id, is_default, name_ar, name_en: null, status: 'active', sales_source: 'wassel', note: null, created_at: at(30),
      writing_profile_id: null, design_profile_id: null, brochure_profile_id: null, identities: [],
    });
    const single = options.clients === 'single';
    const me: MarketingClientsMe = { default_client_id: SELF, has_agency_clients: !single, agency_clients_open: true, scope: 'all',
      can: { manage: false, staff: false, publishing: false, approvals: false, client_answer: false },
      clients: [client(SELF, 'شركة المثال العقارية', true), ...(single ? [] : [client(OTHER, 'أمواج للتطوير', false)])] };
    if (single) competitors = competitors.filter((c) => c.client_id === SELF);
    Object.assign(marketingClientsApi, { me: () => Promise.resolve(me) });
    useMarketingClientsStore.getState().reset();
  }
}
