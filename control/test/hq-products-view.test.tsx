// HQ's product pages when a read fails or is refused, and what a person without a permission is offered. The full walk
// through the real database rules is control/test/rendered/hq-products.mjs.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import type { HqSource } from '../app/src/data/hq';
import { ControlI18nProvider } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import type { HqRoute } from '../app/src/pages/hq/routes';

const ID = '00000000-0000-4000-8000-0000000000aa';
const KEYS = ['view', 'discuss', 'plan', 'build', 'check', 'dashboard', 'manage'].map((name) => `hq.products.${name}`);
let mounted: ReactTestRenderer | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '' });
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { hash: '' },
    innerWidth: 1366, innerHeight: 900, scrollY: 0, scrollTo() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });
});
afterEach(async () => { if (mounted) await act(async () => mounted!.unmount()); mounted = null; vi.unstubAllGlobals(); });

const text = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join(' ').replace(/\s+/g, ' ');

/** HQ where the product area answers with `answer`; everything else is the usual sample. */
async function open(route: HqRoute, answer: (op: string) => unknown, keys = KEYS) {
  const base = createFakeHqSource();
  const source: HqSource = { ...base, rpc: (async (name: string, args?: Record<string, unknown>) => {
    if (name !== 'hq_products') return base.rpc(name as never, args as never);
    const op = String(args?.p_op);
    if (op === 'me') return { data: { id: ID, name: 'Sample', keys }, error: null };
    if (op === 'people') return { data: [], error: null };
    const reply = answer(op);
    return reply instanceof Error ? { data: null, error: { message: reply.message, code: (reply as { code?: string }).code } } : { data: reply, error: null };
  }) as unknown as HqSource['rpc'] };
  await act(async () => {
    mounted = create(<ControlI18nProvider initialLanguage="en"><HqRoot hqSource={source} fleetSource={createFakeFleetSource()} fakeMode initialRoute={route} /></ControlI18nProvider>);
    await new Promise((done) => setTimeout(done, 60));
  });
  return mounted!;
}

describe('HQ product pages on the database from before the two plans', () => {
  const old: Record<string, unknown> = {};
  let goalId = ''; let docId = '';
  // The sample database, read before a page is imitated, with its answers put back in their earlier shape.
  beforeAll(async () => {
    vi.unstubAllGlobals();
    const base = createFakeHqSource();
    const read = async (op: string, args: Record<string, unknown> = {}) => { const { data, error } = await base.rpc('hq_products' as never, { p_op: op, p_args: args } as never) as { data: unknown; error: { message: string } | null }; if (error) throw new Error(error.message); return data; };
    const before = (item: unknown) => { const { again: _again, canFit: _canFit, business: _business, ...rest } = item as Record<string, unknown>; return { ...rest, type: 'plan' }; };
    goalId = (await read('goals') as { id: string; title: string }[]).find((g) => g.title === 'قراءة قوائم الأسعار')!.id;
    const { plans: _plans, ...goal } = await read('goal', { id: goalId }) as Record<string, unknown>;
    docId = (goal.plan as { id: string }).id;
    old.goal = { ...goal, plan: before(goal.plan) };
    old.doc = before(await read('doc', { id: docId }));
    const current = old.doc as { all: { id: string; state: string }[] };
    old.version = await read('version', { id: current.all.find((v) => v.state === 'current')!.id });
    for (const op of ['turn', 'live']) old[op] = await read(op, op === 'live' ? { items: [] } : {});
    old.relations = await read('relations', { goalId });
  }, 60_000);
  it('show the one plan there is, and no business plan', async () => {
    const page = await open({ name: 'goal', id: goalId }, (op) => old[op] ?? []);
    expect(text(page.root)).toContain('Technical plan');
    expect(text(page.root)).not.toContain('Business plan');
  });
  it('open its own page', async () => {
    expect(text((await open({ name: 'doc', id: docId }, (op) => old[op] ?? [])).root)).toMatch(/Plan: .*Version 2/);
  });
});

describe('A product’s page', () => {
  const label = (id: string, nameEn: string, parentId: string | null = ID) => ({ id, nameAr: nameEn, nameEn, parentId, parentAr: null, parentEn: null });
  const goal = (id: string, title: string, product: unknown, more = {}) => ({ id, title, want: '', step: 'planning', stepAt: '', health: 'on_track', product, versionOne: false, draft: false, owner: null, helpers: [], startOn: '2026-01-01', targetOn: null,
    daysLeft: null, late: false, liveAt: null, sort: 0, version: 1, checks: { total: 0, works: 0, fails: 0, waiting: 0 }, tasks: { total: 0, done: 0 }, waits: [], ...more });
  const whole = label(ID, 'Sample product', null); const first = label('p1', 'First part'); const second = label('p2', 'Second part');
  const product = { ...whole, workspace: null, want: 'The purpose', clientCan: '', archivedAt: null, version: 1, manager: null, lead: null, ownManager: null, ownLead: null, outside: '', contact: null, canLead: true, answersNow: false, now: null,
    plans: { business: null, technical: null }, parts: [{ ...first, goals: 1 }, { ...second, goals: 1 }, { ...label('p3', 'Empty part'), goals: 0 }], waits: [], counts: { discussions: 0, decisions: 0, documents: 0, relations: 0 },
    goals: [goal('g2', 'Goal of the second', second), goal('g0', 'Goal of all', whole), goal('g1', 'Goal of the first', first), goal('g9', 'Finished goal', first, { step: 'live' })] };
  const answer = (op: string) => (op === 'product' ? product : op === 'relations' ? { waiting: [], holding: [], mentioned: [] } : op === 'live' ? {} : op === 'turn' ? new Error('not asked here') : []);
  it('shows each open goal under the part it belongs to', async () => {
    const words = text((await open({ name: 'product', id: ID }, answer)).root);
    const places = ['The whole product', 'Goal of all', 'First part', 'Goal of the first', 'Second part', 'Goal of the second', 'Empty part', 'No open goals'].map((part) => words.indexOf(part));
    expect(places, words).toEqual([...places].sort((a, b) => a - b)); expect(places).not.toContain(-1);
    expect(words).not.toContain('Finished goal'); expect(words).toContain('Show finished (1)');
  });
  it('says above the goals that a plan waits to be agreed', async () => {
    const plan = { id: 'd1', current: null, proposed: { id: 'v1', no: 1 }, versions: 1 };
    const words = text((await open({ name: 'product', id: ID }, (op) => (op === 'product' ? { ...product, plans: { business: plan, technical: null } } : answer(op)))).root);
    expect(words).toContain('The business plan is waiting to be agreed'); expect(words).not.toContain('The technical plan is waiting');
  });
  it('opens links to its earlier tabs where their content is now', async () => {
    for (const [tab, holds] of [['decisions', 'No decisions yet'], ['documents', 'Write the business plan'], ['relations', 'The purpose']] as const) {
      expect(text((await open({ name: 'product', id: ID, tab }, answer)).root), tab).toContain(holds);
      await act(async () => mounted!.unmount()); mounted = null;
    }
  });
});

describe('HQ product pages when something goes wrong', () => {
  it('a failed read says so and offers to try again', async () => {
    let calls = 0;
    const page = await open({ name: 'products' }, (op) => { if (op === 'products') calls += 1; return new Error('connection lost'); });
    const again = page.root.findAllByType('button').find((b) => /try again|retry/i.test(text(b)));
    expect(again, text(page.root)).toBeTruthy();
    const before = calls;
    await act(async () => { again!.props.onClick(); await new Promise((done) => setTimeout(done, 30)); });
    expect(calls).toBeGreaterThan(before);
  });
  it('a goal that is gone says so, with a way back', async () => {
    const page = await open({ name: 'goal', id: ID }, () => Object.assign(new Error('goal_not_found'), { code: 'P0002' }));
    expect(text(page.root)).toMatch(/not found|no longer|could not find|does not exist/i);
  });
  it('without the area’s permission nothing of it is offered', async () => {
    const page = await open({ name: 'products' }, () => Object.assign(new Error('permission_required'), { code: '42501' }), []);
    expect(page.root.findAllByType('button').some((b) => text(b).trim() === 'New product')).toBe(false);
  });
});
