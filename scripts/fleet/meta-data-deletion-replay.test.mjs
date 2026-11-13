import { describe, expect, it, vi } from 'vitest';
import { deletionConfirmationCode, main, readIds, readOrigins, signDeletionBody } from './meta-data-deletion-replay.mjs';
import * as relay from '../../infra/connect-relay/api/deletionSignature';

// Fixtures only.
const secret = 'fixture-state-secret-with-at-least-32-bytes';
const env = { APP_CONNECT_STATE_SECRET: secret, DATA_DELETION_COMPANY_ORIGINS: 'https://alpha.app.wassel.re,https://beta.app.wassel.re' };

describe('meta-data-deletion-replay', () => {
  it('signs and codes exactly as the relay does', async () => {
    const body = '{"action":"status","confirmation_code":"0123456789abcdef0123"}';
    expect(signDeletionBody(secret, body, 1763000000)).toBe(await relay.signDeletionBody(secret, body, 1763000000));
    expect(deletionConfirmationCode(secret, '218471', 1291836800)).toBe(await relay.deletionConfirmationCode(secret, 'meta', '218471', 1291836800));
    expect(deletionConfirmationCode(secret, '218471', 1291836800)).toBe('7a642750c31ffb0d2b7e');
  });

  it('reads ids and refuses origins that are not companies', () => {
    expect(readIds('218471\n555001, 218471\nheader,abc')).toEqual(['218471', '555001']);
    expect(() => readOrigins('https://evil.example.test')).toThrow(/Not a company origin/);
    expect(() => readOrigins('')).toThrow(/DATA_DELETION_COMPANY_ORIGINS/);
  });

  it('sends nothing by default', async () => {
    const fetcher = vi.fn();
    const log = vi.fn();
    const result = await main(['--user-id', '218471', '--issued-at', '1291836800'], { env, fetch: fetcher, log });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.results).toHaveLength(2);
    expect(result.results.every((row) => row.outcome === 'dry run (not sent)')).toBe(true);
    expect(log.mock.calls.flat().join('\n')).not.toContain(secret);
  });

  it('needs the write switch to apply, then reports which companies did not confirm', async () => {
    await expect(main(['--user-id', '218471', '--issued-at', '1291836800', '--apply'], { env, fetch: vi.fn(), log: vi.fn() })).rejects.toThrow(/FLEET_ALLOW_PROVIDER_WRITES/);
    const fetcher = vi.fn(async (url, init) => {
      const header = init.headers['X-Wassel-Deletion-Signature'];
      expect(await relay.verifyDeletionSignature(secret, header, init.body)).toBe(true);
      expect(JSON.parse(init.body)).toMatchObject({ action: 'delete', platform: 'meta', provider_user_id: '218471', confirmation_code: '7a642750c31ffb0d2b7e' });
      return String(url).startsWith('https://beta') ? new Response('down', { status: 503 }) : Response.json({ known: true, status: 'completed', held: true });
    });
    const result = await main(['--user-id', '218471', '--issued-at', '1291836800', '--apply'], { env: { ...env, FLEET_ALLOW_PROVIDER_WRITES: '1' }, fetch: fetcher, log: vi.fn() });
    expect(result.results.map((row) => row.outcome)).toEqual(['deleted', 'not confirmed (HTTP 503)']);
    expect(result.unconfirmed.map((row) => row.origin)).toEqual(['https://beta.app.wassel.re']);
  });
});
