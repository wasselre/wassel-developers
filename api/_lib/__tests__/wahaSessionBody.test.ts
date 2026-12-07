import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return { ...actual, gatewayTransport: () => ({ url: 'https://gateway-fixture.invalid', headers: { 'X-Api-Key': 'fixture-only' } }) };
});
import { restartSession, startSession, stopSession } from '../waha';

// Seen on test, 7 Dec: Settings → Restart failed with 400 "JSON body required", because these calls
// were sent as JSON with no body at all.
describe('WAHA session calls', () => {
  const gateway = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', gateway.mockReset().mockImplementation(async () => new Response('{}', { headers: { 'content-type': 'application/json' } })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['start', startSession],
    ['restart', restartSession],
    ['stop', stopSession],
  ] as const)('%s sends a JSON body', async (action, call) => {
    await call('app_test_line_1');
    const [url, init] = gateway.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://gateway-fixture.invalid/api/sessions/app_test_line_1/${action}`);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{}');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });
});
