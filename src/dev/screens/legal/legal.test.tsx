import { describe, expect, it } from 'vitest';
import { agreementTone, daysLate, lateText, requestTone } from '@/pages/Legal/legalStandard';
import { effectiveView, mainRequestAction, viewCounts } from '@/pages/Legal/RequestsPage';
import { chooseLane, inQueueOrder, queueRows, type QueueData } from '@/pages/Legal/ReviewQueuePage';
import { buildLegalFixture, ME } from './fixture';

const NOW = new Date('2026-11-12T09:00:00Z');
const TODAY = '2026-11-12';

describe('Legal review queue and requests on the design standard', () => {
  it('says how late a request is in words, only for a day already past (P11.2)', () => {
    expect(daysLate('2026-11-09', TODAY)).toBe(3);
    expect(daysLate(TODAY, TODAY)).toBe(0);
    expect(daysLate('2026-11-20', TODAY)).toBe(0);
    expect(daysLate(null, TODAY)).toBe(0);
    expect(lateText(1, 'ar')).toBe('متأخر يوماً');
    expect(lateText(2, 'ar')).toBe('متأخر يومين');
    expect(lateText(3, 'ar')).toBe('متأخر 3 أيام');
    expect(lateText(12, 'ar')).toBe('متأخر 12 يوماً');
    expect(lateText(1, 'en')).toBe('1 day late');
    expect(lateText(0, 'en')).toBe('');
  });

  it('uses green only for done and red only for a refusal (B1.6)', () => {
    expect(requestTone('answered')).toBe('success');
    expect(requestTone('needs_info')).toBe('sand');
    expect(requestTone('closed')).toBe('quiet');
    expect(agreementTone('cleared')).toBe('success');
    expect(agreementTone('refused')).toBe('danger');
    expect(agreementTone('changes_required')).toBe('sand');
  });

  it('counts each saved view with the server scopes’ own rules', async () => {
    const { api } = buildLegalFixture({ role: 'lead', now: NOW });
    const { requests } = await api.requests({});
    expect(viewCounts(requests)).toEqual({ all: 5, mine: 2, assigned: 1, unassigned: 1 });
    // The views match what the server returns for each scope.
    for (const scope of ['mine', 'assigned', 'unassigned'] as const) {
      expect((await api.requests({ scope })).requests.length).toBe(viewCounts(requests)[scope]);
    }
  });

  it('falls back to «كل ما أراه» for a view the person may not use', () => {
    expect(effectiveView('assigned', { staff: false, triage: false })).toBe('all');
    expect(effectiveView('unassigned', { staff: true, triage: false })).toBe('all');
    expect(effectiveView('unassigned', { staff: true, triage: true })).toBe('unassigned');
    expect(effectiveView('nonsense', undefined)).toBe('all');
  });

  it('makes the person’s next step the one main action on an open request (P1.2)', async () => {
    const lead = buildLegalFixture({ role: 'lead', now: NOW });
    expect(mainRequestAction(await lead.api.request('r2'))).toBe('release');
    expect(mainRequestAction(await lead.api.request('r4'))).toBe('assign');
    const member = buildLegalFixture({ role: 'member', now: NOW });
    expect(mainRequestAction(await member.api.request('r3'))).toBe('reply');
    expect(mainRequestAction(await member.api.request('r5'))).toBeNull();
  });

  it('puts the reviewer’s own work first and late rows first (L6.1, L1.3)', async () => {
    const { api } = buildLegalFixture({ role: 'lead', now: NOW });
    const data: QueueData = { incoming: await api.incoming(), unassigned: (await api.requests({ scope: 'unassigned' })).requests, today: await api.today() };
    const ctx = { language: 'ar' as const, me: ME.id, today: TODAY, now: NOW };
    const mine = queueRows('mine', data, ctx);
    expect(mine.map((row) => row.code)).toEqual(['LR-0013', 'LA-0004']);
    expect(mine[0]!.late).toBe('متأخر 3 أيام');
    expect(mine[0]!.open).toBe('/legal/requests?open=r2');
    expect(mine[1]!.open).toBe('/legal/agreements?open=a2');
    const incoming = queueRows('incoming', data, ctx);
    expect(incoming.find((row) => row.handoff?.id === 'h9')!.why).toBe('أرسلتها بنفسك، فيستلمها زميل.');
    expect(incoming.find((row) => row.handoff?.id === 'h7')!.why).toBe('');
    const shuffled = [{ ...mine[1]! }, { ...mine[0]! }];
    expect(inQueueOrder(shuffled)[0]!.code).toBe('LR-0013');
    const counts = { mine: 0, clear: 1, verify: 1, incoming: 3, unassigned: 1 };
    expect(chooseLane('', ['mine', 'clear', 'verify', 'incoming', 'unassigned'], counts)).toBe('clear');
    expect(chooseLane('incoming', ['mine', 'clear', 'verify', 'incoming', 'unassigned'], counts)).toBe('incoming');
    expect(chooseLane('incoming', ['mine'], counts)).toBe('mine');
    expect(chooseLane('', [], counts)).toBeNull();
  });

  it('keeps the sample server’s answers to taking on, refusing and closing', async () => {
    const { api } = buildLegalFixture({ role: 'lead', now: NOW });
    const made = await api.intake('h7');
    expect(made.number).toMatch(/^LR-00/);
    expect((await api.incoming()).map((h) => h.id)).toEqual(['h8', 'h9']);
    await api.intakeRefuse('h8', 'not ours');
    expect((await api.incoming()).map((h) => h.id)).toEqual(['h9']);
    const r2 = await api.request('r2');
    const closed = await api.requestAct('r2', r2.version, 'close', { reason: 'done' });
    expect(closed.status).toBe('closed');
    await expect(api.requestAct('r2', r2.version, 'close', { reason: 'again' })).rejects.toThrow('stale_version');
    const failing = buildLegalFixture({ role: 'lead', fail: 'act', now: NOW });
    await expect(failing.api.intake('h7')).rejects.toThrow('handoff_closed');
  });
});
