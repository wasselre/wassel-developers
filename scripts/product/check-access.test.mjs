import { describe, expect, it } from 'vitest';
import {
  apiProblems, checkRepository, grantKeyProblems, keyProblems, parseCatalog, parseMoves, parsePageGrants, parseRoutes,
  routeProblems, tabEntries, tabProblems, usedKeys,
} from './check-access.mjs';

const grants = new Map([['sw_clients', { kind: 'sales', keys: [['sales', 'clients.view']] }]]);
const lists = { PUBLIC_ROUTES: { '/login': 'sign-in' }, OPEN_ROUTES: {} };

describe('routes', () => {
  const app = `
    <Route path="/login" element={<Login />} />
    <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
      <Route path="/old" element={<Navigate to="/" replace />} />
      <Route path="/clients" element={<RequirePageAccess pageId="sw_clients"><Clients /></RequirePageAccess>} />
      <Route path="/secret" element={<Secret />} />
      <Route
        element={
          <RequireMarketingWorkspace>
            <Shell />
          </RequireMarketingWorkspace>
        }
      >
        <Route path="/m/inside" element={<Inside />} />
      </Route>
    </Route>`;

  it('fails a signed-in route with no page, and only that route', () => {
    const withMarketing = new Map([...grants, ['marketing_management', { kind: 'marketing', keys: [] }]]);
    expect(routeProblems(parseRoutes(app), withMarketing, lists)).toEqual(['route /secret has no entry in PAGE_GRANTS']);
  });
  it('lets a route inherit the guard around it, across lines', () => {
    expect(parseRoutes(app).find((r) => r.path === '/m/inside')?.page).toBe('marketing_management');
  });
  it('fails a guard naming an unknown page', () => {
    const routes = parseRoutes('<Route path="/x" element={<RequirePageAccess pageId="nope"><X /></RequirePageAccess>} />');
    expect(routeProblems(routes, grants, { PUBLIC_ROUTES: {}, OPEN_ROUTES: {} })).toEqual(['route /x names page nope, which is not in PAGE_GRANTS']);
  });
  it('fails a listed route that no longer exists', () => {
    expect(routeProblems([], grants, lists)).toEqual(['listed route /login no longer exists']);
  });
});

describe('tabs', () => {
  const source = `const sections = [
    { key: 'clients', page: 'sw_clients', ar: 'العملاء', en: 'Clients' },
    { key: 'deals', ar: 'الصفقات', en: 'Deals', nested: { a: [1] } },
    { key: 'other', page: 'missing', ar: 'x', en: 'y' },
  ];`;
  it('reads the entries of a list', () => {
    expect(tabEntries(source, 'sections')).toHaveLength(3);
    expect(tabEntries('<Shell tabs={[{ id: "a", page: "b" }]} />', 'tabs')).toHaveLength(1);
  });
  it('fails a tab with no page or an unknown page', () => {
    expect(tabProblems([{ file: 'x.tsx', list: 'sections' }], grants, () => source)).toEqual([
      'x.tsx: tab deals has no page',
      'x.tsx: tab other names page missing, which is not in PAGE_GRANTS',
    ]);
  });
  it('checks the sections inside a tab too', () => {
    const shell = `<Shell tabs={[{ id: 'lines', page: 'sw_clients', sections: [
      { id: 'numbers', page: 'sw_clients', render: () => <A /> },
      { id: 'alerts', render: () => <B /> },
      { id: 'orders', page: 'missing' },
    ] }]} />`;
    expect(tabProblems([{ file: 'x.tsx', list: 'tabs' }], grants, () => shell)).toEqual([
      'x.tsx: tab alerts has no page',
      'x.tsx: tab orders names page missing, which is not in PAGE_GRANTS',
    ]);
  });
  it('fails when the list itself is gone', () => {
    expect(tabProblems([{ file: 'x.tsx', list: 'gone' }], grants, () => source)).toEqual(['x.tsx: tab list gone not found']);
  });
});

describe('api entry points', () => {
  const files = {
    'api/open.ts': 'export default handler;',
    'api/checked.ts': "await requirePermission(req, [['sales', 'clients.view']]);",
    'api/thin.ts': "import { nodeHandler } from './_lib/thing/http.js';\nexport default nodeHandler;",
    'api/_lib/thing/http.ts': 'await hasAnyPermission(db, []);',
    'api/hook.ts': 'verify(signature)',
  };
  const read = (file) => files[file];
  it('fails an entry that checks nothing', () => {
    expect(apiProblems(['api/open.ts', 'api/checked.ts'], read, {})).toEqual(['api/open.ts checks no permission and is not on the webhook or public list']);
  });
  it('accepts a listed entry, and a thin entry whose handler checks', () => {
    expect(apiProblems(['api/hook.ts', 'api/thin.ts'], read, { 'api/hook.ts': 'webhook' })).toEqual([]);
  });
  it('fails a stale list entry, and a listed entry that does check', () => {
    expect(apiProblems(['api/checked.ts'], read, { 'api/checked.ts': 'x', 'api/gone.ts': 'y' })).toEqual([
      'api/checked.ts checks a permission, so it no longer belongs on the list',
      'listed entry api/gone.ts no longer exists',
    ]);
  });
});

describe('keys', () => {
  const catalog = parseCatalog([['a.sql', `
    INSERT INTO public.app_permission_catalog(key,workspace_kind,scoped,external,label_en,label_ar,sort) VALUES
      ('clients.view','sales',true,false,'See','عرض',1), ('workspace.settings.view','any',false,false,'Open','فتح',2);
    INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
    VALUES ('deals.view', 'sales', true, false, 'See deals', 'عرض', 3) ON CONFLICT (key) DO NOTHING;
    UPDATE public.app_permission_catalog SET workspace_kind = 'technical', sort = 9 WHERE key = 'deals.view';`]]);

  it('reads the catalogue from the migrations, moves included', () => {
    expect([...catalog]).toEqual([['clients.view', 'sales'], ['workspace.settings.view', 'any'], ['deals.view', 'technical']]);
  });
  it('fails a key the catalogue does not have, and one of another workspace', () => {
    const used = [
      ...usedKeys('src/a.tsx', "useHas('sales', 'clients.view'); useCan(\"sales\", \"made.up\"); scopeFor(me, 'marketing', 'clients.view');"),
      ...usedKeys('api/b.ts', "requirePermission(req, [['sales', 'also.unknown']]);"),
      ...usedKeys('c.sql', "app_private.has('sales','sql.unknown') AND app_private.require(w.id, 'other.unknown') AND app_private.sales_client_scope(cid, 'scope.unknown')"),
    ];
    expect(keyProblems(used, catalog)).toEqual([
      'src/a.tsx: permission made.up is not in the catalogue',
      'src/a.tsx: permission clients.view belongs to sales, not marketing',
      'api/b.ts: permission also.unknown is not in the catalogue',
      'c.sql: permission sql.unknown is not in the catalogue',
      'c.sql: permission other.unknown is not in the catalogue',
      'c.sql: permission scope.unknown is not in the catalogue',
    ]);
  });
  it('accepts a key asked under the workspace it moved from (app_private.permission_moves)', () => {
    const moves = parseMoves([['m.sql', `INSERT INTO app_private.permission_moves(from_kind, from_key, to_kind, to_key) VALUES
      ('sales', 'deals.view', 'technical', 'deals.view') ON CONFLICT (from_kind, from_key) DO NOTHING;`]]);
    expect([...moves]).toEqual([['sales deals.view', 'technical deals.view']]);
    expect(keyProblems([['old.sql', 'sales', 'deals.view']], catalog, moves)).toEqual([]);
    expect(keyProblems([['old.sql', 'marketing', 'deals.view']], catalog, moves)).toEqual(['old.sql: permission deals.view belongs to technical, not marketing']);
  });
  it('accepts a shared workspace key in any workspace', () => {
    expect(keyProblems([['x', 'marketing', 'workspace.settings.view']], catalog)).toEqual([]);
  });
  it('reads PAGE_GRANTS, alternatives included, and checks its keys', () => {
    const parsed = parsePageGrants(`export const PAGE_GRANTS: Record<string, PageGrant> = {
      sw_clients: { kind: 'sales', key: 'clients.view' },
      sales_workspace: { kind: 'sales' },
      x: { kind: 'sales', key: 'nope.key', or: [['sales', 'deals.view']] },
    };`);
    expect([...parsed.keys()]).toEqual(['sw_clients', 'sales_workspace', 'x']);
    expect(grantKeyProblems(parsed, catalog)).toEqual([
      'PAGE_GRANTS.x: permission nope.key is not in the catalogue',
      'PAGE_GRANTS.x: permission deals.view belongs to technical, not sales',
    ]);
  });
});

describe('this repository', () => {
  it('has no feature without a permission', () => {
    expect(checkRepository(process.cwd())).toEqual([]);
  }, 60_000);
});
