import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS } from './config';
import { stagesOf } from './lostReasons';
import { PROCESSES, getProcess, type ProcessKey } from './processes';
import {
  overviewGraph, processSummary, processToGraph, taskId, type GraphRole, type Lang, type ProcessGraph, type TaskNodeData, type ServiceNodeData,
} from './graph';
import {
  addSequenceStep, canonicalJson, changedPolicy, getSetting, removeSequenceStep, setFinancingStatus, setMaxAttempts, setMilestoneTaskTiming, setOnMaxTarget,
  setOutcomeAskDate, setOutcomeAssignee, setOutcomePriority, setOutcomeTarget, setOutcomeTiming, setReminder, setReservationDays, setSequenceStep, setSetting,
  validateDrop, type ServiceSettings,
} from './processEdits';
import type { OpsSettings } from '@/lib/access/types';
import type { SalesPolicyConfig } from '@/lib/levelZero/nextAction';
import type { SalesProcessConfig } from './types';

const catalog = DEFAULT_SALES_PROCESS;
const roles: GraphRole[] = [
  { id: 'r1', key: 'manager', name_en: 'Manager', name_ar: 'مدير' },
  { id: 'r2', key: 'agent', name_en: 'Agent', name_ar: 'مسؤول مبيعات' },
  { id: 'r3', key: 'customer_service', name_en: 'Customer service', name_ar: 'خدمة العملاء' },
];
const taskTypes = catalog.followup_types.map((t) => ({ key: t.type, active: true, role_ids: t.type === 'appointment_booking_call' ? ['r2', 'r3'] : ['r2'] }));
const ops: OpsSettings = {
  timezone: 'Asia/Riyadh',
  targets: { message_response_minutes: 5, first_call_minutes: 5, missed_call_callback_minutes: 5, inbound_answer_rate_pct: 95, backlog_due_after_opening_minutes: 5, call_answer_coverages: ['customer_service', 'sales'] },
  escalation: { warn_backup_before_minutes: 2, digest_every_minutes: 120, supervisor_role: 'manager', realtime_for: ['new_lead', 'active_customer'], mode: 'log_only' },
  outside_hours: { ack_enabled: false, ack_template: 'outside_hours_ack', call_callback_after_opening_minutes: 15 },
  health: { stale_minutes: 10 }, capture: { enabled: false, since: null },
  quality: { enabled: true, calls_per_week: 3, conversations_per_week: 3, roles: ['customer_service', 'agent'], weekday: 4 }, digest: { daily_enabled: true },
};
const policy = {
  hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 5, after_visit_attempt_cap: 3, no_show_hours: 24, no_show_grace_minutes: 120,
  unknown_project: 'any_available', cancelled_tasks_count: true, default_contact_time: '10:00',
  live_response_types: ['missed_call_callback', 'appointment_booking_call', 'evening_intro_call'], live_response_new_only: ['appointment_booking_call'],
  backstop_enabled: true, backstop_grace_minutes: 60, backstop_followup_type: 'whatsapp_follow_up', backstop_no_show_type: 'no_show_recovery_call', backstop_max_per_tick: 25,
  overdue_notify_enabled: true, overdue_max_per_tick: 100, overdue_notify_assignee_minutes: 30, overdue_escalate_minutes: 240,
  coverage_by_role: { customer_service: 'customer_service' }, default_coverage: 'sales',
} as SalesPolicyConfig;
const settings: ServiceSettings = { ops, policy };
const graph = (key: ProcessKey, lang: Lang = 'en', expandAll = true, c: SalesProcessConfig = catalog) => processToGraph(key, c, settings, taskTypes, roles, lang, { expandAll });

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}
function overlaps(g: ProcessGraph): string[] {
  const bad: string[] = [];
  for (let i = 0; i < g.nodes.length; i += 1) for (let j = i + 1; j < g.nodes.length; j += 1) {
    const a = g.nodes[i]!; const b = g.nodes[j]!;
    if (a.position.x < b.position.x + b.width && b.position.x < a.position.x + a.width && a.position.y < b.position.y + b.height && b.position.y < a.position.y + a.height)
      bad.push(`${a.id} × ${b.id}`);
  }
  return bad;
}

describe('process canvases (graph derivation)', () => {
  it('every process derives in both languages with a trigger, its tasks and labelled lines', () => {
    for (const p of PROCESSES) for (const lang of ['en', 'ar'] as const) {
      const g = graph(p.key, lang);
      expect(g.nodes.filter((n) => n.kind === 'trigger'), `${p.key} trigger`).toHaveLength(1);
      for (const t of p.task_types) expect(g.nodes.some((n) => n.id === taskId(t)), `${p.key} ${t}`).toBe(true);
      expect(g.edges.length, p.key).toBeGreaterThan(0);
      for (const e of g.edges) {
        expect(e.label, e.id).toBeTruthy();
        expect(e.sentence, e.id).toBeTruthy();
        expect(g.nodes.some((n) => n.id === e.source), `${e.id} source`).toBe(true);
        expect(g.nodes.some((n) => n.id === e.target), `${e.id} target ${e.target}`).toBe(true);
      }
      if (p.kind === 'service') expect(g.nodes.some((n) => n.kind === 'service'), p.key).toBe(true);
    }
  });

  it('every outcome has exactly one primary line (possibly shared) for each stage it can set, a "↻ again" row, or an explicit "no next step"', () => {
    for (const p of PROCESSES) {
      const g = graph(p.key);
      for (const type of p.task_types) {
        const t = catalog.followup_types.find((x) => x.type === type)!;
        const node = g.nodes.find((n) => n.id === taskId(type))!.data as TaskNodeData;
        for (const o of [...t.allowed_outcomes.map((x) => [x, false] as const), ...(t.system_outcomes ?? []).map((x) => [x, true] as const)]) {
          const primary = g.edges.filter((e) => (e.refs ?? [e.ref]).some((r) => r.kind === 'outcome' && r.type === type && r.value === o[0].value && r.system === o[1] && r.part === 'primary'));
          const row = node.rows.find((r) => r.value === o[0].value && r.system === o[1])!;
          // Only a closing outcome whose stage depends on the loss reason has a second line.
          const lines = o[0].is_terminal ? Math.max(1, stagesOf(o[0].client_update_preview).length) : 1;
          expect(primary.length + (row.deadEnd ? 1 : 0) + (row.loop ? 1 : 0), `${type}.${o[0].value}`).toBe(lines);
          expect(row.summary).toMatch(/^If /);
        }
      }
    }
  });

  it('declared exits produce "go to" boxes, and every "go to" box is a declared exit', () => {
    for (const p of PROCESSES) {
      const g = graph(p.key);
      const gotoProcesses = new Set(g.nodes.filter((n) => n.kind === 'goto').map((n) => n.id.split(':')[1]));
      for (const e of p.exits) expect(gotoProcesses.has(e.to), `${p.key} → ${e.to}`).toBe(true);
      for (const to of gotoProcesses) expect(p.exits.map((e) => e.to), `${p.key} has an undeclared exit to ${to}`).toContain(to);
      expect(g.nodes.filter((n) => n.kind === 'missing'), p.key).toEqual([]);
    }
  });

  it('labels lines in plain words: timing, caps, variants, waiting and the appointment', () => {
    const g1 = graph('lead_to_appointment');
    const line = (type: string, value: string, part = 'primary') => g1.edges.find((e) => e.id === `e:${type}:o:${value}:${part}`)!;
    expect(line('appointment_booking_call', 'interested')).toMatchObject({ label: '+2 days at 10:00', quiet: true });
    expect(line('appointment_booking_call', 'interested', 'v0')).toMatchObject({ style: 'dotted' });
    expect(line('appointment_booking_call', 'interested', 'v0').label).toMatch(/^if recorded by Customer service \(not the owner\) · Evening introduction call next opening \(sales hours\)/);
    expect(line('appointment_booking_call', 'no_answer', 'max')).toMatchObject({ style: 'dashed', target: 'seq:unknown_interest' });
    expect(line('appointment_booking_call', 'no_answer', 'max').label).toMatch(/^after 2× · /);
    expect(line('appointment_booking_call', 'appointment_booked').target).toBe('goto:appointment_visit:@appointment');
    expect(line('appointment_booking_call', 'interested').sentence).toBe('If Interested → WhatsApp Follow-up +2 days at 10:00, assigned to the owner.');
    const g2 = graph('appointment_visit');
    expect(g2.edges.find((e) => e.id === 'e:appointment_confirmation_call:o:attendance_confirmed:primary')).toMatchObject({ style: 'dashed', target: 'wait:appointment' });
    expect(g2.edges.find((e) => e.id === 'e:r:day_before_call')!.label).toBe('day before 10:00 · call (task)');
    expect(g2.edges.find((e) => e.id === 'e:r:same_day_call')).toMatchObject({ faded: true });
    expect(g2.edges.find((e) => e.id === 'e:i:noshow')!.label).toBe('not visited 120 min after');
    const g3 = graph('after_visit');
    expect(g3.edges.find((e) => e.id === 'e:follow_up_call_after_visit:o:reservation_requested:primary')!.target).toBe('goto:reservation:@reservation');
    const ar = graph('lead_to_appointment', 'ar');
    expect(ar.edges.find((e) => e.id === 'e:appointment_booking_call:o:interested:primary')!.label).toBe('+2 يوم الساعة 10:00');
  });

  it('a retry or checkpoint loop is folded into its row: no line back into the same box', () => {
    for (const p of PROCESSES) for (const e of graph(p.key).edges) expect(e.source === e.target, e.id).toBe(false);
    const g = graph('lead_to_appointment');
    const rows = (g.nodes.find((n) => n.id === taskId('appointment_booking_call'))!.data as TaskNodeData).rows;
    expect(rows.find((r) => r.value === 'no_answer')).toMatchObject({ loop: true,
      target: '↻ again next shift → on shift · up to 2×, then → Never reached: introduction, then weekly WhatsApp · 3 exceptions' });
    expect(rows.find((r) => r.value === 'recontact_later')).toMatchObject({ loop: true, target: '↻ again on chosen date → on shift' });
    expect(rows.find((r) => r.value === 'interested')).toMatchObject({ loop: false, target: '→ WhatsApp Follow-up · +2 days at 10:00 · 1 exception' });
    expect(g.edges.some((e) => e.id === 'e:appointment_booking_call:o:no_answer:primary')).toBe(false);
    // The "then" part of a capped loop still draws its one dashed line.
    expect(g.edges.find((e) => e.id === 'e:appointment_booking_call:o:no_answer:max')).toMatchObject({ style: 'dashed', target: 'seq:unknown_interest' });
    // Checkpoint loops: financing, transfer, reservation documents.
    for (const [key, type] of [['financing', 'financing_follow_up'], ['ownership_transfer', 'ownership_transfer_follow_up'], ['reservation', 'reservation_document_follow_up']] as const) {
      const r = (graph(key).nodes.find((n) => n.id === taskId(type))!.data as TaskNodeData).rows;
      expect(r.find((x) => x.value === 'no_answer')!.loop, type).toBe(true);
    }
  });

  it('outcomes of one task that lead to the same box share one line (bundled); every outcome keeps its row and handle', () => {
    const g = graph('lead_to_appointment');
    const toUnqualified = g.edges.filter((e) => e.source === taskId('appointment_booking_call') && e.target === 'end:stage:غير مؤهل');
    expect(toUnqualified).toHaveLength(1);
    expect(toUnqualified[0]!.refs!.map((r) => (r.kind === 'outcome' ? r.value : ''))).toEqual(['not_interested', 'invalid_number', 'duplicate']);
    expect(toUnqualified[0]!.label).toBe('Not interested · Invalid number · Duplicate');
    const node = g.nodes.find((n) => n.id === taskId('appointment_booking_call'))!.data as TaskNodeData;
    expect(node.rows.map((r) => r.handleId)).toContain('o:duplicate');
    // «غير مهتم» goes to Lost or Not qualified by the loss reason: a line to each, and the row says so.
    const toLost = g.edges.filter((e) => e.source === taskId('appointment_booking_call') && e.target === 'end:stage:خاسر');
    expect(toLost.map((e) => e.ref)).toEqual([{ kind: 'outcome', type: 'appointment_booking_call', value: 'not_interested', system: false, part: 'primary' }]);
    expect(node.rows.find((r) => r.value === 'not_interested')!.target).toBe('→ Lost or Unqualified, by reason');
    // No two primary lines left with the same source, target and timing.
    for (const p of PROCESSES) {
      const keys = graph(p.key).edges.filter((e) => e.ref.kind === 'outcome' && e.ref.part === 'primary')
        .map((e) => `${e.source}|${e.target}|${e.style}|${e.target.startsWith('end:') ? '' : e.label}|${e.badge ?? ''}`);
      expect(new Set(keys).size, p.key).toBe(keys.length);
    }
  });

  it('service processes show their settings on the boxes', () => {
    const lines = (key: ProcessKey, step: string) => (graph(key).nodes.find((n) => n.id === `svc:${step}`)!.data as ServiceNodeData);
    expect(lines('incoming_message', 'clock').lines[0]).toEqual({ label: 'Reply within', value: '5 min' });
    expect(lines('incoming_message', 'backup').settings).toEqual(['warn_backup_before_minutes']);
    expect(lines('incoming_message', 'late').lines.map((l) => l.value)).toEqual(['Manager', 'new leads, active customers', '120 min', 'Log only']);
    expect(lines('missed_call', 'due').lines[1]!.value).toBe('whoever is on shift');
    expect(lines('safety_net', 'backstop').lines.map((l) => l.value)).toEqual(['On', '60 min', 'WhatsApp Follow-up', 'No-Show Recovery Call', '25']);
    expect(lines('quality_review', 'sample').lines[1]!.value).toBe('3 + 3');
    expect(graph('incoming_message').edges.some((e) => e.target === taskId('promised_answer'))).toBe(true);
    expect(processSummary('incoming_message', catalog, settings, 'en')).toEqual(['Reply within 5 min', 'Person on duty warned 2 min before']);
  });

  it('the layout is deterministic, left to right, and nothing overlaps', () => {
    for (const p of PROCESSES) for (const lang of ['en', 'ar'] as const) for (const expandAll of [true, false]) {
      const a = graph(p.key, lang, expandAll);
      const b = graph(p.key, lang, expandAll);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(overlaps(a), `${p.key} ${lang}`).toEqual([]);
      const trigger = a.nodes.find((n) => n.kind === 'trigger')!;
      const ends = a.nodes.filter((n) => n.kind === 'end' || n.kind === 'goto');
      for (const e of ends) {
        if (lang === 'en') expect(e.position.x, e.id).toBeGreaterThan(trigger.position.x);
        else expect(e.position.x, e.id).toBeLessThan(trigger.position.x);
      }
    }
    const o = overviewGraph(catalog, settings, 'en');
    expect(o.nodes).toHaveLength(10);
    expect(overlaps(o)).toEqual([]);
    expect(o.edges.map((e) => e.id)).toContain('e:x:reservation:financing');
  });

  it('collapsed secondary outcomes keep their lines on the "More" handle', () => {
    const g = graph('lead_to_appointment', 'en', false);
    const node = g.nodes.find((n) => n.id === taskId('appointment_booking_call'))!.data as TaskNodeData;
    expect(node.hiddenCount).toBe(3);
    expect(g.edges.find((e) => e.id === 'e:appointment_booking_call:o:wants_rent:primary')!.sourceHandle).toBe('more');
  });
});

describe('canvas edits', () => {
  const frozen = deepFreeze(structuredClone(catalog));
  const ref = { type: 'appointment_booking_call', value: 'interested' };

  it('never mutate the input; a no-op returns the same object (byte-identical save)', () => {
    const before = JSON.stringify(frozen);
    const noop: SalesProcessConfig[] = [
      setOutcomeTiming(frozen, ref, 'primary', { value: 2, unit: 'days' }),
      setOutcomeAssignee(frozen, ref, 'primary', 'owner'),
      setOutcomePriority(frozen, ref, 'primary', null),
      setOutcomeTarget(frozen, ref, { kind: 'task', type: 'whatsapp_follow_up' }),
      setMaxAttempts(frozen, { type: 'appointment_booking_call', value: 'no_answer' }, 2),
      setReminder(frozen, 0, { enabled: true }),
      setSequenceStep(frozen, 'unknown_interest', 0, { day: 0 }),
      setReservationDays(frozen, 1),
      setFinancingStatus(frozen, 'rejected', { checkpoint_days: 1 }),
      setMilestoneTaskTiming(frozen, 'visit_recorded', 0, { value: 1, unit: 'days' }),
      setOutcomeTarget(frozen, { type: 'appointment_booking_call', value: 'not_interested' }, { kind: 'task', type: 'whatsapp_follow_up' }),
    ];
    for (const c of noop) expect(c).toBe(frozen);
    expect(JSON.stringify(frozen)).toBe(before);
    expect(JSON.stringify(noop[0])).toBe(JSON.stringify(catalog));
  });

  it('change only what they say and keep the rest', () => {
    const a = setOutcomeTiming(frozen, ref, 'primary', { value: 3, unit: 'days' }, '11:00');
    expect(a).not.toBe(frozen);
    const o = a.followup_types.find((t) => t.type === ref.type)!.allowed_outcomes.find((x) => x.value === 'interested')!;
    expect(o.next_action_preview).toMatchObject({ kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 3, unit: 'days' }, at_time: '11:00' });
    expect(o.next_action_preview!.variants).toHaveLength(1);
    expect(a.followup_types.filter((t) => t.type !== ref.type)).toEqual(frozen.followup_types.filter((t) => t.type !== ref.type));
    const b = setOutcomeTiming(a, ref, 'primary', { value: 2, unit: 'days' }, null);
    expect(canonicalJson(b)).toBe(canonicalJson(frozen));
    const v = setOutcomeTiming(frozen, ref, { variant: 0 }, { value: 30, unit: 'minutes' });
    expect(v.followup_types[0]!.allowed_outcomes[0]!.next_action_preview!.variants![0]).toMatchObject({ delay: { value: 30, unit: 'minutes' }, create_followup_type: 'evening_intro_call' });
    const r = setOutcomeAssignee(frozen, ref, 'primary', 'role:customer_service');
    expect(r.followup_types[0]!.allowed_outcomes[0]!.next_action_preview!.assignee).toBe('role:customer_service');
    const cap = setOnMaxTarget(setMaxAttempts(frozen, ref, 3), ref, { kind: 'sequence', key: 'interested_silent' });
    expect(cap.followup_types[0]!.allowed_outcomes[0]).toMatchObject({ max_attempts: 3, on_max_attempts: { next_action: { kind: 'start_sequence', sequence: 'interested_silent' } } });
    const ask = setOutcomeAskDate(frozen, { type: 'whatsapp_follow_up', value: 'interested' }, true);
    expect(ask.followup_types[1]!.allowed_outcomes[0]).toMatchObject({ requires: { reschedule_contact_date: true }, next_action_preview: { kind: 'schedule_recontact', use_field: 'reschedule_contact_date' } });
    expect(canonicalJson(setOutcomeAskDate(ask, { type: 'whatsapp_follow_up', value: 'interested' }, false))).toBe(canonicalJson(frozen));
    expect(addSequenceStep(frozen, 'unknown_interest').sequences!.unknown_interest!.steps.map((s) => s.day)).toEqual([0, 7, 14, 21, 28, 35]);
    expect(removeSequenceStep(frozen, 'unknown_interest', 4).sequences!.unknown_interest!.steps).toHaveLength(4);
    expect(setReminder(frozen, 1, { enabled: true }).appointment!.reminders[1]!.enabled).toBe(true);
    expect(setReminder(frozen, 0, { delay: { value: -2, unit: 'at_time' }, at_time: '18:00' }).appointment!.reminders[0]).toMatchObject({ delay: { value: -2, unit: 'at_time' }, at_time: '18:00' });
    expect(JSON.stringify(frozen)).toBe(JSON.stringify(catalog));
  });

  it('a drag from an outcome re-routes it (keeping its delay); invalid drops say why', () => {
    const noAnswer = { type: 'appointment_booking_call', value: 'no_answer' };
    const ok = validateDrop(frozen, noAnswer, taskId('whatsapp_follow_up'));
    expect(ok.ok).toBe(true);
    expect(ok.catalog.followup_types[0]!.allowed_outcomes.find((o) => o.value === 'no_answer')!.next_action_preview).toMatchObject({
      kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 0, unit: 'next_period' }, coverage: 'any' });
    expect(validateDrop(frozen, noAnswer, 'goto:after_visit:follow_up_call_after_visit').ok).toBe(true);
    expect(validateDrop(frozen, noAnswer, 'seq:interested_silent').catalog.followup_types[0]!.allowed_outcomes.find((o) => o.value === 'no_answer')!.next_action_preview!.kind).toBe('start_sequence');
    expect(validateDrop(frozen, noAnswer, 'event:appointment_booked')).toMatchObject({ ok: false, reason_en: 'Only outcomes that record an appointment can book one.' });
    expect(validateDrop(frozen, { type: 'whatsapp_follow_up', value: 'appointment_booked' }, 'goto:appointment_visit:@appointment').ok).toBe(true);
    expect(validateDrop(frozen, noAnswer, 'end:stage:خاسر').ok).toBe(false);
    expect(validateDrop(frozen, noAnswer, 'seq:*running').ok).toBe(false);
    expect(validateDrop(frozen, noAnswer, 'wait:appointment').ok).toBe(false);
    expect(validateDrop(frozen, { type: 'appointment_booking_call', value: 'not_interested' }, taskId('whatsapp_follow_up'))).toMatchObject({ ok: false });
    expect(validateDrop(frozen, noAnswer, taskId('quality_review'), new Set(['whatsapp_follow_up']))).toMatchObject({ ok: false });
    for (const r of [validateDrop(frozen, noAnswer, 'end:x'), validateDrop(frozen, { type: 'nope', value: 'x' }, taskId('whatsapp_follow_up'))]) {
      expect(r.catalog).toBe(frozen);
      expect(r.reason_en && r.reason_ar).toBeTruthy();
    }
    // A re-routed outcome appears on the canvas at once.
    const g = processToGraph('lead_to_appointment', ok.catalog, settings, taskTypes, roles, 'en', { expandAll: true });
    expect(g.edges.find((e) => e.id === 'e:appointment_booking_call:o:no_answer:primary')!.target).toBe(taskId('whatsapp_follow_up'));
  });

  it('service settings are edited immutably in the store that owns them', () => {
    const s = deepFreeze(structuredClone(settings));
    expect(setSetting(s, 'message_response_minutes', 5)).toBe(s);
    const a = setSetting(s, 'message_response_minutes', 7);
    expect(a.ops!.targets.message_response_minutes).toBe(7);
    expect(a.policy).toBe(s.policy);
    expect(getSetting(a, 'message_response_minutes')).toBe(7);
    const b = setSetting(s, 'backstop_grace_minutes', 90);
    expect(changedPolicy(s.policy, b.policy)).toEqual({ backstop_grace_minutes: 90 });
    const c = setSetting(s, 'missed_call_live', false);
    expect(c.policy!.live_response_types).toEqual(['appointment_booking_call', 'evening_intro_call']);
    expect(getSetting({ ops: { ...ops, quality: undefined }, policy }, 'quality_weekday')).toBe(4);
    expect(getSetting({ ops: null, policy: null }, 'message_response_minutes')).toBeUndefined();
    expect(setSetting(s, 'escalation_mode', 'live').ops!.escalation.mode).toBe('live');
  });

  it('process names come from the registry', () => {
    expect(getProcess('financing')!.name_ar).toBe('التمويل');
  });
});
