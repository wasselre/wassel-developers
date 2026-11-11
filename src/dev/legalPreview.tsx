/**
 * Disposable local QA for the Legal workspace (dev only): every section on synthetic data, with
 * no backend. The rules themselves are checked against the real migrations in
 * scripts/test-legal-database.mjs; this page is for how the screens look and behave in both
 * languages and at phone width, and as which person.
 * Open /legal-preview.html?section=agreements&lang=en&as=lead   (as: lead | reviewer | signatory | member)
 */
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { Handoff } from '@/lib/handoffs/api';
import {
  LegalApiContext, type Agreement, type AgreementDetail, type LegalApi, type LegalRequest, type LegalRequestDetail, type MatterDetail, type Obligation,
} from '@/lib/legal/api';
import LegalWorkspace from '@/pages/Legal/LegalWorkspace';
import '@/index.css';

const params = new URLSearchParams(window.location.search);
const AS = (params.get('as') ?? 'lead') as 'lead' | 'reviewer' | 'signatory' | 'member';
const ME = { id: 'qa-me', name: 'سارة القانونية', name_en: 'Sara (QA)' };
const REVIEWER = { id: 'qa-rev', name: 'خالد المراجع', name_en: 'Khalid Reviewer' };
const BUYER = { id: 'qa-buyer', name: 'نورة المشتريات', name_en: 'Noura Buyer' };
const now = new Date().toISOString();
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const sha = (n: number) => (n.toString(16).padStart(2, '0').repeat(32)).slice(0, 64);
const PARTY = { id: 'party-1', name_ar: 'شركة التوريد الأولى للمقاولات والتجارة العامة', name_en: 'First Supply Contracting and General Trading Co', cr_number: '1010999888', status: 'active' };
const isStaff = AS !== 'member';
const lead = AS === 'lead';

const request = (id: string, number: string, subject: string, status: LegalRequest['status'], extra: Partial<LegalRequest> = {}): LegalRequest => ({
  id, number, kind: 'advice', subject, status, origin: { kind: 'legal', table: null, id: null, version: null, handoff_id: null },
  requester: AS === 'member' ? ME : BUYER, assigned_to: REVIEWER, due_on: day(4), mine: AS === 'member', assigned_to_me: AS === 'reviewer',
  agreement_id: null, created_at: now, updated_at: now, version: 3, ...extra,
});
const REQUESTS: LegalRequest[] = [
  request('r1', 'LR-0012', 'هل يحق لنا إنهاء عقد الصيانة قبل موعده؟', 'answered'),
  request('r2', 'LR-0013', 'Order PO-0007 terms', 'in_review', { kind: 'agreement_review', agreement_id: 'a1',
    origin: { kind: 'procurement', table: 'app_proc_orders', id: 'po7', version: 3, handoff_id: 'h1' } }),
  request('r3', 'LR-0014', 'A very long subject line that keeps going to check how the row wraps on a narrow phone screen without spilling', 'needs_info'),
];
const requestDetail = (r: LegalRequest): LegalRequestDetail => ({
  ...r, question: r.kind === 'agreement_review'
    ? 'الشروط: رسوم 7.5٪ من الإيجار المحصّل؛ حد اعتماد الصيانة 1,500.00 ريال.\nTerms: fee 7.5% of rent collected; repair approval limit 1,500.00 SAR.'
    : 'نريد إنهاء عقد الصيانة مع المقاول لأن الأعمال متأخرة ثلاثة أشهر. ما الخيارات؟', info_question: r.status === 'needs_info' ? 'Which contract number, and when was the last notice sent?' : null,
  info_reply: null, summary: r.status === 'answered' ? 'يحق إنهاء العقد بإشعار مدته 30 يوماً وفق البند 14. أرسل الإشعار كتابياً.' : null,
  summary_released_by: REVIEWER, summary_released_at: r.status === 'answered' ? now : null, close_reason: null, party: PARTY,
  decision: r.id === 'r2' ? { decision: 'cleared_with_conditions', conditions: 'Delivery penalties apply after day 30', notes: null, version_no: 2, decided_at: now } : null,
  agreement: r.agreement_id ? { id: 'a1', number: 'LA-0003', title: 'PO-0007', status: 'cleared' } : null,
  handoff: null, files: [{ id: 'lf1', file_id: 'f-q', kind: 'attachment', sha256: sha(7), note: null, name: 'maintenance-contract-scan.pdf', added_by: BUYER, added_at: now }],
  notes: isStaff ? [{ id: 'n1', body: 'Private: clause 14 favours us, but the contractor will claim the delay was ours.', by: REVIEWER, at: now }] : null,
  history: isStaff ? [{ at: now, by: REVIEWER, entity: 'request', action: 'summary_released', details: {}, reason: null }] : null, staff: isStaff,
  can: { assign: lead, ask_info: isStaff && r.status === 'in_review', reply: AS === 'member' && r.status === 'needs_info', release: isStaff, close: lead,
    withdraw: AS === 'member' && r.status !== 'answered', note: isStaff, attach: true, create_agreement: isStaff && !r.agreement_id },
});

const agreement = (id: string, number: string, title: string, status: Agreement['status'], extra: Partial<Agreement> = {}): Agreement => ({
  id, number, title, kind: 'supplier_agreement', status, party: PARTY, counterparty: null,
  origin: { kind: 'procurement', table: 'app_proc_orders', id: 'po7', version: 3, handoff_id: 'h1' }, owner: BUYER, reviewer: REVIEWER,
  execution_required: true, version_no: 3, on_hold: id === 'a2', amends_id: null, updated_at: now, version: 9, ...extra,
});
const AGREEMENTS: Agreement[] = [
  agreement('a1', 'LA-0003', 'Framework supply agreement 2026', AS === 'signatory' ? 'cleared' : 'executed'),
  agreement('a2', 'LA-0004', 'اتفاقية إدارة أملاك برج النرجس', 'in_review', { kind: 'management_agreement', origin: { kind: 'property', table: 'app_pm_agreements', id: 'pm1', version: 1, handoff_id: 'h2' }, party: null, counterparty: 'مالك أ' }),
  agreement('a3', 'LA-0005', 'Employment terms — site engineer', 'changes_required', { kind: 'employment_terms', execution_required: false, origin: { kind: 'hr', table: 'app_hr_terms', id: 'hr1', version: 2, handoff_id: 'h3' }, party: null }),
  agreement('a4', 'LA-0002', 'Facility services agreement 2025', 'signed', { origin: { kind: 'legal', table: null, id: null, version: null, handoff_id: null } }),
];
// Amendments started here (one per request key, as the server does), so the amendment flow runs.
const AMENDMENTS = new Map<string, Agreement>();
const amendmentsOf = (id: string) => AGREEMENTS.filter((x) => x.amends_id === id);
const handoff = (id: string, type: string, labelAr: string, labelEn: string, from: string, version: number): Handoff => ({
  id, type, label_ar: labelAr, label_en: labelEn, from_kind: from, to_kind: 'legal', source_table: 'x', source_id: `${id}-src`, source_version: version,
  payload: {}, status: 'open', outcome: null, answer: {}, target_table: null, target_id: null, answered_mode: null, evidence: null, refusal_code: null, reason: null,
  opened_by: BUYER, opened_at: now, closed_by: null, closed_at: null, version: 1, receiver_on: true, can: { record_evidence: false, answer: lead },
});
const detail = (a: Agreement): AgreementDetail => {
  const executed = a.status === 'executed';
  const versions = [3, 2, 1].map((n) => ({ id: `${a.id}-v${n}`, version_no: n, file_id: `f-${a.id}-${n}`, file_name: `${a.number}-v${n}.pdf`, sha256: sha(n),
    base_version_no: n > 1 ? n - 1 : null, redline_file_id: n > 1 ? `f-red-${n}` : null,
    amounts: { before_vat: n === 3 ? '120000.00' : '100000.00', vat_rate: '15.00', vat: n === 3 ? '18000.00' : '15000.00', total: n === 3 ? '138000.00' : '115000.00' },
    note: n === 3 ? 'Price changed after negotiation' : null, uploaded_by: REVIEWER, uploaded_at: now,
    annexes: n === 3 ? [{ id: 'ax1', file_id: 'f-ax', kind: 'annex', sha256: sha(9), note: null, name: 'Annex A — schedule of rates.pdf', added_by: REVIEWER, added_at: now }] : [],
    issues_open: n === 3 && a.status === 'in_review' ? 1 : 0 }));
  const clearance = { id: 'c3', version_no: 3, origin_version: 3, decision: 'cleared_with_conditions' as const, conditions: 'Delivery penalties apply after day 30', notes: null,
    pack_sha256: sha(33), decided_by: ME, decided_at: now, superseded_at: null, current_pack: a.status !== 'in_review' };
  const link = (kind: 'business' | 'finance', v: number) => ({ id: `l-${kind}-${v}`, version_id: `${a.id}-v${v}`, version_no: v, kind, source: 'manual' as const, handoff: null,
    decided_by_name: kind === 'finance' ? 'المدير المالي' : 'Projects director', decided_on: day(-1), note: `${kind} approved by email`, evidence_file_id: null,
    recorded_by: REVIEWER, recorded_at: now, voided_at: null, void_reason: null });
  const signed = a.status === 'signed';
  const original = a.amends_id ? AGREEMENTS.find((x) => x.id === a.amends_id) : undefined;
  const openAmendment = amendmentsOf(a.id).some((x) => x.status !== 'cancelled' && x.status !== 'signed');
  return { ...a, request: { id: 'r2', number: 'LR-0013', subject: a.title, status: 'in_review', summary: null }, handoff: null,
    signed, amends: original ? { id: original.id, number: original.number, title: original.title } : null,
    amendments: amendmentsOf(a.id).map((x) => ({ id: x.id, number: x.number, title: x.title, status: x.status })),
    pack: { version_no: 3 }, pack_sha256: sha(33), versions,
    issues: [{ id: 'i1', version_no: 3, clause: '7.2', issue: 'Liability is uncapped for indirect losses', severity: 'high', status: a.status === 'in_review' ? 'open' : 'resolved',
      resolution: a.status === 'in_review' ? null : 'Capped at the contract value', raised_by: REVIEWER, raised_at: now, resolved_by: null, resolved_at: null, version: 1 }],
    clearances: a.status === 'in_review' ? [] : [clearance, { ...clearance, id: 'c2', version_no: 2, origin_version: 2, decision: 'cleared', conditions: null, superseded_at: now, current_pack: false }],
    links: a.status === 'in_review' ? [] : [link('business', 3), link('finance', 3), link('business', 2), link('finance', 2)],
    executions: executed ? [{ id: 'e1', version_no: 3, clearance_id: 'c3', pack_sha256: sha(33), decision: 'accepted', reason: null, decided_by: { id: 's', name: 'المفوّض', name_en: 'Signatory' }, decided_at: now, voided_at: null, void_reason: null }] : [],
    signed_copies: executed ? [{ id: 'sc1', execution_id: 'e1', version_no: 3, file_id: 'f-signed', file_name: 'signed-scan-partial.pdf', sha256: sha(44), status: 'reconciliation', note: null,
      corrects_id: null, correction_reason: null, checks: { complete: false, signatures: true, matches_version: true }, check_note: 'Page 4 is missing', uploaded_by: REVIEWER, uploaded_at: now,
      verified_by: null, verified_at: null, rejected_by: null, rejected_at: null, reject_reason: null, version: 2, can_check: lead }] : [],
    badges: { version_no: 3, legal: a.status === 'in_review' ? null : clearance, business: a.status === 'in_review' ? null : link('business', 3),
      finance: a.status === 'in_review' ? null : link('finance', 3), execution: null },
    obligations: OBLIGATIONS.slice(0, 1), holds: [], files: [], notes: isStaff ? [] : null,
    history: lead ? [{ at: now, by: REVIEWER, entity: 'agreement', action: 'version_added', details: {}, reason: null }] : null,
    can: { edit: isStaff, edit_pack: isStaff && !signed, amend: isStaff && signed && !openAmendment, assign: lead, add_version: isStaff && !signed, issue: isStaff,
      raise_issue: isStaff && !signed, clear: lead && !signed, link: isStaff && !signed, link_business: isStaff && !signed,
      decide: AS === 'signatory' && a.status === 'cleared', decide_blocked: AS === 'signatory' && a.status !== 'cleared' ? 'not_cleared' : null,
      add_signed_copy: executed && isStaff, verify: lead, note: isStaff, attach: isStaff, hold: lead, obligation: lead, cancel: lead } };
};
const OBLIGATIONS: Obligation[] = [
  { id: 'o1', title: 'Renew the performance bond', detail: 'The bank needs 10 working days.', owner: ME, mine: true, due_on: day(3), status: 'open', overdue: false, due_soon: true,
    agreement: { id: 'a1', number: 'LA-0003', title: 'Framework supply agreement 2026' }, matter: null, done_note: null, evidence_file_id: null, closed_by: null, closed_at: null, version: 1,
    can: { edit: lead, done: true, waive: lead } },
  { id: 'o2', title: 'الرد على المطالبة خلال المهلة النظامية', detail: null, owner: REVIEWER, mine: false, due_on: day(-1), status: 'open', overdue: true, due_soon: false,
    agreement: null, matter: null, done_note: null, evidence_file_id: null, closed_by: null, closed_at: null, version: 1, can: { edit: lead, done: lead, waive: lead } },
];
const MATTER: MatterDetail = { id: 'm1', number: 'LM-0002', title: 'Delay claim by the facade contractor', kind: 'dispute', status: 'open', party: PARTY, project_id: null, my_role: 'lead',
  people_count: 2, updated_at: now, version: 4, summary: 'Contractor claims SAR 2.1m for delays it says were ours. Privileged strategy in the notes.', close_reason: null, closed_at: null,
  created_by: ME, created_at: now, people: [{ ...ME, role: 'lead', added_at: now, opens_matters: true }, { ...REVIEWER, role: 'member', added_at: now, opens_matters: false }],
  notes: [{ id: 'mn1', body: 'Without prejudice offer at 40% is defensible.', by: ME, at: now }], files: [], obligations: [], holds: [], history: null, owners_can_open: true,
  can: { edit: lead, people: lead, note: true, attach: true, close: lead, hold: lead, obligation: lead } };

const fail = (code: string) => () => Promise.reject(new Error(`${code}: preview`));
const api: LegalApi = {
  today: async () => ({ today: day(0), notice_days: 14, legal_on: params.get('off') !== '1', system_owner: false,
    my_requests: REQUESTS.filter((r) => r.mine || AS === 'member'), assigned: AS === 'reviewer' ? REQUESTS.slice(1) : [], reviewing: AS === 'reviewer' ? AGREEMENTS.slice(1, 2) : [],
    to_triage: lead ? { requests: 1, handoffs: 2 } : null, to_clear: lead ? AGREEMENTS.slice(1, 2) : null, to_sign: AS === 'signatory' ? AGREEMENTS.slice(0, 1) : null,
    to_verify: lead ? [{ agreement: AGREEMENTS[0]!, copy: detail(agreement('a1', 'LA-0003', 'x', 'executed')).signed_copies[0]! }] : null,
    obligations: OBLIGATIONS, can: { ask: true } }),
  requests: async () => ({ requests: AS === 'member' ? REQUESTS.slice(0, 1) : REQUESTS, can: { create: true, triage: lead, staff: isStaff } }),
  request: async (id) => requestDetail(REQUESTS.find((r) => r.id === id) ?? REQUESTS[0]!),
  submitRequest: async (f) => requestDetail(request('r9', 'LR-0020', String(f.subject), 'new')),
  requestAct: async (id) => requestDetail(REQUESTS.find((r) => r.id === id)!),
  incoming: async () => [handoff('h7', 'proc_legal', 'أمر شراء أو اتفاقية مورد للمراجعة القانونية', 'Order or supplier agreement for legal review', 'procurement', 4),
    handoff('h8', 'hr_terms_review', 'شروط توظيف للمراجعة القانونية', 'Employment terms for legal review', 'hr', 2)],
  intake: async () => requestDetail(REQUESTS[1]!),
  intakeRefuse: fail('handoff_closed'),
  agreements: async () => ({ agreements: AS === 'member' ? [] : AGREEMENTS, holds: lead ? [{ id: 'hd1', party: PARTY, agreement: null, matter_id: null, reason: 'Delivery dispute under review',
    state: 'on', lift_reason: null, version: 1, placed_by: ME, placed_at: now, lifted_by: null, lifted_at: null,
    handoff: { ...handoff('hh', 'legal_hold', 'إيقاف قانوني', 'Legal hold', 'legal', 1), to_kind: 'finance', receiver_on: false, can: { record_evidence: false, answer: false } },
    can: { lift: lead } }] : null,
    can: { create: isStaff, hold: lead } }),
  agreement: async (id) => detail(AGREEMENTS.find((a) => a.id === id) ?? AGREEMENTS[0]!),
  saveAgreement: async (id, _version, fields, key) => {
    if (id === null && typeof fields.amends_id === 'string' && key) {
      const made = AMENDMENTS.get(key);
      if (made) return { ...detail(made), repeated: true };
      if (amendmentsOf(fields.amends_id).some((x) => x.status !== 'cancelled' && x.status !== 'signed')) throw new Error('amendment_open: already open');
      const next = agreement(`am${AMENDMENTS.size + 1}`, `LA-00${20 + AMENDMENTS.size}`, String(fields.title ?? ''), 'draft',
        { amends_id: fields.amends_id, version_no: null, origin: { kind: 'legal', table: null, id: null, version: null, handoff_id: null } });
      AMENDMENTS.set(key, next); AGREEMENTS.unshift(next); // newest first, as the server lists them
      return { ...detail(next), repeated: false };
    }
    return detail(AGREEMENTS.find((a) => a.id === id) ?? AGREEMENTS[0]!);
  },
  addVersion: async (id) => detail(AGREEMENTS.find((a) => a.id === id)!),
  setAnnex: async (id) => detail(AGREEMENTS.find((a) => a.id === id)!),
  saveIssue: async (id) => detail(AGREEMENTS.find((a) => a.id === id)!),
  clear: fail('pack_changed'),
  addLink: async (id) => detail(AGREEMENTS.find((a) => a.id === id)!),
  voidLink: fail('link_in_use'),
  decide: fail('own_clearance'),
  addSignedCopy: fail('signed_copy_locked'),
  checkSignedCopy: fail('four_eyes_required'),
  addNote: async (_e, _id, body) => ({ id: 'nx', body, by: ME, at: now }),
  attach: async (_e, _id, fileId) => ({ id: 'lfx', file_id: fileId, kind: 'attachment', sha256: sha(5), note: null, name: 'new.pdf', added_by: ME, added_at: now }),
  removeFile: fail('legal_record_locked'),
  matters: async () => ({ matters: AS === 'member' ? [] : [MATTER], system_owner: params.get('owner') === '1', can: { create: lead } }),
  matter: async () => MATTER,
  saveMatter: async () => MATTER,
  setMatterPerson: fail('last_lead'),
  obligations: async () => ({ obligations: OBLIGATIONS, today: day(0), notice_days: 14, can: { create: lead } }),
  saveObligation: async () => OBLIGATIONS[0]!,
  closeObligation: async () => ({ ...OBLIGATIONS[0]!, status: 'done' }),
  standardTerms: async () => ({ current: { id: 't2', version: 2, sha256: sha(22), approved_at: now }, can: { add: lead, approve: lead },
    terms: [{ id: 't3', version_no: 3, title: 'Purchase terms 2027 (draft)', file_id: 'f-t3', file_name: 'terms-v3.pdf', sha256: sha(23), note: null, status: 'draft', created_by: ME, created_at: now,
      approved_by: null, approved_at: null, retired_by: null, retired_at: null, retire_reason: null, can_approve: false, can_retire: false },
    { id: 't2', version_no: 2, title: 'الشروط القياسية للشراء ٢٠٢٦', file_id: 'f-t2', file_name: 'terms-v2.pdf', sha256: sha(22), note: null, status: 'approved', created_by: REVIEWER, created_at: now,
      approved_by: ME, approved_at: now, retired_by: null, retired_at: null, retire_reason: null, can_approve: false, can_retire: lead }] }),
  addStandardTerms: fail('own_draft'),
  decideStandardTerms: fail('own_draft'),
  holds: async () => [],
  placeHold: fail('hold_exists'),
  liftHold: fail('stale_version'),
  recordEvidence: fail('evidence_by_sender'),
  settings: async () => ({ settings: { obligation_notice_days: 14, request_due_days: 5 }, enabled: params.get('off') !== '1', switch: null }),
  saveSettings: async () => ({ settings: { obligation_notice_days: 14, request_due_days: 5 }, enabled: true, switch: null }),
  people: async () => [ME, REVIEWER],
  parties: async () => [PARTY],
  switches: async () => [{ kind: 'legal', enabled: params.get('off') !== '1', reason: null }],
  hrTerms: async (id) => ({ handoff_id: id, case: { id: 'case1', kind: 'leaving', reason: 'Resignation', contested: true, target_date: day(20), note: null },
    employee: { employee_number: 'E-001', name_ar: 'موظف تجريبي', name_en: 'Test Employee' }, employer: 'Main company',
    terms: { id: 'tm1', version: 2, effective_from: day(5), file_id: 'f-hr', file_name: 'final-settlement-terms.pdf', summary_ar: 'تسوية نهائية مع إشعار ٣٠ يوماً', summary_en: 'Final settlement with 30 days notice' } }),
  upload: async (file) => ({ id: `qa-${file.name}`, sha256: sha(file.size % 250) }),
  openFile: async () => { window.alert('Synthetic file'); },
};

const KEYS: Record<typeof AS, string[]> = {
  member: ['legal.today.view', 'legal.requests.create', 'legal.requests.view'],
  reviewer: ['legal.today.view', 'legal.requests.create', 'legal.requests.view', 'legal.agreements.view', 'legal.review', 'legal.obligations.view', 'legal.matters.view', 'legal.standard_terms.view'],
  signatory: ['legal.today.view', 'legal.requests.create', 'legal.requests.view', 'legal.agreements.view', 'legal.execution.decide', 'legal.obligations.view', 'legal.standard_terms.view'],
  lead: ['legal.today.view', 'legal.requests.create', 'legal.requests.view', 'legal.triage', 'legal.agreements.view', 'legal.review', 'legal.clear', 'legal.evidence.verify',
    'legal.obligations.view', 'legal.obligations.manage', 'legal.matters.view', 'legal.matters.manage', 'legal.holds.manage', 'legal.standard_terms.view',
    'legal.standard_terms.approve', 'legal.history.view', 'legal.settings'],
};
const access: MyAccess = { user_id: ME.id, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 'lw', kind: 'legal', name_en: 'Legal', name_ar: 'الشؤون القانونية',
  member: true, can_configure: AS === 'lead', permissions: Object.fromEntries(KEYS[AS].map((k) => [k, 'all' as GrantScope])) }] } as MyAccess;
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME.id, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME.id, name_ar: ME.name, name_en: ME.name_en, profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: true, permissions: {} }] } as never);

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const start = `/legal/${params.get('section') ?? 'today'}${params.get('open') ? `?open=${params.get('open')}` : ''}`;
  return <div dir={isAr ? 'rtl' : 'ltr'} className="p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic data · no backend · as {AS}</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
    </div>
    <LegalApiContext.Provider value={api}>
      <MemoryRouter initialEntries={[start]}>
        <Routes>
          <Route path="/legal/:section" element={<LegalWorkspace />} />
          <Route path="/legal" element={<LegalWorkspace />} />
        </Routes>
      </MemoryRouter>
    </LegalApiContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
