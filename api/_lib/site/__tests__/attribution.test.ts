import { describe, expect, it } from 'vitest';
import { SITE_SCRIPT } from '../script';

// The part of the site script that keeps the ad tags a visitor arrived with (this tab only), run against a
// stub address and session store. Google campaign credit (20261129700100) reads utm_id from these tags.
function arrive(search: string, stored: unknown = null): Record<string, string> {
  const from = SITE_SCRIPT.indexOf('var K=[');
  const to = SITE_SCRIPT.indexOf("try{sessionStorage.setItem('site_attr'");
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  const session = new Map<string, string>(stored ? [['site_attr', JSON.stringify(stored)]] : []);
  const run = new Function('location', 'sessionStorage', 'document', `${SITE_SCRIPT.slice(from, to)}; return A;`);
  const kept = run({ search, pathname: '/ar/projects/one' }, { getItem: (key: string) => session.get(key) ?? null }, { referrer: '' }) as { a: Record<string, string> };
  return kept.a;
}

describe('site script ad tags', () => {
  it("keeps Google's gad_campaignid as utm_id next to the click id", () => {
    expect(arrive('?gclid=EAIaIQ-fixture&gad_source=1&gad_campaignid=21234567890')).toEqual({ gclid: 'EAIaIQ-fixture', utm_id: '21234567890' });
  });

  it('never overwrites a utm_id the address already has, and ignores a gad_campaignid that is not an id', () => {
    expect(arrive('?gclid=x&utm_id=spring&gad_campaignid=21234567890')).toEqual({ gclid: 'x', utm_id: 'spring' });
    expect(arrive('?gclid=x&gad_campaignid=abc')).toEqual({ gclid: 'x' });
  });

  it('keeps the tags of the first page when a later page in the tab has none', () => {
    expect(arrive('', { a: { gclid: 'x', utm_id: '21234567890' }, l: '/', r: '' })).toEqual({ gclid: 'x', utm_id: '21234567890' });
  });
});
