import type { HomeApi, HomeNow, HomePeriod, HomeRange } from '@/lib/home/client';

/** Original pure Home DTOs, deliberately longer than one phone page. No live client or mutations. */
export function homeFixture(params: URLSearchParams) {
  const calls: Array<{ method: string; actor: string; range?: HomeRange }> = [];
  const waiting: Array<() => void> = [];
  let actor = 'A', fail = params.get('state') === 'failed', denied = params.get('state') === 'no-access';
  let hold = params.get('state') === 'loading', nextHeld = false;
  const empty = params.get('state') === 'empty';
  const now = (who: string): HomeNow => {
    const rows = (kind: string) => empty ? [] : Array.from({ length: 62 }, (_, i) => ({ client_id: `client-${i}`, task_id: kind === 'overdue' ? `task-${i}` : undefined,
      name: `PRIVATE-${who} ${kind} ${String(i + 1).padStart(2, '0')}`, at: '2026-11-16T06:12:00Z', type: 'whatsapp_follow_up', rep: 'SYNTHETIC representative',
      text: 'SYNTHETIC message with original read-only context', what: 'message', why: 'result:interested' }));
    return { at: '2026-11-16T06:12:00Z', overdue: { count: empty ? 0 : 86, rows: rows('overdue') }, waiting: { count: empty ? 0 : 62, rows: rows('waiting') },
      missed_calls: { count: empty ? 0 : 62, rows: rows('missed_calls') }, no_task: { count: empty ? 0 : 62, rows: rows('no_task') },
      hot: rows('hot'), hot_count: empty ? 0 : 78,
      visits: empty ? [] : Array.from({ length: 62 }, (_, i) => ({ id: `visit-${i}`, client_id: `client-${i}`, name: `PRIVATE-${who} visit ${String(i + 1).padStart(2, '0')}`,
        at: new Date(Date.now() + (i % 2 ? 27 : 3) * 3600000).toISOString(), status: i % 2 ? 'scheduled' : 'confirmed', project: 'SYNTHETIC project', rep: 'SYNTHETIC representative' })) };
  };
  const period = (who: string, range: HomeRange): HomePeriod => ({ range, from: '2026-11-16T00:00:00Z', to: '2026-11-16T06:12:00Z',
    now: { new_clients: empty ? 0 : range === 'week' ? 106 : 9, reached: 14, booked: 2, visits: 1, reserved: 0 },
    before: { new_clients: 12, reached: 10, booked: 2, visits: 0, reserved: 0 },
    sources: empty ? [] : [{ source: 'campaign', clients: 72, contacted: 11 }, { source: 'whatsapp', clients: 14, contacted: 9 }, { source: 'manual', clients: 14, contacted: 4 }, { source: 'call', clients: 6, contacted: 6 }],
    team: empty ? [] : Array.from({ length: 62 }, (_, i) => ({ user_id: i === 61 ? null : `person-${i}`, name: i === 61 ? null : `PRIVATE-${who} person ${String(i + 1).padStart(2, '0')}`,
      done: 46 + i, due: 6, overdue: 84, calls: 14, connected: 9, booked: 12 })),
    projects: empty ? [] : Array.from({ length: 62 }, (_, i) => ({ id: `project-${i}`, name: `PRIVATE-${who} project ${String(i + 1).padStart(2, '0')}`, interest: 426, booked: 12, visits: 8, reserved: 0, units: 17 })) });
  const read = async <T,>(method: string, make: (who: string) => T, range?: HomeRange) => {
    const who = actor, error = fail, refuse = denied, held = hold || nextHeld;
    nextHeld = false; calls.push({ method, actor: who, range });
    if (held) await new Promise<void>((resolve) => waiting.push(resolve));
    if (refuse) throw new Error('Permission required: Sales');
    if (error) throw new Error('SYNTHETIC offline connection');
    return make(who);
  };
  const api: HomeApi = { now: () => read('now', now), period: (range) => read('period', (who) => period(who, range), range) };
  return { api, calls, controls: { actor: (who: string) => { actor = who; }, fail: (value: boolean) => { fail = value; }, deny: (value: boolean) => { denied = value; },
    hold: () => { hold = true; }, release: () => { hold = false; waiting.splice(0).forEach((resolve) => resolve()); }, holdNext: () => { nextHeld = true; } } };
}
