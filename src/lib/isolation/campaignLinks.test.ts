import { describe, expect, it } from 'vitest';
import { campaignLinkPathEnabled, campaignLinkTarget } from './campaignLinks';

describe('campaign links', () => {
  it('serves only its own path', () => {
    expect(campaignLinkPathEnabled('/api/campaign-link')).toBe(true);
    expect(campaignLinkPathEnabled('/api/campaign-links')).toBe(false);
    expect(campaignLinkPathEnabled('/api/campaign-link', { enabled: false, apiPaths: ['/api/campaign-link'] })).toBe(false);
  });

  it('tags the company page so the request is credited to the campaign', () => {
    const url = new URL(campaignLinkTarget({ found: true, destination: 'website', target_url: 'https://example.test/p?x=1', code: 'ab12cd34', placement: 'billboard', campaign_ref: 'C-7' })!);
    expect(url.searchParams.get('utm_id')).toBe('wsl-ab12cd34');
    expect(url.searchParams.get('utm_medium')).toBe('offline');
    expect(url.searchParams.get('x')).toBe('1');
  });

  it('opens WhatsApp with the code in the first message', () => {
    expect(campaignLinkTarget({ found: true, destination: 'whatsapp', whatsapp_phone: '966500000000', whatsapp_text: 'مرحبا', code: 'ab12cd34' }))
      .toBe(`https://wa.me/966500000000?text=${encodeURIComponent('مرحبا (WSL-AB12CD34)')}`);
  });

  it('refuses unknown links and unsafe addresses', () => {
    expect(campaignLinkTarget({ found: false })).toBeNull();
    expect(campaignLinkTarget({ found: true, destination: 'url', target_url: 'http://example.test', code: 'ab12cd34' })).toBeNull();
    expect(campaignLinkTarget({ found: true, destination: 'url', target_url: 'javascript:alert(1)', code: 'ab12cd34' })).toBeNull();
    expect(campaignLinkTarget({ found: true, destination: 'url', target_url: 'https://u:p@example.test', code: 'ab12cd34' })).toBeNull();
  });
});
