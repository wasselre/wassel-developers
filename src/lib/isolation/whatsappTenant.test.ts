import { describe, expect, it } from 'vitest';
import { permitsTenantSession, permitsWhatsAppPairing } from './whatsapp';
import { whatsapp } from './deployment';

describe('tenant-qualified gateway sessions', () => {
  it('accepts own and legacy names but refuses another tenant prefix', () => {
    expect(permitsTenantSession('app_mine_sales', 'mine')).toBe(true);
    expect(permitsTenantSession('app_sales', 'mine')).toBe(true);
    expect(permitsTenantSession('app_other_x', 'mine')).toBe(false);
    expect(permitsTenantSession('app_other_x', null)).toBe(true);
    expect(permitsTenantSession('app_other_x', 'INVALID')).toBe(false);
    expect(permitsTenantSession('other', 'mine')).toBe(false);
  });

  it('permits the session me probe only with inbound enabled', () => {
    const url = new URL('https://gateway.invalid/waha/api/app_mine_sales/me');
    expect(permitsWhatsAppPairing(url, 'GET')).toBe(true);
    expect(permitsWhatsAppPairing(url, 'POST')).toBe(false);
    expect(permitsWhatsAppPairing(url, 'GET', { ...whatsapp, inboundEnabled: false })).toBe(false);
  });
});
