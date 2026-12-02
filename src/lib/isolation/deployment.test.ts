import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertProjectUrl, assertServiceAccessAllowed, deploymentBound, PROJECT_REF, projectOrigin } from './policy';
import { deploymentDataOrigin, deploymentOrigin, deploymentProjectRef, instagramAccount, isFakeProjectRef, isProjectRef, keyBelongsToDeployment, keyProjectRef, metaAds, whatsapp } from './deployment';
import { loadBalancerOrigin } from '../supabaseReadRouting';
import { guardedFetch } from './network';
import { permitsMetaRead, permitsMetaPausedCreation } from '../metaConnection/policy';
import { workflowEdge } from '../metaConnection/workflowPolicy';
import { isFakeProjectRef as scriptFake, isProjectRef as scriptRef } from '../../../scripts/validate-project-env.mjs';
import { isolatedHandler } from '../../../api/_lib/isolation';
import middleware from '../../../middleware';

const own = 'https://faketestproject00000.supabase.co';
const other = 'https://fakeothercompany0000.supabase.co';
afterEach(() => vi.unstubAllEnvs());

describe('a deployment names its own project', () => {
  it('reads the ref from this deployment, never from the repository', () => {
    expect(PROJECT_REF).toBe('faketestproject00000');
    vi.stubEnv('APP_PROJECT_REF', 'fakeothercompany0000');
    expect(deploymentProjectRef()).toBe('fakeothercompany0000');
    expect(assertProjectUrl(other)).toBe(other);
    expect(() => assertProjectUrl(own)).toThrow('does not match');
  });

  it.each(['', '   ', 'too-short', 'UPPERCASEPROJECTREF0', 'one.two.three.four.five', 'faketestproject00000.supabase.co'])('fails closed on the ref %j', (ref) => {
    vi.stubEnv('APP_PROJECT_REF', ref);
    expect(deploymentProjectRef()).toBeNull();
    expect(() => assertProjectUrl(own)).toThrow('no Supabase project');
    expect(deploymentBound()).toBe(false);
  });

  it('refuses every other address, whatever a caller makes of the URL', () => {
    for (const url of [other, 'http://faketestproject00000.supabase.co', 'https://faketestproject00000.supabase.co:8443',
      'https://user:pass@faketestproject00000.supabase.co', 'https://faketestproject00000.supabase.co.evil.example',
      'https://evil.example/faketestproject00000.supabase.co', 'https://faketestproject00000-all.supabase.co']) {
      expect(() => assertProjectUrl(url), url).toThrow();
    }
  });

  it('counts as bound only when the configured URL is the named project\'s', () => {
    expect(deploymentBound()).toBe(true);
    vi.stubEnv('SUPABASE_URL', other);
    expect(deploymentBound()).toBe(false);
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_URL', '');
    expect(deploymentBound()).toBe(false);
    vi.stubEnv('SUPABASE_URL', 'not a url');
    expect(deploymentBound()).toBe(false);
  });

  it('applies one rule for real and fake refs in the browser, the server and the scripts', () => {
    for (const ref of ['faketestproject00000', 'fakelocalproject0000', 'abcdefghijklmnopqrst', 'fakeabcdefghijklmnop', 'short', '', null, undefined]) {
      expect(isProjectRef(ref), String(ref)).toBe(scriptRef(ref));
      expect(isFakeProjectRef(ref), String(ref)).toBe(scriptFake(ref));
    }
    expect(isFakeProjectRef('faketestproject00000')).toBe(true);
    // Real refs are letters only, so one that happens to start with "fake" is still real.
    expect(isFakeProjectRef('fakeabcdefghijklmnop')).toBe(false);
  });
});

describe('a company on its own Supabase stack (APP_DATA_ORIGIN)', () => {
  const stack = 'https://own-data.example';
  // The address no longer names the company on its own stack, so its keys do (a `ref` claim).
  const key = (ref: string) => `e30.${Buffer.from(JSON.stringify({ ref, role: 'anon' })).toString('base64url')}.fake`;
  const onStack = (address = stack) => {
    vi.stubEnv('APP_DATA_ORIGIN', address); vi.stubEnv('SUPABASE_URL', address); vi.stubEnv('SUPABASE_ANON_KEY', key('faketestproject00000'));
  };

  it('is bound only while its public key names this company', () => {
    onStack();
    expect(keyProjectRef(key('faketestproject00000'))).toBe('faketestproject00000');
    expect(keyBelongsToDeployment(key('faketestproject00000'))).toBe(true);
    for (const wrong of [key('fakeothercompany0000'), 'not-a-key', '', undefined]) expect(keyBelongsToDeployment(wrong), String(wrong)).toBe(false);
    vi.stubEnv('SUPABASE_ANON_KEY', key('fakeothercompany0000'));
    expect(deploymentBound()).toBe(false);
    vi.stubEnv('APP_DATA_ORIGIN', '');
    expect(keyBelongsToDeployment('not-a-key')).toBe(true); // a hosted project is bound by its address
  });

  it('binds to that stack, and the hosted project stays the default', () => {
    expect(projectOrigin()).toBe(own);
    onStack();
    expect(deploymentDataOrigin()).toBe(stack);
    expect(projectOrigin()).toBe(stack);
    expect(assertProjectUrl(`${stack}/rest/v1/models`)).toBe(stack);
    expect(deploymentBound()).toBe(true);
  });

  it('refuses every hosted project once the stack is set, its own included', () => {
    onStack();
    for (const url of [own, other, 'https://faketestproject00000-all.supabase.co']) expect(() => assertProjectUrl(url), url).toThrow('does not match');
    vi.stubEnv('SUPABASE_URL', own);
    expect(deploymentBound()).toBe(false);
    expect(loadBalancerOrigin('https://faketestproject00000-all.supabase.co', PROJECT_REF)).toBeNull();
  });

  it('refuses every other address, whatever a caller makes of the URL', () => {
    onStack();
    for (const url of ['https://other-data.example', 'http://own-data.example', 'https://own-data.example:8443',
      'https://user:pass@own-data.example', 'https://own-data.example.evil.example', 'https://evil.example/own-data.example']) {
      expect(() => assertProjectUrl(url), url).toThrow();
    }
  });

  it.each(['not a url', 'http://own-data.example', 'https://own-data.example:8443', 'https://own-data.example/rest', 'https://faketestproject00000.supabase.co'])(
    'fails closed, with no fallback to the hosted project, on the stack address %j', (address) => {
      vi.stubEnv('APP_DATA_ORIGIN', address);
      expect(deploymentDataOrigin()).toBeNull();
      expect(projectOrigin()).toBeNull();
      expect(() => assertProjectUrl(own)).toThrow('does not match');
      expect(deploymentBound()).toBe(false);
    });

  it('stops the middleware when the stack and the configured URL disagree', async () => {
    onStack();
    vi.stubEnv('SUPABASE_URL', own);
    const refused = middleware(new Request('https://app.invalid/api/whatsapp/session'));
    expect((await refused.json()).code).toBe('DEPLOYMENT_NOT_BOUND');
  });
});

describe('a deployment that is not bound does nothing', () => {
  it('stops the middleware but leaves the public version route', async () => {
    vi.stubEnv('APP_PROJECT_REF', '');
    const refused = middleware(new Request('https://app.invalid/api/whatsapp/session'));
    expect(refused.status).toBe(503);
    expect((await refused.json()).code).toBe('DEPLOYMENT_NOT_BOUND');
    expect(middleware(new Request('https://app.invalid/api/version')).status).toBe(200);
  });

  it('stops the middleware when the URL names another company', async () => {
    vi.stubEnv('SUPABASE_URL', other);
    const refused = middleware(new Request('https://app.invalid/api/whatsapp/session'));
    expect((await refused.json()).code).toBe('DEPLOYMENT_NOT_BOUND');
  });

  it('stops a Web handler before its body can run', async () => {
    vi.stubEnv('SUPABASE_URL', other);
    const action = vi.fn(async () => new Response('sent'));
    const res = await isolatedHandler(action)(new Request('https://app.invalid/api/meta'));
    expect(res.status).toBe(503);
    expect(action).not.toHaveBeenCalled();
  });

  it('stops a Node handler before its body can run', async () => {
    vi.stubEnv('APP_PROJECT_REF', '');
    const action = vi.fn();
    const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() };
    await isolatedHandler(action)({ url: '/api/meta' }, res);
    expect(res.statusCode).toBe(503);
    expect(action).not.toHaveBeenCalled();
  });

  it('never lets a network request reach another company\'s project', async () => {
    const transport = vi.fn(async () => new Response('ok'));
    const fetch = guardedFetch(transport, 'https://app.invalid');
    await expect(fetch(`${other}/rest/v1/records`)).rejects.toThrow('disabled');
    vi.stubEnv('APP_PROJECT_REF', '');
    await expect(fetch(`${own}/rest/v1/records`)).rejects.toThrow('disabled');
    expect(transport).not.toHaveBeenCalled();
  });

  it('keeps the service role off a real project outside production', () => {
    expect(assertServiceAccessAllowed).not.toThrow();
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(assertServiceAccessAllowed).not.toThrow();
    vi.stubEnv('APP_PROJECT_REF', 'abcdefghijklmnopqrst');
    expect(assertServiceAccessAllowed).toThrow('Production database');
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(assertServiceAccessAllowed).not.toThrow();
  });
});

describe('each company brings its own assets', () => {
  it('takes them from the environment and keeps the capability switches', () => {
    expect(metaAds.adAccountId).toBe('100000000000002');
    expect(metaAds.writesEnabled).toBe(false);
    vi.stubEnv('META_AD_ACCOUNT_ID', 'act_200000000000002');
    expect(metaAds.adAccountId).toBe('200000000000002');
    expect(whatsapp.proxyOrigin).toBe('https://gateway.invalid');
    expect(whatsapp.pairingEnabled).toBe(true);
    expect(instagramAccount.handle).toBe('fake_instagram');
    expect(deploymentOrigin()).toBe('https://app.invalid');
  });

  it('allows http for an origin only on the developer\'s own machine', () => {
    vi.stubEnv('APP_ORIGIN', 'http://localhost:5182');
    expect(deploymentOrigin()).toBe('http://localhost:5182');
    for (const value of ['http://app.invalid', 'https://app.invalid/path', 'https://app.invalid:8443', 'https://user:pass@app.invalid', 'not a url', '']) {
      vi.stubEnv('APP_ORIGIN', value);
      expect(deploymentOrigin(), value).toBeNull();
    }
  });

  it('accepts only a plain https gateway', () => {
    for (const value of ['http://gateway.invalid', 'https://gateway.invalid:8443', 'https://user:pass@gateway.invalid', 'https://gateway.invalid/path', '']) {
      vi.stubEnv('WAHA_PROXY_URL', value);
      expect(whatsapp.proxyOrigin, value).toBeNull();
    }
  });

  it('allows no Meta request at all without an ad account', () => {
    const account = `https://graph.facebook.com/${metaAds.graphVersion}/act_${metaAds.adAccountId}`;
    vi.stubEnv('META_AD_ACCOUNT_ID', '');
    expect(permitsMetaRead(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/act_`), 'GET')).toBe(false);
    expect(permitsMetaRead(new URL(account), 'GET')).toBe(false);
    expect(permitsMetaPausedCreation(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/act_/campaigns`), 'POST')).toBe(false);
    expect(workflowEdge(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/act_/adsets`), 'POST')).toBeNull();
  });
});
