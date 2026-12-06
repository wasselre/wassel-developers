/**
 * Disposable local QA for HR (dev only): every section on synthetic data, with no backend. The
 * rules themselves are checked against the real migrations in scripts/test-hr-database.mjs; this
 * page is for how the screens look and behave in both languages, for each role, at phone width.
 * Open /hr-preview.html?section=people&role=line&lang=en
 * Roles: manager (HR Manager), custodian, line (line manager), employee, payroll, access (Team & Access).
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { PAGE_IDS, workspacePageGrant } from '@/lib/access/pages';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { HrApiContext, type HrApi, type HrCase, type LeaveRequest, type Pack, type Row } from '@/lib/hr/api';
import HRWorkspace from '@/pages/HR/HRWorkspace';
import '@/index.css';

const params = new URLSearchParams(window.location.search);
const ME = 'qa-user';
const role = params.get('role') ?? 'manager';
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const month = new Date().toISOString().slice(0, 7);
const person = (id: string, name: string) => ({ id, name, name_en: name });

const emp = (id: string, num: string, ar: string, en: string, status = 'active', extra: Row = {}) => ({
  id, employee_number: num, name: ar, name_ar: ar, name_en: en, status, employer: 'Test Developer Co.', job_title: 'Site engineer', department: 'Projects',
  email: `${num.toLowerCase()}@example.test`, phone: '0550000000', manager: null, has_sign_in: true, service_start: '2023-03-01', version: 1, is_me: id === 'e2' && role === 'employee', ...extra,
});
const E1 = emp('e1', 'E-001', 'سارة الاختبار', 'Sara Test', 'leaving', { has_sign_in: true });
const E2 = emp('e2', 'E-002', 'فهد التجربة', 'Fahad Trial');
const E3 = emp('e3', 'E-003', 'نورة المثال', 'Noura Example');
const E5 = emp('e5', 'E-005', 'منضم جديد بالاسم الطويل جداً ليلتف على الهاتف', 'A new joiner whose name is long enough to wrap on a phone', 'joining', { has_sign_in: false, service_start: null });
const MGR = emp('e10', 'E-010', 'المدير المباشر', 'Line Manager', 'active', { is_me: role === 'line' });
const PEOPLE = [E1, E2, E3, E5, MGR].map((e) => ({ ...e, manager: e.id === 'e10' ? null : { id: 'e10', employee_number: 'E-010', name: 'المدير المباشر', name_ar: 'المدير المباشر', name_en: 'Line Manager', status: 'active' } }));
const brief = (e: Row) => ({ id: e.id, employee_number: e.employee_number, name: e.name, name_ar: e.name_ar, name_en: e.name_en, status: e.status });
const full = role !== 'line';

const leave = (id: string, e: Row, type: string, ar: string, en: string, from: number, to: number, status: string, extra: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id, employee: brief(e) as never, category: type === 'annual' ? 'annual' : 'other', starts_on: day(from), ends_on: day(to), days: to - from + 1, status: status as never, version: 1, full,
  ...(full ? { type_key: type, type_name_ar: ar, type_name_en: en, pay: 'full', pay_split: { full: to - from + 1 }, reason: type === 'sick' ? 'Surgery recovery' : null,
    warnings: type === 'sick' ? ['proof_needed'] : [], files: type === 'sick' ? [{ id: 'lf1', file_id: 'f-sick', name: 'medical-note.pdf' }] : [] } : {}),
  approved_by: status === 'requested' ? null : person('u10', 'المدير المباشر'), validated_by: null,
  can: { approve: status === 'requested' && role !== 'employee', reject: status !== 'cancelled', validate: status === 'approved' && full && role !== 'employee', cancel: status !== 'cancelled' },
  ...extra,
});
let LEAVE: LeaveRequest[] = [
  leave('l1', E2, 'annual', 'الإجازة السنوية', 'Annual leave', 10, 12, 'requested'),
  leave('l2', E3, 'sick', 'الإجازة المرضية', 'Sick leave', 3, 7, 'approved'),
  leave('l3', E2, 'marriage', 'إجازة الزواج', 'Marriage', 40, 44, 'validated'),
];

const task = (id: string, key: string, ar: string, en: string, extra: Row = {}) => ({ id, key, title_ar: ar, title_en: en, required: true, needs_evidence: false, link: 'none',
  owner: null, due_on: day(5), status: 'open', done: false, via: 'manual', done_by: null, done_at: null, note: null, mine: false, files: [], handoff: null, round: 0, version: 1, ...extra });
const CASES: HrCase[] = [
  { id: 'c1', kind: 'joining', employee: brief(E5) as never, job: { id: 'j1', number: 'J-0001', title: 'مشرف موقع' }, target_date: day(14), reason: null, contested: false, note: null,
    status: 'open', open_required: 2, ready: false, version: 3, terms: [{ id: 't1', version: 1, effective_from: day(14), summary_ar: null, summary_en: 'Standard terms', file_id: 'f-terms',
      // ?terms=changes shows the newest version back from Legal with changes asked.
      review: params.get('terms') === 'changes'
        ? { id: 'h2', status: 'answered', outcome: 'changes_required', answer: { notes: 'Notice period' }, answered_mode: 'workspace', refusal_code: null, reason: null, receiver_on: true, can_record_evidence: false }
        : { id: 'h2', status: 'open', outcome: null, answer: {}, answered_mode: null, refusal_code: null, reason: null, receiver_on: false, can_record_evidence: true } }],
    tasks: [
      task('k1', 'contract', 'توقيع عقد العمل', 'Employment contract signed', { needs_evidence: true, status: 'done', done: true, files: [{ id: 'x', file_id: 'f-contract', name: 'contract-signed.pdf' }] }),
      task('k2', 'identity', 'استلام صورة الهوية أو الإقامة', 'ID or iqama copy received', { needs_evidence: true }),
      task('k3', 'bank', 'تسجيل الحساب البنكي', 'Bank account recorded', { owner: person('u-it', 'فريق التقنية') }),
      task('k4', 'equipment', 'تسليم الأجهزة والعهد', 'Equipment handed over', { required: false }),
      task('k5', 'access', 'إنشاء حساب دخول إلى التطبيق', 'App sign-in created', { link: 'access', due_on: null,
        handoff: { id: 'h1', status: 'open', outcome: null, answer: {}, answered_mode: null, refusal_code: null, reason: null, source_version: 1, closed_at: null, closed_by: null, evidence_by: null, can_record_evidence: false, can_withdraw: true, receiver_on: true } }),
      task('k6', 'legal', 'مراجعة الشروط من الشؤون القانونية', 'Terms reviewed by Legal', { link: 'legal', due_on: null,
        handoff: { id: 'h2', status: 'open', outcome: null, answer: {}, answered_mode: null, refusal_code: null, reason: null, source_version: 1, closed_at: null, closed_by: null, evidence_by: null, can_record_evidence: true, can_withdraw: true, receiver_on: false } }),
    // ?case=read shows the checklist to a reader who can neither add nor send terms.
    ] as never, can: params.get('case') === 'read' ? { manage: false, terms: false } : { manage: true, terms: true } },
  { id: 'c2', kind: 'leaving', employee: brief(E1) as never, job: null, target_date: day(16), reason: 'resignation', contested: false, note: null, status: 'open', open_required: 2, ready: false, version: 2, terms: [],
    tasks: [task('m1', 'notice', 'خطاب الاستقالة أو إنهاء الخدمة', 'Resignation or termination letter', { status: 'done', done: true }),
      task('m2', 'access', 'إيقاف حساب الدخول إلى التطبيق', 'App sign-in removed', { link: 'access', handoff: { id: 'h3', status: 'answered', outcome: 'done', answer: {}, answered_mode: 'workspace', refusal_code: null, reason: null, source_version: 1, closed_at: new Date().toISOString(), closed_by: person('u-ta', 'الفريق والصلاحيات'), evidence_by: null, can_record_evidence: false, receiver_on: true }, done: true, status: 'done' }),
      task('m3', 'final_pay', 'استلام حزمة الرواتب لآخر شهر', 'Last month\'s pay pack received', { link: 'final_pay' })] as never,
    can: { manage: true, terms: true } },
];

const line = (e: Row, extra: Row = {}) => ({ employee_id: e.id, employee_number: e.employee_number, name_ar: e.name_ar, name_en: e.name_en, employer: 'Test Developer Co.', status: e.status,
  from: `${month}-01`, to: `${month}-28`, joined_on: null, left_on: null, final: false, basic_salary: '12500.00', allowances_total: '3125.00', annual_leave_days: 0, paid_leave_days: 0,
  three_quarter_pay_days: 0, unpaid_days: 0, conditional_days: 0, worked_minutes: 9600, overtime_minutes: 0, waiting: { leave: 0, time: 0, corrections: 0 }, ...extra });
const PACKS: Pack[] = [
  { id: 'p2', period: month, period_start: `${month}-01`, revision: 2, kind: 'adjustment', adjusts: { id: 'p1', revision: 1 }, status: 'frozen', row_count: 1, rows_sha256: 'x', totals: { people: 1, joined: 0, leaving: 0 },
    warnings: [], export_file_id: 'f-pack2', export_name: `pay-inputs-${month}-r2-adjustment.csv`, frozen_by: person('u-hr', 'مسؤول الموارد البشرية'), frozen_at: new Date().toISOString(),
    received_by: null, received_at: null, receipt_reference: null, receipt_note: null, version: 1, can: { export: role !== 'payroll', receive: role === 'payroll' },
    rows: [{ ...line(E2, { overtime_minutes: 480 }), previous: line(E2) }] },
  { id: 'p1', period: month, period_start: `${month}-01`, revision: 1, kind: 'regular', adjusts: null, status: 'accepted', row_count: 3, rows_sha256: 'y', totals: { people: 3, joined: 0, leaving: 1 },
    warnings: ['items_waiting'], export_file_id: 'f-pack1', export_name: `pay-inputs-${month}-r1.csv`, frozen_by: person('u-hr', 'مسؤول الموارد البشرية'), frozen_at: new Date().toISOString(),
    received_by: person('u-pay', 'مراجع الرواتب'), received_at: new Date().toISOString(), receipt_reference: 'PR-2026-11', receipt_note: null, version: 2, can: { export: false, receive: false },
    rows: [line(E1, { final: true, unpaid_days: 2 }), line(E2, { waiting: { leave: 1, time: 2, corrections: 0 } }), line(E3, { paid_leave_days: 5 })] },
];

const LEAVE_TYPES = [
  { key: 'annual', name_ar: 'الإجازة السنوية', name_en: 'Annual leave', length_months: 0, length_days: 21, pay: 'full', counting: 'calendar', balance: true, rules: { long_service_years: 5, long_service_days: 30 },
    conditions_ar: '21 يوماً في السنة، و30 يوماً بعد خمس سنوات متصلة.', conditions_en: '21 days a year; 30 days after 5 continuous years.', article: '109-111', active: true, version: 1 },
  { key: 'sick', name_ar: 'الإجازة المرضية', name_en: 'Sick leave', length_months: 0, length_days: 0, pay: 'tiered', counting: 'calendar', balance: false, rules: { proof_required: true },
    conditions_ar: '30 يوماً بأجر كامل، ثم 60 بثلاثة أرباعه، ثم 30 بدون أجر.', conditions_en: '30 days full pay, then 60 at three quarters, then 30 unpaid.', article: '117; regulations 26', active: true, version: 1 },
  { key: 'iddah_muslim', name_ar: 'عدة الوفاة (للمسلمة)', name_en: 'Widow\'s iddah (Muslim)', length_months: 4, length_days: 10, pay: 'full', counting: 'calendar', balance: false, rules: { event_required: true },
    conditions_ar: 'أربعة أشهر وعشرة أيام بأجر كامل.', conditions_en: '4 months and 10 days at full pay.', article: '160', active: true, version: 1 },
];

const log = (name: string, payload?: unknown) => console.info('[hr preview]', name, payload);
const ok = async (name: string, payload?: unknown): Promise<Row> => { log(name, payload); return { id: 'new', repeated: false }; };

const api: HrApi = {
  today: async () => ({ today: day(0), enabled: true, leave_to_approve: 1, leave_to_validate: 1, time_to_approve: 2, jobs_to_approve: 1, cases_open: 2, tasks_overdue: 1,
    reviews_back: 0, packs_to_receive: role === 'payroll' ? 1 : undefined, cover_needed: 1, ids_expiring: 1, my_tasks: 0, my_leave_waiting: 0 }),
  settings: async () => ({ leave_year: 'hire_date', weekend: [5, 6], fixed_holidays: true, holidays: [{ from: '2027-03-20', to: '2027-03-23', name_ar: 'عيد الفطر', name_en: 'Eid al-Fitr' }],
    joining_tasks: [{ key: 'contract', title_ar: 'توقيع عقد العمل', title_en: 'Employment contract signed', required: true, evidence: true }],
    leaving_tasks: [{ key: 'notice', title_ar: 'خطاب الاستقالة', title_en: 'Resignation letter', required: true, evidence: true }], change_tasks: [],
    enabled: true, switch: null, can: { edit: role === 'manager', policies: role === 'manager' } }),
  saveSettings: async (s, e, r) => ok('saveSettings', { s, e, r }),
  leaveTypes: async () => LEAVE_TYPES,
  saveLeaveType: async (k, v, f) => ok('saveLeaveType', { k, v, f }),
  people: async () => ({ people: (role === 'employee' ? PEOPLE.filter((p) => p.id === 'e2') : PEOPLE) as never,
    can: { manage: role === 'manager' || role === 'custodian', sensitive: full, cases: role === 'manager' || role === 'custodian' } }),
  person: async (id) => {
    const p = PEOPLE.find((x) => x.id === id) ?? E2;
    const hr = role === 'manager' || role === 'custodian';
    return { ...p, notes: hr ? 'Synthetic record for QA' : null, sign_in: hr ? person('u2', 'fahad@example.test') : null,
      periods: [{ id: 'pr1', starts_on: '2023-03-01', ends_on: null, job: { id: 'j1', number: 'J-0001', title: 'مشرف موقع' } }],
      assignments: [{ id: 'a1', project: { id: 'pj', name: 'Synthetic Tower' }, building: null, role: 'Site engineer', from_date: day(-30), to_date: null, status: 'active' }],
      leave: LEAVE.filter((l) => l.employee.id === id), balance: { year_start: '2026-03-01', year_end: '2027-02-28', entitlement: 21, adjustments: 0, used: 1, balance: 20, pending: 3, available: 17 },
      cases: hr ? CASES.filter((c) => c.employee.id === id).map((c) => ({ id: c.id, kind: c.kind, status: c.status, target_date: c.target_date })) : null,
      files: hr ? [{ id: 'hf1', file_id: 'f-id', kind: 'identity', name: 'iqama-copy.pdf' }, { id: 'hf2', file_id: 'f-health', kind: 'health', name: 'medical-report-with-a-very-long-name-2026.pdf' }] : [],
      can: { edit: hr, sensitive: hr, health: hr, cases: hr, assign: hr, leave_for: hr, history: hr },
      ...(hr ? { sensitive: { basic_salary: '12500.00', allowances: [{ name_ar: 'سكن', name_en: 'Housing', amount: '3125.00' }], bank_name: 'Synthetic Bank', iban: 'SA' + '0'.repeat(22),
        id_type: 'iqama', id_number: '2000000001', id_expiry: day(30), nationality: 'Synthetic', version: 1, terms: [] } } : {}) };
  },
  savePerson: async (id, v, f) => ok('savePerson', { id, v, f }),
  saveSensitive: async (e, v, f) => ok('saveSensitive', { e, v, f }),
  addFile: async (e, k, f) => ok('addFile', { e, k, f }),
  removeFile: async (id, r) => ok('removeFile', { id, r }),
  staff: async () => [{ id: 'u2', name: 'فهد', name_en: 'Fahad', email: 'fahad@example.test', employee_id: 'e2', sees_items: true },
    { id: 'u9', name: 'مستخدم جديد', name_en: 'New user', email: 'new@example.test', employee_id: null, sees_items: false }],
  places: async () => ({ projects: [{ id: 'pj', name: 'Synthetic Tower' }], buildings: [{ id: 'b1', name: 'برج تجريبي', name_en: 'Trial Tower' }] }),
  jobs: async () => ({ can: { request: role !== 'employee', approve: role === 'manager' || role === 'custodian' }, jobs: [
    { id: 'j1', number: 'J-0001', title_ar: 'مشرف موقع', title_en: 'Site supervisor', department: 'Projects', project: { id: 'pj', name: 'Synthetic Tower' }, start_date: day(14), headcount: 2, budget: '180000.00',
      status: 'approved', requested_by: person('u10', 'المدير المباشر'), decided_by: person('u-hr', 'مسؤول الموارد البشرية'), decision_note: 'Within the plan', filled: 1, joining: 1, version: 3,
      can: { edit: false, submit: false, decide: false, close: role === 'manager' } },
    { id: 'j2', number: 'J-0002', title_ar: 'مساعد موارد بشرية', title_en: 'HR assistant', department: 'HR', project: null, start_date: day(30), headcount: 1, budget: '90000.00', status: 'submitted',
      requested_by: person('u-hr', 'مسؤول الموارد البشرية'), decided_by: null, decision_note: null, filled: 0, joining: 0, version: 2,
      can: { edit: false, submit: false, decide: role === 'manager', close: true } }] }),
  jobAction: async (a, p) => ok('jobAction', { a, p }),
  cases: async () => ({ cases: CASES }),
  caseGet: async (id) => CASES.find((c) => c.id === id) ?? CASES[0]!,
  caseAction: async (a, p) => { log('caseAction', { a, p }); return CASES[0]!; },
  accessRequests: async () => [{ id: 'h1', type: 'hr_access', label_ar: '', label_en: '', from_kind: 'hr', to_kind: 'technical', source_table: 'app_hr_case_tasks', source_id: 'k5', source_version: 1,
    payload: { employee_number: 'E-005', employee_id: 'e5', action: 'grant', workspace_kind: 'sales', date: day(14) }, status: 'open', outcome: null, answer: {}, target_table: null, target_id: null,
    answered_mode: null, evidence: null, refusal_code: null, reason: null, opened_by: person('u-hr', 'مسؤول الموارد البشرية'), opened_at: new Date().toISOString(), closed_by: null, closed_at: null,
    version: 1, receiver_on: true, can: { record_evidence: false, answer: role === 'access' || role === 'manager' }, employee: brief(E5) as never, sign_in: null }] as never,
  accessAnswer: async (h, o, n) => ok('accessAnswer', { h, o, n }),
  recordEvidence: async (h, d, n, f) => ok('recordEvidence', { h, d, n, f }),
  assignments: async () => ({ can: { manage: true }, assignments: [{ id: 'a1', employee: brief(E2), project: { id: 'pj', name: 'Synthetic Tower' }, building: null, role: 'Site engineer', from_date: day(-30), to_date: null, status: 'active', version: 1 }] }),
  assignmentAction: async (a, p) => ok('assignmentAction', { a, p }),
  availability: async (from) => ({ from, to: from, holidays: [], weekend: [5, 6], can: { cover: role === 'manager' || role === 'custodian' },
    people: [E2, E3, MGR].map((e, i) => ({ employee: brief(e), manager: null, can_cover: role === 'manager' || role === 'custodian', away: i === 1 ? [{ from: day(3), to: day(7) }] : i === 0 ? [{ from: day(10), to: day(12) }] : [],
      assignments: i < 2 ? [{ id: `a${i}`, from_date: day(-30), to_date: null, project: { id: 'pj', name: 'Synthetic Tower' }, role: 'Site engineer' }] : [] })),
    cover: [{ id: 'cv1', status: 'needed', note: null, version: 1, employee: brief(E3), from: day(3), to: day(7), assignment: { project: { name: 'Synthetic Tower' }, role: 'Site engineer' }, cover_employee: null,
      // ?cover=own makes the absence the reader's own, which nobody decides for themselves.
      can_decide: (role === 'manager' || role === 'custodian') && params.get('cover') !== 'own' }] }),
  coverDecide: async (id, v, s, c, n) => ok('coverDecide', { id, v, s, c, n }),
  leave: async () => ({ requests: LEAVE, can: { validate: full, approve: true, enter_for_others: full } }),
  leavePreview: async (_e, type, from) => ({ type, starts_on: from ?? day(1), ends_on: type === 'iddah_muslim' ? day(130) : from ?? day(1), default_ends_on: type === 'iddah_muslim' ? day(130) : from ?? day(1),
    days: type === 'iddah_muslim' ? 130 : 1, pay: 'full', pay_split: { full: type === 'iddah_muslim' ? 130 : 1 }, warnings: type === 'sick' ? ['proof_needed'] : [],
    balance: type === 'annual' ? { year_start: '2026-03-01', year_end: '2027-02-28', entitlement: 21, adjustments: 0, used: 1, balance: 20, pending: 0, available: 20 } : null }),
  leaveAction: async (a, p) => { log('leaveAction', { a, p }); if (a === 'approve') LEAVE = LEAVE.map((l) => (l.id === p.id ? { ...l, status: 'approved' } : l)); return { id: 'x', repeated: false }; },
  time: async () => ({ entries: [{ id: 'te1', employee: brief(E2), work_date: day(-1), kind: 'work', minutes: 480, original_minutes: 480, status: 'recorded', project: { name: 'Synthetic Tower' }, version: 1, can: { decide: true } }],
    corrections: [{ id: 'tc1', entry: { employee: brief(E3), work_date: day(-2) }, from_minutes: 480, to_minutes: 420, reason: 'Left early for a clinic visit' }] }),
  timeAction: async (a, p) => ok('timeAction', { a, p }),
  packs: async () => ({ packs: PACKS, can: { prepare: role === 'manager' || role === 'custodian', receive: role === 'payroll' || role === 'manager' } }),
  pack: async (id) => PACKS.find((p) => p.id === id) ?? PACKS[0]!,
  packFreeze: async (period) => { log('packFreeze', period); return { ...PACKS[0]!, repeated: true }; },
  packExport: async (id, f) => { log('packExport', { id, f }); return PACKS[0]!; },
  packReceive: async (id, o, r, n) => { log('packReceive', { id, o, r, n }); return PACKS[0]!; },
  my: async () => ({ employee: role === 'employee' ? { ...E2, is_me: true } : role === 'line' ? MGR : null,
    balance: { year_start: '2026-03-01', year_end: '2027-02-28', entitlement: 21, adjustments: 0, used: 1, balance: 20, pending: 3, available: 17 },
    leave: LEAVE.filter((l) => l.employee.id === 'e2').map((l) => ({ ...l, full: true, type_name_ar: 'الإجازة السنوية', type_name_en: 'Annual leave' })),
    time: [{ id: 'te1', work_date: day(-1), kind: 'work', minutes: 420, original_minutes: 480, status: 'approved', corrections: [{ id: 'c', status: 'approved', to_minutes: 420 }] }],
    assignments: [{ id: 'a1', project: { name: 'Synthetic Tower' }, role: 'Site engineer', from_date: day(-30), to_date: null }],
    tasks: [], can: { leave: role === 'employee' || role === 'line', time: role === 'employee' || role === 'line' } }),
  history: async () => [{ at: new Date().toISOString(), by: person('u-hr', 'مسؤول الموارد البشرية'), action: 'sensitive_changed', details: { fields: ['basic_salary', 'iban'] }, reason: null },
    { at: new Date().toISOString(), by: person('u-hr', 'مسؤول الموارد البشرية'), action: 'created', details: {}, reason: null }],
  upload: async (file) => { log('upload', file.name); return `f-${Date.now()}`; },
  openFile: async (id) => { log('openFile', id); },
};

const ROLE_KEYS: Record<string, Array<[string, GrantScope]>> = {
  manager: ['hr.today.view', 'hr.people.view', 'hr.people.manage', 'hr.people.sensitive', 'hr.people.health', 'hr.jobs.request', 'hr.jobs.approve', 'hr.cases.manage',
    'hr.assignments.manage', 'hr.availability.view', 'hr.leave.request', 'hr.leave.approve', 'hr.leave.validate', 'hr.leave.policies', 'hr.time.record', 'hr.time.approve',
    'hr.paypacks.prepare', 'hr.paypacks.receive', 'hr.history.view', 'hr.settings'].map((k) => [k, 'all']),
  custodian: ['hr.today.view', 'hr.people.view', 'hr.people.manage', 'hr.people.sensitive', 'hr.people.health', 'hr.jobs.request', 'hr.jobs.approve', 'hr.cases.manage',
    'hr.assignments.manage', 'hr.availability.view', 'hr.leave.validate', 'hr.paypacks.prepare', 'hr.history.view'].map((k) => [k, 'all']),
  line: [['hr.today.view', 'team'], ['hr.people.view', 'team'], ['hr.availability.view', 'team'], ['hr.leave.approve', 'team'], ['hr.time.approve', 'team'], ['hr.jobs.request', 'all'],
    ['hr.leave.request', 'all'], ['hr.time.record', 'all']],
  employee: [['hr.today.view', 'own'], ['hr.people.view', 'own'], ['hr.leave.request', 'all'], ['hr.time.record', 'all']],
  payroll: [['hr.today.view', 'own'], ['hr.paypacks.receive', 'all']],
  access: [],
};
const access: MyAccess = { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [
  { id: 'hrw', kind: 'hr', name_en: 'HR', name_ar: 'الموارد البشرية', member: true, can_configure: role === 'manager', permissions: Object.fromEntries(ROLE_KEYS[role] ?? []) },
  { id: 'tech', kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions: role === 'access' || role === 'manager' ? { 'users.invite': 'all' } : {} },
] } as MyAccess;
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'مستخدم التجربة', name_en: 'QA user', profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: false, permissions: {}, page_access: Object.fromEntries(PAGE_IDS.map((id) => [id, workspacePageGrant(access, id)])) }] } as never);

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const [k] = useState(0);
  return <div dir={isAr ? 'rtl' : 'ltr'} className="p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic data · no backend · role: {role}</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
      {['manager', 'custodian', 'line', 'employee', 'payroll', 'access'].map((r) => <a key={r} className="standard-link" href={`?role=${r}&lang=${isAr ? 'ar' : 'en'}`}>{r}</a>)}
    </div>
    <HrApiContext.Provider value={api}>
      <MemoryRouter initialEntries={[`/hr/${params.get('section') ?? ''}`]}>
        <div key={k}><Routes>
          <Route path="/hr/:section" element={<HRWorkspace />} />
          <Route path="/hr" element={<HRWorkspace />} />
        </Routes></div>
      </MemoryRouter>
    </HrApiContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
