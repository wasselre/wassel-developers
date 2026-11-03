import { describe, expect, it } from 'vitest';
import { customButtonOn, serviceOn } from './services';

describe('services', () => {
  it('follows the paths this deployment serves', () => {
    expect(serviceOn('/api/version')).toBe(true);
    expect(serviceOn('/api/files/delete')).toBe(true);
    expect(serviceOn('/api/files/delete-folder')).toBe(true);
    expect(serviceOn('/api/translate')).toBe(false);
    expect(serviceOn('/api/project-finder')).toBe(false);
  });

  it('hides a custom button whose action needs a service that is off', () => {
    expect(customButtonOn('trigger_workflow')).toBe(false);
    expect(customButtonOn('analyze_reel')).toBe(false);
    expect(customButtonOn('create_record')).toBe(true);
  });
});
