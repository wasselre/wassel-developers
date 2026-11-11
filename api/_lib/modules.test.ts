import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ModuleRow } from '../../src/lib/modules/state.js';
import { MODULES } from '../../src/lib/modules/manifest.js';
import { isolatedHandler } from './isolation.js';
import { makeServiceClient } from './serviceClient.js';
import { __setModuleReaderForTests, moduleStates, requireModule } from './modules.js';

vi.mock('./serviceClient.js', () => ({ makeServiceClient: vi.fn() }));

function row(over: Partial<ModuleRow> = {}): ModuleRow {
  return {
    key: 'ai_summary',
    kind: 'service',
    workspace_kind: null,
    name_en: 'AI client summary',
    name_ar: 'ملخص العميل',
    always_on: false,
    entitled: true,
    source: 'grandfathered',
    paid_until: null,
    on: true,
    ...over,
  };
}

describe('server module gate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-11-11T12:00:00Z');
    vi.mocked(makeServiceClient).mockReset();
    __setModuleReaderForTests(null);
  });

  afterEach(() => {
    __setModuleReaderForTests(null);
    vi.useRealTimers();
  });

  it('runs the isolated handler when the module is on', async () => {
    __setModuleReaderForTests(async () => [row()]);
    const handler = vi.fn(() => Response.json({ ran: true }));
    const response = await isolatedHandler(handler)(new Request('https://app.invalid/api/client-summary'));
    expect(handler).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
  });

  it('answers 403 MODULE_NOT_IN_PLAN when the module is not entitled', async () => {
    __setModuleReaderForTests(async () => [row({ entitled: false, on: true })]);
    expect(await requireModule('ai_summary')).toEqual({ ok: false, status: 403, code: 'MODULE_NOT_IN_PLAN' });
    const handler = vi.fn();
    const response = await isolatedHandler(handler)(new Request('https://app.invalid/api/client-summary'));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'MODULE_NOT_IN_PLAN' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('allows an entitled module when the company workspace switch is off', async () => {
    __setModuleReaderForTests(async () => [row({ entitled: true, on: false })]);
    expect(await requireModule('ai_summary')).toEqual({ ok: true });
  });

  it('denies an expired entitlement even when an injected answer says on', async () => {
    __setModuleReaderForTests(async () => [row({ paid_until: '2026-11-11T11:59:59Z' })]);
    expect(await requireModule('ai_summary')).toEqual({ ok: false, status: 403, code: 'MODULE_NOT_IN_PLAN' });
  });

  it('answers 503 MODULE_STATE_UNAVAILABLE when the database read fails', async () => {
    __setModuleReaderForTests(async () => { throw new Error('database down'); });
    expect(await requireModule('ai_summary')).toEqual({ ok: false, status: 503, code: 'MODULE_STATE_UNAVAILABLE' });
    const response = await isolatedHandler(vi.fn())(new Request('https://app.invalid/api/client-summary'));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: 'MODULE_STATE_UNAVAILABLE' });
  });

  it.each([
    ['PostgREST function not found', { message: 'function not found' }],
    ['PGRST202', { code: 'PGRST202', message: 'function not found' }],
    ['PGRST205', { code: 'PGRST205', message: 'Could not find the table public.app_entitlements in the schema cache' }],
    ['PostgREST table not found message', { message: 'Could not find the table public.app_entitlements in the schema cache' }],
    ['42883 undefined_function', { code: '42883', message: 'undefined_function' }],
    ['42P01 undefined_table', { code: '42P01', message: 'undefined_table' }],
    ['HTTP 404', { status: 404, message: 'Not found' }],
  ])('treats %s as entitlements not installed', async (_label, error) => {
    const reader = vi.fn(async () => { throw error; });
    __setModuleReaderForTests(reader);
    const rows = await moduleStates();
    expect(rows).toHaveLength(MODULES.length);
    expect(rows.every((module) => module.entitled && module.on)).toBe(true);
    expect(await requireModule('ai_summary')).toEqual({ ok: true });
    expect(reader).toHaveBeenCalledOnce();
  });

  it('caches the pre-migration all-on answer for 60 seconds', async () => {
    const reader = vi.fn(async () => { throw { code: '42P01', message: 'undefined_table' }; });
    __setModuleReaderForTests(reader);
    await moduleStates();
    await moduleStates();
    expect(reader).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_001);
    await moduleStates();
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['HTTP 500', { status: 500 }],
    ['a timeout', { code: 'ETIMEDOUT', message: 'timeout' }],
  ])('answers 503 for %s instead of treating it as pre-migration', async (_label, error) => {
    __setModuleReaderForTests(async () => { throw error; });
    expect(await requireModule('ai_summary')).toEqual({ ok: false, status: 503, code: 'MODULE_STATE_UNAVAILABLE' });
  });

  it('preserves missing-table errors from the service-client read', async () => {
    vi.mocked(makeServiceClient).mockReturnValue({
      from: () => ({ select: async () => ({ data: null, error: { code: '42P01', message: 'undefined_table' } }) }),
    } as unknown as SupabaseClient);
    const rows = await moduleStates();
    expect(rows).toHaveLength(MODULES.length);
    expect(rows.every((module) => module.on)).toBe(true);
  });

  it('caches successful reads for 60 seconds', async () => {
    const reader = vi.fn(async () => [row()]);
    __setModuleReaderForTests(reader);
    await moduleStates();
    await moduleStates();
    expect(reader).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_001);
    await moduleStates();
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it('shares an in-flight read', async () => {
    let release!: () => void;
    const reader = vi.fn(() => new Promise<ModuleRow[]>((resolve) => { release = () => resolve([row()]); }));
    __setModuleReaderForTests(reader);
    const first = moduleStates();
    const second = moduleStates();
    release();
    expect(await first).toEqual(await second);
    expect(reader).toHaveBeenCalledOnce();
  });

  it.each(['core', 'technical'])('%s never reads the database', async (key) => {
    const reader = vi.fn(async () => [row()]);
    __setModuleReaderForTests(reader);
    expect(await requireModule(key)).toEqual({ ok: true });
    expect(reader).not.toHaveBeenCalled();
  });

  it('keeps the synthetic test deployment open until a module reader is injected', async () => {
    expect(await requireModule('ai_summary')).toEqual({ ok: true });
    expect(makeServiceClient).not.toHaveBeenCalled();
  });

  it('never gates version or an always-on core route', async () => {
    const reader = vi.fn(async () => { throw new Error('must not read'); });
    __setModuleReaderForTests(reader);
    const handler = vi.fn(() => Response.json({ ok: true }));
    expect((await isolatedHandler(handler)(new Request('https://app.invalid/api/version'))).status).toBe(200);
    expect((await isolatedHandler(handler, '/api/files/delete')(new Request('https://app.invalid/rewritten'))).status).toBe(200);
    expect(reader).not.toHaveBeenCalled();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('writes the same JSON denial shape to a Node response', async () => {
    __setModuleReaderForTests(async () => [row({ entitled: false, on: false })]);
    const sent = { status: 0, contentType: '', body: '' };
    const res = {
      statusCode: 0,
      setHeader(name: string, value: string) { sent.contentType = value; },
      end(body: string) { sent.body = body; sent.status = this.statusCode; },
    };
    await isolatedHandler(vi.fn())({ url: 'https://app.invalid/api/client-summary' }, res);
    expect(sent).toEqual({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: "This module is not in this company's plan.", code: 'MODULE_NOT_IN_PLAN' }) });
  });

  it('composes entitlement states without reading workspace switches', async () => {
    const definition = (key: string, kind: 'workspace' | 'service', workspace_kind: string | null) => ({
      key, kind, workspace_kind, name_en: key, name_ar: key, always_on: false,
    });
    const data: Record<string, unknown[]> = {
      app_modules: [
        definition('sales', 'workspace', 'sales'),
        definition('website', 'workspace', 'website'),
        definition('ai_summary', 'service', null),
      ],
      app_entitlements: [
        { module: 'sales', entitled: true, source: 'addon', paid_until: '2026-11-11T11:59:59Z' },
        { module: 'website', entitled: true, source: 'edition', paid_until: null },
        { module: 'ai_summary', entitled: true, source: 'grandfathered', paid_until: null },
      ],
    };
    const from = vi.fn((table: string) => ({
      select: vi.fn(async () => ({ data: data[table] ?? [], error: null })),
    }));
    vi.mocked(makeServiceClient).mockReturnValue({ from } as unknown as SupabaseClient);

    const rows = await moduleStates();
    expect(Object.fromEntries(rows.map((module) => [module.key, module.on]))).toEqual({
      sales: false,
      website: true,
      ai_summary: true,
    });
    expect(from).toHaveBeenCalledTimes(2);
    expect(from.mock.calls.map(([table]) => table)).toEqual(['app_modules', 'app_entitlements']);
    expect(makeServiceClient).toHaveBeenCalledWith('api:module-gate');
  });
});
