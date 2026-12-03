import { afterEach, describe, expect, it, vi } from 'vitest';
import { deploymentBinding } from './deployment';
import { createInvitationHandler, type InvitationDependencies } from '../invite-user/handler';

const secrets = (values: Record<string, string>) => vi.stubGlobal('Deno', { env: { get: (name: string) => values[name] } });
afterEach(() => vi.unstubAllGlobals());

describe('an Edge Function\'s deployment', () => {
  it('comes from this company\'s own secrets', () => {
    secrets({ APP_PROJECT_REF: ' faketestproject00000 ', APP_ORIGIN: 'https://app.invalid/' });
    expect(deploymentBinding()).toEqual({ supabaseProjectRef: 'faketestproject00000', dataOrigin: '', appOrigin: 'https://app.invalid', allowedOrigins: ['https://app.invalid'] });
  });

  it('allows no caller when the secrets are missing', () => {
    secrets({});
    expect(deploymentBinding()).toEqual({ supabaseProjectRef: '', dataOrigin: '', appOrigin: '', allowedOrigins: [] });
  });

  it.each([[{}, 'https://faketestproject00000.supabase.co'], [{ APP_PROJECT_REF: 'fakeothercompany0000', APP_ORIGIN: 'https://app.invalid' }, 'https://faketestproject00000.supabase.co']])(
    'refuses to act when the secrets %j do not name the project it runs in', async (values, projectUrl) => {
      secrets(values as Record<string, string>);
      const authenticate = vi.fn();
      const handle = createInvitationHandler({ projectUrl, authenticate, config: { enabled: true, redirectPath: '/auth/reset-password', ...deploymentBinding() } } as unknown as InvitationDependencies);
      const response = await handle(new Request('https://app.invalid/invite', { method: 'POST', headers: { authorization: 'Bearer token' } }));
      expect(response.status).toBe(503);
      expect(authenticate).not.toHaveBeenCalled();
    });
});
