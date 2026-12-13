import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

// AI-12: /api/studio-writer-tick opens only with the writer switch and the timer's bearer, and runs
// one job of lane 'vercel' after it answers. Nothing here reaches a database or a provider.
const s = vi.hoisted(() => ({ enabled: true, runOne: vi.fn(), sweep: vi.fn(), later: [] as Promise<unknown>[] }));
vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ synthetic: true }) }));
vi.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => { s.later.push(p); } }));
vi.mock('../../../worker/src/studioWriter/runner.js', () => ({ runOne: s.runOne, sweep: s.sweep }));
vi.mock('../../../config/runtimeBindings.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../config/runtimeBindings.js')>();
  return { ...real, studioWriter: { ...real.studioWriter, activation: { get enabled() { return s.enabled; }, scope: 'writer-only' } } };
});

import route, { runWriterTick } from '../../studio-writer-tick';
import { permitsStudioWriterModel, studioWriterPathEnabled } from '../../../src/lib/isolation/studioWriter';

const SECRET = 'w'.repeat(40);
async function post(headers: Record<string, string>): Promise<number> {
  let status = 0;
  const res = { set statusCode(v: number) { status = v; }, setHeader: () => undefined, end: () => undefined } as unknown as ServerResponse;
  await (route as unknown as (req: IncomingMessage, res: ServerResponse) => Promise<void>)({ method: 'POST', headers } as unknown as IncomingMessage, res);
  return status;
}

beforeEach(() => {
  vi.clearAllMocks();
  s.enabled = true; s.later = [];
  vi.stubEnv('APP_STUDIO_WRITER_TICK_SECRET', SECRET);
  vi.stubEnv('APP_ANTHROPIC_API_KEY', 'synthetic');
  s.runOne.mockResolvedValue(true);
  s.sweep.mockResolvedValue(0);
});

describe('the writer tick route', () => {
  it('answers 202 and then runs the watchdog and one job of lane vercel', async () => {
    expect(await post({ authorization: `Bearer ${SECRET}` })).toBe(202);
    await Promise.all(s.later);
    expect(s.sweep).toHaveBeenCalledTimes(1);
    expect(s.runOne).toHaveBeenCalledTimes(1);
    expect(s.runOne.mock.calls[0]![0]).toMatchObject({ lane: 'vercel', sb: { synthetic: true } });
    expect(String(s.runOne.mock.calls[0]![0].workerId)).toMatch(/^vercel-/);
  });
  it('refuses a wrong, short or missing bearer', async () => {
    expect(await post({ authorization: `Bearer ${SECRET}x` })).toBe(401);
    expect(await post({})).toBe(401);
    vi.stubEnv('APP_STUDIO_WRITER_TICK_SECRET', 'short');
    expect(await post({ authorization: 'Bearer short' })).toBe(401);
    expect(s.later).toHaveLength(0);
  });
  it('stays shut while the writer capability is off, and without a provider key', async () => {
    s.enabled = false;
    expect(await post({ authorization: `Bearer ${SECRET}` })).toBe(503);
    s.enabled = true;
    vi.stubEnv('APP_ANTHROPIC_API_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    expect(await post({ authorization: `Bearer ${SECRET}` })).toBe(503);
    expect(s.runOne).not.toHaveBeenCalled();
  });
  it('still runs the job when the watchdog fails', async () => {
    s.sweep.mockRejectedValue(new Error('synthetic'));
    expect(await runWriterTick({} as never, { runOne: s.runOne, sweep: s.sweep }, 'vercel-test')).toEqual({ swept: 0, ran: true });
  });
});

describe('the writer tick capability', () => {
  it('is served and may call the model only while the writer is switched on', () => {
    // On since 13 December 2026 (Saad). Each company still has its own switch, off until its AI manager turns it on.
    expect(JSON.parse(readFileSync('config/studio-writer.json', 'utf8')).activation, 'the writer alone is switched on').toEqual({ enabled: true, scope: 'writer-only' });
    for (const other of ['designer', 'brochures']) expect(JSON.parse(readFileSync(`config/studio-${other}.json`, 'utf8')).activation.enabled, `${other} stays off`).toBe(false);
    s.enabled = false;
    expect(studioWriterPathEnabled('/api/studio-writer-tick')).toBe(false);
    expect(studioWriterPathEnabled('/api/marketing-studio')).toBe(true);
    s.enabled = true;
    expect(studioWriterPathEnabled('/api/studio-writer-tick')).toBe(true);
    const messages = new URL('https://api.anthropic.com/v1/messages');
    const on = { activation: { enabled: true }, egress: ['https://api.anthropic.com'] };
    expect(permitsStudioWriterModel(messages, 'POST', on)).toBe(true);
    expect(permitsStudioWriterModel(messages, 'POST', { ...on, activation: { enabled: false } })).toBe(false);
    expect(permitsStudioWriterModel(messages, 'GET', on)).toBe(false);
    expect(permitsStudioWriterModel(new URL('https://api.anthropic.com/v1/files'), 'POST', on)).toBe(false);
    expect(permitsStudioWriterModel(new URL('https://example.test/v1/messages'), 'POST', on)).toBe(false);
  });
});
