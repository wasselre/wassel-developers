/**
 * Labelled sample data for Legal's review queue and requests on the design standard: a stand-in LegalApi that keeps
 * its own state in memory (taking on, refusing, assigning, asking, replying, releasing, closing and withdrawing all
 * change what the next read returns), and the signed-in person's access. No network, no Supabase.
 */
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { Handoff } from '@/lib/handoffs/api';
import type { Agreement, LegalApi, LegalFile, LegalRequest, LegalRequestDetail, Note, Person, SignedCopy, Today } from '@/lib/legal/api';

export type LegalRole = 'lead' | 'reviewer' | 'member';
export type LegalStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

export const ME: Person = { id: 'qa-me', name: 'سارة (تجريبي)', name_en: 'Sara (sample)' };
export const REVIEWER: Person = { id: 'qa-rev', name: 'خالد المراجع (تجريبي)', name_en: 'Khalid Reviewer (sample)' };
export const BUYER: Person = { id: 'qa-buyer', name: 'نورة المشتريات (تجريبي)', name_en: 'Noura Buyer (sample)' };

const KEYS: Record<LegalRole, string[]> = {
  member: ['legal.today.view', 'legal.requests.create', 'legal.requests.view'],
  reviewer: ['legal.today.view', 'legal.requests.create', 'legal.requests.view', 'legal.agreements.view', 'legal.review'],
  lead: ['legal.today.view', 'legal.requests.create', 'legal.requests.view', 'legal.triage', 'legal.agreements.view', 'legal.review', 'legal.clear',
    'legal.evidence.verify', 'legal.history.view'],
};

const dayFrom = (base: Date, n: number) => {
  const riyadh = new Date(base.getTime() + 3 * 3_600_000 + n * 86_400_000);
  return riyadh.toISOString().slice(0, 10);
};
const sha = (n: number) => n.toString(16).padStart(2, '0').repeat(32).slice(0, 64);

export function buildLegalFixture({ role = 'lead', status = 'ready', fail = '', reach = 'all', many = false, now = new Date() }: {
  role?: LegalRole; status?: LegalStatus; fail?: string; reach?: GrantScope; many?: boolean; now?: Date;
} = {}) {
  const day = (n: number) => dayFrom(now, n);
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const lead = role === 'lead';
  const staff = role !== 'member';

  const request = (id: string, number: string, subject: string, state: LegalRequest['status'], extra: Partial<LegalRequest> = {}): LegalRequest => ({
    id, number, kind: 'advice', subject, status: state, origin: { kind: 'legal', table: null, id: null, version: null, handoff_id: null },
    requester: BUYER, assigned_to: REVIEWER, due_on: day(5), mine: false, assigned_to_me: false,
    agreement_id: null, created_at: at(30), updated_at: at(2), version: 3, ...extra,
  });
  let requests: LegalRequest[] = [
    request('r2', 'LR-0013', 'شروط أمر الشراء PO-0007 (تجريبي)', 'in_review', {
      kind: 'agreement_review', assigned_to: ME, assigned_to_me: staff, due_on: day(-3),
      origin: { kind: 'procurement', table: 'app_proc_orders', id: 'po7', version: 3, handoff_id: 'h1' },
    }),
    request('r4', 'LR-0015', 'مراجعة عقد صيانة المصاعد (تجريبي)', 'new', { assigned_to: null, due_on: day(-1) }),
    request('r3', 'LR-0014', 'A long sample subject that keeps going to check how the row wraps on a narrow phone screen without spilling', 'needs_info', {
      requester: ME, mine: true, assigned_to: REVIEWER, due_on: day(4),
    }),
    request('r1', 'LR-0012', 'هل يحق لنا إنهاء عقد الصيانة قبل موعده؟ (تجريبي)', 'answered', { due_on: null }),
    request('r5', 'LR-0011', 'Lease renewal question (sample)', 'closed', { due_on: day(-20), requester: ME, mine: true }),
  ];
  if(fail.startsWith('today'))requests=requests.map(r=>r.id==='r2'?{...r,requester:ME,mine:true}:r);
  if(fail==='today-many')requests.push(...Array.from({length:62},(_,i)=>request('today-request-'+i,'LR-TODAY-'+i,'SYNTHETIC Today request '+String(i).padStart(3,'0'),'in_review',{requester:ME,mine:true,assigned_to:ME,assigned_to_me:true,due_on:day(i%2===0?-2:3)})));
  if (role === 'member') requests = requests.filter((r) => r.mine);
  // ?many=1: more requests than one read returns (the server's limit is 200), to show counts as lower bounds.
  if (many) {
    requests = [...requests, ...Array.from({ length: 210 }, (_, i) => request(`m${i}`, `LR-${String(1000 + i)}`, `طلب تجريبي ${i + 1}`, 'answered', { due_on: null, updated_at: at(100 + i) }))];
  }
  if (status === 'empty') requests = [];

  const notes = new Map<string, Note[]>([['r2', [{ id: 'n1', body: 'ملاحظة خاصة: البند 14 في صالحنا (تجريبي).', by: REVIEWER, at: at(5) }]]]);
  const files = new Map<string, LegalFile[]>([['r2', [{ id: 'lf1', file_id: 'f-q', kind: 'attachment', sha256: sha(7), note: null, name: 'po-0007-terms-sample.pdf', added_by: BUYER, added_at: at(26) }]]]);
  const extra = new Map<string, Partial<LegalRequestDetail>>([
    ['r3', { info_question: 'ما رقم العقد، ومتى أُرسل آخر إشعار؟ (تجريبي)', info_reply: null }],
    ['r1', { summary: 'يحق إنهاء العقد بإشعار مدته 30 يوماً وفق البند 14 (تجريبي).', summary_released_by: REVIEWER, summary_released_at: at(50) }],
    ['r2', { decision: { decision: 'cleared_with_conditions', conditions: 'غرامات التأخير بعد اليوم 30 (تجريبي)', notes: null, version_no: 2, decided_at: at(10) },
      agreement: { id: 'a1', number: 'LA-0003', title: 'اتفاقية توريد إطارية (تجريبي)', status: 'cleared' } }],
  ]);

  const detail = (r: LegalRequest): LegalRequestDetail => {
    const open = ['new', 'needs_info', 'in_review'].includes(r.status);
    const live = r.status !== 'closed' && r.status !== 'withdrawn';
    const assignedToMe = r.assigned_to?.id === ME.id;
    return {
      ...r,
      question: r.kind === 'agreement_review'
        ? 'الشروط: رسوم 7.5% من الإيجار المحصّل؛ حد اعتماد الصيانة 1,500 ريال.\nTerms: fee 7.5% of rent collected; repair approval limit 1,500 SAR.'
        : 'نريد إنهاء عقد الصيانة لأن الأعمال متأخرة ثلاثة أشهر. ما الخيارات؟ (تجريبي)',
      info_question: null, info_reply: null, summary: null, summary_released_by: null, summary_released_at: null, close_reason: null, party: null,
      decision: null, agreement: null, handoff: null,
      files: staff ? files.get(r.id) ?? [] : (files.get(r.id) ?? []).filter((f) => f.added_by?.id === ME.id),
      notes: staff ? notes.get(r.id) ?? [] : null,
      history: staff ? [{ at: r.updated_at, by: REVIEWER, entity: 'request', action: 'request_assigned', details: {}, reason: null }] : null,
      staff,
      can: {
        assign: live && lead, ask_info: (r.status === 'new' || r.status === 'in_review') && (lead || (staff && assignedToMe)),
        reply: r.status === 'needs_info' && r.requester?.id === ME.id,
        release: staff && ['new', 'needs_info', 'in_review', 'answered'].includes(r.status) && (lead || assignedToMe),
        close: live && lead, withdraw: open && r.requester?.id === ME.id && !r.origin.handoff_id,
        note: staff, attach: live && (staff || r.requester?.id === ME.id), create_agreement: staff && live && !r.agreement_id,
      },
      ...extra.get(r.id),
    };
  };

  const agreement = (id: string, number: string, title: string, state: Agreement['status'], extraA: Partial<Agreement> = {}): Agreement => ({
    id, number, title, kind: 'supplier_agreement', status: state, party: null, counterparty: null,
    origin: { kind: 'procurement', table: 'app_proc_orders', id: 'po7', version: 3, handoff_id: 'h1' }, owner: BUYER, reviewer: REVIEWER,
    execution_required: true, version_no: 3, on_hold: false, amends_id: null, updated_at: at(3), version: 9, ...extraA,
  });
  const reviewing = [agreement('a2', 'LA-0004', 'اتفاقية إدارة أملاك برج النرجس (تجريبي)', 'in_review', { reviewer: ME })];
  const copy: SignedCopy = {
    id: 'sc1', execution_id: 'e1', version_no: 3, file_id: 'f-signed', file_name: 'signed-sample.pdf', sha256: sha(44), status: 'reconciliation', note: null,
    corrects_id: null, correction_reason: null, checks: null, check_note: null, uploaded_by: REVIEWER, uploaded_at: at(4), verified_by: null, verified_at: null,
    rejected_by: null, rejected_at: null, reject_reason: null, version: 1, can_check: lead,
  };
  const handoff = (id: string, type: string, labelAr: string, labelEn: string, from: string, version: number, extraH: Partial<Handoff> = {}): Handoff => ({
    id, type: type as Handoff['type'], label_ar: labelAr, label_en: labelEn, from_kind: from, to_kind: 'legal', source_table: 'x', source_id: `${id}-src`,
    source_version: version, payload: {}, status: 'open', outcome: null, answer: {}, target_table: null, target_id: null, answered_mode: null, evidence: null,
    refusal_code: null, reason: null, opened_by: { id: BUYER.id, name: BUYER.name, name_en: BUYER.name_en ?? null }, opened_at: at(6), closed_by: null, closed_at: null, version: 1, receiver_on: true,
    can: { record_evidence: false, answer: lead }, ...extraH,
  } as Handoff);
  let incoming: Handoff[] = status === 'empty' ? [] : [
    handoff('h7', 'proc_legal', 'أمر شراء أو اتفاقية مورد للمراجعة القانونية (تجريبي)', 'Order or supplier agreement for legal review (sample)', 'procurement', 4),
    handoff('h8', 'hr_terms_review', 'شروط توظيف للمراجعة القانونية (تجريبي)', 'Employment terms for legal review (sample)', 'hr', 2),
    handoff('h9', 'proc_legal', 'اتفاقية مورد أرسلتها أنت (تجريبي)', 'A supplier agreement you sent (sample)', 'procurement', 1,
      { opened_by: { id: ME.id, name: ME.name, name_en: ME.name_en ?? null }, can: { record_evidence: false, answer: false } }),
  ];

  const never = () => new Promise<never>(() => undefined);
  const refuse = () => Promise.reject(new Error('preview_offline: the sample connection is off'));
  const failing = (code: string) => (fail === 'act' ? Promise.reject(new Error(`${code}: preview`)) : null);
  const read = <T,>(value: () => T): Promise<T> => (status === 'loading' ? never() : status === 'failed' ? refuse() : Promise.resolve(value()));
  const touch = (id: string, change: Partial<LegalRequest>) => {
    requests = requests.map((r) => (r.id === id ? { ...r, ...change, version: r.version + 1, updated_at: new Date().toISOString() } : r));
    return requests.find((r) => r.id === id)!;
  };
  const people = [ME, REVIEWER];
  let nextNumber = 20;
  let staleDone = false;

  const today = (): Today => ({
    today: day(0), notice_days: 14, legal_on: true, system_owner: false,
    my_requests: requests.filter((r) => r.mine),
    assigned: status === 'empty' ? [] : requests.filter((r) => r.assigned_to?.id === ME.id && ['new', 'needs_info', 'in_review'].includes(r.status)),
    reviewing: status === 'empty' || !staff ? [] : reviewing,
    to_triage: lead ? { requests: 1, handoffs: incoming.length } : null,
    to_clear: lead ? (status === 'empty' ? [] : reviewing) : null,
    to_sign: null,
    to_verify: lead ? (status === 'empty' ? [] : [{ agreement: agreement('a1', 'LA-0003', 'اتفاقية توريد إطارية (تجريبي)', 'executed'), copy }]) : null,
    obligations: [], can: { ask: true },
  });

  const api: LegalApi = {
    today: () => read(today),
    requests: (q = {}) => read(() => {
      const search = (q.search ?? '').toLowerCase();
      const rows = requests.filter((r) => (!q.status || q.status.includes(r.status))
        && (!q.scope || (q.scope === 'mine' && r.mine) || (q.scope === 'assigned' && r.assigned_to?.id === ME.id)
          || (q.scope === 'unassigned' && !r.assigned_to && r.status !== 'closed' && r.status !== 'withdrawn'))
        && (!search || r.number.toLowerCase().includes(search) || r.subject.toLowerCase().includes(search)));
      return { requests: rows.slice(0, 200), can: { create: true, triage: lead, staff } };
    }),
    request: (id) => read(() => {
      const r = requests.find((x) => x.id === id);
      if (!r) throw new Error('not_found: request');
      return detail(r);
    }),
    submitRequest: async (fields) => {
      const failed = failing('legal_off'); if (failed) return failed;
      nextNumber += 1;
      const r = request(`r${nextNumber}`, `LR-00${nextNumber}`, String(fields.subject), 'new', {
        kind: String(fields.kind), requester: ME, mine: true, assigned_to: null, due_on: (fields.due_on as string | null) ?? null, created_at: new Date().toISOString(),
      });
      requests = [r, ...requests];
      return detail(r);
    },
    requestAct: async (id, version, name, fields = {}) => {
      const failed = failing('stale_version'); if (failed) return failed;
      // ?fail=stale: a colleague changed the request just before the first act, so it is refused once as stale.
      if (fail === 'stale' && !staleDone) { staleDone = true; touch(id, {}); throw new Error('stale_version: preview'); }
      const r = requests.find((x) => x.id === id);
      if (!r) throw new Error('not_found: request');
      if (r.version !== version) throw new Error('stale_version: preview');
      if (name === 'assign') touch(id, { assigned_to: people.find((p) => p.id === fields.reviewer_id) ?? REVIEWER, assigned_to_me: fields.reviewer_id === ME.id, status: r.status === 'new' ? 'in_review' : r.status });
      if (name === 'ask_info') { touch(id, { status: 'needs_info' }); extra.set(id, { ...extra.get(id), info_question: String(fields.question), info_reply: null }); }
      if (name === 'reply') { touch(id, { status: r.assigned_to ? 'in_review' : 'new' }); extra.set(id, { ...extra.get(id), info_reply: String(fields.reply) }); }
      if (name === 'release') { touch(id, { status: 'answered' }); extra.set(id, { ...extra.get(id), summary: String(fields.summary), summary_released_by: ME, summary_released_at: new Date().toISOString() }); }
      if (name === 'close') touch(id, { status: 'closed' });
      if (name === 'withdraw') touch(id, { status: 'withdrawn' });
      return detail(requests.find((x) => x.id === id)!);
    },
    incoming: () => read(() => incoming),
    intake: async (handoffId) => {
      const failed = failing('handoff_closed'); if (failed) return failed;
      const h = incoming.find((x) => x.id === handoffId);
      if (!h) throw new Error('handoff_closed: preview');
      incoming = incoming.filter((x) => x.id !== handoffId);
      nextNumber += 1;
      const r = request(`r${nextNumber}`, `LR-00${nextNumber}`, h.label_ar, 'new', {
        kind: 'agreement_review', requester: h.opened_by, assigned_to: null, due_on: day(5),
        origin: { kind: h.from_kind, table: 'x', id: h.source_id, version: h.source_version, handoff_id: h.id },
      });
      requests = [r, ...requests];
      return detail(r);
    },
    intakeRefuse: async (handoffId) => {
      const failed = failing('handoff_closed'); if (failed) return failed;
      const h = incoming.find((x) => x.id === handoffId)!;
      incoming = incoming.filter((x) => x.id !== handoffId);
      return { ...h, status: 'refused' } as Handoff;
    },
    saveAgreement: async () => {
      const failed = failing('agreement_open'); if (failed) return failed;
      return { id: 'a9' } as never;
    },
    addNote: async (_entity, id, body) => {
      const failed = failing('legal_off'); if (failed) return failed;
      const note = { id: `n-${Date.now()}`, body, by: ME, at: new Date().toISOString() };
      notes.set(id, [...(notes.get(id) ?? []), note]);
      return note;
    },
    attach: async (_entity, id, fileId, sha256) => {
      const file: LegalFile = { id: `lf-${fileId}`, file_id: fileId, kind: 'attachment', sha256, note: null, name: fileId.replace(/^qa-/, ''), added_by: ME, added_at: new Date().toISOString() };
      files.set(id, [...(files.get(id) ?? []), file]);
      return file;
    },
    upload: async (file) => ({ id: `qa-${file.name}`, sha256: sha(file.size % 250) }),
    openFile: async () => { document.documentElement.dataset.openedFile = 'yes'; },
    people: () => read(() => people),
    hrTerms: () => refuse(),
    switches: () => read(() => [{ kind: 'legal', enabled: true, reason: null }]),
    // The rest of Legal is not on these two screens.
    agreements: refuse, agreement: refuse, addVersion: refuse, setAnnex: refuse, saveIssue: refuse, clear: refuse, addLink: refuse, voidLink: refuse,
    decide: refuse, addSignedCopy: refuse, checkSignedCopy: refuse, removeFile: refuse, matters: refuse, matter: refuse, saveMatter: refuse,
    setMatterPerson: refuse, obligations: refuse, saveObligation: refuse, closeObligation: refuse, standardTerms: refuse, addStandardTerms: refuse,
    decideStandardTerms: refuse, holds: refuse, parties: refuse, placeHold: refuse, liftHold: refuse, recordEvidence: refuse, settings: refuse, saveSettings: refuse,
  };

  const keys = status === 'no-access' ? [] : KEYS[role];
  const access = {
    user_id: ME.id, is_owner: false, kinds: [], model_grants: [],
    workspaces: [{
      id: 'lw', kind: 'legal', name_en: 'Legal', name_ar: 'الشؤون القانونية', member: true, can_configure: lead,
      permissions: Object.fromEntries(keys.map((k) => [k, (k === 'legal.agreements.view' ? reach : 'all') as GrantScope])),
    }],
  } as unknown as MyAccess;

  return {
    api,
    access,
    currentUserId: ME.id,
    users: [{ id: ME.id, name_ar: ME.name, name_en: ME.name_en, profile_id: 'qa', is_active: true }],
    profiles: [{ id: 'qa', name: 'QA', is_admin: false, permissions: {} }],
  };
}
