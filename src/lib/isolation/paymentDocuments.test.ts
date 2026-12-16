import { describe, expect, it } from 'vitest';
import { apiPathEnabled } from './policy';
import {
  isPlatformKey, paymentDocumentsCapability, paymentDocumentsOrigin, paymentDocumentsPathEnabled, paymentDocumentsServerOn, permitsPaymentDocuments,
} from './paymentDocuments';

const ON = { ...paymentDocumentsCapability, enabled: true };
const ENV = { APP_PAYMENT_DOCUMENTS_ENABLED: 'true', APP_MOYASAR_PLATFORM_ORIGIN: 'https://apimig.moyasar.com' };
const M = '7d3c1a52-0f43-4b8e-9a51-6f2d8c4e1b90';
const D = 'cccccccc-0000-4000-8000-000000000001';
const url = (path: string, origin = 'https://apimig.moyasar.com') => new URL(path, origin);

describe('payment account documents capability', () => {
  it('stays off: the route answers 503 and nothing may leave', () => {
    expect(paymentDocumentsCapability.enabled).toBe(false);
    expect(apiPathEnabled('/api/payments/documents')).toBe(false);
    expect(paymentDocumentsServerOn(ENV)).toBe(false);
    expect(permitsPaymentDocuments(url(`/v1/merchants/${M}`), 'GET', ENV)).toBe(false);
  });

  it('serves the one path only when switched on', () => {
    expect(paymentDocumentsPathEnabled('/api/payments/documents', ON)).toBe(true);
    expect(paymentDocumentsPathEnabled('/api/payments/other', ON)).toBe(false);
  });

  it('needs the deployment switch too', () => {
    expect(paymentDocumentsServerOn({ ...ENV, APP_PAYMENT_DOCUMENTS_ENABLED: 'false' }, ON)).toBe(false);
    expect(paymentDocumentsServerOn(ENV, ON)).toBe(true);
  });

  it('takes the host from the deployment, only a reviewed one', () => {
    expect(paymentDocumentsOrigin(ENV, ON)).toBe('https://apimig.moyasar.com');
    expect(paymentDocumentsOrigin({ APP_MOYASAR_PLATFORM_ORIGIN: 'https://api.moyasar.com/' }, ON)).toBe('https://api.moyasar.com');
    for (const bad of ['http://apimig.moyasar.com', 'https://evil.example.com', 'https://apimig.moyasar.com/v1', 'https://u:p@api.moyasar.com', '', undefined]) {
      expect(paymentDocumentsOrigin({ APP_MOYASAR_PLATFORM_ORIGIN: bad }, ON)).toBeNull();
    }
  });

  it('permits only the four reviewed calls on the chosen host', () => {
    const ok: Array<[string, string]> = [['GET', `/v1/merchants/${M}`], ['POST', `/v1/merchants/${M}/documents`],
      ['DELETE', `/v1/merchants/${M}/documents/${D}`], ['POST', `/v1/merchants/${M}/review`]];
    for (const [method, path] of ok) expect(permitsPaymentDocuments(url(path), method, ENV, ON), `${method} ${path}`).toBe(true);
    const refused: Array<[string, URL]> = [
      ['POST', url('/v1/merchants')], ['GET', url('/v1/merchants')], ['PUT', url(`/v1/merchants/${M}/regenerate_key`)],
      ['PUT', url(`/v1/merchants/${M}`)], ['GET', url(`/v1/merchants/${M}/documents/${D}`)], ['DELETE', url(`/v1/merchants/${M}/documents/type/owner_id`)],
      ['GET', url('/v1/platform')], ['POST', url('/v1/webhooks')], ['GET', url(`/v1/merchants/${M}?expand=fees`)],
      ['GET', url(`/v1/merchants/${M}`, 'https://api.moyasar.com')], ['GET', url(`/v1/merchants/${M}`, 'https://api.anthropic.com')],
      ['GET', url(`/v1/merchants/not-a-uuid`)], ['GET', url(`/v1/merchants/${M}#x`)],
    ];
    for (const [method, target] of refused) expect(permitsPaymentDocuments(target, method, ENV, ON), `${method} ${target}`).toBe(false);
  });

  it('accepts only a platform key', () => {
    expect(isPlatformKey('platform_abcdef123')).toBe(true);
    for (const key of ['sk_test_abc', 'sk_live_abc', 'pk_test_abc', 'platform_', 'platform_a b', undefined]) expect(isPlatformKey(key)).toBe(false);
  });
});
