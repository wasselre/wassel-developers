import { describe, expect, it, vi } from 'vitest';
import { main, whatsappOrderingSql } from './whatsapp-ordering.mjs';

const companies = () => [{ slug: 'alpha', ref: 'fake-project-1' }];

describe('per-company WhatsApp ordering switch', () => {
  it('is a dry-run by default and prints the exact SQL without running it', async () => {
    const runForCompany = vi.fn();
    const log = vi.fn();
    const result = await main(['--slug', 'alpha', '--on'], { companies, runForCompany, log });
    expect(result).toMatchObject({ applied: false, slug: 'alpha', enabled: true });
    expect(log.mock.calls[0][0]).toContain('DRY RUN alpha');
    expect(log.mock.calls[0][0]).toContain(whatsappOrderingSql(true));
    expect(runForCompany).not.toHaveBeenCalled();
  });

  it('uses the company SQL runner only with --apply', async () => {
    const runSql = vi.fn().mockResolvedValue([{ ordering_enabled: false }]);
    const runForCompany = vi.fn().mockReturnValue(runSql);
    const result = await main(['--slug', 'alpha', '--off', '--apply'], { companies, runForCompany, log: () => {} });
    expect(result.applied).toBe(true);
    expect(runForCompany).toHaveBeenCalledWith({ slug: 'alpha', ref: 'fake-project-1' });
    expect(runSql).toHaveBeenCalledWith(whatsappOrderingSql(false));
  });

  it('requires a slug and exactly one direction', async () => {
    await expect(main(['--on'], { companies, log: () => {} })).rejects.toThrow(/--slug/);
    await expect(main(['--slug', 'alpha'], { companies, log: () => {} })).rejects.toThrow(/exactly one/);
    await expect(main(['--slug', 'alpha', '--on', '--off'], { companies, log: () => {} })).rejects.toThrow(/exactly one/);
  });
});
