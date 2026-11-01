import { describe, expect, it } from 'vitest';
import { deploymentBinding, validateProjectEnv } from './validate-project-env.mjs';

const ref = 'fakelocalproject0000';
const other = 'fakeothercompany0000';
const valid = {
  APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, APP_ORIGIN: 'https://app.invalid',
  SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
};

describe('a deployment\'s environment', () => {
  it('passes when everything names one project', () => {
    expect(validateProjectEnv(valid)).toEqual({ ref, origin: 'https://app.invalid', environment: 'development' });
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

describe('what a release script may touch', () => {
  it('is the project named in its shell', () => {
    expect(deploymentBinding({ APP_PROJECT_REF: ref, APP_VERCEL_PROJECT_ID: 'prj_fake', APP_ORIGIN: 'https://app.invalid/' })).toEqual({
      application: 'wassel-developers', externalActionsEnabled: false, workersEnabled: false,
      supabaseProjectRef: ref, vercelProjectId: 'prj_fake', appOrigin: 'https://app.invalid',
    });
  });
  it('is nothing when the shell names none', () => {
    expect(() => deploymentBinding({})).toThrow('APP_PROJECT_REF is missing');
    expect(() => deploymentBinding({ APP_PROJECT_REF: 'not a ref' })).toThrow('APP_PROJECT_REF is missing');
  });
});
