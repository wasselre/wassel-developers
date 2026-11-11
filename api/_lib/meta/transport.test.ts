import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRAPH_VERSION } from '../../../src/lib/isolation/whatsappCloud';

// The registry answers yes only for the test company's one official line.
vi.mock('../whatsappCloud/lines.js', () => ({
  cloudNumberApproved: async (id: string) => id === '1417581324770534',
  cloudAccountApproved: async (id: string) => id === '1444133197851144',
}));

const { guardMetaMutations } = await import('./transport.js');

describe('the Meta write guard and official lines', () => {
  const before = { ...process.env };
  beforeEach(() => {
    process.env.APP_PROJECT_REF = 'fakeverifywhatsap001';
    process.env.APP_ORIGIN = 'https://app.example';
    process.env.APP_WA_TEMPLATES_ENABLED = 'false';
  });
  afterEach(() => { process.env = { ...before }; });
  const guarded = guardMetaMutations((async () => new Response('{}')) as typeof fetch);
  const post = (path: string) => guarded(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, { method: 'POST', body: '{}' });

  it('lets a registered line send and manage its own account\'s templates', async () => {
    await expect(post('1417581324770534/messages')).resolves.toBeInstanceOf(Response);
    await expect(post('1444133197851144/message_templates')).resolves.toBeInstanceOf(Response);
  });

  it('refuses any other number or account, and advertising changes', async () => {
    await expect(post('123456789012345/messages')).rejects.toThrow('not activated');
    await expect(post('999999999999999/message_templates')).rejects.toThrow('not activated');
    await expect(post('act_1/campaigns')).rejects.toThrow('not activated');
  });
});
