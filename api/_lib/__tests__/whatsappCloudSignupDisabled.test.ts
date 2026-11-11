import { afterEach, describe, expect, it } from 'vitest';
import { apiPathEnabled } from '../../../src/lib/isolation/policy';
import handler from '../../whatsapp/cloud-signup';

process.env.APP_PROJECT_REF = 'fakewhatsappcloud001';
process.env.SUPABASE_URL = 'https://fakewhatsappcloud001.supabase.co';

afterEach(() => { delete process.env.SUPABASE_URL; });

describe('the official sign-up route while its capability is off', () => {
  it('answers 503 before reading credentials, a code, or transport', async () => {
    expect(apiPathEnabled('/api/whatsapp/cloud-signup')).toBe(false);
    const response = await handler(new Request('https://company.example.test/api/whatsapp/cloud-signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'must-not-be-read' }),
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'CAPABILITY_DISABLED' });
  });
});
