import { describe, expect, it } from 'vitest';
import { main, vaultName } from './whatsapp-signup-key.mjs';

const KEY = 'a'.repeat(64);
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;

function harness(saved = { whatsappLineServiceKey: KEY }) {
  const sql = [];
  const lines = [];
  return {
    sql, lines,
    deps: { env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, log: (line) => lines.push(line), readSecrets: async () => saved, run: async (query) => { sql.push(query); return []; }, literal },
  };
}

describe('whatsapp-signup-key', () => {
it('dry run writes nothing and never prints the key', async () => {
  const h = harness();
  expect(await main(['--slug', 'test-co'], h.deps)).toEqual({ slug: 'test-co', name: 'line_service/test-co', applied: false });
  expect(h.sql).toHaveLength(0);
  expect(h.lines.join('\n')).not.toContain(KEY);
});

it('apply copies the existing key into line_service/<slug> without printing it', async () => {
  const h = harness();
  await main(['--slug', 'test-co', '--apply'], h.deps);
  expect(h.sql).toEqual([`SELECT control_private.secret_set('line_service/test-co', '${KEY}')`]);
  expect(h.lines.join('\n')).not.toContain(KEY);
});

it('refuses without a stored key, never making a new one', async () => {
  const h = harness({});
  await expect(main(['--slug', 'test-co', '--apply'], h.deps)).rejects.toThrow(/no WhatsApp line-service key/);
  expect(h.sql).toHaveLength(0);
});

it('apply needs the provider-writes switch, and a valid slug', async () => {
  const h = harness();
  await expect(main(['--slug', 'test-co', '--apply'], { ...h.deps, env: {} })).rejects.toThrow(/FLEET_ALLOW_PROVIDER_WRITES/);
  await expect(main(['--slug', 'Test Co'], h.deps)).rejects.toThrow(/--slug/);
  expect(vaultName('x')).toBe('line_service/x');
});
});
