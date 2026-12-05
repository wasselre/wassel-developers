import { describe, expect, it, vi } from 'vitest';
import { CONTROL_MIGRATIONS, HAND_APPLIED, controlChain, main } from './control-chain.mjs';
import { readChain } from './lib/chain.mjs';
import { checkControlRoles } from './lib/roles.mjs';
import { checkControlBinding, controlDeployFindings, controlMoved, functionDeployRefusal, keyClaims, readControlBinding, stackOrigin } from './lib/controlBinding.mjs';

const REF = 'fakelocalproject0000';
const moved = { ref: REF, moved: true, dataOrigin: 'https://control-data.example', anonKeySecret: 'projects/p/secrets/s/versions/latest' };
const hosted = { ...moved, moved: false };
const target = { FLEET_DB_TARGETS: JSON.stringify({ [REF]: 'p/me-central2-a/s/secret#KEY' }) };
const files = [
  { file: '20261101000000_a.sql', sha256: 'a' },
  ...HAND_APPLIED.map((file) => ({ file, sha256: file })),
  { file: '20261201000000_b.sql', sha256: 'b' },
];
const quiet = () => ({ out: vi.fn(), error: vi.fn() });

describe("Control's chain", () => {
  it('is every control file in order without the three applied by hand, which all exist in the code', () => {
    expect(controlChain(files).map((entry) => entry.file)).toEqual(['20261101000000_a.sql', '20261201000000_b.sql']);
    const real = readChain(CONTROL_MIGRATIONS).map((entry) => entry.file);
    for (const file of HAND_APPLIED) expect(real, file).toContain(file);
  });

  it('runs apply-chain for Control only, with its own chain and registry, and lists the hand-applied files on stderr', async () => {
    const run = vi.fn(async (args, options) => { options.out('{"ref":"x","pending":[]}'); return 0; });
    const io = quiet();
    expect(await main(['--check', '--json'], { env: target, control: moved, files, run, ...io })).toBe(0);
    const [args, options] = run.mock.calls[0];
    expect(args).toEqual(['--ref', REF, '--check', '--json']);
    expect(options.chain.map((entry) => entry.file)).toEqual(['20261101000000_a.sql', '20261201000000_b.sql']);
    expect(options.rolesCheck).toBe(checkControlRoles);
    expect(options.registry).toEqual({ companies: { 'wd-control': { slug: 'wd-control', ref: REF, ring: 'test' } } });
    expect(io.error.mock.calls[0][0]).toContain(HAND_APPLIED.join(', '));
    // stdout holds only apply-chain's JSON line, so --json stays valid JSON.
    expect(io.out.mock.calls.map(([line]) => line)).toEqual(['{"ref":"x","pending":[]}']);
    expect(() => JSON.parse(io.out.mock.calls[0][0])).not.toThrow();
  });

  it('accepts the FLEET_DB_TARGET + FLEET_DB_REF shorthand and surfaces malformed FLEET_DB_TARGETS', async () => {
    const run = vi.fn(async () => 0);
    expect(await main(['--check'], { env: { FLEET_DB_TARGET: 'p/me-central2-a/s/secret#KEY', FLEET_DB_REF: REF }, control: moved, files, run, ...quiet() })).toBe(0);
    await expect(main(['--check'], { env: { FLEET_DB_TARGETS: '{not json' }, control: moved, files, run, ...quiet() })).rejects.toThrow(/must be JSON/);
  });

  it('refuses a moved Control without its direct target, the --emit-* modes while moved, and any other project', async () => {
    const run = vi.fn(async () => 0);
    const io = quiet();
    expect(await main(['--check'], { env: {}, control: moved, files, run, ...io })).toBe(2);
    expect(io.error.mock.calls[0][0]).toMatch(/FLEET_DB_TARGETS/);
    expect(await main(['--emit-checks'], { env: target, control: moved, files, run, ...quiet() })).toBe(2);
    expect(await main(['--ref', 'fakeotherproject0000', '--check'], { env: {}, control: hosted, files, run, ...quiet() })).toBe(2);
    expect(run).not.toHaveBeenCalled();
    // Not moved: the Management API path and the emit modes are allowed, as before.
    expect(await main(['--check'], { env: {}, control: hosted, files, run, ...quiet() })).toBe(0);
    expect(await main(['--emit-checks'], { env: {}, control: hosted, files, run, ...quiet() })).toBe(0);
  });

  it('with --expect-none-pending, fails on any pending file or stop and passes on a clean ledger (N4)', async () => {
    const answering = (result) => vi.fn(async (args, options) => { options.out(JSON.stringify(result)); return 0; });
    const clean = quiet();
    expect(await main(['--check', '--expect-none-pending'], { env: target, control: moved, files, run: answering({ applied: 30, pending: [], stops: [] }), ...clean })).toBe(0);
    expect(clean.out.mock.calls.at(-1)[0]).toMatch(/30 recorded, 0 pending, 0 stops/);
    const run = answering({ applied: 29, pending: ['20261201000000_b.sql'], stops: [] });
    expect(await main(['--check', '--expect-none-pending'], { env: target, control: moved, files, run, ...quiet() })).toBe(1);
    expect(run.mock.calls[0][0]).toContain('--json');
    expect(await main(['--check', '--expect-none-pending'], { env: target, control: moved, files, run: answering({ applied: 30, pending: [], stops: ['drift'] }), ...quiet() })).toBe(1);
  });
});

describe('Where Control lives', () => {
  it('reads the real binding, and fails closed on a missing or mistyped field', () => {
    expect(readControlBinding().moved).toBe(true);
    expect(() => checkControlBinding({ ...moved, moved: 'true' })).toThrow(/moved must be true or false/);
    expect(() => checkControlBinding({ ...moved, dataOrigin: '' })).toThrow(/dataOrigin/);
    expect(() => checkControlBinding({ ...moved, anonKeySecret: 'wd-control-anon-key' })).toThrow(/anonKeySecret/);
    expect(() => checkControlBinding({ ...moved, ref: undefined })).toThrow(/ref/);
  });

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

  it("refuses the fleet's functions deploy only for a company in FLEET_DB_MOVED", () => {
    expect(functionDeployRefusal('fakeotherproject0000', { env: { FLEET_DB_MOVED: 'fakeotherproject0000' } })).toMatch(/FLEET_DB_MOVED/);
    expect(functionDeployRefusal('fakeotherproject0000', { env: {} })).toBeNull();
  });

  it("flags instructions that deploy Control's functions to the hosted project while it is moved, not the ones that say not to", () => {
    const text = {
      'control/supabase/functions/x/index.ts': ' * supabase functions deploy x --no-verify-jwt\n * Never use the CLI\'s functions deploy for Control.',
      'docs/a.md': 'Run `supabase functions deploy cloud-signup --project-ref <wd-control ref>`.\nRun `supabase functions deploy invite-user` for a company.',
      'docs/b.md': `Deploy with \`supabase functions deploy hq-dev --workdir control\`\nOr with ${REF}: functions deploy y`,
    };
    const read = (file) => text[file];
    const findings = controlDeployFindings(moved, { files: Object.keys(text), read, root: '' });
    expect(findings).toEqual([
      'control/supabase/functions/x/index.ts:1: * supabase functions deploy x --no-verify-jwt',
      'docs/a.md:1: Run `supabase functions deploy cloud-signup --project-ref <wd-control ref>`.',
      'docs/b.md:1: Deploy with `supabase functions deploy hq-dev --workdir control`',
      `docs/b.md:2: Or with ${REF}: functions deploy y`,
    ]);
    expect(controlDeployFindings(hosted, { files: Object.keys(text), read, root: '' })).toEqual([]);
  });
});
