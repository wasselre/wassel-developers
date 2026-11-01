import { describe, expect, it, vi } from 'vitest';
import { holdsAny, requirePermission } from '../workspaceAccess';

const db = (held: string[], failing = false) => ({
  rpc: vi.fn(async (_name: string, args: { p_key: string }) => (failing
    ? { data: null, error: { message: 'down' } }
    : { data: held.includes(args.p_key), error: null })),
}) as never;

describe('holdsAny', () => {
  it('passes on any one of the permissions', async () => {
    await expect(holdsAny(db(['calls.settings']), [['sales', 'clients.view'], ['sales', 'calls.settings']])).resolves.toBe(true);
  });
  it('refuses when none is held', async () => {
    await expect(holdsAny(db([]), [['sales', 'clients.view']])).resolves.toBe(false);
  });
  it('treats a failed check as an error, never as an answer', async () => {
    await expect(holdsAny(db([], true), [['sales', 'clients.view']])).rejects.toMatchObject({ status: 503 });
  });
});

describe('requirePermission', () => {
  it('answers 401 with no bearer token', async () => {
    await expect(requirePermission(new Request('https://app.example.test/api/x'), [['sales', 'clients.view']])).rejects.toMatchObject({ status: 401 });
  });
});
