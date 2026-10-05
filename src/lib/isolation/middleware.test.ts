import { describe, expect, it } from 'vitest';
import middleware from '../../../middleware';
import { apiPathEnabled } from './policy';

describe('deployed foundation routing boundary', () => {
  it('serves deployment metadata and denies integration and unknown routes', async () => {
    for (const path of ['/api/version', '/api/marketing', '/api/haberchat/devices', '/api/unknown', '/api/version/']) {
      const response = middleware(new Request(`https://alkhoyool.invalid${path}`));
      expect(response.status).toBe(apiPathEnabled(path) ? 200 : 503);
      const body = await response.json();
      if (apiPathEnabled(path)) {
        expect(typeof body.sha).toBe('string');
        expect(response.headers.get('cache-control')).toContain('no-store');
      } else expect(body.code).toBe('CAPABILITY_DISABLED');
    }
  });
});
