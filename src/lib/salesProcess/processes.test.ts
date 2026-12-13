import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS } from './config';
import {
  JOURNEY_PROCESSES, PROCESSES, SERVICE_PROCESSES, getProcess, processOfMilestone, processOfSequence, processOfTaskType, unassignedCatalogItems,
} from './processes';
import type { SalesProcessConfig } from './types';

const catalog = DEFAULT_SALES_PROCESS;

describe('sales process registry', () => {
  it('has the six journey processes in order and the four service processes', () => {
    expect(JOURNEY_PROCESSES.map((p) => p.key)).toEqual(['lead_to_appointment', 'appointment_visit', 'after_visit', 'reservation', 'financing', 'ownership_transfer']);
    expect(JOURNEY_PROCESSES.map((p) => p.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(SERVICE_PROCESSES.map((p) => p.key)).toEqual(['incoming_message', 'missed_call', 'safety_net', 'quality_review']);
    expect(SERVICE_PROCESSES.map((p) => p.order)).toEqual([7, 8, 9, 10]);
    for (const p of PROCESSES) {
      expect(p.name_en && p.name_ar && p.purpose_en && p.purpose_ar && p.trigger_en && p.trigger_ar, p.key).toBeTruthy();
    }
  });

  it('every catalog task type, milestone and sequence belongs to exactly one process', () => {
    for (const t of catalog.followup_types) {
      expect(PROCESSES.filter((p) => p.task_types.includes(t.type)).length, t.type).toBe(1);
    }
    for (const m of Object.keys(catalog.milestones ?? {})) {
      expect(PROCESSES.filter((p) => (p.milestones as string[]).includes(m)).length, m).toBe(1);
    }
    for (const s of Object.keys(catalog.sequences ?? {})) {
      expect(PROCESSES.filter((p) => p.sequences.includes(s)).length, s).toBe(1);
    }
    expect(unassignedCatalogItems(catalog)).toEqual({ types: [], milestones: [], sequences: [] });
  });

  it('the registry names nothing the catalog does not have (no retired offers or payment follow-up)', () => {
    const types = new Set(catalog.followup_types.map((t) => t.type));
    for (const p of PROCESSES) {
      for (const t of p.task_types) expect(types.has(t), `${p.key}: ${t}`).toBe(true);
      for (const m of p.milestones) expect(catalog.milestones?.[m], `${p.key}: ${m}`).toBeDefined();
      for (const s of p.sequences) expect(catalog.sequences?.[s], `${p.key}: ${s}`).toBeDefined();
      if (p.trigger_milestone) expect(p.milestones).toContain(p.trigger_milestone);
    }
    expect(processOfTaskType('offer_follow_up')).toBeNull();
    expect(processOfTaskType('reservation_payment_follow_up')).toBeNull();
    expect(processOfMilestone('offer_issued')).toBeNull();
  });

  it('a new catalog item without a process is reported (so the test above fails when the seed grows)', () => {
    const grown: SalesProcessConfig = structuredClone(catalog);
    grown.followup_types.push({ ...structuredClone(grown.followup_types[0]!), type: 'new_type' as never });
    grown.sequences = { ...grown.sequences, orphan: { ...grown.sequences!.unknown_interest!, label_en: 'Orphan' } };
    expect(unassignedCatalogItems(grown)).toEqual({ types: ['new_type'], milestones: [], sequences: ['orphan'] });
    // A sequence added in the app follows the process of the task that starts it.
    const started: SalesProcessConfig = structuredClone(grown);
    started.followup_types.find((t) => t.type === 'follow_up_call_after_visit')!.allowed_outcomes[0]!.next_action_preview = { kind: 'start_sequence', sequence: 'orphan' };
    expect(processOfSequence('orphan', started)).toBe('after_visit');
  });

  it('exits lead to another existing process; the journey ends only in process 6', () => {
    for (const p of PROCESSES) {
      for (const e of p.exits) {
        expect(getProcess(e.to), `${p.key} → ${e.to}`).toBeDefined();
        expect(e.to).not.toBe(p.key);
        expect(e.en && e.ar).toBeTruthy();
      }
    }
    expect(getProcess('ownership_transfer')!.exits).toEqual([]);
    for (const p of JOURNEY_PROCESSES.slice(0, 5)) expect(p.exits.length, p.key).toBeGreaterThan(0);
    // The owner-agreed exits.
    const exits = Object.fromEntries(PROCESSES.map((p) => [p.key, p.exits.map((e) => e.to).sort()]));
    expect(exits.lead_to_appointment).toEqual(['appointment_visit']);
    expect(exits.appointment_visit).toEqual(['after_visit', 'lead_to_appointment']);
    // Another visit is booked from the after-visit call itself (owner, 2026-10-19; migration 20261019100000).
    expect(exits.after_visit).toEqual(['appointment_visit', 'lead_to_appointment', 'reservation']);
    expect(exits.reservation).toEqual(['financing', 'lead_to_appointment', 'ownership_transfer']);
    expect(exits.financing).toEqual(['ownership_transfer', 'reservation']);
  });
});
