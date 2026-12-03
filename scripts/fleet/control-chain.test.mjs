import { describe, expect, it, vi } from 'vitest';
import { CONTROL_MIGRATIONS, HAND_APPLIED, controlChain, main } from './control-chain.mjs';
import { readChain } from './lib/chain.mjs';
import { controlMoved, functionDeployRefusal, keyClaims, stackOrigin } from './lib/controlBinding.mjs';

const REF = 'fakelocalproject0000';
const moved = { ref: REF, moved: true, dataOrigin: 'https://control-data.example', anonKeySecret: 'projects/p/secrets/s/versions/latest' };
const hosted = { ...moved, moved: false };
const files = [
  { file: '20261101000000_a.sql', sha256: 'a' },
  ...HAND_APPLIED.map((file) => ({ file, sha256: file })),
  { file: '20261201000000_b.sql', sha256: 'b' },
];

describe("Control's chain", () => {
  it('is every control file in order without the three applied by hand, which all exist in the code', () => {
    expect(controlChain(files).map((entry) => entry.file)).toEqual(['20261101000000_a.sql', '20261201000000_b.sql']);
    const real = readChain(CONTROL_MIGRATIONS).map((entry) => entry.file);
    for (const file of HAND_APPLIED) expect(real, file).toContain(file);
  });

  it('runs apply-chain for Control only, with its own chain and registry, and lists the hand-applied files by name', async () => {
    const run = vi.fn(async () => 0);
    const out = vi.fn();
    const env = { FLEET_DB_TARGETS: JSON.stringify({ [REF]: 'p/me-central2-a/s/secret#KEY' }) };
    expect(await main(['--check'], { env, control: moved, files, run, out, error: vi.fn() })).toBe(0);
    const [args, options] = run.mock.calls[0];
    expect(args).toEqual(['--ref', REF, '--check']);
    expect(options.chain.map((entry) => entry.file)).toEqual(['20261101000000_a.sql', '20261201000000_b.sql']);
    expect(options.registry).toEqual({ companies: { 'wd-control': { slug: 'wd-control', ref: REF, ring: 'test' } } });
    expect(out.mock.calls[0][0]).toContain(HAND_APPLIED.join(', '));
  });

  it('refuses a moved Control without its direct target, and any other project', async () => {
    const run = vi.fn(async () => 0);
    const error = vi.fn();
    expect(await main(['--check'], { env: {}, control: moved, files, run, out: vi.fn(), error })).toBe(2);
    expect(error.mock.calls[0][0]).toMatch(/FLEET_DB_TARGETS/);
    expect(await main(['--ref', 'fakeotherproject0000', '--check'], { env: {}, control: hosted, files, run, out: vi.fn(), error })).toBe(2);
    expect(run).not.toHaveBeenCalled();
    // Not moved: the Management API path is allowed, as before.
    expect(await main(['--check'], { env: {}, control: hosted, files, run, out: vi.fn(), error })).toBe(0);
  });
});

describe('Where Control lives', () => {
  it('is moved when the binding says so or the shell lists it', () => {
    expect(controlMoved(REF, moved, {})).toBe(true);
    expect(controlMoved(REF, hosted, {})).toBe(false);
    expect(controlMoved(REF, hosted, { FLEET_DB_MOVED: `fakeotherproject0000, ${REF}` })).toBe(true);
  });

  it('accepts only an https stack origin, never a hosted Supabase address', () => {
    expect(stackOrigin('https://control-data.example')).toBe('https://control-data.example');
    for (const value of ['https://fakelocalproject0000.supabase.co', 'http://control-data.example', 'https://control-data.example/path', 'not a url']) {
      expect(() => stackOrigin(value), value).toThrow();
    }
  });

  it('reads a key ref and role without printing it', () => {
    const key = `e30.${Buffer.from(JSON.stringify({ ref: REF, role: 'anon' })).toString('base64url')}.sig`;
    expect(keyClaims(key)).toEqual({ ref: REF, role: 'anon' });
    expect(keyClaims('nonsense')).toEqual({});
  });

  it('refuses supabase functions deploy for a moved company or a moved Control, and allows the rest', () => {
    expect(functionDeployRefusal(REF, { env: {}, control: moved })).toMatch(/stack-functions\.mjs --control/);
    expect(functionDeployRefusal('fakeotherproject0000', { env: { FLEET_DB_MOVED: 'fakeotherproject0000' }, control: moved })).toMatch(/FLEET_DB_MOVED/);
    expect(functionDeployRefusal('fakeotherproject0000', { env: {}, control: moved })).toBeNull();
    expect(functionDeployRefusal(REF, { env: {}, control: hosted })).toBeNull();
  });
});
