import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { migrationProbe, officialReadiness, SIGNUP_MIGRATIONS, type ReadinessDeps } from './readiness';

const SECRET_VALUES = { APP_WA_CLOUD_APP_SECRET: 'fake-app-secret-value', APP_WA_CLOUD_VERIFY_TOKEN: 'fake-verify-token-value', APP_WHATSAPP_LINE_SERVICE_KEY: 'fake-signing-key-value' };
const ALL = { ...SECRET_VALUES, VITE_WA_CLOUD_APP_ID: '1763285098117044', VITE_WA_CLOUD_CONFIG_ID: '123456789', APP_WHATSAPP_CONTROL_URL: 'https://fakecontrol1.example.test/functions', APP_ORIGIN: 'https://wd-fake1.example.test' };

function deps(overrides: Partial<ReadinessDeps> & { values?: Record<string, string> } = {}): ReadinessDeps {
  const values: Record<string, string> = overrides.values ?? ALL;
  return {
    env: (name) => values[name],
    health: async () => ({ state: 'ok', exchange_enabled: true, meta_app_id: true, meta_app_secret: true }),
    migration: async () => true,
    now: () => new Date('2026-11-16T09:00:00.000Z'),
    ...overrides,
  };
}

beforeEach(() => { process.env.APP_PROJECT_REF = 'fakewhatsappcloud001'; process.env.APP_ORIGIN = ALL.APP_ORIGIN; });
afterEach(() => { delete process.env.APP_ORIGIN; });

describe('official sign-up readiness', () => {
  it('is ready to switch on when everything but the switch is in place, and never shows a value', async () => {
    const result = await officialReadiness(deps({ binding: { ...whatsappCloudCapability, signupEnabled: false }, serviceSignupEnabled: false }));
    expect(result.ready_to_switch_on).toBe(true);
    expect(result.signup_on).toBe(false);
    expect(result.items.map((item) => [item.key, item.state])).toEqual([
      ['secrets', 'ready'], ['settings', 'ready'], ['exchange', 'ready'], ['webhook', 'ready'], ['migrations', 'ready'], ['switches', 'waiting'],
    ]);
    const text = JSON.stringify(result);
    for (const value of Object.values(SECRET_VALUES)) expect(text).not.toContain(value);
  });

  it('names missing secrets and settings', async () => {
    const values = { ...ALL, APP_WA_CLOUD_VERIFY_TOKEN: '', APP_WHATSAPP_CONTROL_URL: 'http://not-https.example.test', VITE_WA_CLOUD_CONFIG_ID: '' };
    const result = await officialReadiness(deps({ values }));
    expect(result.ready_to_switch_on).toBe(false);
    expect(result.items.find((item) => item.key === 'secrets')).toMatchObject({ state: 'missing', missing: ['APP_WA_CLOUD_VERIFY_TOKEN'] });
    expect(result.items.find((item) => item.key === 'settings')).toMatchObject({ state: 'missing', missing: ['VITE_WA_CLOUD_CONFIG_ID', 'APP_WHATSAPP_CONTROL_URL'] });
    expect(result.items.find((item) => item.key === 'webhook')).toMatchObject({ state: 'missing', missing: ['APP_WA_CLOUD_VERIFY_TOKEN'] });
  });

  it.each([
    [{ state: 'unreachable' } as const, 'failed'],
    [{ state: 'key_refused' } as const, 'failed'],
    [{ state: 'ok', exchange_enabled: false, meta_app_id: true, meta_app_secret: true } as const, 'waiting'],
    [{ state: 'ok', exchange_enabled: true, meta_app_id: true, meta_app_secret: false } as const, 'missing'],
  ])('reports the exchange service state %j as %s and holds the switch', async (health, state) => {
    const result = await officialReadiness(deps({ health: async () => health }));
    expect(result.items.find((item) => item.key === 'exchange')?.state).toBe(state);
    expect(result.ready_to_switch_on).toBe(false);
  });

  it('an exchange row waiting only on this company’s settings names nothing twice', async () => {
    const result = await officialReadiness(deps({ health: async () => ({ state: 'not_configured', missing: ['APP_WHATSAPP_CONTROL_URL'] }) }));
    expect(result.items.find((item) => item.key === 'exchange')).toEqual({ key: 'exchange', state: 'waiting', detail: { needs_settings: true } });
    expect(result.ready_to_switch_on).toBe(false);
  });

  it('a migration not applied, or not readable, holds readiness', async () => {
    const missing = await officialReadiness(deps({ migration: async (file) => file === SIGNUP_MIGRATIONS[0] }));
    expect(missing.items.find((item) => item.key === 'migrations')?.state).toBe('missing');
    const unknown = await officialReadiness(deps({ migration: async (file) => (file === SIGNUP_MIGRATIONS[0] ? true : null) }));
    expect(unknown.items.find((item) => item.key === 'migrations')?.state).toBe('failed');
    expect(unknown.ready_to_switch_on).toBe(false);
  });

  it('webhook fails while inbound is off; switches report sign-up on only with both switches', async () => {
    const off = await officialReadiness(deps({ binding: { ...whatsappCloudCapability, inboundEnabled: false } }));
    expect(off.items.find((item) => item.key === 'webhook')).toMatchObject({ state: 'failed', detail: { verify_answers: true, inbound_on: false } });
    const half = await officialReadiness(deps({ binding: { ...whatsappCloudCapability, signupEnabled: true }, serviceSignupEnabled: false }));
    expect(half.signup_on).toBe(false);
    const on = await officialReadiness(deps({ binding: { ...whatsappCloudCapability, signupEnabled: true }, serviceSignupEnabled: true }));
    expect(on.signup_on).toBe(true);
    expect(on.items.find((item) => item.key === 'switches')?.state).toBe('ready');
  });
});

describe('migration probe', () => {
  const service = (error: { message: string; code?: string } | null) => ({
    from: () => ({ select: () => ({ limit: async () => ({ error }) }) }),
  });
  it('reads file names from the database record when the caller may', async () => {
    const caller = { rpc: async () => ({ data: { migrations: { files: [{ file: SIGNUP_MIGRATIONS[0] }] } }, error: null }) };
    const probe = migrationProbe(caller, service(null));
    await expect(probe(SIGNUP_MIGRATIONS[0])).resolves.toBe(true);
    await expect(probe(SIGNUP_MIGRATIONS[1])).resolves.toBe(false);
  });
  it('falls back to the first file’s columns, and leaves the second unread', async () => {
    const caller = { rpc: async () => ({ data: null, error: { message: 'Permission required', code: 'WS403' } }) };
    await expect(migrationProbe(caller, service(null))(SIGNUP_MIGRATIONS[0])).resolves.toBe(true);
    await expect(migrationProbe(caller, service({ message: 'column app_whatsapp_cloud_lines.signup_state does not exist', code: '42703' }))(SIGNUP_MIGRATIONS[0])).resolves.toBe(false);
    await expect(migrationProbe(caller, service(null))(SIGNUP_MIGRATIONS[1])).resolves.toBeNull();
  });
});
