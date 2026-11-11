import { afterEach, describe, expect, it } from 'vitest';
import { emptySalesDraft, proposedWhatsAppSession, setWhatsAppTenant } from './config';

afterEach(() => setWhatsAppTenant(null));

describe('browser session name proposals', () => {
  it('uses only the tenant supplied by the server response', () => {
    setWhatsAppTenant('mine');
    expect(emptySalesDraft().session_name).toBe('app_mine_sales');
    expect(proposedWhatsAppSession('app_operations_3')).toBe('app_mine_operations_3');
  });

  it('keeps the legacy proposal without a tenant', () => {
    expect(emptySalesDraft().session_name).toBe('app_sales');
    expect(emptySalesDraft(null).session_name).toBe('app_sales');
  });

  it('rejects an invalid tenant or an overlong result', () => {
    expect(() => setWhatsAppTenant('other-tenant')).toThrow(/invalid WhatsApp tenant/);
    expect(() => proposedWhatsAppSession('x'.repeat(49), 'mine')).toThrow(/too long/);
  });
});
