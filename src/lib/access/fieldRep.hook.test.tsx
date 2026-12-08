import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The hooks in fieldRep.ts against a fake database and device storage: what the phone's simple
// view and the landing wait for, what this device remembers, and how often roles are read.
type Row = Record<string, unknown>;
const f = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  admin: false,
  canOpenSales: true,
  phone: true,
  me: null as null | { user_id: string; is_owner: boolean; kinds: string[]; model_grants: unknown[]; workspaces: Array<{ id: string; kind: string }> },
  status: 'ready' as 'idle' | 'loading' | 'ready' | 'error',
  tables: {} as Record<string, Row[]>,
  fail: false,
  reads: 0,
}));

vi.mock('@/lib/supabase', () => {
  const query = (table: string) => {
    if (table === 'app_workspace_members') f.reads += 1;
    const result = () => (f.fail ? { data: null, error: { message: 'synthetic failure' } } : { data: f.tables[table] ?? [], error: null });
    const builder: Record<string, unknown> = {
      select: () => builder, eq: () => builder, in: () => builder,
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
    };
    return builder;
  };
  return { supabase: { from: query } };
});
vi.mock('@/stores/appStore', () => ({ useAppStore: (select: (s: { currentUserId: string | null }) => unknown) => select({ currentUserId: f.userId }) }));
vi.mock('@/hooks/usePermission', () => ({
  useIsAdmin: () => f.admin,
  useCanAccessPage: (pageId: string) => (pageId === 'sales_workspace' ? f.canOpenSales : false),
}));
vi.mock('./useAccess', () => {
  const load = async () => undefined;
  const state = () => ({ me: f.me, status: f.status, load });
  return { useAccessStore: Object.assign((select: (s: ReturnType<typeof state>) => unknown) => select(state()), { getState: state }) };
});

const storage = new Map<string, string>();
const SALES = 'ws-sales', PROPERTY = 'ws-property';
const access = () => ({ user_id: 'u1', is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: SALES, kind: 'sales' }, { id: PROPERTY, kind: 'property' }] });
/** Roles of the person's own: one per [workspace, coverage]. No rows means only the default roles. */
function ownRoles(...roles: Array<[string, string | null]>) {
  f.tables = {
    app_workspace_members: [...new Set(roles.map(([ws]) => ws))].map((ws) => ({ id: `m-${ws}`, workspace_id: ws })),
    app_workspace_member_roles: roles.map(([ws], i) => ({ member_id: `m-${ws}`, role_id: `r${i}` })),
    app_workspace_roles: roles.map((_, i) => ({ id: `r${i}`, name_en: `Role ${i}`, name_ar: `دور ${i}` })),
    app_role_coverage: roles.flatMap(([, coverage], i) => (coverage ? [{ role_id: `r${i}`, coverage }] : [])),
  };
}

async function mount<T>(useHook: () => T): Promise<{ seen: T[]; root: ReactTestRenderer }> {
  const seen: T[] = [];
  function Probe() { seen.push(useHook()); return null; }
  let root!: ReactTestRenderer;
  await act(async () => { root = create(<Probe />); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { seen, root };
}

beforeEach(() => {
  vi.resetModules();
  storage.clear();
  Object.assign(f, { userId: 'u1', admin: false, canOpenSales: true, phone: true, me: access(), status: 'ready', fail: false, reads: 0 });
  ownRoles();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: f.phone, addEventListener: () => undefined, removeEventListener: () => undefined }),
    addEventListener: () => undefined, removeEventListener: () => undefined,
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('useMyRoleFacts: the person\'s own roles', () => {
  it('counts only roles of their own: the default roles alone are no workspace', async () => {
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen.at(-1)).toMatchObject({ known: true, facts: { salesRole: false, fieldRep: false, workspaces: [] } });
    expect(JSON.parse(storage.get('alk.myRoles.u1')!)).toEqual({ fieldRep: false, salesRole: false, workspaces: [] });
  });

  it('is unknown until access and roles are read, with no answer on this device', async () => {
    ownRoles([PROPERTY, null]);
    f.me = null; f.status = 'loading';
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen.every((s) => !s.known)).toBe(true);
    expect(f.reads).toBe(0);
  });

  it('answers at once from the old field-rep answer, then replaces it with the read', async () => {
    storage.set('alk.fieldRep.u1', '1');
    ownRoles([SALES, 'sales']);
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen[0]).toMatchObject({ known: true, facts: { fieldRep: true, salesRole: true } });
    expect(seen.at(-1)).toMatchObject({ known: true, facts: { fieldRep: true, salesRole: true, workspaces: [SALES] } });
    expect(storage.has('alk.fieldRep.u1')).toBe(false);
  });

  it('treats the old «not a field rep» answer as unknown: it never said whether they are in Sales', async () => {
    storage.set('alk.fieldRep.u1', '0');
    ownRoles([PROPERTY, null]);
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen[0]!.known).toBe(false);
    expect(seen.at(-1)).toMatchObject({ known: true, facts: { salesRole: false, workspaces: [PROPERTY] } });
  });

  it('keeps this device\'s last answer when the read fails', async () => {
    storage.set('alk.myRoles.u1', JSON.stringify({ fieldRep: false, salesRole: false, workspaces: [PROPERTY] }));
    f.fail = true;
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen.at(-1)).toMatchObject({ known: true, facts: { workspaces: [PROPERTY] } });
  });

  it('a failed read with no answer on this device: no roles, known, so nothing waits', async () => {
    f.fail = true;
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen.at(-1)).toMatchObject({ known: true, facts: { salesRole: false, workspaces: [] } });
  });

  it('reads once per session, however many screens ask', async () => {
    ownRoles([PROPERTY, null]);
    const { useMyRoleFacts } = await import('./fieldRep');
    const first = await mount(useMyRoleFacts);
    await act(async () => { first.root.unmount(); });
    await mount(useMyRoleFacts);
    await mount(useMyRoleFacts);
    expect(f.reads).toBe(1);
  });

  it('system owners and administrators are exempt and never read', async () => {
    f.admin = true;
    const { useMyRoleFacts } = await import('./fieldRep');
    const { seen } = await mount(useMyRoleFacts);
    expect(seen.at(-1)).toMatchObject({ known: true, exempt: true });
    expect(f.reads).toBe(0);
  });
});

describe('useSalesView: the simple view on this device', () => {
  it('a phone with a Sales role of one\'s own gets the simple view', async () => {
    ownRoles([SALES, 'none']);
    const { useSalesView } = await import('./fieldRep');
    const { seen } = await mount(useSalesView);
    expect(seen.at(-1)).toMatchObject({ known: true, simple: true });
  });

  it('a phone with only the Sales default role keeps the home page', async () => {
    const { useSalesView } = await import('./fieldRep');
    const { seen } = await mount(useSalesView);
    expect(seen.at(-1)).toMatchObject({ known: true, simple: false });
  });

  it('never the simple view for someone who may not open the Sales workspace, even when this device asks for it', async () => {
    ownRoles([SALES, 'sales']);
    f.canOpenSales = false;
    storage.set('alk.salesView.u1', 'simple');
    const { useSalesView } = await import('./fieldRep');
    const { seen } = await mount(useSalesView);
    expect(seen.at(-1)).toMatchObject({ known: true, simple: false, autoSimple: false });
  });

  it('a view chosen on this device still waits for access, so it never flashes', async () => {
    storage.set('alk.salesView.u1', 'simple');
    f.me = null; f.status = 'loading';
    const { useSalesView } = await import('./fieldRep');
    const { seen } = await mount(useSalesView);
    expect(seen.every((s) => !s.known)).toBe(true);
  });
});
