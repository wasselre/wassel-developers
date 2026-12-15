import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GRAPH_VERSION } from '../../../src/lib/isolation/whatsappCloud';

vi.mock('../whatsappCloud/lines.js', () => ({ cloudNumberApproved: vi.fn(async () => false), cloudAccountApproved: vi.fn(async () => false), cloudTemplateApproved: vi.fn(async () => false) }));

const { guardMetaMutations } = await import('./transport');

beforeEach(() => {
  vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001');
  vi.stubEnv('APP_ORIGIN', 'https://example.invalid');
  vi.stubEnv('VITE_WA_CLOUD_APP_ID', '123456789012');
});

describe("a profile picture's upload at the server transport (review F1)", () => {
  const sent = vi.fn(async () => new Response('{}'));
  const guarded = guardMetaMutations(sent as unknown as typeof fetch);

  it("passes for this deployment's own app and the session Meta gave it, signature included", async () => {
    await guarded(`https://graph.facebook.com/${GRAPH_VERSION}/123456789012/uploads?file_name=profile.jpg&file_length=10&file_type=image%2Fjpeg`, { method: 'POST' });
    await guarded(`https://graph.facebook.com/${GRAPH_VERSION}/upload:MTphdHRhY2htZW50`, { method: 'POST' });
    await guarded(`https://graph.facebook.com/${GRAPH_VERSION}/upload:MTphdHRhY2htZW50?sig=ARZabc-_1`, { method: 'POST' });
    expect(sent).toHaveBeenCalledTimes(3);
  });

  it("refuses another app's upload and any other query", async () => {
    await expect(guarded(`https://graph.facebook.com/${GRAPH_VERSION}/999999999999/uploads?file_name=profile.jpg&file_length=10&file_type=image%2Fjpeg`, { method: 'POST' })).rejects.toThrow();
    await expect(guarded(`https://graph.facebook.com/${GRAPH_VERSION}/upload:MTphdHRhY2htZW50?other=1`, { method: 'POST' })).rejects.toThrow();
  });
});
