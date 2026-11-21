/**
 * Labelled sample data for the HR design preview (My HR and People on the standard). Nothing here is a real person:
 * names say «تجريبي» / "Sample", numbers are E-9xx, phones and IBANs are made up. The stand-in HrApi keeps its own
 * state, so the screens' actions (ask for leave, cancel, record time, correct, mark an item done, add or edit a
 * person, papers) change what is shown, as the database would. Built per page load from the preview's query.
 */
import { PAGE_IDS, workspacePageGrant } from '@/lib/access/pages';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { CaseTask, Employee, HrApi, LeaveRequest, Row } from '@/lib/hr/api';

export type HrScreen = 'my' | 'people' | 'availability' | 'jobs' | 'time-leave' | 'today' | 'access' | 'pay' | 'settings';
export type HrRole = 'employee' | 'manager' | 'line';
export type HrFixtureStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

export interface HrFixtureOptions {
  screen: HrScreen;
  role: HrRole;
  status: HrFixtureStatus;
  /** 'save': every change is refused, as when the connection drops. 'link': uploads work, attaching them is refused. */
  fail?: string | null;
  now?: Date;
}

export const ME = 'sample-user';

const ROLE_KEYS: Record<HrRole, Array<[string, GrantScope]>> = {
  manager: ['hr.today.view', 'hr.people.view', 'hr.people.manage', 'hr.people.sensitive', 'hr.people.health', 'hr.cases.manage',
    'hr.leave.request', 'hr.leave.validate', 'hr.time.record', 'hr.history.view'].map((k) => [k, 'all']),
  line: [['hr.today.view', 'team'], ['hr.people.view', 'team'], ['hr.leave.approve', 'team'], ['hr.leave.request', 'all'], ['hr.time.record', 'all']],
  employee: [['hr.today.view', 'own'], ['hr.people.view', 'own'], ['hr.leave.request', 'all'], ['hr.time.record', 'all']],
};

export function buildHrAccess(role: HrRole, status: HrFixtureStatus): MyAccess {
  const permissions = status === 'no-access' ? {} : Object.fromEntries(ROLE_KEYS[role]);
  return {
    user_id: ME, is_owner: false, kinds: [], model_grants: [],
    workspaces: [{ id: 'sample-hr', kind: 'hr', name_en: 'HR', name_ar: 'الموارد البشرية', member: true, can_configure: false, permissions }],
  } as unknown as MyAccess;
}

export function buildHrProfiles(access: MyAccess) {
  return [{ id: 'sample-profile', name: 'Sample', is_admin: false, permissions: {},
    page_access: Object.fromEntries(PAGE_IDS.map((id) => [id, workspacePageGrant(access, id)])) }];
}

const never = <T,>() => new Promise<T>(() => undefined);

export function buildHrApi({ screen, role, status, fail, now = new Date() }: HrFixtureOptions): HrApi {
  const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const at = (n: number) => new Date(now.getTime() + n * 3_600_000).toISOString();
  const person = (id: string, name: string, nameEn = name) => ({ id, name, name_en: nameEn });
  const brief = (e: Employee) => ({ id: e.id, employee_number: e.employee_number, name: e.name, name_ar: e.name_ar, name_en: e.name_en, status: e.status });
  const hr = role === 'manager';

  const emp = (id: string, num: string, ar: string, en: string, statusValue: Employee['status'], extra: Partial<Employee> = {}): Employee => ({
    id, employee_number: num, name: ar, name_ar: ar, name_en: en, status: statusValue, employer: 'شركة تجريبية للتطوير', job_title: 'مهندس موقع', department: 'المشاريع',
    email: `${num.toLowerCase()}@example.test`, phone: '0550000101', manager: null, has_sign_in: true, service_start: '2023-03-01', version: 1, is_me: false, ...extra,
  });
  const MGR = emp('e10', 'E-910', 'مدير تجريبي', 'Sample Manager', 'active', { job_title: 'مدير المشاريع', is_me: role === 'line' });
  const mgrBrief = brief(MGR);
  let people: Employee[] = [
    emp('e1', 'E-901', 'سارة تجريبية', 'Sara Sample', 'leaving', { manager: mgrBrief }),
    emp('e2', 'E-902', 'فهد تجريبي', 'Fahad Sample', 'active', { manager: mgrBrief, is_me: role === 'employee' }),
    emp('e3', 'E-903', 'نورة تجريبية', 'Noura Sample', 'active', { manager: mgrBrief, job_title: 'محاسبة', department: 'المالية', phone: '0550000103' }),
    emp('e5', 'E-905', 'منضم تجريبي باسم طويل جداً ليلتف على شاشة الهاتف', 'A sample joiner whose name is long enough to wrap on a phone', 'joining',
      { manager: mgrBrief, has_sign_in: false, service_start: null, phone: null, job_title: 'مشرف موقع' }),
    emp('e6', 'E-906', 'خالد تجريبي', 'Khalid Sample', 'left', { manager: mgrBrief, has_sign_in: false }),
    MGR,
  ];
  const ME_EMP = people.find((p) => p.id === (role === 'line' ? 'e10' : 'e2'))!;

  const leaveRow = (id: string, e: Employee, type: string, ar: string, en: string, from: number, to: number, statusValue: LeaveRequest['status'], full = true): LeaveRequest => ({
    id, employee: brief(e), category: type === 'annual' ? 'annual' : 'other', starts_on: day(from), ends_on: day(to), days: to - from + 1, status: statusValue, version: 1, full,
    ...(full ? { type_key: type, type_name_ar: ar, type_name_en: en, pay: 'full', pay_split: { full: to - from + 1 }, reason: null, warnings: [],
      files: type === 'sick' ? [{ id: 'lf1', file_id: 'f-sick', name: 'تقرير-طبي-تجريبي.pdf' }] : [] } : {}),
    approved_by: statusValue === 'requested' ? null : person('u10', 'مدير تجريبي', 'Sample Manager'), validated_by: null,
    can: { approve: false, reject: false, validate: false, cancel: (statusValue === 'requested' || statusValue === 'approved') && from > 0 },
  });
  let myLeave: LeaveRequest[] = [
    leaveRow('l1', ME_EMP, 'annual', 'الإجازة السنوية', 'Annual leave', 10, 12, 'requested'),
    leaveRow('l2', ME_EMP, 'sick', 'الإجازة المرضية', 'Sick leave', -20, -18, 'validated'),
  ];
  let myTime: Row[] = [
    { id: 'te1', work_date: day(-1), kind: 'work', minutes: 420, original_minutes: 480, status: 'approved', corrections: [{ id: 'c1', status: 'approved', to_minutes: 420 }] },
    { id: 'te2', work_date: day(-2), kind: 'work', minutes: 480, original_minutes: 480, status: 'recorded', corrections: [] },
    { id: 'te3', work_date: day(-3), kind: 'overtime', minutes: 90, original_minutes: 90, status: 'recorded', corrections: [{ id: 'c2', status: 'requested', to_minutes: 120 }] },
  ];
  const task = (id: string, ar: string, en: string, due: number | null, extra: Partial<CaseTask> = {}) => ({
    id, key: id, title_ar: ar, title_en: en, required: true, needs_evidence: false, link: 'none', owner: person(ME, 'مستخدم تجريبي'), due_on: due === null ? null : day(due),
    status: 'open', done: false, via: 'manual', done_by: null, done_at: null, note: null, mine: true, files: [], handoff: null,
    case: { id: 'c1', kind: 'joining', target_date: day(14), employee: brief(people[3]!) }, ...extra,
  });
  let myTasks: Row[] = [
    task('k2', 'تسليم الأجهزة والعهد للمنضم', 'Hand the equipment to the joiner', 5, { needs_evidence: true }),
    task('k1', 'تجهيز مكتب المنضم', 'Prepare the joiner\'s desk', -3),
  ];

  const leaveTypes: Row[] = [
    ['annual', 'الإجازة السنوية', 'Annual leave', 'full', {}], ['sick', 'الإجازة المرضية', 'Sick leave', 'tiered', { proof_required: true }],
    ['marriage', 'إجازة الزواج', 'Marriage leave', 'full', {}], ['bereavement', 'إجازة الوفاة', 'Bereavement leave', 'full', { event_required: true }],
    ['birth', 'إجازة المولود', 'Birth of a child', 'full', { event_required: true }], ['exam', 'إجازة الامتحان', 'Exam leave', 'full', {}],
    ['hajj', 'إجازة الحج', 'Hajj leave', 'full', {}], ['unpaid', 'إجازة بدون أجر', 'Unpaid leave', 'none', {}],
  ].map(([key, ar, en, pay, rules]) => ({ key, name_ar: ar, name_en: en, pay, rules, active: true, version: 1, article: '109',
    conditions_ar: 'شروط تجريبية لهذا النوع.', conditions_en: 'Sample conditions for this type.' }));

  const balance = { year_start: '2026-03-01', year_end: '2027-02-28', entitlement: 21, adjustments: 0, used: 1, balance: 20, pending: 3, available: 17 };
  const files: Record<string, Row[]> = {
    e2: [{ id: 'hf1', file_id: 'f-id', kind: 'identity', name: 'صورة-الهوية-تجريبية.pdf' }, { id: 'hf2', file_id: 'f-health', kind: 'health', name: 'تقرير-طبي-تجريبي-باسم-طويل-2026.pdf' }],
  };
  const history: Row[] = [
    { at: at(-2), by: person('u-hr', 'مسؤول موارد بشرية تجريبي', 'Sample HR officer'), action: 'sensitive_changed', details: { fields: ['basic_salary', 'iban'] }, reason: null },
    { at: at(-30), by: person('u-hr', 'مسؤول موارد بشرية تجريبي', 'Sample HR officer'), action: 'created', details: {}, reason: null },
  ];

  const refused = () => Promise.reject(new Error('Failed to fetch'));
  const uploads = { count: 0 };
  if (typeof window !== 'undefined') (window as unknown as { hrPreviewUploads: typeof uploads }).hrPreviewUploads = uploads;
  const change = async <T,>(fn: () => T): Promise<T> => {
    if (fail === 'save') return refused() as Promise<T>;
    return fn();
  };
  const loadGate = <T,>(fn: () => T): Promise<T> => {
    if (status === 'loading') return never<T>();
    if (status === 'failed') return refused() as Promise<T>;
    if (status === 'no-access') return Promise.reject(new Error('permission_required: hr.people.view'));
    return Promise.resolve(fn());
  };
  const visible = () => (role === 'employee' ? people.filter((p) => p.is_me) : role === 'line' ? people.filter((p) => p.manager?.id === 'e10' || p.id === 'e10') : people);

  const api: HrApi = {
    today: async () => ({}),
    settings: async () => ({}),
    saveSettings: async () => ({}),
    leaveTypes: async () => leaveTypes,
    saveLeaveType: async () => ({}),
    people: (filters) => loadGate(() => {
      const q = String(filters.q ?? '').trim().toLowerCase();
      const st = filters.status ? String(filters.status) : null;
      const rows = status === 'empty' ? [] : visible().filter((p) => (st ? p.status === st : p.status !== 'left' || Boolean(filters.include_left))
        && (!q || [p.employee_number, p.name_ar, p.name_en, p.job_title, p.department, p.email, p.phone].join(' ').toLowerCase().includes(q)));
      return { people: rows, can: { manage: hr, sensitive: hr, cases: hr } };
    }),
    person: async (id) => {
      const p = people.find((x) => x.id === id);
      if (!p || !visible().some((x) => x.id === id)) throw new Error('not_found: employee');
      return {
        ...p, notes: hr ? 'سجل تجريبي للمعاينة.' : null, sign_in: hr && p.has_sign_in ? person('u2', `${p.name_en} (sample)`) : null,
        periods: [{ id: 'pr1', starts_on: '2023-03-01', ends_on: null, job: { id: 'j1', number: 'J-901', title: 'مهندس موقع' } }],
        assignments: [{ id: 'a1', project: { id: 'pj', name: 'برج تجريبي' }, building: null, role: 'مهندس موقع', from_date: day(-30), to_date: null }],
        leave: id === ME_EMP.id ? myLeave.map((l) => ({ ...l, full: hr || l.full })) : [leaveRow('lx', p, 'annual', 'الإجازة السنوية', 'Annual leave', 4, 6, 'approved', hr)],
        balance, cases: hr ? [{ id: 'c1', kind: 'joining', status: 'open', target_date: day(14) }].filter(() => p.status === 'joining') : null,
        files: hr ? files[id] ?? [] : [],
        can: { edit: hr, sensitive: hr, health: hr, cases: hr, history: hr },
        ...(hr ? { sensitive: { basic_salary: '12500.00', allowances: [{ name_ar: 'سكن', name_en: 'Housing', amount: '3125.00' }], bank_name: 'بنك تجريبي', iban: `SA${'0'.repeat(22)}`,
          id_type: 'iqama', id_number: '2000000901', id_expiry: day(30), nationality: 'تجريبية', version: 1,
          terms: [{ id: 't1', version: 1, effective_from: '2023-03-01', file_id: 'f-terms' }] } } : {}),
      };
    },
    savePerson: (id, _version, fields) => change(() => {
      if (id) {
        people = people.map((p) => (p.id === id ? { ...p, ...fields, manager: people.find((m) => m.id === fields.manager_id) ? brief(people.find((m) => m.id === fields.manager_id)!) : null, version: p.version + 1 } as Employee : p));
        return { id };
      }
      const created = emp(`e${people.length + 20}`, String(fields.employee_number), String(fields.name_ar || fields.name_en || 'موظف تجريبي'), String(fields.name_en || fields.name_ar || 'Sample'),
        fields.status === 'active' ? 'active' : 'joining', { has_sign_in: Boolean(fields.user_id), job_title: String(fields.job_title ?? ''), department: String(fields.department ?? '') });
      people = [...people, created];
      return { id: created.id };
    }),
    saveSensitive: () => change(() => ({ id: 'sensitive' })),
    addFile: (employee, kind, file) => (fail === 'link' ? refused() as never : change(() => {
      files[employee] = [...(files[employee] ?? []), { id: `hf-${file}`, file_id: file, kind, name: `مستند-تجريبي-${(files[employee]?.length ?? 0) + 1}.pdf` }];
      return { id: file };
    })),
    removeFile: (id) => change(() => {
      for (const key of Object.keys(files)) files[key] = files[key]!.filter((f) => f.id !== id);
      return { id };
    }),
    staff: async () => [{ id: 'u2', name: 'فهد تجريبي', name_en: 'Fahad Sample', email: 'fahad@example.test', employee_id: 'e2' },
      { id: 'u9', name: 'مستخدم جديد تجريبي', name_en: 'New sample user', email: 'new@example.test', employee_id: null }],
    places: async () => ({ projects: [{ id: 'pj', name: 'برج تجريبي' }, { id: 'pj2', name: 'مجمع تجريبي' }], buildings: [] }),
    jobs: async () => ({ jobs: [], can: {} }),
    jobAction: async () => ({}),
    cases: async () => ({ cases: [] }),
    caseGet: async () => { throw new Error('not_found: checklist'); },
    caseAction: (action, payload) => (fail === 'link' ? refused() as never : change(() => {
      if (action === 'task_done') myTasks = myTasks.filter((t) => t.id !== payload.task_id);
      if (action === 'open' && payload.kind === 'leaving') people = people.map((p) => (p.id === payload.employee_id ? { ...p, status: 'leaving' } : p));
      return { id: 'case' } as never;
    })),
    accessRequests: async () => [],
    accessAnswer: async () => ({}),
    recordEvidence: async () => ({}),
    assignments: async () => ({ assignments: [], can: {} }),
    assignmentAction: async () => ({}),
    availability: async () => ({}),
    coverDecide: async () => ({}),
    leave: async () => ({ requests: [], can: {} }),
    leavePreview: async (_e, type, from, to) => {
      if (fail === 'save') throw new Error('Failed to fetch');
      const start = from ?? day(1);
      const end = to ?? start;
      const days = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1);
      return { type, starts_on: start, ends_on: end, default_ends_on: end, days, pay: 'full', pay_split: { full: days }, warnings: type === 'sick' ? ['proof_needed'] : [],
        balance: type === 'annual' ? { ...balance, available: balance.available - days } : null };
    },
    leaveAction: (action, payload) => change(() => {
      if (action === 'cancel') myLeave = myLeave.map((l) => (l.id === payload.id ? { ...l, status: 'cancelled', close_reason: String(payload.reason), can: { ...l.can, cancel: false } } : l));
      if (action === 'request') {
        const type = leaveTypes.find((x) => x.key === payload.type)!;
        const from = String(payload.starts_on);
        const to = String(payload.ends_on ?? from);
        myLeave = [{ ...leaveRow(`l${myLeave.length + 10}`, ME_EMP, String(type.key), String(type.name_ar), String(type.name_en), 0, 0, 'requested'),
          starts_on: from, ends_on: to, days: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1, can: { approve: false, reject: false, validate: false, cancel: true } }, ...myLeave];
      }
      return { id: 'leave' };
    }),
    time: async () => ({ entries: [], corrections: [] }),
    timeAction: (action, payload) => change(() => {
      if (action === 'correct') myTime = myTime.map((x) => (x.id === payload.id ? { ...x, corrections: [{ id: 'new', status: 'requested', to_minutes: payload.to_minutes }] } : x));
      if (action === 'record') myTime = [{ id: `te${myTime.length + 10}`, work_date: payload.work_date, kind: payload.kind, minutes: payload.minutes, original_minutes: payload.minutes, status: 'recorded', corrections: [] }, ...myTime];
      return { id: 'time' };
    }),
    packs: async () => ({ packs: [], can: {} }),
    pack: async () => { throw new Error('not_found: pack'); },
    packFreeze: async () => { throw new Error('not_found: pack'); },
    packExport: async () => { throw new Error('not_found: pack'); },
    packReceive: async () => { throw new Error('not_found: pack'); },
    my: () => loadGate(() => (status === 'empty'
      ? { employee: null, balance: null, leave: [], time: [], assignments: [], tasks: [], can: { leave: false, time: false } }
      : {
        employee: { ...ME_EMP, is_me: true }, balance, leave: myLeave, time: myTime,
        assignments: [{ id: 'a1', project: { name: 'برج تجريبي' }, role: 'مهندس موقع', from_date: day(-30), to_date: null }],
        tasks: role === 'employee' ? myTasks : [], can: { leave: true, time: true },
      })),
    history: async () => history,
    // Counted, so the rendered check can see a retry after a refused link step uploads nothing again (O1).
    upload: (file) => change(() => { uploads.count += 1; return `f-${file.name.length}-${Date.now()}`; }),
    openFile: async () => undefined,
  };
  void screen;
  return api;
}
