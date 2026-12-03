import { describe, expect, it } from 'vitest';
import { hqDevAddressAllowed } from './capture-screens.mjs';

describe('HQ screen pictures: where they are uploaded', () => {
  it("accepts Control's hq-dev function, hosted or on its own stack in Dammam", () => {
    expect(hqDevAddressAllowed('https://fakelocalproject0000.supabase.co/functions/v1/hq-dev')).toBe(true);
    expect(hqDevAddressAllowed('https://control-data.app.wassel.re/functions/v1/hq-dev')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const base of [
      'https://control-data.app.wassel.re/functions/v1/hq-dev/',
      'https://control-data.app.wassel.re/functions/v1/other',
      'http://control-data.app.wassel.re/functions/v1/hq-dev',
      'https://evil.example/functions/v1/hq-dev',
      'https://control-data.app.wassel.re.evil.example/functions/v1/hq-dev',
      'https://short.supabase.co/functions/v1/hq-dev',
      '',
    ]) expect(hqDevAddressAllowed(base), base).toBe(false);
  });
});
