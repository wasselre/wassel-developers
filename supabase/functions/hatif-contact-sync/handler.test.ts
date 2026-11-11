import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCallingSyncHandler, type CallingSyncDependencies } from './handler.js';

const secret = 'synthetic-scheduler-secret-at-least-32-characters';
function setup(overrides: Partial<CallingSyncDependencies> = {}) {
  const contacts = vi.fn(async () => ({ processed: 1 }));
  const recordings = vi.fn(async () => ({ claimed: 1 }));
  const handler = createCallingSyncHandler({
    enabled: true, secret, projectUrl: 'https://fake1.supabase.co', projectRef: 'fake1', contacts, recordings, ...overrides,
  });
  return { handler, contacts, recordings };
}
async function post(handler: ReturnType<typeof createCallingSyncHandler>, job: unknown = 'contacts', token = secret) {
  return handler(new Request('https://fake1.supabase.co/functions/v1/hatif-contact-sync', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ job }),
  }));
}
beforeEach(() => vi.clearAllMocks());

describe('Hatif calling scheduler', () => {
  it('requires its constant-time scheduler Bearer authentication', async () => {
    const { handler, contacts } = setup();
    expect((await post(handler, 'contacts', 'wrong')).status).toBe(401);
    const noHeader = await handler(new Request('https://fake1.supabase.co/functions/v1/hatif-contact-sync', { method: 'POST', body: '{"job":"contacts"}' }));
    expect(noHeader.status).toBe(401);
    expect(contacts).not.toHaveBeenCalled();
  });

  it('fails closed while disabled or bound to a different project', async () => {
    const disabled = setup({ enabled: false });
    expect((await post(disabled.handler)).status).toBe(503);
    const wrongProject = setup({ projectRef: 'fake2' });
    expect((await post(wrongProject.handler)).status).toBe(503);
    expect(disabled.contacts).not.toHaveBeenCalled(); expect(wrongProject.contacts).not.toHaveBeenCalled();
  });

  it('accepts only contacts and recordings jobs in a small JSON request', async () => {
    const { handler, contacts, recordings } = setup();
    expect((await post(handler, 'other')).status).toBe(400);
    const oversized = await handler(new Request('https://fake1.supabase.co/functions/v1/hatif-contact-sync', {
      method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: `{"job":"${'x'.repeat(2100)}"}`,
    }));
    expect(oversized.status).toBe(413);
    expect(contacts).not.toHaveBeenCalled(); expect(recordings).not.toHaveBeenCalled();
  });

  it('dispatches each job independently and returns only its count result', async () => {
    const { handler, contacts, recordings } = setup();
    const contactResponse = await post(handler, 'contacts');
    expect(contactResponse.status).toBe(200);
    expect(await contactResponse.json()).toEqual({ job: 'contacts', result: { processed: 1 } });
    const recordingResponse = await post(handler, 'recordings');
    expect(recordingResponse.status).toBe(200);
    expect(await recordingResponse.json()).toEqual({ job: 'recordings', result: { claimed: 1 } });
    expect(contacts).toHaveBeenCalledOnce(); expect(recordings).toHaveBeenCalledOnce();
  });

  it('keeps a failed contact tick from affecting a recording tick', async () => {
    const { handler, recordings } = setup({ contacts: vi.fn(async () => { throw new Error('sensitive synthetic detail'); }) });
    const failed = await post(handler, 'contacts');
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('sensitive synthetic detail');
    expect((await post(handler, 'recordings')).status).toBe(200);
    expect(recordings).toHaveBeenCalledOnce();
  });
});
