import { describe, expect, it } from 'vitest';
import { keyBelongsTo, projectOriginFor } from './projectOrigin';
import { createHatifWebhookHandler, type HatifWebhookDependencies } from '../hatif-call/handler';

const ref = 'faketestproject00000';

describe('the address an Edge Function must run at', () => {
  it('is the hosted project unless the company runs its own stack', () => {
    expect(projectOriginFor(ref)).toBe(`https://${ref}.supabase.co`);
    expect(projectOriginFor(ref, '  ')).toBe(`https://${ref}.supabase.co`);
    expect(projectOriginFor(ref, 'https://own-data.example/')).toBe('https://own-data.example');
  });

  it.each(['not a url', 'http://own-data.example', 'https://own-data.example:8443', 'https://own-data.example/functions', 'https://user:pass@own-data.example',
    `https://${ref}.supabase.co`, 'https://fakeothercompany0000.supabase.co'])('matches nothing for the stack address %j', (address) => {
    expect(projectOriginFor(ref, address)).toBeNull();
  });

  it('on its own stack, refuses the hosted address and acts at the stack\'s public one', async () => {
    const loadAuth = async () => null;
    const deps = (projectUrl: string) => ({ enabled: true, projectUrl, projectRef: ref, dataOrigin: 'https://own-data.example', loadAuth } as unknown as HatifWebhookDependencies);
    const call = (projectUrl: string) => createHatifWebhookHandler(deps(projectUrl))(new Request('https://own-data.example/functions/v1/hatif-call/x/y', { method: 'POST', body: '{}' }));
    expect((await call(`https://${ref}.supabase.co`)).status).toBe(503);
    expect((await call('http://kong:8000')).status).toBe(503);
    expect((await call('https://own-data.example')).status).not.toBe(503);
  });
});

describe('the service key on a self-run stack', () => {
  const key = (claimRef: string) => `e30.${Buffer.from(JSON.stringify({ ref: claimRef, role: 'service_role' })).toString('base64url')}.fake`;
  it('must name the company, since the address no longer does', () => {
    expect(keyBelongsTo(ref, '', 'anything')).toBe(true);
    expect(keyBelongsTo(ref, 'https://own-data.example', key(ref))).toBe(true);
    for (const wrong of [key('fakeothercompany0000'), 'not-a-key', '']) expect(keyBelongsTo(ref, 'https://own-data.example', wrong)).toBe(false);
  });
});

describe('control\'s copy of the address rule', () => {
  it('is the company functions\' copy, so --workdir control can deploy without leaving control/', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('control/supabase/functions/_shared/projectOrigin.ts', 'utf8')).toBe(readFileSync('supabase/functions/_shared/projectOrigin.ts', 'utf8'));
  });
});
