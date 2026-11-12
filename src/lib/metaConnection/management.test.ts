import { afterEach, describe, expect, it, vi } from 'vitest';
import { metaAds } from '../isolation/deployment';
import { DEFAULT_AD_SETTINGS, applyAdSettings, defaultDestinationUrl, enabledVariants } from './adSettings';
import { changePayload, managedNode, managementOn, permitsManagedRead, spendingOn, spendsMoney, validManagementPayload } from './management';
import { adSetPayload, workflowSteps, type WorkflowPlan, type WorkflowSettings } from './workflow';
import { audienceTargeting, audienceTargetingAllowed, validWorkflowPayload } from './workflowPolicy';

const graph = (path: string) => new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${path}`);

describe('what can change at Meta', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('sends one exact change', () => {
    expect(changePayload({ action: 'pause' })).toEqual({ status: 'PAUSED' });
    expect(changePayload({ action: 'resume' })).toEqual({ status: 'ACTIVE' });
    expect(changePayload({ action: 'rename', name: ' New ' })).toEqual({ name: 'New' });
    expect(changePayload({ action: 'budget', lifetimeBudget: 120.5 })).toEqual({ lifetime_budget: 12050 });
    expect(() => changePayload({ action: 'rename', name: ' ' })).toThrow();
    expect(() => changePayload({ action: 'budget', lifetimeBudget: 0 })).toThrow();
    expect(() => changePayload({ action: 'budget', dailyBudget: 120.5 })).toThrow('Daily budgets are not supported');
  });
  it('checks the whole body', () => {
    expect(validManagementPayload({ status: 'PAUSED', appsecret_proof: 'x' })).toBe(true);
    expect(validManagementPayload({ lifetime_budget: 5000 })).toBe(true);
    expect(validManagementPayload({ status: 'DELETED' })).toBe(false);
    expect(validManagementPayload({ status: 'ACTIVE', name: 'both' })).toBe(false);
    expect(validManagementPayload({ lifetime_budget: 5.5 })).toBe(false);
    expect(validManagementPayload({ lifetime_budget: 99_000_000 })).toBe(false);
    expect(validManagementPayload({ daily_budget: 5000 })).toBe(false);
    expect(validManagementPayload({ targeting: {} })).toBe(false);
    expect(validManagementPayload({})).toBe(false);
  });
  it('knows what spends money', () => {
    expect(spendsMoney({ status: 'ACTIVE' })).toBe(true);
    expect(spendsMoney({ lifetime_budget: 100 })).toBe(true);
    expect(spendsMoney({ daily_budget: 100 })).toBe(false);
    expect(spendsMoney({ status: 'PAUSED' })).toBe(false);
    expect(spendsMoney({ name: 'x' })).toBe(false);
  });
  it('has two switches, the second on top of the first', () => {
    expect(managementOn({})).toBe(false);
    expect(spendingOn({ APP_META_SPENDING_ENABLED: 'true' })).toBe(false);
    expect(managementOn({ APP_META_MANAGE_ENABLED: 'true' })).toBe(true);
    expect(spendingOn({ APP_META_MANAGE_ENABLED: 'true' })).toBe(false);
    expect(spendingOn({ APP_META_MANAGE_ENABLED: 'true', APP_META_SPENDING_ENABLED: 'true' })).toBe(true);
  });
  it('allows only one numeric node, and nothing while the switch is off', () => {
    expect(managedNode(graph('1234567'), 'POST')).toBeNull();
    vi.stubEnv('APP_META_MANAGE_ENABLED', 'true');
    expect(managedNode(graph('1234567'), 'POST')).toBe('1234567');
    expect(managedNode(graph('1234567/adsets'), 'POST')).toBeNull();
    expect(managedNode(graph('act_1234567'), 'POST')).toBeNull();
    expect(managedNode(new URL(`${graph('1234567')}?x=1`), 'POST')).toBeNull();
    expect(managedNode(graph('1234567'), 'DELETE')).toBeNull();
    expect(managedNode(new URL(`https://example.com/${metaAds.graphVersion}/1234567`), 'POST')).toBeNull();
    expect(permitsManagedRead(new URL(`${graph('1234567')}?fields=id`), 'GET')).toBe(true);
    expect(permitsManagedRead(new URL(`${graph('1234567')}?filtering=x`), 'GET')).toBe(false);
    expect(permitsManagedRead(graph('1234567'), 'POST')).toBe(false);
  });
});

const settings = (patch: Partial<WorkflowSettings> = {}): WorkflowSettings => ({ lifetimeBudget: 100, endsAt: '2099-01-01T00:00:00Z', country: 'SA', destination: 'website', url: 'https://example.com/', policyReviewed: true, ...patch });
const plan = (s: WorkflowSettings): WorkflowPlan => ({ campaignId: 'c1', campaignName: 'n', objective: 'traffic', metaCampaignId: '123', settings: s, content: [] } as unknown as WorkflowPlan);

describe('paid ad settings', () => {
  it('choose the placements and links, over what a browser sent', () => {
    const company = { ...DEFAULT_AD_SETTINGS, instagram_stories_reels: false, mobile_only: false, min_daily_budget: 60, whatsapp_link: 'https://wa.me/1', fallback_link: 'https://example.com/fallback' };
    expect(enabledVariants(company)).toEqual(['feed']);
    expect(defaultDestinationUrl(company, 'whatsapp')).toBe('https://wa.me/1');
    expect(defaultDestinationUrl(company, 'website')).toBe('https://example.com/fallback');
    const out = applyAdSettings(settings({ url: ' ', variants: ['vertical'], minLifetimeBudget: 1, mobileOnly: true }), company);
    expect(out).toMatchObject({ url: 'https://example.com/fallback', variants: ['feed'], minLifetimeBudget: 60, mobileOnly: false });
  });
  it('put the whole budget on one placement when only one is on', () => {
    const p = plan(settings({ variants: ['feed'] }));
    const steps = workflowSteps(p).filter((s) => s.kind === 'adset');
    expect(steps).toHaveLength(1);
    const payload = adSetPayload(p, steps[0]!);
    expect(payload.lifetime_budget).toBe(10000);
    expect(payload).not.toHaveProperty('daily_budget');
    expect(validWorkflowPayload('adsets', payload)).toBe(true);
  });
  it('split it across two by default', () => {
    const p = plan(settings());
    const steps = workflowSteps(p).filter((s) => s.kind === 'adset');
    expect(steps.map((s) => adSetPayload(p, s).lifetime_budget)).toEqual([5000, 5000]);
  });
});

describe('a Saved Audience', () => {
  const targeting = { geo_locations: { countries: ['SA'], location_types: ['home'] }, age_min: 18, age_max: 65, flexible_spec: [{ interests: [{ id: '1' }] }], custom_audiences: [{ id: '123' }] };
  it('loses its placements, which stay the company\'s', () => {
    expect(audienceTargeting({ ...targeting, publisher_platforms: ['facebook'], facebook_positions: ['feed'], device_platforms: ['desktop'] })).toEqual(targeting);
  });
  it('is sent with the company\'s placements', () => {
    const p = plan(settings({ audience: { id: '9', name: 'A', targeting } }));
    const payload = adSetPayload(p, workflowSteps(p)[0]!);
    expect(payload.targeting).toMatchObject({ ...targeting, publisher_platforms: ['instagram'], device_platforms: ['mobile'] });
    expect(validWorkflowPayload('adsets', payload)).toBe(true);
  });
  it.each([
    ['a narrower age', { age_min: 25 }],
    ['a narrower top age', { age_max: 45 }],
    ['a gender', { genders: [1] }],
    ['an unknown field', { user_os: ['iOS'] }],
    ['a bad custom audience', { custom_audiences: 'unsafe' }],
    ['a foreign geo field', { geo_locations: { neighborhoods: [{ key: '1' }] } }],
  ])('refuses %s, because housing ads reach every adult', (_name, patch) => {
    const bad = { ...targeting, ...patch };
    expect(audienceTargetingAllowed(bad)).toBe(false);
    const p = plan(settings({ audience: { id: '9', name: 'A', targeting: bad } }));
    expect(validWorkflowPayload('adsets', adSetPayload(p, workflowSteps(p)[0]!))).toBe(false);
  });
  it('without one, geography stays the country or one city', () => {
    const p = plan(settings());
    const payload = adSetPayload(p, workflowSteps(p)[0]!);
    (payload.targeting as Record<string, unknown>).geo_locations = { countries: ['US'] };
    expect(validWorkflowPayload('adsets', payload)).toBe(false);
  });
});
