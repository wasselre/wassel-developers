import { describe, expect, it } from 'vitest';
import { hasOpenRequiredSetup, setupBannerVisible, setupDeviceKey, shouldOpenSetupOnHome } from './home';
import type { SetupStatusItem } from './items';

const item = (state: SetupStatusItem['state'], required = true): SetupStatusItem => ({ key: state, kind: 'sales', required, state, reason: null, sort_order: 1, module: 'sales', service: null });

describe('Get started home decisions', () => {
  it('shows only for a person with access and an open required item', () => {
    expect(setupBannerVisible([item('open')], true, false, false)).toBe(true);
    expect(setupBannerVisible([item('done'), item('skipped')], true, false, false)).toBe(false);
    expect(setupBannerVisible([item('open', false)], true, false, false)).toBe(false);
    expect(setupBannerVisible([item('open')], false, false, false)).toBe(false);
    expect(hasOpenRequiredSetup([])).toBe(false);
  });

  it('honours Hide only when that person can skip items', () => {
    expect(setupBannerVisible([item('open')], true, true, true)).toBe(false);
    expect(setupBannerVisible([item('open')], true, false, true)).toBe(true);
  });

  it('opens setup from home once, never after a visit or when complete', () => {
    expect(shouldOpenSetupOnHome([item('open')], true, false)).toBe(true);
    expect(shouldOpenSetupOnHome([item('open')], true, true)).toBe(false);
    expect(shouldOpenSetupOnHome([item('done')], true, false)).toBe(false);
    expect(shouldOpenSetupOnHome([item('open')], false, false)).toBe(false);
  });

  it('namespaces both device choices by person', () => {
    expect(setupDeviceKey('person-1', 'hidden')).toBe('setup.hidden.person-1');
    expect(setupDeviceKey('person-2', 'visited')).toBe('setup.visited.person-2');
  });
});
