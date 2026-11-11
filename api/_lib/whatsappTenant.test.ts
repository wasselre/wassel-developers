import { describe, expect, it } from 'vitest';
import { assertNewTenantSession, tenantPrefix, whatsappTenant } from './whatsappTenant';

describe('server-only WhatsApp tenant naming', () => {
  it('uses the tenant prefix only when the server environment supplies one', () => {
    expect(whatsappTenant({})).toBeNull();
    expect(tenantPrefix({})).toBe('app_');
    expect(whatsappTenant({ APP_WHATSAPP_TENANT: 'mine' })).toBe('mine');
    expect(tenantPrefix({ APP_WHATSAPP_TENANT: 'mine' })).toBe('app_mine_');
  });

  it('fails closed on a malformed tenant', () => {
    for (const tenant of ['a', 'Mine', 'mine_co', 'a'.repeat(17)]) {
      expect(() => tenantPrefix({ APP_WHATSAPP_TENANT: tenant })).toThrow(/APP_WHATSAPP_TENANT/);
    }
  });

  it('requires the prefix for new sessions without invalidating legacy lifecycle actions', () => {
    expect(() => assertNewTenantSession('app_mine_sales', { APP_WHATSAPP_TENANT: 'mine' })).not.toThrow();
    expect(() => assertNewTenantSession('app_other_sales', { APP_WHATSAPP_TENANT: 'mine' })).toThrow(/app_mine_/);
    expect(() => assertNewTenantSession('app_sales', { APP_WHATSAPP_TENANT: 'mine' })).toThrow(/app_mine_/);
    expect(() => assertNewTenantSession('app_sales', {})).not.toThrow();
  });
});
