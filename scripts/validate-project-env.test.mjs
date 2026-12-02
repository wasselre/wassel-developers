import { describe, expect, it } from 'vitest';
import { deploymentBinding, keyRef, validateProjectEnv } from './validate-project-env.mjs';

const key = (claimRef) => `e30.${Buffer.from(JSON.stringify({ ref: claimRef, role: 'anon' })).toString('base64url')}.fake`;

const ref = 'fakelocalproject0000';
const other = 'fakeothercompany0000';
const valid = {
  APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, APP_ORIGIN: 'https://app.invalid',
  SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
};

describe('a deployment\'s environment', () => {
  it('passes when everything names one project', () => {
    expect(validateProjectEnv(valid)).toEqual({ ref, origin: 'https://app.invalid', environment: 'development', dataOrigin: null });
    expect(() => validateProjectEnv({ ...valid, SUPABASE_URL: `https://${ref}.supabase.co/` })).not.toThrow();
    expect(() => validateProjectEnv({ ...valid, VITE_SUPABASE_READ_URL: `https://${ref}-all.supabase.co` })).not.toThrow();
    expect(() => validateProjectEnv({ ...valid, APP_ORIGIN: 'http://localhost:5182' })).not.toThrow();
  });

  it.each(['APP_PROJECT_REF', 'VITE_APP_PROJECT_REF', 'SUPABASE_URL', 'VITE_SUPABASE_URL', 'APP_ORIGIN'])('fails closed when %s is missing', (name) => {
    expect(() => validateProjectEnv({ ...valid, [name]: undefined })).toThrow(`${name} is missing`);
    expect(() => validateProjectEnv({ ...valid, [name]: '  ' })).toThrow(`${name} is missing`);
  });

  it('refuses another company\'s project, however it is named', () => {
    expect(() => validateProjectEnv({ ...valid, SUPABASE_URL: `https://${other}.supabase.co` })).toThrow('does not match');
    expect(() => validateProjectEnv({ ...valid, VITE_SUPABASE_URL: `https://${other}.supabase.co` })).toThrow('does not match');
    expect(() => validateProjectEnv({ ...valid, VITE_APP_PROJECT_REF: other })).toThrow('different projects');
    expect(() => validateProjectEnv({ ...valid, VITE_SUPABASE_READ_URL: `https://${other}-all.supabase.co` })).toThrow('does not match');
  });

  it.each([
    'http://fakelocalproject0000.supabase.co', 'https://fakelocalproject0000.supabase.co:8443', 'https://user:pass@fakelocalproject0000.supabase.co',
    'https://fakelocalproject0000.supabase.co/rest', 'https://fakelocalproject0000.supabase.co?x=1', 'https://fakelocalproject0000.supabase.co.evil.example',
  ])('refuses the URL %s', (url) => {
    expect(() => validateProjectEnv({ ...valid, SUPABASE_URL: url })).toThrow('does not match');
  });

  it('keeps real projects out of preview and development', () => {
    const real = 'abcdefghijklmnopqrst';
    const company = { ...valid, APP_PROJECT_REF: real, VITE_APP_PROJECT_REF: real, SUPABASE_URL: `https://${real}.supabase.co`, VITE_SUPABASE_URL: `https://${real}.supabase.co` };
    expect(() => validateProjectEnv(company)).toThrow('prohibited in preview/development');
    expect(() => validateProjectEnv({ ...company, VERCEL_ENV: 'preview' })).toThrow('prohibited in preview/development');
    expect(() => validateProjectEnv({ ...company, VERCEL_ENV: 'preview', APP_ENVIRONMENT: 'production' })).toThrow('prohibited in preview/development');
    expect(validateProjectEnv({ ...company, VERCEL_ENV: 'production' }).ref).toBe(real);
    expect(validateProjectEnv({ ...company, APP_ENVIRONMENT: 'production' }).ref).toBe(real);
  });

  it('accepts only a plain https address for the application', () => {
    for (const origin of ['http://app.invalid', 'https://app.invalid/path', 'https://user:pass@app.invalid', 'https://app.invalid:8443']) {
      expect(() => validateProjectEnv({ ...valid, APP_ORIGIN: origin }), origin).toThrow('plain https');
    }
  });
});

describe('a company on its own Supabase stack (APP_DATA_ORIGIN)', () => {
  const stack = 'https://own-data.example';
  const own = { ...valid, APP_DATA_ORIGIN: stack, VITE_APP_DATA_ORIGIN: stack, SUPABASE_URL: stack, VITE_SUPABASE_URL: stack };
  const everywhere = (address) => ({ ...own, APP_DATA_ORIGIN: address, VITE_APP_DATA_ORIGIN: address, SUPABASE_URL: address, VITE_SUPABASE_URL: address });

  it('passes when every address is that stack', () => {
    expect(validateProjectEnv(own)).toEqual({ ref, origin: 'https://app.invalid', environment: 'development', dataOrigin: stack });
    expect(validateProjectEnv({ ...own, APP_DATA_ORIGIN: `${stack}/`, SUPABASE_URL: `${stack}/` }).dataOrigin).toBe(stack);
    expect(deploymentBinding({ APP_PROJECT_REF: ref, APP_DATA_ORIGIN: stack }).projectOrigin).toBe(stack);
  });

  it('refuses a hosted project once the stack is set, its own included', () => {
    expect(() => validateProjectEnv({ ...own, SUPABASE_URL: `https://${ref}.supabase.co` })).toThrow('does not match');
    expect(() => validateProjectEnv({ ...own, VITE_SUPABASE_URL: `https://${ref}.supabase.co` })).toThrow('does not match');
    expect(() => validateProjectEnv({ ...own, VITE_SUPABASE_READ_URL: `https://${ref}-all.supabase.co` })).toThrow('runs its own stack');
  });

  it('refuses another stack, and a server and browser that name different ones', () => {
    expect(() => validateProjectEnv({ ...own, SUPABASE_URL: 'https://other-data.example' })).toThrow('does not match');
    expect(() => validateProjectEnv({ ...own, VITE_APP_DATA_ORIGIN: 'https://other-data.example' })).toThrow('different stacks');
    expect(() => validateProjectEnv({ ...own, VITE_APP_DATA_ORIGIN: undefined })).toThrow('different stacks');
  });

  it.each(['http://own-data.example', 'https://own-data.example:8443', 'https://user:pass@own-data.example', 'https://own-data.example/rest',
    'https://own-data.example?x=1', `https://${other}.supabase.co`])('refuses the stack address %s', (address) => {
    expect(() => validateProjectEnv(everywhere(address))).toThrow('APP_DATA_ORIGIN must be');
  });

  it('keeps a real stack out of preview and development', () => {
    const real = { ...everywhere('https://company-data.app.wassel.re'), VITE_SUPABASE_ANON_KEY: key(ref) };
    expect(() => validateProjectEnv(real)).toThrow('real Supabase stack is prohibited');
    expect(() => validateProjectEnv({ ...real, VERCEL_ENV: 'preview', APP_ENVIRONMENT: 'production' })).toThrow('real Supabase stack is prohibited');
    expect(validateProjectEnv({ ...real, APP_ENVIRONMENT: 'production' }).dataOrigin).toBe('https://company-data.app.wassel.re');
    expect(validateProjectEnv(everywhere('http://127.0.0.1:54321')).dataOrigin).toBe('http://127.0.0.1:54321');
  });

  it('is tied to the company by its public key, since the address no longer names it', () => {
    expect(keyRef(key(ref))).toBe(ref);
    expect(validateProjectEnv({ ...own, VITE_SUPABASE_ANON_KEY: key(ref) }).dataOrigin).toBe(stack);
    // Every address naming another company's stack, with that company's key.
    expect(() => validateProjectEnv({ ...everywhere('https://other-data.example'), VITE_SUPABASE_ANON_KEY: key(other) })).toThrow('ref claim');
    expect(() => validateProjectEnv({ ...own, VITE_SUPABASE_ANON_KEY: 'not-a-key' })).toThrow('ref claim');
    // A production build on its own stack needs the key.
    expect(() => validateProjectEnv({ ...everywhere('https://company-data.app.wassel.re'), APP_ENVIRONMENT: 'production' })).toThrow('ref claim');
  });
});

describe('what a release script may touch', () => {
  it('is the project named in its shell', () => {
    expect(deploymentBinding({ APP_PROJECT_REF: ref, APP_VERCEL_PROJECT_ID: 'prj_fake', APP_ORIGIN: 'https://app.invalid/' })).toEqual({
      application: 'wassel-developers', externalActionsEnabled: false, workersEnabled: false,
      supabaseProjectRef: ref, projectOrigin: `https://${ref}.supabase.co`, vercelProjectId: 'prj_fake', appOrigin: 'https://app.invalid',
    });
  });
  it('is nothing when the shell names none', () => {
    expect(() => deploymentBinding({})).toThrow('APP_PROJECT_REF is missing');
    expect(() => deploymentBinding({ APP_PROJECT_REF: 'not a ref' })).toThrow('APP_PROJECT_REF is missing');
  });
});
