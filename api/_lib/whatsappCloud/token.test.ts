import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: f.rpc }) }));
import { tokenForLine } from './token';

const line = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', tokenSecretName: 'whatsapp_cloud_token_line_a' };

beforeEach(() => { f.rpc.mockReset(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('a line token stays on its own line and off the browser', () => {
  it('reads exactly the requested line secret, never another line or the deployment fallback', async () => {
    f.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ({ data: args.p_line === line.id ? 'line-A-token' : 'line-B-token', error: null }));
    expect(await tokenForLine(line, 'deployment-fallback')).toBe('line-A-token');
    expect(await tokenForLine({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', tokenSecretName: 'whatsapp_cloud_token_line_b' }, 'deployment-fallback')).toBe('line-B-token');
    expect(f.rpc).toHaveBeenNthCalledWith(1, 'app_whatsapp_cloud_token_read', { p_line: line.id });
    expect(f.rpc).toHaveBeenNthCalledWith(2, 'app_whatsapp_cloud_token_read', { p_line: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  });

  it('uses the legacy deployment token only when the line has no secret name', async () => {
    expect(await tokenForLine({ id: line.id, tokenSecretName: null }, 'legacy-token')).toBe('legacy-token');
    expect(await tokenForLine({ id: null, tokenSecretName: undefined }, 'legacy-token')).toBe('legacy-token');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('never falls back when Vault answers empty or fails', async () => {
    f.rpc.mockResolvedValueOnce({ data: '', error: null });
    expect(await tokenForLine(line, 'must-not-be-used')).toBeNull();
    f.rpc.mockResolvedValueOnce({ data: null, error: { message: 'private database detail' } });
    await expect(tokenForLine(line, 'must-not-be-used')).rejects.toThrow('The official line token could not be read.');
  });

  it('does not log or expose the token through errors', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    f.rpc.mockResolvedValue({ data: 'never-print-this-token', error: null });
    expect(await tokenForLine(line)).toBe('never-print-this-token');
    for (const spy of [log, info, warn, error]) {
      expect(spy).not.toHaveBeenCalled();
      expect(JSON.stringify(spy.mock.calls)).not.toContain('never-print-this-token');
    }
  });
});
